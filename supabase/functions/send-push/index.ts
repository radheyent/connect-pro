// ── Connect Pro — send-push Edge Function (review A-F21) ────────────────────
// Deployed in the CALLING project (the one that holds login + user_profiles +
// push_subscriptions). It is invoked by Supabase Database Webhooks from BOTH
// projects — leads live in the Calling project, sales_records in the
// connect-pro-sales project — and sends a Web Push message to the right
// people's saved subscriptions. Nothing here runs until it is deployed;
// see PUSH_SETUP.md for the deploy steps.
//
// Events handled (database webhook payload: { type, table, record, old_record }):
//   leads INSERT with assigned_to            → the assigned employee
//   leads UPDATE where assigned_to changed   → the new assignee
//   leads UPDATE where status → Complete     → all admins ("sale closed",
//                                              from the calling page)
//   sales_records UPDATE, status → Confirm  → all admins (role = 'admin')
//   sales_records INSERT, single sale        → all admins, ONLY when
//     (source_file 'manual-entry' = Add Sale,  source_file marks a single
//      or 'pending-gate' = Pending approve)    entry AND status is Confirm.
//                                              Bulk upload INSERTs (source_file
//                                              = the uploaded file name) are
//                                              SKIPPED — no notification to
//                                              anyone for a bulk upload. A
//                                              single Pending insert stays
//                                              silent; it pushes later via
//                                              the UPDATE → Confirm path.
//   announcements INSERT                     → every active user except the
//                                              admin who posted it
// Manual test calls are also accepted:
//   { "user_id": "<uuid>", "title": "...", "body": "...", "url": "/admin/sales" }
//
// Auth: database webhooks cannot mint a JWT, so this function runs with
// verify_jwt = false (see supabase/config.toml) and instead checks a shared
// secret: header `Authorization: Bearer <PUSH_WEBHOOK_SECRET>` when that
// secret is set. Set it — without it anyone who knows the URL could spam
// pushes. No private key is ever stored in this repo.
//
// Env (set as Supabase secrets; SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
// are injected automatically when the function is deployed):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (optional),
//   PUSH_WEBHOOK_SECRET (optional but strongly recommended)
//
// Free-tier note: each webhook call is one Edge Function invocation; the
// free tier allows 500,000/month. A ~10-person team generates a few dozen
// pushes a day at most — far inside the free quota, and on a separate
// meter from the Realtime quota (2M messages/month).

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") || "";
// VAPID "subject" must be a URL or mailto: identifying the sender.
const VAPID_SUBJECT =
  Deno.env.get("VAPID_SUBJECT") || "https://connect-pro-delta-one.vercel.app/";
const WEBHOOK_SECRET = Deno.env.get("PUSH_WEBHOOK_SECRET") || "";

// Same rule as deriveSaleStatus in src/lib/supabaseSales.ts — status comes
// from Final Remarks only: blank = Confirm, contains "cancel" = Cancel,
// contains "pending" = Pending, anything else = Confirm.
function deriveSaleStatus(finalRemarks: string | null | undefined): string {
  if (!finalRemarks || finalRemarks.trim() === "") return "Confirm";
  const lower = finalRemarks.toLowerCase();
  if (lower.includes("cancel")) return "Cancel";
  if (lower.includes("pending")) return "Pending";
  return "Confirm";
}

type PushPayload = {
  title: string;
  body: string;
  url: string;
  type: string;
  tag: string;
};

type PushTarget = { userIds: string[]; payload: PushPayload };

function celebrateSaleUrl(
  saleId: string,
  empName: string,
  customerName: string,
): string {
  // Same shape as saleRecordNotificationUrl in CelebrationSystem.tsx — the
  // service worker opens this URL and the celebration overlay replays.
  return `/admin/sales?celebrate=${encodeURIComponent(saleId)}` +
    `&emp=${encodeURIComponent(empName)}` +
    `&lead=${encodeURIComponent(customerName)}`;
}

