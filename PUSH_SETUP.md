# Connect Pro — Server Push setup (review A-F21)

Server push lets a notification reach a phone **while the app is closed**:
a new lead assigned to an employee, or a sale confirmed by a teammate for
the admin. Until this is deployed, notifications only work while the app is
open or after a login (local + Realtime).

**Status: code is ready in this repo (Test branch). Nothing is deployed
yet — the steps below need Ricky's go-ahead, one Supabase tab share, and
a Vercel env var.**

## What already exists (no deploy needed)

- `supabase/functions/send-push/index.ts` — the Edge Function. It reads
  `push_subscriptions` and sends Web Push for:
  - `leads` INSERT / re-assign → the assigned employee (`/employee/leads`)
  - `sales_records` UPDATE into Confirm → all admins (`/admin/sales`
    with `?celebrate=…`, so tapping replays the celebration overlay)
  - `sales_records` INSERT of a **single** Confirm sale → all admins
    ("Sale closed"), only when `source_file` is `manual-entry`
    (Add Sale) or `pending-gate` (Pending approve). A **bulk upload**
    INSERT (`source_file` = the uploaded file name) is skipped — no
    notification to anyone. A single Pending insert stays silent and
    pushes later via the UPDATE into Confirm. (2026-12-18)
  - Expired subscriptions (browser returns 404/410) are deleted.
- `public/sw.js` — already has the `push` handler (shows the notification)
  and the `notificationclick` handler (opens/focuses the app). No change.
- `src/lib/pushNotifications.ts` — the app already saves each user's
  subscription to `push_subscriptions` when they tap Allow, and
  `ensurePushSubscription()` now silently re-saves it on login for users
  who allowed notifications *before* the VAPID key existed.
- `push_subscriptions` table — already exists in the Calling project
  (`additional-schema.sql` §5).

## Deploy steps (do in order)

### 1. Generate a VAPID key pair (once, free)

On any machine with Node:

```bash
npx --yes web-push generate-vapid-keys
```

This prints a public key and a private key. **Never commit the private
key anywhere, never paste it in chat.** Keep both somewhere safe — the
public key goes to Vercel, the private key only to Supabase.

### 2. Set Supabase secrets (Calling project)

In the Supabase dashboard → project **Connect Pro (Calling, 1st project)**
→ Edge Functions → Secrets (or via CLI: `supabase secrets set …`):

| Secret | Value |
|---|---|
| `VAPID_PUBLIC_KEY` | public key from step 1 |
| `VAPID_PRIVATE_KEY` | private key from step 1 |
| `PUSH_WEBHOOK_SECRET` | any long random string you invent (e.g. `openssl rand -hex 32`) — the webhooks must send it as a Bearer token |
| `VAPID_SUBJECT` | optional, defaults to `https://connect-pro-delta-one.vercel.app/` |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically
by Supabase when the function is deployed — do not set them by hand.

### 3. Deploy the function (Calling project)

```bash
supabase link --project-ref <calling-project-ref>
supabase functions deploy send-push --no-verify-jwt
```

`--no-verify-jwt` is required: database webhooks cannot mint a JWT, so
the function authenticates with `PUSH_WEBHOOK_SECRET` instead (checked
in the code). The function URL will be:

```
https://<calling-project-ref>.supabase.co/functions/v1/send-push
```

### 4. Set the Vercel env var (Test branch)

In Vercel → project `connect-pro` → Settings → Environment Variables,
add for **Production + Preview**:

| Variable | Value |
|---|---|
| `VITE_VAPID_PUBLIC_KEY` | the same public key from step 1 |

Then redeploy the Test branch. Until the redeploy, browsers still have
no key and `enablePushNotifications` keeps returning local-only — nothing
breaks, server push just stays off. After redeploy, every user who has
already allowed notifications gets a subscription saved silently on their
next login (`ensurePushSubscription`); new users get it when they tap Allow.

### 5. Add database webhooks (two projects)

**Calling project** (leads) — Dashboard → Database → Webhooks → Create:
- Name: `push-lead-assigned`
- Table: `public.leads`, Events: INSERT + UPDATE
- Type: HTTP Request, Method: POST
- URL: the function URL from step 3
- HTTP Headers: `Authorization: Bearer <PUSH_WEBHOOK_SECRET>`,
  `Content-Type: application/json`

**Sales project (`connect-pro-sales`)** — same screen, second webhook:
- Name: `push-sale-confirmed`
- Table: `public.sales_records`, Events: **INSERT + UPDATE**
  (changed 2026-12-18 — INSERT is needed so a single Add Sale /
  Pending-approve Confirm sale pushes; the function itself filters
  out bulk-upload INSERTs by `source_file`, so a bulk upload still
  sends no notification to anyone)
