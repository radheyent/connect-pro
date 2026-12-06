import React, { useState, useEffect, useCallback } from 'react';
import { supabase, Lead } from '@/lib/supabase';
import { supabaseSales, deriveSaleStatus, isSalesConfigured } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Share2, Phone, History, Edit2, CheckCircle2,
  AlertTriangle, Users, Trophy, Star, Activity, Clock
} from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { FAKE_CALL_THRESHOLD_SECONDS, isFakeCall } from '@/lib/callRules';
import confetti from 'canvas-confetti';
import StatusSelect from '@/components/StatusSelect';
import AttendanceTodayCard from '@/components/attendance/AttendanceTodayCard';

interface RecentActivity {
  id: string;
  message: string;
  timestamp: Date;
  type: 'sale_closed' | 'call_made' | 'sale' | 'follow_up' | 'shared';
  // B-F9: lead the row refers to, so the row can open that lead.
  // Sales rows have no lead id (sales_records has no lead link) and stay
  // non-clickable.
  leadId?: string;
}

// B-F12: per-day localStorage flag so the Today's Follow-ups modal auto-opens
// at most once per day. The key includes the date, so a new day resets it.
const followUpModalKey = (dateString: string) => `cp-todays-followups-shown-${dateString}`;
const markFollowUpModalShownToday = () => {
  try {
    localStorage.setItem(followUpModalKey(new Date().toISOString().split('T')[0]), '1');
  } catch { /* storage unavailable — falls back to the per-mount ref guard */ }
};

