-- leads-status-counts.sql — one grouped count query for the Lead Management
-- status tabs (slow fix, Dec 2026, TEST only).
--
-- Run in the CALLING project (lfhehmoqvhnkupisljey) SQL Editor.
--
-- Problem: Lead Management fetched the tab counts with SEVEN separate
-- head-count queries (one per status tab) on every list load, plus the
-- page query and the employees query — 9 round trips. Saving/assigning
-- a lead felt slow (12–18s) because the page then refetched all of them
-- behind a skeleton. This function returns all seven counts in ONE
-- round trip. The app calls it first and falls back to the seven
-- queries if the function does not exist yet, so the page never breaks.
--
-- p_mode: 'all' (every lead), 'unassigned' (assigned_to is null), or
-- 'one' (a single employee, p_emp = that profile's UUID). The filter
-- applies to every count including 'All', exactly like the old queries.
-- 'Not Connected' counts status = 'Not Connected' OR status IS NULL,
-- exactly like the old per-tab query.
-- SECURITY INVOKER (the default): the caller's RLS applies, as before.

create or replace function public.leads_status_counts(
  p_mode text default 'all',
  p_emp uuid default null
)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'All',           count(*),
    'Fresh',         count(*) filter (where status = 'Fresh'),
    'Not Connected', count(*) filter (where status = 'Not Connected' or status is null),
    'Interested',    count(*) filter (where status = 'Interested'),
    'Not Interested',count(*) filter (where status = 'Not Interested'),
    'Follow-up',     count(*) filter (where status = 'Follow-up'),
    'Complete',      count(*) filter (where status = 'Complete')
  )
  from public.leads
  where (p_mode = 'all'
    or (p_mode = 'unassigned' and assigned_to is null)
    or (p_mode = 'one' and assigned_to = p_emp));
$$;

-- Verify (run after creating; adjust the mode to taste):
-- select public.leads_status_counts('all');
-- Expected: one JSON row, e.g.
-- {"All": 10231, "Fresh": 9100, "Not Connected": 400, "Interested": 300,
--  "Not Interested": 200, "Follow-up": 150, "Complete": 81}
