-- ════════════════════════════════════════════════════════════════════════════
-- CONNECT PRO — SALES DASHBOARD SCHEMA (2nd Supabase project: HR + Sales)
-- ════════════════════════════════════════════════════════════════════════════
-- Run this ONCE in the NEW (2nd) Supabase project ONLY — SQL Editor →
-- New Query → paste all → Run. NEVER run this in the Calling (1st) project.
--
-- What this creates:
--   sales_records — one row per sale, uploaded from the month-wise
--                   Google Sheet ("All_Sales_Data") via the Admin
--                   Upload Sales page in the app.
--   The columns match the sheet's Table1_12 EXACTLY (cols A-J):
--     Date | Employee | Closed By | CustomerName | CustomerNo |
--     ActivationType | Remarks | Final Remarks | Revenue |
--     Revenue Remakrs [sic — "Remakrs" in the sheet]
--   There is NO Plan / Status column in the sheet, so there is
--   none here either. The sheet's Revenue column IS the visit
--   charge (0, 100 — and -100 in OLD sheets, which becomes
--   Expense 100 on upload), so it is stored as `expense` here.
--   Expense and Credit are ALWAYS >= 0 — Dr/Cr are separate,
--   so there are NO negative amounts anywhere in Sales.
--   `credit` is the amount collected from the customer — the
--   sheet has NO collected-amount column, so credit is 0 on
--   upload and is entered / edited later in Add Sale / Edit.
--   `revenue` is kept ONLY as a legacy column for rows that were
--   uploaded before this change; it is never shown in the UI and
--   every write sets revenue = expense. CustomerNo is stored
--   as TEXT (10-digit phone, never a number).
--   sales_uploads — one row per upload batch (audit trail).
--
-- What this does NOT create:
--   HR tables (attendance, employee_details, employee_payroll,
--   salary_slips, incentives, ...). Their CREATE TABLE does not
--   exist in this repo — it was never checked in — so it must not
--   be invented here. HR tables are migrated separately, from the
--   live 1st project's real schema, when Ricky says so.
--
-- ── HOW EMPLOYEES ARE LINKED (the important part) ─────────────────────────
--   Every sale stores employee_id = the SAME UUID as auth.users(id) /
--   user_profiles.id in the CALLING (1st) project. That UUID is the
--   only link between Calling and Sales/HR. employee_name and
--   employee_code (e.g. EMP5510) are stored as display text only —
--   they are never used as the link, and a name change never breaks it.
--   There is intentionally NO foreign key to auth.users here: the 2nd
--   project has no auth users of its own (login lives in the 1st
--   project), so a REFERENCES auth.users(id) FK could never work.
--
-- ── HONEST RLS NOTE (read this before assuming anything) ───────────────────
--   RLS is enabled on both tables below, but it CANNOT enforce
--   per-employee access in this project: there is no auth session
--   here (no login, no auth.uid()), so no policy can say
--   "employee_id = auth.uid()". The policies below therefore allow
--   access only through the anon key the app uses, and the real
--   per-employee enforcement is APPLICATION-LEVEL: every query in
--   the app goes through src/lib/supabaseSales.ts
--   (salesEmployeeFilter), which adds .eq('employee_id', <logged-in
--   UUID>) for every non-admin user. An employee who called the
--   2nd project's API directly with the anon key could read other
--   employees' rows — that is a known, accepted limitation of
--   this two-project split. If that ever becomes unacceptable,
--   the fix is a small backend (Edge Function / API route) that
--   checks the Calling project's session before querying Sales —
--   it cannot be fixed with RLS alone in this project.
-- ════════════════════════════════════════════════════════════════════════════


