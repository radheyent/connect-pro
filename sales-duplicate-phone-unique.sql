-- ============================================================
-- Connect Pro — Duplicate sale number: DB backstop (optional)
-- ============================================================
-- ⚠ DO NOT RUN THIS FILE without Ricky's explicit approval.
-- ⚠ DO NOT RUN the unique index (step 2) until step 1 shows ZERO
--    duplicate phones — it will FAIL while duplicates exist, and
--    cleaning them up is a manual decision (which row to keep),
--    never an automatic delete.
--
-- Context (Ricky, 2026-12-18): a customer number that already
-- exists in sales_records (ANY date) must never be entered again.
-- The app already enforces this as a hard stop:
--   - Add Sale / Edit / Pending approve (SalesRecordForm):
--     live warning + fresh re-check before save, blocked for
--     everyone including admin.
--   - Bulk upload (SalesUploadPage): duplicate rows are skipped.
-- This file is only the future database-level backstop so even a
-- direct insert / race cannot create a duplicate number.
--
-- Run in the SALES project (connect-pro-sales), SQL editor.
-- Nothing in this file has been run.
-- ============================================================

-- ── Step 1 (read-only check): find existing duplicate phones ──
-- Safe to run any time. Returns one row per duplicated number,
-- with every sale that shares it, so Ricky can decide which
-- entry is the real one before anything is deleted/merged.
SELECT
  customer_phone,
  COUNT(*) AS entries,
  STRING_AGG(
    COALESCE(customer_name, '—') || ' | ' ||
    COALESCE(sale_date::text, '—') || ' | ' ||
    COALESCE(employee_name, '—') || ' | ' ||
    COALESCE(activation_type, '—') || ' | id=' || id::text,
    E'\n'
    ORDER BY sale_date
  ) AS sales_with_this_number
FROM public.sales_records
WHERE customer_phone IS NOT NULL
  AND customer_phone <> ''
GROUP BY customer_phone
HAVING COUNT(*) > 1
ORDER BY entries DESC, customer_phone;

-- ── Step 2 (ONLY after step 1 returns 0 rows AND Ricky approves) ──
-- Unique index on the phone alone: one number = one sale entry,
-- forever. NULL/blank phones stay allowed (partial index), matching
-- how the app treats a missing number.
--
-- Before uncommenting, also check the OLD exact-duplicate unique
-- index (employee_id + sale_date + customer_phone + expense, if it
-- exists): this new index makes it redundant, but dropping the old
-- one is a separate decision — do not drop anything in the same
-- sitting without Ricky saying so.
--
-- CREATE UNIQUE INDEX IF NOT EXISTS sales_records_customer_phone_unique
--   ON public.sales_records (customer_phone)
--   WHERE customer_phone IS NOT NULL AND customer_phone <> '';
--
-- After this index exists, a duplicate insert fails with 23505 and
-- the app shows: "⚠ Ye number already system mein hai — duplicate
-- entry save nahi hogi" (already wired in SalesEntryPage /
-- SalesPendingPage).
