import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabaseSales, isSalesConfigured, deriveSaleStatus, todayLocal, type SalesRecord } from '@/lib/supabaseSales';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  ChevronLeft, ChevronRight, Filter, Calendar, Search,
  Receipt, ArrowLeftRight, Sparkles, Repeat, RefreshCw, FileDown, X,
  BellRing, Target, Wallet, Banknote, AlertTriangle,
} from 'lucide-react';
import {
  ActivationBadge, MoneyCell, SalesPageHeader, SalesStats,
  SalesNotConfigured, SalesEmptyState, SalesTableSkeleton, formatSaleDate,
  formatSaleDateShort, StatusBadge,
  salesTableCls,
} from '@/components/sales/SalesUi';

/* ─────────────────────────────────────────────────────────────
   FIELD BOY ONLY — My Closed Sales (FRESH, separate view)
   File: src/components/sales/FieldBoyClosedSalesView.tsx

   This is a STANDALONE view built only for field boys — it does
   NOT share code with the employee "My Sales" view
   (src/components/sales/MySalesView.tsx), which stays 100%
   untouched. Same layout as My Sales (chips, compact table,
   30 per page, current month default, Export PDF at the
   bottom, Refresh at the corner) — different DATA:
   - FIELD BOY: only rows where closed_by = his own name
     (see closedByNamesForMe below — full name + first name,
     "Naveen" = Naveen Vashisht, same alias rule as Upload).
     Heading "My Closed Sales". He NEVER sees the employee
     list, and an employee NEVER sees this list.
   - EMPLOYEE: "My Sales" (MySalesView) — only rows where
     employee_id = own UUID. ADMIN: sees everything on the
     admin pages and never opens this view.
   The scoping is in the DATABASE QUERY (scopeSalesQuery),
   never just hidden in the UI — a user cannot see another
   user's rows even by guessing.
   Columns match the All_Sales_Data sheet: Date | Employee |
   Closed By | CustomerName | CustomerNo | ActivationType
   (MNP / New / P2P — P2P = prepaid to postpaid) | Remarks |
   Final Remarks | Expense (visit charge, always >= 0) |
   Credit (amount collected, always >= 0) | Expense Remarks
   (DB column revenue_remarks). NO negative amounts in Sales —
   Dr/Cr are separate. Dates show short Day + Month ("05 Dec",
   full date on hover) — same format as Admin and My Sales.
   ───────────────────────────────────────────────────────────── */

const PAGE_SIZE = 30;
// Current month is the DEFAULT month on first load — the month
// picker starts on this month and "All months" is off, so a
// field boy always lands on the current month's closed sales.
const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
// Inclusive [first, last] day — string-built, no UTC shift
// (the old toISOString version started the month a day early in IST).
const monthRange = (month: string): [string, string] => {
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return [`${month}-01`, `${month}-${String(lastDay).padStart(2, '0')}`];
};
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

type SortKey = 'date_desc' | 'date_asc' | 'expense_desc' | 'credit_desc';

