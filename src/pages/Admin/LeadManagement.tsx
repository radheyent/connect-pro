import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Plus, Upload, Download, Search, UserPlus, Trash2, Edit, Info, Clock, X, AlertTriangle, ChevronLeft, ChevronRight, ClipboardPaste, ArrowLeft, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import StatusSelect from '@/components/StatusSelect';

const PAGE_SIZE = 50;

// B-F25: phones are stored as plain 10-digit numbers. Normalise user input
// (strip spaces/dashes, drop a leading 91 country code) before validating.
const normalizePhone = (raw: string): string => {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
};

// B-F23: a real CSV parser — quoted fields may contain commas,
// "" inside a quoted field is one quote, \r\n line endings.
const parseCsvText = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c === '\r') { /* skip — \r\n line ending */ }
    else cur += c;
  }
  if (cur !== '' || row.length > 0) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
};

// B-F25 (slow-fix, Dec 2026): duplicate check — matches stored phones even
// if they were saved with a country code, by comparing normalised last-10
// digits. The old `.ilike('phone', '%digits%')` was a leading-wildcard
// pattern scan of the whole leads table on every save; an exact match on
// the normalised number and its common country-code variants is the same
// check without the scan. The JS normalise comparison below stays the
// final arbiter, so a stored number with separators still matches.
const findDuplicatePhone = async (digits: string, excludeId?: string) => {
  const { data } = await supabase.from('leads').select('id,name,phone,status')
    .in('phone', [digits, `91${digits}`, `+91${digits}`, `0${digits}`]).limit(5);
  return (data || []).find((r: any) => r.id !== excludeId && normalizePhone(r.phone || '') === digits) || null;
};

const STATUS_COLORS: Record<string, string> = {
  'Fresh':          'bg-sky-100 text-sky-700',
  'Not Connected':  'bg-slate-100 text-slate-600',
  'Interested':     'bg-green-100 text-green-700',
  'Not Interested': 'bg-orange-100 text-orange-700',
  'Follow-up':      'bg-blue-100 text-blue-700',
  'Complete':       'bg-emerald-600 text-white',
};

const TABS = ['All','Fresh','Not Connected','Interested','Not Interested','Follow-up','Complete'] as const;

