// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { RefreshCw, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { COLS, istToday, empName, isActive, isTimed, inOf, outOf, workedOf } from './helpers';
import type { AttRow, DialogState, Emp, Status } from './types';
import { FlagBadges, isHot, Stat, StatusBadge, useFlags } from './shared';

// ═════════════════════════════════════════════════════════════════════════════
// TAB 1 — Live (today)
// ═════════════════════════════════════════════════════════════════════════════
export const LiveTab: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onOpen: (s: DialogState) => void;
}> = ({ employees, refreshKey, onOpen }) => {
  const [rows, setRows] = useState<AttRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState(istToday());
  const { late, weekoff } = useFlags(today, today, refreshKey);

  const load = useCallback(async () => {
    const t = istToday();
    setToday(t);
    const { data, error } = await supabase.from('attendance').select(COLS).eq('date', t);
    if (error) toast.error(error.message || "Could not load today's attendance");
    else setRows((data as AttRow[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Auto-refresh every minute
  useEffect(() => {
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const team = useMemo(
    () => employees.filter(e => isActive(e) && (!e.joining_date || e.joining_date <= today)),
    [employees, today]
  );
  const byEmp = useMemo(() => new Map(rows.map(r => [r.emp_id, r] as [string, AttRow])), [rows]);

  const count = (s: Status) => team.filter(e => byEmp.get(e.id)?.status === s).length;
  const notMarked = team.filter(e => !byEmp.has(e.id)).length;
  const workingNow = team.filter(e => {
    const r = byEmp.get(e.id);
    return !!r && !!r.check_in_at && !r.check_out_at && isTimed(r.status);
  }).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {new Date(`${today}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
        <Button size="sm" variant="outline" className="gap-1" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Stat label="Team" value={team.length} />
        <Stat label="Present" value={count('present')} tone="text-green-600" />
        <Stat label="Working now" value={workingNow} tone="text-blue-600" />
        <Stat label="Half Day" value={count('halfday')} tone="text-amber-600" />
        <Stat label="Leave" value={count('leave')} tone="text-blue-600" />
        <Stat label="Off / Holiday" value={count('weekoff') + count('holiday')} tone="text-purple-600" />
        <Stat label="Absent" value={count('absent')} tone="text-red-600" />
        <Stat label="Not marked" value={notMarked} tone="text-muted-foreground" />
      </div>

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
                    <TableHead>Status</TableHead>
                    <TableHead>In</TableHead>
                    <TableHead>Out</TableHead>
                    <TableHead>Hours</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {team.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No active employees found.</TableCell>
                    </TableRow>
                  ) : (
                    team.map(e => {
                      const r = byEmp.get(e.id);
                      return (
                        <TableRow
                          key={e.id}
                          className={cn(r && isHot(late.get(r.id), weekoff.get(r.id)) && 'bg-amber-50/70 dark:bg-amber-950/20')}
                        >
                          <TableCell>
                            <p className="font-medium">{empName(e)}</p>
                            <p className="text-xs text-muted-foreground">{e.employee_code || '—'}{e.designation ? ` · ${e.designation}` : ''}</p>
                          </TableCell>
                          <TableCell>
                            {r ? (r.source === 'leave-pending'
                              ? <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300" title={r.remarks || 'Leave applied — admin approval pending'}>Leave Pending</span>
                              : <><StatusBadge status={r.status} /><FlagBadges late={late.get(r.id)} weekoff={weekoff.get(r.id)} /></>) : (
                              <span className="inline-flex rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground">Not marked</span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{r ? inOf(r) : '—'}</TableCell>
                          <TableCell className="whitespace-nowrap">{r ? outOf(r) : '—'}</TableCell>
                          <TableCell className="whitespace-nowrap">{r ? workedOf(r) : '—'}</TableCell>
                          <TableCell className="text-right">
                            {r ? (
                              <Button size="sm" variant="outline" className="gap-1" onClick={() => onOpen({ row: r })}>
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </Button>
                            ) : (
                              <Button size="sm" className="gap-1" onClick={() => onOpen({ empId: e.id, date: today })}>
                                <Plus className="h-3.5 w-3.5" /> Mark
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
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

