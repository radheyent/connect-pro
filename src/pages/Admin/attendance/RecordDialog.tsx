// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  STATUSES, STATUS_META, timeInputOf, hhmmToIso, istToday, isTimed, empName, isActive,
} from './helpers';
import type { DialogState, Emp, Status } from './types';
import { Field } from './shared';

// ═════════════════════════════════════════════════════════════════════════════
// Single mark / edit dialog
// ═════════════════════════════════════════════════════════════════════════════
export const RecordDialog: React.FC<{
  state: DialogState | null;
  employees: Emp[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ state, employees, onClose, onSaved }) => {
  const { user } = useAuth();
  const editing = !!state?.row;

  const [empId, setEmpId] = useState('');
  const [date, setDate] = useState('');
  const [status, setStatus] = useState<Status>('present');
  const [inT, setInT] = useState('');
  const [outT, setOutT] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  // Fill the form each time the dialog opens
  useEffect(() => {
    if (!state) return;
    const t = timeInputOf(state.row);
    setEmpId(state.row?.emp_id ?? state.empId ?? '');
    setDate(state.row?.date ?? state.date ?? istToday());
    setStatus(state.row?.status ?? 'present');
    setInT(t.inT);
    setOutT(t.outT);
    setRemarks(state.row?.remarks ?? '');
  }, [state]);

  const timed = isTimed(status);
  const options = useMemo(
    () => employees.filter(e => isActive(e) || e.id === empId),
    [employees, empId]
  );

  const save = async () => {
    if (!user) return;
    if (!empId) { toast.error('Select an employee'); return; }
    if (!date) { toast.error('Select a date'); return; }
    if (timed && inT && outT && outT <= inT) {
      toast.error('Out time must be later than in time');
      return;
    }
    setSaving(true);
    try {
      const inVal = timed && inT ? inT : null;
      const outVal = timed && outT ? outT : null;

      if (editing && state?.row) {
        const hadSelf = !!state.row.check_in_at;
        const patch: Record<string, unknown> = {
          status,
          in_time: inVal,
          out_time: outVal,
          remarks: remarks.trim() || null,
          marked_by: user.id,
        };
        // Keep the real timestamps in step with the edited times
        if (hadSelf || state.row.check_out_at) {
          patch.check_in_at = inVal ? hhmmToIso(date, inVal) : null;
          patch.check_out_at = outVal ? hhmmToIso(date, outVal) : null;
        }
        const { error } = await supabase.from('attendance').update(patch).eq('id', state.row.id);
        if (error) throw new Error(error.message);
        toast.success('Attendance updated');
      } else {
        const { error } = await supabase.from('attendance').insert({
          emp_id: empId,
          date,
          status,
          in_time: inVal,
          out_time: outVal,
          remarks: remarks.trim() || null,
          source: 'admin',
          marked_by: user.id,
        });
        if (error) {
          if ((error as { code?: string }).code === '23505') {
            throw new Error('A record already exists for this date. Use the Records tab to edit it.');
          }
          throw new Error(error.message);
        }
        toast.success('Attendance marked');
      }
      onSaved();
      onClose();
    } catch (e) {
      toast.error((e as Error).message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!state} onOpenChange={v => { if (!v && !saving) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit attendance' : 'Mark attendance'}</DialogTitle>
          <DialogDescription>
            {editing ? "Change this day's record." : 'Mark attendance for any employee on any date.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <Field label="Employee">
            <Select value={empId} onValueChange={setEmpId} disabled={editing}>
              <SelectTrigger className="w-full"><SelectValue placeholder="— Select —" /></SelectTrigger>
              <SelectContent>
                {options.map(e => (
                  <SelectItem key={e.id} value={e.id}>
                    {empName(e)}{e.employee_code ? ` (${e.employee_code})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label="Date">
            <Input type="date"  value={date} onChange={e => setDate(e.target.value)} disabled={editing} />
          </Field>

          <Field label="Status">
            <Select value={status} onValueChange={v => setStatus(v as Status)}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map(s => <SelectItem key={s} value={s}>{STATUS_META[s].label}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>

          {timed && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="In time (optional)">
                <Input type="time"  value={inT} onChange={e => setInT(e.target.value)} />
              </Field>
              <Field label="Out time (optional)">
                <Input type="time"  value={outT} onChange={e => setOutT(e.target.value)} />
              </Field>
            </div>
          )}

          <Field label="Remarks">
            <Textarea
              rows={2}
              value={remarks}
              onChange={e => setRemarks(e.target.value)}
              placeholder="Optional"
            />
          </Field>

          <Button className="w-full gap-2" onClick={save} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {editing ? 'Update' : 'Mark'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

