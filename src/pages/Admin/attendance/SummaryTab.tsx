// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { avgMinutes, fmtMinutes, shiftDate, type LateFlag } from '@/lib/attendanceRules';
import {
  COLS, STATUS_META, downloadCsv, fetchAll, fmtDays, inOf, isActive, istToday,
  keptMonths, monthLabel, monthRange, n, outOf, unmarkedDatesOf, empName, workedOf,
} from './helpers';
import type { AttRow, DialogState, Emp, SummaryRow } from './types';
import { UnmarkedChips } from './shared';

// ═════════════════════════════════════════════════════════════════════════════
// TAB 5 — Monthly summary (payable days, unmarked days, CSV export)
// ═════════════════════════════════════════════════════════════════════════════
export const SummaryTab: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onOpen: (s: DialogState) => void;
}> = ({ employees, refreshKey, onOpen }) => {
  const today = istToday();
  const kept = useMemo(() => keptMonths(today), [today]);
  const [savedMonths, setSavedMonths] = useState<string[]>([]);
  // Current + previous month (live) plus every older month that has a saved monthly summary
  const months = useMemo(
    () => Array.from(new Set([...kept, ...savedMonths])).sort().reverse().slice(0, 12),
    [kept, savedMonths]
  );
  const [month, setMonth] = useState(kept[0]);
  const isKept = kept.includes(month);
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [records, setRecords] = useState<AttRow[]>([]);
  // LC (Late Come) days per employee for the month — counted by
  // the same database rule as the Review tab (late beyond grace).
  const [lateByEmp, setLateByEmp] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const req = useRef(0);

  // Which older months have a saved summary?
  useEffect(() => {
    let off = false;
    (async () => {
      const { data } = await supabase
        .from('attendance_monthly_summary')
        .select('month')
        .order('month', { ascending: false })
        .limit(1000);
      if (!off) setSavedMonths(Array.from(new Set(((data as Array<{ month: string }> | null) ?? []).map(r => r.month))));
    })();
    return () => { off = true; };
  }, [refreshKey]);

  const load = useCallback(async () => {
    const id = ++req.current;
    setLoading(true);
    try {
      if (kept.includes(month)) {
        const { start, end } = monthRange(month);
        const [sumRes, recs, lateRes] = await Promise.all([
          supabase.rpc('attendance_month_summary', { p_month: month }),
          fetchAll<AttRow>((f, t) =>
            supabase.from('attendance').select(COLS).gte('date', start).lt('date', end).order('date').range(f, t)
          ),
          supabase.rpc('attendance_late_flags', { p_from: start, p_to: shiftDate(end, -1) }),
        ]);
        if (sumRes.error) throw new Error(sumRes.error.message);
        if (id !== req.current) return;
        setSummary((sumRes.data as SummaryRow[]) ?? []);
        setRecords(recs);
        const lateMap = new Map<string, number>();
        if (!lateRes.error) {
          ((lateRes.data as LateFlag[]) ?? []).forEach(f => {
            if (f.late_minutes > 0) lateMap.set(f.employee_id, (lateMap.get(f.employee_id) ?? 0) + 1);
          });
        }
        setLateByEmp(lateMap);
      } else {
        // Older month: the daily rows are archived, so read the saved monthly summary
        const { data, error } = await supabase.from('attendance_monthly_summary').select('*').eq('month', month);
        if (error) throw new Error(error.message);
        if (id !== req.current) return;
        setSummary(
          ((data as Array<Record<string, any>>) ?? []).map(r => ({
            employee_id: r.emp_id,
            present_days: r.present_days,
            absent_days: r.absent_days,
            half_days: r.half_days,
            leave_days: r.leave_days,
            weekoff_days: r.weekoff_days,
            holiday_days: r.holiday_days,
            payable_days: r.payable_days,
            days_in_month: r.days_in_month,
            marked_days: r.marked_days,
            unmarked_days: r.unmarked_days,
            worked_minutes: r.worked_minutes ?? 0,
            timed_days: r.timed_days ?? 0,
          }))
        );
        setRecords([]);
        setLateByEmp(new Map()); // archived month: daily rows are gone, late count is not saved
      }
    } catch (e) {
      if (id === req.current) toast.error((e as Error).message || 'Could not load the summary');
    } finally {
      if (id === req.current) setLoading(false);
    }
  }, [month, kept]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const empMap = useMemo(() => new Map(employees.map(e => [e.id, e] as [string, Emp])), [employees]);

  const markedByEmp = useMemo(() => {
    const m = new Map<string, Set<string>>();
    records.forEach(r => {
      if (!m.has(r.emp_id)) m.set(r.emp_id, new Set());
      m.get(r.emp_id)!.add(r.date);
    });
    return m;
  }, [records]);

  const lines = useMemo(() => {
    return summary
      .map(s => ({ s, e: empMap.get(s.employee_id) }))
      .filter(x => x.e && (isActive(x.e) || x.s.marked_days > 0))
      .sort((a, b) => empName(a.e).localeCompare(empName(b.e)))
      .map(x => {
        const unmarked =
          isKept && isActive(x.e as Emp)
            ? unmarkedDatesOf(x.e as Emp, month, today, markedByEmp.get(x.s.employee_id) ?? new Set())
            : [];
        return {
          s: x.s,
          e: x.e as Emp,
          unmarked,
          // for archived months only the saved count exists, not the individual dates
          unmarkedCount: isKept ? unmarked.length : x.s.unmarked_days,
          lateCount: isKept ? (lateByEmp.get(x.s.employee_id) ?? 0) : null,
        };
      });
  }, [summary, empMap, month, today, markedByEmp, isKept, lateByEmp]);

  const totals = useMemo(() => {
    const t = { p: 0, h: 0, l: 0, w: 0, o: 0, a: 0, lc: 0, u: 0, pay: 0, wm: 0, td: 0 };
    lines.forEach(({ s, unmarkedCount, lateCount }) => {
      t.p += s.present_days; t.h += s.half_days; t.l += s.leave_days;
      t.w += s.weekoff_days; t.o += s.holiday_days; t.a += s.absent_days;
      t.lc += lateCount ?? 0; t.u += unmarkedCount; t.pay += n(s.payable_days);
      t.wm += s.worked_minutes ?? 0; t.td += s.timed_days ?? 0;
    });
    return t;
  }, [lines]);

  const exportSummary = () => {
    const head = ['Emp Code', 'Name', 'Designation', 'Present', 'Half Day', 'Leave', 'Week Off', 'Holiday', 'Absent', 'Late Come', 'Not Marked', 'Payable Days', 'Days In Month', 'Total Hours', 'Avg Hours / Day'];
    const body = lines.map(({ s, e, unmarkedCount, lateCount }) => [
      e.employee_code ?? '', empName(e), e.designation ?? '',
      s.present_days, s.half_days, s.leave_days, s.weekoff_days, s.holiday_days, s.absent_days,
      lateCount ?? '', unmarkedCount, fmtDays(s.payable_days), s.days_in_month,
      ((s.worked_minutes ?? 0) / 60).toFixed(1),
      s.timed_days ? ((s.worked_minutes ?? 0) / s.timed_days / 60).toFixed(1) : '',
    ]);
    downloadCsv(`attendance-summary-${month}.csv`, [head, ...body]);
  };

  const exportDaily = () => {
    const head = ['Date', 'Emp Code', 'Name', 'Status', 'In', 'Out', 'Hours', 'Remarks', 'Source'];
    const body = records.map(r => {
      const e = empMap.get(r.emp_id);
      return [
        r.date, e?.employee_code ?? '', empName(e), STATUS_META[r.status]?.label ?? r.status,
        inOf(r) === '—' ? '' : inOf(r), outOf(r) === '—' ? '' : outOf(r),
        workedOf(r) === '—' ? '' : workedOf(r), r.remarks ?? '', r.source ?? '',
      ];
    });
    downloadCsv(`attendance-daily-${month}.csv`, [head, ...body]);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={month} onValueChange={setMonth}>
          <SelectTrigger className="w-auto" aria-label="Month"><SelectValue /></SelectTrigger>
          <SelectContent>
            {months.map(m => <SelectItem key={m} value={m}>{monthLabel(m)}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" className="gap-1" onClick={exportSummary} disabled={loading || lines.length === 0}>
            <Download className="h-3.5 w-3.5" /> Summary CSV
          </Button>
          <Button size="sm" variant="outline" className="gap-1" onClick={exportDaily} disabled={loading || records.length === 0}>
            <Download className="h-3.5 w-3.5" /> Daily CSV
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Daily attendance is kept for the current and the previous month only. Older months show the saved monthly
        summary (read-only), which is kept permanently.
        Payable Days = Present + Leave + Week Off + Holiday + (Half Day × 0.5). LC = Late Come days in the month. Click a red date to mark that day.
      </p>

      <Card>
        <CardContent className="px-0 pt-4 sm:px-6">
          {loading ? (
            <div className="space-y-2 px-4">
              {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead className="text-center">P</TableHead>
                    <TableHead className="text-center">HD</TableHead>
                    <TableHead className="text-center">L</TableHead>
                    <TableHead className="text-center">WO</TableHead>
                    <TableHead className="text-center">H</TableHead>
                    <TableHead className="text-center" title="Absent">A</TableHead>
                    <TableHead className="text-center" title="Late Come — days the employee came late">LC</TableHead>
                    <TableHead>Not marked</TableHead>
                    <TableHead className="text-right">Payable</TableHead>
                    <TableHead className="text-right">Working hours</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={11} className="py-8 text-center text-muted-foreground">No data for this month.</TableCell>
                    </TableRow>
                  ) : (
                    lines.map(({ s, e, unmarked, unmarkedCount, lateCount }) => (
                      <TableRow key={s.employee_id}>
                        <TableCell>
                          <p className="font-medium">{empName(e)}{isActive(e) ? '' : ' (inactive)'}</p>
                          <p className="text-xs text-muted-foreground">{e.employee_code || '—'}</p>
                        </TableCell>
                        <TableCell className="text-center font-semibold text-green-600">{s.present_days}</TableCell>
                        <TableCell className="text-center text-amber-600">{s.half_days}</TableCell>
                        <TableCell className="text-center text-blue-600">{s.leave_days}</TableCell>
                        <TableCell className="text-center text-purple-600">{s.weekoff_days}</TableCell>
                        <TableCell className="text-center text-cyan-600">{s.holiday_days}</TableCell>
                        <TableCell className="text-center text-red-600">{s.absent_days}</TableCell>
                        <TableCell className="text-center font-semibold text-orange-600" title="Late Come days this month">
                          {lateCount === null ? <span className="font-normal text-muted-foreground">—</span> : lateCount}
                        </TableCell>
                        <TableCell>
                          {isKept ? (
                            <UnmarkedChips dates={unmarked} onPick={d => onOpen({ empId: s.employee_id, date: d })} />
                          ) : (
                            <span className="text-muted-foreground">{unmarkedCount > 0 ? unmarkedCount : '—'}</span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right font-bold tabular-nums">
                          {fmtDays(s.payable_days)} <span className="font-normal text-muted-foreground">/ {s.days_in_month}</span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">
                          {s.timed_days ? fmtMinutes(s.worked_minutes) : '—'}
                          {s.timed_days ? (
                            <span className="block text-[11px] text-muted-foreground">
                              avg {fmtMinutes(avgMinutes(s.worked_minutes, s.timed_days))} / day
                            </span>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                  {lines.length > 1 && (
                    <TableRow className="bg-muted font-bold">
                      <TableCell>Total ({lines.length})</TableCell>
                      <TableCell className="text-center">{totals.p}</TableCell>
                      <TableCell className="text-center">{totals.h}</TableCell>
                      <TableCell className="text-center">{totals.l}</TableCell>
                      <TableCell className="text-center">{totals.w}</TableCell>
                      <TableCell className="text-center">{totals.o}</TableCell>
                      <TableCell className="text-center">{totals.a}</TableCell>
                      <TableCell className="text-center">{isKept ? totals.lc : '—'}</TableCell>
                      <TableCell>{totals.u}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtDays(totals.pay)}</TableCell>
                      <TableCell className="text-right tabular-nums">{totals.td ? fmtMinutes(totals.wm) : '—'}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

