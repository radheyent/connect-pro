import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { supabaseSales, isSalesConfigured, deriveSaleStatus, ACTIVATION_TYPES, type SalesRecord, type SaleStatus } from '@/lib/supabaseSales';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { CalendarDays, TrendingUp, TrendingDown } from 'lucide-react';
import { MoneyCell, SalesTableSkeleton, salesTableCls } from '@/components/sales/SalesUi';

/* ─────────────────────────────────────────────────────────────
   Shared data + sections for the ADMIN Sales pages only.
   File: src/components/sales/salesAdminShared.tsx

   The admin Sales area is split into clean tabs (one side-menu
   entry, "Sales"): Sales (list + summary cards), Add Sale,
   Upload Sales, Reports (month-wise, per-employee, field boy
   collection, incentive rates) and Follow-ups (pending
   follow-ups + daily targets). The pieces that more than one
   tab needs live here so they are written once: month helpers,
   the employee lookup (Calling project, by UUID), the
   period-summary aggregation, the field-boy collection
   grouping, the incentive-rates hook, and the Month-wise
   section. No data logic lives in SalesUi.tsx (look only).
   ───────────────────────────────────────────────────────────── */

/** Current month 'YYYY-MM' in LOCAL time (IST). toISOString()
    is UTC — on the 1st before 5:30 AM IST it still says the
    previous month. */
export const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Previous calendar month, 'YYYY-MM' (e.g. current Dec 2026 -> '2026-11').
    Computed from the month string — setMonth(-1) on the 31st
    rolls over (31 Mar -> 3 Mar) and gives the wrong month. */
export const prevMonth = () => {
  const [y, m] = currentMonth().split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/** 'YYYY-MM' -> 'Nov 2026' (falls back to the raw value). */
export const monthLabel = (m: string) => {
  try {
    return format(new Date(`${m}-01T00:00:00`), 'MMMM yyyy');
  } catch {
    return m;
  }
};

/** Inclusive [first day, last day] of a 'YYYY-MM' month.
    BUG FIXED 28 Dec 2026: the old version used
    new Date(y, m-1, 1).toISOString() — local midnight in IST
    is the PREVIOUS day in UTC, so December's range came out
    as 30 Nov to 31 Dec and a 30 Nov sale counted in December. */
export const monthRange = (month: string): [string, string] => {
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return [`${month}-01`, `${month}-${String(lastDay).padStart(2, '0')}`];
};

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export interface Emp { id: string; name: string; employee_code: string | null; role: string; is_active?: boolean | null; }

/** One row of the month-wise summary (aggregated in code, see fetchMonthStats). */
export interface MonthStat {
  month: string; // 'YYYY-MM'
  count: number;
  expense: number;
  credit: number;
  mnp: number;
  newCount: number;
  p2p: number;
  // Status counts — DERIVED from Final Remarks (deriveSaleStatus), not stored.
  confirm: number;
  cancel: number;
  pending: number;
  // Total incentive for the month: Confirm sales × their type's rate
  // (sales_incentive_rates). Only Confirm counts — see SALES_SETUP.md §8.5.
  incentive: number;
  // Top employee of the month — by TOTAL SALES COUNT, never by
  // expense (Ricky, 28 Dec 2026). Tie on count: more Confirm
  // sales wins, then name A-Z, so the result is stable.
  topEmployeeId: string;
  topEmployeeName: string; // stored name; render prefers empMap (Calling project) when available
  topEmployeeSales: number; // that employee's total sales in the month
}

/** Empty status counts, for months with no rows yet. */
export const emptyStatus = { confirm: 0, cancel: 0, pending: 0 };

export type SortKey = 'date_desc' | 'date_asc' | 'expense_desc' | 'expense_asc' | 'credit_desc';

/** Light row used by the period-summary aggregation. */
export interface SummaryRow {
  expense: number | null;
  credit: number | null;
  activation_type: string | null;
  employee_id: string;
  final_remarks: string | null;
  remarks: string | null;
}

export interface PerEmpRow {
  id: string;
  count: number;
  expense: number;
  credit: number;
  confirmMnp: number;
  confirmNew: number;
  confirmP2p: number;
  confirm: number;
  cancel: number;
  pending: number;
}

/* ── Employees (Calling project — names by UUID) ──────────────
   All profiles, active AND inactive — a Disabled employee (e.g.
   Tara) still has past sales rows that must show with a name,
   not "Unknown". Read-only lookup; nobody is reactivated here. */
export function useSalesEmployees() {
  const [employees, setEmployees] = useState<Emp[]>([]);
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('user_profiles')
        .select('id,name,employee_code,role,is_active')
        .in('role', ['employee', 'field_boy'])
        .order('name');
      setEmployees((data as Emp[]) || []);
    })();
  }, []);
  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const empLabel = useCallback((r: SalesRecord) => {
    const e = empMap.get(r.employee_id);
    if (e) return `${e.name}${e.employee_code ? ` (${e.employee_code})` : ''}${e.is_active === false ? ' (Disabled)' : ''}`;
    return r.employee_name || 'Unknown';
  }, [empMap]);
  return { employees, empMap, empLabel };
}

