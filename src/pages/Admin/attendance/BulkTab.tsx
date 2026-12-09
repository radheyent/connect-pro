// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Loader2, Plus, Users, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { STATUSES, STATUS_META, istToday, empName, isActive, isTimed } from './helpers';
import type { BulkLine, Emp, Status } from './types';
import { Field } from './shared';

// ═════════════════════════════════════════════════════════════════════════════
// TAB 2 — Bulk mark (status and time per line, saved in one action)
// ═════════════════════════════════════════════════════════════════════════════
export const BulkTab: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onSaved: () => void;
  onSingle: () => void;
}> = ({ employees, refreshKey, onSaved, onSingle }) => {
  const { user } = useAuth();
  const [date, setDate] = useState(istToday());
  const [defStatus, setDefStatus] = useState<Status>('present');
  const [defIn, setDefIn] = useState('');
  const [defOut, setDefOut] = useState('');
  const [lines, setLines] = useState<Record<string, BulkLine>>({});
  const [existing, setExisting] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  const team = useMemo(
    () => employees.filter(e => isActive(e) && (!e.joining_date || e.joining_date <= date)),
    [employees, date]
  );

  // Who is already marked on the chosen date? (they cannot be overwritten here)
  useEffect(() => {
    let off = false;
    (async () => {
      if (!date) return;
      setLoading(true);
      const { data, error } = await supabase.from('attendance').select('emp_id').eq('date', date);
      if (off) return;
      setLoading(false);
      if (error) { toast.error(error.message); return; }
      const ex = new Set<string>(((data as Array<{ emp_id: string }>) ?? []).map(r => r.emp_id));
      setExisting(ex);
      setPicked(new Set(team.filter(e => !ex.has(e.id)).map(e => e.id)));
    })();
    return () => { off = true; };
  }, [date, team, refreshKey]);

  const lineOf = (id: string): BulkLine =>
    lines[id] ?? { status: defStatus, inT: defIn, outT: defOut, remarks: '' };

  const setLine = (id: string, patch: Partial<BulkLine>) =>
    setLines(prev => ({ ...prev, [id]: { ...lineOf(id), ...prev[id], ...patch } }));

  const applyToAll = () => {
    setLines(prev => {
      const next = { ...prev };
      team.forEach(e => {
        if (existing.has(e.id)) return;
        next[e.id] = {
          status: defStatus,
          inT: isTimed(defStatus) ? defIn : '',
          outT: isTimed(defStatus) ? defOut : '',
          remarks: prev[e.id]?.remarks ?? '',
        };
      });
      return next;
    });
  };

  const toggle = (id: string) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const selectable = team.filter(e => !existing.has(e.id));
  const allChecked = selectable.length > 0 && selectable.every(e => picked.has(e.id));

  const submit = async () => {
    if (!user) return;
    const chosen = selectable.filter(e => picked.has(e.id));
    if (chosen.length === 0) { toast.error('Select at least one employee'); return; }

    for (const e of chosen) {
      const l = lineOf(e.id);
      if (isTimed(l.status) && l.inT && l.outT && l.outT <= l.inT) {
        toast.error(`${empName(e)}: out time must be later than in time`);
        return;
      }
    }
    if (!window.confirm(`Save attendance for ${chosen.length} employee(s) on ${date}?`)) return;

    setSaving(true);
    try {
      const payload = chosen.map(e => {
        const l = lineOf(e.id);
        return {
          emp_id: e.id,
          date,
          status: l.status,
          in_time: isTimed(l.status) && l.inT ? l.inT : null,
          out_time: isTimed(l.status) && l.outT ? l.outT : null,
          remarks: l.remarks.trim() || null,
          source: 'admin',
          marked_by: user.id,
        };
      });
      const { data, error } = await supabase
        .from('attendance')
        .upsert(payload, { onConflict: 'emp_id,date', ignoreDuplicates: true })
        .select('id');
      if (error) throw new Error(error.message);
      const done = (data as unknown[] | null)?.length ?? 0;
      toast.success(`${done} attendance record(s) saved${done < chosen.length ? ` (${chosen.length - done} already existed)` : ''}`);
      setLines({});
      onSaved();
    } catch (e) {
      toast.error((e as Error).message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2"><Users className="h-4 w-4 text-blue-600" /> Bulk attendance</span>
            <Button size="sm" variant="outline" className="gap-1" onClick={onSingle}>
              <Plus className="h-3.5 w-3.5" /> Single entry
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Field label="Date">
              <Input type="date"  value={date} onChange={e => setDate(e.target.value)} />
            </Field>
            <Field label="Default status">
              <Select value={defStatus} onValueChange={v => setDefStatus(v as Status)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUSES.map(s => <SelectItem key={s} value={s}>{STATUS_META[s].label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Default in (optional)">
              <Input type="time"  value={defIn} onChange={e => setDefIn(e.target.value)} disabled={!isTimed(defStatus)} />
            </Field>
            <Field label="Default out (optional)">
              <Input type="time"  value={defOut} onChange={e => setDefOut(e.target.value)} disabled={!isTimed(defStatus)} />
            </Field>
            <div className="flex items-end">
              <Button variant="outline" className="w-full gap-1" onClick={applyToAll}>
                <Wand2 className="h-4 w-4" /> Apply to all rows
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Set the default once and press "Apply to all rows", then change any single row if needed. Everything is saved
            together with one button. Employees already marked on this date are not changed (use the Records tab).
            Times are optional; nothing is filled in automatically.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="px-0 pt-4 sm:px-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-0">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={allChecked}
                onCheckedChange={v => setPicked(v === true ? new Set(selectable.map(x => x.id)) : new Set())}
              />
              Select all ({picked.size} / {selectable.length})
            </label>
            <Button onClick={submit} disabled={saving || loading} className="gap-2">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save selected
            </Button>
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>Employee</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>In</TableHead>
                  <TableHead>Out</TableHead>
                  <TableHead>Remarks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {team.map(e => {
                  const done = existing.has(e.id);
                  const l = lineOf(e.id);
                  const timed = isTimed(l.status);
                  return (
                    <TableRow key={e.id} className={cn(done && 'opacity-50')}>
                      <TableCell>
                        <Checkbox
                          disabled={done}
                          checked={!done && picked.has(e.id)}
                          onCheckedChange={() => toggle(e.id)}
                          aria-label={`Select ${empName(e)}`}
                        />
                      </TableCell>
                      <TableCell>
                        <p className="font-medium">{empName(e)}</p>
                        <p className="text-xs text-muted-foreground">{done ? 'already marked' : (e.employee_code || '—')}</p>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={l.status}
                          disabled={done}
                          onValueChange={v => setLine(e.id, { status: v as Status })}
                        >
                          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {STATUSES.map(s => <SelectItem key={s} value={s}>{STATUS_META[s].label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Input
                          type="time" className="w-28"
                          value={timed ? l.inT : ''} disabled={done || !timed}
                          onChange={ev => setLine(e.id, { inT: ev.target.value })}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="time" className="w-28"
                          value={timed ? l.outT : ''} disabled={done || !timed}
                          onChange={ev => setLine(e.id, { outT: ev.target.value })}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          className="w-44" placeholder="Optional"
                          value={l.remarks} disabled={done}
                          onChange={ev => setLine(e.id, { remarks: ev.target.value })}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
                {team.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">No employees for this date.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

