import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CheckCircle2, RefreshCcw, UserPlus, PhoneOff, ShieldCheck, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { FAKE_CALL_THRESHOLD_SECONDS } from '@/lib/callRules';

// ─── What this panel does ─────────────────────────────────────────────────────
// This is a VALIDATION GATE — not a delete gate.
// Leads with fake call attempts appear here for admin review.
// Admin can:
//   1. ✅ "Not Fake"  → clear the fake_call flag on THAT attempt only → the
//      attempt leaves this list; other flagged attempts for the same lead stay
//   2. 🔄 Reassign   → reset lead to Fresh + clear fake flags + assign to employee
//   3. 🔁 Recall     → mark pending_recall = true, status = Not Connected
// No lead is ever deleted from this panel.
// B-F33: each row is one flagged call_attempts row (its own duration +
// call_start_time), not the lead's latest call.
// B-F34: clearing can carry an optional reason, saved to the lead's notes.
// B-F35: employee + date filters, and a per-row busy state.

const FakeCallsPanel: React.FC = () => {
  const [attempts, setAttempts] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [empMap,    setEmpMap]    = useState<Record<string,string>>({});
  const [loading,   setLoading]   = useState(true);

  // B-F35 filters
  const [callerFilter, setCallerFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [search, setSearch] = useState('');

  // Reassign modal
  const [activeLead,       setActiveLead]       = useState<any>(null);
  const [isReassignOpen,   setIsReassignOpen]   = useState(false);
  const [assigneeId,       setAssigneeId]       = useState('');
  const [reassignReason,   setReassignReason]   = useState('');

  // B-F34: confirm dialog for Not Fake / Recall, with an optional reason.
  const [confirmAction, setConfirmAction] = useState<null | { kind: 'notfake' | 'recall'; attempt: any }>(null);
  const [confirmReason, setConfirmReason] = useState('');

  // B-F35: per-row busy state — one slow action no longer freezes the panel.
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // ── Fetch ─────────────────────────────────────────────────────────────────
  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      // Step 1: Get the actual flagged attempts (one row per flagged call).
      const { data: flagged, error: fcErr } = await supabase
        .from('call_attempts')
        .select('id,lead_id,user_id,duration_seconds,call_start_time')
        .eq('fake_call', true)
        .order('call_start_time', { ascending: false });
      if (fcErr) throw fcErr;

      const rows = flagged || [];
      if (rows.length === 0) {
        setAttempts([]);
        setLoading(false);
        return;
      }

      const fakeLeadIds = [...new Set(rows.map((c: any) => c.lead_id).filter(Boolean))];

      // Step 2: Fetch those leads (exclude Complete)
      const { data: leadsData, error: lErr } = await supabase
        .from('leads')
        .select('*')
        .in('id', fakeLeadIds)
        .neq('status', 'Complete');
      if (lErr) throw lErr;

      // Step 3: Employee names (assignees + callers)
      // Calling process: reassign sirf active Employees ko (Ricky,
      // 1 Jan 2027); label map alag taaki purane caller ka naam rahe.
      const [{ data: emps }, { data: labels }] = await Promise.all([
        supabase.from('user_profiles').select('id,name').eq('is_active', true).eq('role', 'employee'),
        supabase.from('user_profiles').select('id,name'),
      ]);
      const em: Record<string,string> = {};
      (labels||[]).forEach((e:any) => { em[e.id] = e.name; });
      setEmpMap(em);
      setEmployees(emps || []);

      // Enrich each attempt with its lead + names + per-lead flagged count.
      const leadMap: Record<string, any> = {};
      (leadsData||[]).forEach((l:any) => { leadMap[l.id] = l; });
      const countByLead: Record<string, number> = {};
      rows.forEach((a: any) => { countByLead[a.lead_id] = (countByLead[a.lead_id] || 0) + 1; });
      const enriched = rows
        .filter((a: any) => leadMap[a.lead_id]) // skip attempts whose lead is Complete/gone
        .map((a: any) => ({
          ...a,
          lead: leadMap[a.lead_id],
          leadName: leadMap[a.lead_id].name,
          leadPhone: leadMap[a.lead_id].phone,
          assigneeName: em[leadMap[a.lead_id].assigned_to] || 'Unassigned',
          callerName: em[a.user_id] || 'Unknown',
          flaggedCount: countByLead[a.lead_id] || 1,
        }));
      setAttempts(enriched);
    } catch (e: any) {
      toast.error('Failed to fetch: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // ── B-F35: filtered attempts ──
  const filteredAttempts = useMemo(() => {
    return attempts.filter((a: any) => {
      if (callerFilter !== 'all' && a.user_id !== callerFilter) return false;
      if (dateFilter && a.call_start_time) {
        const d = new Date(a.call_start_time);
        const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (day !== dateFilter) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!`${a.leadName} ${a.leadPhone}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [attempts, callerFilter, dateFilter, search]);

  const flaggedLeadCount = useMemo(
    () => new Set(attempts.map((a: any) => a.lead_id)).size,
    [attempts]
  );

  // Callers present in the current flagged set (for the filter list).
  const callerOptions = useMemo(() => {
    const ids = [...new Set(attempts.map((a: any) => a.user_id).filter(Boolean))];
    return ids.map((id: string) => ({ id, name: empMap[id] || 'Unknown' }));
  }, [attempts, empMap]);

  // ── B-F34: append an optional review reason to the lead's notes ──
  const appendReviewNote = async (lead: any, reason: string) => {
    const text = reason.trim();
    if (!text) return;
    const note = `${lead.notes ? lead.notes + '\n' : ''}[Fake-call review] ${text}`;
    await supabase.from('leads').update({ notes: note }).eq('id', lead.id);
  };

  // ── Action 1: Not Fake (this attempt only) ────────────────────────────────
  const doNotFake = async (attempt: any, reason: string) => {
    const key = `notfake:${attempt.id}`;
    setBusyKey(key);
    try {
      const { error } = await supabase
        .from('call_attempts')
        .update({ fake_call: false })
        .eq('id', attempt.id);
      if (error) throw error;
      await appendReviewNote(attempt.lead, reason);
      toast.success(`"${attempt.leadName}" cleared — not a fake call ✅`);
      fetchAll();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  // ── Action 2: Recall (lead-level) ─────────────────────────────────────────
  const doRecall = async (attempt: any, reason: string) => {
    const key = `recall:${attempt.id}`;
    setBusyKey(key);
    try {
      await supabase.from('call_attempts').update({ fake_call: false }).eq('lead_id', attempt.lead_id);
      const { error } = await supabase.from('leads')
        .update({ pending_recall: true, status: 'Not Connected' })
        .eq('id', attempt.lead_id);
      if (error) throw error;
      await appendReviewNote(attempt.lead, reason);
      toast.success(`"${attempt.leadName}" marked for recall 🔁`);
      fetchAll();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  // ── Action 3: Reassign ────────────────────────────────────────────────────
  const handleReassign = async () => {
    if (!activeLead || !assigneeId) return;
    const key = `reassign:${activeLead.id}`;
    setBusyKey(key);
    try {
      await supabase.from('call_attempts').update({ fake_call: false }).eq('lead_id', activeLead.id);
      const { error } = await supabase.from('leads').update({
        status:        'Fresh',
        assigned_to:   assigneeId,
        pending_recall: false,
      }).eq('id', activeLead.id);
      if (error) throw error;
      await appendReviewNote(activeLead, reassignReason);
      toast.success(`"${activeLead.name}" reassigned as Fresh lead ✅`);
      setIsReassignOpen(false);
      setActiveLead(null);
      setAssigneeId('');
      setReassignReason('');
      fetchAll();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const confirmDialogAction = async () => {
    if (!confirmAction) return;
    const { kind, attempt } = confirmAction;
    setConfirmAction(null);
    if (kind === 'notfake') await doNotFake(attempt, confirmReason);
    else await doRecall(attempt, confirmReason);
    setConfirmReason('');
  };

  const isBusy = (key: string) => busyKey === key;

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="bg-red-50 dark:bg-red-950/20 border-b border-red-100 dark:border-red-900">
          <div className="flex items-start justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2">
              <PhoneOff className="h-5 w-5 text-red-500" />
              <div>
                <CardTitle>Fake Call Validation Gate</CardTitle>
                <CardDescription className="mt-0.5">
                  Leads flagged for calls under {FAKE_CALL_THRESHOLD_SECONDS}s — review and decide next action.
                  Each row is one flagged call, with its own duration and time.
                  No lead is deleted from here.
                </CardDescription>
              </div>
            </div>
            {attempts.length > 0 && (
              <Badge variant="destructive" className="text-sm px-3 py-1">
                {attempts.length} flagged call{attempts.length === 1 ? '' : 's'} · {flaggedLeadCount} lead{flaggedLeadCount === 1 ? '' : 's'}
              </Badge>
            )}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap gap-3 mt-3 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
              <strong>Not Fake</strong> — clear this call only, lead untouched
            </span>
            <span className="flex items-center gap-1.5">
              <RefreshCcw className="h-3.5 w-3.5 text-blue-600" />
              <strong>Recall</strong> — clear flags + mark pending recall
            </span>
            <span className="flex items-center gap-1.5">
              <UserPlus className="h-3.5 w-3.5 text-purple-600" />
              <strong>Reassign</strong> — reset to Fresh + new employee
            </span>
          </div>

          {/* B-F35: filters */}
          {attempts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <div className="relative">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search lead / phone…"
                  className="h-8 w-44 pl-8 text-xs bg-white dark:bg-slate-900"
                />
              </div>
              <Select value={callerFilter} onValueChange={setCallerFilter}>
                <SelectTrigger className="h-8 w-44 text-xs bg-white dark:bg-slate-900">
                  <SelectValue placeholder="Called by (all)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Called by: all</SelectItem>
                  {callerOptions.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="h-8 w-40 text-xs bg-white dark:bg-slate-900"
                title="Filter by call date"
              />
              {(callerFilter !== 'all' || dateFilter || search.trim()) && (
                <Button
                  variant="ghost" size="sm" className="h-8 text-xs gap-1"
                  onClick={() => { setCallerFilter('all'); setDateFilter(''); setSearch(''); }}
                >
                  <X className="h-3.5 w-3.5" /> Clear
                </Button>
              )}
              <span className="text-xs text-slate-400 ml-auto">
                Showing {filteredAttempts.length} of {attempts.length}
              </span>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {/* ── Desktop Table ── */}
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-slate-50 dark:bg-slate-900">
                  <TableHead>Lead</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Assigned To</TableHead>
                  <TableHead>Called By</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Detected At</TableHead>
                  <TableHead className="text-right min-w-[280px]">Admin Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-16 text-center text-slate-400">
                      Scanning for suspicious activity...
                    </TableCell>
                  </TableRow>
                ) : filteredAttempts.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-16 text-center">
                      <ShieldCheck className="h-10 w-10 text-green-400 mx-auto mb-2" />
                      <p className="text-slate-400 font-medium">
                        {attempts.length === 0 ? 'All clear — no fake calls detected' : 'No flagged calls match these filters'}
                      </p>
                    </TableCell>
                  </TableRow>
                ) : filteredAttempts.map(attempt => (
                  <TableRow key={attempt.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                    <TableCell className="font-semibold">
                      {attempt.leadName}
                      {attempt.flaggedCount > 1 && (
                        <Badge variant="outline" className="ml-2 text-[10px]" title={`${attempt.flaggedCount} flagged calls for this lead`}>
                          ×{attempt.flaggedCount} flagged
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-sm">{attempt.leadPhone}</TableCell>
                    <TableCell className="text-sm italic text-slate-600 dark:text-slate-400">
                      {attempt.assigneeName}
                    </TableCell>
                    <TableCell className="text-sm text-slate-600 dark:text-slate-400">
                      {attempt.callerName}
                    </TableCell>
                    <TableCell>
                      <Badge variant="destructive" className="animate-pulse font-mono">
                        {attempt.duration_seconds ?? 0}s
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-slate-400">
                      {attempt.call_start_time
                        ? format(new Date(attempt.call_start_time), 'HH:mm dd/MM/yy')
                        : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1.5 flex-wrap">
                        <Button size="sm" className="h-8 gap-1 bg-green-600 hover:bg-green-700 text-white text-xs"
                          disabled={isBusy(`notfake:${attempt.id}`)}
                          onClick={() => { setConfirmReason(''); setConfirmAction({ kind: 'notfake', attempt }); }}
                          title="Mark this call as genuine — remove only this call from the list">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {isBusy(`notfake:${attempt.id}`) ? 'Working…' : 'Not Fake'}
                        </Button>
                        <Button variant="outline" size="sm"
                          className="h-8 gap-1 text-blue-600 border-blue-200 hover:bg-blue-50 text-xs"
                          disabled={isBusy(`recall:${attempt.id}`)}
                          onClick={() => { setConfirmReason(''); setConfirmAction({ kind: 'recall', attempt }); }}
                          title="Clear flags + mark for recall by same employee">
                          <RefreshCcw className="h-3.5 w-3.5" />
                          {isBusy(`recall:${attempt.id}`) ? 'Working…' : 'Recall'}
                        </Button>
                        <Button variant="outline" size="sm"
                          className="h-8 gap-1 text-purple-600 border-purple-200 hover:bg-purple-50 text-xs"
                          disabled={isBusy(`reassign:${attempt.lead_id}`)}
                          onClick={() => { setActiveLead({ ...attempt.lead, assigneeName: attempt.assigneeName }); setAssigneeId(attempt.lead.assigned_to || ''); setReassignReason(''); setIsReassignOpen(true); }}
                          title="Reset to Fresh + assign to different employee">
                          <UserPlus className="h-3.5 w-3.5" />Reassign
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* ── Mobile Card View — FIXED layout ── */}
          <div className="md:hidden">
            {loading ? (
              <div className="py-16 text-center text-slate-400">
                Scanning for suspicious activity...
              </div>
            ) : filteredAttempts.length === 0 ? (
              <div className="py-16 text-center">
                <ShieldCheck className="h-10 w-10 text-green-400 mx-auto mb-2" />
                <p className="text-slate-400 font-medium">
                  {attempts.length === 0 ? 'All clear — no fake calls detected' : 'No flagged calls match these filters'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredAttempts.map(attempt => (
                  <div key={attempt.id} className="p-4 space-y-3">
                    {/* Lead Info */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white">
                          {attempt.leadName}
                          {attempt.flaggedCount > 1 && (
                            <span className="ml-2 text-[10px] font-semibold text-red-600">×{attempt.flaggedCount} flagged</span>
                          )}
                        </p>
                        <p className="text-xs font-mono text-slate-500">{attempt.leadPhone}</p>
                        <p className="text-xs text-slate-400 mt-0.5 italic">{attempt.assigneeName} · called by {attempt.callerName}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <Badge variant="destructive" className="font-mono animate-pulse">
                          {attempt.duration_seconds ?? 0}s
                        </Badge>
                        <p className="text-[10px] text-slate-400 mt-1">
                          {attempt.call_start_time
                            ? format(new Date(attempt.call_start_time), 'HH:mm dd/MM/yy')
                            : '—'}
                        </p>
                      </div>
                    </div>

                    {/* Action Buttons — full width grid on mobile */}
                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        size="sm"
                        className="h-9 gap-1 bg-green-600 hover:bg-green-700 text-white text-[11px] font-bold w-full justify-center"
                        disabled={isBusy(`notfake:${attempt.id}`)}
                        onClick={() => { setConfirmReason(''); setConfirmAction({ kind: 'notfake', attempt }); }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>Not Fake</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9 gap-1 text-blue-600 border-blue-200 hover:bg-blue-50 text-[11px] font-bold w-full justify-center dark:border-blue-800 dark:text-blue-400"
                        disabled={isBusy(`recall:${attempt.id}`)}
                        onClick={() => { setConfirmReason(''); setConfirmAction({ kind: 'recall', attempt }); }}
                      >
                        <RefreshCcw className="h-3.5 w-3.5 shrink-0" />
                        <span>Recall</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9 gap-1 text-purple-600 border-purple-200 hover:bg-purple-50 text-[11px] font-bold w-full justify-center dark:border-purple-800 dark:text-purple-400"
                        disabled={isBusy(`reassign:${attempt.lead_id}`)}
                        onClick={() => {
                          setActiveLead({ ...attempt.lead, assigneeName: attempt.assigneeName });
                          setAssigneeId(attempt.lead.assigned_to || '');
                          setReassignReason('');
                          setIsReassignOpen(true);
                        }}
                      >
                        <UserPlus className="h-3.5 w-3.5 shrink-0" />
                        <span>Reassign</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── B-F34: Not Fake / Recall confirm dialog with optional reason ── */}
      <Dialog open={!!confirmAction} onOpenChange={v => { if (!v) { setConfirmAction(null); setConfirmReason(''); }}}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>
              {confirmAction?.kind === 'notfake' ? 'Mark call as Not Fake?' : 'Mark lead for recall?'}
            </DialogTitle>
            <DialogDescription>
              {confirmAction?.kind === 'notfake'
                ? `Only this ${confirmAction?.attempt?.duration_seconds ?? 0}s call will be cleared. Other flagged calls for “${confirmAction?.attempt?.leadName}” stay in the list.`
                : `All fake flags for “${confirmAction?.attempt?.leadName}” will be cleared and the lead marked for recall.`}
            </DialogDescription>
          </DialogHeader>
          <div className="py-3">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">
              Reason / remark (optional — saved to the lead’s notes)
            </label>
            <Input
              value={confirmReason}
              onChange={(e) => setConfirmReason(e.target.value)}
              placeholder="e.g. Genuine short call — customer hung up"
              className="text-sm"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { setConfirmAction(null); setConfirmReason(''); }}>
              Cancel
            </Button>
            <Button
              className={confirmAction?.kind === 'notfake' ? 'bg-green-600 hover:bg-green-700' : ''}
              onClick={confirmDialogAction}
            >
              {confirmAction?.kind === 'notfake' ? 'Clear this call' : 'Mark for recall'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Reassign Modal ── */}
      <Dialog open={isReassignOpen} onOpenChange={v => { if (!v) { setIsReassignOpen(false); setActiveLead(null); setAssigneeId(''); setReassignReason(''); }}}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-purple-600" />
              Reassign as Fresh Lead
            </DialogTitle>
            <DialogDescription>
              Lead will be reset to <strong>Fresh</strong> status and all fake call flags will be cleared.
              Choose which employee should get this lead.
            </DialogDescription>
          </DialogHeader>

          <div className="py-3 space-y-3">
            {/* Lead info */}
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700">
              <p className="font-bold text-slate-900 dark:text-white">{activeLead?.name}</p>
              <p className="text-xs text-slate-500 font-mono">{activeLead?.phone}</p>
              <p className="text-xs text-slate-400 mt-1">
                Currently: <span className="italic">{activeLead?.assigneeName}</span>
              </p>
            </div>

            {/* Employee select */}
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">
                Assign To Employee
              </label>
              <Select value={assigneeId} onValueChange={setAssigneeId}>
                <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
                <SelectContent>
                  {employees.map(emp => (
                    <SelectItem key={emp.id} value={emp.id}>
                      {emp.name}
                      {emp.id === activeLead?.assigned_to && ' (current)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* B-F34: optional reason, saved to the lead's notes */}
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">
                Reason / remark (optional — saved to the lead’s notes)
              </label>
              <Input
                value={reassignReason}
                onChange={(e) => setReassignReason(e.target.value)}
                placeholder="e.g. Reassigned after review"
                className="text-sm"
              />
            </div>

            {/* What will happen */}
            <div className="text-xs text-slate-400 space-y-0.5 bg-purple-50 dark:bg-purple-950/20 border border-purple-100 dark:border-purple-900 rounded-lg p-3">
              <p>✅ Lead status → <strong>Fresh</strong></p>
              <p>✅ Fake call history → cleared (call_attempts)</p>
              <p>✅ Pending recall → reset</p>
              <p>✅ Lead stays in system safely</p>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsReassignOpen(false)} disabled={!!busyKey}>
              Cancel
            </Button>
            <Button
              className="bg-purple-600 hover:bg-purple-700"
              onClick={handleReassign}
              disabled={!assigneeId || !!busyKey}
            >
              {busyKey ? 'Processing...' : 'Reassign as Fresh'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default FakeCallsPanel;
