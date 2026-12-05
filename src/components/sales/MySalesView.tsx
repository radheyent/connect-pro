import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabaseSales, isSalesConfigured, salesEmployeeFilter, deriveSaleStatus, todayLocal, type SalesRecord } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  IndianRupee, ChevronLeft, ChevronRight, Filter, Calendar, Search,
  Receipt, ArrowLeftRight, Sparkles, Repeat, RefreshCw, Download, X,
  BellRing, Target,
} from 'lucide-react';
import {
  ActivationBadge, MoneyCell, SalesPageHeader, SalesStats,
  SalesNotConfigured, SalesEmptyState, SalesTableSkeleton, formatSaleDate,
  downloadSalesCsv, StatusBadge,
} from '@/components/sales/SalesUi';

/* ─────────────────────────────────────────────────────────────
   Employee / Field Boy — My Sales (shared by both roles)
   File: src/components/sales/MySalesView.tsx

   PRIVACY RULE — this is the whole point of this component:
   every query is scoped with salesEmployeeFilter() to
   .eq('employee_id', <the logged-in user's UUID>). The user
   can never see another employee's rows, because the filter is
   in the database query, not just hidden in the UI.
   A field boy whose name appears in a row's "Closed By" but
   who is NOT the row's Employee does NOT see that row — only
   Employee = own id counts. Columns match the All_Sales_Data
   sheet: Date | Employee | Closed By | CustomerName |
   CustomerNo | ActivationType (MNP / New / P2P — P2P = prepaid to postpaid) | Remarks |
   Final Remarks | Expense (visit charge, always >= 0) |
   Credit (amount collected, always >= 0) | Expense Remarks
   (DB column revenue_remarks). NO negative amounts in Sales —
   Dr/Cr are separate.
   FIELD BOY LINKAGE (prepare only — no expenses page here):
   these same per-row expense / credit values, grouped by
   "Closed By" (the field boy who closed the sale), are what
   will later feed the Field Boy expenses view — see
   SALES_SETUP.md §5.2. Nothing is changed on any expenses
   page by this file.
   ───────────────────────────────────────────────────────────── */

const PAGE_SIZE = 20;
const currentMonth = () => new Date().toISOString().slice(0, 7);
const monthRange = (month: string): [string, string] => {
  const [y, m] = month.split('-').map(Number);
  return [new Date(y, m - 1, 1).toISOString().slice(0, 10), new Date(y, m, 1).toISOString().slice(0, 10)];
};
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

type SortKey = 'date_desc' | 'date_asc' | 'expense_desc' | 'credit_desc';

