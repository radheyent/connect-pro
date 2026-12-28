// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Skeleton } from '@/components/ui/skeleton';
import { CalendarCheck } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { firstOfPreviousMonth, type LateFlag, type WeekoffFlag } from '@/lib/attendanceRules';
import { istToday } from './attendance/helpers';
import type { DialogState, Emp, Tab } from './attendance/types';
import { RecordDialog } from './attendance/RecordDialog';
import { LiveTab } from './attendance/LiveTab';
import { LeaveTab } from './attendance/LeaveTab';
import { BulkTab } from './attendance/BulkTab';
import { ReviewTab } from './attendance/ReviewTab';
import { RecordsTab } from './attendance/RecordsTab';
import { SummaryTab } from './attendance/SummaryTab';
import { RulesTab } from './attendance/RulesTab';

// ═════════════════════════════════════════════════════════════════════════════
// PAGE
// ═════════════════════════════════════════════════════════════════════════════
const AdminAttendancePage: React.FC = () => {
  const [tab, setTab] = useState<Tab>('live');
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pending, setPending] = useState(0);
  const [leavePending, setLeavePending] = useState(0);

  useEffect(() => {
    let off = false;
    (async () => {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('id,name,employee_code,designation,joining_date,is_active')
        .eq('role', 'employee')
        .order('name');
      if (off) return;
      if (error) toast.error(error.message || 'Could not load employees');
      else setEmployees((data as Emp[]) ?? []);
      setLoading(false);
    })();
    return () => { off = true; };
  }, []);

  // Items that need the admin's attention, shown as a badge on the Review tab:
  // missing check-outs + half-day eligible days + Sundays whose weekly off was not earned
  useEffect(() => {
    let off = false;
    (async () => {
      const from = firstOfPreviousMonth();
      const to = istToday();
      const [missing, late, weekly, leaveReq] = await Promise.all([
        supabase
          .from('attendance')
          .select('id', { count: 'exact', head: true })
          .not('check_in_at', 'is', null)
          .is('check_out_at', null)
          .in('status', ['present', 'halfday'])
          .lt('date', to),
        supabase.rpc('attendance_late_flags', { p_from: from, p_to: to }),
        supabase.rpc('attendance_weekoff_flags', { p_from: from, p_to: to }),
        // Pending leave applications (attendance rows, source
        // 'leave-pending' — no separate table).
        supabase
          .from('attendance')
          .select('id', { count: 'exact', head: true })
          .eq('source', 'leave-pending'),
      ]);
      if (off) return;
      const lateCount = ((late.data as LateFlag[] | null) ?? []).filter(f => f.eligible && !f.reviewed).length;
      const weekoffCount = ((weekly.data as WeekoffFlag[] | null) ?? []).filter(f => !f.reviewed).length;
      setPending((missing.count ?? 0) + lateCount + weekoffCount);
      setLeavePending(leaveReq.count ?? 0);
    })();
    return () => { off = true; };
  }, [refreshKey]);

  const bump = useCallback(() => setRefreshKey(k => k + 1), []);
  const closeDialog = useCallback(() => setDialog(null), []);
  const openDialog = useCallback((s: DialogState) => setDialog(s), []);

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'live', label: 'Today (Live)' },
    { id: 'leave', label: leavePending > 0 ? `Leave Requests (${leavePending})` : 'Leave Requests' },
    { id: 'mark', label: 'Mark' },
    { id: 'review', label: pending > 0 ? `Review (${pending})` : 'Review' },
    { id: 'records', label: 'Records / Edit' },
    { id: 'summary', label: 'Monthly Summary' },
    { id: 'rules', label: 'Rules' },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex items-center gap-2">
        <CalendarCheck className="h-5 w-5 text-blue-600" />
        <h2 className="text-lg font-bold">Attendance</h2>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              'whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold transition-colors',
              tab === t.id
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-muted-foreground hover:text-foreground',
              ((t.id === 'review' && pending > 0) || (t.id === 'leave' && leavePending > 0)) && tab !== t.id && 'text-amber-600'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2].map(i => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}
        </div>
      ) : (
        <>
          {tab === 'live' && <LiveTab employees={employees} refreshKey={refreshKey} onOpen={openDialog} />}
          {tab === 'leave' && <LeaveTab employees={employees} refreshKey={refreshKey} onSaved={bump} />}
          {tab === 'mark' && (
            <BulkTab employees={employees} refreshKey={refreshKey} onSaved={bump} onSingle={() => openDialog({})} />
          )}
          {tab === 'review' && <ReviewTab employees={employees} refreshKey={refreshKey} onSaved={bump} />}
          {tab === 'records' && (
            <RecordsTab employees={employees} refreshKey={refreshKey} onOpen={openDialog} onChanged={bump} />
          )}
          {tab === 'summary' && <SummaryTab employees={employees} refreshKey={refreshKey} onOpen={openDialog} />}
          {tab === 'rules' && <RulesTab />}
        </>
      )}

      <RecordDialog state={dialog} employees={employees} onClose={closeDialog} onSaved={bump} />
    </div>
  );
};

export default AdminAttendancePage;