// Decide who (if anyone) should be pushed for one webhook/manual call.
// Returns null when the event needs no push.
async function resolveTarget(
  body: Record<string, unknown>,
  supabase: ReturnType<typeof createClient>,
): Promise<PushTarget | { skipped: string } | null> {
  // ── Manual test / direct call ──────────────────────────────────────────
  if (typeof body.title === "string" && typeof body.body === "string") {
    const userIds = Array.isArray(body.user_ids)
      ? (body.user_ids as string[])
      : typeof body.user_id === "string"
      ? [body.user_id]
      : [];
    if (!userIds.length) return null;
    return {
      userIds,
      payload: {
        title: body.title,
        body: body.body,
        url: typeof body.url === "string" ? body.url : "/",
        type: typeof body.type === "string" ? body.type : "general",
        tag: typeof body.tag === "string" ? body.tag : `manual-${Date.now()}`,
      },
    };
  }

  // ── Database webhook ───────────────────────────────────────────────────
  const type = body.type as string | undefined;
  const table = body.table as string | undefined;
  const record = (body.record ?? {}) as Record<string, unknown>;
  const oldRecord = (body.old_record ?? {}) as Record<string, unknown>;
  if (!type || !table) return null;

  // Lead completed on the calling page → every admin. An employee closes
  // a lead by setting its status to Complete after a call; that is the
  // "sale closed" moment. Only the transition INTO Complete counts, so
  // later edits to an already-Completed lead stay silent. (A sale record
  // in the Sales Dashboard is a separate thing — sales_records Confirm
  // pushes are handled below.)
  if (table === "leads" && type === "UPDATE") {
    const before = (oldRecord.status as string | undefined) || "";
    const after = (record.status as string | undefined) || "";
    if (after === "Complete" && before !== "Complete") {
      const { data: admins, error } = await supabase
        .from("user_profiles")
        .select("id")
        .eq("role", "admin");
      if (error || !admins || admins.length === 0) {
        console.warn("send-push: no admins found", error?.message);
        return null;
      }
      const customer = (record.name as string) || "Lead";
      const phone = (record.phone as string) || "";
      // Name of the employee who closed it, when the lead has an assignee.
      let empName = "";
      const assignedTo = record.assigned_to as string | undefined;
      if (assignedTo) {
        const { data: emp } = await supabase
          .from("user_profiles")
          .select("name")
          .eq("id", assignedTo)
          .maybeSingle();
        empName = (emp?.name as string) || "";
      }
      return {
        userIds: admins.map((a) => a.id as string),
        payload: {
          title: "Sale closed",
          body: empName
            ? phone
              ? `${empName} — ${customer} (${phone})`
              : `${empName} — ${customer}`
            : phone
            ? `${customer} — ${phone}`
            : customer,
          url: "/admin/sales/pending",
          type: "general",
          tag: `lead-complete-${record.id as string}`,
        },
      };
    }
  }

  // New lead assigned (or re-assigned) → the employee it belongs to.
  if (table === "leads" && (type === "INSERT" || type === "UPDATE")) {
    const assignedTo = record.assigned_to as string | undefined;
    const wasAssignedTo = oldRecord.assigned_to as string | undefined;
    if (!assignedTo) return null;
    if (type === "UPDATE" && assignedTo === wasAssignedTo) return null;
    const customer = (record.name as string) || "New lead";
    const phone = (record.phone as string) || "";
    return {
      userIds: [assignedTo],
      payload: {
        title: "New lead assigned",
        body: phone ? `${customer} — ${phone}` : customer,
        url: "/employee/leads",
        type: "general",
        tag: `lead-${record.id as string}`,
      },
    };
  }

  // Shared: sale → every admin (used by single-sale INSERT and by the
  // UPDATE into Confirm below — same payload, only the title differs).
  const saleToAdmins = async (title: string): Promise<PushTarget | null> => {
    const { data: admins, error } = await supabase
      .from("user_profiles")
      .select("id")
      .eq("role", "admin");
    if (error || !admins || admins.length === 0) {
      console.warn("send-push: no admins found", error?.message);
      return null;
    }
    const empName = (record.employee_name as string) || "";
    const customer = (record.customer_name as string) || "Sale";
    const activation = (record.activation_type as string) || "";
    return {
      userIds: admins.map((a) => a.id as string),
      payload: {
        title,
        body: activation
          ? `${empName} — ${customer} (${activation})`
          : `${empName} — ${customer}`,
        url: celebrateSaleUrl(
          record.id as string,
          empName,
          customer,
        ),
        type: "sale",
        tag: `sale-${record.id as string}`,
      },
    };
  };

  // Sale confirmed → every admin. Only the transition INTO Confirm counts,
  // so edits to an already-Confirmed sale (notes, amounts) stay silent.
  if (table === "sales_records" && type === "UPDATE") {
    const before = deriveSaleStatus(oldRecord.final_remarks as string | null);
    const after = deriveSaleStatus(record.final_remarks as string | null);
    if (after !== "Confirm" || before === "Confirm") return null;
    return saleToAdmins("Sale confirmed");
  }

  if (table === "sales_records" && type === "INSERT") {
    // Single sale vs bulk upload is decided by source_file (existing
    // markers, no schema change): 'manual-entry' = Add Sale,
    // 'pending-gate' = Pending Sales approve. Anything else is a bulk
    // upload file name → NO notification to anyone (Ricky, 2026-12-18).
    const sourceFile = (record.source_file as string | undefined) || "";
    if (sourceFile !== "manual-entry" && sourceFile !== "pending-gate") {
      return {
        skipped:
          `sales_records INSERT skipped (bulk upload, source_file="${sourceFile}" — no notification for bulk uploads)`,
      };
    }
    // A single Pending/Cancel sale stays silent for now; if it later
    // moves to Confirm, the UPDATE path above pushes then.
    if (deriveSaleStatus(record.final_remarks as string | null) !== "Confirm") {
      return { skipped: "sales_records INSERT skipped (single sale not Confirm yet)" };
    }
    return saleToAdmins("Sale closed");
  }

  // New announcement → every active user except the admin who posted it.
  // Announcements are the app's one broadcast: admin, employee and field
  // boy alike should hear about it even with the app closed. Only INSERT
  // counts — editing or deleting an announcement stays silent.
  if (table === "announcements" && type === "INSERT") {
    const title = (record.title as string) || "New announcement";
    const createdBy = record.created_by as string | undefined;
    const { data: users, error } = await supabase
      .from("user_profiles")
      .select("id")
      .eq("is_active", true);
    if (error || !users || users.length === 0) {
      console.warn("send-push: no users found for announcement", error?.message);
      return null;
    }
    const userIds = users
      .map((u) => u.id as string)
      .filter((id) => id !== createdBy);
    if (userIds.length === 0) return null;
    return {
      userIds,
      payload: {
        title: "📢 New announcement",
        body: title,
        url: "/announcements",
        type: "general",
        tag: `announcement-${record.id as string}`,
      },
    };
  }

  return null;
}

