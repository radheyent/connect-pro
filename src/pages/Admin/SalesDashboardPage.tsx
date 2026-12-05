import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { supabaseSales, isSalesConfigured, deriveSaleStatus, todayLocal, ACTIVATION_TYPES, type SalesRecord, type SaleStatus } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  IndianRupee, ChevronLeft, ChevronRight, Filter, Calendar, Search,
  Receipt, Users, RefreshCw, ArrowLeftRight, Sparkles, Repeat, X,
  Pencil, Trash2, Download, TrendingUp, TrendingDown, CalendarDays,
  CheckCircle2, XCircle, Ban, Clock, BellRing, Target, Wallet,
  ChevronDown, ChevronUp, Check,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import SalesRecordForm, { type SalesFormValues } from '@/components/sales/SalesRecordForm';
import {
  ActivationBadge, MoneyCell, SalesPageHeader, SalesStats, SalesTabs,
  SalesNotConfigured, SalesEmptyState, SalesTableSkeleton, formatSaleDate,
  downloadSalesCsv, StatusBadge,
} from '@/components/sales/SalesUi';

/* ─────────────────────────────────────────────────────────────
   Admin — Sales Dashboard (2nd Supabase project: HR + Sales)
   File: src/pages/Admin/SalesDashboardPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).

   Data comes from supabaseSales.sales_records (2nd project).
   Columns match the All_Sales_Data sheet exactly (Table1_12):
   Date | Employee | Closed By | CustomerName | CustomerNo |
   ActivationType (MNP / New / P2P — P2P = prepaid to postpaid) | Remarks | Final Remarks |
   Expense (visit charge) | Credit (amount collected — NOT in the
   sheet, 0 on upload, entered later) | Expense Remarks (DB column
   revenue_remarks). Expense and Credit are ALWAYS >= 0 (Dr/Cr are
   separate — NO negative amounts in Sales; an old sheet's -100
   becomes Expense 100 on upload). The legacy visit-charge DB
   column is never shown.
   There is NO status column in the sheet or the DB — status
   (Confirm / Cancel / Rejected / Pending) is DERIVED from the
   Final Remarks / Remarks text (deriveSaleStatus in
   src/lib/supabaseSales.ts): "confirm" -> Confirm, "cancel" ->
   Cancel, "reject" -> Rejected, "pending" / blank / no keyword
   -> Pending, case-insensitive, final_remarks checked first.
   Employee names / EMP codes come from user_profiles in the
   CALLING project — matched by UUID (employee_id), never by name.
   "Closed By" is a name string only, never resolved to a user.
   All list + summary queries are server-side, month-wise,
   with pagination (20/page), following MyConveyancePage.
   Month-wise summary (below): Supabase JS has no GROUP BY, so
   the per-month totals are aggregated IN CODE from paginated
   batches of 6 light columns (month, expense, credit,
   activation_type, employee_id, employee_name) — the same
   pattern fetchSummaryRows
   already uses. No view / RPC / extra SQL is needed: the month
   column is already indexed (idx_sales_month_employee) and the
   data set is ~10k rows, so the fetch is cheap. If the data ever
   grows large, the same aggregation could move to a Postgres
   view — the UI does not depend on one.
   ───────────────────────────────────────────────────────────── */

const PAGE_SIZE = 20;

const currentMonth = () => new Date().toISOString().slice(0, 7);

/** Previous calendar month, 'YYYY-MM' (e.g. current Dec 2026 -> '2026-11'). */
const prevMonth = () => {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return d.toISOString().slice(0, 7);
};

/** 'YYYY-MM' -> 'Nov 2026' (falls back to the raw value). */
const monthLabel = (m: string) => {
  try {
    return format(new Date(`${m}-01T00:00:00`), 'MMMM yyyy');
  } catch {
    return m;
  }
};

