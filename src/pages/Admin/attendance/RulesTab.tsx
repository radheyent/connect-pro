// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_SETTINGS, fetchAttendanceSettingsDetailed, type AttendanceSettings } from '@/lib/attendanceRules';
import { Field } from './shared';

// ═════════════════════════════════════════════════════════════════════════════
// RULES — editable times and numbers
// ═════════════════════════════════════════════════════════════════════════════
export const RulesTab: React.FC = () => {
  const { user } = useAuth();
  const [form, setForm] = useState<AttendanceSettings>(DEFAULT_SETTINGS);
  const [original, setOriginal] = useState<AttendanceSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // B-F49: true when the saved rules could not be read and the form is
  // showing the defaults — the admin must be told, not left guessing.
  const [usedDefaults, setUsedDefaults] = useState(false);

  useEffect(() => {
    let off = false;
    fetchAttendanceSettingsDetailed().then(({ settings, usedDefaults: d }) => {
      if (off) return;
      setForm(settings);
      setOriginal(settings);
      setUsedDefaults(d);
      setLoading(false);
    });
    return () => { off = true; };
  }, []);

  const set = (patch: Partial<AttendanceSettings>) => setForm(prev => ({ ...prev, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(original);

  const save = async () => {
    if (!user) return;
    if (form.shift_end <= form.shift_start) { toast.error('The shift end must be later than the shift start'); return; }
    if (form.halfday_before < form.shift_start || form.halfday_before > form.shift_end) {
      toast.error('The half-day time must be inside the shift'); return;
    }
    if (!Number.isFinite(form.grace_minutes) || form.grace_minutes < 0 || form.grace_minutes > 180) {
      toast.error('Grace minutes must be between 0 and 180'); return;
    }
    if (!Number.isFinite(form.streak_days) || form.streak_days < 2 || form.streak_days > 10) {
      toast.error('Days in a row must be between 2 and 10'); return;
    }
    if (form.bonus_max_leave_days !== 0 && form.bonus_max_leave_days !== 1) {
      toast.error('Bonus leaves allowed must be 0 or 1'); return;
    }
    setSaving(true);
    // The bonus allowance lives in its own column (bonus-max-leave-days.sql).
    // Save the main rules without it, then save the allowance separately:
    // until that SQL is run the column does not exist, and the whole save
    // must not fail because of it.
    const { bonus_max_leave_days, ...rest } = form;
    const { error } = await supabase.from('attendance_settings').upsert(
      { id: 1, ...rest, updated_at: new Date().toISOString(), updated_by: user.id },
      { onConflict: 'id' }
    );
    if (error) {
      setSaving(false);
      toast.error(error.message || 'Could not save the rules');
      return;
    }
    const { error: bonusError } = await supabase
      .from('attendance_settings')
      .update({ bonus_max_leave_days })
      .eq('id', 1);
    setSaving(false);
    if (bonusError) {
      // Main rules saved; only the bonus allowance could not be stored yet.
      // Keep the Save button enabled so the admin can retry after the SQL runs.
      setOriginal({ ...form, bonus_max_leave_days: 0 });
      toast.success('Rules saved. They apply to everyone straight away.');
      toast.info('Bonus leave setting not saved yet — run bonus-max-leave-days.sql first; until then the bonus stays strict 100%.');
      return;
    }
    toast.success('Rules saved. They apply to everyone straight away.');
    setOriginal(form);
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Attendance rules</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <>
            {usedDefaults && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                The saved rules could not be loaded — showing default shift settings (10:00–18:00, 15 min grace).
                Check the connection and reload the page before changing anything.
              </p>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Shift start">
                <Input type="time"  value={form.shift_start} onChange={e => set({ shift_start: e.target.value })} />
              </Field>
              <Field label="Shift end">
                <Input type="time"  value={form.shift_end} onChange={e => set({ shift_end: e.target.value })} />
              </Field>
              <Field label="Grace minutes (late arrival / early leave)">
                <Input
                  type="number" min={0} max={180} 
                  value={form.grace_minutes} onChange={e => set({ grace_minutes: Number(e.target.value) })}
                />
              </Field>
              <Field label="Check-out before this time becomes a Half Day">
                <Input type="time"  value={form.halfday_before} onChange={e => set({ halfday_before: e.target.value })} />
              </Field>
              <Field label="Ask for confirmation when checking out before">
                <Input type="time"  value={form.confirm_before} onChange={e => set({ confirm_before: e.target.value })} />
              </Field>
              <Field label="Late / early days in a row before the admin is alerted">
                <Input
                  type="number" min={2} max={10} 
                  value={form.streak_days} onChange={e => set({ streak_days: Number(e.target.value) })}
                />
              </Field>
              <Field label="Bonus: leaves allowed in a month (0 = strict 100% attendance, 1 = 1 leave allowed)">
                <Input
                  type="number" min={0} max={1}
                  value={form.bonus_max_leave_days}
                  onChange={e => set({ bonus_max_leave_days: e.target.value === '' ? 0 : Math.max(0, Math.min(1, Number(e.target.value) || 0)) })}
                />
              </Field>
            </div>

            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={form.weekly_off_rule}
                onCheckedChange={v => set({ weekly_off_rule: v === true })}
              />
              Sunday weekly-off check (no weekly off when absent or on leave on both Saturday and Monday)
            </label>

            <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              <li>Late means checking in at least the grace minutes after the shift start. Leaving early means checking out at least the grace minutes before the shift end.</li>
              <li>Checking out before the half-day time changes the day to Half Day automatically. The admin can change it back in Records.</li>
              <li>Late / early days and weekly offs are only highlighted for the admin. They are never changed automatically.</li>
              <li>Bonus needs 100% attendance for the month (every working day Present). Set "leaves allowed" to 1 to let the admin allow 1 leave; 0 means strict 100%.</li>
            </ul>

            <Button onClick={save} disabled={saving || !dirty} className="gap-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save rules
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
};

