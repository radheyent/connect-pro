# Connect Pro — Sales Dashboard Setup (2nd Supabase project: HR + Sales)

All of this work is on the **Test** branch only. Nothing here touches `main`.

## 1. Create the 2nd Supabase project

1. Supabase Dashboard → New project. Name it e.g. `connect-pro-sales` (HR + Sales).
2. Wait for it to finish provisioning. Copy its **Project URL** and **anon public key**
   from Settings → API.

> The free tier allows 2 active projects. The `match` project was deleted,
> so there is now a free slot for this one.

## 2. Run the SQL — in the 2nd project ONLY

1. In the **new** project, open SQL Editor → New Query.
2. Paste the whole of `sales-setup.sql` (repo root) and Run.
3. It creates `sales_records` and `sales_uploads`, indexes, a duplicate-guard
   unique index, and RLS policies. Run the VERIFY block at the bottom of the
   file to confirm both tables exist.
   `sales_records` has `expense` (visit charge) and `credit` (amount
   collected) columns. The old `revenue` column is kept in the table
   only for rows uploaded before this change — it is never shown in
   the UI and every write sets `revenue = expense`. If the project
   already has a `sales_records` table from before this change, run
   the MIGRATION block at the end of `sales-setup.sql` instead of
   recreating the table: it adds `expense`/`credit`, copies the old
   visit-charge values (`expense = revenue`), and moves the
   duplicate-guard index from `revenue` to `expense`.

**Never run this in the Calling (1st) project.**

## 3. Add the env vars

Locally (`.env`, never committed):

```env
VITE_SALES_SUPABASE_URL=https://<your-2nd-project-ref>.supabase.co
VITE_SALES_SUPABASE_ANON_KEY=<anon key of the 2nd project>
```

In Vercel (Test deployment): Project → Settings → Environment Variables →
add the same two keys for **Production + Preview**, then redeploy the Test
branch.

Until these are set, the Sales pages show a "not configured" message instead
of crashing — that is intentional.

## 4. Upload the old month-wise data (Google Sheet "All_Sales_Data")

The sheet has one tab per month (e.g. Nov 2026). Upload **one month
tab at a time** — month = the tab name:

1. In Google Sheets, open that month's tab → File → Download → **.xlsx**
   (or .csv).
2. In Connect Pro, log in as Admin → **Sales** → **Upload Sales** tab.
3. Pick the month (YYYY-MM) and type the sheet/tab name (e.g. `Nov 2026`).
4. Choose the file. It is parsed in the browser — nothing is uploaded
   anywhere except into the Sales project.
