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
  Plus, TrendingDown, TrendingUp, Wallet, Pencil, Trash2, AlertTriangle,
  ChevronLeft, ChevronRight, Store, Upload, Download, FileSpreadsheet, X, Search
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { format, parseISO, endOfMonth } from 'date-fns';
import * as XLSX from 'xlsx';

interface OfficeExpense {
  id: string;
  category: string;
  spent_by_name: string | null;
  amount: number;
  description: string;
  remarks: string | null;
  expense_date: string;
}
interface AdminCredit {
  id: string;
  category: string;
  custom_category: string | null;
  amount: number;
  description: string;
  credit_date: string;
  reference: string | null;
}

const OFFICE_CATEGORIES = ['Rent', 'Electricity', 'Internet', 'Stationery', 'Salary', 'Maintenance', 'Other'];
const CREDIT_CATEGORIES = [
  { value: 'sale_revenue', label: 'Sale Revenue' },
  { value: 'investment', label: 'Investment' },
  { value: 'refund', label: 'Refund' },
  { value: 'other', label: 'Other' },
];

const EMPTY_EXPENSE = { category: 'Rent', spent_by_name: '', amount: '', description: '', remarks: '', expense_date: format(new Date(), 'yyyy-MM-dd') };
const EMPTY_CREDIT = { category: 'sale_revenue', custom_category: '', amount: '', description: '', credit_date: format(new Date(), 'yyyy-MM-dd'), reference: '' };

type Row = ({ kind: 'expense' } & OfficeExpense) | ({ kind: 'credit' } & AdminCredit);