-- ────────────────────────────────────────────────────────────────────────────
-- 1. sales_records
-- ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.sales_records (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_date      DATE NOT NULL,
  month          TEXT NOT NULL,              -- 'YYYY-MM', e.g. '2026-11'
  employee_id    UUID NOT NULL,              -- = auth.users(id) / user_profiles.id in the CALLING project
  employee_name  TEXT,                       -- display only
  employee_code  TEXT,                       -- display only, e.g. 'EMP5510'
  role           TEXT CHECK (role IN ('employee', 'field_boy')),
  closed_by      TEXT,                       -- sheet "Closed By": field-boy-side name, stored as text only
  customer_name  TEXT,
  customer_phone TEXT,                       -- TEXT: 10-digit phone, never a number
  activation_type TEXT CHECK (activation_type IS NULL OR activation_type IN ('MNP', 'New', 'P2P')),
  remarks        TEXT,
  final_remarks  TEXT,
  expense        NUMERIC(12, 2) DEFAULT 0 CHECK (expense >= 0),  -- visit charge from the sheet's Revenue column; ALWAYS >= 0 (an old sheet's -100 becomes 100 on upload)
  credit         NUMERIC(12, 2) DEFAULT 0 CHECK (credit >= 0),  -- amount collected from the customer, ALWAYS >= 0; 0 on upload (sheet has no such column), entered later in Add Sale / Edit
  follow_up_date DATE,                        -- optional follow-up date, set in Add Sale / Edit; Pending rows with a date show in "Pending Follow-ups" (overdue first)
  revenue        NUMERIC(12, 2) DEFAULT 0,  -- LEGACY / HIDDEN: kept only for rows uploaded before the Expense+Credit change; never shown in the UI; every write sets revenue = expense
  revenue_remarks TEXT,                      -- sheet header is "Revenue Remakrs" [sic]; shown in the UI as "Expense Remarks"
  source_sheet   TEXT,                       -- month-wise sheet/tab name, e.g. 'Nov 2026'
  source_file    TEXT,                       -- uploaded file name
  raw            JSONB DEFAULT '{}'::jsonb,  -- every unmapped sheet column, kept verbatim
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  updated_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_month_employee ON public.sales_records(month, employee_id);
CREATE INDEX IF NOT EXISTS idx_sales_sale_date      ON public.sales_records(sale_date);
CREATE INDEX IF NOT EXISTS idx_sales_employee       ON public.sales_records(employee_id);
CREATE INDEX IF NOT EXISTS idx_sales_activation_type ON public.sales_records(activation_type);
CREATE INDEX IF NOT EXISTS idx_sales_closed_by      ON public.sales_records(closed_by);
CREATE INDEX IF NOT EXISTS idx_sales_customer_phone ON public.sales_records(customer_phone);
CREATE INDEX IF NOT EXISTS idx_sales_follow_up_date ON public.sales_records(follow_up_date);