5. **Map columns** — the exact sheet headers (Table1_12, cols A–J)
   are guessed automatically:

   | Sheet header | Sales field |
   |---|---|
   | Date | sale_date (DD/MM/YYYY) |
   | Employee | employee_name |
   | Closed By | closed_by (name only, not linked to a user) |
   | CustomerName | customer_name |
   | CustomerNo | customer_phone (text, 10-digit phone) |
   | ActivationType | activation_type (MNP / New / P2P — P2P = prepaid to postpaid) |
   | Remarks | remarks |
   | Final Remarks | final_remarks |
   | Revenue | expense — visit charge (always >= 0; an old sheet's -100 becomes Expense 100 on upload) |
   | Revenue Remakrs [sic] | revenue_remarks — shown in the UI as "Expense Remarks" (DB column name unchanged) |
   | Credit | credit — amount collected from the customer (always >= 0; a negative value becomes positive on upload). If a file has no Credit column, every row gets credit = 0 and it is entered later in Add Sale / Edit |

   There is **no Plan and no Status column** in the sheet, and none
   in the app. No Reason column either (dropped per Ricky).
   If a file has **no Credit column**, the collected amount is not
   in the uploaded data, so every uploaded row gets `credit = 0`
   and the preview says so ("No Credit column in this file").
   Add a Credit column to the sheet (header "Credit") and it is
   mapped and uploaded automatically — Credit is also entered
   later, per sale, in Add Sale / Edit.
   Columns left as "Ignore" are kept verbatim in the row's `raw`
   JSONB, not lost.
6. **Preview** the first 10 rows. Check the Result column.
   Each row's month comes from **its own sale_date** — if a row's
   date belongs to a different month than the one you picked, the
   preview flags it ("OK — month 2026-11") instead of silently
   saving it under the wrong month. If the file has more than one
   tab, only the **first tab** is imported and the other tab names
   are shown — upload each tab separately.
7. Click **Upload**. Rows are inserted in batches of 100, and a row is
   written to `sales_uploads` with inserted / skipped counts.

### How employees are matched

The sheet has **no employee code or email column — name only**.

- By employee name — case-insensitive exact match against
  `user_profiles` (full name, or first name when unambiguous).
- Explicit aliases: **"Manisha 1" = Manisha Josrotia (EMP5556)** and
  **"Manisha 2" = Manisha2 (EMP5510)**, and **"Naveen" = Naveen Vashisht**.
  "Manisha" alone is never guessed — it is ambiguous.
- **Inactive (Disabled) employees are matched too** — e.g. Tara's Nov
  rows upload instead of skipping as "Employee not found". They are
  shown as "(Disabled)" in the preview and can be picked in Add Sale
  / Edit for past entries. Nobody is reactivated by this.
- "Closed By" is **not** resolved to a user — it is stored as a
  plain name string. A field boy named in Closed By does **not**
  get to see that row in My Sales; only the row's Employee does.
- **Unmatched rows are skipped and listed, never guessed.** If a row is
  skipped, fix the name in the sheet (or add the employee in
  Connect Pro first) and re-upload that month — duplicates are skipped
  automatically (same employee + date + customer phone + expense).

## 5. Where to see it

- Admin: **Sales** (`/admin/sales`) — one side-menu entry, with five
  tabs inside the Sales area: **Sales** (the dashboard),
  **Add Sale** (`/admin/sales/entry`), **Upload Sales**
  (`/admin/sales/upload`), **Reports** (`/admin/sales/reports`)
  and **Follow-ups** (`/admin/sales/follow-ups`). Each tab is its
  own clean page — reports and daily work are NOT stacked on the
  Sales tab any more, so nothing looks messy.
  - **Sales** tab — summary cards (Total Sales, Total Expense,
    Total Credit, MNP/New/P2P, Confirm/Cancel/Pending —
    compact ~20% smaller cards), month / date-range / employee /
    ActivationType (MNP/New/P2P) / Closed By filters, sort
    (date / expense / credit), pagination, search
    (customer / phone / employee / Closed By / remarks / final remarks /
    expense remarks / activation), and Total Expense + Total Credit
    cards (Expense and Credit are always >= 0 — Dr/Cr are separate,
    no minus amounts). The Employee filter dropdown itself is
    searchable (name / EMP code). All admin-only — employees/field
    boys never see this view.
    **Edit/Delete:** every row has Edit (pencil) and Delete (trash) —
    Edit opens the same form as Add Sale, prefilled, and re-derives the
    month from the new date; Delete asks for confirmation first.
    **Bulk delete:** tick the checkbox on one or more rows (header
    checkbox selects the whole current page) and a "Delete (N selected)"
    button appears above the table — it asks for confirmation first.
    Selection is for the current page only and clears on page/filter
    change. Admin only.
    Employees/field boys have no edit/delete. **Export CSV** downloads
    the currently filtered rows with the exact sheet headers.
    **Status counts:** the summary cards show Confirm / Cancel /
    Pending totals, and every row in the sales table has a
    Status pill. Status is **derived, not stored** — see §5.1 below.
  - **Add Sale** tab — per-day manual single entry:
    pick the date (defaults to today), employee (searchable dropdown —
    type a name or EMP code to filter the list), Closed By (field boy),
    customer name + 10-digit number, ActivationType (MNP/New/P2P — P2P = prepaid to postpaid), remarks,
    Expense — Visit charge (always 0 or more — no negative values) and Credit — if collected
    (amount collected from the customer, 0 if nothing collected). Month is derived from the
    date, so a sale added today lands in this month. After saving, date + employee
    + Closed By stay filled, so the next sale is fast to add. Saving the
    the same sale twice is blocked by the duplicate guard ("This sale already exists").
  - **Upload Sales** tab — see step 4 above (month-wise .xlsx/.csv upload).
    The preview table has its own search box (customer / employee /
    phone / Closed By / activation / remarks) to find rows before uploading.
  - **Reports** tab (`/admin/sales/reports`) — all report sections,
    each in its own card, with its own period filter (month / all
    months / date range) for the Employee Performance table and the field
    boy collection:
    - **Month-wise Sales:** a **Current vs Previous month**
      comparison strip (expense, credit and sales count, with ₹ and %
      difference — green up, red down) and one row per month present
      in the data, newest first: sales, expense, credit, MNP / New /
      P2P, Confirm / Cancel / Pending, Incentive, and the
      month's top employee (name + expense, by expense). **Click a
      month row to open the Sales tab filtered to that month.**
      The month-wise totals are aggregated in code from paginated
      batches of light columns — no view / RPC / extra SQL is needed
      (see the comment at the top of
      `src/components/sales/salesAdminShared.tsx`).
    - **Employee Performance:** Confirm / Cancel / Pending
      counts and an Incentive column per employee, with Expense and
      Credit as the last columns, **with its own search box (name /
      EMP code)**.
    - **Field Boy Collection:** per Closed By — total sales, total
      Expense, total Credit, Credit pending (see §8.3); expand a row
      for the pending customers list.
    - **Incentive Rates:** set the ₹ per Confirm sale for MNP / New /
      P2P (see §8.5).
  - **Follow-ups** tab (`/admin/sales/follow-ups`) — daily work:
    **Pending Follow-ups** (see §8.1) and **Daily Targets**
    (see §8.2).
- Employee: **My Sales** (`/employee/sales`) — only rows where
  Employee = the logged-in employee (scoped by employee_id).
  Heading "My Sales". Same filters as the admin view (month /
  date-range / Closed By / ActivationType, search), 30 rows per
  page, current month default, Export PDF below the table
  (own rows only). No edit/delete.
- Field Boy: **My Closed Sales** (`/field-boy/sales`) — a FRESH
  separate view (`FieldBoyClosedSalesView.tsx`, NOT the employee
  My Sales view, which is untouched). Only the sales HE CLOSED
  (Closed By = his own name — full name + first name, "Naveen"
  = Naveen Vashisht). Heading "My Closed Sales". Same layout
  as My Sales (chips, compact table, 30 per page, current month
  default, Export PDF below the table). No edit/delete.
- Dates everywhere (Admin Sales tab, Reports, Follow-ups,
  Upload preview, My Sales, My Closed Sales) show short
  **Day + Month** ("05 Dec") with the full date ("05 Dec 2026")
  on hover — one format in all three views.

## 5.1 How sale status is derived (no status column)

The sheet has **no status column**, and none was invented in the
database — status is derived from **Final Remarks only**, in code
(`deriveSaleStatus()` in `src/lib/supabaseSales.ts`). The Remarks
column is NOT used for status. Matching is case-insensitive, checked
in this order:

| Final Remarks | Status |
|---|---|
| blank / empty | Confirm |
| contains "cancel" (covers "Cancelled") | Cancel |
| contains "pending" | Pending |
| any other text | Confirm |

So a row whose Final Remarks is blank is **Confirm**, "Pending" is
Pending, and "Cancelled" is Cancel. The derived status appears as a
pill in the sales table, in the summary cards, in the Employee
Performance table, and in the month-wise table — all from the same
helper, so they can never disagree. If the sheet ever gains a real
status column, replace this helper with a column read instead of
changing every view.

> **Rejected was removed completely on 2026-12-05 (Ricky's call):**
> there is no Rejected status, column, count or pill anywhere in the
> Sales UI any more. A row whose Final Remarks says "Rejected"
> contains no cancel/pending keyword, so under the rule above it now
> derives as Confirm. No data was deleted — only the status display
> changed.

## 5.2 Expense and Credit — what they mean

The sheet's old **Revenue** column (0, 100 — and -100 in old
sheets) **is the visit charge**, so it is stored as `expense` —
not as revenue. The **Revenue column no longer exists anywhere
in the UI**: tables, summary cards, sort options, per-employee
totals, month-wise stats and CSV export all show **Expense**
(visit charge) and **Credit** instead.

**No negative amounts — Expense and Credit are always >= 0.**
Dr/Cr are separate, so a minus amount never appears: an old
sheet's **-100 becomes Expense 100 on upload** (the preview
says so), the Add Sale / Edit form rejects a negative with
"Negative values are not allowed", and the database enforces it with
`CHECK (expense >= 0)` / `CHECK (credit >= 0)` — the migration
block in `sales-setup.sql` first converts any already-stored
negative values with `ABS()` before adding the checks.