/* ── Period summary (batched fetch + aggregation in code) ─────
   Supabase JS has no GROUP BY, so the summary rows are fetched
   in 1000-row batches and aggregated in code. Status is DERIVED
   from remarks text (deriveSaleStatus) — there is no status
   column. Used by the Sales tab (summary cards) and the Reports
   tab (per-employee totals) so both can never disagree. */
export interface SummaryFilters {
  empFilter?: string;
  activationFilter?: string;
  closedByFilter?: string;
  search?: string;
  /** Derived-status filter (Confirm / Cancel / Pending). 'all' = no filter. */
  statusFilter?: StatusFilter;
}

/** Derived-status filter value — 'all' means no status filter. */
export type StatusFilter = 'all' | SaleStatus;

/* ── Derived-status filter (C-S2) ─────────────────────────────
   Status is DERIVED from Final Remarks (deriveSaleStatus) —
   there is NO status column in sales_records — so the filter
   is expressed on final_remarks with the SAME keyword order
   as the derivation: "cancel" wins over "pending", blank /
   anything else = Confirm.
     Cancel  -> final_remarks contains "cancel" (covers Cancelled)
     Pending -> contains "pending" but NOT "cancel"
     Confirm -> null / empty, or contains neither keyword
   Used by the admin Sales tab list, export and summary so all
   three can never disagree. */
export function applyStatusFilter<T>(query: T, status: StatusFilter): T {
  if (status === 'Cancel') return (query as any).ilike('final_remarks', '%cancel%');
  if (status === 'Pending') {
    return (query as any).ilike('final_remarks', '%pending%').not('final_remarks', 'ilike', '%cancel%');
  }
  if (status === 'Confirm') {
    // NULL final_remarks, or text containing neither keyword.
    // (Empty string '' matches the neither-keyword branch.)
    return (query as any).or('final_remarks.is.null,and(final_remarks.not.ilike.%cancel%,final_remarks.not.ilike.%pending%)');
  }
  return query;
}

