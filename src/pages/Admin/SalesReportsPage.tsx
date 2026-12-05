import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { isSalesConfigured, ACTIVATION_TYPES } from '@/lib/supabaseSales';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { Calendar, Search, Users, Wallet, IndianRupee, ChevronDown, ChevronUp } from 'lucide-react';
import {
  SalesPageHeader, SalesTabs, SalesNotConfigured, SalesTableSkeleton,
  MoneyCell, StatusBadge,
} from '@/components/sales/SalesUi';
import {
  currentMonth, monthRange, monthLabel,
  useSalesEmployees, useMonthStats, useIncentiveRates, MonthWiseSection,
  fetchSummaryRows, aggregateSummary, fetchCollectionRows, groupCollectionByFb,
  type PerEmpRow, type FbGroup,
} from '@/components/sales/salesAdminShared';

/* ─────────────────────────────────────────────────────────────
   Admin — Sales Reports (2nd Supabase project: HR + Sales)
   File: src/pages/Admin/SalesReportsPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).
   The REPORTS tab of the Sales area (one side-menu entry,
   "Sales"). Everything report-related lives here — NOT on the
   Sales tab, so that page stays clean:
   - Month-wise summary (current vs previous month + per-month
     table; click a month row to open the Sales tab filtered
     to that month),
   - Employee Performance (status counts + Incentive column,
     Expense / Credit last),
   - Field Boy Collection (by Closed By),
   - Incentive Rates (MNP / New / P2P per-sale rate).
   The Employee Performance table and the collection follow the period
   filter on this page (month / all months / date range); the
   month-wise summary is unfiltered (all months, all employees).
   Status is DERIVED from Final Remarks / Remarks text
   (deriveSaleStatus) — there is no status column. Incentive
   sirf Confirm sales par milta hai. Shared data logic lives in
   salesAdminShared.tsx.
   ───────────────────────────────────────────────────────────── */