- Same URL and headers as above (the function lives in the Calling
  project; the sales project just calls it).

### 6. Test it

From any machine (replace the URL, secret and a real user id):

```bash
curl -X POST https://<calling-project-ref>.supabase.co/functions/v1/send-push \
  -H "Authorization: Bearer <PUSH_WEBHOOK_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{"user_id":"<uuid>","title":"Test push","body":"If you see this, server push works.","url":"/"}'
```

The phone should show the notification even with the app closed.
Then do a real end-to-end check: assign a lead to someone whose app is
closed, and confirm a sale while the admin's app is closed.

## Free-tier check

- Edge Functions: **500,000 invocations/month free**. A ~10-person team
  makes a few dozen pushes a day — far inside the limit, and on a
  **separate meter from Realtime** (2M messages/month). Realtime use is
  unaffected.
- VAPID keys are free; Google/Apple charge nothing for push delivery.
- iOS only: push needs iOS 16.4+ **and** the app installed on the Home
  Screen; a Safari tab cannot subscribe. Android/Chrome works without
  installing, once permission is granted.

## If something goes wrong

- **401 from the function** → the `Authorization` header does not match
  `PUSH_WEBHOOK_SECRET`. Check the webhook headers and the secret.
- **500 "VAPID keys not configured"** → step 2 secrets are missing or the
  function was deployed before they were set (redeploy after setting them).
- **No push arrives, function returns `sent: 0`** → the user has no saved
  subscription: they must open the app once after the Vercel redeploy
  (login re-saves it silently) or tap Allow again.
- **Function logs**: Supabase dashboard → Edge Functions → send-push →
  Logs, or `supabase functions logs send-push`.

## Lead completed on the Calling page → "Sale closed" push + Pending Sales gate (2026-12-08)

- The same function also handles `leads` UPDATE where `status` moves into
  `Complete`: it pushes **"Sale closed"** to **all admins**, with the
  employee's name, the customer name and the phone. Tapping it opens
  **`/admin/sales/pending`** — the new Pending Sales gate tab.
- Completing a lead does NOT create a sale record. The sale is created only
  when the admin reviews the lead in Pending Sales and approves it — see
  SALES_SETUP.md §8.6.
- Field-name fix (2026-12-08): the Complete handler (and the assign handler)
  originally read `record.customer_name` / `record.customer_phone`, but the
  `leads` table stores `name` / `phone` — so those pushes would have arrived
  with no customer name or phone. Both now read `record.name` / `record.phone`.
  (`sales_records` really does have `customer_name` / `customer_phone`, so
  the sale-Confirm branch was already correct.)
- After changing this code, **redeploy the function** through the dashboard
  editor (same steps as §4) — the deployed function does not update itself
  when the repo changes.

## New announcement → push to everyone (2026-12-08)

- The function also handles `announcements` INSERT: it pushes **"📢 New
  announcement"** (body = the announcement title) to **every active user**
  except the admin who posted it, opening **`/announcements`**. Only INSERT
  counts — editing or deleting an announcement stays silent.
- Third database webhook, in the Calling project:
  `push-announcement` — `public.announcements`, INSERT only, same URL and
  same `Authorization: Bearer <PUSH_WEBHOOK_SECRET>` header as the other
  two webhooks. The header value is copied from an existing webhook — the
  secret itself is not stored in the repo.
- Until this is deployed, announcements only appear inside the app (the
  Announcements page and the Recent Activity list on login).

## Single sale pushes, bulk upload silent (2026-12-18)

- Ricky's rule: **bulk upload = no notification to anyone; single
  sale = notification.** Implemented with the existing `source_file`
  markers — no schema change: `manual-entry` (Add Sale) and
  `pending-gate` (Pending approve) INSERTs push "Sale closed" to all
  admins when the sale is Confirm; any other `source_file` (a bulk
  file name) is skipped with a clear reason in the function response.
  A single Pending insert does not push yet — it pushes on the later
  UPDATE into Confirm (existing path, unchanged).
- App-open celebration (`CelebrationSystem`) follows the same rule and
  works as soon as the frontend (Test) is deployed.
- ⚠ **Not live until redeployed:** the push change needs (1) this
  function redeployed in Supabase (Calling project, dashboard editor
  or CLI, JWT verification OFF) and (2) the `push-sale-confirmed`
  webhook in the sales project changed from UPDATE-only to
  **INSERT + UPDATE**. Until both are done, single-sale INSERTs will
  not push with the app closed (the old deployed function skips all
  INSERTs, and the old webhook never sends them). Nothing here has
  been deployed as part of this change.
