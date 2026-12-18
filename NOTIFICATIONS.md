# Connect Pro — Notifications

## What was broken (fixed 2026-12-06, TEST branch)

1. **Allow button did nothing.** `enablePushNotifications()` called the push
   subscribe step with `VITE_VAPID_PUBLIC_KEY`, but that key was never set —
   the code crashed (`undefined.length`) and the banner just stayed/died
   silently. Fixed: if no VAPID key is set, permission is still requested and
   LOCAL notifications are enabled; the function returns `{ ok: true, push: false }`.
2. **Nothing ever fired.** No backend ever sends a push — `push_subscriptions`
   is written to, but nothing reads it. The only notifications that could
   fire were the realtime ones in `CelebrationSystem` (sale closed /
   announcement), which need permission granted first. Fixed: a real daily
   local trigger was added — `maybeNotifySalesReminders()` in
   `src/lib/pushNotifications.ts`, called once per login from
   `DashboardLayout`. It notifies once a day (localStorage date flag) when
   the user has Pending sales with a follow-up date of today or earlier.
   Employees/field boys see only their own; admin sees the team's.
3. **Banner nagged every login.** "Later" only hid it for the session.
   Fixed: "Later" snoozes it for 7 days (`cp-notif-later`).
4. **Old logo in notifications.** Notification icon/badge used
   `/icon-192.png` (old blue "C"). Changed to `/icon.svg` (new logo).

## What notifications SHOULD come (suggestions)

Works today, no backend needed (local / realtime):
- ✅ Pending follow-up due today / overdue — daily reminder (implemented).
- ✅ Sale closed — you closed a lead / teammate closed a lead (realtime, already in `CelebrationSystem`).
- ✅ New admin announcement (realtime, already in `CelebrationSystem`).
- 💡 Daily target reached — when today's sales hit the target set in Follow-ups (needs a check after a sale is saved; easy to add in the Sales entry/upload flow).
- 💡 Attendance not marked — remind admin at 6 pm if today's attendance is still unmarked (needs a daily check; same pattern as the follow-up reminder).

Needs a backend / push server (DEPLOYED 2026-12-08 — see PUSH_SETUP.md):
- ✅ New lead assigned to you while the app is closed — `supabase/functions/send-push/`
  reads `push_subscriptions` and sends Web Push on `leads` inserts/re-assigns.
- ✅ New sale added by a team member, for the admin, while the app is closed —
  the same function pushes on a `sales_records` status change into Confirm,
  and (2026-12-18) on a **single** Confirm sale INSERT (`source_file`
  `manual-entry` / `pending-gate`). **Bulk upload sends no notification
  to anyone** — its INSERTs (`source_file` = file name) are filtered out
  in both the push function and the app-open celebration. ⚠ Push side is
  not live until the function is redeployed in Supabase AND the sales
  webhook is changed to INSERT + UPDATE (see PUSH_SETUP.md); the
  app-open celebration works with the frontend deploy.
- ✅ Lead completed on the Calling page — the same function pushes "Sale
  closed" to all admins (employee name + customer name + phone) and opens
  the Pending Sales gate tab, where the admin reviews it before it becomes
  a sale (see SALES_SETUP.md §8.6).
- ✅ New announcement posted — the same function pushes "📢 New
  announcement" (the announcement title) to every active user except the
  admin who posted it, opening the Announcements page. Works with the app
  closed, like the lead/sale pushes.
- ⏳ Field boy collection pending — "₹X pending from N customers" (not built yet;
  needs a new trigger/event in the same function).
- ⏳ Incentive earned on a Confirm sale (not built yet; same as above).

Deployed 2026-12-08: fresh VAPID pair generated; `VAPID_PUBLIC_KEY` in Vercel
(re-added as a Config variable — the old Aug 20 Secret was write-only),
`VAPID_PRIVATE_KEY` + `PUSH_WEBHOOK_SECRET` as Supabase secrets in the
Calling project; send-push deployed via the dashboard editor with JWT
verification OFF; two database webhooks live (leads INSERT+UPDATE in the
Calling project, sales_records UPDATE only in connect-pro-sales — since
2026-12-18 this webhook must become INSERT + UPDATE, see above). A manual
test call returned HTTP 200. Full steps in PUSH_SETUP.md. End-to-end live
test with a real user and the app closed is still pending — each user must
open the Test app and allow notifications once so their subscription is
saved under the new key (the app re-saves it on login via
`ensurePushSubscription()`). The ⏳ items below are still not built.

## PWA icon note

The installed PWA caches its icon. After redeploy, an already-installed app
may keep showing the old icon — remove the app from the home screen and
add it again to pick up the new logo. The old `icon-192.png` / `icon-512.png`
files on GitHub still hold the old logo; they can only be replaced by
uploading new PNGs via the GitHub website (the GitHub connector cannot push
binary files). The manifest and favicon now use `icon.svg` (new logo) instead.
