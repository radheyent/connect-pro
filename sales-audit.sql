-- ════════════════════════════════════════════════════════════════════════════
-- CONNECT PRO — SALES AUDIT LOG (2nd Supabase project: HR + Sales)
-- ════════════════════════════════════════════════════════════════════════════
-- Run this in the 2nd (Sales) project ONLY — SQL Editor → New Query →
-- paste all → Run. NEVER run this in the Calling (1st) project.
-- This file is OPTIONAL: the app writes audit rows best-effort and
-- NEVER blocks an Edit/Delete when this table does not exist yet, so
-- the Sales pages keep working before AND after this file is run.
-- Run it once to start keeping a record of who edited / deleted
-- which sale, and what changed.
--
-- What this creates:
--   sales_audit — one row per admin Edit or Delete on sales_records:
--     sale_id    the sale that was edited / deleted (uuid)
--     action     'edit' or 'delete'
--     actor_id   the admin's UUID (user_profiles.id, Calling project)
--     actor_name / actor_role  display text, stored at write time
--     old_data   the sale row BEFORE the change (jsonb, full row)
--     new_data   the sale row AFTER the change (jsonb; null on delete)
--     created_at when it happened
-- RLS is enabled with the same open app-access policy as the other
-- sales tables (see sales-setup.sql §6 — per-employee enforcement
-- is application-level in this project, because auth.uid() is NULL
-- here). The audit log is admin-only in the app (no UI reads it
-- yet); it is a record, not a permission boundary.
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.sales_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid,
  action text NOT NULL CHECK (action IN ('edit', 'delete')),
  actor_id uuid,
  actor_name text,
  actor_role text,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sales_audit ENABLE ROW LEVEL SECURITY;

-- The app talks to this project with the anon key only. Do NOT
-- "tighten" this policy with auth.uid() checks — they would
-- silently block every request, because auth.uid() is NULL here.
DROP POLICY IF EXISTS "sales_audit_app_access" ON public.sales_audit;
CREATE POLICY "sales_audit_app_access" ON public.sales_audit
  FOR ALL USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS sales_audit_sale_id_idx ON public.sales_audit (sale_id);
CREATE INDEX IF NOT EXISTS sales_audit_created_at_idx ON public.sales_audit (created_at DESC);