const MySalesView: React.FC = () => {
  const { user, profile } = useAuth();
  const [rows, setRows] = useState<SalesRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({ count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0 });

  const [month, setMonth] = useState(currentMonth());
  const [allMonths, setAllMonths] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [activationFilter, setActivationFilter] = useState('all');
  const [closedByFilter, setClosedByFilter] = useState('all');
  const [closedByNames, setClosedByNames] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('date_desc');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  // ── Feature 1 — my own pending follow-ups (scoped, see below) ──
  const [followUps, setFollowUps] = useState<SalesRecord[]>([]);
  const [followUpsLoading, setFollowUpsLoading] = useState(true);
  // ── Feature 2 — my daily target (today) ──
  const [targetToday, setTargetToday] = useState<number | null>(null);
  const [achievedToday, setAchievedToday] = useState(0);
  const [targetLoading, setTargetLoading] = useState(true);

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

  const isAdmin = profile?.role === 'admin';

  // Distinct Closed By names from MY rows only (scoped query).
  useEffect(() => {
    if (!isSalesConfigured || !user) return;
    (async () => {
      const { data } = await salesEmployeeFilter(
        supabaseSales.from('sales_records').select('closed_by'),
        user.id, isAdmin
      ).not('closed_by', 'is', null).limit(1000);
      setClosedByNames(Array.from(new Set((data || []).map((d: any) => String(d.closed_by).trim()).filter(Boolean))).sort());
    })();
  }, [user, isAdmin]);

  const fetchData = useCallback(async () => {
    if (!isSalesConfigured || !user) { setLoading(false); return; }
    setLoading(true);
    try {
      let query = salesEmployeeFilter(
        supabaseSales.from('sales_records').select('*', { count: 'exact' }),
        user.id, isAdmin
      );
      if (range) query = query.gte('sale_date', range[0]).lte('sale_date', range[1]);
      if (activationFilter !== 'all') query = query.eq('activation_type', activationFilter);
      if (closedByFilter !== 'all') query = query.eq('closed_by', closedByFilter);
      const q = search.trim();
      if (q) {
        const safe = escapeLike(q);
        query = query.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,remarks.ilike.%${safe}%,final_remarks.ilike.%${safe}%,closed_by.ilike.%${safe}%,employee_name.ilike.%${safe}%,revenue_remarks.ilike.%${safe}%,activation_type.ilike.%${safe}%`);
      }
      if (sort === 'date_asc') query = query.order('sale_date', { ascending: true });
      else if (sort === 'expense_desc') query = query.order('expense', { ascending: false });
      else if (sort === 'credit_desc') query = query.order('credit', { ascending: false });
      else query = query.order('sale_date', { ascending: false });
      query = query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

      const fetchSummaryRows = async () => {
        const all: Array<{ expense: number | null; credit: number | null; activation_type: string | null }> = [];
        let from = 0;
        for (;;) {
          let s = salesEmployeeFilter(
            supabaseSales.from('sales_records').select('expense,credit,activation_type'),
            user.id, isAdmin
          );
          if (range) s = s.gte('sale_date', range[0]).lte('sale_date', range[1]);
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
      setSummary({
        count: summaryRows.length,
        expense: summaryRows.reduce((a, r) => a + (Number(r.expense) || 0), 0),
        credit: summaryRows.reduce((a, r) => a + (Number(r.credit) || 0), 0),
        mnp: summaryRows.filter((r) => r.activation_type === 'MNP').length,
        newCount: summaryRows.filter((r) => r.activation_type === 'New').length,
        p2p: summaryRows.filter((r) => r.activation_type === 'P2P').length,
      });
    } catch (e: any) {
      toast.error('Failed to load your sales: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, range, activationFilter, closedByFilter, search, sort, page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Feature 1 — my OWN pending follow-ups only ─────────────
  // Same scoping as every other query here (salesEmployeeFilter):
  // only rows whose employee_id is my own UUID, status Pending,
  // with a follow_up_date set, earliest date first (overdue first).
  // Read-only here — only Admin can mark a follow-up done.
  const fetchMyFollowUps = useCallback(async () => {
    if (!isSalesConfigured || !user) { setFollowUpsLoading(false); return; }
    setFollowUpsLoading(true);
    try {
      const { data, error } = await salesEmployeeFilter(
        supabaseSales.from('sales_records').select('*'),
        user.id, isAdmin,
      ).not('follow_up_date', 'is', null).order('follow_up_date', { ascending: true }).limit(200);
      if (error) throw error;
      setFollowUps(((data || []) as SalesRecord[]).filter(
        (r) => deriveSaleStatus(r.final_remarks, r.remarks) === 'Pending'));
    } catch (e: any) {
      toast.error('Follow-ups nahi load hue: ' + e.message);
    } finally {
      setFollowUpsLoading(false);
    }
  }, [user, isAdmin]);

  // ── Feature 2 — my daily target (today) ────────────────────
  // Target comes from sales_targets (set by Admin); achieved = ALL
  // of MY sales with sale_date = today (every status counts —
  // same rule as the Admin dashboard, shown in the UI).
  const fetchMyTarget = useCallback(async () => {
    if (!isSalesConfigured || !user) { setTargetLoading(false); return; }
    setTargetLoading(true);
    try {
      const today = todayLocal();
      const [tRes, aRes] = await Promise.all([
        supabaseSales.from('sales_targets').select('target_count')
          .eq('employee_id', user.id).eq('target_date', today).maybeSingle(),
        salesEmployeeFilter(
          supabaseSales.from('sales_records').select('employee_id'),
          user.id, isAdmin,
        ).eq('sale_date', today).limit(5000),
      ]);
      if (tRes.error && (tRes.error as any).code !== 'PGRST116') throw tRes.error;
      if (aRes.error) throw aRes.error;
      setTargetToday(tRes.data ? Number((tRes.data as any).target_count) || 0 : null);
      setAchievedToday((aRes.data || []).length);
    } catch (e: any) {
      toast.error('Aaj ka target nahi load hua: ' + e.message);
    } finally {
      setTargetLoading(false);
    }
  }, [user, isAdmin]);

  useEffect(() => { fetchMyFollowUps(); fetchMyTarget(); }, [fetchMyFollowUps, fetchMyTarget]);

  const resetFilters = () => {
    setMonth(currentMonth()); setAllMonths(false); setFromDate(''); setToDate('');
    setActivationFilter('all'); setClosedByFilter('all'); setSearchInput(''); setSearch('');
    setSort('date_desc'); setPage(1);
  };

  const activeFilterCount = [activationFilter !== 'all', closedByFilter !== 'all', !!(fromDate || toDate), allMonths || month !== currentMonth(), !!search.trim()].filter(Boolean).length;

  // Export my own filtered rows only (scoped query — same as the list).
  const handleExport = async () => {
    if (!isSalesConfigured || !user) return;
    setExporting(true);
    try {
      const all: SalesRecord[] = [];
      let from = 0;
      for (;;) {
        let q = salesEmployeeFilter(supabaseSales.from('sales_records').select('*'), user.id, isAdmin);
        if (range) q = q.gte('sale_date', range[0]).lte('sale_date', range[1]);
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
      downloadSalesCsv(`my-sales-${stamp}.csv`, all, (r) => r.employee_name || profile?.name || 'Me');
      toast.success(`${all.length} sales export ho gayi (CSV)`);
    } catch (e: any) {
      toast.error('Export nahi hua: ' + (e?.message || 'unknown error'));
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // Same fix as the admin pages: keep the page header visible even
  // when Sales is not configured — only the table/content below is
  // replaced by the setup message.
  if (!isSalesConfigured) {
    return (
      <div className="space-y-4">
        <SalesPageHeader
          title="My Sales"
          subtitle="Only your own sales are shown here — never anyone else's"
        />
        <SalesNotConfigured title="My Sales" forEmployee bare />
      </div>
    );
  }

  const avgExpense = summary.count > 0 ? summary.expense / summary.count : 0;
  const pct = (n: number) => (summary.count > 0 ? `${Math.round((n / summary.count) * 100)}% of your sales` : '—');

  return (
    <div className="space-y-4">
      <SalesPageHeader
        title="My Sales"
        subtitle={`${periodLabel} · Only your own sales are shown here — never anyone else's`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting} className="gap-1.5">
              <Download className="h-4 w-4" /> {exporting ? 'Exporting…' : 'Export CSV'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => { fetchData(); fetchMyFollowUps(); fetchMyTarget(); }} className="gap-1.5">
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </>
        }
      />

      <SalesStats
        items={[
          { label: 'My Sales', value: String(summary.count), subtext: periodLabel, icon: Receipt, tone: 'blue' },
          { label: 'Aapka Expense (Visit charge)', value: `₹${summary.expense.toFixed(0)}`, subtext: `Avg ₹${avgExpense.toFixed(0)} per sale`, icon: IndianRupee, tone: 'green' },
          { label: 'Aapka Credit (Collected)', value: `₹${summary.credit.toFixed(0)}`, subtext: 'Customer se collect hua amount', icon: IndianRupee, tone: 'teal' },
          { label: 'MNP', value: String(summary.mnp), subtext: pct(summary.mnp), icon: ArrowLeftRight, tone: 'purple' },
          { label: 'New', value: String(summary.newCount), subtext: pct(summary.newCount), icon: Sparkles, tone: 'orange' },
          { label: 'P2P', value: String(summary.p2p), subtext: 'Prepaid to postpaid', icon: Repeat, tone: 'teal' },
        ]}
      />

      {/* ── Feature 2 — Aaj ka target ────────────────────────── */}
      <Card>
        <CardContent className="p-4 flex items-center gap-3 flex-wrap">
          <Target className="h-5 w-5 text-blue-600 shrink-0" />
          {targetLoading ? (
            <span className="text-sm text-slate-400">Aaj ka target load ho raha hai…</span>
          ) : targetToday === null ? (
            <span className="text-sm">
              <strong>Aaj ka target:</strong> abhi set nahi hua — Admin se target set karwayein.
              Aaj aapki <strong>{achievedToday}</strong> sales hain.
            </span>
          ) : (
            <>
              <span className="text-sm">
                <strong>Aaj ka target: {achievedToday} me se {targetToday}</strong>
                {targetToday > 0 && achievedToday >= targetToday ? ' — Target poora!' : ''}
              </span>
              <span className="block h-2 flex-1 min-w-[140px] rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden" title={`${achievedToday} of ${targetToday} sales today`}>
                <span
                  className={`block h-full rounded-full ${targetToday > 0 && achievedToday >= targetToday ? 'bg-green-500' : 'bg-blue-500'}`}
                  style={{ width: `${targetToday > 0 ? Math.min(100, Math.round((achievedToday / targetToday) * 100)) : achievedToday > 0 ? 100 : 0}%` }}
                />
              </span>
              <span className="text-sm font-semibold tabular-nums">
                {targetToday > 0 ? `${Math.min(100, Math.round((achievedToday / targetToday) * 100))}%` : '—'}
              </span>
            </>
          )}
          <span className="text-[11px] text-slate-400 ml-auto">Achieved = aaj ki saari sales (har status count hoti hai).</span>
        </CardContent>
      </Card>

      {/* ── Feature 1 — My pending follow-ups (own rows only) ── */}
      <Card>
        <CardContent className="p-4">
          <p className="flex items-center gap-2 text-sm font-semibold mb-1">
            <BellRing className="h-4 w-4" /> Mere Pending Follow-ups
            <span className="font-normal text-slate-400">({followUps.length})</span>
          </p>
          <p className="text-[11px] text-slate-400 mb-3">
            Sirf aapki Pending sales jinki follow-up date set hai — overdue (aaj se pehle ki date) pehle, red mein.
            Follow-up complete karne ke liye Admin ko batayein.
          </p>
          {followUpsLoading ? (
            <SalesTableSkeleton rows={2} />
          ) : followUps.length === 0 ? (
            <p className="text-xs text-slate-400 py-1">Koi pending follow-up nahi hai.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-400 border-b">
                    <th className="py-2 pr-2">Follow-up Date</th>
                    <th className="py-2 pr-2">Sale Date</th>
                    <th className="py-2 pr-2">Customer</th>
                    <th className="py-2 pr-2">Closed By</th>
                    <th className="py-2 pr-2">Activation</th>
                    <th className="py-2 pr-2 text-right">Expense</th>
                    <th className="py-2 text-right">Status</th>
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
                        <td className="py-2 pr-2">{r.closed_by || '—'}</td>
                        <td className="py-2 pr-2"><ActivationBadge type={r.activation_type} /></td>
                        <td className="py-2 pr-2 text-right"><MoneyCell value={r.expense} /></td>
                        <td className="py-2 text-right"><StatusBadge status={deriveSaleStatus(r.final_remarks, r.remarks)} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          <Input
            placeholder="Search customer / phone / remarks / activation…"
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
        {activeFilterCount > 0 && (
          <Button variant="ghost" size="sm" onClick={resetFilters} className="h-9 gap-1 text-slate-500">
            <X className="h-4 w-4" /> Clear filters
          </Button>
        )}
        <span className="text-xs text-slate-400 ml-auto">{total} sales · Page {page} of {totalPages}</span>
      </div>

      {showFilters && (
        <Card>
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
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
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Sort by</label>
                <select value={sort} onChange={(e) => { setSort(e.target.value as SortKey); setPage(1); }}
                  className="w-full h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                  <option value="date_desc">Date — newest first</option>
                  <option value="date_asc">Date — oldest first</option>
                  <option value="expense_desc">Expense — high to low</option>
                  <option value="credit_desc">Credit — high to low</option>
                </select>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-sm overflow-hidden">
        {loading ? (
          <SalesTableSkeleton />
        ) : rows.length === 0 ? (
          <SalesEmptyState
            title="No sales found for these filters"
            hint="Your sales for this month will appear here once Admin uploads them or adds them"
          />
        ) : (
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="text-left text-xs text-slate-500 dark:text-slate-400 border-b bg-slate-50 dark:bg-slate-900">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Closed By</th>
                  <th className="py-2.5 px-3">Activation</th>
                  <th className="py-2.5 px-3 text-right">Expense</th>
                  <th className="py-2.5 px-3 text-right">Credit</th>
                  <th className="py-2.5 px-3">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-700 last:border-0 odd:bg-slate-50/60 dark:odd:bg-slate-800/30 hover:bg-slate-100/70 dark:hover:bg-slate-700/40">
                    <td className="py-2.5 px-3 whitespace-nowrap tabular-nums" title={r.sale_date}>{formatSaleDate(r.sale_date)}</td>
                    <td className="py-2.5 px-3">{r.customer_name || '—'}{r.customer_phone ? <span className="block text-xs text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                    <td className="py-2.5 px-3">{r.closed_by || '—'}</td>
                    <td className="py-2.5 px-3"><ActivationBadge type={r.activation_type} /></td>
                    <td className="py-2.5 px-3 text-right"><MoneyCell value={r.expense} /></td>
                    <td className="py-2.5 px-3 text-right"><MoneyCell value={r.credit} /></td>
                    <td className="py-2.5 px-3 text-xs max-w-[220px]" title={[r.remarks, r.final_remarks, r.revenue_remarks].filter(Boolean).join(' · ')}>
                      {r.remarks || '—'}
                      {r.final_remarks ? <span className="block text-slate-400">{r.final_remarks}</span> : null}
                      {r.revenue_remarks ? <span className="block text-slate-400">Expense: {r.revenue_remarks}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
    </div>
  );
};

export default MySalesView;
