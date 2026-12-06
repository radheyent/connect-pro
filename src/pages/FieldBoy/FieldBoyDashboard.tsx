import React, { useState, useEffect, useCallback, useRef } from 'react';
import { supabase, Lead } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogHeader, 
  DialogTitle, 
  DialogFooter
} from '@/components/ui/dialog';
import { Phone, CheckCircle2, Search, RefreshCw, XCircle, MapPin, Navigation, ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';

const PAGE_SIZE = 20;

// B-F14: elapsed wait in whole calendar days (0 = created today).
const waitDays = (created: string | null | undefined): number => {
  if (!created) return 0;
  const d = new Date(created);
  if (isNaN(d.getTime())) return 0;
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.round((today - start) / 86400000));
};

const FieldBoyDashboard: React.FC = () => {
  const { user } = useAuth();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [searchRaw, setSearchRaw] = useState('');
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const searchTimer = useRef<any>(null);

  const [isResubmitModalOpen, setIsResubmitModalOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [detailLead, setDetailLead] = useState<any>(null);
  const [empMap, setEmpMap] = useState<Record<string,string>>({});
  const [activeLead, setActiveLead] = useState<Lead | null>(null);
  const [resubmitReason, setResubmitReason] = useState('Resubmission');
  const [confirmAction, setConfirmAction] = useState<'complete' | 'cancel' | null>(null);

  // Debounced search — resets to page 1, then the fetch effect runs.
  const handleSearchChange = useCallback((v: string) => {
    setSearchRaw(v);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => { setSearch(v); setPage(1); }, 300);
  }, []);

  // B-F13: server-side pagination — only one page of Interested leads is
  // fetched, with an exact count. NOTE on scoping: this desk is intentionally
  // shared — there is no per-field-boy assignment column on `leads`
  // (only `assigned_to`, the owning employee), so the list cannot be scoped
  // to "my leads" without a new assignment column + workflow. That needs
  // Ricky's decision; pagination is the safe half of this point.
  const fetchLeads = useCallback(async () => {
    setLoading(true);
    try {
      const from = (page - 1) * PAGE_SIZE;
      let query = supabase
        .from('leads').select('*', { count: 'exact' }).eq('status', 'Interested');
      const q = search.trim();
      if (q) query = query.or(`name.ilike.%${q}%,phone.ilike.%${q}%`);
      const { data, error, count } = await query
        .order('important', { ascending: false })
        .order('created_date', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;

      // Fetch employee names
      const { data: emps } = await supabase.from('user_profiles').select('id,name');
      const map: Record<string,string> = {};
      (emps||[]).forEach((e:any) => { map[e.id] = e.name; });
      setEmpMap(map);
      setLeads(data || []);
      setTotalCount(count ?? 0);
    } catch (error: any) {
      toast.error('Fetch failed');
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    fetchLeads();
  }, [fetchLeads]);

  // After a lead leaves the Interested list (Done / Cancel / Resubmit), go
  // back a page if this page just became empty instead of showing "All leads
  // are closed" while other pages still have leads.
  const refreshAfterRemoval = () => {
    if (leads.length <= 1 && page > 1) setPage(page - 1);
    else fetchLeads();
  };

  const markAsComplete = async (leadId: string) => {
    try {
      const { error } = await supabase
        .from('leads')
        .update({ 
          status: 'Complete',
          completed_date: new Date().toISOString()
        })
        .eq('id', leadId);

      if (error) throw error;
      toast.success('Lead marked as Complete!');
      refreshAfterRemoval();
    } catch (error) {
      toast.error('Operation failed');
    }
  };
  
  const handleCancel = async (leadId: string) => {
    try {
      const { error } = await supabase
        .from('leads')
        .update({ 
          status: 'Not Interested'
        })
        .eq('id', leadId);

      if (error) throw error;
      toast.info('Lead canceled and moved to Not Interested');
      refreshAfterRemoval();
    } catch (error) {
      toast.error('Operation failed');
    }
  };

  const handleConfirmAction = async () => {
    if (!activeLead || !confirmAction) return;
    const leadId = activeLead.id;
    const action = confirmAction;
    setConfirmAction(null);
    if (action === 'complete') {
      await markAsComplete(leadId);
    } else {
      await handleCancel(leadId);
    }
  };

  const handleResubmit = async () => {
    if (!activeLead) return;
    try {
      const currentNotes = activeLead.notes ? `${activeLead.notes} | ` : '';
      
      const { error } = await supabase
        .from('leads')
        .update({ 
          status: 'Follow-up',
          follow_up_date: null,
          follow_up_time: null,
          notes: `${currentNotes}Resubmission Note: ${resubmitReason || 'Resubmission'}`
        })
        .eq('id', activeLead.id);

      if (error) throw error;
      toast.success('Lead successfully resubmitted to employee followup.');
      setIsResubmitModalOpen(false);
      refreshAfterRemoval();
    } catch (error) {
      toast.error('Operation failed');
    }
  };

  // Search is server-side now (B-F13) — `leads` is already the filtered page.
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
        <h1 className="text-2xl font-bold">Field Closure Desk</h1>
        <div className="flex w-full md:w-auto items-center gap-2">
          <Input
            placeholder="Find lead to close..."
            className="flex-1 md:w-80"
            value={searchRaw}
            onChange={(e) => handleSearchChange(e.target.value)}
          />
          <Button variant="outline" size="icon" onClick={fetchLeads} className="shrink-0">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[120px]">Customer</TableHead>
                  <TableHead className="min-w-[120px]">Phone</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Wait Time</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={6} className="text-center py-10">Syncing sales data...</TableCell></TableRow>
                ) : leads.length === 0 ? (
                  <TableRow><TableCell colSpan={6} className="text-center py-10 text-muted-foreground">All leads are closed.</TableCell></TableRow>
                ) : (
                  leads.map((lead) => (
                    <TableRow key={lead.id}>
                      <TableCell className="font-medium">
                        <button className="flex items-center gap-2 hover:underline text-left" onClick={() => { setDetailLead({...lead, assigned_user_name: empMap[lead.assigned_to] || 'Unassigned'}); setIsDetailOpen(true); }}>
                          {lead.name}
                          {lead.important && <Badge variant="destructive" className="h-2 w-2 p-0 rounded-full" title="Important" />}
                          {lead.location_link && <MapPin className="h-3 w-3 text-blue-500" title="Location attached" />}
                        </button>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{lead.phone}</TableCell>
                      <TableCell className="text-xs font-semibold text-slate-700">
                        {empMap[lead.assigned_to] || '--'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={lead.status === 'Interested' ? 'default' : 'secondary'} className="text-[10px]">
                          {lead.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {(() => { const days = waitDays(lead.created_date); return (
                          <div className="text-xs">
                            <span className="font-semibold text-slate-700">{days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`}</span>
                            <span className="block text-[10px] text-muted-foreground">{format(new Date(lead.created_date), 'dd MMM')}</span>
                            {days >= 14 ? <Badge variant="destructive" className="text-[9px] mt-0.5">Waiting 14+ days</Badge>
                              : days >= 7 ? <Badge className="text-[9px] mt-0.5 bg-amber-500 hover:bg-amber-600">Waiting 7+ days</Badge> : null}
                          </div> ); })()}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                           <Button 
                             size="sm" 
                             className="bg-emerald-600 hover:bg-emerald-700 h-8 gap-1 px-2 sm:px-3 text-[11px]"
                             onClick={() => {
                               setActiveLead(lead);
                               setConfirmAction('complete');
                             }}
                           >
                             <CheckCircle2 className="h-3.5 w-3.5" />
                             <span className="hidden xs:inline">Done</span>
                           </Button>
                           <Button 
                             size="sm" 
                             variant="outline"
                             className="h-8 gap-1 px-2 sm:px-3 text-[11px] border-blue-200 text-blue-700 hover:bg-blue-50"
                             onClick={() => {
                               setActiveLead(lead);
                               setResubmitReason('Resubmission');
                               setIsResubmitModalOpen(true);
                             }}
                           >
                             <RefreshCw className="h-3.5 w-3.5" />
                             <span className="hidden xs:inline">Resubmit</span>
                           </Button>
                           <Button 
                             size="sm" 
                             variant="outline"
                             className="h-8 gap-1 px-2 sm:px-3 text-[11px] border-red-200 text-red-700 hover:bg-red-50"
                             onClick={() => {
                               setActiveLead(lead);
                               setConfirmAction('cancel');
                             }}
                           >
                             <XCircle className="h-3.5 w-3.5" />
                           </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* B-F13: pagination — count + Prev/Next */}
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>Showing <strong className="text-slate-600">{totalCount}</strong> open leads</span>
        {totalPages > 1 && (
          <span className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page === 1} onClick={() => setPage(p => p - 1)}>
              <ChevronLeft className="h-3.5 w-3.5 mr-1" />Prev
            </Button>
            <span>Page {page} of {totalPages}</span>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page === totalPages} onClick={() => setPage(p => p + 1)}>
              Next<ChevronRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </span>
        )}
      </div>

      {/* Lead Detail Modal */}
      <Dialog open={isDetailOpen} onOpenChange={setIsDetailOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {detailLead?.name}
              {detailLead?.important && <Badge variant="destructive" className="text-[10px]">Important</Badge>}
            </DialogTitle>
          </DialogHeader>
          {detailLead && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div><p className="text-xs text-slate-400 uppercase">Phone</p><p className="font-mono font-bold">{detailLead.phone}</p></div>
                <div><p className="text-xs text-slate-400 uppercase">Matching No.</p><p className="font-mono">{detailLead.matching_number || '—'}</p></div>
                <div><p className="text-xs text-slate-400 uppercase">Operator</p><p>{detailLead.current_operator || '—'}</p></div>
                <div><p className="text-xs text-slate-400 uppercase">Status</p><Badge variant="default" className="text-[10px]">{detailLead.status}</Badge></div>
                <div><p className="text-xs text-slate-400 uppercase">Assigned Employee</p><p className="font-semibold text-blue-700">{detailLead.assigned_user_name}</p></div>
                <div><p className="text-xs text-slate-400 uppercase">Created</p><p>{detailLead.created_date ? format(new Date(detailLead.created_date), 'dd MMM yyyy') : '—'}</p></div>
                {detailLead.follow_up_date && (
                  <div><p className="text-xs text-slate-400 uppercase">Follow-up</p><p>{format(new Date(detailLead.follow_up_date), 'dd MMM yyyy')} {detailLead.follow_up_time || ''}</p></div>
                )}
              </div>
              {detailLead.notes && (
                <div><p className="text-xs text-slate-400 uppercase mb-1">Notes</p><p className="bg-slate-50 rounded p-2 text-xs">{detailLead.notes}</p></div>
              )}
              {detailLead.location_link && (
                <a
                  href={detailLead.location_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl py-3 text-sm shadow-sm transition-colors"
                >
                  <Navigation className="h-4 w-4" /> Get Directions
                </a>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDetailOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isResubmitModalOpen} onOpenChange={setIsResubmitModalOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Resubmit Lead</DialogTitle>
            <DialogDescription>
              This lead will be returned to {activeLead ? (empMap[activeLead.assigned_to] || 'the employee') : ''} as a Follow-up.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Review Reason (Optional)</label>
              <Input 
                value={resubmitReason}
                onChange={(e) => setResubmitReason(e.target.value)}
                placeholder="Resubmission"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsResubmitModalOpen(false)}>Cancel</Button>
            <Button onClick={handleResubmit}>Confirm Resubmit</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Done / Cancel Dialog */}
      <Dialog open={confirmAction !== null} onOpenChange={(open) => { if (!open) setConfirmAction(null); }}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>
              {confirmAction === 'complete' ? 'Mark Lead as Complete?' : 'Cancel Lead?'}
            </DialogTitle>
            <DialogDescription>
              {confirmAction === 'complete'
                ? `Mark ${activeLead?.name || 'this lead'}${activeLead?.phone ? ` (${activeLead.phone})` : ''} as Complete?`
                : `Cancel ${activeLead?.name || 'this lead'}${activeLead?.phone ? ` (${activeLead.phone})` : ''}? This lead will be moved to Not Interested.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button>
            {confirmAction === 'complete' ? (
              <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={handleConfirmAction}>Confirm Done</Button>
            ) : (
              <Button variant="destructive" onClick={handleConfirmAction}>Confirm Cancel</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default FieldBoyDashboard;