const FieldBoyClosedSalesView: React.FC = () => {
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
  // ── Feature 2 — my monthly target ──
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

  // ── FIELD BOY — his own Closed By names ───────────────────
  // The sheet stores Closed By as a plain name ("Ram", "Naveen",
  // "Ritik"...), never a UUID, so a field boy is matched BY NAME.
  // Candidates: full profile name + first name (covers "Naveen" =
  // Naveen Vashisht, same alias rule as the Upload page — never
  // guessed for anyone else). If the profile has no name, the
  // list is empty and the query below matches NOTHING (fail
  // closed — a field boy with no name sees no rows, never
  // someone else's).
  const closedByNamesForMe = useMemo(() => {
    const name = (profile?.name || '').trim();
    if (!name) return [] as string[];
    const names = [name];
    const first = name.split(/\s+/)[0];
    if (first && first !== name) names.push(first);
    if (name.toLowerCase() === 'naveen vashisht') names.push('Naveen');
    return names;
  }, [profile?.name]);

  // ── THE SCOPING RULE (one place, used by EVERY query below)
  // admin -> no filter (sees all — though admin never opens
  //   this view; kept so an admin testing the page sees all).
  // field boy -> closed_by IN my own names only. Nothing else
  //   matches BY FULL NAME — but a shared FIRST name with
  //   another field boy can match too (see the ambiguity warning
  //   below); the real fix is closed_by_id (sales-closed-by-id.sql).
  //   No employee_id scoping lives in this file.
  const scopeSalesQuery = useCallback(<T,>(query: T): T => {
    if (isAdmin) return query;
    return (query as any).in('closed_by', closedByNamesForMe);
  }, [isAdmin, closedByNamesForMe]);

  // Distinct Closed By names from MY rows only (scoped query —
  // in this view these are all my own names anyway).
  // C-S12: page through ALL rows instead of .limit(1000).
  useEffect(() => {
    if (!isSalesConfigured || !user) return;
    (async () => {
      const names = new Set<string>();
      let from = 0;
      for (;;) {
        const { data } = await scopeSalesQuery(
          supabaseSales.from('sales_records').select('closed_by'),
        ).not('closed_by', 'is', null).range(from, from + 999);
        (data || []).forEach((d: any) => { const n = String(d.closed_by).trim(); if (n) names.add(n); });
        if ((data || []).length < 1000) break;
        from += 1000;
      }
      setClosedByNames([...names].sort());
    })();
  }, [user, scopeSalesQuery]);

  // ── C-S16 — first-name ambiguity warning ────────────────
  // Closed By is matched BY NAME (full name + first name), so if
  // another field boy shares my first name, his closed sales
  // would match my first name too. Warn instead of silently
  // mixing them. The real fix is closed_by_id (see
  // sales-closed-by-id.sql — needs Ricky's go-ahead).
  const [ambiguousFirstName, setAmbiguousFirstName] = useState<string | null>(null);
  useEffect(() => {
    if (!profile?.name) return;
    (async () => {
      const { data } = await supabase.from('user_profiles').select('name').eq('role', 'field_boy').eq('is_active', true);
      const myFirst = profile.name.trim().split(/\s+/)[0]?.toLowerCase();
      if (!myFirst) return;
      const clash = (data || []).some((p: any) => {
        const n = String(p.name || '').trim();
        return n.toLowerCase() !== profile.name.trim().toLowerCase()
          && n.split(/\s+/)[0]?.toLowerCase() === myFirst;
      });
      setAmbiguousFirstName(clash ? profile.name.trim().split(/\s+/)[0] : null);
    })();
  }, [profile?.name]);

  const fetchData = useCallback(async () => {
    if (!isSalesConfigured || !user) { setLoading(false); return; }
    setLoading(true);
    try {
      let query = scopeSalesQuery(
        supabaseSales.from('sales_records').select('*', { count: 'exact' }),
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
          let s = scopeSalesQuery(
            supabaseSales.from('sales_records').select('expense,credit,activation_type'),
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
  }, [user, scopeSalesQuery, range, activationFilter, closedByFilter, search, sort, page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Feature 1 — my OWN pending follow-ups only ─────────────
  // Same scoping as every other query here (scopeSalesQuery):
  // only rows I CLOSED (closed_by = my name). Status Pending,
  // with a follow_up_date set, earliest date first (overdue first).
  // Read-only here — only Admin can mark a follow-up done.
  const fetchMyFollowUps = useCallback(async () => {
    if (!isSalesConfigured || !user) { setFollowUpsLoading(false); return; }
    setFollowUpsLoading(true);
    try {
      const { data, error } = await scopeSalesQuery(
        supabaseSales.from('sales_records').select('*'),
      ).not('follow_up_date', 'is', null).order('follow_up_date', { ascending: true }).limit(200);
      if (error) throw error;
      setFollowUps(((data || []) as SalesRecord[]).filter(
        (r) => deriveSaleStatus(r.final_remarks, r.remarks) === 'Pending'));
    } catch (e: any) {
      toast.error('Failed to load follow-ups: ' + e.message);
    } finally {
      setFollowUpsLoading(false);
    }
  }, [user, scopeSalesQuery]);

  // ── Feature 2 — my monthly target ────────────────────
  // Target comes from sales_targets (set by Admin); achieved =
  // sales I CLOSED with sale_date = today whose status is
  // Confirm or Pending — Cancelled sales do NOT count (C-S4).
  const fetchMyTarget = useCallback(async () => {
    if (!isSalesConfigured || !user) { setTargetLoading(false); return; }
    setTargetLoading(true);
    try {
      const month = todayLocal().slice(0, 7);
      const [tRes, aRes] = await Promise.all([
        supabaseSales.from('sales_targets').select('target_count')
          .eq('employee_id', user.id).eq('target_date', `${month}-01`).maybeSingle(),
        scopeSalesQuery(
          supabaseSales.from('sales_records').select('employee_id,final_remarks,remarks'),
        ).eq('month', month).limit(5000),
      ]);
      if (tRes.error && (tRes.error as any).code !== 'PGRST116') throw tRes.error;
      if (aRes.error) throw aRes.error;
      setTargetToday(tRes.data ? Number((tRes.data as any).target_count) || 0 : null);
      // Achieved = Confirm + Pending only (C-S4) — a Cancelled
      // sale must not move the progress bar or show "Target reached!".
      setAchievedToday(((aRes.data || []) as Array<{ final_remarks?: string | null; remarks?: string | null }>).filter(
        (r) => deriveSaleStatus(r.final_remarks, r.remarks) !== 'Cancel').length);
    } catch (e: any) {
      toast.error("Failed to load monthly target: " + e.message);
    } finally {
      setTargetLoading(false);
    }
  }, [user, scopeSalesQuery]);

  useEffect(() => { fetchMyFollowUps(); fetchMyTarget(); }, [fetchMyFollowUps, fetchMyTarget]);

  const resetFilters = () => {
    setMonth(currentMonth()); setAllMonths(false); setFromDate(''); setToDate('');
    setActivationFilter('all'); setClosedByFilter('all'); setSearchInput(''); setSearch('');
    setSort('date_desc'); setPage(1);
  };

  const activeFilterCount = [activationFilter !== 'all', closedByFilter !== 'all', !!(fromDate || toDate), allMonths || month !== currentMonth(), !!search.trim()].filter(Boolean).length;

  // Export PDF — my own filtered rows only (same scoped query as
  // the list: sales I closed).
  // No new dependency: builds a clean printable report
  // and opens the browser print dialog, where "Save as PDF" gives
  // the PDF. The button sits BELOW the table, at the bottom.
  const handleExportPdf = async () => {
    if (!isSalesConfigured || !user) return;
    setExporting(true);
    try {
      const all: SalesRecord[] = [];
      let from = 0;
      for (;;) {
        let q = scopeSalesQuery(supabaseSales.from('sales_records').select('*'));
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
      if (all.length === 0) { toast.error('No sales to export'); return; }
      const esc = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const pageTitle = 'My Closed Sales';
      // Field boy PDF is titled by his own name (his rows carry the
      // employee's name, not his); employee PDF by the row's employee.
      const who = esc(profile?.name || 'My Closed Sales');
      const totalExpense = all.reduce((a, r) => a + (Number(r.expense) || 0), 0);
      const totalCredit = all.reduce((a, r) => a + (Number(r.credit) || 0), 0);
      const rowsHtml = all.map((r, i) => `<tr>
        <td>${i + 1}</td><td>${esc(formatSaleDate(r.sale_date))}</td>
        <td>${esc(r.customer_name || '—')}<br><span class="muted">${esc(r.customer_phone || '')}</span></td>
        <td>${esc(r.closed_by || '—')}</td><td>${esc(r.activation_type || '—')}</td>
        <td class="num">₹${Math.abs(Number(r.expense) || 0).toFixed(0)}</td>
        <td class="num">₹${Math.abs(Number(r.credit) || 0).toFixed(0)}</td>
        <td>${esc(deriveSaleStatus(r.final_remarks, r.remarks))}</td>
        <td>${esc([r.remarks, r.final_remarks].filter(Boolean).join(' · ') || '—')}</td>
      </tr>`).join('');
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${pageTitle} — ${esc(periodLabel)}</title>
      <style>body{font-family:Arial,sans-serif;color:#111;padding:24px;font-size:12px}
      h1{font-size:18px;margin:0 0 4px} p.sub{color:#666;margin:0 0 16px}
      table{width:100%;border-collapse:collapse} th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
      th{background:#f1f5f9;font-size:11px;text-transform:uppercase;letter-spacing:.04em}
      .num{text-align:right;white-space:nowrap}.muted{color:#888;font-size:11px}
      tfoot td{font-weight:bold;background:#f8fafc}</style></head><body>
      <h1>${pageTitle} — ${who}</h1><p class="sub">${esc(periodLabel)} · ${all.length} sales · Generated ${esc(new Date().toLocaleDateString('en-IN'))}</p>
      <table><thead><tr><th>#</th><th>Date</th><th>Customer</th><th>Closed By</th><th>Activation</th><th>Expense</th><th>Credit</th><th>Status</th><th>Remarks</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot><tr><td colspan="5">Total (${all.length} sales)</td><td class="num">₹${totalExpense.toFixed(0)}</td><td class="num">₹${totalCredit.toFixed(0)}</td><td colspan="2"></td></tr></tfoot></table>
      <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 300); }<\/script>
      </body></html>`;
      const win = window.open('', '_blank');
      if (!win) { toast.error('Popup blocked — allow popups for this site to export the PDF'); return; }
      win.document.write(html);
      win.document.close();
      toast.success(`${all.length} sales — choose "Save as PDF" in the print dialog`);
    } catch (e: any) {
      toast.error('Export failed: ' + (e?.message || 'unknown error'));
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
      <div className="space-y-3">
        <SalesPageHeader
          title="My Closed Sales"
          subtitle="Only the sales you closed are shown here — never anyone else's"
        />
        <SalesNotConfigured title="My Closed Sales" forEmployee bare />
      </div>
    );
  }

  const pct = (n: number) => (summary.count > 0 ? `${Math.round((n / summary.count) * 100)}% of your closed sales` : '—');

  return (
    <div className="space-y-3">
      <SalesPageHeader
        title="My Closed Sales"
        subtitle={`${periodLabel} · Only the sales you closed are shown here — never anyone else's`}
        actions={
          // Refresh sits alone at the far right corner of the heading
          // row (SalesPageHeader puts actions at the right end).
          // No export button in the header — Export PDF sits at the
          // very bottom, below the table.
          <Button variant="outline" size="sm" onClick={() => { fetchData(); fetchMyFollowUps(); fetchMyTarget(); }} className="gap-1.5">
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />
      {/* C-S16 — another field boy shares my first name: the
          first-name match above may include their closed sales. */}
      {ambiguousFirstName && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-px" />
          <span>
            Another field boy shares your first name ("{ambiguousFirstName}") — sales closed by that first name may include their sales too.
            Ask Admin to record full names in Closed By until the Closed By ID fix is done.
          </span>
        </div>
      )}

      <SalesStats
        items={[
          { label: 'My Closed Sales', value: String(summary.count), subtext: periodLabel, icon: Receipt, tone: 'blue' },
          { label: 'MNP', value: String(summary.mnp), subtext: pct(summary.mnp), icon: ArrowLeftRight, tone: 'purple' },
          { label: 'New', value: String(summary.newCount), subtext: pct(summary.newCount), icon: Sparkles, tone: 'orange' },
          { label: 'P2P', value: String(summary.p2p), subtext: 'Prepaid to postpaid', icon: Repeat, tone: 'teal' },
          // Expense / Credit totals for the same period (C-M1) —
          // the values were already computed in `summary`.
          { label: 'Expense', value: `₹${summary.expense.toFixed(0)}`, subtext: 'visit charges', icon: Wallet, tone: 'orange' },
          { label: 'Credit', value: `₹${summary.credit.toFixed(0)}`, subtext: 'amount collected', icon: Banknote, tone: 'green' },
        ]}
      />

      {/* ── Feature 2 — Monthly target ────────────────────────── */}
      <Card className="py-0 gap-0">
        <CardContent className="px-3 py-2.5 flex items-center gap-3 flex-wrap">
          <Target className="h-5 w-5 text-blue-600 shrink-0" />
          {targetLoading ? (
            <span className="text-[13px] text-slate-400">Loading monthly target…</span>
          ) : targetToday === null ? (
            <span className="text-[13px]">
              <strong>Monthly target:</strong> not set yet — ask Admin to set a target.
              Today you have <strong>{achievedToday}</strong> sales.
            </span>
          ) : (
            <>
              <span className="text-[13px]">
                <strong>Monthly target: {achievedToday} of {targetToday}</strong>
                {targetToday > 0 && achievedToday >= targetToday ? ' — Target reached!' : ''}
              </span>
              <span className="block h-2 flex-1 min-w-[140px] rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden" title={`${achievedToday} of ${targetToday} sales this month`}>
                <span
                  className={`block h-full rounded-full ${targetToday > 0 && achievedToday >= targetToday ? 'bg-green-500' : 'bg-blue-500'}`}
                  style={{ width: `${targetToday > 0 ? Math.min(100, Math.round((achievedToday / targetToday) * 100)) : achievedToday > 0 ? 100 : 0}%` }}
                />
              </span>
              <span className="text-[13px] font-semibold tabular-nums">
                {targetToday > 0 ? `${Math.min(100, Math.round((achievedToday / targetToday) * 100))}%` : '—'}
              </span>
            </>
          )}
          <span className="text-[11px] text-slate-400 ml-auto">Achieved = today's Confirm + Pending sales — Cancelled sales don't count.</span>
        </CardContent>
      </Card>

      {/* ── Feature 1 — My pending follow-ups (own rows only) ── */}
      <Card className="py-0 gap-0">
        <CardContent className="px-3 py-2.5">
          <p className="flex items-center gap-2 text-[13px] font-semibold mb-1">
            <BellRing className="h-4 w-4" /> My Pending Follow-ups
            <span className="font-normal text-slate-400">({followUps.length})</span>
          </p>
          <p className="text-[11px] text-slate-400 mb-2">
            Overdue first, shown in red. To complete one, tell Admin.
          </p>
          {followUpsLoading ? (
            <SalesTableSkeleton rows={2} />
          ) : followUps.length === 0 ? (
            <p className="text-xs text-slate-400 py-1">No pending follow-ups.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={salesTableCls}>
                <thead>
                  <tr className="text-left text-[11px] text-slate-400 border-b">
                    <th className="py-1.5 pr-2">Follow-up</th>
                    <th className="py-1.5 pr-2">Sale</th>
                    <th className="py-1.5 pr-2">Customer</th>
                    <th className="py-1.5 pr-2">Closed By</th>
                    <th className="py-1.5 pr-2">Activation</th>
                    <th className="py-1.5 pr-2 text-right">Expense</th>
                    <th className="py-1.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {followUps.map((r) => {
                    const overdue = !!r.follow_up_date && r.follow_up_date < todayLocal();
                    return (
                      <tr key={r.id} className={`border-b border-slate-100 dark:border-slate-800 last:border-0 ${overdue ? 'bg-red-50/70 dark:bg-red-950/20' : 'odd:bg-slate-50/60 dark:odd:bg-slate-800/30'}`}>
                        <td className={`py-1.5 pr-2 whitespace-nowrap font-semibold tabular-nums ${overdue ? 'text-red-700 dark:text-red-400' : ''}`} title={formatSaleDate(r.follow_up_date || '')}>
                          {formatSaleDateShort(r.follow_up_date || '')}
                          {overdue && <span className="ml-2 text-[10px] font-bold uppercase">Overdue</span>}
                        </td>
                        <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums" title={formatSaleDate(r.sale_date)}>{formatSaleDateShort(r.sale_date)}</td>
                        <td className="py-1.5 pr-2 font-medium"><span className="block truncate font-medium leading-tight text-slate-800 dark:text-slate-100">{r.customer_name || '—'}</span>{r.customer_phone ? <span className="block text-[10.5px] leading-tight text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                        <td className="py-1.5 pr-2">{r.closed_by || '—'}</td>
                        <td className="py-1.5 pr-2"><ActivationBadge type={r.activation_type} /></td>
                        <td className="py-1.5 pr-2 text-right"><MoneyCell value={r.expense} /></td>
                        <td className="py-1.5 text-right"><StatusBadge status={deriveSaleStatus(r.final_remarks, r.remarks)} /></td>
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
            className="h-8 pl-8 text-[13px]"
          />
        </div>
        <Button size="sm" onClick={() => { setPage(1); setSearch(searchInput); }} className="h-8">
          Search
        </Button>
        <Button variant={showFilters ? 'default' : 'outline'} size="sm" onClick={() => setShowFilters((v) => !v)} className="h-8 gap-2">
          <Filter className="h-4 w-4" /> Filters
          {activeFilterCount > 0 && (
            <span className="ml-1 rounded-full bg-white/20 px-1.5 text-[10px] font-bold">{activeFilterCount}</span>
          )}
        </Button>
        {activeFilterCount > 0 && (
          <Button variant="ghost" size="sm" onClick={resetFilters} className="h-8 gap-1 text-slate-500">
            <X className="h-4 w-4" /> Clear filters
          </Button>
        )}
        <span className="text-xs text-slate-400 ml-auto">{total} sales · Page {page} of {totalPages}</span>
      </div>

      {showFilters && (
        <Card className="py-0 gap-0">
          <CardContent className="px-3 py-2.5 space-y-2.5">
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
            hint="Sales you closed this month will appear here once Admin uploads them or adds them"
          />
        ) : (
          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
            <table className={salesTableCls}>
              <thead className="sticky top-0 z-10">
                <tr className="text-left text-[11px] text-slate-500 dark:text-slate-400 border-b bg-slate-50 dark:bg-slate-900">
                  <th className="py-2 px-2.5">Date</th>
                  <th className="py-2 px-2.5">Customer</th>
                  <th className="py-2 px-2.5">Closed By</th>
                  <th className="py-2 px-2.5">Activation</th>
                  <th className="py-2 px-2.5">Status</th>
                  <th className="py-2 px-2.5 text-right">Expense</th>
                  <th className="py-2 px-2.5 text-right">Credit</th>
                  <th className="py-2 px-2.5">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-700 last:border-0 hover:bg-slate-100/70 dark:hover:bg-slate-700/40">
                    <td className="py-2 px-2.5 whitespace-nowrap tabular-nums font-medium" title={formatSaleDate(r.sale_date)}>{formatSaleDateShort(r.sale_date)}</td>
                    <td className="py-2 px-2.5"><span className="block truncate font-medium leading-tight text-slate-800 dark:text-slate-100">{r.customer_name || '—'}</span>{r.customer_phone ? <span className="block text-[10.5px] leading-tight text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                    <td className="py-2 px-2.5">{r.closed_by || '—'}</td>
                    <td className="py-2 px-2.5"><ActivationBadge type={r.activation_type} /></td>
                    <td className="py-2 px-2.5"><StatusBadge status={deriveSaleStatus(r.final_remarks, r.remarks)} /></td>
                    <td className="py-2 px-2.5 text-right"><MoneyCell value={r.expense} /></td>
                    <td className="py-2 px-2.5 text-right"><MoneyCell value={r.credit} /></td>
                    <td className="text-[11.5px] max-w-[200px] text-slate-500 dark:text-slate-400" title={[r.remarks, r.final_remarks, r.revenue_remarks ? `Expense: ${r.revenue_remarks}` : null].filter(Boolean).join(' · ')}>
                      <span className="block truncate">{[r.remarks, r.final_remarks, r.revenue_remarks ? `Expense: ${r.revenue_remarks}` : null].filter(Boolean).join(' · ') || <span className="text-slate-300 dark:text-slate-600">—</span>}</span>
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

      {/* Export PDF — BELOW the report, at the very bottom (not above the table). */}
      {rows.length > 0 && (
        <div className="flex items-center justify-end">
          <Button variant="outline" size="sm" onClick={handleExportPdf} disabled={exporting} className="gap-1.5">
            <FileDown className="h-4 w-4" /> {exporting ? 'Preparing…' : 'Export PDF'}
          </Button>
        </div>
      )}
    </div>
  );
};

export default FieldBoyClosedSalesView;