| Field | Meaning | Where it comes from |
|---|---|---|
| `expense` | Visit charge for the sale (always >= 0; old -100 → 100) | Sheet's Revenue column on upload; Expense field in Add Sale / Edit |
| `credit` | Amount collected from the customer | Sheet's Credit column on upload (0 if the file has no Credit column); entered in Add Sale / Edit ("Credit — if collected") |
| `revenue_remarks` | Note about the visit charge | Sheet's "Revenue Remakrs" column; shown in the UI as **"Expense Remarks"** (DB column name unchanged, so old rows keep working) |
| `revenue` (legacy) | Old visit-charge values, kept only for backward compatibility | Never shown in the UI; every Add / Edit / Upload write sets `revenue = expense` |

**Field boy linkage — BUILT (see §8.3):** the Reports tab
(`/admin/sales/reports`) now has a "Field Boy Collection" section grouping these same expense
/ credit values per field boy by the "Closed By" name on each sale
(total Expense, total Credit, and Credit pending = credit 0 and
status Confirm or Pending). A field boy also has his own
**My Closed Sales** view (`/field-boy/sales`) showing only the
sales he closed. No expenses page was built in this
change and `field_expenses` was not touched.

## 6. The honest RLS limitation

The 2nd project has **no auth session** — login lives in the Calling
project, so `auth.uid()` is always NULL there and RLS cannot say
"this employee may only see their own rows". The policies in
`sales-setup.sql` therefore allow app access, and per-employee access
is enforced **in the app** (`src/lib/supabaseSales.ts` —
`salesEmployeeFilter()` adds `.eq('employee_id', <logged-in UUID>)`
to every non-admin query).

