-- bonus-max-leave-days.sql — bonus rule setting (review point 104 / B-F46, Dec 2026, TEST only).
--
-- Run in the CALLING project (lfhehmoqvhnkupisljey) SQL Editor.
--
-- DO NOT RUN until Ricky approves the schema change. It adds ONE column to
-- attendance_settings; nothing else changes.
--
-- Ricky's bonus rule: the monthly bonus needs 100% attendance for the full
-- month, whichever month it is. 1 leave is an exception ONLY if the admin
-- allows it, and the admin controls it with this setting:
--   bonus_max_leave_days = 0  -> strict 100% attendance (default)
--   bonus_max_leave_days = 1  -> 1 leave allowed in the month
-- The app reads the setting in MyAttendancePage (bonus badge) and the admin
-- sets it in Attendance > Rules. Until this column exists the app treats
-- the setting as 0 (strict 100%), so the page never breaks.

alter table public.attendance_settings
  add column if not exists bonus_max_leave_days integer not null default 0;

-- Verify (run after creating):
-- select id, bonus_max_leave_days from public.attendance_settings;
-- Expected: one row (id = 1), bonus_max_leave_days = 0.