const EmployeeDashboard: React.FC = () => {
  const { user, profile } = useAuth();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);

  const [performanceStats, setPerformanceStats] = useState({
    assigned: 0, callsMade: 0, interested: 0,
    completed: 0, callsToday: 0, successRate: 0
  });

  const [recentActivities, setRecentActivities] = useState<RecentActivity[]>([]);

  // Call Modal State
  const [activeLead, setActiveLead] = useState<Lead | null>(null);
  const [callStartTime, setCallStartTime] = useState<number | null>(null);
  const [isCallModalOpen, setIsCallModalOpen] = useState(false);
  // B-F11: guard against double-tapping Save while a call is being logged.
  const [isSavingCall, setIsSavingCall] = useState(false);

  // WhatsApp Modal State
  const [isWAModalOpen, setIsWAModalOpen] = useState(false);
  const [waData, setWAData] = useState({
    totalNumbers: '1', anyCharge: 'Zero', note: '', pickupTime: ''
  });

  // Edit Lead State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editStatus, setEditStatus] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editFollowUpDate, setEditFollowUpDate] = useState('');
  const [editFollowUpTime, setEditFollowUpTime] = useState('');

  const [todaysFollowUps, setTodaysFollowUps] = useState<Lead[]>([]);
  const [isFollowUpModalOpen, setIsFollowUpModalOpen] = useState(false);
  const hasShownFollowUpModal = React.useRef(false);

  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [callHistory, setCallHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const triggerSaleClosed = useCallback((employeeName: string, details: string) => {
    confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 }, colors: ['#22c55e', '#3b82f6', '#f59e0b', '#ec4899'] });
    toast.success(`Hurray!! Good News ${employeeName} Closed the Lead! 🌟`, {
      description: details, position: 'top-center', duration: 5000,
    });
    setRecentActivities(prev => [{
      id: Math.random().toString(),
      message: `Hurray!! Good News ${employeeName} Closed the Lead! - ${details}`,
      timestamp: new Date(), type: 'sale_closed'
    }, ...prev].slice(0, 10));
  }, []);

  const fetchCallHistory = useCallback(async (leadId: string) => {
    setLoadingHistory(true);
    try {
      const { data, error } = await supabase
        .from('call_attempts').select('*').eq('lead_id', leadId)
        .order('call_start_time', { ascending: false });
      if (error) throw error;
      setCallHistory(data || []);
    } catch { toast.error('Failed to fetch call history'); }
    finally { setLoadingHistory(false); }
  }, []);

  // B-F8: real call counts from call_attempts rows (not distinct leads).
  // Kept in a ref as well as state so the non-memoised handlers below always
  // read the latest counts without adding a state dep that would re-trigger
  // the mount fetch.
  const [callCounts, setCallCounts] = useState({ total: 0, today: 0 });
  const callCountsRef = React.useRef(callCounts);
  const updateCallCounts = useCallback((next: { total: number; today: number }) => {
    callCountsRef.current = next;
    setCallCounts(next);
  }, []);

  // B-F8: count call_attempts rows for this employee only (user_id = user.id),
  // all-time and today. Returns null on failure so the caller keeps the
  // previous counts instead of zeroing the cards.
  const fetchCallCounts = useCallback(async (): Promise<{ total: number; today: number } | null> => {
    if (!user) return null;
    const todayString = new Date().toISOString().split('T')[0];
    const dayStart = `${todayString}T00:00:00.000Z`;
    const nextDay = new Date(dayStart);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const nextDayStart = nextDay.toISOString();
    try {
      const [totalRes, todayRes] = await Promise.all([
        supabase.from('call_attempts').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
        supabase.from('call_attempts').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
          .gte('call_start_time', dayStart).lt('call_start_time', nextDayStart),
      ]);
      if (totalRes.error) throw totalRes.error;
      if (todayRes.error) throw todayRes.error;
      const counts = { total: totalRes.count ?? 0, today: todayRes.count ?? 0 };
      updateCallCounts(counts);
      return counts;
    } catch { return callCountsRef.current; }
  }, [user, updateCallCounts]);

  // Recompute the performance cards + today's follow-ups from a leads list.
  // Used by fetchLeads and by the local row updates in endCall /
  // handleUpdateStatus so those never need a full refetch.
  // callsMade / callsToday / successRate come from call_attempts counts
  // (B-F8) — passed in, not derived from leads.
  const applyLeadsStats = useCallback((loadedLeads: Lead[], counts: { total: number; today: number }) => {
    const interested = loadedLeads.filter((l: any) => l.status === 'Interested').length;
    const completed  = loadedLeads.filter((l: any) => l.status === 'Complete').length;
    const todayString = new Date().toISOString().split('T')[0];
    const todayFollowUpsList = loadedLeads.filter((l: any) => l.status === 'Follow-up' && l.follow_up_date === todayString);
    setTodaysFollowUps(todayFollowUpsList);

    setPerformanceStats({
      assigned: loadedLeads.length, callsMade: counts.total,
      interested, completed, callsToday: counts.today,
      successRate: counts.total > 0 ? Math.round((completed / counts.total) * 100) : 0
    });
    return todayFollowUpsList;
  }, []);

  const fetchLeads = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('leads').select('*').eq('assigned_to', user.id)
        .order('important', { ascending: false })
        .order('created_date', { ascending: false });
      if (error) throw error;
      setLeads(data || []);

      const loadedLeads = data || [];
      // B-F8: real call counts from call_attempts (falls back to the previous
      // counts if the count query fails, so the cards never flash to 0).
      const counts = (await fetchCallCounts()) ?? callCountsRef.current;
      const todayFollowUpsList = applyLeadsStats(loadedLeads, counts);

      // B-F12: auto-open at most once per day — the per-day localStorage flag
      // remembers it across reloads, so Dismiss (or Call Now) is not forgotten.
      if (todayFollowUpsList.length > 0 && !hasShownFollowUpModal.current) {
        let alreadyShownToday = false;
        try { alreadyShownToday = localStorage.getItem(followUpModalKey(new Date().toISOString().split('T')[0])) === '1'; } catch { /* ignore */ }
        if (!alreadyShownToday) {
          setIsFollowUpModalOpen(true);
          hasShownFollowUpModal.current = true;
          markFollowUpModalShownToday();
        }
      }

      // ── Recent Activity: real history, not just this session ──────────────
      // Before this, the list was in-memory only, so a fresh login always
      // showed "No recent activities." Now it loads the employee's own
      // recent calls + recent sales + follow-ups due, newest first.
      const history: RecentActivity[] = [];
      try {
        const { data: calls } = await supabase
          .from('call_attempts')
          .select('id,lead_id,call_start_time,duration_seconds,status_after_call')
          .eq('user_id', user.id)
          .order('call_start_time', { ascending: false })
          .limit(10);
        const leadById = new Map(loadedLeads.map((l: any) => [l.id, l]));
        const empName = profile?.name || 'You';
        (calls || []).forEach((c: any) => {
          const lead = leadById.get(c.lead_id);
          if (!lead || !c.call_start_time) return;
          history.push({
            id: `call-${c.id}`,
            message: `${empName} called ${lead.name} — ${c.status_after_call || 'Not Connected'} • ${c.duration_seconds || 0}s`,
            timestamp: new Date(c.call_start_time),
            type: 'call_made',
            leadId: c.lead_id,
          });
        });
      } catch { /* calls history is best-effort */ }

      try {
        if (isSalesConfigured) {
          const { data: sales } = await supabaseSales
            .from('sales_records')
            .select('id,customer_name,activation_type,final_remarks,sale_date,created_at')
            .eq('employee_id', user.id)
            .order('sale_date', { ascending: false })
            .limit(10);
          (sales || []).forEach((s: any) => {
            const status = deriveSaleStatus(s.final_remarks);
            // No amounts here on purpose — Recent Activity never shows
            // Expense/Credit (credit/debit) figures for employees.
            history.push({
              id: `sale-${s.id}`,
              message: `Sale by ${profile?.name || 'You'} — ${s.customer_name || 'Customer'} (${s.activation_type || ''}) — ${status}`,
              timestamp: new Date(s.created_at || s.sale_date),
              type: 'sale',
            });
          });
        }
      } catch { /* sales history is best-effort */ }

      // B-F9: follow-ups sort by a REAL timestamp — the lead's last call
      // (or creation) — never an invented 9:00 AM. The due date + time slot
      // are still shown in the message text.
      const todayString = new Date().toISOString().split('T')[0];
      loadedLeads
        .filter((l: any) => l.status === 'Follow-up' && l.follow_up_date && l.follow_up_date <= todayString)
        .slice(0, 5)
        .forEach((l: any) => {
          history.push({
            id: `fu-${l.id}`,
            message: `Follow-up due — ${l.name} (${l.follow_up_date}${l.follow_up_time ? `, ${l.follow_up_time}` : ''}) • ${profile?.name || 'You'}`,
            timestamp: new Date(l.last_call_date || l.created_date),
            type: 'follow_up',
            leadId: l.id,
          });
        });

      history.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
      setRecentActivities(history.slice(0, 10));
    } catch { toast.error('Failed to fetch leads'); }
    finally { setLoading(false); }
  }, [user, applyLeadsStats, fetchCallCounts]);

  useEffect(() => { fetchLeads(); }, [fetchLeads]);

  const startCall = useCallback((lead: Lead) => {
    setActiveLead(lead);
    setCallStartTime(Date.now());
    setEditStatus(lead.status || 'Not Connected');
    setEditNotes(lead.notes || '');
    setEditFollowUpDate(lead.follow_up_date || '');
    setEditFollowUpTime(lead.follow_up_time || '');
    setIsCallModalOpen(true);
    setRecentActivities(prev => [{
      id: Math.random().toString(),
      message: `Started call with ${lead.name}`,
      timestamp: new Date(), type: 'call_made', leadId: lead.id
    }, ...prev].slice(0, 10));
    window.location.href = `tel:${lead.phone}`;
  }, []);

  const endCall = async () => {
    if (!activeLead || !callStartTime || isSavingCall) return;
    setIsSavingCall(true);
    const duration = Math.floor((Date.now() - callStartTime) / 1000);
    const isFake = isFakeCall(duration);
    const leadId = activeLead.id;
    const nowIso = new Date().toISOString();
    try {
      // Step 1: log the call. If this fails, nothing was saved.
      const { error: logError } = await supabase.from('call_attempts').insert({
        lead_id: activeLead.id, user_id: user?.id,
        call_start_time: new Date(callStartTime).toISOString(),
        call_end_time: new Date().toISOString(),
        duration_seconds: duration, fake_call: isFake, status_after_call: editStatus
      });
      if (logError) throw new Error('log');
      // Step 2: update the lead. If this fails, the call IS logged but the
      // lead was not updated — say exactly that, instead of the old generic
      // "Failed to log call".
      const { error: leadError } = await supabase.from('leads').update({
        status: editStatus, notes: editNotes,
        follow_up_date: editStatus === 'Follow-up' ? editFollowUpDate || null : null,
        follow_up_time: editStatus === 'Follow-up' ? editFollowUpTime || null : null,
        last_call_date: nowIso,
        last_call_duration: duration, pending_recall: isFake
      }).eq('id', activeLead.id);
      if (leadError) throw new Error('lead');

      if (isFake) toast.warning(`Warning: Call < ${FAKE_CALL_THRESHOLD_SECONDS}s. Logged as potential fake call.`);
      else toast.success('Call logged successfully.');
      if (editStatus === 'Complete' && activeLead.status !== 'Complete') {
        triggerSaleClosed(profile?.name || 'Employee', `Closed lead ${activeLead.name}`);
      }
      setIsCallModalOpen(false);
      setCallStartTime(null);
      // Update ONLY the changed row in local state — no full refetch, so the
      // dashboard keeps its scroll position instead of flashing skeletons.
      // Performance cards + today's follow-ups are recomputed from the same
      // updated list, and the call is prepended to Recent Activity.
      const nextLeads = leads.map(l => l.id === leadId ? {
        ...l,
        status: editStatus, notes: editNotes,
        follow_up_date: editStatus === 'Follow-up' ? editFollowUpDate || null : null,
        follow_up_time: editStatus === 'Follow-up' ? editFollowUpTime || null : null,
        last_call_date: nowIso,
        last_call_duration: duration, pending_recall: isFake
      } : l);
      setLeads(nextLeads);
      // B-F8: the call just logged is a new call_attempts row today — bump
      // the real counts locally instead of refetching.
      const nextCounts = { total: callCountsRef.current.total + 1, today: callCountsRef.current.today + 1 };
      updateCallCounts(nextCounts);
      applyLeadsStats(nextLeads, nextCounts);
      setRecentActivities(prev => [{
        id: `call-${Date.now()}`,
        message: `${profile?.name || 'You'} called ${activeLead.name} — ${editStatus} • ${duration}s`,
        timestamp: new Date(), type: 'call_made', leadId
      }, ...prev].slice(0, 10));
    } catch (e) {
      if ((e as Error)?.message === 'lead') toast.error('Call was logged, but the lead was not updated — please try again');
      else toast.error('Call was not logged — please try again');
    } finally {
      setIsSavingCall(false);
    }
  };

  const handleUpdateStatus = async () => {
    if (!activeLead) return;
    try {
      const { error } = await supabase.from('leads').update({
        status: editStatus, notes: editNotes,
        follow_up_date: editStatus === 'Follow-up' ? editFollowUpDate || null : null,
        follow_up_time: editStatus === 'Follow-up' ? editFollowUpTime || null : null
      }).eq('id', activeLead.id);
      if (error) throw error;
      toast.success('Lead updated successfully');
      setIsEditModalOpen(false);
      // Update ONLY the changed row in local state — no full refetch, so the
      // dashboard keeps its scroll position instead of flashing skeletons.
      const leadId = activeLead.id;
      const nextLeads = leads.map(l => l.id === leadId ? {
        ...l,
        status: editStatus, notes: editNotes,
        follow_up_date: editStatus === 'Follow-up' ? editFollowUpDate || null : null,
        follow_up_time: editStatus === 'Follow-up' ? editFollowUpTime || null : null
      } : l);
      setLeads(nextLeads);
      // No new call was made here — call counts are unchanged.
      applyLeadsStats(nextLeads, callCountsRef.current);
    } catch { toast.error('Update failed'); }
  };

  // B-F10: sharing a lead for field closure is NOT a closed sale — no
  // confetti, no "Hurray!! Closed the Lead!". The share is logged only
  // AFTER navigator.share resolves, so a cancelled share is never recorded
  // as shared. The activity entry is a neutral "Shared for closure".
  const handleWAShare = async () => {
    if (!activeLead || !profile) return;
    const message = `Please close My sale\nCustomer Name: ${activeLead.name}\nCustomer No: ${activeLead.phone}\nTotal Numbers: ${waData.totalNumbers}\nAny Charge: ${waData.anyCharge}\nNote: ${waData.note}\nPickup Time: ${waData.pickupTime}\nEmployee: ${profile.name}`;
    try {
      if (navigator.share) {
        try { await navigator.share({ text: message }); }
        catch { toast.info('Share cancelled — not logged'); return; }
      } else {
        await navigator.clipboard.writeText(message);
        toast.info('Message copied to clipboard!');
      }
      await supabase.from('whatsapp_messages').insert({
        lead_id: activeLead.id, user_id: user?.id,
        total_numbers: waData.totalNumbers, any_charge: waData.anyCharge,
        note: waData.note, pickup_time: waData.pickupTime, employee_name: profile.name
      });
      toast.success('Shared for closure');
      setRecentActivities(prev => [{
        id: Math.random().toString(),
        message: `Shared via WhatsApp for closure — ${activeLead.name} • ${profile.name}`,
        timestamp: new Date(), type: 'shared', leadId: activeLead.id
      }, ...prev].slice(0, 10));
      setIsWAModalOpen(false);
    } catch (e) { console.error('Share error:', e); toast.error('Could not share — please try again'); }
  };

  // B-F9: open the lead behind a Recent Activity row in the Edit modal
  // (view / change status, notes, follow-up) — never dials the number.
  const openActivityLead = (activity: RecentActivity) => {
    if (!activity.leadId) return;
    const lead = leads.find(l => l.id === activity.leadId);
    if (!lead) { toast.info('Lead is no longer in your list'); return; }
    setActiveLead(lead);
    setEditStatus(lead.status || 'Not Connected');
    setEditNotes(lead.notes || '');
    setEditFollowUpDate(lead.follow_up_date || '');
    setEditFollowUpTime(lead.follow_up_time || '');
    setIsEditModalOpen(true);
  };

  // Shared follow-up fields
  const FollowUpFields = () => (
    <div className="grid grid-cols-2 gap-3 mt-2">
      <div>
        <label className="text-xs font-medium text-slate-600 mb-1 block">Follow-up Date</label>
        <Input type="date" value={editFollowUpDate}
          onChange={e => setEditFollowUpDate(e.target.value)}
          min={new Date().toISOString().split('T')[0]} />
      </div>
      <div>
        <label className="text-xs font-medium text-slate-600 mb-1 block">Follow-up Time</label>
        <Select value={editFollowUpTime} onValueChange={setEditFollowUpTime}>
          <SelectTrigger><SelectValue placeholder="Select Time" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="Morning">Morning</SelectItem>
            <SelectItem value="Afternoon">Afternoon</SelectItem>
            <SelectItem value="Lunch-2nd Half">Lunch-2nd Half</SelectItem>
            <SelectItem value="Evening">Evening</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Check in / out sits at the very top of the dashboard */}
      {profile?.role === 'employee' && <AttendanceTodayCard />}

      <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-white">Overview</h1>
          <p className="text-sm text-slate-500">Your performance stats and recent activities</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Performance Stats */}
        <div className="grid grid-cols-2 gap-4">
          {[
            { label: 'Assigned',    value: performanceStats.assigned,    icon: Users,       color: 'text-slate-600', border: 'border-b-slate-400',   bg: 'bg-slate-50' },
            { label: 'Total Calls', value: performanceStats.callsMade,   icon: Phone,       color: 'text-amber-600', border: 'border-b-amber-500',   bg: 'bg-amber-50' },
            { label: 'Calls Today', value: performanceStats.callsToday,  icon: Clock,       color: 'text-blue-600',  border: 'border-b-blue-500',    bg: 'bg-blue-50' },
            { label: 'Interested',  value: performanceStats.interested,  icon: Star,        color: 'text-emerald-600',border: 'border-b-emerald-500', bg: 'bg-emerald-50' },
            { label: 'Completed',   value: performanceStats.completed,   icon: Trophy,      color: 'text-emerald-700',border: 'border-b-emerald-700', bg: 'bg-emerald-100' },
            { label: 'Success Rate',value: `${performanceStats.successRate}%`, icon: Activity, color: 'text-indigo-600',border: 'border-b-indigo-500', bg: 'bg-indigo-50' },
          ].map(({ label, value, icon: Icon, color, border, bg }) => (
            <Card key={label} className={`bg-white border-slate-200 shadow-sm border-b-4 ${border}`}>
              <CardContent className="p-4 flex items-center gap-3">
                <div className={`p-2 ${bg} ${color} rounded-lg hidden sm:block`}>
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">{label}</p>
                  <p className="text-xl font-black text-slate-800">{value}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Recent Activity */}
        <Card className="bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col overflow-hidden h-full max-h-[800px]">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
            <h3 className="font-bold text-slate-700 flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-500" />Recent Activity
            </h3>
            <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-100 uppercase text-[10px] animate-pulse">Live</Badge>
          </div>
          <CardContent className="p-0 overflow-y-auto w-full flex-grow">
            {recentActivities.length === 0 ? (
              <div className="p-8 flex flex-col items-center justify-center text-center text-slate-400">
                <History className="h-10 w-10 opacity-20 mb-2" />
                <p className="text-sm">No recent activities yet.</p>
                <p className="text-xs mt-1">Your calls, sales and follow-ups will show here.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentActivities.map(activity => {
                  const style =
                    activity.type === 'sale_closed' || activity.type === 'sale'
                      ? { chip: 'bg-green-100 text-green-600', text: 'text-green-700 font-bold', Icon: Trophy }
                      : activity.type === 'follow_up'
                      ? { chip: 'bg-amber-100 text-amber-600', text: 'text-slate-700', Icon: Clock }
                      : activity.type === 'shared'
                      ? { chip: 'bg-teal-100 text-teal-600', text: 'text-slate-700', Icon: Share2 }
                      : { chip: 'bg-blue-100 text-blue-600', text: 'text-slate-700', Icon: Phone };
                  const { Icon } = style;
                  // B-F9: rows that refer to a lead open that lead; sale rows
                  // have no lead link and stay plain.
                  return (
                    <div
                      key={activity.id}
                      onClick={() => openActivityLead(activity)}
                      title={activity.leadId ? 'Open lead' : undefined}
                      className={cn("p-4 transition-colors", activity.leadId && "cursor-pointer hover:bg-slate-50")}
                    >
                      <div className="flex gap-3">
                        <div className={cn("mt-0.5 h-8 w-8 rounded-full flex items-center justify-center shrink-0", style.chip)}>
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="space-y-1 min-w-0">
                          <p className={cn("text-sm font-medium", style.text)}>
                            {activity.message}
                          </p>
                          <p className="text-xs text-slate-500 font-mono">{format(activity.timestamp, 'dd MMM, HH:mm')}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Post-Call Modal with StatusSelect ── */}
      <Dialog open={isCallModalOpen} onOpenChange={setIsCallModalOpen}>
        <DialogContent className="sm:max-w-[480px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Phone className="h-5 w-5 text-blue-500" />Log Call Details
            </DialogTitle>
            <DialogDescription>
              Call with <span className="font-bold text-slate-800">{activeLead?.name}</span> ({activeLead?.phone}).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <label className="text-sm font-semibold text-slate-700 mb-3 block">Call Outcome</label>
              <StatusSelect
                value={editStatus}
                onChange={setEditStatus}
                allowComplete={profile?.role === 'admin' || profile?.role === 'field_boy'}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1 block">Call Notes</label>
              <Input value={editNotes} onChange={e => setEditNotes(e.target.value)}
                placeholder="Enter details about the conversation..." />
            </div>
            {editStatus === 'Follow-up' && <FollowUpFields />}
          </div>
          <DialogFooter className="flex-row gap-2 sm:justify-end">
            <Button variant="outline" onClick={() => setIsCallModalOpen(false)}>Cancel Log</Button>
            <Button onClick={endCall} disabled={isSavingCall} className="flex-1 sm:flex-none">{isSavingCall ? 'Saving…' : 'Save Call & Outcome'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Edit Status Modal with StatusSelect ── */}
      <Dialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
        <DialogContent className="sm:max-w-[480px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Update Lead Status</DialogTitle>
            <DialogDescription>Change status for {activeLead?.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <label className="text-sm font-semibold text-slate-700 mb-3 block">Select Status</label>
              <StatusSelect
                value={editStatus}
                onChange={setEditStatus}
                allowComplete={profile?.role === 'admin' || profile?.role === 'field_boy'}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1 block">Notes</label>
              <Input value={editNotes} onChange={e => setEditNotes(e.target.value)}
                placeholder="Add call notes..." />
            </div>
            {editStatus === 'Follow-up' && <FollowUpFields />}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditModalOpen(false)}>Cancel</Button>
            <Button onClick={handleUpdateStatus}>Save Changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── WhatsApp Share Modal ── */}
      <Dialog open={isWAModalOpen} onOpenChange={setIsWAModalOpen}>
        <DialogContent className="sm:max-w-[400px] p-0 overflow-hidden rounded-2xl border border-slate-200 shadow-2xl">
          <div className="bg-green-600 text-white p-4">
            <h4 className="font-bold">Close My Sale</h4>
            <p className="text-[11px] opacity-80 uppercase font-semibold">WhatsApp Submission Form</p>
          </div>
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase">Customer Name</label>
                <Input value={activeLead?.name} disabled className="bg-slate-50 text-slate-500 h-9" />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase">Customer No</label>
                <Input value={activeLead?.phone} disabled className="bg-slate-50 text-slate-500 h-9" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase">Total Numbers</label>
                <Select value={waData.totalNumbers} onValueChange={v => setWAData({...waData, totalNumbers: v})}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>{['1','2','3','4','5'].map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase">Any Charge</label>
                <Select value={waData.anyCharge} onValueChange={v => setWAData({...waData, anyCharge: v})}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>{['Zero','250','300','Other Type'].map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <Input value={waData.note} onChange={e => setWAData({...waData, note: e.target.value})}
              placeholder="Note (optional)" className="h-9" />
            <Input type="time" value={waData.pickupTime} onChange={e => setWAData({...waData, pickupTime: e.target.value})}
              className="h-9" />
            <Button className="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-6 rounded-xl" onClick={handleWAShare}>
              <Share2 className="h-4 w-4 mr-2" />Share to WhatsApp
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Today's Follow-Ups Modal ── */}
      <Dialog open={isFollowUpModalOpen} onOpenChange={setIsFollowUpModalOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-blue-500" />Today's Follow-ups
            </DialogTitle>
            <DialogDescription>
              You have {todaysFollowUps.length} follow-up{todaysFollowUps.length !== 1 ? 's' : ''} scheduled for today.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto space-y-3 py-4 pr-1">
            {todaysFollowUps.map(lead => (
              <div key={lead.id} className="p-3 border rounded-lg bg-blue-50/50 space-y-2">
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="font-bold text-slate-800">{lead.name}</h4>
                    <p className="font-mono text-sm text-slate-600">{lead.phone}</p>
                  </div>
                  {lead.follow_up_time && (
                    <Badge variant="outline" className="bg-blue-100 text-blue-800 border-blue-200">{lead.follow_up_time}</Badge>
                  )}
                </div>
                {lead.notes && <p className="text-xs text-slate-500 italic">Note: {lead.notes}</p>}
                <div className="flex justify-end pt-1 gap-2">
                  <Button variant="outline" size="sm"
                    onClick={() => { setActiveLead(lead); setIsHistoryModalOpen(true); fetchCallHistory(lead.id); }}
                    className="h-7 text-xs bg-white text-slate-600">
                    <History className="h-3 w-3 mr-1" /> History
                  </Button>
                  <Button size="sm" onClick={() => { setIsFollowUpModalOpen(false); startCall(lead); }} className="h-7 text-xs">
                    <Phone className="h-3 w-3 mr-1" /> Call Now
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button onClick={() => { markFollowUpModalShownToday(); setIsFollowUpModalOpen(false); }} className="w-full">Dismiss</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Call History Modal ── */}
      <Dialog open={isHistoryModalOpen} onOpenChange={setIsHistoryModalOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-5 w-5 text-blue-500" />Call History
            </DialogTitle>
            <DialogDescription>Recent calls to {activeLead?.name} ({activeLead?.phone})</DialogDescription>
          </DialogHeader>
          <div className="py-4">
            {loadingHistory ? (
              <div className="flex justify-center p-8"><div className="h-6 w-6 animate-spin rounded-full border-b-2 border-blue-500" /></div>
            ) : callHistory.length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-sm">No recorded calls for this lead.</div>
            ) : (
              <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2">
                {callHistory.map((call, i) => (
                  <div key={i} className="p-3 border rounded-lg bg-slate-50/50">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-800">{format(new Date(call.call_start_time), 'PPp')}</span>
                      <span className={cn("px-2 py-0.5 text-[10px] font-bold rounded-full uppercase",
                        call.status_after_call === 'Interested' ? "bg-green-100 text-green-700" :
                        call.status_after_call === 'Follow-up'  ? "bg-blue-100 text-blue-700" :
                        call.status_after_call === 'Complete'   ? "bg-blue-600 text-white" :
                        "bg-slate-100 text-slate-600")}>
                        {call.status_after_call || 'Unknown'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-xs text-slate-500 mt-1">
                      <span>Duration: <strong>{call.duration_seconds}s</strong></span>
                      {call.fake_call && <Badge variant="destructive" className="h-4 text-[9px] px-1">Fake</Badge>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter><Button onClick={() => setIsHistoryModalOpen(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default EmployeeDashboard;
