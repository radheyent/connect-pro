import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { LogIn, LogOut, Clock, CalendarCheck, Loader2, Info, CalendarOff } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  DEFAULT_SETTINGS,
  clock12,
  fetchAttendanceSettingsDetailed,
  fmtMinutes,
  istNowHHMM,
  istToday,
  shiftDate,
  workedMinutes,
  type AttendanceSettings,
  type LateFlag,
} from '@/lib/attendanceRules';

interface TodayRow {
  id: string;
  date: string;
  status: string;
  in_time: string | null;
  out_time: string | null;
  check_in_at: string | null;
  check_out_at: string | null;
  remarks: string | null;
  source: string | null;
}

const COLUMNS = 'id,date,status,in_time,out_time,check_in_at,check_out_at,remarks,source';
const IST = 'Asia/Kolkata';

const STATUS_LABEL: Record<string, string> = {
  present: 'Present', absent: 'Absent', halfday: 'Half Day', leave: 'Leave', weekoff: 'Week Off', holiday: 'Holiday',
};
const STATUS_STYLE: Record<string, string> = {
  present: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  halfday: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  absent: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  leave: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  weekoff: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  holiday: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300',
};

const fmtIso = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST })
    : '—';

const fmtTyped = (t: string | null): string => (t ? clock12(t) : '—');

const dayLabel = (d: string): string =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', weekday: 'short' });

/**
 * Check In / Check Out for the logged-in employee.
 * Used on the Employee Dashboard and on the My Attendance page.
 *
 *  - Check-out before the "confirm" time (5:00 PM) asks "are you sure?".
 *  - Check-out before the half-day time (3:00 PM) turns the day into a Half Day (done by the database).
 *  - A gentle reminder is shown the day after the late / early streak set in
 *    the Attendance Rules (streak_days) is reached.
 *  - Apply Leave (Ricky, 28 Dec 2026 — NO new table): applying writes
 *    the day into the SAME attendance table as status 'absent' with
 *    source 'leave-pending'. Admin approve -> status 'leave'
 *    (source 'leave-approved'); reject or no decision -> the day
 *    stays Absent, exactly as Ricky asked.
 */
