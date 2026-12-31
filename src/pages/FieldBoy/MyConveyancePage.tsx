import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { totalBudgetUsage } from '@/lib/budgetUsage';
import {
  MapPin, IndianRupee, Plus, ChevronDown, ChevronUp, ChevronLeft, ChevronRight,
  Calculator, Car, AlertTriangle, Filter, Calendar, Search, Pencil, Trash2,
} from 'lucide-react';

/* ─────────────────────────────────────────────────────────────
   Field Boy — My Conveyance (with filters + month-wise fetch)
   File: src/pages/FieldBoy/MyConveyancePage.tsx
   Drop-in replacement for the old file. No other file needs
   changing: same route, same `field_expenses` table, same
   Add Expense modal, budget check and credit breakdown.
   Only the listing logic is new.

   Filters (all server-side, so a long history stays fast):
   1. Month       — <input type="month">, default = current month
                    (+ "All months" toggle)
   2. Date range  — From / To date (set karne par month ki jagah
                    ye range use hoti hai)
   3. Status      — All / Pending / Approved / Rejected
   4. Search      — description / notes / lead (customer) name
   5. Closure type — All / Ad-hoc / Closure-linked
   6. Credit      — All / Credit collected / No credit
   7. Amount range — conveyance ₹ min / max
   8. Sort        — Date newest / oldest, Amount high→low,
                    KM high→low
   + Pagination (20 per page, server-side range + exact count)
   + Summary cards (KM / Conveyance ₹ / Credit) for the
     SELECTED month/range — not only the current month.
   Budget check on submit still uses the CURRENT month's
   usage, even when an old month is being viewed.
   ───────────────────────────────────────────────────────────── */

const PAGE_SIZE = 20;

const EMPTY_FORM = {
  expense_date:      new Date().toISOString().split('T')[0],
  description:       '',
  kilometres:        '',
  conveyance_amount: '',
  notes:             '',
};
const EMPTY_CREDIT = {
  apartment_form:    '',
  security_deposit:  '',
  sim_charges:       '',
  other_charges:     '',
  other_description: '',
};

type CreditFilter = 'all' | 'with_credit' | 'no_credit';
type SortKey = 'date_desc' | 'date_asc' | 'amount_desc' | 'km_desc';

const currentMonth = () => new Date().toISOString().slice(0, 7);

