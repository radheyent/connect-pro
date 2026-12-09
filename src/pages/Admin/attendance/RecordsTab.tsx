// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  COLS, dayLabel, empName, fetchAll, inOf, isActive, istToday, outOf, shortDay,
} from './helpers';
import type { AttRow, DialogState, Emp } from './types';
import { Field, FlagBadges, isHot, StatusBadge, useFlags } from './shared';

// ═════════════════════════════════════════════════════════════════════════════
// TAB 4 — Records (filter, edit, delete)
// ═════════════════════════════════════════════════════════════════════════════
export const RecordsTab: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onOpen: (s: DialogState) => void;
  onChanged: () => void;
}> = ({ employees, refreshKey, onOpen, onChanged }) => {
  const [empFilter, setEmpFilter] = useState('');
  const [from, setFrom] = useState(() => `${istToday().slice(0, 7)}-01`);
  const [to, setTo] = useState(istToday());
  const { late, weekoff } = useFlags(from, to, refreshKey);
  const [rows, setRows] = useState<AttRow[]>([]);
  const [loading, setLoading] = useState(true);
  const req = useRef(0);

  const empMap = useMemo(() => new Map(employees.map(e => [e.id, e] as [string, Emp])), [employees]);

  const load = useCallback(async () => {
    const id = ++req.current;
    setLoading(true);
    try {
      const data = await fetchAll<AttRow>((f, t) => {
        let q = supabase.from('attendance').select(COLS).order('date', { ascending: false }).range(f, t);
        if (empFilter) q = q.eq('emp_id', empFilter);
        if (from) q = q.gte('date', from);
        if (to) q = q.lte('date', to);
        return q;
      });
      if (id === req.current) setRows(data);
    } catch (e) {
      if (id === req.current) toast.error((e as Error).message || 'Could not load records');
    } finally {
      if (id === req.current) setLoading(false);
    }
  }, [empFilter, from, to]);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Delete confirm (B-F40) — replaces the native window.confirm
  const [deleteTarget, setDeleteTarget] = useState<AttRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from('attendance').delete().eq('id', deleteTarget.id);
    setDeleting(false);
    if (error) { toast.error(error.message); return; }
    toast.success('Record deleted');
    setDeleteTarget(null);
    onChanged();
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 pt-4 sm:grid-cols-3">
          <Field label="Employee">
            <Select value={empFilter} onValueChange={setEmpFilter}>
              <SelectTrigger className="w-full"><SelectValue placeholder="All employees" /></SelectTrigger>
              <SelectContent>
                {employees.map(e => <SelectItem key={e.id} value={e.id}>{empName(e)}{isActive(e) ? '' : ' (inactive)'}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="From">
            <Input type="date"  value={from} onChange={e => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date"  value={to} onChange={e => setTo(e.target.value)} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="px-0 pt-4 sm:px-6">
          <p className="mb-2 px-4 text-xs text-muted-foreground sm:px-0">{loading ? 'Loading…' : `${rows.length} records`}</p>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>In</TableHead>
                  <TableHead>Out</TableHead>
                  <TableHead>Remarks</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && !loading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">No records found.</TableCell>
                  </TableRow>
                ) : (
                  rows.map(r => (
                    <TableRow
                      key={r.id}
                      className={cn(isHot(late.get(r.id), weekoff.get(r.id)) && 'bg-amber-50/70 dark:bg-amber-950/20')}
                    >
                      <TableCell className="whitespace-nowrap font-medium">{dayLabel(r.date)}</TableCell>
                      <TableCell className="whitespace-nowrap">{empName(empMap.get(r.emp_id))}</TableCell>
                      <TableCell>
                        <StatusBadge status={r.status} />
                        <FlagBadges late={late.get(r.id)} weekoff={weekoff.get(r.id)} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{inOf(r)}</TableCell>
                      <TableCell className="whitespace-nowrap">{outOf(r)}</TableCell>
                      <TableCell className="max-w-[200px] truncate text-muted-foreground">{r.remarks || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <Button size="sm" variant="outline" className="mr-1 gap-1" onClick={() => onOpen({ row: r })} aria-label="Edit record">
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="sm" variant="outline" className="gap-1 text-red-600" onClick={() => setDeleteTarget(r)} aria-label="Delete record">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Delete record confirm (B-F40) */}
      <Dialog open={!!deleteTarget} onOpenChange={(v) => { if (!v && !deleting) setDeleteTarget(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="h-5 w-5" /> Delete attendance record
            </DialogTitle>
            <DialogDescription>
              Delete {deleteTarget ? empName(empMap.get(deleteTarget.emp_id)) : ''}&rsquo;s record for {deleteTarget ? shortDay(deleteTarget.date) : ''}?
              This permanently deletes the attendance record for that day. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700" onClick={remove} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Yes, Delete Record'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