const AttendanceTodayCard: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const userId = user?.id;

  const [now, setNow] = useState<Date>(() => new Date());
  const todayStr = useMemo(() => istToday(), [now]); // eslint-disable-line react-hooks/exhaustive-deps

  const [settings, setSettings] = useState<AttendanceSettings>(DEFAULT_SETTINGS);
  // B-F49: true when the saved rules could not be read and the card is
  // running on the defaults — the employee must be told, not left guessing.
  const [settingsFromDefaults, setSettingsFromDefaults] = useState(false);
  const [today, setToday] = useState<TodayRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [missed, setMissed] = useState<string[]>([]);
  const [warnDate, setWarnDate] = useState<string | null>(null);
  const [acting, setActing] = useState<'in' | 'out' | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // B-F44: correction request (frontend-only — no backend table yet).
  const [correctOpen, setCorrectOpen] = useState(false);
  const [correctTime, setCorrectTime] = useState('');
  // Leave application (no new table — attendance row, source 'leave-pending')
  const [pendingLeaves, setPendingLeaves] = useState<TodayRow[]>([]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveDate, setLeaveDate] = useState('');
  const [leaveReason, setLeaveReason] = useState('Sick');
  const [leaveNote, setLeaveNote] = useState('');
  const [applyingLeave, setApplyingLeave] = useState(false);

  // Live clock
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let off = false;
    fetchAttendanceSettingsDetailed().then(({ settings: s, usedDefaults }) => {
      if (off) return;
      setSettings(s);
      setSettingsFromDefaults(usedDefaults);
    });
    return () => { off = true; };
  }, []);

  const load = useCallback(async () => {
    if (!userId) return;
    const t = istToday();
    const [todayRes, missedRes, flagRes, leaveRes] = await Promise.all([
      supabase.from('attendance').select(COLUMNS).eq('emp_id', userId).eq('date', t).maybeSingle(),
      supabase
        .from('attendance')
        .select('date')
        .eq('emp_id', userId)
        .not('check_in_at', 'is', null)
        .is('check_out_at', null)
        .lt('date', t)
        .order('date', { ascending: false })
        .limit(5),
      // Look back far enough to cover a full streak plus the week-offs /
      // holidays inside it (they do not break a run) — driven by the
      // streak length in the Attendance Rules, not a fixed number of days.
      supabase.rpc('attendance_late_flags', { p_from: shiftDate(t, -(settings.streak_days + 7)), p_to: shiftDate(t, -1) }),
      supabase
        .from('attendance')
        .select(COLUMNS)
        .eq('emp_id', userId)
        .eq('source', 'leave-pending')
        .order('date', { ascending: true })
        .limit(10),
    ]);

    if (todayRes.error) toast.error(todayRes.error.message || "Could not load today's attendance");
    else setToday((todayRes.data as TodayRow) ?? null);

    if (!leaveRes.error) setPendingLeaves((leaveRes.data as TodayRow[]) ?? []);

    if (!missedRes.error) {
      setMissed(((missedRes.data as Array<{ date: string }>) ?? []).map(r => r.date));
    }

    // Light reminder on the day after the late / early streak (set in Rules)
    if (!flagRes.error) {
      const rows = ((flagRes.data as LateFlag[]) ?? []).slice().sort((a, b) => b.att_date.localeCompare(a.att_date));
      const latest = rows[0];
      setWarnDate(latest && latest.eligible && latest.att_date >= shiftDate(t, -settings.streak_days) ? latest.att_date : null);
    }
    setLoading(false);
  }, [userId, settings.streak_days]);

  // Load at the start, and again when the India date changes while the app stays open
  useEffect(() => { load(); }, [load, todayStr]);

  const refresh = async () => {
    await load();
    onChanged?.();
  };

  const checkIn = async () => {
    if (acting) return;
    setActing('in');
    const { error } = await supabase.rpc('attendance_check_in');
    setActing(null);
    if (error) toast.error(error.message || 'Could not check in');
    else toast.success('Checked in ✅');
    await refresh();
  };

  const doCheckOut = async () => {
    setConfirmOpen(false);
    if (acting) return;
    setActing('out');
    const { data, error } = await supabase.rpc('attendance_check_out');
    setActing(null);
    if (error) {
      toast.error(error.message || 'Could not check out');
    } else if ((data as { status?: string } | null)?.status === 'halfday') {
      toast.warning(`You checked out before ${clock12(settings.halfday_before)}, so today is marked as a Half Day.`);
    } else {
      toast.success('Checked out ✅');
    }
    await refresh();
  };

  // ── Apply Leave ─────────────────────────────────────────────────────────
  // No new table: the application IS an attendance row —
  // status 'absent' + source 'leave-pending' + reason in remarks.
  // Admin approve flips it to 'leave'; reject / no decision leaves
  // it Absent. A day already Present / Half Day / Leave / Week Off /
  // Holiday (or checked in) cannot be applied for.
  const openLeave = () => {
    setLeaveDate(istToday());
    setLeaveReason('Sick');
    setLeaveNote('');
    setLeaveOpen(true);
  };

  const applyLeave = async () => {
    if (!userId || applyingLeave) return;
    if (!leaveDate) { toast.error('Leave ki date chunein'); return; }
    const t = istToday();
    if (leaveDate < shiftDate(t, -7) || leaveDate > shiftDate(t, 60)) {
      toast.error('Leave sirf pichhle 7 din se aane wale 60 din ke beech apply ho sakti hai');
      return;
    }
    setApplyingLeave(true);
    try {
      const { data: existing, error: readErr } = await supabase
        .from('attendance').select(COLUMNS)
        .eq('emp_id', userId).eq('date', leaveDate).maybeSingle();
      if (readErr) throw readErr;
      const ex = existing as TodayRow | null;
      if (ex && ex.source === 'leave-pending') {
        toast.info('Is date ki leave pehle se applied hai — admin approval pending hai');
        setLeaveOpen(false);
        return;
      }
      if (ex && (ex.check_in_at || ['present', 'halfday', 'leave', 'weekoff', 'holiday'].includes(ex.status))) {
        toast.error(`Is din ki attendance pehle se ${STATUS_LABEL[ex.status] ?? ex.status} hai — leave apply nahi ho sakti`);
        return;
      }
      const reasonText = leaveNote.trim() ? `${leaveReason} — ${leaveNote.trim()}` : leaveReason;
      const payload = {
        status: 'absent',
        source: 'leave-pending',
        remarks: `Leave applied: ${reasonText}`,
        marked_by: userId,
      };
      const { error } = ex
        ? await supabase.from('attendance').update(payload).eq('id', ex.id).eq('emp_id', userId)
        : await supabase.from('attendance').insert({ emp_id: userId, date: leaveDate, ...payload });
      if (error) throw error;
      toast.success('Leave applied ✅ Admin approve karega to Leave mark hogi, warna Absent rahegi');
      setLeaveOpen(false);
      await refresh();
    } catch (e: any) {
      toast.error(e?.message || 'Leave apply nahi ho payi — admin ko bata dein');
    } finally {
      setApplyingLeave(false);
    }
  };

  const cancelLeave = async (rowId: string) => {
    if (!userId) return;
    const { error } = await supabase
      .from('attendance').delete()
      .eq('id', rowId).eq('emp_id', userId).eq('source', 'leave-pending');
    if (error) toast.error(error.message || 'Leave cancel nahi ho payi — admin ko bata dein');
    else toast.success('Leave application cancel ho gayi');
    await refresh();
  };

  const requestCheckOut = () => {
    if (acting) return;
    // Before the usual closing time, ask first. After it, check out straight away.
    if (istNowHHMM() < settings.confirm_before) setConfirmOpen(true);
    else void doCheckOut();
  };

  // ── Missed check-out correction request (B-F44, frontend-only) ──────────
  // The banner used to be a dead end ("tell your admin"). Now the employee
  // can open a prefilled note, add their actual out time, and copy the
  // message to send to the admin (e.g. on WhatsApp). Nothing is saved in
  // the app — a correction-request record would need a backend table
  // (pending Ricky's decision), so the note is the fix for now.
  const missedLabel = missed.map(dayLabel).join(', ');
  const correctionMessage =
    `Hi, I missed check-out on ${missedLabel}. ` +
    `My actual out time was ${correctTime ? clock12(correctTime) : '(not sure)'}. ` +
    `Please add the correct out time. Thanks${profile?.name ? ` — ${profile.name}` : ''}`;
  const copyCorrection = async () => {
    try {
      await navigator.clipboard.writeText(correctionMessage);
      toast.success('Message copied — send it to your admin');
    } catch {
      toast.error('Could not copy — please type the message manually');
    }
  };

  // ── What is shown ─────────────────────────────────────────────────────────
  const state: 'none' | 'open' | 'done' | 'admin' = !today
    ? 'none'
    : !today.check_in_at
      ? 'admin'
      : !today.check_out_at && (today.status === 'present' || today.status === 'halfday')
        ? 'open'
        : today.check_out_at
          ? 'done'
          : 'admin';
  const row = today as TodayRow; // only used where state !== 'none'

  const elapsed =
    state === 'open' && row.check_in_at
      ? Math.max(0, Math.floor((now.getTime() - new Date(row.check_in_at).getTime()) / 60000))
      : null;

  const clock = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST });
  const heading = new Date(`${todayStr}T00:00:00`).toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });

  const inLabel = (r: TodayRow) => (r.check_in_at ? fmtIso(r.check_in_at) : fmtTyped(r.in_time));
  const outLabel = (r: TodayRow) => (r.check_out_at ? fmtIso(r.check_out_at) : fmtTyped(r.out_time));

  const beforeHalfDay = istNowHHMM() < settings.halfday_before;

  return (
    <div className="space-y-3">
      {settingsFromDefaults && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          Using default shift settings (10:00–18:00, 15 min grace) — the saved attendance rules could not be loaded.
          Please tell your admin.
        </div>
      )}
      {missed.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          <div className="flex items-start gap-3">
            <p className="flex-1">
              You did not check out on {missedLabel}. Please tell your admin so the correct out time can
              be added.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0 border-amber-400 bg-white text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900"
              onClick={() => { setCorrectTime(''); setCorrectOpen(true); }}
            >
              Request correction
            </Button>
          </div>
        </div>
      )}

      {warnDate && (
        <div className="flex gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Friendly reminder: you arrived late or left early on your last {settings.streak_days} working days. Please
            try to follow the shift timing ({clock12(settings.shift_start)} – {clock12(settings.shift_end)}). If this
            continues, your admin may mark a half day.
          </p>
        </div>
      )}

      <Card className="overflow-hidden">
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base sm:text-lg">
            <span className="flex items-center gap-2">
              <CalendarCheck className="h-5 w-5 text-blue-600" />
              Today's Attendance
            </span>
            <span className="flex items-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400">
              <Clock className="h-4 w-4" />
              {clock}
            </span>
          </CardTitle>
          <p className="text-sm text-slate-500 dark:text-slate-400">{heading}</p>
        </CardHeader>

        <CardContent>
          {loading ? (
            <Skeleton className="h-20 w-full rounded-xl" />
          ) : state === 'none' ? (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold">You have not checked in yet</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Press Check In when you start work. The time is recorded automatically. Shift:{' '}
                  {clock12(settings.shift_start)} – {clock12(settings.shift_end)}.
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <Button
                  onClick={checkIn}
                  disabled={!!acting}
                  className="h-12 w-full gap-2 bg-green-600 px-6 text-base text-white hover:bg-green-700 sm:w-auto"
                >
                  {acting === 'in' ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
                  Check In
                </Button>
                <Button
                  onClick={openLeave}
                  variant="outline"
                  className="h-12 w-full gap-2 border-blue-300 px-6 text-base text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950/40 sm:w-auto"
                >
                  <CalendarOff className="h-5 w-5" />
                  Apply Leave
                </Button>
              </div>
            </div>
          ) : state === 'open' ? (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS_STYLE[row.status])}>
                  {STATUS_LABEL[row.status] ?? row.status}
                </span>
                <p className="text-sm">
                  Checked in at <span className="font-semibold">{inLabel(row)}</span>
                  {elapsed !== null && (
                    <>
                      {'  •  '}Working time so far: <span className="font-semibold">{fmtMinutes(elapsed)}</span>
                    </>
                  )}
                </p>
                <p className="text-sm text-slate-500 dark:text-slate-400">Press Check Out when you finish work.</p>
              </div>
              <Button
                onClick={requestCheckOut}
                disabled={!!acting}
                className="h-12 w-full gap-2 bg-orange-600 px-6 text-base text-white hover:bg-orange-700 sm:w-auto"
              >
                {acting === 'out' ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogOut className="h-5 w-5" />}
                Check Out
              </Button>
            </div>
          ) : state === 'done' ? (
            <div className="space-y-1">
              <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS_STYLE[row.status])}>
                {STATUS_LABEL[row.status] ?? row.status}
              </span>
              <p className="text-sm">
                Checked in <span className="font-semibold">{inLabel(row)}</span>
                {'  •  '}Checked out <span className="font-semibold">{outLabel(row)}</span>
                {'  •  '}Worked <span className="font-semibold">{fmtMinutes(workedMinutes(row))}</span>
              </p>
              {row.status === 'halfday' ? (
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  Checked out before {clock12(settings.halfday_before)}, so today is counted as a Half Day.
                </p>
              ) : (
                <p className="text-sm text-green-700 dark:text-green-400">Your day is complete. ✅</p>
              )}
            </div>
          ) : row.source === 'leave-pending' ? (
            <div className="space-y-1">
              <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                Leave Applied — Approval Pending
              </span>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {row.remarks ? `${row.remarks}. ` : ''}
                Admin approve karega to aaj <strong>Leave</strong> mark hogi, warna <strong>Absent</strong> rahegi.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS_STYLE[row.status])}>
                  {STATUS_LABEL[row.status] ?? row.status}
                </span>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  This attendance was marked by the admin.{row.remarks ? ` Remarks: ${row.remarks}` : ''}
                </p>
              </div>
              {row.status === 'absent' && (
                <Button
                  onClick={openLeave}
                  variant="outline"
                  className="h-11 w-full gap-2 border-blue-300 px-5 text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950/40 sm:w-auto"
                >
                  <CalendarOff className="h-5 w-5" />
                  Apply Leave
                </Button>
              )}
            </div>
          )}

          {/* Apply leave for another day + pending applications */}
          {state !== 'none' && row.source !== 'leave-pending' && (
            <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
              <Button size="sm" variant="ghost" onClick={openLeave}
                className="gap-1.5 text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40">
                <CalendarOff className="h-4 w-4" /> Apply Leave (aane wale din ke liye)
              </Button>
            </div>
          )}
          {pendingLeaves.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Meri Leave Applications — Approval Pending
              </p>
              {pendingLeaves.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="font-semibold">{dayLabel(l.date)}</span>
                  <span className="text-slate-500 dark:text-slate-400">{l.remarks?.replace('Leave applied: ', '') || 'Leave'}</span>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                    Pending — abhi Absent count hoga
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => cancelLeave(l.id)}
                    className="h-7 px-2 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40">
                    Cancel
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Check out now?</DialogTitle>
            <DialogDescription>
              It is {clock12(istNowHHMM())}, before the usual closing time of {clock12(settings.confirm_before)}. Are you
              sure you want to check out?
              {beforeHalfDay && (
                <>
                  {' '}
                  <strong>
                    Checking out before {clock12(settings.halfday_before)} will mark today as a Half Day.
                  </strong>
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              No, stay checked in
            </Button>
            <Button className="bg-orange-600 text-white hover:bg-orange-700" onClick={doCheckOut}>
              Yes, check out
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Apply Leave — writes an attendance row (absent + leave-pending) */}
      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Apply Leave</DialogTitle>
            <DialogDescription>
              Jis din leave par hain, us din ke liye apply karein. Admin approve
              karega to woh din <strong>Leave</strong> mark hoga — approve nahi
              hua to <strong>Absent</strong> rahega.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Leave ki date</label>
              <Input type="date" value={leaveDate}
                min={shiftDate(todayStr, -7)} max={shiftDate(todayStr, 60)}
                onChange={e => setLeaveDate(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Reason</label>
              <div className="flex flex-wrap items-center gap-1.5">
                {['Sick', 'Personal', 'Family', 'Other'].map((r) => (
                  <button key={r} type="button" onClick={() => setLeaveReason(r)} aria-pressed={leaveReason === r}
                    className={`h-8 px-3 rounded-full text-xs font-semibold transition-colors ${leaveReason === r
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'}`}>
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Note (optional)</label>
              <Input placeholder="e.g. Bukhaar hai, doctor ke paas jana hai"
                value={leaveNote} onChange={e => setLeaveNote(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setLeaveOpen(false)}>Cancel</Button>
            <Button onClick={applyLeave} disabled={applyingLeave} className="bg-blue-600 text-white hover:bg-blue-700">
              {applyingLeave ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarOff className="h-4 w-4" />}
              Apply Leave
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Missed check-out correction request (B-F44 — frontend-only) */}
      <Dialog open={correctOpen} onOpenChange={setCorrectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request check-out correction</DialogTitle>
            <DialogDescription>
              Missed check-out on {missedLabel}. Add your actual out time if you
              remember it, copy the message, and send it to your admin.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">
                My actual out time (optional)
              </label>
              <Input type="time" value={correctTime} onChange={e => setCorrectTime(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">
                Message to admin
              </label>
              <Textarea readOnly rows={4} value={correctionMessage} />
            </div>
            <p className="text-xs text-slate-500">
              This note is not saved in the app — a correction-request record
              would need a backend table. Copy it and send it to your admin.
            </p>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => { setCorrectOpen(false); navigate('/employee/attendance'); }}>
              View My Attendance
            </Button>
            <Button onClick={copyCorrection}>Copy message</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AttendanceTodayCard;
