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
  revenue?: number | null;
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

export const ACTIVATION_TYPES = ['MNP', 'New', 'P2P'] as const; // P2P = prepaid to postpaid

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