/** "2026-12" -> [startISO, endISO) for that calendar month. */
const monthRange = (month: string): [string, string] => {
  const [y, m] = month.split('-').map(Number);
  return [new Date(y, m - 1, 1).toISOString(), new Date(y, m, 1).toISOString()];
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const StatusBadge = ({ s }: { s: string }) => {
  const map: Record<string, string> = {
    pending:  '🟡 Pending  — bg-yellow-100 text-yellow-800 border-yellow-200',
    approved: '✅ Approved — bg-green-100 text-green-800 border-green-200',
    rejected: '❌ Rejected — bg-red-100 text-red-800 border-red-200',
  };
  const [label, cls] = (map[s] || `${s} — bg-slate-100 text-slate-600 border-slate-200`).split(' — ');
  return <span className={`inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded-full border ${cls}`}>{label}</span>;
};

const MyConveyancePage: React.FC = () => {
  const { user } = useAuth();
  const [expenses,  setExpenses]  = useState<any[]>([]);
  const [leadMap,   setLeadMap]   = useState<Record<string, string>>({});
  const [loading,   setLoading]   = useState(true);
  const [total,     setTotal]     = useState(0);
  const [saving,    setSaving]    = useState(false);
  const [kmRate,    setKmRate]    = useState(5);
  const [isAddOpen, setIsAddOpen] = useState(false);
  // B-F19: editing a PENDING expense reuses the Add dialog. editingId is
  // null for a new expense. deletingExp holds the row awaiting delete
  // confirmation (in-app dialog, never window.confirm).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingExp, setDeletingExp] = useState<any | null>(null);
  const [expandedId,   setExpandedId]   = useState<string | null>(null);
  const [closureTypes, setClosureTypes] = useState<string[]>([]);

  // ── Filters ─────────────────────────────────────────────
  const [month, setMonth] = useState(currentMonth());
  const [allMonths, setAllMonths] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [closureFilter, setClosureFilter] = useState('all');
  const [creditFilter, setCreditFilter] = useState<CreditFilter>('all');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [sort, setSort] = useState<SortKey>('date_desc');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);

  // ── Summary for the SELECTED period ─────────────────────
  const [summary, setSummary] = useState({ totalKm: 0, totalConv: 0, totalCred: 0, pendingConv: 0, rejectedConv: 0, usedBudget: 0 });
  // ── Budget usage for the CURRENT month (submit validation) ──
  const [currentMonthUsed, setCurrentMonthUsed] = useState(0);

  // Budget state
  const [monthlyBudget, setMonthlyBudget] = useState<number | null>(null);
  const [budgetNote,    setBudgetNote]    = useState('');

  const [form,       setForm]       = useState(EMPTY_FORM);
  const [credit,     setCredit]     = useState(EMPTY_CREDIT);
  const [showCredit, setShowCredit] = useState(false);
  // B-F20: was the amount last set by the KM auto-fill? A hand-edited
  // amount must survive later KM changes.
  const [amountAuto, setAmountAuto] = useState(true);

  const creditTotal = useMemo(() =>
    ['apartment_form', 'security_deposit', 'sim_charges', 'other_charges']
      .reduce((s, k) => s + (parseFloat((credit as any)[k]) || 0), 0),
    [credit]
  );

  // Effective date range: custom From/To wins, else selected month, else none.
  const range = useMemo((): [string, string] | null => {
    if (fromDate || toDate) {
      const start = fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : new Date(2000, 0, 1).toISOString();
      const end = toDate
        ? new Date(new Date(`${toDate}T00:00:00`).getTime() + 24 * 60 * 60 * 1000).toISOString()
        : new Date(2100, 0, 1).toISOString();
      return [start, end];
    }
    if (allMonths) return null;
    return monthRange(month);
  }, [fromDate, toDate, allMonths, month]);

  const periodLabel = useMemo(() => {
    if (fromDate || toDate) return `${fromDate || '…'} to ${toDate || '…'}`;
    if (allMonths) return 'All months';
    return format(new Date(`${month}-01T00:00:00`), 'MMMM yyyy');
  }, [fromDate, toDate, allMonths, month]);

  const isCurrentMonthView = !fromDate && !toDate && !allMonths && month === currentMonth();

  const fetchData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      // ── Main list — server-side filters + pagination ──
      let query = supabase.from('field_expenses').select('*', { count: 'exact' }).eq('field_boy_id', user.id);
      if (range) query = query.gte('expense_date', range[0]).lt('expense_date', range[1]);
      if (statusFilter !== 'all') query = query.eq('status', statusFilter);
      if (closureFilter === 'adhoc') query = query.eq('closure_type', 'adhoc');
      else if (closureFilter === 'closure') query = query.neq('closure_type', 'adhoc');
      else if (closureFilter !== 'all') query = query.eq('closure_type', closureFilter);
      if (creditFilter === 'with_credit') query = query.gt('credit_total', 0);
      if (creditFilter === 'no_credit') query = query.eq('credit_total', 0);
      if (minAmount) query = query.gte('conveyance_amount', parseFloat(minAmount) || 0);
      if (maxAmount) query = query.lte('conveyance_amount', parseFloat(maxAmount) || 0);

      const q = search.trim();
      if (q) {
        const safe = escapeLike(q);
        // Lead (customer) name search: find matching lead ids first.
        let leadIds: string[] = [];
        try {
          const { data: leadsData } = await supabase
            .from('leads')
            .select('id')
            .ilike('name', `%${safe}%`)
            .limit(100);
          leadIds = (leadsData || []).map((l: any) => l.id);
        } catch { /* fall back to description/notes only */ }
        const orParts = [`description.ilike.%${safe}%`, `notes.ilike.%${safe}%`];
        if (leadIds.length > 0) orParts.push(`lead_id.in.(${leadIds.join(',')})`);
        query = query.or(orParts.join(','));
      }

      if (sort === 'date_asc') query = query.order('expense_date', { ascending: true });
      else if (sort === 'amount_desc') query = query.order('conveyance_amount', { ascending: false });
      else if (sort === 'km_desc') query = query.order('kilometres', { ascending: false });
      else query = query.order('expense_date', { ascending: false });
      query = query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

      // ── Summary for selected period + current month (no pagination) ──
      // D-E5: budget "used" is conveyance + employee-expenses, pending +
      // approved, excluding collected credit — one definition everywhere.
      const summaryFor = async (r: [string, string] | null) => {
        let s = supabase.from('field_expenses')
          .select('kilometres,conveyance_amount,credit_total,status')
          .eq('field_boy_id', user.id);
        if (r) s = s.gte('expense_date', r[0]).lt('expense_date', r[1]);
        let e = supabase.from('employee_expenses')
          .select('amount,status')
          .eq('user_id', user.id);
        if (r) e = e.gte('expense_date', r[0]).lt('expense_date', r[1]);
        const [{ data }, { data: empData }] = await Promise.all([s, e]);
        const rows = data || [];
        const approved = rows.filter((e: any) => e.status === 'approved');
        // B-F21: pending/rejected money was invisible in the summary — expose
        // it alongside the approved totals (conveyance only; credit is money
        // in, not spend, so it is not part of pending/rejected here).
        const pending = rows.filter((e: any) => e.status === 'pending');
        const rejected = rows.filter((e: any) => e.status === 'rejected');
        return {
          totalKm: approved.reduce((a: number, e: any) => a + (Number(e.kilometres) || 0), 0),
          totalConv: approved.reduce((a: number, e: any) => a + (Number(e.conveyance_amount) || 0), 0),
          totalCred: approved.reduce((a: number, e: any) => a + (Number(e.credit_total) || 0), 0),
          pendingConv: pending.reduce((a: number, e: any) => a + (Number(e.conveyance_amount) || 0), 0),
          rejectedConv: rejected.reduce((a: number, e: any) => a + (Number(e.conveyance_amount) || 0), 0),
          usedBudget: totalBudgetUsage(rows, empData || []),
        };
      };

      const [expRes, setRes, budgetRes, periodSummary, currentSummary] = await Promise.all([
        query,
        supabase.from('app_settings').select('value').eq('key', 'km_rate_per_km').single(),
        supabase.from('expense_budgets').select('monthly_limit,note').eq('user_id', user.id).maybeSingle(),
        summaryFor(range),
        summaryFor(monthRange(currentMonth())),
      ]);

      const data = expRes.data || [];
      setExpenses(data);
      setTotal(expRes.count ?? 0);
      setSummary(periodSummary);
      setCurrentMonthUsed(currentSummary.usedBudget);

      const leadIds = [...new Set(data.map((e: any) => e.lead_id).filter(Boolean))];
      if (leadIds.length > 0) {
        const { data: leadsData } = await supabase.from('leads').select('id,name').in('id', leadIds);
        const lm: Record<string, string> = {};
        (leadsData || []).forEach((l: any) => { lm[l.id] = l.name; });
        setLeadMap(lm);
      }

      setKmRate(parseFloat(setRes.data?.value || '5') || 5);

      if (budgetRes.data) {
        setMonthlyBudget(budgetRes.data.monthly_limit || null);
        setBudgetNote(budgetRes.data.note || '');
      }
    } catch (e: any) {
      toast.error('Failed to load: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, [user, range, statusFilter, closureFilter, creditFilter, minAmount, maxAmount, search, sort, page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Distinct closure types (once)
  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data } = await supabase
        .from('field_expenses')
        .select('closure_type')
        .eq('field_boy_id', user.id)
        .not('closure_type', 'is', null)
        .limit(500);
      setClosureTypes(Array.from(new Set((data || []).map((d: any) => String(d.closure_type)))).sort());
    })();
  }, [user]);

  // ── Budget (current month — for submit validation) ───────
  const budgetPct       = monthlyBudget ? Math.min(100, (currentMonthUsed / monthlyBudget) * 100) : 0;
  const overBudget      = monthlyBudget !== null && currentMonthUsed >= monthlyBudget;
  const remainingBudget = monthlyBudget !== null ? monthlyBudget - currentMonthUsed : null;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const activeFilterCount = useMemo(
    () =>
      [
        statusFilter !== 'all',
        closureFilter !== 'all',
        creditFilter !== 'all',
        !!search,
        !!minAmount || !!maxAmount,
        !!fromDate || !!toDate,
        allMonths || month !== currentMonth(),
      ].filter(Boolean).length,
    [statusFilter, closureFilter, creditFilter, search, minAmount, maxAmount, fromDate, toDate, allMonths, month],
  );

  const resetFilters = () => {
    setMonth(currentMonth());
    setAllMonths(false);
    setFromDate('');
    setToDate('');
    setStatusFilter('all');
    setSearchInput('');
    setSearch('');
    setClosureFilter('all');
    setCreditFilter('all');
    setMinAmount('');
    setMaxAmount('');
    setSort('date_desc');
    setPage(1);
  };

  const applySearch = () => {
    setPage(1);
    setSearch(searchInput);
  };

  // ── KM auto-fill ─────────────────────────────────────────
  // B-F20: only auto-fill the amount when it is empty or was itself
  // auto-filled — a hand-edited amount is never overwritten by a KM change.
  const handleKmChange = (val: string) => {
    const auto = !form.conveyance_amount || amountAuto;
    setForm(p => ({
      ...p,
      kilometres: val,
      conveyance_amount: auto
        ? (val ? String(Math.round((parseFloat(val) || 0) * kmRate * 100) / 100) : '')
        : p.conveyance_amount,
    }));
    // Only re-arm auto-fill when we actually auto-filled just now.
    if (auto) setAmountAuto(true);
  };

  // Hand-editing the amount turns auto-fill off until the next KM change
  // that finds the field empty.
  const handleAmountChange = (val: string) => {
    setForm(p => ({ ...p, conveyance_amount: val }));
    setAmountAuto(false);
  };

  const resetAndClose = () => {
    setForm(EMPTY_FORM);
    setCredit(EMPTY_CREDIT);
    setShowCredit(false);
    setAmountAuto(true);
    setEditingId(null);
    setIsAddOpen(false);
  };

  // ── Edit / Delete — PENDING rows only (B-F19) ───────────────────────────
  // Approved / rejected rows can never be edited or deleted from here —
  // the buttons are not rendered for them, AND the queries below also
  // filter status = 'pending', so a bypassed UI cannot change them either.
  // Receipt photo upload is deliberately NOT built here (needs Ricky's
  // confirmation — Storage bucket + process); pending for now.
  const openEdit = (exp: any) => {
    if (exp.status !== 'pending') return;
    const bd = exp.credit_breakdown || {};
    setForm({
      expense_date:      exp.expense_date,
      description:       exp.description || '',
      kilometres:        String(exp.kilometres ?? ''),
      conveyance_amount: String(exp.conveyance_amount ?? ''),
      notes:             exp.notes || '',
    });
    setCredit({
      apartment_form:    String(bd.apartment_form ?? ''),
      security_deposit:  String(bd.security_deposit ?? ''),
      sim_charges:       String(bd.sim_charges ?? ''),
      other_charges:     String(bd.other_charges ?? ''),
      other_description: bd.other_description || '',
    });
    setShowCredit(Number(exp.credit_total) > 0);
    // The saved amount is a fixed value now — a KM change must not
    // overwrite it (same B-F20 rule as a hand-edited amount).
    setAmountAuto(false);
    setEditingId(exp.id);
    setIsAddOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!deletingExp || !user) return;
    setSaving(true);
    try {
      const { data, error } = await supabase
        .from('field_expenses')
        .delete()
        .eq('id', deletingExp.id)
        .eq('field_boy_id', user.id)
        .eq('status', 'pending')
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) {
        toast.error('This expense is no longer pending — it may have been approved already. Refresh and try again.');
        return;
      }
      toast.success('Pending expense deleted');
      setDeletingExp(null);
      fetchData();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  // ── Submit with budget check (current month) ─────────────
  const handleSubmit = async () => {
    if (!form.description.trim())              { toast.error('Description is required'); return; }
    if (!form.kilometres || parseFloat(form.kilometres) <= 0) { toast.error('Kilometres must be greater than 0'); return; }
    if (!form.conveyance_amount || parseFloat(form.conveyance_amount) < 0) { toast.error('Conveyance amount required'); return; }
    // B-F20: no future-dated expenses (the date input also has max=today;
    // this guard covers typed/pasted dates that bypass it).
    if (form.expense_date > new Date().toISOString().split('T')[0]) { toast.error('Expense date cannot be in the future'); return; }
    if (showCredit && creditTotal === 0)        { toast.error('Enter at least one credit amount'); return; }

    const newAmount = parseFloat(form.conveyance_amount) || 0;
    // B-F19 (edit): the budget check uses the DIFFERENCE from the old
    // amount, not the full new amount — the old amount is already counted
    // in currentMonthUsed. Editing a past month's expense does not touch
    // this month's budget at all, so no check applies to it. Reducing an
    // expense is always allowed, even when already over budget.
    const budgetBase = editingId
      ? (editAffectsThisMonth ? currentMonthUsed - editingOldAmount : null)
      : currentMonthUsed;
    if (monthlyBudget !== null && budgetBase !== null && (budgetBase + newAmount) > monthlyBudget) {
      toast.error(
        `Expense limit exceeded. Your monthly budget is ₹${monthlyBudget.toFixed(0)} and you have ₹${Math.max(0, monthlyBudget - budgetBase).toFixed(0)} remaining. Please contact Admin.`,
        { duration: 7000 }
      );
      return;
    }

    // B-F18: server-side budget backstop — only if the RPC exists.
    // Fail-soft: if check_conveyance_budget is not installed yet (or the
    // call errors), the client-side check above has already run, so the
    // submit proceeds exactly as before. Run the SQL in
    // conveyance-budget-check.sql (repo root) to enable the backstop.
    // For an edit the RPC gets the DELTA (new - old), because the DB's
    // used total already includes the old amount.
    if (!editingId || editAffectsThisMonth) {
      try {
        const { data, error } = await supabase.rpc('check_conveyance_budget', {
          p_user_id: user!.id,
          p_amount: editingId ? newAmount - editingOldAmount : newAmount,
          p_month: new Date().toISOString().slice(0, 7),
        });
        if (!error && data && (data as any).allowed === false) {
          const used = Number((data as any).used ?? currentMonthUsed) || 0;
          const limit = Number((data as any).limit ?? monthlyBudget) || 0;
          toast.error(
            `Expense limit exceeded. Your monthly budget is ₹${limit.toFixed(0)} and you have ₹${Math.max(0, limit - used).toFixed(0)} remaining. Please contact Admin.`,
            { duration: 7000 }
          );
          return;
        }
      } catch { /* RPC not installed — client-side check already applied */ }
    }

    setSaving(true);
    try {
      const rowValues = {
        expense_date:      form.expense_date,
        kilometres:        parseFloat(form.kilometres),
        conveyance_amount: parseFloat(form.conveyance_amount),
        description:       form.description.trim(),
        credit_collected:  showCredit,
        credit_total:      showCredit ? creditTotal : 0,
        credit_breakdown:  showCredit ? {
          apartment_form:    parseFloat(credit.apartment_form) || 0,
          security_deposit:  parseFloat(credit.security_deposit) || 0,
          sim_charges:       parseFloat(credit.sim_charges) || 0,
          other_charges:     parseFloat(credit.other_charges) || 0,
          other_description: credit.other_description.trim(),
        } : {},
        notes:  form.notes.trim() || null,
      };
      if (editingId) {
        // Update, guarded to pending rows only — if the admin approved it
        // in the meantime, no row matches and we tell the user to refresh.
        const { data, error } = await supabase
          .from('field_expenses')
          .update(rowValues)
          .eq('id', editingId)
          .eq('field_boy_id', user!.id)
          .eq('status', 'pending')
          .select('id');
        if (error) throw error;
        if (!data || data.length === 0) {
          toast.error('This expense is no longer pending — it may have been approved already. Refresh and try again.');
          return;
        }
        toast.success('Expense updated — still pending approval 🕐');
      } else {
        const { error } = await supabase.from('field_expenses').insert({
          field_boy_id:      user!.id,
          lead_id:           null,
          closure_type:      'adhoc',
          ...rowValues,
          status: 'pending',
        });
        if (error) throw error;
        toast.success('Expense submitted — awaiting admin approval 🕐');
      }
      resetAndClose();
      fetchData();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  // Preview — would this exceed budget?
  // B-F19 (edit): the preview also uses the difference from the old
  // amount, so editing does not double-count the amount already used.
  const editingRow = editingId ? expenses.find((e: any) => e.id === editingId) : null;
  const editingOldAmount = editingRow ? Number(editingRow.conveyance_amount) || 0 : 0;
  const editingOldMonth = editingRow ? String(editingRow.expense_date || '').slice(0, 7) : '';
  const editAffectsThisMonth = !!editingId && editingOldMonth === currentMonth();
  const previewAmount   = parseFloat(form.conveyance_amount) || 0;
  const previewUsed     = editingId
    ? (editAffectsThisMonth ? currentMonthUsed - editingOldAmount + previewAmount : currentMonthUsed)
    : currentMonthUsed + previewAmount;
  const wouldExceed     = monthlyBudget !== null && previewUsed > monthlyBudget;

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold dark:text-white">My Conveyance</h1>
          <p className="text-xs text-slate-500 mt-0.5">{periodLabel} — approved entries only in summary</p>
        </div>
        <Button
          onClick={() => { setForm(EMPTY_FORM); setCredit(EMPTY_CREDIT); setShowCredit(false); setEditingId(null); setIsAddOpen(true); }}
          disabled={overBudget}
          title={overBudget ? 'Monthly budget limit reached. Contact Admin.' : 'Add new expense'}
        >
          <Plus className="h-4 w-4 mr-1.5" />Add Expense
        </Button>
      </div>

      {/* Budget alert banner — current month only */}
      {monthlyBudget !== null && isCurrentMonthView && (
        <div className={`rounded-xl p-4 border flex items-start gap-3 ${
          overBudget
            ? 'bg-red-50 border-red-200 dark:bg-red-950/30 dark:border-red-800'
            : budgetPct > 80
              ? 'bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-800'
              : 'bg-blue-50 border-blue-200 dark:bg-blue-950/30 dark:border-blue-800'
        }`}>
          <div className="flex-1 space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <IndianRupee className={`h-4 w-4 shrink-0 ${overBudget ? 'text-red-600' : 'text-blue-600'}`} />
                <span className="text-sm font-bold dark:text-white">Monthly Budget</span>
                {budgetNote && <span className="text-xs text-slate-400 italic">— {budgetNote}</span>}
              </div>
              <span className={`text-sm font-black ${overBudget ? 'text-red-600' : 'text-blue-700 dark:text-blue-300'}`}>
                ₹{currentMonthUsed.toFixed(0)} / ₹{monthlyBudget.toFixed(0)}
              </span>
            </div>
            <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${overBudget ? 'bg-red-500' : budgetPct > 80 ? 'bg-amber-500' : 'bg-blue-500'}`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
            <p className={`text-xs font-medium ${overBudget ? 'text-red-600' : 'text-slate-500'}`}>
              {overBudget
                ? '⚠️ Budget limit reached. Please contact Admin to add more expenses.'
                : `₹${Math.max(0, remainingBudget!).toFixed(0)} remaining this month`}
            </p>
          </div>
        </div>
      )}

      {/* Summary cards — selected month / range */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: `Total KM (${periodLabel})`, value: `${summary.totalKm.toFixed(1)} km`, icon: Car,          color: 'text-blue-600',   bg: 'bg-blue-50 dark:bg-blue-950/30' },
          { label: 'Conveyance ₹',     value: `₹${summary.totalConv.toFixed(0)}`, icon: IndianRupee,  color: 'text-orange-600', bg: 'bg-orange-50 dark:bg-orange-950/30' },
          { label: 'Credit Collected', value: `₹${summary.totalCred.toFixed(0)}`, icon: Calculator,   color: 'text-green-600',  bg: 'bg-green-50 dark:bg-green-950/30' },
        ].map(({ label, value, icon: Icon, color, bg }) => (
          <Card key={label} className={`border-0 ${bg}`}>
            <CardContent className="p-3 sm:p-4">
              <Icon className={`h-4 w-4 ${color} mb-1.5`} />
              <p className={`text-lg sm:text-2xl font-black ${color}`}>{value}</p>
              <p className="text-[10px] sm:text-xs text-slate-500 mt-0.5">{label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* B-F21: pending / rejected money for the selected period — the
          summary cards above count approved rows only. */}
      <p className="text-xs text-slate-500 -mt-1">
        Pending ₹{summary.pendingConv.toFixed(0)} · Rejected ₹{summary.rejectedConv.toFixed(0)} ({periodLabel})
      </p>

      {/* Search + Filters toggle */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Input
            placeholder="Search description / lead name…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') applySearch(); }}
            className="h-9 text-sm"
          />
        </div>
        <Button size="sm" onClick={applySearch} className="h-9">
          <Search className="h-4 w-4 mr-1" /> Search
        </Button>
        <Button
          variant={showFilters ? 'default' : 'outline'}
          size="sm"
          onClick={() => setShowFilters((v) => !v)}
          className="h-9 gap-2"
        >
          <Filter className="h-4 w-4" /> Filters
          {activeFilterCount > 0 && (
            <span className="ml-1 rounded-full bg-white/20 px-1.5 text-[10px] font-bold">{activeFilterCount}</span>
          )}
        </Button>
        <Button variant="outline" size="sm" onClick={fetchData} className="h-9" title="Refresh">
          Refresh
        </Button>
        <span className="text-xs text-slate-400 ml-auto">{total} entries · Page {page} of {totalPages}</span>
      </div>
      {/* B-F21: the lead-name part of search only checks the latest 100
          matching leads, so a very old lead may not be found this way. */}
      <p className="text-[11px] text-slate-400 -mt-1">
        Lead name search checks the latest 100 matching leads.
      </p>

      {/* Filters panel */}
      {showFilters && (
        <Card>
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {/* Month */}
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 flex items-center gap-1">
                  <Calendar className="h-3 w-3" /> Month
                </label>
                <Input
                  type="month"
                  value={month}
                  disabled={allMonths || !!fromDate || !!toDate}
                  onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setPage(1); } }}
                />
                <label className="flex items-center gap-2 mt-2 text-xs text-slate-600">
                  <input type="checkbox" checked={allMonths} onChange={(e) => { setAllMonths(e.target.checked); setPage(1); }} />
                  All months
                </label>
              </div>

              {/* Date range */}
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">From date</label>
                <Input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} />
                <label className="text-xs font-medium text-slate-600 mb-1 mt-2 block">To date</label>
                <Input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} />
                <p className="text-[11px] text-slate-400 mt-1">If set, this range is used instead of the month.</p>
              </div>

              {/* Status */}
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">Status</label>
                <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
                  <SelectTrigger className="w-full h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="pending">🟡 Pending</SelectItem>
                    <SelectItem value="approved">✅ Approved</SelectItem>
                    <SelectItem value="rejected">❌ Rejected</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Closure type */}
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">Type</label>
                <select
                  value={closureFilter}
                  onChange={(e) => { setClosureFilter(e.target.value); setPage(1); }}
                  className="w-full h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                >
                  <option value="all">All types</option>
                  <option value="adhoc">Ad-hoc</option>
                  <option value="closure">Closure-linked</option>
                  {closureTypes.filter((t) => t !== 'adhoc').map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              {/* Credit */}
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">Credit</label>
                <select
                  value={creditFilter}
                  onChange={(e) => { setCreditFilter(e.target.value as CreditFilter); setPage(1); }}
                  className="w-full h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                >
                  <option value="all">All</option>
                  <option value="with_credit">Credit collected</option>
                  <option value="no_credit">No credit</option>
                </select>
              </div>

              {/* Amount range */}
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">Conveyance ₹ (min – max)</label>
                <div className="flex gap-2">
                  <Input type="number" min="0" placeholder="Min" value={minAmount} onChange={(e) => { setMinAmount(e.target.value); setPage(1); }} />
                  <Input type="number" min="0" placeholder="Max" value={maxAmount} onChange={(e) => { setMaxAmount(e.target.value); setPage(1); }} />
                </div>
              </div>

              {/* Sort */}
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">Sort by</label>
                <select
                  value={sort}
                  onChange={(e) => { setSort(e.target.value as SortKey); setPage(1); }}
                  className="w-full h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                >
                  <option value="date_desc">Date — newest first</option>
                  <option value="date_asc">Date — oldest first</option>
                  <option value="amount_desc">Amount — high to low</option>
                  <option value="km_desc">KM — high to low</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <Button variant="outline" size="sm" onClick={resetFilters}>Clear all filters</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* List */}
      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-slate-400">Loading...</div>
        ) : expenses.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <MapPin className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-slate-400 text-sm">No expenses found for these filters</p>
            <p className="text-slate-300 text-xs">Try another month, or Clear all filters</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-700">
            {expenses.map(exp => {
              const isExpanded = expandedId === exp.id;
              const hasCredit  = Number(exp.credit_total) > 0;
              return (
                <div key={exp.id} className={exp.status === 'pending' ? 'opacity-80' : ''}>
                  <div className="p-4 flex items-start gap-3">
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-slate-900 dark:text-white">
                          {leadMap[exp.lead_id] || exp.description || 'Ad-hoc Expense'}
                        </span>
                        <StatusBadge s={exp.status} />
                        {exp.closure_type && exp.closure_type !== 'adhoc' && (
                          <span className="text-[10px] bg-slate-100 dark:bg-slate-700 text-slate-500 px-1.5 py-0.5 rounded capitalize">
                            {exp.closure_type}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-3 flex-wrap text-xs">
                        <span className="text-slate-500">{exp.expense_date}</span>
                        <span className="text-blue-600 font-medium">{exp.kilometres} km</span>
                        <span className="text-orange-600 font-medium">₹{exp.conveyance_amount}</span>
                        {hasCredit && (
                          <span className="text-green-600 font-medium">Credit: ₹{exp.credit_total}</span>
                        )}
                      </div>
                      {exp.status === 'rejected' && exp.admin_comment && (
                        <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg p-2 mt-1">
                          <strong>Admin:</strong> {exp.admin_comment}
                        </div>
                      )}
                      {exp.notes && (
                        <p className="text-xs text-slate-400 italic">{exp.notes}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-start gap-0.5">
                      {/* B-F19: pending rows can be edited / deleted by the
                          field boy himself — approved / rejected rows show
                          no buttons at all. */}
                      {exp.status === 'pending' && (
                        <>
                          <button
                            onClick={() => openEdit(exp)}
                            title="Edit this pending expense"
                            aria-label="Edit expense"
                            className="shrink-0 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 p-1"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => setDeletingExp(exp)}
                            title="Delete this pending expense"
                            aria-label="Delete expense"
                            className="shrink-0 text-slate-400 hover:text-red-600 dark:hover:text-red-400 p-1"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                      {hasCredit && (
                        <button
                          onClick={() => setExpandedId(isExpanded ? null : exp.id)}
                          className="shrink-0 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1">
                          {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                      )}
                    </div>
                  </div>
                  {isExpanded && exp.credit_breakdown && (
                    <div className="mx-4 mb-3 p-3 bg-green-50 dark:bg-green-950/20 border border-green-100 dark:border-green-900 rounded-xl">
                      <p className="text-[10px] font-bold text-green-700 uppercase mb-2">Credit Breakdown</p>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {[
                          ['Apartment Form',    exp.credit_breakdown.apartment_form],
                          ['Security Deposit',  exp.credit_breakdown.security_deposit],
                          ['SIM Charges',       exp.credit_breakdown.sim_charges],
                          ['Other Charges',     exp.credit_breakdown.other_charges],
                        ].filter(([, v]) => Number(v) > 0).map(([label, val]) => (
                          <div key={label as string} className="flex justify-between">
                            <span className="text-slate-500">{label}:</span>
                            <span className="font-bold text-green-700">₹{val}</span>
                          </div>
                        ))}
                        {exp.credit_breakdown.other_description && (
                          <div className="col-span-2 text-slate-400 italic text-[10px]">
                            {exp.credit_breakdown.other_description}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            <ChevronLeft className="h-4 w-4 mr-1" /> Previous
          </Button>
          <span className="text-xs text-slate-400">Page {page} of {totalPages} ({total} entries)</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
            Next <ChevronRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      )}

      {/* ── Add Expense Modal ── */}
      <Dialog open={isAddOpen} onOpenChange={v => { if (!v && !saving) resetAndClose(); }}>
        <DialogContent className="sm:max-w-[460px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MapPin className="h-5 w-5 text-blue-500" />
              {editingId ? 'Edit Conveyance Expense' : 'Add Conveyance Expense'}
            </DialogTitle>
          </DialogHeader>

          {monthlyBudget !== null && (
            <div className={`rounded-lg p-3 text-xs flex items-center gap-2 ${
              overBudget
                ? 'bg-red-50 border border-red-200 text-red-700'
                : remainingBudget! < 500
                  ? 'bg-amber-50 border border-amber-200 text-amber-700'
                  : 'bg-blue-50 border border-blue-200 text-blue-700'
            }`}>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {overBudget
                ? 'Budget limit reached. Cannot submit new expenses.'
                : editingId
                  ? 'Editing a pending expense — the budget check uses the difference from the old amount.'
                  : `Budget: ₹${currentMonthUsed.toFixed(0)} used of ₹${monthlyBudget.toFixed(0)} — ₹${remainingBudget!.toFixed(0)} remaining`}
            </div>
          )}

          {monthlyBudget !== null && previewAmount > 0 && (
            <div className={`rounded-lg p-2.5 text-xs flex items-center gap-2 ${
              wouldExceed
                ? 'bg-red-50 border border-red-200 text-red-700'
                : 'bg-green-50 border border-green-200 text-green-700'
            }`}>
              {wouldExceed
                ? `⚠️ This expense of ₹${previewAmount.toFixed(0)} would exceed your budget by ₹${(previewUsed - monthlyBudget).toFixed(0)}`
                : `✅ After this: ₹${previewUsed.toFixed(0)} of ₹${monthlyBudget.toFixed(0)}`}
            </div>
          )}

          <div className="space-y-3 py-1">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">Date *</label>
              <Input
                type="date"
                max={new Date().toISOString().split('T')[0]}
                value={form.expense_date}
                onChange={e => setForm(p => ({ ...p, expense_date: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">Description / Purpose *</label>
              <Input
                placeholder="e.g. Customer visit — Sector 15"
                value={form.description}
                onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">Kilometres *</label>
                <Input
                  type="number" min="0" step="0.1"
                  placeholder="0.0"
                  value={form.kilometres}
                  onChange={e => handleKmChange(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">Conveyance ₹ *</label>
                <div className="relative">
                  <IndianRupee className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <Input
                    type="number" min="0" step="0.01"
                    placeholder="0.00"
                    className="pl-7"
                    value={form.conveyance_amount}
                    onChange={e => handleAmountChange(e.target.value)}
                  />
                </div>
                {form.kilometres && (
                  <p className="text-[10px] text-blue-500 mt-0.5">Auto ₹{kmRate}/km — editable</p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowCredit(v => !v)}
              className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:text-blue-600 transition-colors w-full text-left">
              <Calculator className="h-4 w-4 shrink-0" />
              Customer Credit Collected?
              <span className="ml-auto">{showCredit ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}</span>
            </button>

            {showCredit && (
              <div className="p-3 bg-green-50 dark:bg-green-950/20 border border-green-100 dark:border-green-900 rounded-xl space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ['Apartment Form ₹',  'apartment_form'],
                    ['Security Deposit ₹','security_deposit'],
                    ['SIM Charges ₹',     'sim_charges'],
                    ['Other Charges ₹',   'other_charges'],
                  ].map(([label, key]) => (
                    <div key={key}>
                      <label className="text-xs text-slate-600 dark:text-slate-400 mb-1 block">{label}</label>
                      <Input
                        type="number" min="0" step="0.01" placeholder="0"
                        value={(credit as any)[key]}
                        onChange={e => setCredit(p => ({ ...p, [key]: e.target.value }))}
                      />
                    </div>
                  ))}
                </div>
                <div>
                  <label className="text-xs text-slate-600 dark:text-slate-400 mb-1 block">Other Description</label>
                  <Input
                    placeholder="What was the other charge?"
                    value={credit.other_description}
                    onChange={e => setCredit(p => ({ ...p, other_description: e.target.value }))}
                  />
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-green-200 dark:border-green-800">
                  <span className="text-xs font-bold text-green-700 dark:text-green-400">Total Credit</span>
                  <span className="text-lg font-black text-green-700 dark:text-green-400">₹{creditTotal.toFixed(2)}</span>
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 block">Notes (optional)</label>
              <textarea
                className="w-full min-h-[60px] rounded-lg border border-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-white px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="Any additional notes..."
                value={form.notes}
                onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}
              />
            </div>
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button variant="outline" onClick={resetAndClose} disabled={saving}>Cancel</Button>
            <Button
              onClick={handleSubmit}
              disabled={saving || (monthlyBudget !== null && overBudget && !editingId)}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {saving ? 'Submitting...' : editingId ? 'Save Changes' : 'Submit Expense'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete confirm — pending rows only (B-F19) ── */}
      <Dialog open={!!deletingExp} onOpenChange={v => { if (!v) setDeletingExp(null); }}>
        <DialogContent className="sm:max-w-[380px]">
          <DialogHeader>
            <DialogTitle>Delete pending expense?</DialogTitle>
          </DialogHeader>
          {deletingExp && (
            <p className="text-sm text-slate-500">
              {deletingExp.description || 'Ad-hoc Expense'} — {deletingExp.expense_date} — ₹{deletingExp.conveyance_amount}.
              This cannot be undone. Only pending expenses can be deleted; approved
              or rejected ones stay as they are.
            </p>
          )}
          <DialogFooter className="gap-2 pt-2">
            <Button variant="outline" onClick={() => setDeletingExp(null)} disabled={saving}>Cancel</Button>
            <Button variant="destructive" onClick={handleDeleteConfirm} disabled={saving}>
              {saving ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default MyConveyancePage;