That means: an employee using the app normally can only ever see their
own sales. But someone who took the 2nd project's anon key and called
its API directly could read other employees' rows. That is a known,
accepted limitation of this two-project split. If it ever becomes
unacceptable, the fix is a small backend (Edge Function / API route)
that checks the Calling project's session before querying Sales —
it cannot be fixed with RLS alone in this project.

## 7. What is NOT in this build

- **No HR tables.** Their `CREATE TABLE` does not exist in this repo,
  so `sales-setup.sql` does not invent them. HR (attendance etc.) is
  migrated separately, from the live 1st project's real schema.
- **No changes to existing pages.** Calling, HR, attendance and
  conveyance behaviour are untouched.

## 8. New features (Dec 2026) — follow-ups, daily targets, field-boy collection, duplicate warning, incentives

All five are admin-only except where noted. They need the new
columns / tables in `sales-setup.sql`: if the 2nd project was
already created, run the **"MIGRATION 2"** block at the bottom of
`sales-setup.sql` (it adds `follow_up_date` and creates
`sales_targets` + `sales_incentive_rates` if missing — safe to run
more than once). New projects get everything from the main script.

### 8.1 Pending Follow-ups (`follow_up_date` on `sales_records`)

- New column `sales_records.follow_up_date DATE` (nullable, optional).
  Set in the Add Sale / Edit form ("Follow-up Date (optional)").
- The **Follow-ups tab** (`/admin/sales/follow-ups`) has a **"Pending Follow-ups"** section:
  Pending-status rows that have a follow-up date, earliest date
  first — so **overdue first**, highlighted red ("Overdue" = date
  before today). Rows without a date are not follow-ups and do not
  appear here.
- **Mark done** sets `final_remarks = 'Confirmed'` (status is
  derived from remarks text — see §5.1 — so the row becomes
  Confirm) and clears the follow-up date. **Clear date** only
  removes the date; the sale stays Pending.
- Employee **My Sales** shows the same list, but only the
  employee's own rows (scoped with `salesEmployeeFilter`), read-only
  — only Admin can mark a follow-up done. A field boy's
  **My Closed Sales** shows only the Pending follow-ups from
  sales he closed (scoped by Closed By name).