Deno.serve(async (req: Request) => {
  try {
    // ── Auth (shared secret; verify_jwt is off for this function) ──────
    if (WEBHOOK_SECRET) {
      const auth = req.headers.get("authorization") || "";
      if (auth !== `Bearer ${WEBHOOK_SECRET}`) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
    } else {
      console.warn(
        "send-push: PUSH_WEBHOOK_SECRET is not set — requests are unauthenticated. Set the secret (see PUSH_SETUP.md).",
      );
    }

    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
      return Response.json(
        { ok: false, error: "VAPID keys not configured on the server" },
        { status: 500 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    const target = await resolveTarget(body, supabase);
    if (!target) {
      return Response.json({ ok: true, sent: 0, skipped: "no matching event" });
    }
    if ("skipped" in target) {
      return Response.json({ ok: true, sent: 0, skipped: target.skipped });
    }

    const { data: subs, error: subsError } = await supabase
      .from("push_subscriptions")
      .select("endpoint, p256dh, auth")
      .in("user_id", target.userIds);
    if (subsError) {
      console.error("send-push: subscription lookup failed", subsError.message);
      return Response.json({ ok: false, error: "subscription lookup failed" }, { status: 500 });
    }
    if (!subs || subs.length === 0) {
      return Response.json({ ok: true, sent: 0, skipped: "no subscriptions for target users" });
    }

    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

    let sent = 0;
    let failed = 0;
    const expired: string[] = [];
    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify(target.payload),
          );
          sent++;
        } catch (err) {
          // 404/410 = the browser dropped the subscription (app removed,
          // permission revoked). Delete it so we stop trying forever.
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            expired.push(sub.endpoint);
          } else {
            failed++;
            console.warn("send-push: delivery failed", status, (err as Error)?.message);
          }
        }
      }),
    );

    if (expired.length > 0) {
      await supabase.from("push_subscriptions").delete().in("endpoint", expired);
    }

    return Response.json({ ok: true, sent, failed, expired_removed: expired.length });
  } catch (err) {
    console.error("send-push: unexpected error", err);
    return Response.json({ ok: false, error: "internal error" }, { status: 500 });
  }
});
