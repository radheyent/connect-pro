-- ════════════════════════════════════════════════════════════════════════════
-- CONNECT PRO — SALES AGGREGATES (2nd Supabase project: HR + Sales)
-- ════════════════════════════════════════════════════════════════════════════
-- Run this in the 2nd (Sales) project ONLY — SQL Editor → New Query →
-- paste all → Run. NEVER run this in the Calling (1st) project.
-- This file is OPTIONAL: the app tries these RPCs first and falls back
-- to its existing client-side aggregation (same numbers) when they do
-- not exist yet, so the Sales pages keep working before AND after
-- this file is run. Run it once to stop the app downloading every
-- sales row on every Reports / Dashboard load.
--
-- What this creates (all read-only, STABLE):
--   sales_month_summary() — one row per month: sales, expense,
--     credit, MNP / New / P2P, Confirm / Cancel / Pending, incentive
--     (Confirm sales × their type's rate from sales_incentive_rates)
--     and the top employee by TOTAL SALES COUNT (never by
--     expense — Ricky, 28 Dec 2026; tie: more Confirm, then
--     name A-Z). Used by useMonthStats(). NOTE: re-running this
--     file after the 28 Dec 2026 change replaces
--     top_employee_expense with top_employee_sales; until it is
--     re-run, the app recomputes the top employee by count
--     itself, so the report is correct either way.
--   sales_period_summary(...) — per-employee aggregates for a
--     filtered period (date range, employee, activation, Closed By,
--     search, derived status). Used by the Sales tab summary cards
--     and the Reports per-employee totals.
--   sales_collection_summary(...) — per-Closed-By groups for a
--     period: totals plus the pending customers (credit = 0 AND
--     status Confirm/Pending) as JSON. Used by Field Boy Collection.
--
-- Status is DERIVED from Final Remarks ONLY, exactly like
-- deriveSaleStatus in src/lib/supabaseSales.ts (no status column):
--   Final Remarks blank / empty   -> Confirm
--   contains "cancel"             -> Cancel  (checked first)
--   contains "pending"            -> Pending
--   anything else                 -> Confirm
-- The date range is INCLUSIVE on both ends (sale_date >= p_from AND
-- sale_date <= p_to), matching the app's existing queries.
-- ════════════════════════════════════════════════════════════════════════════

-- Escape %, _ and \ inside a LIKE pattern (for the search filter).
CREATE OR REPLACE FUNCTION public.escape_like(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(replace(replace(p, '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- ────────────────────────────────────────────────────────────────────────────
-- 1. sales_month_summary() — one row per month (newest first)
-- ────────────────────────────────────────────────────────────────────────────
-- DROP first: the return type changed on 28 Dec 2026
-- (top_employee_expense -> top_employee_sales), and CREATE OR
-- REPLACE cannot change a function's return type.
DROP FUNCTION IF EXISTS public.sales_month_summary();
CREATE FUNCTION public.sales_month_summary()
RETURNS TABLE (
  month text,
  count bigint,
  expense numeric,
  credit numeric,
  mnp bigint,
  new_count bigint,
  p2p bigint,
  confirm bigint,
  cancel bigint,
  pending bigint,
  incentive numeric,
  top_employee_id uuid,
  top_employee_name text,
  top_employee_sales bigint
)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT
      s.month,
      s.employee_id,
      s.employee_name,
      s.expense,
      s.credit,
      s.activation_type,
      CASE
        WHEN s.final_remarks IS NULL OR btrim(s.final_remarks) = '' THEN 'Confirm'
        WHEN s.final_remarks ILIKE '%cancel%' THEN 'Cancel'
        WHEN s.final_remarks ILIKE '%pending%' THEN 'Pending'
        ELSE 'Confirm'
      END AS status
    FROM public.sales_records s
    WHERE s.month IS NOT NULL AND s.month <> ''
  ),
  per_month AS (
    SELECT
      b.month,
      count(*)::bigint AS count,
      coalesce(sum(b.expense), 0) AS expense,
      coalesce(sum(b.credit), 0) AS credit,
      count(*) FILTER (WHERE b.activation_type = 'MNP')::bigint AS mnp,
      count(*) FILTER (WHERE b.activation_type = 'New')::bigint AS new_count,
      count(*) FILTER (WHERE b.activation_type = 'P2P')::bigint AS p2p,
      count(*) FILTER (WHERE b.status = 'Confirm')::bigint AS confirm,
      count(*) FILTER (WHERE b.status = 'Cancel')::bigint AS cancel,
      count(*) FILTER (WHERE b.status = 'Pending')::bigint AS pending,
      -- Incentive is paid only on Confirm sales.
      coalesce(sum(CASE WHEN b.status = 'Confirm' THEN coalesce(r.rate, 0) ELSE 0 END), 0) AS incentive
    FROM base b
    LEFT JOIN public.sales_incentive_rates r ON r.activation_type = b.activation_type
    GROUP BY b.month
  ),
  top_emp AS (
    -- Top employee by total sales count, NOT expense.
    SELECT DISTINCT ON (month)
      month, employee_id, employee_name,
      count(*)::bigint AS top_sales
    FROM base
    GROUP BY month, employee_id, employee_name
    ORDER BY month, count(*) DESC,
             count(*) FILTER (WHERE status = 'Confirm') DESC,
             employee_name ASC
  )
  SELECT
    pm.month, pm.count, pm.expense, pm.credit, pm.mnp, pm.new_count, pm.p2p,
    pm.confirm, pm.cancel, pm.pending, pm.incentive,
    te.employee_id, te.employee_name, coalesce(te.top_sales, 0)
  FROM per_month pm
  LEFT JOIN top_emp te ON te.month = pm.month
  ORDER BY pm.month DESC;
$$;

GRANT EXECUTE ON FUNCTION public.sales_month_summary() TO anon;

-- ────────────────────────────────────────────────────────────────────────────
-- 2. sales_period_summary(...) — per-employee aggregates, filtered
-- ────────────────────────────────────────────────────────────────────────────
-- NULL (or 'all' for p_status) means "no filter" for that argument.
-- p_search matches the same columns the app searches (customer name /
-- phone, remarks, Final Remarks, Closed By, employee name, Expense
-- Remarks, activation type).
CREATE OR REPLACE FUNCTION public.sales_period_summary(
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_employee_id uuid DEFAULT NULL,
  p_activation text DEFAULT NULL,
  p_closed_by text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL
)
RETURNS TABLE (
  employee_id uuid,
  count bigint,
  expense numeric,
  credit numeric,
  mnp bigint,
  new_count bigint,
  p2p bigint,
  confirm_mnp bigint,
  confirm_new bigint,
  confirm_p2p bigint,
  confirm bigint,
  cancel bigint,
  pending bigint
)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT
      s.employee_id,
      s.expense,
      s.credit,
      s.activation_type,
      CASE
        WHEN s.final_remarks IS NULL OR btrim(s.final_remarks) = '' THEN 'Confirm'
        WHEN s.final_remarks ILIKE '%cancel%' THEN 'Cancel'
        WHEN s.final_remarks ILIKE '%pending%' THEN 'Pending'
        ELSE 'Confirm'
      END AS status
    FROM public.sales_records s
    WHERE (p_from IS NULL OR s.sale_date >= p_from)
      AND (p_to IS NULL OR s.sale_date <= p_to)
      AND (p_employee_id IS NULL OR s.employee_id = p_employee_id)
      AND (p_activation IS NULL OR s.activation_type = p_activation)
      AND (p_closed_by IS NULL OR s.closed_by = p_closed_by)
      AND (p_search IS NULL OR btrim(p_search) = '' OR (
        s.customer_name ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
        OR s.customer_phone ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
        OR s.remarks ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
        OR s.final_remarks ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
        OR s.closed_by ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
        OR s.employee_name ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
        OR s.revenue_remarks ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
        OR s.activation_type ILIKE '%' || public.escape_like(p_search) || '%' ESCAPE '\'
      ))
  )
  SELECT
    b.employee_id,
    count(*)::bigint AS count,
    coalesce(sum(b.expense), 0) AS expense,
    coalesce(sum(b.credit), 0) AS credit,
    count(*) FILTER (WHERE b.activation_type = 'MNP')::bigint AS mnp,
    count(*) FILTER (WHERE b.activation_type = 'New')::bigint AS new_count,
    count(*) FILTER (WHERE b.activation_type = 'P2P')::bigint AS p2p,
    count(*) FILTER (WHERE b.status = 'Confirm' AND b.activation_type = 'MNP')::bigint AS confirm_mnp,
    count(*) FILTER (WHERE b.status = 'Confirm' AND b.activation_type = 'New')::bigint AS confirm_new,
    count(*) FILTER (WHERE b.status = 'Confirm' AND b.activation_type = 'P2P')::bigint AS confirm_p2p,
    count(*) FILTER (WHERE b.status = 'Confirm')::bigint AS confirm,
    count(*) FILTER (WHERE b.status = 'Cancel')::bigint AS cancel,
    count(*) FILTER (WHERE b.status = 'Pending')::bigint AS pending
  FROM base b
  WHERE (p_status IS NULL OR p_status = 'all' OR b.status = p_status)
  GROUP BY b.employee_id
  ORDER BY sum(b.expense) DESC;
$$;

GRANT EXECUTE ON FUNCTION public.sales_period_summary(date, date, uuid, text, text, text, text) TO anon;

-- ────────────────────────────────────────────────────────────────────────────
-- 3. sales_collection_summary(...) — per-Closed-By groups
-- ────────────────────────────────────────────────────────────────────────────
-- Pending = rows where credit = 0 AND status is Confirm or Pending;
-- the pending amount per customer is that row's expense. The pending
-- customers ride along as JSON so the UI can expand a field boy's
-- row without a second query. Same rule as SALES_SETUP.md §8.3.
CREATE OR REPLACE FUNCTION public.sales_collection_summary(
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL
)
RETURNS TABLE (
  closed_by text,
  total bigint,
  expense numeric,
  credit numeric,
  pending_count bigint,
  pending_amount numeric,
  pending_customers jsonb
)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT
      s.closed_by,
      s.expense,
      s.credit,
      s.customer_name,
      s.customer_phone,
      CASE
        WHEN s.final_remarks IS NULL OR btrim(s.final_remarks) = '' THEN 'Confirm'
        WHEN s.final_remarks ILIKE '%cancel%' THEN 'Cancel'
        WHEN s.final_remarks ILIKE '%pending%' THEN 'Pending'
        ELSE 'Confirm'
      END AS status
    FROM public.sales_records s
    WHERE s.closed_by IS NOT NULL AND btrim(s.closed_by) <> ''
      AND (p_from IS NULL OR s.sale_date >= p_from)
      AND (p_to IS NULL OR s.sale_date <= p_to)
  )
  SELECT
    b.closed_by,
    count(*)::bigint AS total,
    coalesce(sum(b.expense), 0) AS expense,
    coalesce(sum(b.credit), 0) AS credit,
    count(*) FILTER (WHERE coalesce(b.credit, 0) = 0 AND b.status IN ('Confirm', 'Pending'))::bigint AS pending_count,
    coalesce(sum(b.expense) FILTER (WHERE coalesce(b.credit, 0) = 0 AND b.status IN ('Confirm', 'Pending')), 0) AS pending_amount,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'customer_name', b.customer_name,
          'customer_phone', b.customer_phone,
          'expense', coalesce(b.expense, 0),
          'status', b.status
        ) ORDER BY b.customer_name
      ) FILTER (WHERE coalesce(b.credit, 0) = 0 AND b.status IN ('Confirm', 'Pending')),
      '[]'::jsonb
    ) AS pending_customers
  FROM base b
  GROUP BY b.closed_by
  ORDER BY pending_amount DESC;
$$;

GRANT EXECUTE ON FUNCTION public.sales_collection_summary(date, date) TO anon;