-- Duplicate guard: same employee + date + customer phone + expense = same sale.
-- (expense is the sheet's Revenue / visit charge — see the legacy note on `revenue` above.)
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_natural_key
  ON public.sales_records(employee_id, sale_date, customer_phone, expense);


-- ────────────────────────────────────────────────────────────────────────────
-- 2. sales_uploads (audit trail, one row per upload batch)
-- ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.sales_uploads (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  month         TEXT NOT NULL,
  source_sheet  TEXT,
  file_name     TEXT,
  rows_total    INTEGER DEFAULT 0,
  rows_inserted INTEGER DEFAULT 0,
  rows_skipped  INTEGER DEFAULT 0,
  uploaded_by   UUID,                        -- admin UUID from the CALLING project (display/audit only)
  uploaded_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_uploads_month ON public.sales_uploads(month);


-- ────────────────────────────────────────────────────────────────────────────
-- 3. sales_targets — daily per-employee sales target (count)
-- ────────────────────────────────────────────────────────────────────────────
-- Admin sets today's target per employee from the Sales dashboard
-- ("Daily Targets"). Achieved = ALL sales of that employee with
-- sale_date = today (every status counts — Cancelled too; the rule
-- is shown in the UI and in SALES_SETUP.md §8.2). One row per
-- employee per day (UNIQUE). No FK to auth.users: same reason as
-- sales_records (this project has no auth users).
-- ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.sales_targets (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id   UUID NOT NULL,              -- = auth.users(id) / user_profiles.id in the CALLING project
  target_date   DATE NOT NULL,              -- the day the target is for, 'YYYY-MM-DD'
  target_count  INTEGER NOT NULL DEFAULT 0 CHECK (target_count >= 0),
  created_by    UUID,                       -- admin UUID from the CALLING project (audit only)
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (employee_id, target_date)
);

CREATE INDEX IF NOT EXISTS idx_sales_targets_date ON public.sales_targets(target_date);


-- ────────────────────────────────────────────────────────────────────────────
-- 4. sales_incentive_rates — ₹ per Confirm sale, by activation type
-- ────────────────────────────────────────────────────────────────────────────
-- Admin sets the rate for MNP / New / P2P from the Sales dashboard
-- ("Incentive Rates"). Incentive = Confirm sales of a type × that
-- type's rate, summed. RULE: only Confirm-status sales earn
-- incentive (status derived via deriveSaleStatus) — Cancel /
-- Rejected / Pending earn nothing. Seeded with 0 so the app can
-- read rates before the admin sets them.
-- ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.sales_incentive_rates (
  activation_type TEXT PRIMARY KEY CHECK (activation_type IN ('MNP', 'New', 'P2P')),
  rate            NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.sales_incentive_rates (activation_type, rate) VALUES
  ('MNP', 0), ('New', 0), ('P2P', 0)
ON CONFLICT (activation_type) DO NOTHING;


-- ────────────────────────────────────────────────────────────────────────────
-- 5. Row Level Security
-- ────────────────────────────────────────────────────────────────────────────
-- See the HONEST RLS NOTE at the top: RLS is on, but per-employee
-- enforcement is application-level (supabaseSales.ts), because this
-- project has no auth session and auth.uid() is always NULL here.

ALTER TABLE public.sales_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_incentive_rates ENABLE ROW LEVEL SECURITY;

-- The app talks to this project with the anon key only. Any logged-in
-- app user may read/write through the app; the app itself restricts
-- employees to their own employee_id (see src/lib/supabaseSales.ts).
-- Do NOT "tighten" these policies with auth.uid() checks — they would
-- silently block every request, because auth.uid() is NULL here.
DROP POLICY IF EXISTS "sales_records_app_access" ON public.sales_records;
CREATE POLICY "sales_records_app_access" ON public.sales_records
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "sales_uploads_app_access" ON public.sales_uploads;
CREATE POLICY "sales_uploads_app_access" ON public.sales_uploads
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "sales_targets_app_access" ON public.sales_targets;
CREATE POLICY "sales_targets_app_access" ON public.sales_targets
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "sales_incentive_rates_app_access" ON public.sales_incentive_rates;
CREATE POLICY "sales_incentive_rates_app_access" ON public.sales_incentive_rates
  FOR ALL USING (true) WITH CHECK (true);


-- ────────────────────────────────────────────────────────────────────────────
-- VERIFY — run this after the script to confirm the setup
-- ────────────────────────────────────────────────────────────────────────────

SELECT 'Tables' AS check_type, tablename AS name FROM pg_tables
  WHERE schemaname = 'public' AND tablename IN ('sales_records', 'sales_uploads', 'sales_targets', 'sales_incentive_rates')
UNION ALL
SELECT 'RLS', tablename || ' -> ' || rowsecurity::text FROM pg_tables
  WHERE schemaname = 'public' AND tablename IN ('sales_records', 'sales_uploads', 'sales_targets', 'sales_incentive_rates')
UNION ALL
SELECT 'Columns', 'sales_records.' || column_name FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'sales_records'
UNION ALL
SELECT 'Incentive rates', activation_type || ' -> ₹' || rate::text FROM public.sales_incentive_rates
ORDER BY check_type, name;


-- ────────────────────────────────────────────────────────────────────────────
-- MIGRATION — for projects where sales_records already exists
-- ────────────────────────────────────────────────────────────────────────────
-- Run this block (only) in a 2nd project where sales-setup.sql was
-- already run BEFORE the Expense + Credit change: it adds the two
-- new columns if missing, copies the old visit-charge values from
-- the legacy `revenue` column into `expense`, and moves the
-- duplicate-guard unique index from `revenue` to `expense`.
-- Safe to run more than once (IF NOT EXISTS / WHERE expense IS NULL).
-- Do NOT run this in the Calling (1st) project.

ALTER TABLE public.sales_records
  ADD COLUMN IF NOT EXISTS expense NUMERIC(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit  NUMERIC(12, 2) DEFAULT 0;

-- Old rows: the sheet's Revenue column WAS the visit charge, so it
-- becomes Expense. Credit stays 0 — the sheet never had a
-- collected-amount column; it is entered later in Add Sale / Edit.
UPDATE public.sales_records SET expense = revenue WHERE expense IS NULL;

-- NO negative amounts in Sales (Dr/Cr are separate): an old
-- sheet's -100 becomes Expense 100. Convert any negative
-- expense / credit already stored, BEFORE adding the checks
-- below — otherwise the CHECK constraints would reject the
-- existing rows. Safe to run more than once.
UPDATE public.sales_records SET expense = ABS(expense) WHERE expense < 0;
UPDATE public.sales_records SET credit  = ABS(credit)  WHERE credit  < 0;
UPDATE public.sales_records SET revenue = ABS(revenue) WHERE revenue < 0;

-- Enforce it going forward: Expense and Credit are always >= 0.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sales_records_expense_nonnegative'
      AND conrelid = 'public.sales_records'::regclass
  ) THEN
    ALTER TABLE public.sales_records
      ADD CONSTRAINT sales_records_expense_nonnegative CHECK (expense >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'sales_records_credit_nonnegative'
      AND conrelid = 'public.sales_records'::regclass
  ) THEN
    ALTER TABLE public.sales_records
      ADD CONSTRAINT sales_records_credit_nonnegative CHECK (credit >= 0);
  END IF;
END $$;

-- Move the duplicate guard from revenue to expense (same employee +
-- date + customer phone + expense = same sale). The old index is
-- dropped by name; if it was never created, the DROP is a no-op.
DROP INDEX IF EXISTS public.uq_sales_natural_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_natural_key
  ON public.sales_records(employee_id, sale_date, customer_phone, expense);


-- ────────────────────────────────────────────────────────────────────────────
-- MIGRATION 2 — follow-ups, daily targets, incentive rates
-- ────────────────────────────────────────────────────────────────────────────
-- Run this block (only) in a 2nd project where sales-setup.sql was
-- already run BEFORE these features: it adds follow_up_date to
-- sales_records and creates sales_targets + sales_incentive_rates
-- (with the 0-rate seed) if missing. Safe to run more than once.
-- Do NOT run this in the Calling (1st) project.

ALTER TABLE public.sales_records
  ADD COLUMN IF NOT EXISTS follow_up_date DATE;
CREATE INDEX IF NOT EXISTS idx_sales_follow_up_date ON public.sales_records(follow_up_date);

CREATE TABLE IF NOT EXISTS public.sales_targets (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id   UUID NOT NULL,
  target_date   DATE NOT NULL,
  target_count  INTEGER NOT NULL DEFAULT 0 CHECK (target_count >= 0),
  created_by    UUID,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (employee_id, target_date)
);
CREATE INDEX IF NOT EXISTS idx_sales_targets_date ON public.sales_targets(target_date);

CREATE TABLE IF NOT EXISTS public.sales_incentive_rates (
  activation_type TEXT PRIMARY KEY CHECK (activation_type IN ('MNP', 'New', 'P2P')),
  rate            NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);
INSERT INTO public.sales_incentive_rates (activation_type, rate) VALUES
  ('MNP', 0), ('New', 0), ('P2P', 0)
ON CONFLICT (activation_type) DO NOTHING;

ALTER TABLE public.sales_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_incentive_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "sales_targets_app_access" ON public.sales_targets;
CREATE POLICY "sales_targets_app_access" ON public.sales_targets
  FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "sales_incentive_rates_app_access" ON public.sales_incentive_rates;
CREATE POLICY "sales_incentive_rates_app_access" ON public.sales_incentive_rates
  FOR ALL USING (true) WITH CHECK (true);
