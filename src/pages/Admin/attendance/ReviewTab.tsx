// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Loader2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { firstOfPreviousMonth, type LateFlag, type WeekoffFlag } from '@/lib/attendanceRules';
import {
  COLS, dayLabel, empName, fmt24, hhmmToIso, inOf, isoToHHMM, istToday, shortDay,
} from './helpers';
import type { AttRow, Emp, Status } from './types';
import { appendNote, Field, StatusBadge } from './shared';

// ═════════════════════════════════════════════════════════════════════════════
// TAB 3 — Missing check-outs (review and fix many at once)
// ═════════════════════════════════════════════════════════════════════════════
const FixTab: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onSaved: () => void;
}> = ({ employees, refreshKey, onSaved }) => {
  const { user } = useAuth();
  const [rows, setRows] = useState<AttRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [outTimes, setOutTimes] = useState<Record<string, string>>({});
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkOut, setBulkOut] = useState('');
  const [bulkStatus, setBulkStatus] = useState<'' | 'present' | 'halfday'>('');
  const [saving, setSaving] = useState(false);

  const empMap = useMemo(() => new Map(employees.map(e => [e.id, e] as [string, Emp])), [employees]);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('attendance')
      .select(COLS)
      .not('check_in_at', 'is', null)
      .is('check_out_at', null)
      .in('status', ['present', 'halfday'])
      .lt('date', istToday())
      .order('date', { ascending: false });
    if (error) toast.error(error.message || 'Could not load missing check-outs');
    else {
      setRows((data as AttRow[]) ?? []);
      setOutTimes({});
      setStatuses({});
      setPicked(new Set());
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const statusOf = (r: AttRow): Status => statuses[r.id] ?? r.status;

  const applyBulk = () => {
    if (picked.size === 0) { toast.error('Select at least one row first'); return; }
    if (!bulkOut && !bulkStatus) { toast.error('Enter an out time and/or choose a status to apply'); return; }
    if (bulkOut) setOutTimes(prev => { const next = { ...prev }; picked.forEach(id => { next[id] = bulkOut; }); return next; });
    if (bulkStatus) setStatuses(prev => { const next = { ...prev }; picked.forEach(id => { next[id] = bulkStatus; }); return next; });
  };

  const toggle = (id: string) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const saveSelected = async () => {
    if (!user) return;
    const chosen = rows.filter(r => picked.has(r.id));
    if (chosen.length === 0) { toast.error('Select at least one row'); return; }

    for (const r of chosen) {
      const out = outTimes[r.id] ?? '';
      const who = `${empName(empMap.get(r.emp_id))} (${shortDay(r.date)})`;
      if (!out) { toast.error(`${who}: enter the out time`); return; }
      const inT = isoToHHMM(r.check_in_at);
      if (inT && out <= inT) { toast.error(`${who}: out time must be later than the check-in (${inT})`); return; }
    }
    if (!window.confirm(`Save the check-out for ${chosen.length} record(s)?`)) return;

    setSaving(true);
    try {
      let failed = 0;
      for (let i = 0; i < chosen.length; i += 10) {
        const batch = chosen.slice(i, i + 10);
        const results = await Promise.all(
          batch.map(r =>
            supabase
              .from('attendance')
              .update({
                status: statusOf(r),
                out_time: outTimes[r.id],
                check_out_at: hhmmToIso(r.date, outTimes[r.id]),
                marked_by: user.id,
              })
              .eq('id', r.id)
          )
        );
        failed += results.filter(x => x.error).length;
      }
      if (failed) toast.error(`${failed} record(s) could not be saved`);
      else toast.success(`${chosen.length} check-out(s) saved`);
      onSaved();
      await load();
    } catch (e) {
      toast.error((e as Error).message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const allChecked = rows.length > 0 && rows.every(r => picked.has(r.id));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Missing check-outs</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            These employees checked in but never checked out. Nothing is filled in automatically, because a made-up
            time (like 6 PM) could be wrong. Enter the real out time for each row, or select rows and apply one time
            and/or status to all of them, then save everything together. Choose Half Day for anyone who left early.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Field label="Out time for selected rows">
              <Input type="time"  value={bulkOut} onChange={e => setBulkOut(e.target.value)} />
            </Field>
            <Field label="Status for selected rows">
              <Select value={bulkStatus} onValueChange={v => setBulkStatus(v as '' | 'present' | 'halfday')}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Keep as it is" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="present">Present</SelectItem>
                  <SelectItem value="halfday">Half Day</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <div className="flex items-end">
              <Button variant="outline" className="w-full gap-1" onClick={applyBulk}>
                <Wand2 className="h-4 w-4" /> Apply to selected
              </Button>
            </div>
            <div className="flex items-end">
              <Button className="w-full gap-2" onClick={saveSelected} disabled={saving || picked.size === 0}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Save selected ({picked.size})
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="px-0 pt-4 sm:px-6">
          {loading ? (
            <div className="space-y-2 px-4">
              {[0, 1, 2].map(i => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No missing check-outs. Everything is up to date.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={allChecked}
                        onCheckedChange={v => setPicked(v === true ? new Set(rows.map(r => r.id)) : new Set())}
                        aria-label="Select all"
                      />
                    </TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Employee</TableHead>
                    <TableHead>Checked in</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Out time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(r => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Checkbox
                          checked={picked.has(r.id)}
                          onCheckedChange={() => toggle(r.id)}
                          aria-label="Select row"
                        />
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-medium">{dayLabel(r.date)}</TableCell>
                      <TableCell className="whitespace-nowrap">{empName(empMap.get(r.emp_id))}</TableCell>
                      <TableCell className="whitespace-nowrap">{inOf(r)}</TableCell>
                      <TableCell>
                        <Select
                          value={statusOf(r)}
                          onValueChange={v => setStatuses(p => ({ ...p, [r.id]: v as Status }))}
                        >
                          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="present">Present</SelectItem>
                            <SelectItem value="halfday">Half Day</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Input
                          type="time" className="w-28"
                          value={outTimes[r.id] ?? ''}
                          onChange={ev => setOutTimes(p => ({ ...p, [r.id]: ev.target.value }))}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};


// ═════════════════════════════════════════════════════════════════════════════
// REVIEW — late / early leave: half day eligible
//   3 working days in a row with a late arrival or early leave of 15+ minutes.
//   Only highlighted here. Nothing changes until the admin decides.
// ═════════════════════════════════════════════════════════════════════════════
const HalfDaySection: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onSaved: () => void;
}> = ({ employees, refreshKey, onSaved }) => {
  const { user } = useAuth();
  const [flags, setFlags] = useState<LateFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const empMap = useMemo(() => new Map(employees.map(e => [e.id, e] as [string, Emp])), [employees]);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('attendance_late_flags', {
      p_from: firstOfPreviousMonth(),
      p_to: istToday(),
    });
    if (error) {
      toast.error(error.message || 'Could not load the late / early review');
    } else {
      setFlags(
        ((data as LateFlag[]) ?? [])
          .filter(f => f.eligible && !f.reviewed)
          .sort((a, b) => b.att_date.localeCompare(a.att_date))
      );
      setPicked(new Set());
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const toggle = (id: string) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const act = async (list: LateFlag[], action: 'halfday' | 'dismiss') => {
    if (!user || busy || list.length === 0) return;
    const text =
      action === 'halfday'
        ? `Change ${list.length} day(s) to Half Day?`
        : `Dismiss ${list.length} day(s)? They will stay as they are.`;
    if (!window.confirm(text)) return;

    setBusy(true);
    const results = await Promise.all(
      list.map(f =>
        supabase
          .from('attendance')
          .update(
            action === 'halfday'
              ? {
                  status: 'halfday',
                  flag_reviewed: true,
                  marked_by: user.id,
                  remarks: appendNote(f.remarks, 'Half day: late / early leave on consecutive days (approved by admin)'),
                }
              : { flag_reviewed: true }
          )
          .eq('id', f.att_id)
      )
    );
    setBusy(false);
    const failed = results.filter(r => r.error).length;
    if (failed) toast.error(`${failed} record(s) could not be updated`);
    else toast.success(action === 'halfday' ? 'Changed to Half Day' : 'Dismissed');
    onSaved();
    await load();
  };

  const chosen = flags.filter(f => picked.has(f.att_id));

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>Late or early leave: half day eligible ({flags.length})</span>
          <span className="flex gap-2">
            <Button size="sm" disabled={busy || chosen.length === 0} onClick={() => act(chosen, 'halfday')}>
              Mark selected as Half Day
            </Button>
            <Button size="sm" variant="outline" disabled={busy || chosen.length === 0} onClick={() => act(chosen, 'dismiss')}>
              Dismiss selected
            </Button>
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 px-0 sm:px-6">
        <p className="px-4 text-xs text-muted-foreground sm:px-0">
          An employee who is present but arrives late or leaves early by the grace time or more, on several working days
          in a row, appears here on the last day of the run. Week offs and holidays do not break a run; an absence,
          leave, half day or an unmarked day does. Nothing is changed automatically.
        </p>
        {loading ? (
          <div className="space-y-2 px-4 sm:px-0">
            {[0, 1].map(i => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : flags.length === 0 ? (
          <p className="px-4 py-4 text-center text-sm text-muted-foreground sm:px-0">Nothing to review.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>Date</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>In</TableHead>
                  <TableHead>Out</TableHead>
                  <TableHead>Run</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flags.map(f => (
                  <TableRow key={f.att_id} className="bg-amber-50/70 dark:bg-amber-950/20">
                    <TableCell>
                      <Checkbox
                        checked={picked.has(f.att_id)}
                        onCheckedChange={() => toggle(f.att_id)}
                        aria-label="Select row"
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-medium">{dayLabel(f.att_date)}</TableCell>
                    <TableCell className="whitespace-nowrap">{empName(empMap.get(f.employee_id))}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {f.in_t ? fmt24(f.in_t) : '—'}
                      {f.late_minutes > 0 && <span className="ml-1 text-xs text-amber-700">(late {f.late_minutes}m)</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {f.out_t ? fmt24(f.out_t) : '—'}
                      {f.early_minutes > 0 && <span className="ml-1 text-xs text-amber-700">(early {f.early_minutes}m)</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">Day {f.streak} in a row</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button size="sm" className="mr-1" disabled={busy} onClick={() => act([f], 'halfday')}>
                        Half Day
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => act([f], 'dismiss')}>
                        Dismiss
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};


// ═════════════════════════════════════════════════════════════════════════════
// REVIEW — Sunday weekly off
//   Not earned when the employee is absent or on leave on BOTH the Saturday
//   before and the Monday after. Only highlighted: the admin removes it or keeps it.
// ═════════════════════════════════════════════════════════════════════════════
const WeekoffSection: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onSaved: () => void;
}> = ({ employees, refreshKey, onSaved }) => {
  const { user } = useAuth();
  const [flags, setFlags] = useState<WeekoffFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const empMap = useMemo(() => new Map(employees.map(e => [e.id, e] as [string, Emp])), [employees]);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('attendance_weekoff_flags', {
      p_from: firstOfPreviousMonth(),
      p_to: istToday(),
    });
    if (error) {
      toast.error(error.message || 'Could not load the weekly off review');
    } else {
      setFlags(((data as WeekoffFlag[]) ?? []).filter(f => !f.reviewed).sort((a, b) => b.att_date.localeCompare(a.att_date)));
      setPicked(new Set());
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const toggle = (id: string) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const act = async (list: WeekoffFlag[], action: 'remove' | 'keep') => {
    if (!user || busy || list.length === 0) return;
    const text =
      action === 'remove'
        ? `Remove the weekly off for ${list.length} Sunday(s)? They will be marked Absent.`
        : `Keep the weekly off for ${list.length} Sunday(s)?`;
    if (!window.confirm(text)) return;

    setBusy(true);
    const results = await Promise.all(
      list.map(f =>
        supabase
          .from('attendance')
          .update(
            action === 'remove'
              ? {
                  status: 'absent',
                  in_time: null,
                  out_time: null,
                  check_in_at: null,
                  check_out_at: null,
                  flag_reviewed: true,
                  marked_by: user.id,
                  remarks: appendNote(f.remarks, 'Weekly off removed: absent or on leave on both Saturday and Monday (approved by admin)'),
                }
              : { flag_reviewed: true }
          )
          .eq('id', f.att_id)
      )
    );
    setBusy(false);
    const failed = results.filter(r => r.error).length;
    if (failed) toast.error(`${failed} record(s) could not be updated`);
    else toast.success(action === 'remove' ? 'Weekly off removed' : 'Weekly off kept');
    onSaved();
    await load();
  };

  const chosen = flags.filter(f => picked.has(f.att_id));

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>Sunday weekly off not earned ({flags.length})</span>
          <span className="flex gap-2">
            <Button size="sm" disabled={busy || chosen.length === 0} onClick={() => act(chosen, 'remove')}>
              Remove weekly off
            </Button>
            <Button size="sm" variant="outline" disabled={busy || chosen.length === 0} onClick={() => act(chosen, 'keep')}>
              Keep weekly off
            </Button>
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 px-0 sm:px-6">
        <p className="px-4 text-xs text-muted-foreground sm:px-0">
          The Sunday weekly off is earned unless the employee is absent or on leave on both the Saturday before and the
          Monday after. If either day is Present or Half Day, the weekly off stays. These Sundays are marked Week Off
          now, which counts as a paid day, so the admin decides: remove it (the day becomes Absent) or keep it.
        </p>
        {loading ? (
          <div className="space-y-2 px-4 sm:px-0">
            {[0, 1].map(i => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : flags.length === 0 ? (
          <p className="px-4 py-4 text-center text-sm text-muted-foreground sm:px-0">Nothing to review.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>Sunday</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Saturday</TableHead>
                  <TableHead>Monday</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flags.map(f => (
                  <TableRow key={f.att_id} className="bg-red-50/60 dark:bg-red-950/20">
                    <TableCell>
                      <Checkbox
                        checked={picked.has(f.att_id)}
                        onCheckedChange={() => toggle(f.att_id)}
                        aria-label="Select row"
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-medium">{dayLabel(f.att_date)}</TableCell>
                    <TableCell className="whitespace-nowrap">{empName(empMap.get(f.employee_id))}</TableCell>
                    <TableCell><StatusBadge status={f.saturday_status as Status} /></TableCell>
                    <TableCell><StatusBadge status={f.monday_status as Status} /></TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button size="sm" className="mr-1" disabled={busy} onClick={() => act([f], 'remove')}>
                        Remove
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => act([f], 'keep')}>
                        Keep
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};


export const ReviewTab: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onSaved: () => void;
}> = ({ employees, refreshKey, onSaved }) => (
  <div className="space-y-6">
    <HalfDaySection employees={employees} refreshKey={refreshKey} onSaved={onSaved} />
    <WeekoffSection employees={employees} refreshKey={refreshKey} onSaved={onSaved} />
    <FixTab employees={employees} refreshKey={refreshKey} onSaved={onSaved} />
  </div>
);