// ── Isolated Add Lead Form (no re-render of parent table) ────────────────────
const AddLeadForm: React.FC<{ employees: any[]; onClose: () => void; onSuccess: () => void }> = ({ employees, onClose, onSuccess }) => {
  const [form, setForm] = useState({ name:'', phone:'', matching_number:'', current_operator:'', important: false, assigned_to: '' });
  const [saving, setSaving] = useState(false);
  // B-F25: duplicate-phone warning (not a block) — the admin can still save
  // after ticking "Save anyway".
  const [dupWarning, setDupWarning] = useState<any>(null);
  const [saveAnyway, setSaveAnyway] = useState(false);

  const set = (k: string, v: any) => setForm(p => ({ ...p, [k]: v }));

  const handleAdd = async () => {
    if (!form.name.trim() || !form.phone.trim()) { toast.error('Name and Phone required'); return; }
    // B-F25: 10-digit validation on the normalised number.
    const digits = normalizePhone(form.phone);
    if (digits.length !== 10) { toast.error('Phone must be 10 digits'); return; }
    if (!saveAnyway) {
      const dup = await findDuplicatePhone(digits);
      if (dup) { setDupWarning(dup); return; }
    }
    setSaving(true);
    try {
      const { error } = await supabase.from('leads').insert([{
        name: form.name.trim(),
        phone: digits,
        matching_number: form.matching_number || null,
        current_operator: form.current_operator || null,
        important: form.important,
        assigned_to: form.assigned_to || null,
        status: 'Fresh',
        created_date: new Date().toISOString(),
      }]);
      if (error) throw error;
      toast.success('Lead added');
      onSuccess();
      onClose();
    } catch (e: any) { toast.error(e.message); }
    finally { setSaving(false); }
  };

  return (
    <>
      <DialogHeader><DialogTitle>Add New Lead</DialogTitle></DialogHeader>
      <div className="grid grid-cols-2 gap-3 py-4">
        <div><label className="text-xs font-medium text-slate-600 mb-1 block">Name *</label>
          <Input value={form.name} onChange={e => set('name', e.target.value)} placeholder="Customer name" autoFocus /></div>
        <div><label className="text-xs font-medium text-slate-600 mb-1 block">Phone *</label>
          <Input value={form.phone} onChange={e => { set('phone', e.target.value); setDupWarning(null); setSaveAnyway(false); }} placeholder="10-digit mobile number" /></div>
        <div><label className="text-xs font-medium text-slate-600 mb-1 block">Matching Number</label>
          <Input value={form.matching_number} onChange={e => set('matching_number', e.target.value)} /></div>
        <div><label className="text-xs font-medium text-slate-600 mb-1 block">Operator</label>
          <Input value={form.current_operator} onChange={e => set('current_operator', e.target.value)} /></div>
        <div className="col-span-2"><label className="text-xs font-medium text-slate-600 mb-1 block">Assign To</label>
          <Select value={form.assigned_to} onValueChange={v => set('assigned_to', v)}>
            <SelectTrigger><SelectValue placeholder="Leave unassigned" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="_none">— Unassigned</SelectItem>
              {employees.map(e => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select></div>
        <div className="col-span-2 flex items-center gap-2">
          <Checkbox id="imp" checked={form.important} onCheckedChange={v => set('important', !!v)} />
          <label htmlFor="imp" className="text-sm text-slate-700">Mark as Important</label>
        </div>
      </div>
      {dupWarning && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 space-y-2">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" /> This phone already exists: {dupWarning.name} ({dupWarning.phone}) — {dupWarning.status || 'Fresh'}</p>
          <label className="flex items-center gap-2 cursor-pointer">
            <Checkbox checked={saveAnyway} onCheckedChange={v => setSaveAnyway(!!v)} />
            <span>Save anyway — create a duplicate lead</span>
          </label>
        </div>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={handleAdd} disabled={saving}>{saving ? 'Adding...' : 'Add Lead'}</Button>
      </DialogFooter>
    </>
  );
};

// ── Paste Leads (copy-paste bulk entry) ──────────────────────────────────────
// Format, 5 lines per lead, no blank line needed between records:
//   Line 1: Customer Name
//   Line 2: Customer Mobile Number
//   Line 3: Operator MatchingNumber   (e.g. "Jio 9012345678")
//   Line 4: Notes
//   Line 5: Employee Name to assign (must match an existing employee name)
interface DraftLead {
  name: string; phone: string; current_operator: string; matching_number: string;
  notes: string; assigned_to: string; matched: boolean;
  // B-F24: phoneValid = 10 digits after normalisation; matchNote explains
  // how the employee was found ("fuzzy") so the admin can double-check it.
  phoneValid: boolean; matchNote: string;
}

// Name matching that tolerates spaces/punctuation differences:
// "Manisha 1" == "Manisha1", "manisha josrotia" finds "Manisha Josrotia".
const normName = (s: string) => (s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

// Exact match first; then a contains match — but ONLY when exactly one
// candidate matches, so "Manisha" never silently picks Manisha 1 over
// Manisha 2 (ambiguous names stay unmatched for the admin to pick).
const findEmployee = (typed: string, employees: any[]): { emp: any | null; fuzzy: boolean } => {
  const t = normName(typed);
  if (!t) return { emp: null, fuzzy: false };
  const exact = employees.find(e => normName(e.name || '') === t);
  if (exact) return { emp: exact, fuzzy: false };
  if (t.length < 3) return { emp: null, fuzzy: false };
  const contains = employees.filter(e => {
    const n = normName(e.name || '');
    return n.includes(t) || t.includes(n);
  });
  if (contains.length === 1) return { emp: contains[0], fuzzy: true };
  return { emp: null, fuzzy: false };
};

// Strip country code / trunk prefix so "919876543210" and "09876543210"
// both become the 10-digit number. Valid only when exactly 10 digits remain.
const normPhone = (raw: string) => {
  let d = raw.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
};

const parsePasteBlock = (text: string, employees: any[]): { drafts: DraftLead[]; leftover: number } => {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  const drafts: DraftLead[] = [];
  let i = 0;
  for (; i + 5 <= lines.length; i += 5) {
    const [nameLine, phoneLine, opLine, notesLine, empLine] = lines.slice(i, i + 5);

    // Name: strip a leading label like "Name", "Customer Name", "Cust Name" if present
    const name = nameLine.replace(/^(customer\s*name|cust\s*name|full\s*name|name)\s*[:\-]?\s*/i, '').trim();

    // Phone: any label (PH, Phone, Mobile, No.) is just letters — stripping all non-digits handles it either way
    const phone = normPhone(phoneLine);
    const phoneValid = /^\d{10}$/.test(phone);

    // Operator line: first word is the operator; the LAST run of 6+ digits is the matching number.
    // Filler words in between (port / ported / priped / any typo) are ignored automatically.
    const opWordMatch = opLine.match(/^([A-Za-z]+)/);
    const operator = opWordMatch ? opWordMatch[1] : '';
    const numMatches = opLine.match(/\d{6,}/g);
    const matchingNumber = numMatches ? numMatches[numMatches.length - 1] : '';

    const { emp, fuzzy } = findEmployee(empLine, employees);
    drafts.push({
      name, phone, current_operator: operator, matching_number: matchingNumber,
      notes: notesLine, assigned_to: emp?.id || '', matched: !!emp,
      phoneValid,
      matchNote: emp && fuzzy ? `Matched "${emp.name}" (fuzzy — please check)` : '',
    });
  }
  return { drafts, leftover: lines.length - i };
};

const PasteLeadsFlow: React.FC<{ employees: any[]; onClose: () => void; onSuccess: () => void }> = ({ employees, onClose, onSuccess }) => {
  const [step, setStep] = useState<'paste' | 'review'>('paste');
  const [rawText, setRawText] = useState('');
  const [drafts, setDrafts] = useState<DraftLead[]>([]);
  const [leftover, setLeftover] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const handleParse = () => {
    if (!rawText.trim()) { toast.error('Pehle text paste karo'); return; }
    const { drafts: parsed, leftover: extra } = parsePasteBlock(rawText, employees);
    if (!parsed.length) { toast.error('Koi valid lead format me nahi mila — 5 lines per lead honi chahiye'); return; }
    setDrafts(parsed);
    setLeftover(extra);
    setStep('review');
  };

  const updateDraft = (idx: number, patch: Partial<DraftLead>) => {
    setDrafts(prev => prev.map((d, i) => i === idx ? { ...d, ...patch } : d));
  };
  const removeDraft = (idx: number) => setDrafts(prev => prev.filter((_, i) => i !== idx));

  const handleSubmitAll = async () => {
    const invalid = drafts.some(d => !d.name.trim() || !d.phone.trim());
    if (invalid) { toast.error('Har lead ka Name aur Phone zaroori hai'); return; }
    // B-F24: 10-digit phone check — block submit and point at the bad rows.
    const badPhone = drafts.findIndex(d => !d.phoneValid);
    if (badPhone >= 0) { toast.error(`Lead #${badPhone + 1}: phone must be 10 digits (found ${drafts[badPhone].phone.length || 0})`); return; }
    setSubmitting(true);
    try {
      const rows = drafts.map(d => ({
        name: d.name.trim(),
        phone: normPhone(d.phone),
        current_operator: d.current_operator.trim() || null,
        matching_number: d.matching_number.trim() || null,
        notes: d.notes.trim() || null,
        assigned_to: d.assigned_to || null,
        status: 'Fresh',
        created_date: new Date().toISOString(),
      }));
      const { error } = await supabase.from('leads').insert(rows);
      if (error) throw error;
      toast.success(`${rows.length} leads added`);
      onSuccess();
      onClose();
    } catch (e: any) { toast.error(e.message); }
    finally { setSubmitting(false); }
  };

  if (step === 'paste') {
    return (
      <>
        <DialogHeader><DialogTitle>Paste Leads</DialogTitle></DialogHeader>
        <div className="py-3 space-y-2">
          <p className="text-xs text-slate-500 leading-relaxed">
            Har lead ke liye <strong>5 lines</strong>, is order me:<br />
            1) Customer Name &nbsp; 2) Mobile Number &nbsp; 3) Operator + Matching Number (e.g. "Jio 9012345678")<br />
            4) Notes &nbsp; 5) Employee ka naam jisko assign karna hai<br />
            <span className="text-slate-400">Employee naam thoda alag bhi ho to match ho jayega (jaise "Manisha 1" / "Manisha1"); phone 10 digit ka hona chahiye.</span>
          </p>
          <textarea
            className="w-full h-64 rounded-md border border-slate-200 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder={"Ram\n9876543210\nJio 9012345678\naaj hi karna hai.\nShivani"}
            value={rawText}
            onChange={e => setRawText(e.target.value)}
            autoFocus
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleParse}>Parse & Review →</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <button onClick={() => setStep('paste')} className="text-slate-400 hover:text-slate-700"><ArrowLeft className="h-4 w-4" /></button>
          Review {drafts.length} Leads
        </DialogTitle>
        <DialogDescription>Check details, fix employee assignment if needed, then submit.</DialogDescription>
      </DialogHeader>
      {leftover > 0 && (
        <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-700">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {leftover} extra line(s) at the end ignored — incomplete lead (need 5 lines).
        </div>
      )}
      <div className="max-h-[55vh] overflow-y-auto space-y-3 py-2 pr-1">
        {drafts.map((d, idx) => (
          <div key={idx} className={cn("border rounded-lg p-3 space-y-2",
            !d.phoneValid ? "border-red-300 bg-red-50/40" :
            !d.matched && !d.assigned_to ? "border-amber-300 bg-amber-50/40" : "border-slate-200")}>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-slate-400 uppercase">Lead #{idx + 1}</span>
              <button onClick={() => removeDraft(idx)} className="text-slate-400 hover:text-red-500"><X className="h-3.5 w-3.5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="text-[10px] font-medium text-slate-500">Name *</label>
                <Input className="h-8 text-sm" value={d.name} onChange={e => updateDraft(idx, { name: e.target.value })} /></div>
              <div><label className="text-[10px] font-medium text-slate-500">Phone * {!d.phoneValid && <span className="text-red-600">— must be 10 digits</span>}</label>
                <Input className={cn("h-8 text-sm", !d.phoneValid && "border-red-400 focus-visible:ring-red-400")} value={d.phone} onChange={e => updateDraft(idx, { phone: e.target.value, phoneValid: /^\d{10}$/.test(normPhone(e.target.value)) })} /></div>
              <div><label className="text-[10px] font-medium text-slate-500">Operator</label>
                <Input className="h-8 text-sm" value={d.current_operator} onChange={e => updateDraft(idx, { current_operator: e.target.value })} /></div>
              <div><label className="text-[10px] font-medium text-slate-500">Matching Number</label>
                <Input className="h-8 text-sm" value={d.matching_number} onChange={e => updateDraft(idx, { matching_number: e.target.value })} /></div>
            </div>
            <div><label className="text-[10px] font-medium text-slate-500">Notes</label>
              <Input className="h-8 text-sm" value={d.notes} onChange={e => updateDraft(idx, { notes: e.target.value })} /></div>
            <div>
              <label className="text-[10px] font-medium text-slate-500">Assign To {!d.matched && !d.assigned_to && <span className="text-amber-600">— name match nahi hua, select karo</span>}{d.matchNote && <span className="text-blue-600"> — {d.matchNote}</span>}</label>
              <Select value={d.assigned_to || '_none'} onValueChange={v => updateDraft(idx, { assigned_to: v === '_none' ? '' : v })}>
                <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="— Unassigned" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="_none">— Unassigned</SelectItem>
                  {employees.map(e => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
        ))}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={handleSubmitAll} disabled={submitting || drafts.length === 0}>
          {submitting ? 'Submitting...' : `Submit ${drafts.length} Leads`}
        </Button>
      </DialogFooter>
    </>
  );
};

// ── Main Component ─────────────────────────────────────────────────────────────
const LeadManagement: React.FC = () => {
  const [leads, setLeads]         = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading]     = useState(true);
  const [searchRaw, setSearchRaw] = useState('');
  const [search, setSearch]       = useState('');
  const [filterTab, setFilterTab] = useState('All');
  const [empFilter, setEmpFilter] = useState('all');
  const [page, setPage]           = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [tabCounts, setTabCounts] = useState<Record<string, number>>({});
  const [selectedLeads, setSelectedLeads] = useState<string[]>([]);
  const searchTimer = useRef<any>(null);

  // Modals
  const [isAddOpen,          setIsAddOpen]          = useState(false);
  const [isPasteOpen,        setIsPasteOpen]         = useState(false);
  const [isUploadOpen,       setIsUploadOpen]        = useState(false);
  const [isAssignOpen,       setIsAssignOpen]        = useState(false);
  const [isEditOpen,         setIsEditOpen]          = useState(false);
  const [isDetailOpen,       setIsDetailOpen]        = useState(false);
  const [isDeleteSingleOpen, setIsDeleteSingleOpen]  = useState(false);
  const [isBulkDeleteOpen,   setIsBulkDeleteOpen]    = useState(false);

  const [activeLead,       setActiveLead]       = useState<any>(null);
  const [editStatus,       setEditStatus]       = useState('');
  const [editPhone,        setEditPhone]        = useState('');
  // B-F25: duplicate-phone warning (not a block) for the Edit dialog.
  const [editDupWarning,   setEditDupWarning]   = useState<any>(null);
  const [editSaveAnyway,   setEditSaveAnyway]   = useState(false);
  const [editFollowUpDate, setEditFollowUpDate] = useState('');
  const [editFollowUpTime, setEditFollowUpTime] = useState('');
  const [editNotes,        setEditNotes]        = useState('');
  const [editLocationLink, setEditLocationLink] = useState('');
  const [editAssigneeId,   setEditAssigneeId]   = useState('');
  const [assigneeId,       setAssigneeId]       = useState('');
  const [deleteSingleLead, setDeleteSingleLead] = useState<any>(null);
  const [bulkDeleteType,   setBulkDeleteType]   = useState<'selection'|'filter'>('selection');
  const [bulkStep,         setBulkStep]         = useState<1|2>(1);
  const [bulkInput,        setBulkInput]        = useState('');
  const [uploadFile,       setUploadFile]       = useState<File|null>(null);
  const [isUploading,      setIsUploading]      = useState(false);
  // B-F23: upload preview — parsed rows with per-row issues, shown
  // BEFORE anything is inserted, so duplicates / bad phones are
  // seen first. Only rows with no issues are uploaded.
  interface UploadPreviewRow {
    name: string;
    phone: string; // digits-normalised (10 digits when valid)
    matching_number: string | null;
    current_operator: string | null;
    status: string;
    notes: string | null;
    important: boolean;
    assigned_to: string | null;
    issues: string[];
    isDuplicate: boolean;
  }
  const [uploadPreview, setUploadPreview] = useState<UploadPreviewRow[] | null>(null);
  const [uploadParsing, setUploadParsing] = useState(false);
  const [uploadHeaderNote, setUploadHeaderNote] = useState('');
  const uploadValidCount = useMemo(
    () => (uploadPreview || []).filter((r) => r.name && r.phone.length === 10 && !r.isDuplicate).length,
    [uploadPreview]);
  const [isDeleting,       setIsDeleting]       = useState(false);

  // Debounced search
  const handleSearchChange = useCallback((v: string) => {
    setSearchRaw(v);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => { setSearch(v); setPage(1); }, 300);
  }, []);

  // Slow-fix (Dec 2026): tab counts in ONE query instead of seven.
  // `leads_status_counts` (leads-status-counts.sql, Calling project)
  // returns all seven counts in a single round trip. If the function
  // has not been created yet, fall back to the seven head-count queries
  // so the page never breaks — the fallback is exactly the old behaviour.
  const fetchTabCounts = async (empFilter: string): Promise<Record<string, number>> => {
    try {
      const mode = empFilter === 'all' ? 'all' : empFilter === 'unassigned' ? 'unassigned' : 'one';
      const { data, error } = await supabase.rpc('leads_status_counts', {
        p_mode: mode,
        p_emp: mode === 'one' ? empFilter : null,
      });
      if (!error && data) {
        const counts: Record<string, number> = {};
        TABS.forEach((t) => { counts[t] = Number((data as any)[t]) || 0; });
        return counts;
      }
    } catch { /* fall through to the per-tab queries */ }
    const countQueries = TABS.map(t => {
      let cq: any = supabase.from('leads').select('id', { count: 'exact', head: true });
      if (empFilter === 'unassigned') cq = cq.is('assigned_to', null);
      else if (empFilter !== 'all') cq = cq.eq('assigned_to', empFilter);
      if (t === 'Not Connected') cq = cq.or('status.eq.Not Connected,status.is.null');
      else if (t !== 'All') cq = cq.eq('status', t);
      return cq;
    });
    const countRes = await Promise.all(countQueries);
    const counts: Record<string, number> = {};
    TABS.forEach((t, i) => { counts[t] = countRes[i]?.count ?? 0; });
    return counts;
  };

  // B-F22: server-side filtering + pagination — only the current page of
  // leads is fetched (with an exact count), plus tab counts from a single
  // grouped query (see fetchTabCounts). The old select('*') loaded all
  // ~10,000 leads into the browser on every visit.
  // `quiet` skips the skeleton flash and the error toast — used after a
  // save, when the list refreshes in the background and the user already
  // saw the success toast.
  const fetchData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const applyLeadFilters = (q: any) => {
        let qq = q;
        if (empFilter === 'unassigned') qq = qq.is('assigned_to', null);
        else if (empFilter !== 'all') qq = qq.eq('assigned_to', empFilter);
        if (filterTab === 'Not Connected') qq = qq.or('status.eq.Not Connected,status.is.null');
        else if (filterTab !== 'All') qq = qq.eq('status', filterTab);
        const sl = search.trim();
        if (sl) qq = qq.or(`name.ilike.%${sl}%,phone.ilike.%${sl}%`);
        return qq;
      };
      const from = (page - 1) * PAGE_SIZE;
      const dataQuery = applyLeadFilters(
        supabase.from('leads').select('*', { count: 'exact' })
      ).order('created_date', { ascending: false }).range(from, from + PAGE_SIZE - 1);
      // Tab counts use the same employee filter but no status/search filter,
      // exactly like the old in-memory counts.
      const [leadRes, empRes, counts] = await Promise.all([
        dataQuery,
        supabase.from('user_profiles').select('id,name,role').eq('is_active', true),
        fetchTabCounts(empFilter),
      ]);
      if (leadRes.error) throw leadRes.error;
      const empMap: Record<string,string> = {};
      (empRes.data||[]).forEach((e:any) => { empMap[e.id] = e.name; });
      setLeads((leadRes.data||[]).map((l:any) => ({ ...l, _empName: empMap[l.assigned_to] || '' })));
      setTotalCount(leadRes.count ?? 0);
      setTabCounts(counts);
      setEmployees(empRes.data || []);
    } catch { if (!quiet) toast.error('Failed to fetch'); }
    finally { if (!quiet) setLoading(false); }
  }, [page, search, filterTab, empFilter]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Server-side paging (B-F22): `leads` is already the current filtered page.
  const pagedLeads = leads;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  // Reset page when filter changes
  useEffect(() => { setPage(1); setSelectedLeads([]); }, [filterTab, empFilter, search]);

  // ── Selection ────────────────────────────────────────────────────────────
  // B-F22: selection is cleared whenever the filter/search/tab changes (see
  // the reset effect above), so every selected id belongs to the current
  // filter set — selectedInView is just the selection, now spanning pages.
  const visibleIds = useMemo(() => pagedLeads.map(l => l.id), [pagedLeads]);
  const allPageSelected = visibleIds.length > 0 && visibleIds.every(id => selectedLeads.includes(id));
  const selectedInView = selectedLeads;

  const toggleSelectAll = useCallback(() => {
    if (allPageSelected) setSelectedLeads(p => p.filter(id => !visibleIds.includes(id)));
    else setSelectedLeads(p => [...new Set([...p, ...visibleIds])]);
  }, [allPageSelected, visibleIds]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedLeads(p => p.includes(id) ? p.filter(i => i !== id) : [...p, id]);
  }, []);

  // ── Scope label ──────────────────────────────────────────────────────────
  const scopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (empFilter !== 'all') { const e = employees.find(e => e.id === empFilter); parts.push(e?.name || 'Unassigned'); }
    if (filterTab !== 'All') parts.push(filterTab);
    return parts.length ? ` — ${parts.join(' — ')}` : '';
  }, [empFilter, filterTab, employees]);

  // ── Edit ─────────────────────────────────────────────────────────────────
  const openEdit = useCallback((lead: any) => {
    setActiveLead(lead);
    setEditStatus(lead.status || 'Fresh');
    setEditPhone(lead.phone || '');
    setEditDupWarning(null);
    setEditSaveAnyway(false);
    setEditAssigneeId(lead.assigned_to || '');
    setEditFollowUpDate(lead.follow_up_date || '');
    setEditFollowUpTime(lead.follow_up_time || '');
    setEditNotes(lead.notes || '');
    setEditLocationLink(lead.location_link || '');
    setIsEditOpen(true);
  }, []);

  const openDetail = useCallback((lead: any) => {
    setActiveLead(lead);
    setIsDetailOpen(true);
  }, []);

  const handleUpdateLead = async () => {
    if (!activeLead) return;
    if (editStatus === 'Follow-up' && !editFollowUpDate) { toast.error('Follow-up date zaroori hai'); return; }
    // B-F25: 10-digit validation on the normalised number + duplicate warning
    // (not a block — the admin can still save after ticking "Save anyway").
    const digits = normalizePhone(editPhone);
    if (digits.length !== 10) { toast.error('Phone must be 10 digits'); return; }
    if (!editSaveAnyway) {
      const dup = await findDuplicatePhone(digits, activeLead.id);
      if (dup) { setEditDupWarning(dup); return; }
    }
    if (editLocationLink.trim() && !/^https?:\/\//i.test(editLocationLink.trim())) {
      toast.error('Location link http:// ya https:// se shuru hona chahiye'); return;
    }
    try {
      const { error } = await supabase.from('leads').update({
        status: editStatus,
        phone: digits,
        assigned_to: editAssigneeId === '_unassigned' || !editAssigneeId ? null : editAssigneeId,
        notes: editNotes.trim() || null,
        location_link: editLocationLink.trim() || null,
        follow_up_date: editStatus === 'Follow-up' ? (editFollowUpDate || null) : null,
        follow_up_time: editStatus === 'Follow-up' ? (editFollowUpTime || null) : null,
        // Gate: a lead that becomes Complete records when it completed,
        // so Pending Sales can show the completion date. Only set on the
        // transition into Complete — never cleared or overwritten here.
        ...(editStatus === 'Complete' ? { completed_date: new Date().toISOString() } : {}),
      }).eq('id', activeLead.id);
      if (error) throw error;
      // Slow-fix (Dec 2026): the save is done — tell the user at once and
      // close the dialog; the list refreshes quietly in the background
      // instead of holding the page on a skeleton until all queries finish.
      toast.success('Lead updated');
      setIsEditOpen(false);
      fetchData(true);
    } catch (e: any) { toast.error(e.message); }
  };

  // ── Assign ───────────────────────────────────────────────────────────────
  const handleBulkAssign = async () => {
    if (!assigneeId || selectedInView.length === 0) return;
    try {
      const { error } = await supabase.from('leads').update({ assigned_to: assigneeId }).in('id', selectedInView);
      if (error) throw error;
      // Slow-fix (Dec 2026): same as handleUpdateLead — confirm at once,
      // refresh the list quietly in the background.
      toast.success(`${selectedInView.length} leads assigned`);
      setIsAssignOpen(false);
      setSelectedLeads([]);
      fetchData(true);
    } catch (e: any) { toast.error(e.message); }
  };

  // ── Delete Single ────────────────────────────────────────────────────────
  const handleDeleteSingle = async () => {
    if (!deleteSingleLead) return;
    try {
      const { error } = await supabase.from('leads').delete().eq('id', deleteSingleLead.id);
      if (error) throw error;
      setIsDeleteSingleOpen(false);
      setSelectedLeads(p => p.filter(i => i !== deleteSingleLead.id));
      toast.success(`"${deleteSingleLead.name}" deleted`);
      fetchData();
    } catch (e: any) { toast.error(e.message); }
  };

  // ── Bulk Delete ──────────────────────────────────────────────────────────
  const bulkDeleteCount = bulkDeleteType === 'selection' ? selectedInView.length : totalCount;

  // B-F22: "Delete All (filtered)" must still delete the whole filtered set,
  // not just the current page — fetch all matching ids (id-only, in chunks)
  // with the same server-side filters as the list.
  const fetchFilteredIds = async (): Promise<string[]> => {
    const ids: string[] = [];
    const CHUNK = 1000;
    let from = 0;
    for (;;) {
      let q: any = supabase.from('leads').select('id');
      if (empFilter === 'unassigned') q = q.is('assigned_to', null);
      else if (empFilter !== 'all') q = q.eq('assigned_to', empFilter);
      if (filterTab === 'Not Connected') q = q.or('status.eq.Not Connected,status.is.null');
      else if (filterTab !== 'All') q = q.eq('status', filterTab);
      const sl = search.trim();
      if (sl) q = q.or(`name.ilike.%${sl}%,phone.ilike.%${sl}%`);
      const { data, error } = await q.range(from, from + CHUNK - 1);
      if (error) throw error;
      (data || []).forEach((r: any) => ids.push(r.id));
      if (!data || data.length < CHUNK) break;
      from += CHUNK;
    }
    return ids;
  };

  const handleBulkDelete = async () => {
    if (bulkStep === 1) { setBulkStep(2); return; }
    if (bulkInput.trim().toUpperCase() !== 'DELETE') { toast.error('Type DELETE to confirm'); return; }
    setIsDeleting(true);
    try {
      const ids = bulkDeleteType === 'selection' ? selectedInView : await fetchFilteredIds();
      const { error } = await supabase.from('leads').delete().in('id', ids);
      if (error) throw error;
      toast.success(`${ids.length} leads deleted`);
      setIsBulkDeleteOpen(false);
      setSelectedLeads([]);
      fetchData();
    } catch (e: any) { toast.error(e.message); }
    finally { setIsDeleting(false); setBulkInput(''); setBulkStep(1); }
  };

  // ── Upload (B-F23) ───────────────────────────────────────────────
  // Two steps: 1) parse + preview — headers validated first, rows
  // shown with duplicate-phone / bad-phone warnings; 2) insert
  // ONLY the valid, non-duplicate rows. A name containing a comma
  // no longer corrupts the row (quoted fields are parsed properly),
  // and a wrong-header file fails loudly instead of producing
  // empty rows that vanish silently.
  const prepareUpload = async (file: File) => {
    setUploadFile(file);
    setUploadPreview(null);
    setUploadHeaderNote('');
    setUploadParsing(true);
    try {
      const text = await file.text();
      const parsed = parseCsvText(text);
      if (parsed.length < 2) { toast.error('File has no data rows'); return; }
      const headers = parsed[0].map((h) => h.trim());
      const lower = headers.map((h) => h.toLowerCase().replace(/\s+/g, ''));
      const col = (name: string) => lower.indexOf(name.toLowerCase().replace(/\s+/g, ''));
      const nameCol = col('Name');
      const phoneCol = col('Phone');
      if (nameCol === -1 || phoneCol === -1) {
        const missing = [nameCol === -1 ? 'Name' : '', phoneCol === -1 ? 'Phone' : ''].filter(Boolean).join(' and ');
        toast.error(`CSV must have Name and Phone columns (missing: ${missing})`);
        setUploadHeaderNote(`Missing required column(s): ${missing}`);
        return;
      }
      const known = ['name', 'phone', 'matchingnumber', 'currentoperator', 'status', 'notes', 'important', 'assignedto'];
      const unknown = headers.filter((h) => !known.includes(h.toLowerCase().replace(/\s+/g, '')));
      if (unknown.length) setUploadHeaderNote(`Ignored columns: ${unknown.join(', ')}`);
      const empNameMap: Record<string, string> = {};
      employees.forEach((e: any) => { if (e.name) empNameMap[e.name.trim().toLowerCase()] = e.id; });

      const built: UploadPreviewRow[] = parsed.slice(1).map((vals) => {
        const v = (c: number) => (c === -1 ? '' : (vals[c] || '').trim());
        const phone = normalizePhone(v(phoneCol));
        const issues: string[] = [];
        if (!v(nameCol)) issues.push('Name is blank');
        if (phone.length !== 10) issues.push(phone ? `Phone must be 10 digits (found ${phone.length})` : 'Phone is blank');
        const assignedRaw = v(col('AssignedTo'));
        if (assignedRaw && !empNameMap[assignedRaw.toLowerCase()]) issues.push(`AssignedTo "${assignedRaw}" not found — will upload unassigned`);
        return {
          name: v(nameCol),
          phone,
          matching_number: v(col('MatchingNumber')) || null,
          current_operator: v(col('CurrentOperator')) || null,
          status: v(col('Status')) || 'Fresh',
          notes: v(col('Notes')) || null,
          important: v(col('Important')).toLowerCase() === 'true',
          assigned_to: assignedRaw ? (empNameMap[assignedRaw.toLowerCase()] || null) : null,
          issues,
          isDuplicate: false,
        };
      });

      // Duplicates: same phone twice in the file, or already in leads.
      // The DB check matches phones stored as plain 10 digits (the
      // standard since B-F25) — batched .in(), never a full download.
      const seen = new Set<string>();
      built.forEach((r) => {
        if (r.phone.length !== 10) return;
        if (seen.has(r.phone)) { r.isDuplicate = true; r.issues.push('Duplicate phone in this file'); }
        seen.add(r.phone);
      });
      const phones = [...new Set(built.filter((r) => r.phone.length === 10).map((r) => r.phone))];
      const existingPhones = new Set<string>();
      for (let i = 0; i < phones.length; i += 200) {
        const chunk = phones.slice(i, i + 200);
        const { data } = await supabase.from('leads').select('phone').in('phone', chunk);
        (data || []).forEach((d: any) => existingPhones.add(normalizePhone(d.phone || '')));
      }
      built.forEach((r) => {
        if (r.phone.length === 10 && existingPhones.has(r.phone) && !r.isDuplicate) {
          r.isDuplicate = true;
          r.issues.push('Phone already exists in leads');
        }
      });
      setUploadPreview(built);
    } catch (e: any) {
      toast.error('Could not read file: ' + e.message);
    } finally {
      setUploadParsing(false);
    }
  };

  const handleUpload = async () => {
    if (!uploadPreview) return;
    const valid = uploadPreview.filter((r) => r.name && r.phone.length === 10 && !r.isDuplicate);
    if (!valid.length) { toast.error('No valid rows to upload'); return; }
    setIsUploading(true);
    try {
      const rows = valid.map((r) => ({
        name: r.name,
        phone: r.phone,
        matching_number: r.matching_number,
        current_operator: r.current_operator,
        status: r.status || 'Fresh',
        notes: r.notes,
        important: r.important,
        created_date: new Date().toISOString(),
        assigned_to: r.assigned_to,
      }));
      const { error } = await supabase.from('leads').insert(rows);
      if (error) throw error;
      const skipped = uploadPreview.length - valid.length;
      toast.success(`${rows.length} leads uploaded${skipped ? `, ${skipped} skipped (duplicate / invalid)` : ''}`);
      setIsUploadOpen(false);
      setUploadFile(null);
      setUploadPreview(null);
      setUploadHeaderNote('');
      fetchData();
    } catch (e: any) { toast.error('Upload failed: ' + e.message); }
    finally { setIsUploading(false); }
  };

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-3">
      {/* Top bar */}
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div className="flex gap-2">
          <Button size="sm" onClick={() => setIsAddOpen(true)}><Plus className="h-4 w-4 mr-1" />Add Lead</Button>
          <Button size="sm" variant="outline" onClick={() => setIsPasteOpen(true)}><ClipboardPaste className="h-4 w-4 mr-1" />Paste Leads</Button>
          <Button size="sm" variant="outline" onClick={() => setIsUploadOpen(true)}><Upload className="h-4 w-4 mr-1" />Upload</Button>
        </div>
        <div className="flex gap-2 flex-1 max-w-lg">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9 h-9 text-sm" placeholder="Search name or phone..."
              value={searchRaw} onChange={e => handleSearchChange(e.target.value)} />
          </div>
          <Select value={empFilter} onValueChange={v => { setEmpFilter(v); }}>
            <SelectTrigger className="w-40 h-9 text-sm"><SelectValue placeholder="All Employees" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">👥 All</SelectItem>
              <SelectItem value="unassigned">— Unassigned</SelectItem>
              {employees.map(e => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Selection action bar */}
      {selectedInView.length > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-blue-50 border border-blue-200 rounded-lg flex-wrap">
          <span className="text-sm font-semibold text-blue-700 flex-1">{selectedInView.length} selected</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setAssigneeId(''); setIsAssignOpen(true); }}>
            <UserPlus className="h-3 w-3 mr-1" />Assign
          </Button>
          <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => { setBulkDeleteType('selection'); setBulkStep(1); setBulkInput(''); setIsBulkDeleteOpen(true); }}>
            <Trash2 className="h-3 w-3 mr-1" />Delete ({selectedInView.length})
          </Button>
          <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => setSelectedLeads([])}><X className="h-3.5 w-3.5" /></Button>
        </div>
      )}

      {/* Filter tabs */}
      <div className="flex flex-wrap gap-1.5 items-center">
        {TABS.map(tab => (
          <button key={tab}
            onClick={() => setFilterTab(tab)}
            className={cn("text-xs h-7 px-3 rounded-full font-medium border transition-colors",
              filterTab === tab ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"
            )}>
            {tab} ({tabCounts[tab] ?? 0})
          </button>
        ))}
        {(filterTab !== 'All' || empFilter !== 'all') && totalCount > 0 && (
          <button onClick={() => { setBulkDeleteType('filter'); setBulkStep(1); setBulkInput(''); setIsBulkDeleteOpen(true); }}
            className="text-xs h-7 px-3 rounded-full border border-red-200 text-red-600 hover:bg-red-50 ml-auto transition-colors">
            <Trash2 className="h-3 w-3 inline mr-1" />Delete All ({totalCount})
          </button>
        )}
      </div>

      {/* Count + pagination info */}
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>Showing <strong className="text-slate-600">{totalCount}</strong> leads{scopeLabel}</span>
        {totalPages > 1 && <span>Page {page} of {totalPages}</span>}
      </div>

      {/* Table */}
      <div className="border rounded-xl bg-white overflow-hidden border-slate-200 shadow-sm">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50 border-b border-slate-200">
                <TableHead className="w-10 pl-4">
                  <Checkbox checked={allPageSelected} onCheckedChange={toggleSelectAll} className="border-slate-300" />
                </TableHead>
                <TableHead className="text-[11px] uppercase text-slate-500 font-semibold">Name</TableHead>
                <TableHead className="text-[11px] uppercase text-slate-500 font-semibold">Phone</TableHead>
                <TableHead className="text-[11px] uppercase text-slate-500 font-semibold">Status</TableHead>
                <TableHead className="text-[11px] uppercase text-slate-500 font-semibold">Assigned</TableHead>
                <TableHead className="text-[11px] uppercase text-slate-500 font-semibold">Date</TableHead>
                <TableHead className="text-right text-[11px] uppercase text-slate-500 font-semibold pr-4">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-slate-100">
              {loading ? (
                [...Array(8)].map((_, i) => (
                  <TableRow key={i}>
                    {[...Array(7)].map((_, j) => (
                      <TableCell key={j}><div className="h-4 bg-slate-100 rounded animate-pulse" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : pagedLeads.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="py-16 text-center text-slate-400">No leads found</TableCell></TableRow>
              ) : pagedLeads.map(lead => (
                <TableRow key={lead.id} className={cn("hover:bg-slate-50/70 transition-colors", selectedLeads.includes(lead.id) && "bg-blue-50/30")}>
                  <TableCell className="pl-4 w-10">
                    <Checkbox checked={selectedLeads.includes(lead.id)} onCheckedChange={() => toggleSelect(lead.id)} className="border-slate-300" />
                  </TableCell>
                  <TableCell className="font-medium">
                    <button className="flex items-center gap-1.5 hover:text-blue-600 transition-colors text-left group" onClick={() => openDetail(lead)}>
                      <Info className="h-3.5 w-3.5 text-slate-300 group-hover:text-blue-400 shrink-0" />
                      <span>{lead.name}</span>
                      {lead.important && <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />}
                    </button>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-slate-600">{lead.phone}</TableCell>
                  <TableCell>
                    <span className={cn("px-2 py-0.5 text-[10px] font-bold rounded-full uppercase", STATUS_COLORS[lead.status] || 'bg-slate-100 text-slate-600')}>
                      {lead.status || 'Fresh'}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm text-slate-600 italic">{lead._empName || <span className="text-slate-400 not-italic text-xs">—</span>}</TableCell>
                  <TableCell className="text-xs text-slate-400">
                    {lead.created_date ? format(new Date(lead.created_date), 'dd/MM/yy') : '—'}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" className="h-7 w-7 hover:bg-slate-100" onClick={() => openEdit(lead)}>
                        <Edit className="h-3.5 w-3.5 text-slate-500" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-red-400 hover:bg-red-50" onClick={() => { setDeleteSingleLead(lead); setIsDeleteSingleOpen(true); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100 bg-slate-50">
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page === 1} onClick={() => setPage(p => p - 1)}>
              <ChevronLeft className="h-3.5 w-3.5 mr-1" />Prev
            </Button>
            <div className="flex gap-1">
              {[...Array(Math.min(totalPages, 7))].map((_, i) => {
                const p = totalPages <= 7 ? i + 1 : page <= 4 ? i + 1 : page >= totalPages - 3 ? totalPages - 6 + i : page - 3 + i;
                return (
                  <button key={p} onClick={() => setPage(p)}
                    className={cn("w-7 h-7 rounded text-xs font-medium transition-colors",
                      page === p ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100")}>
                    {p}
                  </button>
                );
              })}
            </div>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page === totalPages} onClick={() => setPage(p => p + 1)}>
              Next<ChevronRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </div>
        )}
      </div>

      {/* ═══ MODALS ═══ */}

      {/* Add Lead */}
      <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
        <DialogContent className="sm:max-w-[480px]">
          {isAddOpen && <AddLeadForm employees={employees} onClose={() => setIsAddOpen(false)} onSuccess={fetchData} />}
        </DialogContent>
      </Dialog>

      {/* Paste Leads */}
      <Dialog open={isPasteOpen} onOpenChange={setIsPasteOpen}>
        <DialogContent className="sm:max-w-[560px]">
          {isPasteOpen && <PasteLeadsFlow employees={employees} onClose={() => setIsPasteOpen(false)} onSuccess={fetchData} />}
        </DialogContent>
      </Dialog>

      {/* Detail */}
      <Dialog open={isDetailOpen} onOpenChange={setIsDetailOpen}>
        <DialogContent className="sm:max-w-[500px] p-0 overflow-hidden">
          <div className="bg-slate-900 text-white p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{activeLead?.name}</h2>
                <p className="text-slate-400 font-mono text-sm mt-0.5">{activeLead?.phone}</p>
              </div>
              <span className={cn("px-2.5 py-1 text-[10px] font-bold rounded-full uppercase shrink-0 mt-0.5", STATUS_COLORS[activeLead?.status] || 'bg-slate-700 text-slate-300')}>
                {activeLead?.status || 'Fresh'}
              </span>
            </div>
          </div>
          <div className="p-5 space-y-3 max-h-[60vh] overflow-y-auto">
            <div className="grid grid-cols-2 gap-3 text-sm">
              {[
                ['Matching No.', activeLead?.matching_number || '—'],
                ['Operator', activeLead?.current_operator || '—'],
                ['Assigned To', activeLead?._empName || 'Unassigned'],
                ['Created', activeLead?.created_date ? format(new Date(activeLead.created_date), 'dd MMM yyyy') : '—'],
                ['Last Call', activeLead?.last_call_date ? format(new Date(activeLead.last_call_date), 'HH:mm dd/MM/yy') : '—'],
                ['Duration', `${activeLead?.last_call_duration || 0}s`],
              ].map(([label, value]) => (
                <div key={label as string} className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                  <p className="text-[9px] font-bold text-slate-400 uppercase mb-0.5">{label}</p>
                  <p className="text-sm font-medium text-slate-800 truncate">{value}</p>
                </div>
              ))}
            </div>
            {activeLead?.follow_up_date && (
              <div className="flex items-center gap-2.5 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                <div>
                  <p className="text-[10px] font-bold text-amber-700 uppercase">Follow-up</p>
                  <p className="text-sm font-bold text-amber-900">{format(new Date(activeLead.follow_up_date), 'PPP')} {activeLead.follow_up_time || ''}</p>
                </div>
              </div>
            )}
            {activeLead?.notes && (
              <div className="bg-slate-50 border rounded-lg p-3">
                <p className="text-[9px] font-bold text-slate-400 uppercase mb-1">Notes</p>
                <p className="text-sm text-slate-700 whitespace-pre-wrap">{activeLead.notes}</p>
              </div>
            )}
            {activeLead?.location_link && (
              <a
                href={activeLead.location_link}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 p-3 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
              >
                <MapPin className="h-4 w-4 text-blue-600 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold text-blue-700 uppercase">Customer Location</p>
                  <p className="text-xs text-blue-600 truncate">{activeLead.location_link}</p>
                </div>
              </a>
            )}
          </div>
          <div className="p-4 border-t bg-slate-50 flex gap-2">
            <Button className="flex-1" size="sm" onClick={() => { setIsDetailOpen(false); openEdit(activeLead); }}>
              <Edit className="h-3.5 w-3.5 mr-1.5" />Edit Lead
            </Button>
            <Button variant="outline" size="sm" className="flex-1" onClick={() => setIsDetailOpen(false)}>Close</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Single */}
      <Dialog open={isDeleteSingleOpen} onOpenChange={setIsDeleteSingleOpen}>
        <DialogContent className="sm:max-w-[360px]">
          <DialogHeader><DialogTitle className="text-red-600 flex items-center gap-2"><Trash2 className="h-4 w-4" />Delete Lead</DialogTitle></DialogHeader>
          <div className="py-3">
            <div className="p-3 bg-slate-50 rounded-lg border mb-3">
              <p className="font-bold text-slate-900">{deleteSingleLead?.name}</p>
              <p className="text-xs text-slate-500 font-mono">{deleteSingleLead?.phone}</p>
            </div>
            <p className="text-xs text-slate-500">This action cannot be undone.</p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsDeleteSingleOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDeleteSingle}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete */}
      <Dialog open={isBulkDeleteOpen} onOpenChange={v => { if (!isDeleting) { setIsBulkDeleteOpen(v); setBulkStep(1); setBulkInput(''); }}}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="text-red-600 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              {bulkStep === 1 ? `Delete ${bulkDeleteCount} leads?` : 'Type to confirm'}
            </DialogTitle>
          </DialogHeader>
          {bulkStep === 1 ? (
            <p className="text-sm text-slate-600 py-2">
              You are about to permanently delete <strong className="text-red-600">{bulkDeleteCount} leads</strong>.
              This cannot be undone.
            </p>
          ) : (
            <div className="py-2 space-y-2">
              <p className="text-sm text-slate-600">Type <strong>DELETE</strong> to confirm:</p>
              <Input className="font-mono tracking-widest" placeholder="DELETE" value={bulkInput}
                onChange={e => setBulkInput(e.target.value)} autoFocus />
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsBulkDeleteOpen(false)} disabled={isDeleting}>Cancel</Button>
            <Button variant="destructive" disabled={isDeleting || (bulkStep === 2 && bulkInput.trim().toUpperCase() !== 'DELETE')} onClick={handleBulkDelete}>
              {isDeleting ? 'Deleting...' : bulkStep === 1 ? 'Continue →' : `Delete ${bulkDeleteCount}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="sm:max-w-[380px]">
          <DialogHeader>
            <DialogTitle>Edit — {activeLead?.name}</DialogTitle>
            <DialogDescription className="font-mono text-xs">{activeLead?.phone}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-3">
            {/* B-F25: the richer StatusSelect (same as employees get) instead
                of the plain status dropdown. */}
            <div><label className="text-xs font-medium text-slate-600 mb-1 block">Status</label>
              <StatusSelect value={editStatus} onChange={setEditStatus} allowComplete /></div>

            <div><label className="text-xs font-medium text-slate-600 mb-1 block">Phone</label>
              <Input value={editPhone} onChange={e => { setEditPhone(e.target.value); setEditDupWarning(null); setEditSaveAnyway(false); }} placeholder="10-digit mobile number" /></div>

            {editDupWarning && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 space-y-2">
                <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" /> This phone already exists: {editDupWarning.name} ({editDupWarning.phone}) — {editDupWarning.status || 'Fresh'}</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={editSaveAnyway} onCheckedChange={v => setEditSaveAnyway(!!v)} />
                  <span>Save anyway — keep the duplicate phone</span>
                </label>
              </div>
            )}

            {editStatus === 'Follow-up' && (
              <div className="grid grid-cols-2 gap-3">
                <div><label className="text-xs font-medium text-slate-600 mb-1 block">Follow-up Date</label>
                  <Input type="date" value={editFollowUpDate}
                    onChange={e => setEditFollowUpDate(e.target.value)}
                    min={new Date().toISOString().split('T')[0]} /></div>
                <div><label className="text-xs font-medium text-slate-600 mb-1 block">Follow-up Time</label>
                  <Select value={editFollowUpTime} onValueChange={setEditFollowUpTime}>
                    <SelectTrigger><SelectValue placeholder="Select Time" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Morning">Morning</SelectItem>
                      <SelectItem value="Afternoon">Afternoon</SelectItem>
                      <SelectItem value="Lunch-2nd Half">Lunch-2nd Half</SelectItem>
                      <SelectItem value="Evening">Evening</SelectItem>
                    </SelectContent>
                  </Select></div>
              </div>
            )}

            <div><label className="text-xs font-medium text-slate-600 mb-1 block">Notes</label>
              <textarea
                className="w-full rounded-md border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                rows={3}
                value={editNotes}
                onChange={e => setEditNotes(e.target.value)}
                placeholder="Notes likho..."
              /></div>

            <div><label className="text-xs font-medium text-slate-600 mb-1 block flex items-center gap-1"><MapPin className="h-3 w-3" /> Customer Location (Google Maps link)</label>
              <Input
                value={editLocationLink}
                onChange={e => setEditLocationLink(e.target.value)}
                placeholder="https://maps.google.com/?q=..."
              /></div>

            <div><label className="text-xs font-medium text-slate-600 mb-1 block">Assigned To</label>
              <Select value={editAssigneeId || '_unassigned'} onValueChange={setEditAssigneeId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="_unassigned">— Unassigned</SelectItem>
                  {employees.map(e => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsEditOpen(false)}>Cancel</Button>
            <Button onClick={handleUpdateLead}>Update</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign */}
      <Dialog open={isAssignOpen} onOpenChange={setIsAssignOpen}>
        <DialogContent className="sm:max-w-[360px]">
          <DialogHeader><DialogTitle>Assign {selectedInView.length} leads</DialogTitle></DialogHeader>
          <div className="py-3">
            <Select value={assigneeId} onValueChange={setAssigneeId}>
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>{employees.map(e => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsAssignOpen(false)}>Cancel</Button>
            <Button onClick={handleBulkAssign} disabled={!assigneeId}>Assign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upload — B-F23: file is parsed + previewed first (headers
          validated, duplicate-phone / bad-phone rows flagged);
          only the valid, non-duplicate rows are inserted. */}
      <Dialog open={isUploadOpen} onOpenChange={(open) => { setIsUploadOpen(open); if (!open) { setUploadFile(null); setUploadPreview(null); setUploadHeaderNote(''); } }}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>Bulk Upload CSV</DialogTitle>
            <DialogDescription>Columns: Name, Phone, MatchingNumber, CurrentOperator, Status, Notes, Important, AssignedTo</DialogDescription>
          </DialogHeader>
          <div className="py-4 space-y-3">
            <div className="border-2 border-dashed rounded-xl p-8 text-center cursor-pointer hover:bg-slate-50 transition-colors"
              onClick={() => document.getElementById('csv-upload')?.click()}>
              <Upload className="h-8 w-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm text-slate-500">{uploadFile ? uploadFile.name : 'Click to select CSV'}</p>
              <input id="csv-upload" type="file" className="hidden" accept=".csv" onChange={e => { const f = e.target.files?.[0]; if (f) prepareUpload(f); }} />
            </div>
            <button className="w-full text-xs text-blue-600 hover:underline flex items-center justify-center gap-1"
              onClick={() => { const b = new Blob(["Name,Phone,MatchingNumber,CurrentOperator,Status,Notes,Important,AssignedTo\n"],{type:'text/csv'}); const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='template.csv';a.click(); }}>
              <Download className="h-3 w-3" />Download Template
            </button>
            {uploadParsing && <p className="text-xs text-slate-500 text-center">Checking file…</p>}
            {uploadHeaderNote && <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{uploadHeaderNote}</p>}
            {uploadPreview && (
              <div className="space-y-2">
                <p className="text-xs font-medium">
                  {uploadPreview.length} rows found — {uploadValidCount} will be uploaded
                  {uploadPreview.length - uploadValidCount > 0 ? `, ${uploadPreview.length - uploadValidCount} will be skipped (duplicate / invalid)` : ''}
                </p>
                <div className="max-h-64 overflow-y-auto rounded-lg border">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-50">
                      <tr className="text-left text-slate-500 border-b">
                        <th className="px-2 py-1.5">Name</th><th className="px-2 py-1.5">Phone</th><th className="px-2 py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {uploadPreview.slice(0, 10).map((r, i) => (
                        <tr key={i} className={`border-b last:border-0 ${r.isDuplicate || r.issues.length ? 'bg-amber-50/60' : ''}`}>
                          <td className="px-2 py-1.5">{r.name || '—'}</td>
                          <td className="px-2 py-1.5 tabular-nums">{r.phone || '—'}</td>
                          <td className="px-2 py-1.5">
                            {r.issues.length === 0
                              ? <span className="text-green-600">OK</span>
                              : <span className="text-amber-700">{r.issues.join('; ')}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {uploadPreview.length > 10 && <p className="text-[11px] text-slate-400 px-2 py-1">Showing first 10 of {uploadPreview.length} rows.</p>}
                </div>
              </div>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setIsUploadOpen(false)}>Cancel</Button>
            <Button onClick={handleUpload} disabled={!uploadPreview || uploadParsing || isUploading || uploadValidCount === 0}>
              {isUploading ? 'Uploading...' : `Upload ${uploadPreview ? `${uploadValidCount} leads` : ''}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default LeadManagement;