const monthRange = (month: string): [string, string] => {
  const [y, m] = month.split('-').map(Number);
  return [new Date(y, m - 1, 1).toISOString().slice(0, 10), new Date(y, m, 1).toISOString().slice(0, 10)];
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

interface Emp { id: string; name: string; employee_code: string | null; role: string; is_active?: boolean | null; }

/** One row of the month-wise summary (aggregated in code, see fetchMonthStats). */
interface MonthStat {
  month: string; // 'YYYY-MM'
  count: number;
  expense: number;
  credit: number;
  mnp: number;
  newCount: number;
  p2p: number;
  // Status counts — DERIVED from remarks text (deriveSaleStatus), not stored.
  confirm: number;
  cancel: number;
  rejected: number;
  pending: number;
  // Total incentive for the month: Confirm sales × their type's rate
  // (sales_incentive_rates). Only Confirm counts — see SALES_SETUP.md §8.5.
  incentive: number;
  topEmployeeId: string;
  topEmployeeName: string; // stored name; render prefers empMap (Calling project) when available
  topEmployeeExpense: number;
}

/** Empty status counts, for months with no rows yet. */
const emptyStatus = { confirm: 0, cancel: 0, rejected: 0, pending: 0 };

type SortKey = 'date_desc' | 'date_asc' | 'expense_desc' | 'expense_asc' | 'credit_desc';

/* ── Month-wise section (admin Sales dashboard) ─────────────────
   Comparison strip: current month vs previous month (expense,
   credit and sales count, with ₹ and % difference — green up,
   red down).
   Then one row per month present in sales_records, newest first:
   sales, expense, credit, MNP / New / P2P, Confirm / Cancel /
   Rejected / Pending (status derived from remarks text), top
   employee (by expense).
   Clicking a month row filters the sales table below to that month
   (wired to the dashboard's month state via onSelectMonth). */
const MonthWiseSection: React.FC<{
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

  const DiffChip: React.FC<{ diff: number; pct: number | null; unit: string }> = ({ diff, pct, unit }) => {
    const isUp = up(diff);
    const Icon = isUp ? TrendingUp : TrendingDown;
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold rounded-full ${isUp ? 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300' : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'}`}>
        <Icon className="h-3.5 w-3.5" />
        {diff >= 0 ? '+' : ''}{unit === '₹' ? `₹${diff.toFixed(0)}` : diff}
        {pct !== null ? ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)` : ' (no sales last month)'}
      </span>
    );
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
          <CalendarDays className="h-4 w-4" /> Month-wise Sales
          <span className="font-normal text-slate-400">— current month &amp; previous months · click a month to filter the table below</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 pt-0 space-y-4">
        {/* Current vs Previous month */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Current month · {monthLabel(curStat.month)}
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums dark:text-white">₹{curStat.expense.toFixed(0)} expense · ₹{curStat.credit.toFixed(0)} credit</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{curStat.count} sales · {curStat.confirm} confirm · {curStat.pending} pending</p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Previous month · {monthLabel(prevStat.month)}
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums dark:text-white">₹{prevStat.expense.toFixed(0)} expense · ₹{prevStat.credit.toFixed(0)} credit</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{prevStat.count} sales · {prevStat.confirm} confirm · {prevStat.pending} pending</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-600 dark:text-slate-300">vs last month:</span>
          <span>Expense</span>
          <DiffChip diff={expDiff} pct={expPct} unit="₹" />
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
            <table className="w-full text-sm">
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
                  <th className="py-2 pr-2 text-right">Rejected</th>
                  <th className="py-2 pr-2 text-right">Pending</th>
                  <th className="py-2 pr-2 text-right">Incentive</th>
                  <th className="py-2 text-right">Top Employee</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => {
                  const active = activeMonth === s.month;
                  return (
                    <tr
                      key={s.month}
                      onClick={() => onSelectMonth(s.month)}
                      title={`Show ${monthLabel(s.month)} sales in the table below`}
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
                      <td className="py-2 pr-2 text-right tabular-nums text-amber-700 dark:text-amber-400 font-semibold">{s.rejected}</td>
                      <td className="py-2 pr-2 text-right tabular-nums font-semibold">{s.pending}</td>
                      <td className="py-2 pr-2 text-right" title="Incentive sirf Confirm sales par milta hai"><MoneyCell value={s.incentive} /></td>
                      <td className="py-2 text-right">
                        {s.topEmployeeId ? (
                          <span className="font-medium">{empName(s.topEmployeeId, s.topEmployeeName)}</span>
                        ) : '—'}
                        {s.topEmployeeId ? (
                          <span className="block text-xs text-slate-400"><MoneyCell value={s.topEmployeeExpense} /></span>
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

const SalesDashboardPage: React.FC = () => {
  const { user } = useAuth(); // admin UUID — stored as created_by on targets
  const [rows, setRows] = useState<SalesRecord[]>([]);
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({ count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0, ...emptyStatus });
  // Confirm counts per activation type — needed for the Incentive
  // column (Confirm MNP × MNP rate + Confirm New × New rate + …).
  const [perEmp, setPerEmp] = useState<Array<{ id: string; count: number; expense: number; credit: number; confirmMnp: number; confirmNew: number; confirmP2p: number } & typeof emptyStatus>>([]);
  // Month-wise summary — all months in sales_records, newest first.
  // Unfiltered (all employees, all months): it does NOT follow the
  // table filters, so it is fetched separately from fetchData.
  const [monthStats, setMonthStats] = useState<MonthStat[]>([]);
  const [monthStatsLoading, setMonthStatsLoading] = useState(true);
  // ── Feature 1 — Pending Follow-ups ─────────────────────────
  const [followUps, setFollowUps] = useState<SalesRecord[]>([]);
  const [followUpsLoading, setFollowUpsLoading] = useState(true);
  // ── Feature 2 — Daily Targets (today) ──────────────────────
  const [targetsToday, setTargetsToday] = useState<Record<string, number>>({});
  const [achievedToday, setAchievedToday] = useState<Record<string, number>>({});
  const [targetInputs, setTargetInputs] = useState<Record<string, string>>({});
  const [savingTarget, setSavingTarget] = useState<string | null>(null);
  const [targetsLoading, setTargetsLoading] = useState(true);
  // ── Feature 3 — Field Boy Collection (same period as table) ─
  interface CollectionRow { closed_by: string | null; expense: number | null; credit: number | null; final_remarks: string | null; remarks: string | null; customer_name: string | null; customer_phone: string | null }
  const [collectionRows, setCollectionRows] = useState<CollectionRow[]>([]);
  const [collectionLoading, setCollectionLoading] = useState(true);
  const [expandedFb, setExpandedFb] = useState<string | null>(null);
  // ── Feature 5 — Incentive Rates ────────────────────────────
  const [rates, setRates] = useState<Record<string, number>>({ MNP: 0, New: 0, P2P: 0 });
  const [rateInputs, setRateInputs] = useState<Record<string, string>>({ MNP: '0', New: '0', P2P: '0' });
  const [ratesLoading, setRatesLoading] = useState(true);
  const [savingRates, setSavingRates] = useState(false);

  const [month, setMonth] = useState(currentMonth());
  const [allMonths, setAllMonths] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [empFilter, setEmpFilter] = useState('all');
  const [activationFilter, setActivationFilter] = useState('all');
  const [closedByFilter, setClosedByFilter] = useState('all');
  const [closedByNames, setClosedByNames] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('date_desc');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  const [editingRow, setEditingRow] = useState<SalesRecord | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Search inside the per-employee totals table (name / EMP code).
  const [perEmpSearch, setPerEmpSearch] = useState('');
  // Search inside the long Employee filter dropdown (name / EMP code).
  const [empFilterSearch, setEmpFilterSearch] = useState('');

  const range = useMemo((): [string, string] | null => {
    if (fromDate || toDate) {
      return [fromDate || '2000-01-01', toDate || '2100-01-01'];
    }
    if (allMonths) return null;
    return monthRange(month);
  }, [fromDate, toDate, allMonths, month]);

  const periodLabel = useMemo(() => {
    if (fromDate || toDate) return `${fromDate || '…'} to ${toDate || '…'}`;
    if (allMonths) return 'All months';
    return format(new Date(`${month}-01T00:00:00`), 'MMMM yyyy');
  }, [fromDate, toDate, allMonths, month]);

  const empMap = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  // Employees matching the dropdown search (name / EMP code / role).
  const filteredEmployees = useMemo(() => {
    const q = empFilterSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) =>
      `${e.name} ${e.employee_code || ''} ${e.role}`.toLowerCase().includes(q));
  }, [employees, empFilterSearch]);

  // Per-employee totals matching the table search (name / EMP code).
  const filteredPerEmp = useMemo(() => {
    const q = perEmpSearch.trim().toLowerCase();
    if (!q) return perEmp;
    return perEmp.filter((e) => {
      const emp = empMap.get(e.id);
      return `${emp?.name || ''} ${emp?.employee_code || ''}`.toLowerCase().includes(q);
    });
  }, [perEmp, perEmpSearch, empMap]);

  const empLabel = (r: SalesRecord) => {
    const e = empMap.get(r.employee_id);
    if (e) return `${e.name}${e.employee_code ? ` (${e.employee_code})` : ''}${e.is_active === false ? ' (Disabled)' : ''}`;
    return r.employee_name || 'Unknown';
  };

  /** How many filters are currently active (for the badge on the Filters button). */
  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (empFilter !== 'all') n += 1;
    if (activationFilter !== 'all') n += 1;
    if (closedByFilter !== 'all') n += 1;
    if (fromDate || toDate) n += 1;
    if (allMonths || month !== currentMonth()) n += 1;
    if (search.trim()) n += 1;
    return n;
  }, [empFilter, activationFilter, closedByFilter, fromDate, toDate, allMonths, month, search]);

  // ── Employees (Calling project — names by UUID) ──────────
  useEffect(() => {
    (async () => {
      // All profiles, active AND inactive — a Disabled employee (e.g. Tara)
      // still has past sales rows that must show with a name, not "Unknown".
      // This is a read-only lookup; nobody is reactivated here.
      const { data } = await supabase
        .from('user_profiles')
        .select('id,name,employee_code,role,is_active')
        .in('role', ['employee', 'field_boy'])
        .order('name');
      setEmployees((data as Emp[]) || []);
    })();
  }, []);

  // ── Distinct Closed By names (once, for the filter) ───────
  useEffect(() => {
    if (!isSalesConfigured) return;
    (async () => {
      const { data } = await supabaseSales.from('sales_records').select('closed_by').not('closed_by', 'is', null).limit(1000);
      setClosedByNames(Array.from(new Set((data || []).map((d: any) => String(d.closed_by).trim()).filter(Boolean))).sort());
    })();
  }, []);

  const fetchData = useCallback(async () => {
    if (!isSalesConfigured) { setLoading(false); return; }
    setLoading(true);
    try {
      // ── List — server-side filters + pagination ──
      let query = supabaseSales.from('sales_records').select('*', { count: 'exact' });
      if (range) query = query.gte('sale_date', range[0]).lte('sale_date', range[1]);
      if (empFilter !== 'all') query = query.eq('employee_id', empFilter);
      if (activationFilter !== 'all') query = query.eq('activation_type', activationFilter);
      if (closedByFilter !== 'all') query = query.eq('closed_by', closedByFilter);
      const q = search.trim();
      if (q) {
        const safe = escapeLike(q);
        query = query.or(
          `customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,remarks.ilike.%${safe}%,final_remarks.ilike.%${safe}%,closed_by.ilike.%${safe}%,employee_name.ilike.%${safe}%,revenue_remarks.ilike.%${safe}%,activation_type.ilike.%${safe}%`
        );
      }
      if (sort === 'date_asc') query = query.order('sale_date', { ascending: true });
      else if (sort === 'expense_desc') query = query.order('expense', { ascending: false });
      else if (sort === 'expense_asc') query = query.order('expense', { ascending: true });
      else if (sort === 'credit_desc') query = query.order('credit', { ascending: false });
      else query = query.order('sale_date', { ascending: false });
      query = query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

      // ── Summary for selected period (all matching rows, batched) ──
      const fetchSummaryRows = async () => {
        // final_remarks + remarks are fetched too: status is DERIVED
        // from them (deriveSaleStatus) — there is no status column.
        const all: Array<{ expense: number | null; credit: number | null; activation_type: string | null; employee_id: string; final_remarks: string | null; remarks: string | null }> = [];
        let from = 0;
        for (;;) {
          let s = supabaseSales.from('sales_records').select('expense,credit,activation_type,employee_id,final_remarks,remarks');
          if (range) s = s.gte('sale_date', range[0]).lte('sale_date', range[1]);
          if (empFilter !== 'all') s = s.eq('employee_id', empFilter);
          if (activationFilter !== 'all') s = s.eq('activation_type', activationFilter);
          if (closedByFilter !== 'all') s = s.eq('closed_by', closedByFilter);
          if (q) {
            const safe = escapeLike(q);
            s = s.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,remarks.ilike.%${safe}%,final_remarks.ilike.%${safe}%,closed_by.ilike.%${safe}%,employee_name.ilike.%${safe}%,revenue_remarks.ilike.%${safe}%,activation_type.ilike.%${safe}%`);
          }
          const { data, error } = await s.range(from, from + 999);
          if (error) throw error;
          const batch = (data || []) as typeof all;
          all.push(...batch);
          if (batch.length < 1000) break;
          from += 1000;
        }
        return all;
      };

      const [listRes, summaryRows] = await Promise.all([query, fetchSummaryRows()]);
      setRows((listRes.data as SalesRecord[]) || []);
      setTotal(listRes.count ?? 0);
      // Status totals for the selected period (derived, see deriveSaleStatus).
      const statusOf = (r: { final_remarks: string | null; remarks: string | null }) =>
        deriveSaleStatus(r.final_remarks, r.remarks);
      const countStatus = (rows: typeof summaryRows, status: string) =>
        rows.filter((r) => statusOf(r) === status).length;
      setSummary({
        count: summaryRows.length,
        expense: summaryRows.reduce((a, r) => a + (Number(r.expense) || 0), 0),
        credit: summaryRows.reduce((a, r) => a + (Number(r.credit) || 0), 0),
        mnp: summaryRows.filter((r) => r.activation_type === 'MNP').length,
        newCount: summaryRows.filter((r) => r.activation_type === 'New').length,
        p2p: summaryRows.filter((r) => r.activation_type === 'P2P').length,
        confirm: countStatus(summaryRows, 'Confirm'),
        cancel: countStatus(summaryRows, 'Cancel'),
        rejected: countStatus(summaryRows, 'Rejected'),
        pending: countStatus(summaryRows, 'Pending'),
      });
      const byEmp = new Map<string, { id: string; count: number; expense: number; credit: number; confirmMnp: number; confirmNew: number; confirmP2p: number } & typeof emptyStatus>();
      summaryRows.forEach((r) => {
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
        else if (st === 'Rejected') cur.rejected += 1;
        else cur.pending += 1;
        byEmp.set(r.employee_id, cur);
      });
      setPerEmp([...byEmp.values()].sort((a, b) => b.expense - a.expense));
    } catch (e: any) {
      toast.error('Failed to load sales: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, [range, empFilter, activationFilter, closedByFilter, search, sort, page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Month-wise summary (all months, all employees) ─────────
  // Supabase JS has no GROUP BY, so this fetches only the 5 light
  // columns needed and aggregates in code, in 1000-row batches —
  // same pattern as fetchSummaryRows inside fetchData. No view /
  // RPC / extra SQL required; the UI works on any existing setup.
  const fetchMonthStats = useCallback(async () => {
    if (!isSalesConfigured) { setMonthStatsLoading(false); return; }
    setMonthStatsLoading(true);
    try {
      // Incentive rates first — the month-wise Incentive column is
      // Confirm sales × their type's rate (only Confirm counts).
      const { data: rateRows } = await supabaseSales.from('sales_incentive_rates').select('activation_type,rate');
      const rateMap: Record<string, number> = {};
      (rateRows || []).forEach((r: any) => { rateMap[r.activation_type] = Number(r.rate) || 0; });
      interface Agg extends MonthStat { byEmp: Map<string, { name: string; expense: number }> }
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
            s = { month: m, count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0, ...emptyStatus, incentive: 0, topEmployeeId: '', topEmployeeName: '', topEmployeeExpense: 0, byEmp: new Map() };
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
            // Incentive sirf Confirm sales par milta hai.
            s.incentive += rateMap[r.activation_type || ''] || 0;
          }
          else if (st === 'Cancel') s.cancel += 1;
          else if (st === 'Rejected') s.rejected += 1;
          else s.pending += 1;
          const cur = s.byEmp.get(r.employee_id) || { name: r.employee_name || 'Unknown', expense: 0 };
          cur.expense += Number(r.expense) || 0;
          if (r.employee_name) cur.name = r.employee_name;
          s.byEmp.set(r.employee_id, cur);
        }
        if (batch.length < 1000) break;
        from += 1000;
      }
      const stats: MonthStat[] = [...byMonth.values()].map((s) => {
        let top = { id: '', name: '', expense: -Infinity };
        s.byEmp.forEach((v, id) => { if (v.expense > top.expense) top = { id, name: v.name, expense: v.expense }; });
        return {
          month: s.month, count: s.count, expense: s.expense, credit: s.credit, mnp: s.mnp,
          newCount: s.newCount, p2p: s.p2p,
          confirm: s.confirm, cancel: s.cancel, rejected: s.rejected, pending: s.pending,
          incentive: s.incentive,
          topEmployeeId: top.id,
          topEmployeeName: top.name, topEmployeeExpense: top.expense === -Infinity ? 0 : top.expense,
        };
      }).sort((a, b) => b.month.localeCompare(a.month)); // newest month first
      setMonthStats(stats);
    } catch (e: any) {
      toast.error('Month-wise summary nahi load hua: ' + e.message);
    } finally {
      setMonthStatsLoading(false);
    }
  }, []);

  useEffect(() => { fetchMonthStats(); }, [fetchMonthStats]);

  // ── Current vs Previous month (for the comparison strip) ───
  const curMonthStat = useMemo(
    () => monthStats.find((s) => s.month === currentMonth()) || { month: currentMonth(), count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0, ...emptyStatus, incentive: 0, topEmployeeId: '', topEmployeeName: '', topEmployeeExpense: 0 } as MonthStat,
    [monthStats]);
  const prevMonthStat = useMemo(
    () => monthStats.find((s) => s.month === prevMonth()) || { month: prevMonth(), count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0, ...emptyStatus, incentive: 0, topEmployeeId: '', topEmployeeName: '', topEmployeeExpense: 0 } as MonthStat,
    [monthStats]);

  /** Click a month row -> filter the table below to that month. */
  const selectMonth = (m: string) => {
    setMonth(m); setAllMonths(false); setFromDate(''); setToDate(''); setPage(1);
    document.getElementById('sales-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ── Feature 1 — Pending Follow-ups ─────────────────────────
  // Pending-status rows that have a follow_up_date set, earliest
  // date first (overdue first). Status is DERIVED, not stored.
  const fetchFollowUps = useCallback(async () => {
    if (!isSalesConfigured) { setFollowUpsLoading(false); return; }
    setFollowUpsLoading(true);
    try {
      const all: SalesRecord[] = [];
      let from = 0;
      for (;;) {
        const { data, error } = await supabaseSales
          .from('sales_records').select('*')
          .not('follow_up_date', 'is', null)
          .order('follow_up_date', { ascending: true })
          .range(from, from + 999);
        if (error) throw error;
        all.push(...((data || []) as SalesRecord[]));
        if ((data || []).length < 1000) break;
        from += 1000;
      }
      setFollowUps(all.filter((r) => deriveSaleStatus(r.final_remarks, r.remarks) === 'Pending'));
    } catch (e: any) {
      toast.error('Pending follow-ups nahi load hue: ' + e.message);
    } finally {
      setFollowUpsLoading(false);
    }
  }, []);

  useEffect(() => { fetchFollowUps(); }, [fetchFollowUps]);

  /** Mark done: status becomes Confirm (via final_remarks — status
      is derived from remarks text) and the follow-up date clears. */
  const handleFollowUpDone = async (r: SalesRecord) => {
    try {
      const { error } = await supabaseSales.from('sales_records')
        .update({ final_remarks: 'Confirmed', follow_up_date: null }).eq('id', r.id);
      if (error) throw error;
      toast.success('Follow-up done — status Confirmed');
      fetchFollowUps(); fetchData(); fetchMonthStats();
    } catch (e: any) {
      toast.error('Update nahi hua: ' + (e?.message || 'unknown error'));
    }
  };

  /** Clear only the follow-up date — the sale stays Pending. */
  const handleFollowUpClear = async (r: SalesRecord) => {
    try {
      const { error } = await supabaseSales.from('sales_records')
        .update({ follow_up_date: null }).eq('id', r.id);
      if (error) throw error;
      toast.success('Follow-up date hata di — sale abhi bhi Pending hai');
      fetchFollowUps();
    } catch (e: any) {
      toast.error('Update nahi hua: ' + (e?.message || 'unknown error'));
    }
  };

  // ── Feature 2 — Daily Targets (today) ──────────────────────
  // RULE (shown in the UI): achieved = ALL of the employee's sales
  // with sale_date = today — every status counts, Cancelled too.
  const fetchTargets = useCallback(async () => {
    if (!isSalesConfigured) { setTargetsLoading(false); return; }
    setTargetsLoading(true);
    try {
      const today = todayLocal();
      const [tRes, aRes] = await Promise.all([
        supabaseSales.from('sales_targets').select('employee_id,target_count').eq('target_date', today),
        supabaseSales.from('sales_records').select('employee_id').eq('sale_date', today).limit(5000),
      ]);
      if (tRes.error) throw tRes.error;
      if (aRes.error) throw aRes.error;
      const tMap: Record<string, number> = {};
      (tRes.data || []).forEach((t: any) => { tMap[t.employee_id] = Number(t.target_count) || 0; });
      const aMap: Record<string, number> = {};
      (aRes.data || []).forEach((r: any) => { aMap[r.employee_id] = (aMap[r.employee_id] || 0) + 1; });
      setTargetsToday(tMap);
      setAchievedToday(aMap);
      setTargetInputs((prev) => {
        const next = { ...prev };
        Object.entries(tMap).forEach(([id, n]) => { if (next[id] === undefined) next[id] = String(n); });
        return next;
      });
    } catch (e: any) {
      toast.error('Daily targets nahi load hue: ' + e.message);
    } finally {
      setTargetsLoading(false);
    }
  }, []);

  useEffect(() => { fetchTargets(); }, [fetchTargets]);

  const saveTarget = async (empId: string) => {
    const n = parseInt((targetInputs[empId] || '0').trim(), 10);
    if (!Number.isFinite(n) || n < 0) { toast.error('Target 0 ya usse zyada hona chahiye'); return; }
    setSavingTarget(empId);
    try {
      const { error } = await supabaseSales.from('sales_targets').upsert(
        { employee_id: empId, target_date: todayLocal(), target_count: n, created_by: user?.id || null, updated_at: new Date().toISOString() },
        { onConflict: 'employee_id,target_date' });
      if (error) throw error;
      toast.success('Aaj ka target save ho gaya');
      setTargetsToday((p) => ({ ...p, [empId]: n }));
    } catch (e: any) {
      toast.error('Target save nahi hua: ' + (e?.message || 'unknown error'));
    } finally {
      setSavingTarget(null);
    }
  };

  // Employees shown in Daily Targets: active ones, plus anyone who
  // already has a target today (so a target never disappears).
  const targetEmployees = useMemo(
    () => employees.filter((e) => e.is_active !== false || targetsToday[e.id] !== undefined),
    [employees, targetsToday]);

  // ── Feature 3 — Field Boy Collection ───────────────────────
  // Grouped by Closed By (field-boy name, text only). Follows the
  // same period filter as the sales table (month / all months /
  // date range). RULE (shown in the UI): Credit pending = rows
  // where credit = 0 AND status is Confirm or Pending; the pending
  // amount per customer is that row's expense (visit charge).
  const fetchCollection = useCallback(async () => {
    if (!isSalesConfigured) { setCollectionLoading(false); return; }
    setCollectionLoading(true);
    try {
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
      setCollectionRows(all);
    } catch (e: any) {
      toast.error('Field Boy Collection nahi load hua: ' + e.message);
    } finally {
      setCollectionLoading(false);
    }
  }, [range]);

  useEffect(() => { fetchCollection(); }, [fetchCollection]);

  const collectionByFb = useMemo(() => {
    interface FbGroup {
      name: string; total: number; expense: number; credit: number;
      pendingCount: number; pendingAmount: number;
      pending: Array<{ customer_name: string | null; customer_phone: string | null; expense: number; status: SaleStatus }>;
    }
    const map = new Map<string, FbGroup>();
    for (const r of collectionRows) {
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
  }, [collectionRows]);

  // ── Feature 5 — Incentive Rates ────────────────────────────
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
      toast.error('Incentive rates nahi load hue: ' + e.message);
    } finally {
      setRatesLoading(false);
    }
  }, []);

  useEffect(() => { fetchRates(); }, [fetchRates]);

  const saveRates = async () => {
    const vals = ACTIVATION_TYPES.map((t) => ({ activation_type: t, rate: parseFloat((rateInputs[t] || '0').replace(/[₹,\s]/g, '')) }));
    if (vals.some((v) => !Number.isFinite(v.rate) || v.rate < 0)) { toast.error('Rate 0 ya usse zyada hona chahiye'); return; }
    setSavingRates(true);
    try {
      const { error } = await supabaseSales.from('sales_incentive_rates')
        .upsert(vals.map((v) => ({ ...v, updated_at: new Date().toISOString() })), { onConflict: 'activation_type' });
      if (error) throw error;
      toast.success('Incentive rates save ho gaye');
      const m: Record<string, number> = { ...rates };
      vals.forEach((v) => { m[v.activation_type] = v.rate; });
      setRates(m);
      fetchMonthStats(); // month-wise Incentive column uses the new rates
    } catch (e: any) {
      toast.error('Rates save nahi hue: ' + (e?.message || 'unknown error'));
    } finally {
      setSavingRates(false);
    }
  };

  /** Per-employee incentive for the selected period: Confirm MNP ×
      MNP rate + Confirm New × New rate + Confirm P2P × P2P rate.
      Only Confirm counts. */
  const empIncentive = (e: { confirmMnp: number; confirmNew: number; confirmP2p: number }) =>
    e.confirmMnp * (rates.MNP || 0) + e.confirmNew * (rates.New || 0) + e.confirmP2p * (rates.P2P || 0);


  // ── Edit / Delete (admin only — My Sales has no edit/delete) ──
  const handleSaveEdit = async (v: SalesFormValues) => {
    if (!editingRow) return;
    const emp = employees.find((e) => e.id === v.employee_id);
    if (!emp) { toast.error('Employee chuno'); return; }
    setSavingEdit(true);
    try {
      const { error } = await supabaseSales
        .from('sales_records')
        .update({
          sale_date: v.sale_date,
          month: v.sale_date.slice(0, 7), // month re-derived from the new date
          employee_id: emp.id,
          employee_name: emp.name,
          employee_code: emp.employee_code,
          role: emp.role,
          closed_by: v.closed_by || null,
          customer_name: v.customer_name,
          customer_phone: v.customer_phone,
          activation_type: v.activation_type,
          remarks: v.remarks || null,
          final_remarks: v.final_remarks || null,
          expense: v.expense,
          credit: v.credit,
          revenue: v.expense, // legacy column kept for old rows — never shown in the UI
          revenue_remarks: v.revenue_remarks || null,
          follow_up_date: v.follow_up_date || null,
        })
        .eq('id', editingRow.id);
      if (error) throw error;
      toast.success('Sale update ho gaya');
      setEditingRow(null);
      fetchData();
      fetchMonthStats();
      fetchFollowUps(); // edit could change status / follow-up date
      fetchCollection(); // Closed By / expense / credit could change
    } catch (e: any) {
      toast.error('Update nahi hua: ' + (e?.message || 'unknown error'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (r: SalesRecord) => {
    // Same confirm pattern as AdminAttendancePage delete.
    if (!window.confirm(`Delete this sale — ${r.customer_name || 'customer'} (${r.customer_phone || ''}), ${r.sale_date}, expense ₹${Number(r.expense || 0)} / credit ₹${Number(r.credit || 0)}? This cannot be undone.`)) return;
    try {
      const { error } = await supabaseSales.from('sales_records').delete().eq('id', r.id);
      if (error) throw error;
      toast.success('Sale delete ho gaya');
      fetchData();
      fetchMonthStats();
      fetchFollowUps();
      fetchCollection();
    } catch (e: any) {
      toast.error('Delete nahi hua: ' + (e?.message || 'unknown error'));
    }
  };

  // ── Export CSV — same filters as the list, all matching rows ──
  const handleExport = async () => {
    if (!isSalesConfigured) return;
    setExporting(true);
    try {
      const all: SalesRecord[] = [];
      let from = 0;
      for (;;) {
        let q = supabaseSales.from('sales_records').select('*');
        if (range) q = q.gte('sale_date', range[0]).lte('sale_date', range[1]);
        if (empFilter !== 'all') q = q.eq('employee_id', empFilter);
        if (activationFilter !== 'all') q = q.eq('activation_type', activationFilter);
        if (closedByFilter !== 'all') q = q.eq('closed_by', closedByFilter);
        const qq = search.trim();
        if (qq) {
          const safe = escapeLike(qq);
          q = q.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,remarks.ilike.%${safe}%,final_remarks.ilike.%${safe}%,closed_by.ilike.%${safe}%,employee_name.ilike.%${safe}%,revenue_remarks.ilike.%${safe}%,activation_type.ilike.%${safe}%`);
        }
        q = q.order('sale_date', { ascending: false });
        const { data, error } = await q.range(from, from + 999);
        if (error) throw error;
        all.push(...((data || []) as SalesRecord[]));
        if ((data || []).length < 1000) break;
        from += 1000;
      }
      if (all.length === 0) { toast.error('Export ke liye koi sale nahi hai'); return; }
      const stamp = (fromDate || toDate) ? `${fromDate || 'start'}_to_${toDate || 'end'}` : allMonths ? 'all-months' : month;
      downloadSalesCsv(`sales-${stamp}.csv`, all, empLabel);
      toast.success(`${all.length} sales export ho gayi (CSV)`);
    } catch (e: any) {
      toast.error('Export nahi hua: ' + (e?.message || 'unknown error'));
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const resetFilters = () => {
    setMonth(currentMonth()); setAllMonths(false); setFromDate(''); setToDate('');
    setEmpFilter('all'); setActivationFilter('all'); setClosedByFilter('all'); setSearchInput(''); setSearch('');
    setSort('date_desc'); setPage(1); setPerEmpSearch(''); setEmpFilterSearch('');
  };

  // Header + tabs must ALWAYS render, even when the 2nd Supabase
  // project is not configured yet — otherwise the admin never sees
  // the Sales / Add Sale / Upload Sales tabs. Only the dashboard
  // content below is replaced by the setup message.
  if (!isSalesConfigured) {
    return (
      <div className="space-y-4">
        <SalesPageHeader
          title="Sales Dashboard"
          subtitle="All employees · Expense (visit charge) and Credit are always positive — no minus amounts"
        />
        <SalesTabs />
        <SalesNotConfigured title="Sales Dashboard" bare />
      </div>
    );
  }

  const avgExpense = summary.count > 0 ? summary.expense / summary.count : 0;
  const pct = (n: number) => (summary.count > 0 ? `${Math.round((n / summary.count) * 100)}% of sales` : '—');

  return (
    <div className="space-y-4">
      <SalesPageHeader
        title="Sales Dashboard"
        subtitle={`${periodLabel} · All employees · Expense (visit charge) and Credit are always positive — no minus amounts`}
      />
      {/* Add Sale and Upload Sales live here as tabs — the side menu
          has only one Sales entry. */}
      <SalesTabs />

      {/* Summary cards — status counts are DERIVED from remarks text
          (deriveSaleStatus), not stored; blank / no-keyword = Pending */}
      <SalesStats
        items={[
          { label: 'Total Sales', value: String(summary.count), subtext: periodLabel, icon: Receipt, tone: 'blue' },
          { label: 'Total Expense', value: `₹${summary.expense.toFixed(0)}`, subtext: `Avg ₹${avgExpense.toFixed(0)} per sale (visit charge)`, icon: IndianRupee, tone: 'green' },
          { label: 'Total Credit', value: `₹${summary.credit.toFixed(0)}`, subtext: 'Amount collected from customers', icon: IndianRupee, tone: 'teal' },
          { label: 'MNP', value: String(summary.mnp), subtext: pct(summary.mnp), icon: ArrowLeftRight, tone: 'purple' },
          { label: 'New', value: String(summary.newCount), subtext: pct(summary.newCount), icon: Sparkles, tone: 'orange' },
          { label: 'P2P', value: String(summary.p2p), subtext: 'Prepaid to postpaid', icon: Repeat, tone: 'teal' },
          { label: 'Confirm', value: String(summary.confirm), subtext: pct(summary.confirm), icon: CheckCircle2, tone: 'green' },
          { label: 'Cancel', value: String(summary.cancel), subtext: pct(summary.cancel), icon: XCircle, tone: 'orange' },
          { label: 'Rejected', value: String(summary.rejected), subtext: pct(summary.rejected), icon: Ban, tone: 'purple' },
          { label: 'Pending', value: String(summary.pending), subtext: pct(summary.pending), icon: Clock, tone: 'blue' },
        ]}
      />

      {/* ── Month-wise summary (current month first, then previous
          months, newest first). Click a month row to filter the
          table below to that month. Status counts are derived
          from remarks text (see deriveSaleStatus). ── */}
      <MonthWiseSection
        stats={monthStats}
        loading={monthStatsLoading}
        curStat={curMonthStat}
        prevStat={prevMonthStat}
        activeMonth={!allMonths && !fromDate && !toDate ? month : null}
        empName={(id, fallback) => empMap.get(id)?.name || fallback}
        onSelectMonth={selectMonth}
      />

      {/* ── Feature 1 — Pending Follow-ups ────────────────────
          Pending-status rows with a follow-up date, earliest date
          first (overdue first, red). "Mark done" sets status to
          Confirm (via final_remarks) and clears the date; "Clear
          date" only removes the date — the sale stays Pending. ── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
            <BellRing className="h-4 w-4" /> Pending Follow-ups
            <span className="font-normal text-slate-400">({followUps.length} pending — follow-up date wali sales, overdue pehle)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <p className="text-[11px] text-slate-400 mb-3">
            Sirf Pending status wali sales jinki follow-up date set hai (Add Sale / Edit form se).
            Overdue = follow-up date aaj se pehle ki hai — red mein dikhegi.
          </p>
          {followUpsLoading ? (
            <SalesTableSkeleton rows={3} />
          ) : followUps.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">Koi pending follow-up nahi hai — follow-up date Add Sale / Edit form mein set karo.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-400 border-b">
                    <th className="py-2 pr-2">Follow-up Date</th>
                    <th className="py-2 pr-2">Sale Date</th>
                    <th className="py-2 pr-2">Customer</th>
                    <th className="py-2 pr-2">Employee</th>
                    <th className="py-2 pr-2">Closed By</th>
                    <th className="py-2 pr-2">Activation</th>
                    <th className="py-2 pr-2 text-right">Expense</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {followUps.map((r) => {
                    const overdue = !!r.follow_up_date && r.follow_up_date < todayLocal();
                    return (
                      <tr key={r.id} className={`border-b border-slate-100 dark:border-slate-800 last:border-0 ${overdue ? 'bg-red-50/70 dark:bg-red-950/20' : 'odd:bg-slate-50/60 dark:odd:bg-slate-800/30'}`}>
                        <td className={`py-2 pr-2 whitespace-nowrap font-semibold tabular-nums ${overdue ? 'text-red-700 dark:text-red-400' : ''}`}>
                          {formatSaleDate(r.follow_up_date || '')}
                          {overdue && <span className="ml-2 text-[10px] font-bold uppercase">Overdue</span>}
                        </td>
                        <td className="py-2 pr-2 whitespace-nowrap tabular-nums">{formatSaleDate(r.sale_date)}</td>
                        <td className="py-2 pr-2 font-medium">{r.customer_name || '—'}{r.customer_phone ? <span className="block text-xs text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                        <td className="py-2 pr-2">{empLabel(r)}</td>
                        <td className="py-2 pr-2">{r.closed_by || '—'}</td>
                        <td className="py-2 pr-2"><ActivationBadge type={r.activation_type} /></td>
                        <td className="py-2 pr-2 text-right"><MoneyCell value={r.expense} /></td>
                        <td className="py-2 text-right whitespace-nowrap">
                          <Button variant="outline" size="sm" className="h-7 text-xs gap-1 mr-1" title="Status Confirmed karo aur follow-up date hatao" onClick={() => handleFollowUpDone(r)}>
                            <Check className="h-3.5 w-3.5" /> Mark done
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 text-xs" title="Sirf follow-up date hatao — sale Pending hi rahegi" onClick={() => handleFollowUpClear(r)}>
                            Clear date
                          </Button>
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

      {/* ── Feature 2 — Daily Targets ─────────────────────────
          Aaj ka target per employee (number + save). Achieved =
          aaj ki saari sales (har status — Cancelled bhi count
          hoti hai; ye rule yahan likha hai). ── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
            <Target className="h-4 w-4" /> Daily Targets — Aaj ({formatSaleDate(todayLocal())})
            <span className="font-normal text-slate-400">— target vs aaj ki sales</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <p className="text-[11px] text-slate-400 mb-3">
            Achieved = aaj ki saari sales (har status — Cancelled bhi count hoti hai).
            Target yahan set karo; employee ko apna target My Sales page par dikhega.
          </p>
          {targetsLoading ? (
            <SalesTableSkeleton rows={3} />
          ) : targetEmployees.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">Koi employee nahi mila.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-400 border-b">
                    <th className="py-2 pr-2">Employee</th>
                    <th className="py-2 pr-2">Target (aaj)</th>
                    <th className="py-2 pr-2 text-right">Achieved</th>
                    <th className="py-2 pr-2">Progress</th>
                    <th className="py-2 text-right">%</th>
                  </tr>
                </thead>
                <tbody>
                  {targetEmployees.map((e) => {
                    const target = targetsToday[e.id] || 0;
                    const achieved = achievedToday[e.id] || 0;
                    const pctDone = target > 0 ? Math.min(100, Math.round((achieved / target) * 100)) : achieved > 0 ? 100 : 0;
                    return (
                      <tr key={e.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 odd:bg-slate-50/60 dark:odd:bg-slate-800/30">
                        <td className="py-2 pr-2 font-medium">{e.name}{e.employee_code ? ` (${e.employee_code})` : ''}</td>
                        <td className="py-2 pr-2">
                          <span className="inline-flex items-center gap-1.5">
                            <Input
                              type="number" min={0} inputMode="numeric"
                              value={targetInputs[e.id] ?? String(target)}
                              onChange={(ev) => setTargetInputs((p) => ({ ...p, [e.id]: ev.target.value }))}
                              className="h-7 w-20 text-xs tabular-nums"
                            />
                            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={savingTarget === e.id} onClick={() => saveTarget(e.id)}>
                              {savingTarget === e.id ? 'Saving…' : 'Save'}
                            </Button>
                          </span>
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums font-semibold">{achieved} / {target}</td>
                        <td className="py-2 pr-2 min-w-[140px]">
                          <span className="block h-2 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden" title={`${achieved} of ${target} sales today`}>
                            <span className={`block h-full rounded-full ${pctDone >= 100 ? 'bg-green-500' : 'bg-blue-500'}`} style={{ width: `${pctDone}%` }} />
                          </span>
                        </td>
                        <td className="py-2 text-right tabular-nums font-semibold">{pctDone}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Feature 3 — Field Boy Collection ──────────────────
          Closed By (field-boy name) ke hisaab se: total sales,
          total Expense, total Credit, aur Credit pending.
          RULE: Credit pending = credit 0 aur status Confirm ya
          Pending wali sales; pending amount = us row ka expense.
          Row expand karne par pending customers ki list. Month
          filter (upar wala period) yahan bhi lagta hai. ── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
            <Wallet className="h-4 w-4" /> Field Boy Collection
            <span className="font-normal text-slate-400">({periodLabel} — upar wala month filter yahan bhi lagta hai)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <p className="text-[11px] text-slate-400 mb-3">
            Credit pending = Credit 0 aur status Confirm ya Pending wali sales — pending amount us sale ka Expense (visit charge) hai.
            Field boy ki row par click karo to pending customers ki list dikhegi.
          </p>
          {collectionLoading ? (
            <SalesTableSkeleton rows={3} />
          ) : collectionByFb.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">Is period mein kisi field boy (Closed By) ki sale nahi hai.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-400 border-b">
                    <th className="py-2 pr-2">Field Boy (Closed By)</th>
                    <th className="py-2 pr-2 text-right">Sales Closed</th>
                    <th className="py-2 pr-2 text-right">Total Expense</th>
                    <th className="py-2 pr-2 text-right">Total Credit</th>
                    <th className="py-2 pr-2 text-right">Credit Pending</th>
                    <th className="py-2 text-right"></th>
                  </tr>
                </thead>
                <tbody>
                  {collectionByFb.map((g) => {
                    const open = expandedFb === g.name;
                    return (
                      <React.Fragment key={g.name}>
                        <tr
                          onClick={() => setExpandedFb(open ? null : g.name)}
                          title="Click karo — pending customers dekho"
                          className="border-b border-slate-100 dark:border-slate-800 cursor-pointer odd:bg-slate-50/60 dark:odd:bg-slate-800/30 hover:bg-slate-100/60 dark:hover:bg-slate-700/40"
                        >
                          <td className="py-2 pr-2 font-medium">{g.name}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">{g.total}</td>
                          <td className="py-2 pr-2 text-right"><MoneyCell value={g.expense} /></td>
                          <td className="py-2 pr-2 text-right"><MoneyCell value={g.credit} /></td>
                          <td className="py-2 pr-2 text-right">
                            <span className="font-semibold tabular-nums">₹{g.pendingAmount.toFixed(0)}</span>
                            <span className="block text-xs text-slate-400">{g.pendingCount} sales pending</span>
                          </td>
                          <td className="py-2 text-right text-slate-400">
                            {open ? <ChevronUp className="h-4 w-4 inline" /> : <ChevronDown className="h-4 w-4 inline" />}
                          </td>
                        </tr>
                        {open && (
                          <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                            <td colSpan={6} className="py-2 px-3">
                              {g.pending.length === 0 ? (
                                <p className="text-xs text-slate-400 py-1">Koi pending collection nahi — sab collect ho gaya.</p>
                              ) : (
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-left text-slate-400 border-b">
                                      <th className="py-1.5 pr-2">Customer</th>
                                      <th className="py-1.5 pr-2">Phone</th>
                                      <th className="py-1.5 pr-2 text-right">Pending Amount (Expense)</th>
                                      <th className="py-1.5 text-right">Status</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {g.pending.map((p, i) => (
                                      <tr key={i} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                                        <td className="py-1.5 pr-2 font-medium">{p.customer_name || '—'}</td>
                                        <td className="py-1.5 pr-2 tabular-nums">{p.customer_phone || '—'}</td>
                                        <td className="py-1.5 pr-2 text-right"><MoneyCell value={p.expense} /></td>
                                        <td className="py-1.5 text-right"><StatusBadge status={p.status} /></td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Feature 5 — Incentive Rates ───────────────────────
          Per-sale rate for MNP / New / P2P. Incentive sirf
          Confirm sales par milta hai (Confirm × us type ka
          rate) — per-employee table aur month-wise summary
          mein dikhta hai. ── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
            <IndianRupee className="h-4 w-4" /> Incentive Rates
            <span className="font-normal text-slate-400">— ₹ per Confirm sale</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <p className="text-[11px] text-slate-400 mb-3">
            Incentive sirf Confirm sales par milta hai — Confirm sale × us type ka rate.
            Cancel / Rejected / Pending par koi incentive nahi.
          </p>
          {ratesLoading ? (
            <SalesTableSkeleton rows={1} />
          ) : (
            <div className="flex items-end gap-4 flex-wrap">
              {ACTIVATION_TYPES.map((t) => (
                <div key={t}>
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">{t} — ₹ per sale</label>
                  <Input
                    type="number" min={0} inputMode="decimal"
                    value={rateInputs[t] ?? '0'}
                    onChange={(e) => setRateInputs((p) => ({ ...p, [t]: e.target.value }))}
                    className="h-9 w-28 text-sm tabular-nums"
                  />
                </div>
              ))}
              <Button size="sm" onClick={saveRates} disabled={savingRates} className="h-9">
                {savingRates ? 'Saving…' : 'Save Rates'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Per-employee totals — searchable by name / EMP code */}
      {perEmp.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
              <Users className="h-4 w-4" /> Per-Employee Totals
              <span className="font-normal text-slate-400">({periodLabel})</span>
              <span className="relative ml-auto">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
                <Input
                  placeholder="Search employee / EMP code…"
                  value={perEmpSearch}
                  onChange={(e) => setPerEmpSearch(e.target.value)}
                  className="h-7 w-52 pl-7 text-xs font-normal"
                />
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            {filteredPerEmp.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">No employee matches "{perEmpSearch}" in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-400 border-b">
                      <th className="py-2 pr-2 w-10">#</th>
                      <th className="py-2 pr-2">Employee</th>
                      <th className="py-2 pr-2 text-right">Sales</th>
                      <th className="py-2 pr-2 text-right">Expense</th>
                      <th className="py-2 pr-2 text-right">Credit</th>
                      <th className="py-2 pr-2 text-right">Confirm</th>
                      <th className="py-2 pr-2 text-right">Cancel</th>
                      <th className="py-2 pr-2 text-right">Rejected</th>
                      <th className="py-2 pr-2 text-right">Pending</th>
                      <th className="py-2 text-right">Incentive</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPerEmp.map((e, i) => (
                      <tr key={e.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0 odd:bg-slate-50/60 dark:odd:bg-slate-800/30 hover:bg-slate-100/60 dark:hover:bg-slate-700/40">
                        <td className="py-2 pr-2 text-xs text-slate-400 tabular-nums">{i + 1}</td>
                        <td className="py-2 pr-2 font-medium">{empLabel({ employee_id: e.id } as SalesRecord)}</td>
                        <td className="py-2 pr-2 text-right tabular-nums">{e.count}</td>
                        <td className="py-2 pr-2 text-right"><MoneyCell value={e.expense} /></td>
                        <td className="py-2 pr-2 text-right"><MoneyCell value={e.credit} /></td>
                        <td className="py-2 pr-2 text-right tabular-nums text-green-700 dark:text-green-400 font-semibold">{e.confirm}</td>
                        <td className="py-2 pr-2 text-right tabular-nums text-orange-700 dark:text-orange-400 font-semibold">{e.cancel}</td>
                        <td className="py-2 pr-2 text-right tabular-nums text-amber-700 dark:text-amber-400 font-semibold">{e.rejected}</td>
                        <td className="py-2 pr-2 text-right tabular-nums font-semibold">{e.pending}</td>
                        <td className="py-2 text-right" title="Incentive sirf Confirm sales par milta hai"><MoneyCell value={empIncentive(e)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[11px] text-slate-400 mt-2">Incentive sirf Confirm sales par milta hai — Confirm MNP × MNP rate + Confirm New × New rate + Confirm P2P × P2P rate (rates upar "Incentive Rates" mein set hote hain).</p>
          </CardContent>
        </Card>
      )}

      {/* Search + Filters */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          <Input
            placeholder="Search customer / phone / employee / remarks / activation…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); setSearch(searchInput); } }}
            className="h-9 pl-8 text-sm"
          />
        </div>
        <Button size="sm" onClick={() => { setPage(1); setSearch(searchInput); }} className="h-9">
          Search
        </Button>
        <Button variant={showFilters ? 'default' : 'outline'} size="sm" onClick={() => setShowFilters((v) => !v)} className="h-9 gap-2">
          <Filter className="h-4 w-4" /> Filters
          {activeFilterCount > 0 && (
            <span className="ml-1 rounded-full bg-white/20 px-1.5 text-[10px] font-bold">{activeFilterCount}</span>
          )}
        </Button>
        <Button variant="outline" size="sm" onClick={() => { fetchData(); fetchMonthStats(); fetchFollowUps(); fetchTargets(); fetchCollection(); fetchRates(); }} className="h-9 gap-1.5" title="Refresh">
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
        <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting} className="h-9 gap-1.5" title="Download filtered sales as CSV">
          <Download className="h-4 w-4" /> {exporting ? 'Exporting…' : 'Export CSV'}
        </Button>
        {activeFilterCount > 0 && (
          <Button variant="ghost" size="sm" onClick={resetFilters} className="h-9 gap-1 text-slate-500">
            <X className="h-4 w-4" /> Clear filters
          </Button>
        )}
        <span className="text-xs text-slate-400 ml-auto">{total} sales · Page {page} of {totalPages}</span>
      </div>

      {showFilters && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Filter className="h-4 w-4" /> Filters
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1"><Calendar className="h-3 w-3" /> Month</label>
                <Input type="month" value={month} disabled={allMonths || !!fromDate || !!toDate}
                  onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setPage(1); } }} />
                <label className="flex items-center gap-2 mt-2 text-xs text-slate-600 dark:text-slate-300">
                  <input type="checkbox" checked={allMonths} onChange={(e) => { setAllMonths(e.target.checked); setPage(1); }} />
                  All months
                </label>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">From date</label>
                <Input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} />
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 mt-2 block">To date</label>
                <Input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Employee / Field Boy</label>
                <Input
                  placeholder="Search name / EMP code…"
                  value={empFilterSearch}
                  onChange={(e) => setEmpFilterSearch(e.target.value)}
                  className="h-8 text-xs mb-1"
                />
                <Select value={empFilter} onValueChange={(v) => { setEmpFilter(v); setPage(1); }}>
                  <SelectTrigger className="w-full h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All employees</SelectItem>
                    {filteredEmployees.map((e) => (
                      <SelectItem key={e.id} value={e.id}>{e.name}{e.employee_code ? ` (${e.employee_code})` : ''} — {e.role.replace('_', ' ')}</SelectItem>
                    ))}
                    {filteredEmployees.length === 0 && (
                      <SelectItem value="__none__" disabled>No employee matches "{empFilterSearch}"</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Activation Type</label>
                <Select value={activationFilter} onValueChange={(v) => { setActivationFilter(v); setPage(1); }}>
                  <SelectTrigger className="w-full h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All (MNP + New + P2P)</SelectItem>
                    <SelectItem value="MNP">MNP</SelectItem>
                    <SelectItem value="New">New</SelectItem>
                    <SelectItem value="P2P">P2P (prepaid to postpaid)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Closed By</label>
                <Select value={closedByFilter} onValueChange={(v) => { setClosedByFilter(v); setPage(1); }}>
                  <SelectTrigger className="w-full h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    {closedByNames.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Sort by</label>
                <select value={sort} onChange={(e) => { setSort(e.target.value as SortKey); setPage(1); }}
                  className="w-full h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                  <option value="date_desc">Date — newest first</option>
                  <option value="date_asc">Date — oldest first</option>
                  <option value="expense_desc">Expense — high to low</option>
                  <option value="expense_asc">Expense — low to high</option>
                  <option value="credit_desc">Credit — high to low</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" size="sm" onClick={resetFilters}>Clear all filters</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Table */}
      <div id="sales-table" className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-sm overflow-hidden">
        {loading ? (
          <SalesTableSkeleton />
        ) : rows.length === 0 ? (
          <SalesEmptyState
            title="No sales found for these filters"
            hint="Upload month-wise data from the Upload Sales page, add a single sale, or clear the filters"
          />
        ) : (
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="text-left text-xs text-slate-500 dark:text-slate-400 border-b bg-slate-50 dark:bg-slate-900">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3">Closed By</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Activation</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Expense</th>
                  <th className="py-2.5 px-3 text-right">Credit</th>
                  <th className="py-2.5 px-3">Remarks</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-700 last:border-0 odd:bg-slate-50/60 dark:odd:bg-slate-800/30 hover:bg-slate-100/70 dark:hover:bg-slate-700/40">
                    <td className="py-2.5 px-3 whitespace-nowrap tabular-nums" title={r.sale_date}>{formatSaleDate(r.sale_date)}</td>
                    <td className="py-2.5 px-3 font-medium">{empLabel(r)}</td>
                    <td className="py-2.5 px-3">{r.closed_by || '—'}</td>
                    <td className="py-2.5 px-3">{r.customer_name || '—'}{r.customer_phone ? <span className="block text-xs text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                    <td className="py-2.5 px-3"><ActivationBadge type={r.activation_type} /></td>
                    <td className="py-2.5 px-3"><StatusBadge status={deriveSaleStatus(r.final_remarks, r.remarks)} /></td>
                    <td className="py-2.5 px-3 text-right"><MoneyCell value={r.expense} /></td>
                    <td className="py-2.5 px-3 text-right"><MoneyCell value={r.credit} /></td>
                    <td className="py-2.5 px-3 text-xs max-w-[220px]" title={[r.remarks, r.final_remarks, r.revenue_remarks].filter(Boolean).join(' · ')}>
                      {r.remarks || '—'}
                      {r.final_remarks ? <span className="block text-slate-400">{r.final_remarks}</span> : null}
                      {r.revenue_remarks ? <span className="block text-slate-400">Expense: {r.revenue_remarks}</span> : null}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="Edit sale" onClick={() => setEditingRow(r)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40" title="Delete sale" onClick={() => handleDelete(r)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[11px] text-slate-400">
        Status is derived from Final Remarks / Remarks text (Confirm / Cancel / Rejected / Pending — blank or no keyword = Pending),
        not stored in the database. See SALES_SETUP.md §5.1.
      </p>

      {totalPages > 1 && (
        <div className="flex items-center justify-between flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            <ChevronLeft className="h-4 w-4 mr-1" /> Previous
          </Button>
          <span className="text-xs text-slate-400">Page {page} of {totalPages} ({total} sales)</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
            Next <ChevronRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      )}

      {/* Edit sale — admin only, same form as Add Sale */}
      <Dialog open={!!editingRow} onOpenChange={(open) => { if (!open) setEditingRow(null); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Sale</DialogTitle>
            <DialogDescription>
              {editingRow ? `${editingRow.customer_name || ''} (${editingRow.customer_phone || ''}) — ${editingRow.sale_date}` : ''}
            </DialogDescription>
          </DialogHeader>
          {editingRow && (
            <SalesRecordForm
              employees={employees}
              initial={{
                sale_date: editingRow.sale_date,
                employee_id: editingRow.employee_id,
                closed_by: editingRow.closed_by || '',
                customer_name: editingRow.customer_name || '',
                customer_phone: editingRow.customer_phone || '',
                activation_type: editingRow.activation_type || '',
                remarks: editingRow.remarks || '',
                final_remarks: editingRow.final_remarks || '',
                expense: editingRow.expense ?? 0,
                credit: editingRow.credit ?? 0,
                revenue_remarks: editingRow.revenue_remarks || '',
                follow_up_date: editingRow.follow_up_date || '',
              }}
              submitLabel="Save Changes"
              saving={savingEdit}
              excludeId={editingRow.id}
              onSubmit={handleSaveEdit}
              onCancel={() => setEditingRow(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SalesDashboardPage;
