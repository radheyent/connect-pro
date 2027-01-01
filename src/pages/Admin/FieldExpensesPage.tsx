import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from '@/components/ui/select';
import {
  Plus, Check, X, Clock, MapPin, User, ChevronLeft, ChevronRight,
  Truck, AlertTriangle, Trash2, Pencil, Upload, Download, FileSpreadsheet, Search
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { format, parseISO, endOfMonth } from 'date-fns';
import * as XLSX from 'xlsx';

interface FieldExpense {
  id: string;
  field_boy_id: string;
  expense_date: string;
  kilometres: number;
  conveyance_amount: number; // DR — money the company spent
  credit_total: number;      // CR — money collected back from the customer
  description: string | null;
  status: 'pending' | 'approved' | 'rejected';
  admin_comment: string | null;
  updated_at?: string;
  source: 'field';
}
interface EmployeeExpense {
  id: string;
  user_id: string;
  category: string;
  custom_category: string | null;
  amount: number; // always DR — employees don't collect credit
  description: string;
  expense_date: string;
  status: 'pending' | 'approved' | 'rejected';
  updated_at?: string;
  source: 'employee';
}
type CombinedRow = (FieldExpense | EmployeeExpense) & { userName: string };

const EMPTY_FIELD_FORM = { field_boy_id: '', expense_date: format(new Date(), 'yyyy-MM-dd'), kilometres: '', conveyance_amount: '', credit_total: '', description: '' };

const FieldExpensesPage: React.FC = () => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [fieldExpenses, setFieldExpenses] = useState<FieldExpense[]>([]);
  const [employeeExpenses, setEmployeeExpenses] = useState<EmployeeExpense[]>([]);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [userFilter, setUserFilter] = useState<string>('all');
  const [creditOnly, setCreditOnly] = useState(false);
  const [search, setSearch] = useState(''); // text search: name, description, category, date
  const [specificDate, setSpecificDate] = useState(''); // '' = whole month, else exact day filter
  const [sortMode, setSortMode] = useState<'date' | 'recent'>('date');
  const [selectMode, setSelectMode] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_FIELD_FORM);
  const [saving, setSaving] = useState(false);

  const [editTarget, setEditTarget] = useState<CombinedRow | null>(null);
  const [editForm, setEditForm] = useState<any>({});

  const [rejectTarget, setRejectTarget] = useState<CombinedRow | null>(null);
  const [rejectComment, setRejectComment] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<CombinedRow | null>(null);

  // Bulk select
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Bulk upload (field expenses)
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<any[]>([]);
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [bulkUploading, setBulkUploading] = useState(false);

  const userMap = useMemo(() => Object.fromEntries(users.map(u => [u.id, u.name])), [users]);
  const nameToIdMap = useMemo(() => Object.fromEntries(users.map(u => [u.name.trim().toLowerCase(), u.id])), [users]);

  // ── D-E3: Supabase caps a single select at 1000 rows. Fetch the
  // selected month server-side (gte/lte on expense_date) in
  // 1000-row pages, so totals never silently lose older rows once
  // a table grows past 1000. Re-runs when `month` changes.
  // user_profiles is a small lookup table, not an expense table,
  // so it keeps its plain select.
  const monthRange = (m: string): [string, string] => {
    const [y, mo] = m.split('-').map(Number);
    return [`${m}-01`, format(endOfMonth(new Date(y, mo - 1, 1)), 'yyyy-MM-dd')];
  };

  const fetchPaged = async <T,>(table: string, from: string, to: string): Promise<T[]> => {
    const all: T[] = [];
    let start = 0;
    for (;;) {
      const { data, error } = await supabase.from(table).select('*')
        .gte('expense_date', from).lte('expense_date', to)
        .order('expense_date', { ascending: false })
        .range(start, start + 999);
      if (error) throw error;
      all.push(...((data || []) as T[]));
      if ((data || []).length < 1000) break;
      start += 1000;
    }
    return all;
  };

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [from, to] = monthRange(month);
      const [fieldRows, empRows, userRes] = await Promise.all([
        fetchPaged<any>('field_expenses', from, to),
        fetchPaged<any>('employee_expenses', from, to),
        supabase.from('user_profiles').select('id,name,role').eq('is_active', true).in('role', ['employee', 'field_boy']),
      ]);
      setFieldExpenses(fieldRows.map((f: any) => ({ ...f, source: 'field' })));
      setEmployeeExpenses(empRows.map((e: any) => ({ ...e, source: 'employee' })));
      setUsers(userRes.data || []);
    } catch (e: any) {
      toast.error('Failed to load field expenses');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [month]);

  const shiftMonth = (delta: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(format(d, 'yyyy-MM'));
  };

  const combined: CombinedRow[] = useMemo(() => {
    const a: CombinedRow[] = fieldExpenses.map(f => ({ ...f, userName: userMap[f.field_boy_id] || 'Unknown' }));
    const b: CombinedRow[] = employeeExpenses.map(e => ({ ...e, userName: userMap[e.user_id] || 'Unknown' }));
    const rows = [...a, ...b]
      .filter(r => r.expense_date?.startsWith(month))
      .filter(r => !specificDate || r.expense_date === specificDate)
      .filter(r => statusFilter === 'all' || r.status === statusFilter)
      .filter(r => userFilter === 'all' || (r.source === 'field' ? r.field_boy_id : r.user_id) === userFilter)
      .filter(r => !creditOnly || (r.source === 'field' && Number((r as FieldExpense).credit_total || 0) > 0))
      .filter(r => {
        if (!search.trim()) return true;
        const q = search.trim().toLowerCase();
        const hay = [
          r.userName,
          (r as any).description,
          (r as any).category,
          (r as any).custom_category,
          r.expense_date,
          String((r as any).conveyance_amount ?? (r as any).amount ?? ''),
        ].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(q);
      });

    return rows.sort((x, y) => {
      if (sortMode === 'recent') {
        return (y.updated_at || y.expense_date).localeCompare(x.updated_at || x.expense_date);
      }
      return y.expense_date.localeCompare(x.expense_date);
    });
  }, [fieldExpenses, employeeExpenses, userMap, month, specificDate, statusFilter, userFilter, creditOnly, sortMode, search]);

  const monthAll = useMemo(() => [
    ...fieldExpenses.map(f => ({ ...f, userName: userMap[f.field_boy_id] || 'Unknown' })),
    ...employeeExpenses.map(e => ({ ...e, userName: userMap[e.user_id] || 'Unknown' })),
  ].filter(r => r.expense_date?.startsWith(month)), [fieldExpenses, employeeExpenses, userMap, month]);

  // ── Correct DR/CR split ──────────────────────────────────────────────
  // Field: conveyance_amount is what the company spent (DR); credit_total is what
  // was collected back from the customer (CR). These are NOT added together —
  // they are two separate ledger lines. Employee expenses have no credit concept.
  const debitOf = (r: CombinedRow) => r.source === 'field' ? Number((r as FieldExpense).conveyance_amount) : Number((r as EmployeeExpense).amount);
  const creditOf = (r: CombinedRow) => r.source === 'field' ? Number((r as FieldExpense).credit_total || 0) : 0;
  const netOf = (r: CombinedRow) => debitOf(r) - creditOf(r);

  const pendingCount = monthAll.filter(r => r.status === 'pending').length;
  const approvedRows = monthAll.filter(r => r.status === 'approved');
  const totalDebit = approvedRows.reduce((s, r) => s + debitOf(r), 0);
  const totalCredit = approvedRows.reduce((s, r) => s + creditOf(r), 0);
  const netPayable = totalDebit - totalCredit;
  const pendingTotal = monthAll.filter(r => r.status === 'pending').reduce((s, r) => s + netOf(r), 0);

  // Per-employee breakdown, split cleanly into Debit / Credit / Net
  const userBreakdown = useMemo(() => {
    const map: Record<string, { name: string; fieldDebit: number; fieldCredit: number; employeeTotal: number; fieldCount: number; employeeCount: number }> = {};
    approvedRows.forEach(r => {
      const uid = r.source === 'field' ? (r as FieldExpense).field_boy_id : (r as EmployeeExpense).user_id;
      if (!map[uid]) map[uid] = { name: r.userName, fieldDebit: 0, fieldCredit: 0, employeeTotal: 0, fieldCount: 0, employeeCount: 0 };
      if (r.source === 'field') { map[uid].fieldDebit += debitOf(r); map[uid].fieldCredit += creditOf(r); map[uid].fieldCount += 1; }
      else { map[uid].employeeTotal += debitOf(r); map[uid].employeeCount += 1; }
    });
    return Object.values(map).sort((a, b) => (b.fieldDebit + b.employeeTotal) - (a.fieldDebit + a.employeeTotal));
  }, [approvedRows]);

  // ── Selection ────────────────────────────────────────────────────────
  const rowKey = (r: CombinedRow) => `${r.source}-${r.id}`;
  const allSelected = combined.length > 0 && combined.every(r => selectedKeys.has(rowKey(r)));
  const toggleSelectAll = () => {
    if (allSelected) setSelectedKeys(new Set());
    else setSelectedKeys(new Set(combined.map(rowKey)));
  };
  const toggleSelectOne = (r: CombinedRow) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      const k = rowKey(r);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  };

  const approve = async (row: CombinedRow) => {
    try {
      const table = row.source === 'field' ? 'field_expenses' : 'employee_expenses';
      const payload: any = { status: 'approved', updated_at: new Date().toISOString() };
      if (row.source === 'field') { payload.approved_by = user!.id; payload.approved_at = new Date().toISOString(); }
      const { error } = await supabase.from(table).update(payload).eq('id', row.id);
      if (error) throw error;
      toast.success('Approved');
      fetchAll();
    } catch (e: any) { toast.error(e.message); }
  };

  const reject = async () => {
    if (!rejectTarget) return;
    try {
      const table = rejectTarget.source === 'field' ? 'field_expenses' : 'employee_expenses';
      const payload: any = { status: 'rejected', updated_at: new Date().toISOString() };
      if (rejectTarget.source === 'field') payload.admin_comment = rejectComment || null;
      const { error } = await supabase.from(table).update(payload).eq('id', rejectTarget.id);
      if (error) throw error;
      toast.success('Rejected');
      setRejectTarget(null);
      setRejectComment('');
      fetchAll();
    } catch (e: any) { toast.error(e.message); }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const table = deleteTarget.source === 'field' ? 'field_expenses' : 'employee_expenses';
      const { error } = await supabase.from(table).delete().eq('id', deleteTarget.id);
      if (error) throw error;
      toast.success('Deleted');
      setDeleteTarget(null);
      fetchAll();
    } catch (e: any) { toast.error(e.message); }
  };

  const handleBulkDelete = async () => {
    setBulkDeleting(true);
    try {
      const fieldIds = combined.filter(r => r.source === 'field' && selectedKeys.has(rowKey(r))).map(r => r.id);
      const empIds = combined.filter(r => r.source === 'employee' && selectedKeys.has(rowKey(r))).map(r => r.id);
      if (fieldIds.length) {
        const { error } = await supabase.from('field_expenses').delete().in('id', fieldIds);
        if (error) throw error;
      }
      if (empIds.length) {
        const { error } = await supabase.from('employee_expenses').delete().in('id', empIds);
        if (error) throw error;
      }
      toast.success(`${selectedKeys.size} entries deleted`);
      setSelectedKeys(new Set());
      setBulkDeleteOpen(false);
      fetchAll();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBulkDeleting(false);
    }
  };

  const saveFieldAdd = async () => {
    if (!addForm.field_boy_id) { toast.error('Employee chuno'); return; }
    if (!addForm.conveyance_amount || parseFloat(addForm.conveyance_amount) <= 0) { toast.error('Conveyance amount daalo'); return; }
    setSaving(true);
    try {
      const payload = {
        field_boy_id: addForm.field_boy_id,
        expense_date: addForm.expense_date,
        kilometres: parseFloat(addForm.kilometres) || 0,
        conveyance_amount: parseFloat(addForm.conveyance_amount),
        credit_total: parseFloat(addForm.credit_total) || 0,
        description: addForm.description.trim() || null,
        status: 'approved',
        approved_by: user!.id,
        approved_at: new Date().toISOString(),
      };
      const { error } = await supabase.from('field_expenses').insert(payload);
      if (error) throw error;
      toast.success('Field expense added & approved');
      setAddOpen(false);
      setAddForm(EMPTY_FIELD_FORM);
      fetchAll();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  };

  // ── Edit ─────────────────────────────────────────────────────────────
  const openEdit = (row: CombinedRow) => {
    setEditTarget(row);
    if (row.source === 'field') {
      const f = row as FieldExpense;
      setEditForm({
        expense_date: f.expense_date, kilometres: String(f.kilometres || 0),
        conveyance_amount: String(f.conveyance_amount), credit_total: String(f.credit_total || 0),
        description: f.description || '',
      });
    } else {
      const e = row as EmployeeExpense;
      setEditForm({
        expense_date: e.expense_date, category: e.category, custom_category: e.custom_category || '',
        amount: String(e.amount), description: e.description,
      });
    }
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    setSaving(true);
    try {
      if (editTarget.source === 'field') {
        const payload = {
          expense_date: editForm.expense_date,
          kilometres: parseFloat(editForm.kilometres) || 0,
          conveyance_amount: parseFloat(editForm.conveyance_amount) || 0,
          credit_total: parseFloat(editForm.credit_total) || 0,
          description: editForm.description?.trim() || null,
          updated_at: new Date().toISOString(),
        };
        const { error } = await supabase.from('field_expenses').update(payload).eq('id', editTarget.id);
        if (error) throw error;
      } else {
        const payload = {
          expense_date: editForm.expense_date,
          category: editForm.category,
          custom_category: editForm.category === 'other' ? (editForm.custom_category || null) : null,
          amount: parseFloat(editForm.amount) || 0,
          description: editForm.description?.trim() || '',
          updated_at: new Date().toISOString(),
        };
        const { error } = await supabase.from('employee_expenses').update(payload).eq('id', editTarget.id);
        if (error) throw error;
      }
      toast.success('Updated');
      setEditTarget(null);
      fetchAll();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  };

  // ── Bulk Upload (Field Expenses) ────────────────────────────────────
  const downloadSample = () => {
    const empNames = users.map(u => u.name);
    const sampleRows = [
      { 'Date (YYYY-MM-DD)': format(new Date(), 'yyyy-MM-dd'), 'Employee Name': empNames[0] || 'Ram', Kilometres: 12, 'Conveyance Amount (DR)': 150, 'Credit Collected (CR)': 150, Description: 'Field visit' },
    ];
    const infoRows = [
      { '': 'Conveyance Amount = company spend (debit)' },
      { '': 'Credit Collected = money collected back from customer (credit) — leave 0 if none' },
      { '': 'EMPLOYEE NAME — must match exactly (case-insensitive):' },
      ...empNames.map(n => ({ '': n })),
    ];
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(sampleRows);
    ws1['!cols'] = [{ wch: 18 }, { wch: 18 }, { wch: 12 }, { wch: 22 }, { wch: 20 }, { wch: 25 }];
    XLSX.utils.book_append_sheet(wb, ws1, 'Field Expenses');
    const ws2 = XLSX.utils.json_to_sheet(infoRows);
    ws2['!cols'] = [{ wch: 45 }];
    XLSX.utils.book_append_sheet(wb, ws2, 'Instructions');
    XLSX.writeFile(wb, 'FieldExpense_Sample.xlsx');
  };

  const handleBulkFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBulkRows([]);
    setBulkErrors([]);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target?.result, { type: 'binary' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const raw: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });
        const errors: string[] = [];
        const parsed: any[] = [];
        raw.forEach((row, i) => {
          const rowNum = i + 2;
          const date = String(row['Date (YYYY-MM-DD)'] || '').trim();
          const empName = String(row['Employee Name'] || '').trim();
          const km = parseFloat(String(row['Kilometres'] || '0').replace(/[^0-9.]/g, '')) || 0;
          const conveyance = parseFloat(String(row['Conveyance Amount (DR)'] || '').replace(/[^0-9.]/g, ''));
          const credit = parseFloat(String(row['Credit Collected (CR)'] || '0').replace(/[^0-9.]/g, '')) || 0;
          const desc = String(row['Description'] || '').trim();
          const empId = nameToIdMap[empName.toLowerCase()];

          const rowErrors: string[] = [];
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) rowErrors.push('invalid date');
          if (!empId) rowErrors.push(`employee "${empName}" not found`);
          if (isNaN(conveyance) || conveyance <= 0) rowErrors.push('invalid conveyance amount');
          if (rowErrors.length) errors.push(`Row ${rowNum}: ${rowErrors.join(', ')}`);
          else parsed.push({ expense_date: date, field_boy_id: empId, kilometres: km, conveyance_amount: conveyance, credit_total: credit, description: desc || null });
        });
        setBulkErrors(errors);
        setBulkRows(parsed);
      } catch (err: any) {
        setBulkErrors([`File read error: ${err.message}`]);
      }
    };
    reader.readAsBinaryString(file);
    e.target.value = '';
  };

  const handleBulkUpload = async () => {
    if (!bulkRows.length) return;
    setBulkUploading(true);
    try {
      const payload = bulkRows.map(r => ({ ...r, status: 'approved', approved_by: user!.id, approved_at: new Date().toISOString() }));
      const { error } = await supabase.from('field_expenses').insert(payload);
      if (error) throw error;
      toast.success(`${payload.length} field expenses uploaded`);
      setBulkOpen(false);
      setBulkRows([]);
      setBulkErrors([]);
      fetchAll();
    } catch (e: any) {
      toast.error('Upload failed: ' + e.message);
    } finally {
      setBulkUploading(false);
    }
  };

  // ── Excel Export (D-E8) ─────────────────────────────────────────────
  // Exports exactly the rows the list is showing: the filtered month
  // (plus specific date / status / user / credit-only / search filters).
  // DR and CR stay separate, matching the on-screen table.
  const handleExport = () => {
    const rows = combined.map(row => {
      const dr = debitOf(row);
      const cr = creditOf(row);
      if (row.source === 'field') {
        const f = row as FieldExpense;
        return {
          Date: row.expense_date,
          Employee: row.userName,
          Type: 'Field / Conveyance',
          Category: 'Conveyance',
          Kilometres: f.kilometres,
          Description: f.description || '',
          'Debit (DR) ₹': dr,
          'Credit (CR) ₹': cr,
          'Net ₹': dr - cr,
          Status: row.status,
          'Admin Comment': f.admin_comment || '',
        };
      }
      const e = row as EmployeeExpense;
      return {
        Date: row.expense_date,
        Employee: row.userName,
        Type: 'Employee Expense',
        Category: e.category === 'other' ? (e.custom_category || 'Other') : e.category,
        Kilometres: '',
        Description: e.description,
        'Debit (DR) ₹': dr,
        'Credit (CR) ₹': cr,
        'Net ₹': dr - cr,
        Status: row.status,
        'Admin Comment': '',
      };
    });
    const exportRows = rows.length ? rows : [{ info: 'No data' }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows), 'Field Expenses');
    XLSX.writeFile(wb, `Field_Expenses_${specificDate || month}.xlsx`);
    toast.success('Excel downloaded');
  };

  const StatusBadge = ({ status }: { status: string }) => (
    <span className={cn(
      "px-2 py-0.5 rounded-full text-[10px] font-bold uppercase",
      status === 'approved' ? "bg-green-100 text-green-700" :
      status === 'rejected' ? "bg-red-100 text-red-700" :
      "bg-amber-100 text-amber-700"
    )}>
      {status}
    </span>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-2">
          <div className="h-9 w-9 rounded-lg bg-orange-500 flex items-center justify-center shrink-0">
            <Truck className="h-5 w-5 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-800">Field Expenses</h2>
            <p className="text-sm text-slate-500">Conveyance & field team spends — by month</p>
          </div>
        </div>
        <div className="flex gap-2 w-full sm:w-auto flex-wrap">
          <Button variant="outline" onClick={handleExport} className="flex-1 sm:flex-none">
            <Download className="h-4 w-4 mr-1" /> Export
          </Button>
          <Button variant="outline" onClick={() => setBulkOpen(true)} className="flex-1 sm:flex-none">
            <Upload className="h-4 w-4 mr-1" /> Bulk Upload
          </Button>
          <Button onClick={() => setAddOpen(true)} className="flex-1 sm:flex-none bg-orange-500 hover:bg-orange-600">
            <Plus className="h-4 w-4 mr-1" /> Add Field Expense
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-center gap-3 bg-white border border-slate-200 rounded-xl p-3 shadow-sm">
        <Button variant="ghost" size="sm" onClick={() => shiftMonth(-1)}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="font-semibold text-slate-800 w-36 text-center">
          {format(parseISO(month + '-01'), 'MMMM yyyy')}
        </span>
        <Button variant="ghost" size="sm" onClick={() => shiftMonth(1)}><ChevronRight className="h-4 w-4" /></Button>
      </div>

      {/* Summary cards — DR/CR shown separately, never merged */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-amber-100 p-3.5 shadow-sm">
          <div className="flex items-center gap-1.5 text-amber-600 text-[10px] font-semibold uppercase mb-1">
            <Clock className="h-3.5 w-3.5" /> Pending
          </div>
          <p className="text-xl font-bold text-slate-800">{pendingCount}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">₹{pendingTotal.toLocaleString('en-IN')} net</p>
        </div>
        <div className="bg-white rounded-xl border border-red-100 p-3.5 shadow-sm">
          <div className="flex items-center gap-1.5 text-red-500 text-[10px] font-semibold uppercase mb-1">
            DR — Conveyance
          </div>
          <p className="text-xl font-bold text-slate-800">₹{totalDebit.toLocaleString('en-IN')}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">Company spent</p>
        </div>
        <div className="bg-white rounded-xl border border-green-100 p-3.5 shadow-sm">
          <div className="flex items-center gap-1.5 text-green-600 text-[10px] font-semibold uppercase mb-1">
            CR — Collected
          </div>
          <p className="text-xl font-bold text-slate-800">₹{totalCredit.toLocaleString('en-IN')}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">From customers</p>
        </div>
        <div className="bg-white rounded-xl border border-blue-100 p-3.5 shadow-sm">
          <div className="flex items-center gap-1.5 text-blue-600 text-[10px] font-semibold uppercase mb-1">
            Net Payable
          </div>
          <p className="text-xl font-bold text-slate-800">₹{netPayable.toLocaleString('en-IN')}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">DR − CR</p>
        </div>
      </div>

      {/* Per-employee monthly breakdown */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50">
          <h3 className="text-sm font-semibold text-slate-700">Employee-wise Total — {format(parseISO(month + '-01'), 'MMMM yyyy')}</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">Approved amounts only • DR = spent, CR = collected</p>
        </div>
        <div className="divide-y divide-slate-100 md:divide-y-0 md:grid md:grid-cols-2 md:gap-px md:bg-slate-100">
          {userBreakdown.length === 0 ? (
            <div className="p-6 text-center text-slate-400 text-sm md:col-span-2">No approved data for this month</div>
          ) : userBreakdown.map((u) => (
            <div key={u.name} className="flex items-center justify-between gap-2 p-2.5 bg-white">
              <div className="flex items-center gap-2 min-w-0">
                <div className="h-7 w-7 rounded-full bg-slate-800 text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                  {u.name.split(' ').map(n => n[0]).join('').toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-slate-800 text-xs truncate">{u.name}</p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {u.fieldCount > 0 && `${u.fieldCount} field`}
                    {u.fieldCount > 0 && u.employeeCount > 0 && ' • '}
                    {u.employeeCount > 0 && `${u.employeeCount} exp`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-right">
                {u.fieldCount > 0 && (
                  <>
                    <div>
                      <p className="text-[9px] text-red-500 font-semibold uppercase leading-tight">DR</p>
                      <p className="text-xs font-bold text-slate-700 leading-tight">₹{u.fieldDebit.toLocaleString('en-IN')}</p>
                    </div>
                    <div>
                      <p className="text-[9px] text-green-600 font-semibold uppercase leading-tight">CR</p>
                      <p className="text-xs font-bold text-slate-700 leading-tight">₹{u.fieldCredit.toLocaleString('en-IN')}</p>
                    </div>
                  </>
                )}
                {u.employeeCount > 0 && (
                  <div>
                    <p className="text-[9px] text-purple-500 font-semibold uppercase leading-tight">Exp</p>
                    <p className="text-xs font-bold text-slate-700 leading-tight">₹{u.employeeTotal.toLocaleString('en-IN')}</p>
                  </div>
                )}
                <div className="pl-2 border-l border-slate-200">
                  <p className="text-[9px] text-slate-400 font-semibold uppercase leading-tight">Net</p>
                  <p className="text-sm font-bold text-slate-900 leading-tight">₹{(u.fieldDebit - u.fieldCredit + u.employeeTotal).toLocaleString('en-IN')}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, description, category, date…"
              className="w-64 pl-8"
            />
          </div>
          <Select value={statusFilter} onValueChange={(v: any) => setStatusFilter(v)}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
          <Select value={userFilter} onValueChange={setUserFilter}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Employees</SelectItem>
              {users.map(u => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input
            type="date"
            value={specificDate}
            onChange={(e) => setSpecificDate(e.target.value)}
            className="w-40"
            title="Specific date filter"
          />
          {specificDate && (
            <Button variant="ghost" size="sm" className="h-9 px-2 text-slate-400" onClick={() => setSpecificDate('')}>
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
          <Select value={sortMode} onValueChange={(v: any) => setSortMode(v)}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="date">Date wise</SelectItem>
              <SelectItem value="recent">Recent Changes</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant={creditOnly ? 'default' : 'outline'}
            size="sm"
            className={cn("h-9", creditOnly && "bg-green-600 hover:bg-green-700")}
            onClick={() => setCreditOnly(v => !v)}
          >
            Credit Only
          </Button>
          {(search || statusFilter !== 'all' || userFilter !== 'all' || specificDate || creditOnly) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 text-slate-500"
              onClick={() => { setSearch(''); setStatusFilter('all'); setUserFilter('all'); setSpecificDate(''); setCreditOnly(false); }}
            >
              <X className="h-3.5 w-3.5 mr-1" /> Clear filters
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400">{combined.length} entries shown</span>
          {selectMode && selectedKeys.size > 0 && (
            <Button variant="outline" size="sm" className="text-red-600 border-red-200 hover:bg-red-50" onClick={() => setBulkDeleteOpen(true)}>
              <Trash2 className="h-4 w-4 mr-1" /> Delete {selectedKeys.size}
            </Button>
          )}
          <Button
            variant={selectMode ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => { setSelectMode(v => !v); setSelectedKeys(new Set()); }}
          >
            {selectMode ? 'Cancel' : 'Select'}
          </Button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {selectMode && combined.length > 0 && (
          <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-100 bg-slate-50">
            <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} className="h-4 w-4 rounded border-slate-300" />
            <span className="text-xs text-slate-500 font-medium">Select all</span>
          </div>
        )}
        <div className="divide-y divide-slate-100">
          {loading ? (
            <div className="p-10 text-center text-slate-400 text-sm">Loading...</div>
          ) : combined.length === 0 ? (
            <div className="p-10 text-center text-slate-400 text-sm">No entries for this filter</div>
          ) : combined.map((row) => {
            const dr = debitOf(row);
            const cr = creditOf(row);
            return (
              <div key={rowKey(row)} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 hover:bg-slate-50">
                <div className="flex items-center gap-3 min-w-0">
                  {selectMode && (
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(rowKey(row))}
                      onChange={() => toggleSelectOne(row)}
                      className="h-4 w-4 rounded border-slate-300 shrink-0"
                    />
                  )}
                  <div className="h-9 w-9 rounded-full bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                    <User className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-slate-800 text-sm">{row.userName}</p>
                      <StatusBadge status={row.status} />
                    </div>
                    <p className="text-xs text-slate-500 truncate">
                      {row.source === 'field'
                        ? `${(row as FieldExpense).kilometres} km • ${(row as FieldExpense).description || 'Conveyance'}`
                        : `${(row as EmployeeExpense).category === 'other' ? (row as EmployeeExpense).custom_category : (row as EmployeeExpense).category} • ${(row as EmployeeExpense).description}`}
                    </p>
                    <p className="text-[11px] text-slate-400">{format(parseISO(row.expense_date), 'dd MMM yyyy')} • {row.source === 'field' ? 'Field/Conveyance' : 'Employee Expense'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 justify-end">
                  {/* Separate DR / CR display — never combined */}
                  <div className="flex items-center gap-2">
                    <div className="text-right">
                      <p className="text-[9px] text-red-500 font-semibold uppercase leading-tight">DR</p>
                      <p className="text-sm font-bold text-red-600 leading-tight">₹{dr.toLocaleString('en-IN')}</p>
                    </div>
                    {cr > 0 && (
                      <div className="text-right">
                        <p className="text-[9px] text-green-600 font-semibold uppercase leading-tight">CR</p>
                        <p className="text-sm font-bold text-green-600 leading-tight">₹{cr.toLocaleString('en-IN')}</p>
                      </div>
                    )}
                  </div>
                  {row.status === 'pending' && (
                    <>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-green-600 hover:bg-green-50" onClick={() => approve(row)} title="Approve">
                        <Check className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-red-500 hover:bg-red-50" onClick={() => setRejectTarget(row)} title="Reject">
                        <X className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-slate-500 hover:bg-slate-100" onClick={() => openEdit(row)} title="Edit">
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-red-400 hover:bg-red-50" onClick={() => setDeleteTarget(row)} title="Delete">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Add Field Expense Modal */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Field Expense</DialogTitle>
            <DialogDescription>Manually log a conveyance entry (auto-approved). Conveyance = company spend (DR). Credit = collected from customer (CR).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <label className="text-xs font-medium text-slate-600">Employee</label>
              <Select value={addForm.field_boy_id} onValueChange={(v) => setAddForm({ ...addForm, field_boy_id: v })}>
                <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
                <SelectContent>{users.filter((u: any) => u.role === 'field_boy').map(u => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-600">Date</label>
                <Input type="date" value={addForm.expense_date} onChange={(e) => setAddForm({ ...addForm, expense_date: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Kilometres</label>
                <Input type="number" value={addForm.kilometres} onChange={(e) => setAddForm({ ...addForm, kilometres: e.target.value })} placeholder="0" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-red-500">Conveyance (DR) ₹</label>
                <Input type="number" value={addForm.conveyance_amount} onChange={(e) => setAddForm({ ...addForm, conveyance_amount: e.target.value })} placeholder="0" />
              </div>
              <div>
                <label className="text-xs font-medium text-green-600">Credit Collected (CR) ₹</label>
                <Input type="number" value={addForm.credit_total} onChange={(e) => setAddForm({ ...addForm, credit_total: e.target.value })} placeholder="0" />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Description (optional)</label>
              <Input value={addForm.description} onChange={(e) => setAddForm({ ...addForm, description: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={saveFieldAdd} disabled={saving} className="bg-orange-500 hover:bg-orange-600">{saving ? 'Saving...' : 'Add & Approve'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Modal */}
      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit {editTarget?.source === 'field' ? 'Field Expense' : 'Employee Expense'}</DialogTitle>
            <DialogDescription>Update the entry for {editTarget?.userName}.</DialogDescription>
          </DialogHeader>
          {editTarget?.source === 'field' ? (
            <div className="space-y-3 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600">Date</label>
                  <Input type="date" value={editForm.expense_date || ''} onChange={(e) => setEditForm({ ...editForm, expense_date: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600">Kilometres</label>
                  <Input type="number" value={editForm.kilometres || ''} onChange={(e) => setEditForm({ ...editForm, kilometres: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-red-500">Conveyance (DR) ₹</label>
                  <Input type="number" value={editForm.conveyance_amount || ''} onChange={(e) => setEditForm({ ...editForm, conveyance_amount: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-green-600">Credit Collected (CR) ₹</label>
                  <Input type="number" value={editForm.credit_total || ''} onChange={(e) => setEditForm({ ...editForm, credit_total: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Description</label>
                <Input value={editForm.description || ''} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
              </div>
            </div>
          ) : (
            <div className="space-y-3 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600">Date</label>
                  <Input type="date" value={editForm.expense_date || ''} onChange={(e) => setEditForm({ ...editForm, expense_date: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600">Amount ₹</label>
                  <Input type="number" value={editForm.amount || ''} onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Category</label>
                <Input value={editForm.category || ''} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Description</label>
                <Input value={editForm.description || ''} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)}>Cancel</Button>
            <Button onClick={saveEdit} disabled={saving}>{saving ? 'Saving...' : 'Save Changes'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Upload Modal */}
      <Dialog open={bulkOpen} onOpenChange={(open) => { setBulkOpen(open); if (!open) { setBulkRows([]); setBulkErrors([]); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5" /> Bulk Upload Field Expenses</DialogTitle>
            <DialogDescription>Upload many field expenses at once from an Excel file (auto-approved).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Button variant="outline" size="sm" onClick={downloadSample} className="w-full">
              <Download className="h-4 w-4 mr-1" /> Download Sample Excel
            </Button>
            <div className="border-2 border-dashed border-slate-200 rounded-lg p-4 text-center">
              <input type="file" accept=".xlsx,.xls,.csv" onChange={handleBulkFilePick} className="text-sm" />
            </div>
            {bulkErrors.length > 0 && (
              <div className="bg-red-50 border border-red-100 rounded-lg p-3 max-h-32 overflow-y-auto">
                <p className="text-xs font-semibold text-red-600 mb-1">{bulkErrors.length} row(s) me error:</p>
                {bulkErrors.map((err, i) => <p key={i} className="text-[11px] text-red-500">{err}</p>)}
              </div>
            )}
            {bulkRows.length > 0 && (
              <div className="bg-green-50 border border-green-100 rounded-lg p-3">
                <p className="text-sm font-semibold text-green-700">{bulkRows.length} valid rows ready to upload</p>
                <p className="text-xs text-green-600">
                  DR: ₹{bulkRows.reduce((s, r) => s + r.conveyance_amount, 0).toLocaleString('en-IN')} •
                  CR: ₹{bulkRows.reduce((s, r) => s + r.credit_total, 0).toLocaleString('en-IN')}
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkOpen(false)}>Cancel</Button>
            <Button onClick={handleBulkUpload} disabled={!bulkRows.length || bulkUploading} className="bg-orange-500 hover:bg-orange-600">
              {bulkUploading ? 'Uploading...' : `Upload ${bulkRows.length || ''} Rows`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Modal */}
      <Dialog open={!!rejectTarget} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject Expense</DialogTitle>
            <DialogDescription>Optionally tell {rejectTarget?.userName} why this was rejected.</DialogDescription>
          </DialogHeader>
          <Input
            value={rejectComment}
            onChange={(e) => setRejectComment(e.target.value)}
            placeholder="Reason (optional)"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700" onClick={reject}>Reject</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Single Delete Confirm */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600"><AlertTriangle className="h-5 w-5" /> Delete Entry</DialogTitle>
            <DialogDescription>Delete this expense entry for {deleteTarget?.userName}? This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700" onClick={handleDelete}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirm */}
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600"><AlertTriangle className="h-5 w-5" /> Delete {selectedKeys.size} Entries</DialogTitle>
            <DialogDescription>Are you sure you want to permanently delete these {selectedKeys.size} selected entries? This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkDeleteOpen(false)}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700" onClick={handleBulkDelete} disabled={bulkDeleting}>
              {bulkDeleting ? 'Deleting...' : `Delete ${selectedKeys.size} Entries`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default FieldExpensesPage;