### 8.2 Daily Targets (`sales_targets`)

- New table `sales_targets`: `employee_id UUID`, `target_date DATE`,
  `target_count INT >= 0`, `created_by UUID` (admin, audit only),
  `UNIQUE (employee_id, target_date)` — one target per employee
  per day. No FK to `auth.users` (same reason as `sales_records` —
  this project has no auth users).
- Admin sets **today's target per employee** from the Follow-ups tab
  (`/admin/sales/follow-ups`, "Daily Targets" — number input + Save). Each row shows
  target vs achieved with a progress bar and %.
- **RULE — achieved = ALL of the employee's sales with
  `sale_date = today`, every status counts (Cancelled too).**
  The rule is written in the UI next to the table.
- The employee sees it on My Sales as **"Today's target: X of Y"**
  with the same progress bar (own sales only).

### 8.3 Field Boy Collection (grouped by Closed By)

- Admin section **"Field Boy Collection"** on the Reports tab
  (`/admin/sales/reports`), grouped by the `closed_by` name (Ram,
  Kunal, Ritik, Vikrant, Naveen Vashisht — text only, never
  resolved to a user). Per field boy: total sales closed, total
  Expense, total Credit collected, and Credit pending. It follows
  the Reports tab's own period filter (month / all months /
  date range).
- **RULE — Credit pending = rows where `credit = 0` AND status is
  Confirm or Pending.** The pending amount per customer is that
  row's `expense` (visit charge). Cancelled rows are
  never pending, and a row with any credit collected is not pending.
  The definition is written in the UI above the table.
- Clicking / expanding a field boy row shows the per-customer
  pending list: customer name, phone, pending amount (= expense),
  status.

### 8.4 Duplicate number — same date hard stop, dusri date admin confirmation

Corrected 2026-12-18 (Ricky): duplicate entry par notification
zaroor aayega, lekin hard stop sirf same date par hai. Admin ke
paas hi rights hai ki duplicate entry system mein ho ya nahi.

- **Same phone + SAME sale_date** already in `sales_records` →
  immediate **hard stop** for everyone, admin included, no
  override. Red warning: "⚠ Same date par ye number already hai
  — duplicate entry save nahi hogi (hard stop)".
- **Same phone, DIFFERENT date** → amber warning listing the
  existing sale(s) (customer / date / employee / activation).
  Only an **admin** may tick "Admin confirmation — duplicate
  number ki entry save karo" and save; without ticking, save is
  blocked with a toast. Non-admin (employee / field boy) is
  blocked entirely, no checkbox.
- **Add Sale / Edit / Pending approve** (`SalesRecordForm`): live
  warning as soon as a 10-digit number is typed, classified by
  the current sale date (date badalne par reclassify hota hai),
  plus a fresh re-check right before save; if that check itself
  fails, the save is blocked with "Duplicate check fail ho gaya
  — dobara try karo". In Edit mode the row being edited keeps
  its own number; changing to another existing number follows
  the same two rules by date.
- **Bulk upload** (`SalesUploadPage`): same phone + same date
  (system mein ya file mein repeat) rows are **hard skipped**.
  Dusri-date duplicate rows preview mein warning ke saath
  dikhti hain aur sirf tab upload hoti hain jab admin preview
  mein "Admin confirmation — duplicate number wali rows bhi
  upload karo" tick kare; tick nahi to wo rows skip, count +
  example numbers ke saath warning/result. Upload ke time
  re-check bhi hota hai. Bulk upload sends **no notification to
  anyone** — only a single sale notifies (see PUSH_SETUP.md /
  NOTIFICATIONS.md).
- **Pending Sales "Add another number"**: naya number best hai;
  same number same date par hard stop, dusri date par admin
  confirmation lagega.
- **No unique index on `customer_phone` alone** — it would block
  admin-confirmed different-date duplicates.
  `sales-duplicate-phone-unique.sql` is now only a read-only
  duplicate-finder query (NOT run).

### 8.5 Incentive Auto-Calculation (`sales_incentive_rates`)

- New table `sales_incentive_rates`: `activation_type TEXT PRIMARY
  KEY CHECK (MNP / New / P2P)`, `rate NUMERIC >= 0` — ₹ per sale.
  Seeded with 0 for all three types, so the app works before the
  admin sets any rate.
