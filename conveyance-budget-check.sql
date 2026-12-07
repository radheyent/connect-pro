-- ── Conveyance budget server-side check (review B-F18) ────────────────
-- Run ONCE in the Connect Pro (calling) Supabase project: SQL Editor → paste
-- → Run. No tables are created or changed; this only adds one function.
--
-- Why: the My Conveyance monthly budget is currently enforced only in the
-- browser. Two quick submits (or a direct API call) can exceed it. This
-- function is the server-side backstop: the app calls it before inserting
-- a field expense, and blocks the submit when it says allowed = false.
--
-- The app calls it FAIL-SOFT: if this function does not exist yet (or the
-- call errors), the submit proceeds on the existing client-side check
-- alone, exactly as before. Nothing breaks before this SQL is run.
--
-- Definition matches the single budget rule (review D-E5, src/lib/budgetUsage.ts):
--   used = conveyance (field_expenses) + employee-expenses, pending +
--   approved (everything except rejected), EXCLUDING collected credit.

create or replace function public.check_conveyance_budget(
  p_user_id uuid,
  p_amount numeric,
  p_month text  -- 'YYYY-MM', e.g. '2026-12'
)
returns jsonb
language sql
stable
as $$
  with budget as (
    select monthly_limit
    from public.expense_budgets
    where user_id = p_user_id
  ),
  used as (
    select
      coalesce((
        select sum(conveyance_amount)
        from public.field_expenses
        where field_boy_id = p_user_id
          and status is distinct from 'rejected'
          and to_char(expense_date::date, 'YYYY-MM') = p_month
      ), 0)
      + coalesce((
        select sum(amount)
        from public.employee_expenses
        where user_id = p_user_id
          and status is distinct from 'rejected'
          and to_char(expense_date::date, 'YYYY-MM') = p_month
      ), 0) as used
  )
  select jsonb_build_object(
    'limit', (select monthly_limit from budget),
    'used', (select used from used),
    'remaining',
      case when (select monthly_limit from budget) is null then null
      else (select monthly_limit from budget) - (select used from used) end,
    'allowed',
      (select monthly_limit from budget) is null
      or (select used from used) + p_amount <= (select monthly_limit from budget)
  );
$$;

-- Quick check (replace the UUID with a real field-boy id):
-- select check_conveyance_budget('00000000-0000-0000-0000-000000000000', 100, '2026-12');
