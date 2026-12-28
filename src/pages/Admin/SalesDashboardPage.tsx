import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { supabaseSales, isSalesConfigured, deriveSaleStatus, type SalesRecord } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  ChevronLeft, ChevronRight, Filter, Calendar, Search,
  Receipt, RefreshCw, ArrowLeftRight, Sparkles, Repeat, X,
  Pencil, Trash2, Download, CheckCircle2, XCircle, Clock, CheckSquare,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import SalesRecordForm, { type SalesFormValues } from '@/components/sales/SalesRecordForm';
import {
  ActivationBadge, MoneyCell, SalesPageHeader, SalesStats, SalesTabs,
  SalesNotConfigured, SalesEmptyState, SalesTableSkeleton, formatSaleDate,
  formatSaleDateShort, downloadSalesCsv, StatusBadge,
  salesTableCls,
} from '@/components/sales/SalesUi';
import {
  currentMonth, monthRange, escapeLike, emptyStatus, applyStatusFilter,
  fetchPeriodSummary, useSalesEmployees,
  type SortKey, type StatusFilter,
} from '@/components/sales/salesAdminShared';

/* ─────────────────────────────────────────────────────────────
   Admin — Sales Dashboard (2nd Supabase project: HR + Sales)
   File: src/pages/Admin/SalesDashboardPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).
   This is the SALES tab only: summary cards, filters/search,
   the sales table (with Edit/Delete/Export) and pagination.
   The other tabs live on their own pages: Add Sale
   (SalesEntryPage), Upload Sales (SalesUploadPage), Reports
   (SalesReportsPage — month-wise, per-employee, field boy
   collection, incentive rates) and Follow-ups
   (SalesFollowUpsPage — pending follow-ups + daily targets).
   Shared data logic lives in salesAdminShared.tsx.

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
   (Confirm / Cancel / Pending only) is DERIVED from Final
   Remarks ONLY (deriveSaleStatus in src/lib/supabaseSales.ts),
   case-insensitive: blank -> Confirm, "cancel" -> Cancel,
   "pending" -> Pending, any other text -> Confirm. There is no
   Rejected status (removed 2026-12-05).
   Employee names / EMP codes come from user_profiles in the
   CALLING project — matched by UUID (employee_id), never by name.
   "Closed By" is a name string only, never resolved to a user.
   All list + summary queries are server-side, month-wise,
   with pagination (20/page), following MyConveyancePage.
   ───────────────────────────────────────────────────────────── */

const PAGE_SIZE = 20;