const StoreExpensesPage: React.FC = () => {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [expenses, setExpenses] = useState<OfficeExpense[]>([]);
  const [credits, setCredits] = useState<AdminCredit[]>([]);
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [specificDate, setSpecificDate] = useState(''); // '' = whole month
  const [categoryView, setCategoryView] = useState(false);
  const [search, setSearch] = useState(''); // text search: description, remarks, spent-by, category
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [spentByFilter, setSpentByFilter] = useState('all');

  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseForm, setExpenseForm] = useState(EMPTY_EXPENSE);
  const [editExpenseId, setEditExpenseId] = useState<string | null>(null);

  const [creditOpen, setCreditOpen] = useState(false);
  const [creditForm, setCreditForm] = useState(EMPTY_CREDIT);
  const [editCreditId, setEditCreditId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'expense' | 'credit'; id: string; label: string } | null>(null);

  // Bulk select
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Bulk upload (office expenses only)
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<any[]>([]);
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [bulkUploading, setBulkUploading] = useState(false);

  // ── D-E3: Supabase caps a single select at 1000 rows. Fetch the
  // selected month server-side (gte/lte on the date column) in
  // 1000-row pages, so totals never silently lose older rows once
  // a table grows past 1000. Re-runs when `month` changes.
  const monthRange = (m: string): [string, string] => {
    const [y, mo] = m.split('-').map(Number);
    return [`${m}-01`, format(endOfMonth(new Date(y, mo - 1, 1)), 'yyyy-MM-dd')];
  };

  const fetchPaged = async <T,>(table: string, dateCol: string, from: string, to: string): Promise<T[]> => {
    const all: T[] = [];
    let start = 0;
    for (;;) {
      const { data, error } = await supabase.from(table).select('*')
        .gte(dateCol, from).lte(dateCol, to)
        .order(dateCol, { ascending: false })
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
      const [expRows, credRows] = await Promise.all([
        fetchPaged<OfficeExpense>('office_expenses', 'expense_date', from, to),
        fetchPaged<AdminCredit>('admin_credits', 'credit_date', from, to),
      ]);
      setExpenses(expRows);
      setCredits(credRows);
    } catch (e: any) {
      toast.error('Failed to load store expenses');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [month]);

  const monthExpenses = useMemo(
    () => expenses.filter(e => e.expense_date?.startsWith(month) && (!specificDate || e.expense_date === specificDate)),
    [expenses, month, specificDate]
  );
  const monthCredits = useMemo(
    () => credits.filter(c => c.credit_date?.startsWith(month) && (!specificDate || c.credit_date === specificDate)),
    [credits, month, specificDate]
  );

  // Search + category + spent-by filters apply to the LIST only — month
  // totals and the category breakdown above keep using the full month lists.
  const spentByOptions = useMemo(
    () => [...new Set(expenses.map(e => e.spent_by_name).filter(Boolean))] as string[],
    [expenses]
  );
  const matchesSearch = (hay: string, q: string) => !q || hay.toLowerCase().includes(q.toLowerCase());
  const filteredExpenses = useMemo(() => monthExpenses.filter(e => {
    if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
    if (spentByFilter !== 'all' && (e.spent_by_name || '') !== spentByFilter) return false;
    return matchesSearch([e.description, e.remarks, e.spent_by_name, e.category, String(e.amount), e.expense_date].filter(Boolean).join(' '), search.trim());
  }), [monthExpenses, search, categoryFilter, spentByFilter]);
  const filteredCredits = useMemo(() => monthCredits.filter(c => {
    if (categoryFilter !== 'all' && c.category !== categoryFilter) return false;
    return matchesSearch([c.description, c.reference, c.category, c.custom_category, String(c.amount), c.credit_date].filter(Boolean).join(' '), search.trim());
  }), [monthCredits, search, categoryFilter]);

  // Category-wise spend breakdown (expenses only) for the "Category wise spent" view
  const categoryBreakdown = useMemo(() => {
    const map: Record<string, { total: number; count: number }> = {};
    monthExpenses.forEach(e => {
      if (!map[e.category]) map[e.category] = { total: 0, count: 0 };
      map[e.category].total += Number(e.amount);
      map[e.category].count += 1;
    });
    return Object.entries(map)
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.total - a.total);
  }, [monthExpenses]);

  const totalSpent = monthExpenses.reduce((s, e) => s + Number(e.amount), 0);
  const totalCredit = monthCredits.reduce((s, c) => s + Number(c.amount), 0);
  const net = totalCredit - totalSpent;

  const combinedRows: Row[] = useMemo(() => {
    const a: Row[] = filteredExpenses.map(e => ({ kind: 'expense', ...e }));
    const b: Row[] = filteredCredits.map(c => ({ kind: 'credit', ...c }));
    return [...a, ...b].sort((x, y) => {
      const dx = x.kind === 'expense' ? x.expense_date : x.credit_date;
      const dy = y.kind === 'expense' ? y.expense_date : y.credit_date;
      return dy.localeCompare(dx);
    });
  }, [filteredExpenses, filteredCredits]);

  const shiftMonth = (delta: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(format(d, 'yyyy-MM'));
  };

  const openAddExpense = () => { setEditExpenseId(null); setExpenseForm(EMPTY_EXPENSE); setExpenseOpen(true); };
  const openEditExpense = (e: OfficeExpense) => {
    setEditExpenseId(e.id);
    setExpenseForm({
      category: e.category, spent_by_name: e.spent_by_name || '', amount: String(e.amount),
      description: e.description, remarks: e.remarks || '', expense_date: e.expense_date,
    });
    setExpenseOpen(true);
  };
  const saveExpense = async () => {
    if (!expenseForm.amount || parseFloat(expenseForm.amount) <= 0) { toast.error('Amount daalo'); return; }
    if (!expenseForm.description.trim()) { toast.error('Description daalo'); return; }

    // Duplicate guard: same date + same category + same amount already exists (skip check when editing that same entry)
    const amt = parseFloat(expenseForm.amount);
    const isDuplicate = expenses.some(e =>
      e.id !== editExpenseId &&
      e.expense_date === expenseForm.expense_date &&
      e.category === expenseForm.category &&
      Number(e.amount) === amt
    );
    if (isDuplicate) {
      toast.error(`Ye entry pehle se maujood hai — ${expenseForm.category}, ₹${amt}, ${format(parseISO(expenseForm.expense_date), 'dd MMM yyyy')} ko. Dobara add nahi kiya.`);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        category: expenseForm.category,
        spent_by_name: expenseForm.spent_by_name.trim() || null,
        amount: parseFloat(expenseForm.amount),
        description: expenseForm.description.trim(),
        remarks: expenseForm.remarks.trim() || null,
        expense_date: expenseForm.expense_date,
        added_by: user!.id,
        updated_at: new Date().toISOString(),
      };
      const { error } = editExpenseId
        ? await supabase.from('office_expenses').update(payload).eq('id', editExpenseId)
        : await supabase.from('office_expenses').insert(payload);
      if (error) throw error;
      toast.success(editExpenseId ? 'Expense updated' : 'Expense added');
      setExpenseOpen(false);
      fetchAll();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  };

  const openAddCredit = () => { setEditCreditId(null); setCreditForm(EMPTY_CREDIT); setCreditOpen(true); };
  const openEditCredit = (c: AdminCredit) => {
    setEditCreditId(c.id);
    setCreditForm({
      category: c.category, custom_category: c.custom_category || '', amount: String(c.amount),
      description: c.description, credit_date: c.credit_date, reference: c.reference || '',
    });
    setCreditOpen(true);
  };
  const saveCredit = async () => {
    if (!creditForm.amount || parseFloat(creditForm.amount) <= 0) { toast.error('Amount daalo'); return; }
    if (!creditForm.description.trim()) { toast.error('Description daalo'); return; }
    setSaving(true);
    try {
      const payload = {
        category: creditForm.category,
        custom_category: creditForm.category === 'other' ? (creditForm.custom_category || null) : null,
        amount: parseFloat(creditForm.amount),
        description: creditForm.description.trim(),
        credit_date: creditForm.credit_date,
        reference: creditForm.reference.trim() || null,
        added_by: user!.id,
        updated_at: new Date().toISOString(),
      };
      const { error } = editCreditId
        ? await supabase.from('admin_credits').update(payload).eq('id', editCreditId)
        : await supabase.from('admin_credits').insert(payload);
      if (error) throw error;
      toast.success(editCreditId ? 'Credit updated' : 'Credit added');
      setCreditOpen(false);
      fetchAll();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const table = deleteTarget.kind === 'expense' ? 'office_expenses' : 'admin_credits';
      const { error } = await supabase.from(table).delete().eq('id', deleteTarget.id);
      if (error) throw error;
      toast.success('Deleted');
      setDeleteTarget(null);
      fetchAll();
    } catch (e: any) { toast.error(e.message); }
  };

  const rowKey = (row: Row) => `${row.kind}-${row.id}`;
  const allSelected = combinedRows.length > 0 && combinedRows.every(r => selectedKeys.has(rowKey(r)));
  const toggleSelectAll = () => {
    if (allSelected) setSelectedKeys(new Set());
    else setSelectedKeys(new Set(combinedRows.map(rowKey)));
  };
  const toggleSelectOne = (row: Row) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      const k = rowKey(row);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  };

  const handleBulkDelete = async () => {
    setBulkDeleting(true);
    try {
      const expenseIds = combinedRows.filter(r => r.kind === 'expense' && selectedKeys.has(rowKey(r))).map(r => r.id);
      const creditIds = combinedRows.filter(r => r.kind === 'credit' && selectedKeys.has(rowKey(r))).map(r => r.id);
      if (expenseIds.length) {
        const { error } = await supabase.from('office_expenses').delete().in('id', expenseIds);
        if (error) throw error;
      }
      if (creditIds.length) {
        const { error } = await supabase.from('admin_credits').delete().in('id', creditIds);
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

  // ── Bulk Upload (Office Expenses) ───────────────────────────────────
  const downloadSample = () => {
    const sampleRows = [
      { 'Date (YYYY-MM-DD)': format(new Date(), 'yyyy-MM-dd'), Category: 'Refreshment', 'Spent By Name': 'Ram', Description: 'Tea for office', Remarks: '', Amount: 45 },
      { 'Date (YYYY-MM-DD)': format(new Date(), 'yyyy-MM-dd'), Category: 'Recharge', 'Spent By Name': 'Vishnu', Description: 'Recharge for customer', Remarks: '', Amount: 199 },
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    ws['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 16 }, { wch: 30 }, { wch: 20 }, { wch: 10 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
    XLSX.writeFile(wb, 'StoreExpense_Sample.xlsx');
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
        const seenInFile = new Set<string>(); // date|category|amount — dedupe within the uploaded file itself
        raw.forEach((row, i) => {
          const rowNum = i + 2;
          const date = String(row['Date (YYYY-MM-DD)'] || '').trim();
          const category = String(row['Category'] || '').trim();
          const spentBy = String(row['Spent By Name'] || '').trim();
          const desc = String(row['Description'] || '').trim();
          const remarks = String(row['Remarks'] || '').trim();
          const amount = parseFloat(String(row['Amount'] || '').replace(/[^0-9.]/g, ''));
          const rowErrors: string[] = [];
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) rowErrors.push('invalid date');
          if (!category) rowErrors.push('category empty');
          if (!desc) rowErrors.push('description empty');
          if (isNaN(amount) || amount <= 0) rowErrors.push('invalid amount');

          if (!rowErrors.length) {
            const dupKey = `${date}|${category}|${amount}`;
            const existsInDb = expenses.some(e => e.expense_date === date && e.category === category && Number(e.amount) === amount);
            if (existsInDb) rowErrors.push('duplicate — already exists in system');
            else if (seenInFile.has(dupKey)) rowErrors.push('duplicate — repeated in this file');
            else seenInFile.add(dupKey);
          }

          if (rowErrors.length) errors.push(`Row ${rowNum}: ${rowErrors.join(', ')}`);
          else parsed.push({ expense_date: date, category, spent_by_name: spentBy || null, description: desc, remarks: remarks || null, amount });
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
      const payload = bulkRows.map(r => ({ ...r, added_by: user!.id, updated_at: new Date().toISOString() }));
      const { error } = await supabase.from('office_expenses').insert(payload);
      if (error) throw error;
      toast.success(`${payload.length} expenses uploaded`);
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
  // (plus specific date / search / category / spent-by filters).
  const handleExport = () => {
    const rows = combinedRows.map(row => {
      if (row.kind === 'expense') {
        return {
          Date: row.expense_date,
          Type: 'Expense',
          Category: row.category,
          Description: row.description,
          'Spent By': row.spent_by_name || '',
          Reference: '',
          Remarks: row.remarks || '',
          'Amount ₹': -Number(row.amount),
        };
      }
      const label = row.category === 'other'
        ? (row.custom_category || 'Other')
        : (CREDIT_CATEGORIES.find(c => c.value === row.category)?.label || row.category);
      return {
        Date: row.credit_date,
        Type: 'Credit',
        Category: label,
        Description: row.description,
        'Spent By': '',
        Reference: row.reference || '',
        Remarks: '',
        'Amount ₹': Number(row.amount),
      };
    });
    const totalSpent = combinedRows.filter(r => r.kind === 'expense').reduce((s, r) => s + Number(r.amount), 0);
    const totalCredit = combinedRows.filter(r => r.kind === 'credit').reduce((s, r) => s + Number(r.amount), 0);
    const exportRows = rows.length ? [
      ...rows,
      { Date: '', Type: '', Category: '', Description: '', 'Spent By': '', Reference: '', Remarks: '', 'Amount ₹': '' as any },
      { Date: '', Type: 'Total Spent', Category: '', Description: '', 'Spent By': '', Reference: '', Remarks: '', 'Amount ₹': -totalSpent },
      { Date: '', Type: 'Total Credited', Category: '', Description: '', 'Spent By': '', Reference: '', Remarks: '', 'Amount ₹': totalCredit },
      { Date: '', Type: 'Net', Category: '', Description: '', 'Spent By': '', Reference: '', Remarks: '', 'Amount ₹': totalCredit - totalSpent },
    ] : [{ info: 'No data' }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows), 'Store Expenses');
    XLSX.writeFile(wb, `Store_Expenses_${specificDate || month}.xlsx`);
    toast.success('Excel downloaded');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-2">
          <div className="h-9 w-9 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
            <Store className="h-5 w-5 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-800">Store Expenses</h2>
            <p className="text-sm text-slate-500">Office costs & money coming in — by month</p>
          </div>
        </div>
        <div className="flex gap-2 w-full sm:w-auto flex-wrap">
          <Button variant="outline" onClick={handleExport} className="flex-1 sm:flex-none">
            <Download className="h-4 w-4 mr-1" /> Export
          </Button>
          <Button variant="outline" onClick={() => setBulkOpen(true)} className="flex-1 sm:flex-none">
            <Upload className="h-4 w-4 mr-1" /> Bulk Upload
          </Button>
          <Button variant="outline" onClick={openAddCredit} className="flex-1 sm:flex-none border-green-200 text-green-700 hover:bg-green-50">
            <Plus className="h-4 w-4 mr-1" /> Credit
          </Button>
          <Button onClick={openAddExpense} className="flex-1 sm:flex-none bg-blue-600 hover:bg-blue-700">
            <Plus className="h-4 w-4 mr-1" /> Expense
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 bg-white border border-slate-200 rounded-xl p-3 shadow-sm relative">
        <Button variant="ghost" size="sm" onClick={() => shiftMonth(-1)}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="font-semibold text-slate-800 w-36 text-center">
          {format(parseISO(month + '-01'), 'MMMM yyyy')}
        </span>
        <Button variant="ghost" size="sm" onClick={() => shiftMonth(1)}><ChevronRight className="h-4 w-4" /></Button>
        <Input
          type="date"
          value={specificDate}
          onChange={(e) => setSpecificDate(e.target.value)}
          className="w-40 h-9"
          title="Specific date filter"
        />
        {specificDate && (
          <Button variant="ghost" size="sm" className="h-9 px-2 text-slate-400" onClick={() => setSpecificDate('')}>
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
        <Button
          variant={categoryView ? 'default' : 'outline'}
          size="sm"
          onClick={() => setCategoryView(v => !v)}
        >
          Category Wise
        </Button>
        {selectedKeys.size > 0 && (
          <Button variant="outline" size="sm" className="text-red-600 border-red-200 hover:bg-red-50" onClick={() => setBulkDeleteOpen(true)}>
            <Trash2 className="h-4 w-4 mr-1" /> Delete {selectedKeys.size} Selected
          </Button>
        )}
      </div>

      {/* Search + filters (list only — month totals above are unaffected) */}
      <div className="flex flex-wrap gap-2 items-center bg-white border border-slate-200 rounded-xl p-3 shadow-sm">
        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search description, remarks, spent-by, category…"
            className="w-64 pl-8"
          />
        </div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            {OFFICE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={spentByFilter} onValueChange={setSpentByFilter}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Spent By</SelectItem>
            {spentByOptions.map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}
          </SelectContent>
        </Select>
        {(search || categoryFilter !== 'all' || spentByFilter !== 'all') && (
          <Button variant="ghost" size="sm" className="h-9 text-slate-500" onClick={() => { setSearch(''); setCategoryFilter('all'); setSpentByFilter('all'); }}>
            <X className="h-3.5 w-3.5 mr-1" /> Clear filters
          </Button>
        )}
        <span className="text-xs text-slate-400 ml-auto">{combinedRows.length} entries shown</span>
      </div>

      {categoryView && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50">
            <h3 className="text-sm font-semibold text-slate-700">Category Wise Spent — {format(parseISO(month + '-01'), 'MMMM yyyy')}{specificDate ? ` • ${format(parseISO(specificDate), 'dd MMM')}` : ''}</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {categoryBreakdown.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">Is period me koi expense nahi hai</div>
            ) : categoryBreakdown.map(c => (
              <div key={c.category} className="flex items-center justify-between gap-3 p-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-8 w-8 rounded-full bg-red-50 text-red-500 flex items-center justify-center shrink-0 text-xs font-bold">
                    {c.category.slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-slate-800">{c.category}</p>
                    <p className="text-[11px] text-slate-400">{c.count} entr{c.count > 1 ? 'ies' : 'y'}</p>
                  </div>
                </div>
                <span className="font-bold text-sm text-red-500">₹{c.total.toLocaleString('en-IN')}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-red-100 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-red-500 text-xs font-semibold uppercase mb-1">
            <TrendingDown className="h-4 w-4" /> Total Spent
          </div>
          <p className="text-2xl font-bold text-slate-800">₹{totalSpent.toLocaleString('en-IN')}</p>
          <p className="text-[11px] text-slate-400 mt-1">{monthExpenses.length} entries this month</p>
        </div>
        <div className="bg-white rounded-xl border border-green-100 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-green-600 text-xs font-semibold uppercase mb-1">
            <TrendingUp className="h-4 w-4" /> Total Credited
          </div>
          <p className="text-2xl font-bold text-slate-800">₹{totalCredit.toLocaleString('en-IN')}</p>
          <p className="text-[11px] text-slate-400 mt-1">{monthCredits.length} entries this month</p>
        </div>
        <div className={cn("rounded-xl border p-4 shadow-sm", net >= 0 ? "bg-blue-50 border-blue-100" : "bg-orange-50 border-orange-100")}>
          <div className={cn("flex items-center gap-2 text-xs font-semibold uppercase mb-1", net >= 0 ? "text-blue-600" : "text-orange-600")}>
            <Wallet className="h-4 w-4" /> Net This Month
          </div>
          <p className="text-2xl font-bold text-slate-800">{net >= 0 ? '+' : ''}₹{net.toLocaleString('en-IN')}</p>
          <p className="text-[11px] text-slate-400 mt-1">{net >= 0 ? 'Profit' : 'Loss'} for {format(parseISO(month + '-01'), 'MMM yyyy')}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-700">Transactions — {format(parseISO(month + '-01'), 'MMMM yyyy')}</h3>
          {combinedRows.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-slate-500 font-medium cursor-pointer">
              <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} className="h-4 w-4 rounded border-slate-300" />
              Select all
            </label>
          )}
        </div>
        <div className="divide-y divide-slate-100">
          {loading ? (
            <div className="p-10 text-center text-slate-400 text-sm">Loading...</div>
          ) : combinedRows.length === 0 ? (
            <div className="p-10 text-center text-slate-400 text-sm">Is mahine me koi entry nahi hai</div>
          ) : combinedRows.map((row) => {
            const isExpense = row.kind === 'expense';
            const date = isExpense ? row.expense_date : row.credit_date;
            const amount = row.amount;
            const label = isExpense ? row.category : (row.category === 'other' ? (row.custom_category || 'Other') : CREDIT_CATEGORIES.find(c => c.value === row.category)?.label || row.category);
            return (
              <div key={rowKey(row)} className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50">
                <div className="flex items-center gap-3 min-w-0">
                  <input
                    type="checkbox"
                    checked={selectedKeys.has(rowKey(row))}
                    onChange={() => toggleSelectOne(row)}
                    className="h-4 w-4 rounded border-slate-300 shrink-0"
                  />
                  <div className={cn("h-9 w-9 rounded-full flex items-center justify-center shrink-0", isExpense ? "bg-red-50 text-red-500" : "bg-green-50 text-green-600")}>
                    {isExpense ? <TrendingDown className="h-4 w-4" /> : <TrendingUp className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-slate-800 text-sm truncate">{label}</p>
                    <p className="text-xs text-slate-500 truncate">{row.description}</p>
                    <p className="text-[11px] text-slate-400">{format(parseISO(date), 'dd MMM yyyy')} {isExpense && row.spent_by_name ? `• by ${row.spent_by_name}` : ''}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={cn("font-bold text-sm", isExpense ? "text-red-500" : "text-green-600")}>
                    {isExpense ? '-' : '+'}₹{Number(amount).toLocaleString('en-IN')}
                  </span>
                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => isExpense ? openEditExpense(row) : openEditCredit(row)}>
                    <Pencil className="h-3.5 w-3.5 text-slate-400" />
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setDeleteTarget({ kind: row.kind, id: row.id, label })}>
                    <Trash2 className="h-3.5 w-3.5 text-red-400" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <Dialog open={expenseOpen} onOpenChange={setExpenseOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editExpenseId ? 'Edit' : 'Add'} Office Expense</DialogTitle>
            <DialogDescription>Rent, bills, salary — anything the office spent money on.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-600">Category</label>
                <Select value={expenseForm.category} onValueChange={(v) => setExpenseForm({ ...expenseForm, category: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{OFFICE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Date</label>
                <Input type="date" value={expenseForm.expense_date} onChange={(e) => setExpenseForm({ ...expenseForm, expense_date: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Amount (₹)</label>
              <Input type="number" value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} placeholder="0" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Description</label>
              <Input value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} placeholder="e.g. September rent" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Spent By (optional)</label>
              <Input value={expenseForm.spent_by_name} onChange={(e) => setExpenseForm({ ...expenseForm, spent_by_name: e.target.value })} placeholder="Name" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Remarks (optional)</label>
              <textarea
                className="w-full rounded-md border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={expenseForm.remarks}
                onChange={(e) => setExpenseForm({ ...expenseForm, remarks: e.target.value })}
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExpenseOpen(false)}>Cancel</Button>
            <Button onClick={saveExpense} disabled={saving}>{saving ? 'Saving...' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={creditOpen} onOpenChange={setCreditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editCreditId ? 'Edit' : 'Add'} Credit</DialogTitle>
            <DialogDescription>Money coming into the business.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-600">Category</label>
                <Select value={creditForm.category} onValueChange={(v) => setCreditForm({ ...creditForm, category: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{CREDIT_CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Date</label>
                <Input type="date" value={creditForm.credit_date} onChange={(e) => setCreditForm({ ...creditForm, credit_date: e.target.value })} />
              </div>
            </div>
            {creditForm.category === 'other' && (
              <div>
                <label className="text-xs font-medium text-slate-600">Custom category name</label>
                <Input value={creditForm.custom_category} onChange={(e) => setCreditForm({ ...creditForm, custom_category: e.target.value })} />
              </div>
            )}
            <div>
              <label className="text-xs font-medium text-slate-600">Amount (₹)</label>
              <Input type="number" value={creditForm.amount} onChange={(e) => setCreditForm({ ...creditForm, amount: e.target.value })} placeholder="0" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Description</label>
              <Input value={creditForm.description} onChange={(e) => setCreditForm({ ...creditForm, description: e.target.value })} />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Reference (optional)</label>
              <Input value={creditForm.reference} onChange={(e) => setCreditForm({ ...creditForm, reference: e.target.value })} placeholder="Invoice #, txn id, etc." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreditOpen(false)}>Cancel</Button>
            <Button onClick={saveCredit} disabled={saving}>{saving ? 'Saving...' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkOpen} onOpenChange={(open) => { setBulkOpen(open); if (!open) { setBulkRows([]); setBulkErrors([]); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5" /> Bulk Upload Expenses</DialogTitle>
            <DialogDescription>Excel file se ek saath kai office expenses upload karo.</DialogDescription>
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
                <p className="text-xs text-green-600">Total: ₹{bulkRows.reduce((s, r) => s + r.amount, 0).toLocaleString('en-IN')}</p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkOpen(false)}>Cancel</Button>
            <Button onClick={handleBulkUpload} disabled={!bulkRows.length || bulkUploading}>
              {bulkUploading ? 'Uploading...' : `Upload ${bulkRows.length || ''} Rows`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600"><AlertTriangle className="h-5 w-5" /> Delete Entry</DialogTitle>
            <DialogDescription>Are you sure you want to delete "{deleteTarget?.label}"? This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700" onClick={handleDelete}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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

export default StoreExpensesPage;
