import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabaseSales, isSalesConfigured, deriveSaleStatus, todayLocal, type SalesRecord } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { BellRing, Target, Check } from 'lucide-react';
import {
  ActivationBadge, MoneyCell, SalesPageHeader, SalesTabs,
  SalesNotConfigured, SalesTableSkeleton, formatSaleDate, formatSaleDateShort,
  salesTableCls,
} from '@/components/sales/SalesUi';
import { useSalesEmployees } from '@/components/sales/salesAdminShared';

/* ─────────────────────────────────────────────────────────────
   Admin — Sales Follow-ups (2nd Supabase project: HR + Sales)
   File: src/pages/Admin/SalesFollowUpsPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).
   The FOLLOW-UPS tab of the Sales area (one side-menu entry,
   "Sales"). Daily work lives here — NOT on the Sales tab, so
   that page stays clean:
   - Pending Follow-ups: Pending-status sales with a follow-up
     date, earliest first (overdue first, red). "Mark done"
     sets status to Confirm (via final_remarks — status is
     derived from remarks text) and clears the date; "Clear
     date" only removes the date — the sale stays Pending.
   - Monthly Targets: this month's target per person (number +
     save) vs this month's sales, Employees first, then Field
     Boys in their own section (Ricky, 29 Dec 2026). Stored in
     sales_targets with target_date = first day of the month.
     RULE: achieved = Confirm + Pending sales of the month —
     Cancelled sales do NOT count (C-S4). Field boy achieved is
     counted by Closed By name.
   Shared data logic lives in salesAdminShared.tsx.
   ───────────────────────────────────────────────────────────── */