const SalesReportsPage: React.FC = () => {
  const navigate = useNavigate();
  const { empMap } = useSalesEmployees();
  const { monthStats, monthStatsLoading, curMonthStat, prevMonthStat, fetchMonthStats } = useMonthStats();
  const { rates, rateInputs, setRateInputs, ratesLoading, savingRates, saveRates, empIncentive } =
    useIncentiveRates(fetchMonthStats);

  // Period filter — same pattern as the Sales tab (month / all
  // months / date range). Per-employee totals and Field Boy
  // Collection follow it; the month-wise summary does not.
  const [month, setMonth] = useState(currentMonth());
  const [allMonths, setAllMonths] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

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
    return monthLabel(month);
  }, [fromDate, toDate, allMonths, month]);

  // ── Per-employee totals (this period) ──────────────────────
  const [perEmp, setPerEmp] = useState<PerEmpRow[]>([]);
  const [perEmpLoading, setPerEmpLoading] = useState(true);
  const [perEmpSearch, setPerEmpSearch] = useState('');

  useEffect(() => {
    if (!isSalesConfigured) { setPerEmpLoading(false); return; }
    setPerEmpLoading(true);
    fetchSummaryRows(range)
      .then((rows) => setPerEmp(aggregateSummary(rows).perEmp))
      .catch((e: any) => toast.error('Failed to load per-employee totals: ' + e.message))
      .finally(() => setPerEmpLoading(false));
  }, [range]);

  const filteredPerEmp = useMemo(() => {
    const q = perEmpSearch.trim().toLowerCase();
    if (!q) return perEmp;
    return perEmp.filter((e) => {
      const emp = empMap.get(e.id);
      return `${emp?.name || ''} ${emp?.employee_code || ''}`.toLowerCase().includes(q);
    });
  }, [perEmp, perEmpSearch, empMap]);

  const empLabel = (id: string, fallback?: string) => {
    const e = empMap.get(id);
    if (e) return `${e.name}${e.employee_code ? ` (${e.employee_code})` : ''}${e.is_active === false ? ' (Disabled)' : ''}`;
    return fallback || 'Unknown';
  };

  // ── Field Boy Collection (this period) ─────────────────────
  const [collectionRows, setCollectionRows] = useState<FbGroup[]>([]);
  const [collectionLoading, setCollectionLoading] = useState(true);
  const [expandedFb, setExpandedFb] = useState<string | null>(null);

  useEffect(() => {
    if (!isSalesConfigured) { setCollectionLoading(false); return; }
    setCollectionLoading(true);
    fetchCollectionRows(range)
      .then((rows) => setCollectionRows(groupCollectionByFb(rows)))
      .catch((e: any) => toast.error('Failed to load Field Boy Collection: ' + e.message))
      .finally(() => setCollectionLoading(false));
  }, [range]);

  // Header + tabs must ALWAYS render, even when the 2nd Supabase
  // project is not configured yet. Only the content below is
  // replaced by the setup message.
  if (!isSalesConfigured) {
    return (
      <div className="space-y-4">
        <SalesPageHeader
          title="Sales Reports"
          subtitle="Month-wise, per-employee, field boy collection and incentive rates"
        />
        <SalesTabs />
        <SalesNotConfigured title="Sales Reports" bare />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <SalesPageHeader
        title="Sales Reports"
        subtitle="Month-wise, per-employee, field boy collection and incentive rates"
      />
      <SalesTabs />

      {/* Period filter — per-employee totals and Field Boy
          Collection follow it; the month-wise summary does not. */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1"><Calendar className="h-3 w-3" /> Month</label>
              <Input type="month" value={month} disabled={allMonths || !!fromDate || !!toDate}
                onChange={(e) => { if (e.target.value) setMonth(e.target.value); }} />
              <label className="flex items-center gap-2 mt-2 text-xs text-slate-600 dark:text-slate-300">
                <input type="checkbox" checked={allMonths} onChange={(e) => setAllMonths(e.target.checked)} />
                All months
              </label>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">From date</label>
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 mt-2 block">To date</label>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
            <div className="flex items-end">
              <p className="text-xs text-slate-400">Showing reports for <span className="font-semibold text-slate-600 dark:text-slate-300">{periodLabel}</span> (month-wise summary below covers all months).</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Month-wise summary (all months, unfiltered).
          Click a month row to open the Sales tab filtered to it. ── */}
      <MonthWiseSection
        stats={monthStats}
        loading={monthStatsLoading}
        curStat={curMonthStat}
        prevStat={prevMonthStat}
        activeMonth={null}
        empName={(id, fallback) => empMap.get(id)?.name || fallback}
        onSelectMonth={(m) => navigate('/admin/sales', { state: { month: m } })}
      />

      {/* Employee Performance — clean professional report table.
          Columns: status counts first, money (Expense / Credit) last.
          No heavy lines, no striping, one short note only. */}
      <Card className="border border-slate-200 dark:border-slate-800 shadow-none">
        <CardHeader className="px-4 pt-4 pb-3">
          <div className="flex items-center gap-3">
            <CardTitle className="flex items-center gap-2 text-[15px] font-semibold">
              <Users className="h-4 w-4 text-slate-500" /> Employee Performance
              <span className="font-normal text-[13px] text-slate-400">({periodLabel})</span>
            </CardTitle>
            <span className="relative ml-auto">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
              <Input
                placeholder="Search employee / EMP code…"
                value={perEmpSearch}
                onChange={(e) => setPerEmpSearch(e.target.value)}
                className="h-8 w-48 pl-8 text-xs font-normal"
              />
            </span>
          </div>
        </CardHeader>
        <CardContent className="px-4 pb-4 pt-0">
          {perEmpLoading ? (
            <SalesTableSkeleton rows={3} />
          ) : perEmp.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">No sales in this period.</p>
          ) : filteredPerEmp.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">No employee matches "{perEmpSearch}" in this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/50 text-left">
                    <th className="py-2 px-3 w-10 text-[11px] font-semibold uppercase tracking-wide text-slate-500">#</th>
                    <th className="py-2 px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Employee</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500">Sales</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500">Confirm</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500">Cancel</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500">Rejected</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pending</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500" title="Incentive is paid only on Confirm sales">Incentive</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500">Expense</th>
                    <th className="py-2 px-3 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPerEmp.map((e, i) => (
                    <tr key={e.id} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0 hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 text-xs text-slate-400 tabular-nums">{i + 1}</td>
                      <td className="py-2.5 px-3 font-medium">{empLabel(e.id)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{e.count}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-green-700 dark:text-green-400 font-semibold">{e.confirm}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-orange-700 dark:text-orange-400 font-semibold">{e.cancel}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-amber-700 dark:text-amber-400 font-semibold">{e.rejected}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold">{e.pending}</td>
                      <td className="py-2.5 px-3 text-right" title="Incentive is paid only on Confirm sales"><MoneyCell value={empIncentive(e)} /></td>
                      <td className="py-2.5 px-3 text-right"><MoneyCell value={e.expense} /></td>
                      <td className="py-2.5 px-3 text-right"><MoneyCell value={e.credit} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-slate-400 mt-3">Incentive is paid only on Confirm sales.</p>
        </CardContent>
      </Card>

      {/* ── Field Boy Collection ───────────────────────────────
          Closed By (field-boy name) ke hisaab se: total sales,
          total Expense, total Credit, aur Credit pending.
          RULE: Credit pending = credit 0 aur status Confirm ya
          Pending sales; pending amount = that row's expense.
          Row expand karne par pending customers ki list. Upar
          the period filter above also applies here. ── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
            <Wallet className="h-4 w-4" /> Field Boy Collection
            <span className="font-normal text-slate-400">({periodLabel} — the period filter above also applies here)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          <p className="text-[11px] text-slate-400 mb-3">
            Credit pending = sales with Credit 0 and status Confirm or Pending — the pending amount is that sale's Expense (visit charge).
            Click a field boy's row to see the list of pending customers.
          </p>
          {collectionLoading ? (
            <SalesTableSkeleton rows={3} />
          ) : collectionRows.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">No field boy (Closed By) sales in this period.</p>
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
                  {collectionRows.map((g) => {
                    const open = expandedFb === g.name;
                    return (
                      <React.Fragment key={g.name}>
                        <tr
                          onClick={() => setExpandedFb(open ? null : g.name)}
                          title="Click to see pending customers"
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
                                <p className="text-xs text-slate-400 py-1">No pending collections — everything has been collected.</p>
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

      {/* ── Incentive Rates ────────────────────────────────────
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
            Incentive is paid only on Confirm sales — a Confirm sale × that type's rate.
            No incentive on Cancel / Rejected / Pending.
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
    </div>
  );
};

export default SalesReportsPage;
