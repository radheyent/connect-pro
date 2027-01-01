// Leave Requests tab — leave_requests table (leave-requests.sql).
//
// Employee applies -> pending row here. Admin decision:
//   Approve -> attendance status 'leave'
//   Reject  -> attendance status 'absent'
//   source hamesha 'admin' — DB check constraint sirf
//   'self' / 'admin' / 'import' allow karta hai (1 Jan 2027:
//   'leave-approved'/'leave-rejected' par Reject error aaya tha).
//   Approve/Reject ki pehchan remarks mein rehti hai.
//   No decision by the day after next -> auto-rejected as Absent
//   when this tab loads (Ricky: approve ho to Leave, warna Absent).
import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CalendarOff, Check, X, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { empName, istToday } from './helpers';
import { shiftDate } from '@/lib/attendanceRules';
import type { Emp } from './types';

interface LeaveRequest {
  id: string;
  emp_id: string;
  leave_date: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected';
  applied_at: string;
  decision_remarks: string | null;
}

const COLS = 'id,emp_id,leave_date,reason,status,applied_at,decision_remarks';

const dayLabel = (d: string): string =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', {
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
  });

export const LeaveTab: React.FC<{
  employees: Emp[];
  refreshKey: number;
  onSaved: () => void;
}> = ({ employees, refreshKey, onSaved }) => {
  const { user } = useAuth();
  const [pending, setPending] = useState<LeaveRequest[]>([]);
  const [decided, setDecided] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<string | null>(null);
  const [setupMissing, setSetupMissing] = useState(false);

  const nameOf = useCallback((empId: string): string => {
    const e = employees.find((x) => x.id === empId);
    return e ? `${empName(e)}${e.employee_code ? ` (${e.employee_code})` : ''}` : 'Unknown employee';
  }, [employees]);

  /** Attendance row likho (admin) + request par decision stamp karo. */
  const decideRow = useCallback(async (
    req: LeaveRequest,
    approve: boolean,
    auto = false,
  ): Promise<boolean> => {
    if (!user) return false;
    const reason = req.reason || '';
    const { error: attErr } = await supabase
      .from('attendance')
      .upsert({
        emp_id: req.emp_id,
        date: req.leave_date,
        status: approve ? 'leave' : 'absent',
        in_time: null,
        out_time: null,
        remarks: approve
          ? `Leave approved${reason ? `: ${reason}` : ''}`
          : `Leave ${auto ? 'not approved in time' : 'rejected'}${reason ? `: ${reason}` : ''} — Absent`,
        source: 'admin',
        marked_by: user.id,
      }, { onConflict: 'emp_id,date' });
    if (attErr) {
      toast.error(attErr.message || 'Could not save attendance');
      return false;
    }
    const { error: reqErr } = await supabase
      .from('leave_requests')
      .update({
        status: approve ? 'approved' : 'rejected',
        decided_by: user.id,
        decided_at: new Date().toISOString(),
        decision_remarks: auto ? 'No decision in time — marked Absent' : null,
      })
      .eq('id', req.id)
      .eq('status', 'pending');
    if (reqErr) {
      toast.error(reqErr.message || 'Could not save the decision');
      return false;
    }
    return true;
  }, [user]);

  const load = useCallback(async () => {
    setLoading(true);
    const [pendingRes, decidedRes] = await Promise.all([
      supabase.from('leave_requests').select(COLS)
        .eq('status', 'pending')
        .order('leave_date', { ascending: true }),
      supabase.from('leave_requests').select(COLS)
        .in('status', ['approved', 'rejected'])
        .order('leave_date', { ascending: false })
        .limit(20),
    ]);
    if (pendingRes.error) {
      // Table abhi bani nahi (leave-requests.sql nahi chala)
      setSetupMissing(true);
      setPending([]);
      setDecided([]);
      setLoading(false);
      return;
    }
    setSetupMissing(false);
    let rows = (pendingRes.data as LeaveRequest[]) ?? [];

    // Bina decision ke din nikal gaya (leave date ke 2 din baad)
    // -> Absent process. Admin ko agle din tak ka time milta hai.
    const cutoff = shiftDate(istToday(), -2);
    const overdue = rows.filter((r) => r.leave_date <= cutoff);
    if (overdue.length > 0) {
      let done = 0;
      for (const req of overdue) {
        if (await decideRow(req, false, true)) done += 1;
      }
      if (done > 0) {
        toast.info(`${done} old leave request(s) marked Absent — no decision was made`);
        rows = rows.filter((r) => r.leave_date > cutoff);
        onSaved();
        const fresh = await supabase.from('leave_requests').select(COLS)
          .in('status', ['approved', 'rejected'])
          .order('leave_date', { ascending: false })
          .limit(20);
        if (!fresh.error) setDecided((fresh.data as LeaveRequest[]) ?? []);
      }
    }
    setPending(rows);
    if (overdue.length === 0 && !decidedRes.error) {
      setDecided((decidedRes.data as LeaveRequest[]) ?? []);
    }
    setLoading(false);
  }, [decideRow, onSaved]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const decide = async (req: LeaveRequest, approve: boolean) => {
    if (actingId) return;
    const who = nameOf(req.emp_id);
    if (!window.confirm(
      approve
        ? `${who} — approve leave for ${dayLabel(req.leave_date)}? The day will be marked Leave.`
        : `${who} — reject leave for ${dayLabel(req.leave_date)}? The day will be marked Absent.`
    )) return;
    setActingId(req.id);
    const ok = await decideRow(req, approve);
    setActingId(null);
    if (!ok) return;
    toast.success(approve
      ? `${who} — ${dayLabel(req.leave_date)} marked Leave ✅`
      : `${who} — ${dayLabel(req.leave_date)} marked Absent`);
    await load();
    onSaved();
  };

  return (
    <div className="space-y-3">
      <Card className="py-0 gap-0">
        <CardHeader className="px-3 pt-2.5 pb-1.5">
          <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
            <CalendarOff className="h-4 w-4 text-blue-600" /> Leave Requests
            {pending.length > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                {pending.length} pending
              </span>
            )}
            <Button size="sm" variant="outline" className="ml-auto h-8 gap-1" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </CardTitle>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            <strong>Approve = Leave</strong>, <strong>Reject = Absent</strong>.
            If no decision is made, it is marked Absent automatically 2 days after the leave date.
          </p>
        </CardHeader>
        <CardContent className="px-3 pb-2.5 pt-0">
          {loading ? (
            <div className="space-y-2">
              {[0, 1].map((i) => <Skeleton key={i} className="h-12 w-full rounded-xl" />)}
            </div>
          ) : setupMissing ? (
            <p className="py-3 text-sm text-amber-700 dark:text-amber-400">
              The leave table is not set up yet — run
              <strong> leave-requests.sql</strong> in Supabase (Calling project). After that, employees
              will be able to apply for leave.
            </p>
          ) : pending.length === 0 ? (
            <p className="py-3 text-sm text-slate-500 dark:text-slate-400">
              No leave requests are pending. ✅
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pending.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                  <div className="min-w-[180px] flex-1">
                    <p className="text-sm font-semibold">{nameOf(r.emp_id)}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {dayLabel(r.leave_date)}{r.reason ? ` · ${r.reason}` : ''}
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                    Pending
                  </span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" disabled={!!actingId} onClick={() => decide(r, true)}
                      className="h-9 gap-1 bg-green-600 px-4 text-white hover:bg-green-700">
                      <Check className="h-4 w-4" /> Approve — Leave
                    </Button>
                    <Button size="sm" variant="outline" disabled={!!actingId} onClick={() => decide(r, false)}
                      className="h-9 gap-1 border-red-300 px-4 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950/40">
                      <X className="h-4 w-4" /> Reject — Absent
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {decided.length > 0 && (
        <Card className="py-0 gap-0">
          <CardHeader className="px-3 pt-2.5 pb-1.5">
            <CardTitle className="text-sm">Recent Decisions</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-2.5 pt-0">
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {decided.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                  <span className="min-w-[180px] flex-1 font-medium">{nameOf(r.emp_id)}</span>
                  <span className="text-slate-500 dark:text-slate-400">{dayLabel(r.leave_date)}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.status === 'approved'
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                    : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'}`}>
                    {r.status === 'approved' ? 'Leave — Approved' : 'Absent — Rejected'}
                  </span>
                  <span className="w-full text-xs text-slate-400 sm:w-auto">{r.reason || ''}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
