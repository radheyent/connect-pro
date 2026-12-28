// Leave Requests tab (Ricky, 28 Dec 2026 — NO new table).
//
// Employee "Apply Leave" writes the day into the SAME attendance
// table as status 'absent' + source 'leave-pending' + reason in
// remarks. So until the admin decides, the day already counts as
// Absent everywhere (summary, payroll) — exactly Ricky's rule:
//   Approve -> status 'leave',  source 'leave-approved'
//   Reject  -> status 'absent', source 'leave-rejected'
//   No decision -> stays Absent.
import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CalendarOff, Check, X, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { COLS, empName } from './helpers';
import type { AttRow, Emp } from './types';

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
  const [pending, setPending] = useState<AttRow[]>([]);
  const [decided, setDecided] = useState<AttRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [pendingRes, decidedRes] = await Promise.all([
      supabase.from('attendance').select(COLS)
        .eq('source', 'leave-pending')
        .order('date', { ascending: true }),
      supabase.from('attendance').select(COLS)
        .in('source', ['leave-approved', 'leave-rejected'])
        .order('date', { ascending: false })
        .limit(20),
    ]);
    if (pendingRes.error) toast.error(pendingRes.error.message || 'Could not load leave requests');
    else setPending((pendingRes.data as AttRow[]) ?? []);
    if (!decidedRes.error) setDecided((decidedRes.data as AttRow[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const nameOf = (empId: string): string => {
    const e = employees.find((x) => x.id === empId);
    return e ? `${empName(e)}${e.employee_code ? ` (${e.employee_code})` : ''}` : 'Unknown employee';
  };

  const decide = async (row: AttRow, approve: boolean) => {
    if (!user || actingId) return;
    const who = nameOf(row.emp_id);
    if (!window.confirm(
      approve
        ? `${who} ki ${dayLabel(row.date)} ki leave APPROVE karein? Din Leave mark ho jayega.`
        : `${who} ki ${dayLabel(row.date)} ki leave REJECT karein? Din Absent rahega.`
    )) return;
    setActingId(row.id);
    const reason = (row.remarks || '').replace(/^Leave applied:\s*/, '');
    const { error } = await supabase
      .from('attendance')
      .update({
        status: approve ? 'leave' : 'absent',
        source: approve ? 'leave-approved' : 'leave-rejected',
        remarks: approve
          ? `Leave approved${reason ? `: ${reason}` : ''}`
          : `Leave rejected${reason ? `: ${reason}` : ''} — Absent`,
        marked_by: user.id,
      })
      .eq('id', row.id)
      .eq('source', 'leave-pending');
    setActingId(null);
    if (error) {
      toast.error(error.message || 'Decision save nahi hua');
      return;
    }
    toast.success(approve
      ? `${who} — ${dayLabel(row.date)} Leave mark ho gayi ✅`
      : `${who} — ${dayLabel(row.date)} Absent rahegi`);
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
            Employee leave apply karta hai to din abhi <strong>Absent</strong> count hota hai.
            Approve karne par wahi din <strong>Leave</strong> ban jata hai, reject karne par Absent hi rehta hai.
          </p>
        </CardHeader>
        <CardContent className="px-3 pb-2.5 pt-0">
          {loading ? (
            <div className="space-y-2">
              {[0, 1].map((i) => <Skeleton key={i} className="h-12 w-full rounded-xl" />)}
            </div>
          ) : pending.length === 0 ? (
            <p className="py-3 text-sm text-slate-500 dark:text-slate-400">
              Koi leave request pending nahi hai. ✅
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pending.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                  <div className="min-w-[180px] flex-1">
                    <p className="text-sm font-semibold">{nameOf(r.emp_id)}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {dayLabel(r.date)}
                      {r.remarks ? ` · ${r.remarks.replace(/^Leave applied:\s*/, '')}` : ''}
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                    Pending — abhi Absent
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
                  <span className="text-slate-500 dark:text-slate-400">{dayLabel(r.date)}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.source === 'leave-approved'
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                    : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'}`}>
                    {r.source === 'leave-approved' ? 'Leave — Approved' : 'Absent — Rejected'}
                  </span>
                  <span className="w-full text-xs text-slate-400 sm:w-auto">{r.remarks || ''}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
