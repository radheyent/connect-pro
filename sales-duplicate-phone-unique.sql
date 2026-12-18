-- ============================================================
-- Connect Pro — Duplicate sale numbers: read-only check ONLY
-- ============================================================
-- ⚠ DO NOT add a unique index on customer_phone alone.
-- ⚠ Nothing in this file has been run. The SELECT below is
--    read-only and safe, but run it only if Ricky asks.
--
-- Context (Ricky, corrected 2026-12-18): duplicate entry par
-- notification zaroor aayega, lekin hard stop sirf SAME DATE par
-- hai. Same number dusri date par admin confirmation ke baad
-- enter ho sakta hai — admin ke paas hi rights hai ki duplicate
-- entry system mein ho ya nahi.
--
-- Isiliye customer_phone par unique index GALAT hoga: wo
-- admin-confirmed different-date duplicates ko bhi block kar
-- dega. App hi rule enforce karta hai:
--   - Add Sale / Edit / Pending approve (SalesRecordForm):
--     same phone + same date = hard stop (sab ke liye);
--     same phone, dusri date = warning + admin confirmation
--     checkbox, non-admin blocked.
--   - Bulk upload (SalesUploadPage): same-date duplicate rows
--     hard skip; dusri-date duplicate rows sirf admin
--     confirmation tick karne par upload hoti hain.
--
-- Run in the SALES project (connect-pro-sales), SQL editor,
-- only to SEE existing duplicate numbers (e.g. purani entries
-- check karne ke liye). Koi data change nahi hota.
-- ============================================================

-- Read-only: existing duplicate phones, with every sale that
-- shares the number. Same-date duplicates alag se dikhne ke
-- liye sale_date bhi list mein hai.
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

-- NOTE: Iske aage koi index/DDL nahi hai, jaan-bujh kar.
-- customer_phone par unique index kabhi mat lagana — upar
-- wala reason dekho. Agar kabhi DB-level same-date guard
-- chahiye ho to wo alag decision hoga, Ricky ki approval ke
-- saath, is file se nahi.
