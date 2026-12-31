-- leave-requests.sql — employee Leave apply (Ricky, 29 Dec 2026:
-- "ager table banani hai tho banao").
--
-- Run in the CALLING project (lfhehmoqvhnkupisljey) SQL Editor.
--
-- Why: the first version wrote the application into the attendance
-- table, but attendance RLS does not let an employee insert a row
-- ("new row violates row-level security policy for table
-- attendance" — Ricky's screenshot, 29 Dec 2026). So leave
-- applications get their own small table:
--
--   Employee applies  -> row here, status 'pending'
--   Admin approves    -> status 'approved' + attendance 'leave'
--   Admin rejects     -> status 'rejected' + attendance 'absent'
--   No decision by the day after next -> the app auto-rejects it
--   as Absent when the admin opens Attendance > Leave Requests.
--
-- Safe to run more than once.

create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  emp_id uuid not null references public.user_profiles(id) on delete cascade,
  leave_date date not null,
  reason text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  applied_at timestamptz not null default now(),
  decided_by uuid references public.user_profiles(id),
  decided_at timestamptz,
  decision_remarks text
);

-- One pending application per employee per day (re-apply after a
-- rejection is allowed — that row is no longer pending).
create unique index if not exists leave_requests_one_pending
  on public.leave_requests (emp_id, leave_date)
  where status = 'pending';

create index if not exists leave_requests_status_date
  on public.leave_requests (status, leave_date);

alter table public.leave_requests enable row level security;

-- Employee: apni applications dekho, apply karo, pending cancel karo.
-- Admin: sab dekho aur decide karo.
drop policy if exists leave_requests_select on public.leave_requests;
create policy leave_requests_select on public.leave_requests
  for select using (
    emp_id = auth.uid()
    or exists (select 1 from public.user_profiles
               where id = auth.uid() and role = 'admin')
  );

drop policy if exists leave_requests_insert on public.leave_requests;
create policy leave_requests_insert on public.leave_requests
  for insert with check (emp_id = auth.uid() and status = 'pending');

drop policy if exists leave_requests_update on public.leave_requests;
create policy leave_requests_update on public.leave_requests
  for update using (
    exists (select 1 from public.user_profiles
            where id = auth.uid() and role = 'admin')
  );

drop policy if exists leave_requests_delete on public.leave_requests;
create policy leave_requests_delete on public.leave_requests
  for delete using (
    (emp_id = auth.uid() and status = 'pending')
    or exists (select 1 from public.user_profiles
               where id = auth.uid() and role = 'admin')
  );

-- Verify (run after creating):
-- select count(*) from public.leave_requests;
-- Expected: 0 on a fresh table.