const SalesFollowUpsPage: React.FC = () => {
  const { user } = useAuth(); // admin UUID — stored as created_by on targets
  const { employees, empLabel } = useSalesEmployees();

  // ── Pending Follow-ups ─────────────────────────────────────
  // Pending-status rows that have a follow_up_date set, earliest
  // date first (overdue first). Status is DERIVED, not stored.
  const [followUps, setFollowUps] = useState<SalesRecord[]>([]);
  const [followUpsLoading, setFollowUpsLoading] = useState(true);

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
      toast.error('Failed to load pending follow-ups: ' + e.message);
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
      fetchFollowUps();
    } catch (e: any) {
      toast.error('Update failed: ' + (e?.message || 'unknown error'));
    }
  };

  /** Clear only the follow-up date — the sale stays Pending. */
  const handleFollowUpClear = async (r: SalesRecord) => {
    try {
      const { error } = await supabaseSales.from('sales_records')
        .update({ follow_up_date: null }).eq('id', r.id);
      if (error) throw error;
      toast.success('Follow-up date removed — the sale is still Pending');
      fetchFollowUps();
    } catch (e: any) {
      toast.error('Update failed: ' + (e?.message || 'unknown error'));
    }
  };

  // ── Monthly Targets ────────────────────────────────────────
  // Stored with target_date = first day of the current month.
  // Achieved = this month's Confirm + Pending sales (Cancelled
  // do NOT count, C-S4). Employees count by employee_id, field
  // boys by Closed By name.
  const monthStart = `${todayLocal().slice(0, 7)}-01`;
  const monthLabel = new Date(`${monthStart}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const [targetsToday, setTargetsToday] = useState<Record<string, number>>({});
  const [achievedToday, setAchievedToday] = useState<Record<string, number>>({});
  const [targetInputs, setTargetInputs] = useState<Record<string, string>>({});
  const [savingTarget, setSavingTarget] = useState<string | null>(null);
  const [targetsLoading, setTargetsLoading] = useState(true);

  const fetchTargets = useCallback(async () => {
    if (!isSalesConfigured) { setTargetsLoading(false); return; }
    setTargetsLoading(true);
    try {
      const month = todayLocal().slice(0, 7);
      const first = `${month}-01`;
      const tRes = await supabaseSales.from('sales_targets')
        .select('employee_id,target_count').eq('target_date', first);
      if (tRes.error) throw tRes.error;
      // This month's sales (paged — a month can pass 1000 rows)
      const monthRows: Array<{ employee_id: string | null; closed_by: string | null; final_remarks: string | null; remarks: string | null }> = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabaseSales
          .from('sales_records')
          .select('employee_id,closed_by,final_remarks,remarks')
          .eq('month', month)
          .range(from, from + 999);
        if (error) throw error;
        monthRows.push(...((data || []) as typeof monthRows));
        if (!data || data.length < 1000) break;
      }
      const tMap: Record<string, number> = {};
      (tRes.data || []).forEach((t: any) => { tMap[t.employee_id] = Number(t.target_count) || 0; });
      const aMap: Record<string, number> = {};
      const counted = monthRows.filter(
        (r) => deriveSaleStatus(r.final_remarks, r.remarks) !== 'Cancel');
      employees.forEach((e) => {
        if (e.role === 'field_boy') {
          const full = e.name.trim().toLowerCase();
          const firstName = full.split(/\s+/)[0];
          aMap[e.id] = counted.filter((r) => {
            const cb = (r.closed_by || '').trim().toLowerCase();
            return cb === full || cb === firstName;
          }).length;
        } else {
          aMap[e.id] = counted.filter((r) => r.employee_id === e.id).length;
        }
      });
      setTargetsToday(tMap);
      setAchievedToday(aMap);
      setTargetInputs((prev) => {
        const next = { ...prev };
        Object.entries(tMap).forEach(([id, n]) => { if (next[id] === undefined) next[id] = String(n); });
        return next;
      });
    } catch (e: any) {
      toast.error('Failed to load monthly targets: ' + e.message);
    } finally {
      setTargetsLoading(false);
    }
  }, [employees]);

  useEffect(() => { fetchTargets(); }, [fetchTargets]);

  const saveTarget = async (empId: string) => {
    const n = parseInt((targetInputs[empId] || '0').trim(), 10);
    if (!Number.isFinite(n) || n < 0) { toast.error('Target must be 0 or more'); return; }
    setSavingTarget(empId);
    try {
      const { error } = await supabaseSales.from('sales_targets').upsert(
        { employee_id: empId, target_date: monthStart, target_count: n, created_by: user?.id || null, updated_at: new Date().toISOString() },
        { onConflict: 'employee_id,target_date' });
      if (error) throw error;
      toast.success('Monthly target saved');
      setTargetsToday((p) => ({ ...p, [empId]: n }));
    } catch (e: any) {
      toast.error('Failed to save target: ' + (e?.message || 'unknown error'));
    } finally {
      setSavingTarget(null);
    }
  };

  // Monthly Targets mein sirf active log (Ricky, 1 Jan 2027) —
  // inactive ka purana target set ho tab bhi list mein nahi aayega.
  const targetEmployees = useMemo(
    () => employees.filter((e) => e.role !== 'field_boy' && e.is_active !== false),
    [employees]);
  const targetFieldBoys = useMemo(
    () => employees.filter((e) => e.role === 'field_boy' && e.is_active !== false),
    [employees]);

  // Header + tabs must ALWAYS render, even when the 2nd Supabase
  // project is not configured yet. Only the content below is
  // replaced by the setup message.
  if (!isSalesConfigured) {
    return (
      <div className="space-y-2">
        <SalesPageHeader
          title="Follow-ups"
          subtitle="Pending follow-ups and monthly targets"
        />
        <SalesTabs />
        <SalesNotConfigured title="Follow-ups" bare />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <SalesPageHeader
        title="Follow-ups"
        subtitle="Pending follow-ups and monthly targets"
      />
      <SalesTabs />

      {/* ── Pending Follow-ups ────────────────────────────────
          Pending-status rows with a follow-up date, earliest date
          first (overdue first, red). "Mark done" sets status to
          Confirm (via final_remarks) and clears the date; "Clear
          date" only removes the date — the sale stays Pending. ── */}
      <Card className="py-0 gap-0">
        <CardHeader className="px-3 pt-2.5 pb-1.5">
          <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
            <BellRing className="h-4 w-4" /> Pending Follow-ups
            <span className="font-normal text-slate-400">({followUps.length} pending — sales with a follow-up date, overdue first)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-3 pb-2.5 pt-0">
          <p className="text-[11px] text-slate-400 mb-3">
            Only Pending sales with a follow-up date set (from the Add Sale / Edit form).
            Overdue = follow-up date is before today — shown in red.
          </p>
          {followUpsLoading ? (
            <SalesTableSkeleton rows={3} />
          ) : followUps.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">No pending follow-ups — set the follow-up date in the Add Sale / Edit form.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={salesTableCls}>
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
                        <td className={`py-2 pr-2 whitespace-nowrap font-semibold tabular-nums ${overdue ? 'text-red-700 dark:text-red-400' : ''}`} title={formatSaleDate(r.follow_up_date || '')}>
                          {formatSaleDateShort(r.follow_up_date || '')}
                          {overdue && <span className="ml-2 text-[10px] font-bold uppercase">Overdue</span>}
                        </td>
                        <td className="py-2 pr-2 whitespace-nowrap tabular-nums" title={formatSaleDate(r.sale_date)}>{formatSaleDateShort(r.sale_date)}</td>
                        <td className="py-2 pr-2 font-medium">{r.customer_name || '—'}{r.customer_phone ? <span className="block text-xs text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                        <td className="py-2 pr-2">{empLabel(r)}</td>
                        <td className="py-2 pr-2">{r.closed_by || '—'}</td>
                        <td className="py-2 pr-2"><ActivationBadge type={r.activation_type} /></td>
                        <td className="py-2 pr-2 text-right"><MoneyCell value={r.expense} /></td>
                        <td className="py-2 text-right whitespace-nowrap">
                          <Button variant="outline" size="sm" className="h-7 text-xs gap-1 mr-1" title="Mark status Confirmed and remove the follow-up date" onClick={() => handleFollowUpDone(r)}>
                            <Check className="h-3.5 w-3.5" /> Mark done
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 text-xs" title="Remove only the follow-up date — the sale stays Pending" onClick={() => handleFollowUpClear(r)}>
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

      {/* ── Monthly Targets ─────────────────────────────────────
          Employees first, then Field Boys in their own section.
          Achieved = this month's Confirm + Pending sales. ── */}
      <Card className="py-0 gap-0">
        <CardHeader className="px-3 pt-2.5 pb-1.5">
          <CardTitle className="flex items-center gap-2 text-sm flex-wrap">
            <Target className="h-4 w-4" /> Monthly Targets — {monthLabel}
            <span className="font-normal text-slate-400">— target vs this month's sales</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-3 pb-2.5 pt-0">
          <p className="text-[11px] text-slate-400 mb-2">
            Achieved = this month's Confirm + Pending sales — Cancelled sales don't count.
            Set the monthly target here; employees see their target on the My Sales page.
          </p>
          {targetsLoading ? (
            <SalesTableSkeleton rows={3} />
          ) : (
            ([
              { title: 'Employees', people: targetEmployees },
              { title: 'Field Boys', people: targetFieldBoys },
            ]).map((group) => (
              <div key={group.title} className="mb-3 last:mb-0">
                <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {group.title} ({group.people.length})
                </p>
                {group.people.length === 0 ? (
                  <p className="text-xs text-slate-400 py-1">No {group.title.toLowerCase()} found.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className={salesTableCls}>
                      <thead>
                        <tr className="text-left text-xs text-slate-400 border-b">
                          <th className="py-1.5 pr-2">Name</th>
                          <th className="py-1.5 pr-2">Monthly Target</th>
                          <th className="py-1.5 pr-2 text-right">Achieved</th>
                          <th className="py-1.5 pr-2">Progress</th>
                          <th className="py-1.5 text-right">%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.people.map((e) => {
                          const target = targetsToday[e.id] || 0;
                          const achieved = achievedToday[e.id] || 0;
                          const pctDone = target > 0 ? Math.min(100, Math.round((achieved / target) * 100)) : achieved > 0 ? 100 : 0;
                          return (
                            <tr key={e.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                              <td className="py-1.5 pr-2 font-medium">{e.name}{e.employee_code ? ` (${e.employee_code})` : ''}</td>
                              <td className="py-1.5 pr-2">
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
                              <td className="py-1.5 pr-2 text-right tabular-nums font-semibold">{achieved} / {target}</td>
                              <td className="py-1.5 pr-2 min-w-[140px]">
                                <span className="block h-2 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden" title={`${achieved} of ${target} sales this month`}>
                                  <span className={`block h-full rounded-full ${pctDone >= 100 ? 'bg-green-500' : 'bg-blue-500'}`} style={{ width: `${pctDone}%` }} />
                                </span>
                              </td>
                              <td className="py-1.5 text-right tabular-nums font-semibold">{pctDone}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default SalesFollowUpsPage;