const SalesDashboardPage: React.FC = () => {
  const { user, profile } = useAuth();
  const [rows, setRows] = useState<SalesRecord[]>([]);
  // Bulk selection (admin only, current page only): a Set of row ids.
  // Cleared on every data load (page / filter change), so selection
  // can never leak across pages — see fetchData below.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Checkbox column is hidden in normal view (Ricky, 24 Dec 2026:
  // table looked messy with checkboxes always open). It appears
  // only in Select mode; leaving Select mode clears selection.
  const [selectMode, setSelectMode] = useState(false);
  const { employees, empLabel } = useSalesEmployees();

  // Opened from the Reports tab — month row click passes the
  // month; Employee Performance row click passes the employee
  // plus the report's period, so usi employee ki sales khulti
  // hain, dobara filter nahi lagana padta.
  const location = useLocation();
  useEffect(() => {
    const st = location.state as {
      month?: string; employeeId?: string;
      allMonths?: boolean; fromDate?: string; toDate?: string;
    } | null;
    if (!st) return;
    if (st.month && /^\d{4}-\d{2}$/.test(st.month)) setMonth(st.month);
    setAllMonths(!!st.allMonths);
    setFromDate(st.fromDate || '');
    setToDate(st.toDate || '');
    if (st.employeeId) { setEmpFilter(st.employeeId); setShowFilters(true); }
    setPage(1);
    // Only on mount — the Reports tab navigates here with state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({ count: 0, expense: 0, credit: 0, mnp: 0, newCount: 0, p2p: 0, ...emptyStatus });

  const [month, setMonth] = useState(currentMonth());
  const [allMonths, setAllMonths] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [empFilter, setEmpFilter] = useState('all');
  const [activationFilter, setActivationFilter] = useState('all');
  const [closedByFilter, setClosedByFilter] = useState('all');
  // Status filter (C-S2) — derived from Final Remarks via
  // deriveSaleStatus (see applyStatusFilter); 'all' = no filter.
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [closedByNames, setClosedByNames] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('date_desc');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  const [editingRow, setEditingRow] = useState<SalesRecord | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Search inside the long Employee filter dropdown (name / EMP code).
  const [empFilterSearch, setEmpFilterSearch] = useState('');

  // Live search: type karte hi (400ms rukne par) results —
  // Search button / Enter dabana zaroori nahi.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch((prev) => {
        if (prev !== searchInput) setPage(1);
        return searchInput;
      });
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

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

  // Employees matching the dropdown search (name / EMP code / role).
  const filteredEmployees = useMemo(() => {
    const q = empFilterSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) =>
      `${e.name} ${e.employee_code || ''} ${e.role}`.toLowerCase().includes(q));
  }, [employees, empFilterSearch]);

  /** How many filters are currently active (for the badge on the Filters button). */
  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (empFilter !== 'all') n += 1;
    if (activationFilter !== 'all') n += 1;
    if (closedByFilter !== 'all') n += 1;
    if (statusFilter !== 'all') n += 1;
    if (fromDate || toDate) n += 1;
    if (allMonths || month !== currentMonth()) n += 1;
    if (search.trim()) n += 1;
    return n;
  }, [empFilter, activationFilter, closedByFilter, statusFilter, fromDate, toDate, allMonths, month, search]);

  // ── Distinct Closed By names (once, for the filter) ───────
  // C-S12: page through ALL rows (1000-row pages) instead of
  // .limit(1000) — a Closed By name past the first 1000 rows
  // must still appear in the filter.
  useEffect(() => {
    if (!isSalesConfigured) return;
    (async () => {
      const names = new Set<string>();
      let from = 0;
      for (;;) {
        const { data } = await supabaseSales.from('sales_records').select('closed_by').not('closed_by', 'is', null).range(from, from + 999);
        (data || []).forEach((d: any) => { const n = String(d.closed_by).trim(); if (n) names.add(n); });
        if ((data || []).length < 1000) break;
        from += 1000;
      }
      setClosedByNames([...names].sort());
    })();
  }, []);

  const fetchData = useCallback(async () => {
    if (!isSalesConfigured) { setLoading(false); return; }
    // Selection is for the current page only — a page or filter change
    // reloads the rows, so any old selection is dropped here.
    setSelectedIds(new Set());
    setLoading(true);
    try {
      // ── List — server-side filters + pagination ──
      let query = supabaseSales.from('sales_records').select('*', { count: 'exact' });
      if (range) query = query.gte('sale_date', range[0]).lte('sale_date', range[1]);
      if (empFilter !== 'all') query = query.eq('employee_id', empFilter);
      if (activationFilter !== 'all') query = query.eq('activation_type', activationFilter);
      if (closedByFilter !== 'all') query = query.eq('closed_by', closedByFilter);
      if (statusFilter !== 'all') query = applyStatusFilter(query, statusFilter);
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

      const [listRes, period] = await Promise.all([query, fetchPeriodSummary(range, { empFilter, activationFilter, closedByFilter, search, statusFilter })]);
      setRows((listRes.data as SalesRecord[]) || []);
      setTotal(listRes.count ?? 0);
      // Status totals for the selected period (derived, see deriveSaleStatus).
      setSummary(period.summary);

    } catch (e: any) {
      toast.error('Failed to load sales: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, [range, empFilter, activationFilter, closedByFilter, statusFilter, search, sort, page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Edit / Delete (admin only — My Sales has no edit/delete) ──
  /** C-S13 — best-effort audit log (sales_audit, see sales-audit.sql).
      Soft-fail: if the table does not exist yet (SQL file not run),
      the insert errors and is ignored — the Edit/Delete itself
      already succeeded and is never blocked or rolled back. */
  const logSalesAudit = async (action: 'edit' | 'delete', saleId: string, oldData: unknown, newData: unknown) => {
    try {
      const { error } = await supabaseSales.from('sales_audit').insert({
        sale_id: saleId,
        action,
        actor_id: user?.id || null,
        actor_name: profile?.name || null,
        actor_role: profile?.role || null,
        old_data: oldData ?? null,
        new_data: newData ?? null,
      });
      if (error) throw error;
    } catch {
      // Audit is a record, not a gate — never break the sale itself.
    }
  };

  const handleSaveEdit = async (v: SalesFormValues) => {
    if (!editingRow) return;
    const emp = employees.find((e) => e.id === v.employee_id);
    if (!emp) { toast.error('Select an employee'); return; }
    setSavingEdit(true);
    try {
      const updates = {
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
      };
      const { error } = await supabaseSales
        .from('sales_records')
        .update(updates)
        .eq('id', editingRow.id);
      if (error) throw error;
      // Audit the edit (old row vs new values) — best-effort, never blocks.
      await logSalesAudit('edit', editingRow.id, editingRow, updates);
      toast.success('Sale updated');
      setEditingRow(null);
      fetchData();
    } catch (e: any) {
      toast.error('Update failed: ' + (e?.message || 'unknown error'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (r: SalesRecord) => {
    // Same confirm pattern as AdminAttendancePage delete.
    // C-S13: the confirm names the sale's period, so a delete from
    // an old month cannot be mistaken for today's.
    const saleMonth = r.sale_date ? format(new Date(`${r.sale_date.slice(0, 7)}-01T00:00:00`), 'MMMM yyyy') : periodLabel;
    if (!window.confirm(`Delete this sale — ${r.customer_name || 'customer'} (${r.customer_phone || ''}), ${formatSaleDate(r.sale_date)}, expense ₹${Number(r.expense || 0)} / credit ₹${Number(r.credit || 0)}, from ${saleMonth}? This cannot be undone.`)) return;
    try {
      const { error } = await supabaseSales.from('sales_records').delete().eq('id', r.id);
      if (error) throw error;
      // Audit the delete (old row kept) — best-effort, never blocks.
      await logSalesAudit('delete', r.id, r, null);
      toast.success('Sale deleted');
      fetchData();
    } catch (e: any) {
      toast.error('Delete failed: ' + (e?.message || 'unknown error'));
    }
  };

  // ── Bulk selection + delete (admin only) ──
  // "Select all" covers only the rows on the current page (20).
  const allPageSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    setSelectedIds(allPageSelected ? new Set() : new Set(rows.map((r) => r.id)));
  };
  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return;
    // Same confirm pattern as the per-row Delete above.
    // C-S13: the confirm names the count AND the period, so a bulk
    // delete from an old month cannot be mistaken for today's.
    if (!window.confirm(`Delete ${selectedIds.size} selected sale${selectedIds.size > 1 ? 's' : ''} from ${periodLabel}? This cannot be undone.`)) return;
    try {
      const doomed = rows.filter((r) => selectedIds.has(r.id));
      const { error } = await supabaseSales.from('sales_records').delete().in('id', [...selectedIds]);
      if (error) throw error;
      // Audit each deleted row (old rows kept) — best-effort, never blocks.
      await Promise.all(doomed.map((r) => logSalesAudit('delete', r.id, r, null)));
      toast.success(`${selectedIds.size} sale${selectedIds.size > 1 ? 's' : ''} deleted`);
      setSelectedIds(new Set());
      fetchData();
    } catch (e: any) {
      toast.error('Delete failed: ' + (e?.message || 'unknown error'));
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
        if (statusFilter !== 'all') q = applyStatusFilter(q, statusFilter);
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
      if (all.length === 0) { toast.error('No sales to export'); return; }
      const stamp = (fromDate || toDate) ? `${fromDate || 'start'}_to_${toDate || 'end'}` : allMonths ? 'all-months' : month;
      downloadSalesCsv(`sales-${stamp}.csv`, all, empLabel);
      toast.success(`${all.length} sales exported (CSV)`);
    } catch (e: any) {
      toast.error('Export failed: ' + (e?.message || 'unknown error'));
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const resetFilters = () => {
    setMonth(currentMonth()); setAllMonths(false); setFromDate(''); setToDate('');
    setEmpFilter('all'); setActivationFilter('all'); setClosedByFilter('all'); setStatusFilter('all'); setSearchInput(''); setSearch('');
    setSort('date_desc'); setPage(1); setEmpFilterSearch('');
  };

  // Header + tabs must ALWAYS render, even when the 2nd Supabase
  // project is not configured yet — otherwise the admin never sees
  // the five Sales tabs. Only the dashboard content below is
  // replaced by the setup message.
  if (!isSalesConfigured) {
    return (
      <div className="space-y-2">
        <SalesPageHeader
          title="Sales Dashboard"
          subtitle="All employees · Expense (visit charge) and Credit are always positive — no minus amounts"
        />
        <SalesTabs />
        <SalesNotConfigured title="Sales Dashboard" bare />
      </div>
    );
  }

  const pct = (n: number) => (summary.count > 0 ? `${Math.round((n / summary.count) * 100)}% of sales` : '—');

  return (
    <div className="space-y-2">
      <SalesPageHeader
        title="Sales Dashboard"
        subtitle={`${periodLabel} · All employees · Expense (visit charge) and Credit are always positive — no minus amounts`}
      />
      {/* All five Sales pages live here as tabs — the side menu
          has only one Sales entry. */}
      <SalesTabs />

      {/* Summary cards — status counts are DERIVED from Final Remarks
          (deriveSaleStatus), not stored; blank / no-keyword = Confirm */}
      <SalesStats
        items={[
          { label: 'Total Sales', value: String(summary.count), subtext: periodLabel, icon: Receipt, tone: 'blue' },
          { label: 'MNP', value: String(summary.mnp), subtext: pct(summary.mnp), icon: ArrowLeftRight, tone: 'purple' },
          { label: 'New', value: String(summary.newCount), subtext: pct(summary.newCount), icon: Sparkles, tone: 'orange' },
          { label: 'P2P', value: String(summary.p2p), subtext: 'Prepaid to postpaid', icon: Repeat, tone: 'teal' },
          { label: 'Confirm', value: String(summary.confirm), subtext: pct(summary.confirm), icon: CheckCircle2, tone: 'green' },
          { label: 'Cancel', value: String(summary.cancel), subtext: pct(summary.cancel), icon: XCircle, tone: 'orange' },
          { label: 'Pending', value: String(summary.pending), subtext: pct(summary.pending), icon: Clock, tone: 'blue' },
        ]}
      />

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
        <Button variant="outline" size="sm" onClick={() => { fetchData(); }} className="h-9 gap-1.5" title="Refresh">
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
        <Button
          variant={selectMode ? 'default' : 'outline'}
          size="sm"
          className="h-9 gap-1.5"
          title={selectMode ? 'Hide checkboxes' : 'Show checkboxes to select sales for bulk delete'}
          onClick={() => { setSelectMode((v) => !v); setSelectedIds(new Set()); }}
        >
          <CheckSquare className="h-4 w-4" /> {selectMode ? 'Done' : 'Select'}
        </Button>
        <span className="text-xs text-slate-400 ml-auto">{total} sales · Page {page} of {totalPages}</span>
      </div>

      {showFilters && (
        <Card className="py-0 gap-0">
          <CardHeader className="px-3 pt-2.5 pb-1.5">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Filter className="h-4 w-4" /> Filters
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 space-y-3">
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
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Status</label>
                <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v as StatusFilter); setPage(1); }}>
                  <SelectTrigger className="w-full h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All (Confirm + Cancel + Pending)</SelectItem>
                    <SelectItem value="Confirm">Confirm</SelectItem>
                    <SelectItem value="Pending">Pending</SelectItem>
                    <SelectItem value="Cancel">Cancel</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-slate-400 mt-1">Derived from Final Remarks only.</p>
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

      {/* Bulk-delete bar — appears ONLY when 1+ rows are selected.
          No Delete button is shown while nothing is ticked. */}
      {selectMode && selectedIds.size > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30 px-3 py-2">
          <span className="text-sm font-medium text-red-700 dark:text-red-300">{selectedIds.size} selected</span>
          <Button variant="destructive" size="sm" className="h-8 gap-1.5" onClick={handleDeleteSelected}>
            <Trash2 className="h-3.5 w-3.5" /> Delete ({selectedIds.size} selected)
          </Button>
          <Button variant="ghost" size="sm" className="h-8" onClick={() => setSelectedIds(new Set())}>Clear selection</Button>
        </div>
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
            <table className={`${salesTableCls} min-w-[820px]`}>
              <colgroup>
                {selectMode && <col className="w-9" />}
                <col className="w-[62px]" />
                <col className="w-[152px]" />
                <col className="w-[84px]" />
                <col className="w-[150px]" />
                <col className="w-[80px]" />
                <col className="w-[80px]" />
                <col className="w-[64px]" />
                <col className="w-[64px]" />
                <col />
                <col className="w-[58px]" />
              </colgroup>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                  {selectMode && (
                    <th className="px-2.5 py-1.5">
                      <input
                        type="checkbox"
                        aria-label="Select all sales on this page"
                        title="Select all sales on this page"
                        checked={allPageSelected}
                        ref={(el) => { if (el) el.indeterminate = selectedIds.size > 0 && !allPageSelected; }}
                        onChange={toggleSelectAll}
                        className="h-4 w-4 cursor-pointer align-middle accent-slate-700 dark:accent-slate-300"
                      />
                    </th>
                  )}
                  <th className="px-2.5 py-1.5">Date</th>
                  <th className="px-2.5 py-1.5">Employee</th>
                  <th className="px-2.5 py-1.5">Closed By</th>
                  <th className="px-2.5 py-1.5">Customer</th>
                  <th className="px-2.5 py-1.5">Activation</th>
                  <th className="px-2.5 py-1.5">Status</th>
                  <th className="px-2.5 py-1.5 text-right">Expense</th>
                  <th className="px-2.5 py-1.5 text-right">Credit</th>
                  <th className="px-2.5 py-1.5">Remarks</th>
                  <th className="px-2.5 py-1.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                {rows.map((r) => {
                  const remarkParts = [
                    r.remarks,
                    r.final_remarks,
                    r.revenue_remarks ? `Expense: ${r.revenue_remarks}` : null,
                  ].filter(Boolean) as string[];
                  return (
                  <tr
                    key={r.id}
                    className={`align-middle transition-colors hover:bg-slate-50 dark:hover:bg-slate-700/30 ${selectedIds.has(r.id) ? 'bg-blue-50/70 dark:bg-blue-950/30' : ''}`}
                  >
                    {selectMode && (
                      <td className="px-2.5 py-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Select sale of ${r.customer_name || 'customer'}`}
                          checked={selectedIds.has(r.id)}
                          onChange={() => toggleRow(r.id)}
                          className="h-4 w-4 cursor-pointer align-middle accent-slate-700 dark:accent-slate-300"
                        />
                      </td>
                    )}
                    <td className="whitespace-nowrap px-2.5 py-1.5 text-slate-600 tabular-nums dark:text-slate-300" title={formatSaleDate(r.sale_date)}>
                      {formatSaleDateShort(r.sale_date)}
                    </td>
                    <td className="max-w-[152px] truncate font-medium text-slate-800 dark:text-slate-100" title={empLabel(r)}>{empLabel(r)}</td>
                    <td className="max-w-[84px] truncate text-slate-600 dark:text-slate-300" title={r.closed_by || undefined}>{r.closed_by || <span className="text-slate-300 dark:text-slate-600">—</span>}</td>
                    <td className="px-2.5 py-1.5">
                      <span className="block truncate font-medium leading-tight text-slate-800 dark:text-slate-100">{r.customer_name || '—'}</span>
                      {r.customer_phone ? (
                        <a href={`tel:${r.customer_phone}`} title="Call karo"
                          className="block text-[10.5px] leading-tight text-slate-400 hover:text-blue-700 hover:underline tabular-nums">{r.customer_phone}</a>
                      ) : null}
                    </td>
                    <td className="px-2.5 py-1.5"><ActivationBadge type={r.activation_type} /></td>
                    <td className="px-2.5 py-1.5"><StatusBadge status={deriveSaleStatus(r.final_remarks, r.remarks)} /></td>
                    <td className="px-2.5 py-1.5 text-right"><MoneyCell value={r.expense} /></td>
                    <td className="px-2.5 py-1.5 text-right"><MoneyCell value={r.credit} /></td>
                    <td className="max-w-[200px] text-[11.5px] text-slate-500 dark:text-slate-400" title={remarkParts.join(' · ')}>
                      {remarkParts.length > 0 ? (
                        <span className="block truncate">{remarkParts.join(' · ')}</span>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 text-right">
                      <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-slate-500 hover:text-slate-800 dark:hover:text-slate-100" title="Edit sale" onClick={() => setEditingRow(r)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-500 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40" title="Delete sale" onClick={() => handleDelete(r)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[11px] text-slate-400">
        Status is derived from Final Remarks only (Confirm / Cancel / Pending — blank Final Remarks = Confirm),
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
              {editingRow ? `${editingRow.customer_name || ''} (${editingRow.customer_phone || ''}) — ${formatSaleDate(editingRow.sale_date)}` : ''}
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