export async function fetchSummaryRows(
  range: [string, string] | null,
  filters: SummaryFilters = {},
): Promise<SummaryRow[]> {
  const all: SummaryRow[] = [];
  let from = 0;
  for (;;) {
    let s = supabaseSales.from('sales_records').select('expense,credit,activation_type,employee_id,final_remarks,remarks');
    if (range) s = s.gte('sale_date', range[0]).lte('sale_date', range[1]);
    if (filters.empFilter && filters.empFilter !== 'all') s = s.eq('employee_id', filters.empFilter);
    if (filters.activationFilter && filters.activationFilter !== 'all') s = s.eq('activation_type', filters.activationFilter);
    if (filters.closedByFilter && filters.closedByFilter !== 'all') s = s.eq('closed_by', filters.closedByFilter);
    if (filters.statusFilter && filters.statusFilter !== 'all') s = applyStatusFilter(s, filters.statusFilter);
    const q = (filters.search || '').trim();
    if (q) {
      const safe = escapeLike(q);
      s = s.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,remarks.ilike.%${safe}%,final_remarks.ilike.%${safe}%,closed_by.ilike.%${safe}%,employee_name.ilike.%${safe}%,revenue_remarks.ilike.%${safe}%,activation_type.ilike.%${safe}%`);
    }
    const { data, error } = await s.range(from, from + 999);
    if (error) throw error;
    const batch = (data || []) as SummaryRow[];
    all.push(...batch);
    if (batch.length < 1000) break;
    from += 1000;
  }
  return all;
}

export function aggregateSummary(rows: SummaryRow[]): {
  summary: { count: number; expense: number; credit: number; mnp: number; newCount: number; p2p: number } & typeof emptyStatus;
  perEmp: PerEmpRow[];
} {  const statusOf = (r: SummaryRow) => deriveSaleStatus(r.final_remarks, r.remarks);
  const countStatus = (status: string) => rows.filter((r) => statusOf(r) === status).length;
  const summary = {
    count: rows.length,
    expense: rows.reduce((a, r) => a + (Number(r.expense) || 0), 0),
    credit: rows.reduce((a, r) => a + (Number(r.credit) || 0), 0),
    mnp: rows.filter((r) => r.activation_type === 'MNP').length,
    newCount: rows.filter((r) => r.activation_type === 'New').length,
    p2p: rows.filter((r) => r.activation_type === 'P2P').length,
    confirm: countStatus('Confirm'),
    cancel: countStatus('Cancel'),
    pending: countStatus('Pending'),
  };
  const byEmp = new Map<string, PerEmpRow>();
  rows.forEach((r) => {
    const cur = byEmp.get(r.employee_id) || { id: r.employee_id, count: 0, expense: 0, credit: 0, confirmMnp: 0, confirmNew: 0, confirmP2p: 0, ...emptyStatus };
    cur.count += 1;
    cur.expense += Number(r.expense) || 0;
    cur.credit += Number(r.credit) || 0;
    const st = statusOf(r);
    if (st === 'Confirm') {
      cur.confirm += 1;
      // Confirm counts per type — for the Incentive column.
      if (r.activation_type === 'MNP') cur.confirmMnp += 1;
      else if (r.activation_type === 'New') cur.confirmNew += 1;
      else if (r.activation_type === 'P2P') cur.confirmP2p += 1;
    }
    else if (st === 'Cancel') cur.cancel += 1;
    else cur.pending += 1;
    byEmp.set(r.employee_id, cur);
  });
  return { summary, perEmp: [...byEmp.values()].sort((a, b) => b.expense - a.expense) };
}

/* ── RPC-first aggregation (C-S11) ─────────────────────────────
   sales-aggregates.sql (repo root) defines Postgres RPCs that
   return the same aggregates the client computes above, without
   downloading every row. The app tries the RPC first; when the
   SQL file has not been run yet the RPC call fails and the
   caller falls back to the existing client aggregation — same
   numbers either way, nothing breaks. Run sales-aggregates.sql
   once in the 2nd project to stop the full-row downloads. */
async function tryRpc<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    const { data, error } = await supabaseSales.rpc(fn, args);
    if (error) throw error;
    return data as T;
  } catch {
    return null; // RPC not installed yet — caller falls back.
  }
}

interface PeriodSummaryRpcRow {
  employee_id: string;
  count: number | string;
  expense: number | string;
  credit: number | string;
  mnp: number | string;
  new_count: number | string;
  p2p: number | string;
  confirm_mnp: number | string;
  confirm_new: number | string;
  confirm_p2p: number | string;
  confirm: number | string;
  cancel: number | string;
  pending: number | string;
}

/** Period summary + per-employee totals: RPC first (sales_period_summary),
    client aggregation as fallback. Returns exactly what
    aggregateSummary(fetchSummaryRows(...)) returns. */
export async function fetchPeriodSummary(
  range: [string, string] | null,
  filters: SummaryFilters = {},
): Promise<ReturnType<typeof aggregateSummary>> {
  const rpcRows = await tryRpc<PeriodSummaryRpcRow[]>('sales_period_summary', {
    p_from: range ? range[0] : null,
    p_to: range ? range[1] : null,
    p_employee_id: filters.empFilter && filters.empFilter !== 'all' ? filters.empFilter : null,
    p_activation: filters.activationFilter && filters.activationFilter !== 'all' ? filters.activationFilter : null,
    p_closed_by: filters.closedByFilter && filters.closedByFilter !== 'all' ? filters.closedByFilter : null,
    p_search: (filters.search || '').trim() || null,
    p_status: filters.statusFilter && filters.statusFilter !== 'all' ? filters.statusFilter : null,
  });
  if (rpcRows) {
    const num = (v: number | string) => Number(v) || 0;
    const perEmp: PerEmpRow[] = rpcRows.map((r) => ({
      id: r.employee_id,
      count: num(r.count),
      expense: num(r.expense),
      credit: num(r.credit),
      confirmMnp: num(r.confirm_mnp),
      confirmNew: num(r.confirm_new),
      confirmP2p: num(r.confirm_p2p),
      confirm: num(r.confirm),
      cancel: num(r.cancel),
      pending: num(r.pending),
    }));
    const summary = {
      count: perEmp.reduce((a, e) => a + e.count, 0),
      expense: perEmp.reduce((a, e) => a + e.expense, 0),
      credit: perEmp.reduce((a, e) => a + e.credit, 0),
      mnp: rpcRows.reduce((a, r) => a + num(r.mnp), 0),
      newCount: rpcRows.reduce((a, r) => a + num(r.new_count), 0),
      p2p: rpcRows.reduce((a, r) => a + num(r.p2p), 0),
      confirm: perEmp.reduce((a, e) => a + e.confirm, 0),
      cancel: perEmp.reduce((a, e) => a + e.cancel, 0),
      pending: perEmp.reduce((a, e) => a + e.pending, 0),
    };
    return { summary, perEmp };
  }
  return aggregateSummary(await fetchSummaryRows(range, filters));
}

/* ── Field Boy Collection (grouped by Closed By) ──────────────
   RULE (shown in the UI): Credit pending = rows where credit = 0
   AND status is Confirm or Pending; the pending amount per
   customer is that row's expense (visit charge). */
export interface CollectionRow {
  closed_by: string | null;
  expense: number | null;
  credit: number | null;
  final_remarks: string | null;
  remarks: string | null;
  customer_name: string | null;
  customer_phone: string | null;
}

export interface FbGroup {
  name: string;
  total: number;
  expense: number;
  credit: number;
  pendingCount: number;
  pendingAmount: number;
  pending: Array<{ customer_name: string | null; customer_phone: string | null; expense: number; status: SaleStatus }>;
}

export async function fetchCollectionRows(range: [string, string] | null): Promise<CollectionRow[]> {
  const all: CollectionRow[] = [];
  let from = 0;
  for (;;) {
    let q = supabaseSales.from('sales_records')
      .select('closed_by,expense,credit,final_remarks,remarks,customer_name,customer_phone');
    if (range) q = q.gte('sale_date', range[0]).lte('sale_date', range[1]);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw error;
    all.push(...((data || []) as CollectionRow[]));
    if ((data || []).length < 1000) break;
    from += 1000;
  }
  return all;
}

export function groupCollectionByFb(rows: CollectionRow[]): FbGroup[] {
  const map = new Map<string, FbGroup>();
  for (const r of rows) {
    const name = (r.closed_by || '').trim();
    if (!name) continue; // no Closed By = nobody closed it in the field
    let g = map.get(name);
    if (!g) { g = { name, total: 0, expense: 0, credit: 0, pendingCount: 0, pendingAmount: 0, pending: [] }; map.set(name, g); }
    const st = deriveSaleStatus(r.final_remarks, r.remarks);
    g.total += 1;
    g.expense += Number(r.expense) || 0;
    g.credit += Number(r.credit) || 0;
    if ((Number(r.credit) || 0) === 0 && (st === 'Confirm' || st === 'Pending')) {
      g.pendingCount += 1;
      g.pendingAmount += Number(r.expense) || 0;
      g.pending.push({ customer_name: r.customer_name, customer_phone: r.customer_phone, expense: Number(r.expense) || 0, status: st });
    }
  }
  return [...map.values()].sort((a, b) => b.pendingAmount - a.pendingAmount);
}

interface CollectionRpcRow {
  closed_by: string;
  total: number | string;
  expense: number | string;
  credit: number | string;
  pending_count: number | string;
  pending_amount: number | string;
  pending_customers: Array<{ customer_name: string | null; customer_phone: string | null; expense: number | string; status: SaleStatus }> | null;
}

/** Field Boy Collection groups: RPC first (sales_collection_summary),
    client aggregation as fallback. Returns exactly what
    groupCollectionByFb(fetchCollectionRows(...)) returns. */
export async function fetchCollectionGroups(range: [string, string] | null): Promise<FbGroup[]> {
  const rpcRows = await tryRpc<CollectionRpcRow[]>('sales_collection_summary', {
    p_from: range ? range[0] : null,
    p_to: range ? range[1] : null,
  });
  if (rpcRows) {
    const num = (v: number | string) => Number(v) || 0;
    return rpcRows.map((g) => ({
      name: g.closed_by,
      total: num(g.total),
      expense: num(g.expense),
      credit: num(g.credit),
      pendingCount: num(g.pending_count),
      pendingAmount: num(g.pending_amount),
      pending: (g.pending_customers || []).map((p) => ({
        customer_name: p.customer_name,
        customer_phone: p.customer_phone,
        expense: num(p.expense),
        status: p.status,
      })),
    }));
  }
  return groupCollectionByFb(await fetchCollectionRows(range));
}

/* ── Incentive Rates ──────────────────────────────────────────
   Per-sale rate for MNP / New / P2P. Incentive sirf Confirm
   sales par milta hai (Confirm × us type ka rate). onSaved is
   called after a successful save so callers can refresh data
   that depends on the rates (e.g. the month-wise Incentive
   column). */
export function useIncentiveRates(onSaved?: () => void) {
  const [rates, setRates] = useState<Record<string, number>>({ MNP: 0, New: 0, P2P: 0 });
  const [rateInputs, setRateInputs] = useState<Record<string, string>>({ MNP: '0', New: '0', P2P: '0' });
  const [ratesLoading, setRatesLoading] = useState(true);
  const [savingRates, setSavingRates] = useState(false);

  const fetchRates = useCallback(async () => {
    if (!isSalesConfigured) { setRatesLoading(false); return; }
    try {
      const { data, error } = await supabaseSales.from('sales_incentive_rates').select('activation_type,rate');
      if (error) throw error;
      const m: Record<string, number> = { MNP: 0, New: 0, P2P: 0 };
      (data || []).forEach((r: any) => { m[r.activation_type] = Number(r.rate) || 0; });
      setRates(m);
      setRateInputs({ MNP: String(m.MNP), New: String(m.New), P2P: String(m.P2P) });
    } catch (e: any) {
      toast.error('Failed to load incentive rates: ' + e.message);
    } finally {
      setRatesLoading(false);
    }
  }, []);

  useEffect(() => { fetchRates(); }, [fetchRates]);

  const saveRates = async () => {
    const vals = ACTIVATION_TYPES.map((t) => ({ activation_type: t, rate: parseFloat((rateInputs[t] || '0').replace(/[₹,\s]/g, '')) }));
    if (vals.some((v) => !Number.isFinite(v.rate) || v.rate < 0)) { toast.error('Rate must be 0 or more'); return; }
    setSavingRates(true);
    try {
      const { error } = await supabaseSales.from('sales_incentive_rates')
        .upsert(vals.map((v) => ({ ...v, updated_at: new Date().toISOString() })), { onConflict: 'activation_type' });
      if (error) throw error;
      toast.success('Incentive rates save ho gaye');
      const m: Record<string, number> = { ...rates };
      vals.forEach((v) => { m[v.activation_type] = v.rate; });
      setRates(m);
      onSaved?.();
    } catch (e: any) {
      toast.error('Failed to save rates: ' + (e?.message || 'unknown error'));
    } finally {
      setSavingRates(false);
    }
  };

  /** Per-employee incentive for the selected period: Confirm MNP ×
      MNP rate + Confirm New × New rate + Confirm P2P × P2P rate.
      Only Confirm counts. */
  const empIncentive = useCallback((e: { confirmMnp: number; confirmNew: number; confirmP2p: number }) =>
    e.confirmMnp * (rates.MNP || 0) + e.confirmNew * (rates.New || 0) + e.confirmP2p * (rates.P2P || 0),
    [rates]);

  return { rates, rateInputs, setRateInputs, ratesLoading, savingRates, saveRates, empIncentive, fetchRates };
}

/* ── Month-wise section (Reports tab) ─────────────────────────
   Comparison strip: current month vs previous month (expense,
   credit and sales count, with ₹ and % difference — green up,
   red down).
   Then one row per month present in sales_records, newest first:
   sales, expense, credit, MNP / New / P2P, Confirm / Cancel /
   Pending (status derived from Final Remarks), top
   employee (by expense), incentive (Confirm × rate).
   Clicking a month row opens the Sales tab filtered to that
   month (wired via onSelectMonth — the Reports page navigates
   to /admin/sales with the month in location state). */
export const MonthWiseSection: React.FC<{
  stats: MonthStat[];
  loading: boolean;
  curStat: MonthStat;
  prevStat: MonthStat;
  activeMonth: string | null;
  empName: (id: string, fallback: string) => string;
  onSelectMonth: (month: string) => void;
}> = ({ stats, loading, curStat, prevStat, activeMonth, empName, onSelectMonth }) => {
  const expDiff = curStat.expense - prevStat.expense;
  const expPct = prevStat.expense !== 0 ? (expDiff / Math.abs(prevStat.expense)) * 100 : null;
  const credDiff = curStat.credit - prevStat.credit;
  const credPct = prevStat.credit !== 0 ? (credDiff / Math.abs(prevStat.credit)) * 100 : null;
  const countDiff = curStat.count - prevStat.count;
  const countPct = prevStat.count !== 0 ? (countDiff / prevStat.count) * 100 : null;
  const up = (d: number) => d >= 0;

  const DiffChip: React.FC<{ diff: number; pct: number | null; unit: string; invert?: boolean }> = ({ diff, pct, unit, invert }) => {
    // Expense badhna achha nahi hai — invert par up = red, down = green.
    const isUp = invert ? !up(diff) : up(diff);
    const Icon = isUp ? TrendingUp : TrendingDown;
    return (
      <span className={`inline-flex items-center gap-1 px-1 py-px text-[9px] font-bold rounded-full ${isUp ? 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300' : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'}`}>
        <Icon className="h-2.5 w-2.5" />
        {diff >= 0 ? '+' : ''}{unit === '₹' ? `₹${diff.toFixed(0)}` : diff}
        {pct !== null ? ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)` : ' (no sales last month)'}
      </span>
    );
  };

  return (
    <Card className="py-0 gap-0">
      <CardHeader className="px-3 pt-2.5 pb-1.5">
        <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
          <CalendarDays className="h-4 w-4" /> Month-wise Sales
          <span className="font-normal text-slate-400">— current month &amp; previous months · click a month to open the Sales tab filtered to it</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-3 pb-2.5 pt-0 space-y-2.5">
        {/* Current vs Previous month — same compact 52px chip style as
            SalesStats: fixed height, tight padding, 15px bold value,
            9px uppercase label, subtle border + shadow. */}
        <div className="grid grid-cols-2 gap-2">
          <div className="flex h-[52px] flex-col justify-center rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 shadow-sm">
            <p className="truncate text-[9px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Current month · {monthLabel(curStat.month)}
            </p>
            <p className="truncate text-[15px] leading-tight font-bold tabular-nums dark:text-white">{curStat.count} sales · {curStat.confirm} confirm</p>
            <p className="truncate text-[9px] leading-tight text-slate-400">₹{curStat.expense.toFixed(0)} expense · ₹{curStat.credit.toFixed(0)} credit · {curStat.pending} pending</p>
          </div>
          <div className="flex h-[52px] flex-col justify-center rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 shadow-sm">
            <p className="truncate text-[9px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Previous month · {monthLabel(prevStat.month)}
            </p>
            <p className="truncate text-[15px] leading-tight font-bold tabular-nums dark:text-white">{prevStat.count} sales · {prevStat.confirm} confirm</p>
            <p className="truncate text-[9px] leading-tight text-slate-400">₹{prevStat.expense.toFixed(0)} expense · ₹{prevStat.credit.toFixed(0)} credit · {prevStat.pending} pending</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-600 dark:text-slate-300">vs last month:</span>
          <span>Expense</span>
          <DiffChip diff={expDiff} pct={expPct} unit="₹" invert />
          <span>Credit</span>
          <DiffChip diff={credDiff} pct={credPct} unit="₹" />
          <span>Sales</span>
          <DiffChip diff={countDiff} pct={countPct} unit="" />
        </div>

        {/* Per-month table */}
        {loading ? (
          <SalesTableSkeleton rows={3} />
        ) : stats.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">No sales data yet — upload a month from the Upload Sales tab.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={salesTableCls}>
              <thead>
                <tr className="text-left text-xs text-slate-400 border-b">
                  <th className="py-2 pr-2">Month</th>
                  <th className="py-2 pr-2 text-right">Sales</th>
                  <th className="py-2 pr-2 text-right">Expense</th>
                  <th className="py-2 pr-2 text-right">Credit</th>
                  <th className="py-2 pr-2 text-right">MNP</th>
                  <th className="py-2 pr-2 text-right">New</th>
                  <th className="py-2 pr-2 text-right">P2P</th>
                  <th className="py-2 pr-2 text-right">Confirm</th>
                  <th className="py-2 pr-2 text-right">Cancel</th>
                  <th className="py-2 pr-2 text-right">Pending</th>
                  <th className="py-2 pr-2 text-right">Incentive</th>
                  <th className="py-2 text-right" title="Top employee by total sales count in the month">Top Employee</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => {
                  const active = activeMonth === s.month;
                  return (
                    <tr
                      key={s.month}
                      onClick={() => onSelectMonth(s.month)}
                      title={`Show ${monthLabel(s.month)} sales in the Sales tab`}
                      className={`border-b border-slate-100 dark:border-slate-800 last:border-0 cursor-pointer ${active ? 'bg-blue-50 dark:bg-blue-950/30' : 'odd:bg-slate-50/60 dark:odd:bg-slate-800/30 hover:bg-slate-100/60 dark:hover:bg-slate-700/40'}`}
                    >
                      <td className="py-2 pr-2 font-medium whitespace-nowrap">
                        {monthLabel(s.month)}
                        {s.month === currentMonth() && <span className="ml-2 text-[10px] font-bold uppercase text-green-700 dark:text-green-400">Current</span>}
                        {active && <span className="ml-2 text-[10px] font-bold uppercase text-blue-700 dark:text-blue-400">Showing</span>}
                      </td>
                      <td className="py-2 pr-2 text-right tabular-nums">{s.count}</td>
                      <td className="py-2 pr-2 text-right"><MoneyCell value={s.expense} /></td>
                      <td className="py-2 pr-2 text-right"><MoneyCell value={s.credit} /></td>
                      <td className="py-2 pr-2 text-right tabular-nums">{s.mnp}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{s.newCount}</td>
                      <td className="py-2 pr-2 text-right tabular-nums">{s.p2p}</td>
                      <td className="py-2 pr-2 text-right tabular-nums text-green-700 dark:text-green-400 font-semibold">{s.confirm}</td>
                      <td className="py-2 pr-2 text-right tabular-nums text-orange-700 dark:text-orange-400 font-semibold">{s.cancel}</td>
                      <td className="py-2 pr-2 text-right tabular-nums font-semibold">{s.pending}</td>
                      <td className="py-2 pr-2 text-right" title="Incentive is paid only on Confirm sales"><MoneyCell value={s.incentive} /></td>
                      <td className="py-2 text-right">
                        {s.topEmployeeId ? (
                          <span className="font-medium">{empName(s.topEmployeeId, s.topEmployeeName)}</span>
                        ) : '—'}
                        {s.topEmployeeId ? (
                          <span className="block text-xs text-slate-400 tabular-nums">{s.topEmployeeSales} sales</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

/* ── Month-wise summary data (all months, all employees) ──────
   Supabase JS has no GROUP BY, so this fetches only the light
   columns needed and aggregates in code, in 1000-row batches —
   same pattern as fetchSummaryRows. No view / RPC / extra SQL
   required; the UI works on any existing setup. Returns the
   stats plus the current- and previous-month rows for the
   comparison strip. */

/** Top employee per month by TOTAL SALES COUNT (tie: more
    Confirm, then name A-Z). Light columns only, batched.
    Used to override the old sales_month_summary RPC, whose top
    employee was by expense; stops being called once the
    updated sales-aggregates.sql (top_employee_sales) is run. */
async function fetchTopEmployeeByMonth(): Promise<Map<string, { id: string; name: string; sales: number }>> {
  const byMonth = new Map<string, Map<string, { name: string; count: number; confirm: number }>>();
  let from = 0;
  for (;;) {
    const { data, error } = await supabaseSales
      .from('sales_records')
      .select('month,employee_id,employee_name,final_remarks,remarks')
      .order('month', { ascending: false })
      .range(from, from + 999);
    if (error) throw error;
    const batch = (data || []) as Array<{
      month: string | null; employee_id: string; employee_name: string | null;
      final_remarks: string | null; remarks: string | null;
    }>;
    for (const r of batch) {
      if (!r.month || !r.employee_id) continue;
      let byEmp = byMonth.get(r.month);
      if (!byEmp) { byEmp = new Map(); byMonth.set(r.month, byEmp); }
      const cur = byEmp.get(r.employee_id) || { name: r.employee_name || 'Unknown', count: 0, confirm: 0 };
      cur.count += 1;
      if (deriveSaleStatus(r.final_remarks, r.remarks) === 'Confirm') cur.confirm += 1;
      if (r.employee_name) cur.name = r.employee_name;
      byEmp.set(r.employee_id, cur);
    }
    if (batch.length < 1000) break;
    from += 1000;
  }
  const tops = new Map<string, { id: string; name: string; sales: number }>();
  byMonth.forEach((byEmp, month) => {
    let top = { id: '', name: '', count: 0, confirm: -1 };
    byEmp.forEach((v, id) => {
      if (v.count > top.count
        || (v.count === top.count && v.confirm > top.confirm)
        || (v.count === top.count && v.confirm === top.confirm && v.name.localeCompare(top.name) < 0)) {
        top = { id, name: v.name, count: v.count, confirm: v.confirm };
      }
    });
    if (top.id) tops.set(month, { id: top.id, name: top.name, sales: top.count });
  });
  return tops;
}

export function useMonthStats() {
  const [monthStats, setMonthStats] = useState<MonthStat[]>([]);
  const [monthStatsLoading, setMonthStatsLoading] = useState(true);

  const fetchMonthStats = useCallback(async () => {
    if (!isSalesConfigured) { setMonthStatsLoading(false); return; }
    setMonthStatsLoading(true);
    try {
      // ── C-S11: RPC first (sales_month_summary, see
      // sales-aggregates.sql). Falls back to the client loop
      // below when the SQL file has not been run yet.
      const rpcStats = await tryRpc<Array<{
        month: string; count: number | string; expense: number | string; credit: number | string;
        mnp: number | string; new_count: number | string; p2p: number | string;
        confirm: number | string; cancel: number | string; pending: number | string;
        incentive: number | string; top_employee_id: string | null;
        top_employee_name: string | null;
        // New SQL returns top_employee_sales (count); the old SQL
        // returned top_employee_expense — its top employee was by
        // EXPENSE, which Ricky rejected (28 Dec 2026), so that
        // field is never used for the top employee any more.
        top_employee_sales?: number | string | null;
        top_employee_expense?: number | string | null;
      }>>('sales_month_summary', {});
      if (rpcStats) {
        const num = (v: number | string | null | undefined) => Number(v) || 0;
        const rpcHasSalesTop = rpcStats.some((s) => s.top_employee_sales !== null && s.top_employee_sales !== undefined);
        // Old RPC still installed: recompute the top employee by
        // sales count from light rows (month + employee only) and
        // override. Once the updated sales-aggregates.sql is run,
        // the RPC returns the count itself and this fetch stops.
        const tops = rpcHasSalesTop ? null : await fetchTopEmployeeByMonth().catch(() => null);
        setMonthStats(rpcStats.map((s) => {
          const top = tops?.get(s.month);
          return {
            month: s.month, count: num(s.count), expense: num(s.expense), credit: num(s.credit),
            mnp: num(s.mnp), newCount: num(s.new_count), p2p: num(s.p2p),
            confirm: num(s.confirm), cancel: num(s.cancel), pending: num(s.pending),
            incentive: num(s.incentive),
            topEmployeeId: rpcHasSalesTop ? (s.top_employee_id || '') : (top?.id || ''),
            topEmployeeName: rpcHasSalesTop ? (s.top_employee_name || '') : (top?.name || ''),
            topEmployeeSales: rpcHasSalesTop ? num(s.top_employee_sales) : (top?.sales || 0),
          };
        }));
        return;
      }
      // Incentive rates first — the month-wise Incentive column is
      // Confirm sales × their type's rate (only Confirm counts).
      const { data: rateRows } = await supabaseSales.from('sales_incentive_rates').select('activation_type,rate');
      const rateMap: Record<string, number> = {};
      (rateRows || []).forEach((r: any) => { rateMap[r.activation_type] = Number(r.rate) || 0; });
      interface Agg extends MonthStat { byEmp: Map<string, { name: string; count: number; confirm: number }> }
      const byMonth = new Map<string, Agg>();
      let from = 0;
      for (;;) {
        // final_remarks + remarks are fetched too: per-month status
        // counts are DERIVED from them (deriveSaleStatus).
        const { data, error } = await supabaseSales
          .from('sales_records')
          .select('month,expense,credit,activation_type,employee_id,employee_name,final_remarks,remarks')
          .order('month', { ascending: false })
          .range(from, from + 999);
        if (error) throw error;
        const batch = (data || []) as Array<{
          month: string | null; expense: number | null; credit: number | null; activation_type: string | null;
          employee_id: string; employee_name: string | null;
          final_remarks: string | null; remarks: string | null;
        }>;
        for (const r of batch) {
          const m = r.month || '';
          if (!m) continue;
          let s = byMonth.get(m);
          if (!s) {
            s = { month: m, count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0, ...emptyStatus, incentive: 0, topEmployeeId: '', topEmployeeName: '', topEmployeeSales: 0, byEmp: new Map() };
            byMonth.set(m, s);
          }
          s.count += 1;
          s.expense += Number(r.expense) || 0;
          s.credit += Number(r.credit) || 0;
          if (r.activation_type === 'MNP') s.mnp += 1;
          else if (r.activation_type === 'New') s.newCount += 1;
          else if (r.activation_type === 'P2P') s.p2p += 1;
          const st = deriveSaleStatus(r.final_remarks, r.remarks);
          if (st === 'Confirm') {
            s.confirm += 1;
            // Incentive is paid only on Confirm sales.
            s.incentive += rateMap[r.activation_type || ''] || 0;
          }
          else if (st === 'Cancel') s.cancel += 1;
          else s.pending += 1;
          const cur = s.byEmp.get(r.employee_id) || { name: r.employee_name || 'Unknown', count: 0, confirm: 0 };
          cur.count += 1;
          if (st === 'Confirm') cur.confirm += 1;
          if (r.employee_name) cur.name = r.employee_name;
          s.byEmp.set(r.employee_id, cur);
        }
        if (batch.length < 1000) break;
        from += 1000;
      }
      const stats: MonthStat[] = [...byMonth.values()].map((s) => {
        let top = { id: '', name: '', count: 0, confirm: -1 };
        s.byEmp.forEach((v, id) => {
          if (v.count > top.count
            || (v.count === top.count && v.confirm > top.confirm)
            || (v.count === top.count && v.confirm === top.confirm && v.name.localeCompare(top.name) < 0)) {
            top = { id, name: v.name, count: v.count, confirm: v.confirm };
          }
        });
        return {
          month: s.month, count: s.count, expense: s.expense, credit: s.credit, mnp: s.mnp,
          newCount: s.newCount, p2p: s.p2p,
          confirm: s.confirm, cancel: s.cancel, pending: s.pending,
          incentive: s.incentive,
          topEmployeeId: top.id,
          topEmployeeName: top.name, topEmployeeSales: top.count,
        };
      }).sort((a, b) => b.month.localeCompare(a.month)); // newest month first
      setMonthStats(stats);
    } catch (e: any) {
      toast.error('Failed to load the month-wise summary: ' + e.message);
    } finally {
      setMonthStatsLoading(false);
    }
  }, []);

  useEffect(() => { fetchMonthStats(); }, [fetchMonthStats]);

  const emptyMonth = (m: string): MonthStat => ({
    month: m, count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0,
    ...emptyStatus, incentive: 0, topEmployeeId: '', topEmployeeName: '', topEmployeeSales: 0,
  });
  const curMonthStat = useMemo(
    () => monthStats.find((s) => s.month === currentMonth()) || emptyMonth(currentMonth()),
    [monthStats]);
  const prevMonthStat = useMemo(
    () => monthStats.find((s) => s.month === prevMonth()) || emptyMonth(prevMonth()),
    [monthStats]);

  return { monthStats, monthStatsLoading, curMonthStat, prevMonthStat, fetchMonthStats };
}
