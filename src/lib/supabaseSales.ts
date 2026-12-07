import { createClient } from '@supabase/supabase-js';

/* ─────────────────────────────────────────────────────────────
   Connect Pro — Sales client (2nd Supabase project: HR + Sales)
   File: src/lib/supabaseSales.ts

   Login / auth lives ONLY in the Calling (1st) project
   (src/lib/supabase.ts). This project holds Sales (+ HR later)
   data only — it has no auth users, so there is no session here
   and auth.uid() is always NULL in this project. That is why
   RLS in sales-setup.sql cannot enforce per-employee access,
   and why the enforcement below is application-level.

   THE RULE (enforced in every Sales query, never just in the UI):
     - admin            -> sees all rows (no employee filter)
     - employee / field_boy -> .eq('employee_id', <their own UUID>)
   employee_id is the SAME UUID as auth.users(id) /
   user_profiles.id in the Calling project. Names and EMP codes
   are display text only — never the link.
   ───────────────────────────────────────────────────────────── */

const salesUrl = (import.meta as any).env.VITE_SALES_SUPABASE_URL || '';
const salesAnonKey = (import.meta as any).env.VITE_SALES_SUPABASE_ANON_KEY || '';

const fallbackUrl = 'https://placeholder-sales.supabase.co';
const fallbackKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.K9piZZ0';

if (!salesUrl || !salesAnonKey) {
  console.warn(
    'Sales Supabase URL and Anon Key are required. Add VITE_SALES_SUPABASE_URL / ' +
    'VITE_SALES_SUPABASE_ANON_KEY to .env (2nd project, HR + Sales).'
  );
}

export const isSalesConfigured =
  !!salesUrl && salesUrl !== 'https://placeholder-sales.supabase.co';

export const supabaseSales = createClient(salesUrl || fallbackUrl, salesAnonKey || fallbackKey);

export interface SalesRecord {
  id: string;
  sale_date: string;
  month: string;
  employee_id: string;
  employee_name?: string | null;
  employee_code?: string | null;
  role?: string | null;
  closed_by?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  activation_type?: string | null;
  remarks?: string | null;
  final_remarks?: string | null;
  /** Follow-up date (DATE, optional). A Pending sale with a date
      here shows in the "Pending Follow-ups" list (admin dashboard
      + the employee's own My Sales), sorted by date, overdue first. */
  follow_up_date?: string | null;
  /** Visit charge — always >= 0. Expense and Credit are separate
      (Dr/Cr), so there are NO negative amounts anywhere in Sales. */
  expense?: number | null;
  /** Amount collected from the customer. Read from the sheet's Credit column on upload when the file has one (else 0); entered in Add Sale / Edit. */
  credit?: number | null;
  /**
   * LEGACY / HIDDEN — kept only for rows uploaded before the
   * Expense + Credit change. Never shown in the UI; every write
   * sets revenue = expense for backward compatibility.
   * @deprecated Use `expense` instead.
   */
  revenue?: number | null;
  /** DB column name stays revenue_remarks; shown in the UI as "Expense Remarks". */
  revenue_remarks?: string | null;
  source_sheet?: string | null;
  source_file?: string | null;
  raw?: Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string;
}

export interface SalesUpload {
  id: string;
  month: string;
  source_sheet?: string | null;
  file_name?: string | null;
  rows_total: number;
  rows_inserted: number;
  rows_skipped: number;
  uploaded_by?: string | null;
  uploaded_at?: string;
}

export interface SalesTarget {
  id: string;
  employee_id: string;
  target_date: string; // DATE 'YYYY-MM-DD'
  target_count: number;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SalesIncentiveRate {
  activation_type: string; // 'MNP' | 'New' | 'P2P'
  rate: number; // ₹ per Confirm sale of this type
  updated_at?: string;
}

/** Local (browser-timezone, IST for Ricky) date as YYYY-MM-DD. */
export function todayLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const ACTIVATION_TYPES = ['MNP', 'New', 'P2P'] as const; // P2P = prepaid to postpaid

/* ── SHEET ROW → EXPENSE / CREDIT ─────────────────────────────
   The sheet's visit-charge column (0, 100, and -100 in old
   sheets) IS the visit charge, so it maps to `expense`. The
   sheet's Credit column (when the file has one — map it in the
   Upload page) maps to `credit`. There are NO negative amounts
   in Sales — Expense and Credit are separate (Dr/Cr) — so a
   negative sheet value is converted with Math.abs: -100 →
   Expense 100, and a negative Credit becomes positive the same
   way. If the file has no Credit column, `credit` is 0 on
   upload and is entered / edited later in Add Sale / Edit.
   Used by the Upload page; the Add Sale / Edit form writes
   expense + credit directly (both validated >= 0 there). */
export function sheetRowToExpenseCredit(
  sheetVisitCharge: unknown,
  sheetCredit?: unknown,
): { expense: number; credit: number } {
  const n = parseFloat(String(sheetVisitCharge ?? '').replace(/[₹,\s]/g, ''));
  const c = parseFloat(String(sheetCredit ?? '').replace(/[₹,\s]/g, ''));
  return {
    expense: Number.isFinite(n) ? Math.abs(n) : 0,
    credit: Number.isFinite(c) ? Math.abs(c) : 0,
  };
}

/* ── DERIVED SALE STATUS (no status column in the DB) ──────────
   The sheet has NO status column — status is DERIVED from
   Final Remarks ONLY, never stored, never from Remarks.
   Rule (set by Ricky 2026-12-05, documented in SALES_SETUP.md),
   case-insensitive, checked in this order:
     Final Remarks blank / empty        -> Confirm
     Final Remarks contains "cancel"    -> Cancel  (covers Cancelled)
     Final Remarks contains "pending"   -> Pending
     anything else (any other text)     -> Confirm
   Blank means Confirm — the default is Confirm, NOT Pending.
   There is NO Rejected status any more (removed 2026-12-05):
   a Final Remarks of "Rejected" contains no cancel/pending
   keyword, so it now derives as Confirm.
   The second argument (remarks) is kept only so existing callers
   don't change — it is ignored for status.
   Do NOT invent a status column in sales_records; derivation only. */
export type SaleStatus = 'Confirm' | 'Cancel' | 'Pending';

export function deriveSaleStatus(
  finalRemarks?: string | null,
  _remarks?: string | null,
): SaleStatus {
  const text = (finalRemarks || '').trim().toLowerCase();
  if (!text) return 'Confirm'; // blank Final Remarks = Confirm
  if (text.includes('cancel')) return 'Cancel';
  if (text.includes('pending')) return 'Pending';
  return 'Confirm'; // any other text = Confirm
}

/**
 * Application-level per-employee scoping for the Sales project.
 * Admins get the query unchanged (all employees). Everyone else
 * gets .eq('employee_id', userId) — their own rows only.
 * Pass the logged-in user's UUID (user.id from AuthContext) and
 * whether their profile role is 'admin'. Never call a Sales query
 * for an employee without going through this helper.
 */
export function salesEmployeeFilter<T>(query: T, userId: string | null | undefined, isAdmin: boolean): T {
  if (isAdmin || !userId) return query;
  return (query as any).eq('employee_id', userId);
}
