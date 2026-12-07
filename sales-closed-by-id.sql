-- ════════════════════════════════════════════════════════════════════════════
-- CONNECT PRO — CLOSED BY AS UUID (2nd Supabase project: HR + Sales)
-- ════════════════════════════════════════════════════════════════════════════
-- Run this in the 2nd (Sales) project ONLY — SQL Editor → New Query →
-- paste all → Run. NEVER run this in the Calling (1st) project.
-- ⚠️ DO NOT RUN THIS until Ricky approves the schema change: it adds a
-- column to sales_records, and the backfill (below) needs a name →
-- UUID map from the CALLING project. The app does NOT use this column
-- yet — field boys are still matched by Closed By NAME (full name +
-- first name), and the app now warns in the UI when a first name is
-- ambiguous. Nothing breaks before or after this file is run.
--
-- The problem (C-S16): "Closed By" is stored as a plain name string
-- ("Ram", "Naveen"...). Two field boys sharing a first name would
-- each see the other's closed sales, because the match falls back
-- to the first name. Resolving Closed By to a UUID at write time
-- removes the collision entirely.
--
-- What this creates:
--   sales_records.closed_by_id uuid — the field boy who closed the
--     sale (user_profiles.id from the CALLING project, same UUID as
--     employee_id). NULL for old rows until backfilled.
--   sales_records_closed_by_id_idx — index for the scoped query.
--
-- BACKFILL — cannot run inside this project: user_profiles lives in
-- the CALLING (1st) project, so no join is possible here. Backfill
-- from the app (one-time, admin-only) with the name → UUID map from
-- the Calling project — full-name match first, then the aliases
-- "Manisha 1" = Manisha Josrotia (EMP5556), "Manisha 2" = Manisha2
-- (EMP5510), "Naveen" = Naveen Vashisht, then first name ONLY when
-- it is unambiguous. For each distinct closed_by name, run:
--     UPDATE public.sales_records
--     SET closed_by_id = '<uuid>'
--     WHERE closed_by = '<name>' AND closed_by_id IS NULL;
-- Rows whose Closed By name matches nobody stay NULL — never guess.
-- Only after the backfill is verified should the app switch its
-- field-boy scoping from closed_by (name) to closed_by_id (UUID).
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.sales_records
  ADD COLUMN IF NOT EXISTS closed_by_id uuid;

CREATE INDEX IF NOT EXISTS sales_records_closed_by_id_idx
  ON public.sales_records (closed_by_id);
