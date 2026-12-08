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

Needs a backend / push server (CODE READY, NOT DEPLOYED — see PUSH_SETUP.md):
- ⏳ New lead assigned to you while the app is closed — `supabase/functions/send-push/`
  reads `push_subscriptions` and sends Web Push on `leads` inserts/re-assigns.
- ⏳ New sale added by a team member, for the admin, while the app is closed —
  the same function pushes on a `sales_records` status change into Confirm.
- ⏳ Field boy collection pending — "₹X pending from N customers" (not built yet;
  needs a new trigger/event in the same function).
- ⏳ Incentive earned on a Confirm sale (not built yet; same as above).

Deploy is pending Ricky's go-ahead: generate a VAPID key pair, set
`VAPID_PUBLIC_KEY` in Vercel, keep `VAPID_PRIVATE_KEY` + `PUSH_WEBHOOK_SECRET`
as Supabase secrets, deploy the function, and add the two database webhooks
(leads in the Calling project, sales_records in connect-pro-sales). Full
steps in PUSH_SETUP.md. Until then, the ⏳ items cannot arrive while the app
is closed — only the ✅ / 💡 local ones work, and only while the app is open
or after a login. The app is already ready on its side: subscriptions are
saved on Allow, and `ensurePushSubscription()` silently re-saves them on
login for users who allowed notifications before the VAPID key existed.

## PWA icon note

The installed PWA caches its icon. After redeploy, an already-installed app
may keep showing the old icon — remove the app from the home screen and
add it again to pick up the new logo. The old `icon-192.png` / `icon-512.png`
files on GitHub still hold the old logo; they can only be replaced by
uploading new PNGs via the GitHub website (the GitHub connector cannot push
binary files). The manifest and favicon now use `icon.svg` (new logo) instead.