- Admin sets the per-sale rate for MNP / New / P2P from the Reports
  tab (`/admin/sales/reports`, "Incentive Rates" — one input per type + Save).
- **RULE — Incentive is paid only on Confirm sales:**
  incentive = (Confirm MNP × MNP rate) + (Confirm New × New rate)
  + (Confirm P2P × P2P rate). Cancel / Pending earn
  nothing. The short note "Incentive is paid only on Confirm sales."
  is shown under the Employee Performance table.
- The **Employee Performance table** gains an **Incentive** column
  (same formula, per employee, for the selected period), and the
  **month-wise summary** shows total incentive per month.
  Changing a rate re-computes both (the month-wise summary reads
  the current rates when it loads).

### 8.6 Pending Sales — the gate between a completed lead and a confirmed sale

- New Admin tab **Pending Sales** (`/admin/sales/pending`, second tab in
  Sales). It lists Complete leads that have NOT been added to Sales yet.
  A sale only becomes a sale when the admin reviews it here and approves it.
- **Matching is by customer phone ONLY** — the date does not matter (Ricky,
  2026-12-08). Once any sale exists for that phone, the lead leaves the
  gate. There are no old leads in the system, so no date cut-off is needed.
- No new table / SQL / schema change: the gate is derived from `leads`
  (Calling project, `status = 'Complete'`) minus `sales_records`
  (Sales project, by `customer_phone`).
- The admin reviews one lead at a time — customer, phone, assigned employee,
  completion date, operator and notes are already filled in — and completes
  the missing details, mainly Activation Type, Closed By, Expense (visit
  charge) and Credit (collected). One action: **"Approve & Add to Sales"**.
- **Final Remarks blank = Confirm sale; "Pending" = Pending sale.** A Pending
  sale is later confirmed from the Sales tab, never from the gate — a Pending
  sale never stays in the gate.
- **Port code: no entry is created for it anywhere.** The port code goes
  into TRAI's application, and the admin changes Pending to Confirm manually
  in Sales after the sale is confirmed. (The old "Port code" hint in the
  form's Remarks placeholder was removed.)
- **Multi-number customers:** if a customer takes 2 or more numbers, the
  admin can add another sale for the same customer right after approving —
  "Add another number for this customer" reopens the form with the same
  customer details, only the number / connection type / amounts are fresh.
- **Incentive stays manual** for this feature — no incentive logic changed.
- **Wrongly completed leads** leave the gate when their lead status is
  changed back from Complete in Lead Management; there is no separate
  dismiss button in the gate.
- **Completion date:** `leads.completed_date` is now set whenever a lead
  becomes Complete — from the employee call-save, the employee edit, the
  admin edit in Lead Management, and the field-boy Complete action (which
  already set it). Dashboards/reports already read this column.
- **Notification:** completing a lead from the Calling page pushes
  "Sale closed" to all admins (see PUSH_SETUP.md); tapping it opens this tab.

## 9. Optional SQL files — run in the 2nd project ONLY, when approved

These three files were added in the Dec 2026 review batch. None of
them is required for the app to work — the app falls back safely
when they have not been run. Run them in the **connect-pro-sales**
project (never in the Calling project), in this order:

- `sales-aggregates.sql` — server-side aggregates: `sales_month_summary()`,
  `sales_period_summary(...)`, `sales_collection_summary(...)`.
  The dashboard tries these RPCs first and falls back to the
  browser aggregation with identical numbers if they are not there.
  Run it to stop downloading all rows for the summary cards.
- `sales-audit.sql` — `sales_audit` table (who edited / deleted which
  sale, when, with the old and new values). The app writes audit rows
  on Edit/Delete and silently skips the write if the table does not
  exist, so Edit/Delete never break. Run it to start keeping history.
- `sales-closed-by-id.sql` — adds `closed_by_id uuid` to
  `sales_records` and backfills it from `user_profiles` by name.
  **Needs Ricky's go-ahead before running** (schema change), and the
  app is NOT wired to it yet — after running it, the app still scopes
  field boys by name until the switch is verified and approved.
  The backfill cannot run inside the Sales project alone because
  `user_profiles` lives in the Calling project — see the notes inside
  the file.
