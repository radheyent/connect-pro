import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { ACTIVATION_TYPES, deriveSaleStatus, supabaseSales, todayLocal } from '@/lib/supabaseSales';

/* ─────────────────────────────────────────────────────────────
   Shared sales-record form — used by Add Single Sale
   (SalesEntryPage, inside the Upload Sales tab)
   and by the Edit dialog in SalesDashboardPage.
   File: src/components/sales/SalesRecordForm.tsx

   Fields match the All_Sales_Data sheet exactly:
     Date | Employee | Closed By | CustomerName | CustomerNo |
     ActivationType (MNP / New / P2P — P2P = prepaid to postpaid) |
     Remarks | Final Remarks | Expense (visit charge) | Credit
     (amount collected from the customer — also in the sheet's
     Credit column on upload, or entered here) | Expense Remarks (DB column revenue_remarks).
   Expense and Credit are ALWAYS >= 0 — Dr/Cr are separate,
   so there are NO negative amounts anywhere in Sales
   (no -100). A negative typed here is rejected with an error.
   Employee is picked from user_profiles (Calling project) —
   the chosen profile's UUID is the employee_id. Inactive
   (Disabled) employees are listed too, marked "(Disabled)",
   so past entries (e.g. Tara's) can still be added / edited —
   nobody is reactivated here. Closed By is a plain name string.
   Validation lives here so Add and Edit behave the same.
   - Sale date: a FUTURE date is BLOCKED (C-S10) — today is allowed.
   - Follow-up date: only applies to Pending sales (C-S9) — on a
     Confirm / Cancel sale it is stripped (saved as null) with a
     toast, never blocking the save.
   - Duplicate (Ricky, corrected 2026-12-18): notification hamesha
     aayega. SAME customer phone + SAME sale_date already exists ->
     immediate HARD STOP for everyone, admin included, no override.
     Same phone on a DIFFERENT date -> warning listing the existing
     sale(s); only an ADMIN may confirm (checkbox) and save, a
     non-admin is blocked entirely. Editing a row keeps its own
     number allowed (excludeId); changing to another existing
     number follows the same two rules by date. The unique index
     (23505) stays as the same-date backstop. No unique index on
     customer_phone alone — it would block admin-confirmed
     different-date duplicates (see sales-duplicate-phone-unique.sql).
   ───────────────────────────────────────────────────────────── */

export interface SalesFormEmp {
  id: string;
  name: string;
  employee_code: string | null;
  role: string;
  is_active?: boolean | null;
}

export interface SalesFormValues {
  sale_date: string;
  employee_id: string;
  closed_by: string;
  customer_name: string;
  customer_phone: string; // 10 digits, no spaces
  activation_type: string;
  remarks: string;
  final_remarks: string;
  expense: number; // visit charge, always >= 0 (no negative amounts in Sales)
  credit: number; // amount collected from the customer, always >= 0, 0 if nothing collected
  revenue_remarks: string; // shown as "Expense Remarks"; DB column name unchanged
  /** Optional follow-up date (DATE, '' = none). Pending rows with a
      date show in "Pending Follow-ups" (overdue first). */
  follow_up_date: string;
}

export const empDisplay = (e: SalesFormEmp): string =>
  `${e.name}${e.employee_code ? ` (${e.employee_code})` : ''} — ${e.role.replace('_', ' ')}${e.is_active === false ? ' (Disabled)' : ''}`;

interface Props {
  employees: SalesFormEmp[];
  loadingEmps?: boolean;
  initial?: Partial<SalesFormValues>;
  submitLabel: string;
  saving?: boolean;
  onSubmit: (values: SalesFormValues) => Promise<void> | void;
  onCancel?: () => void;
  cardTitle?: string;
  /** Edit mode: the row being edited — its own phone must NOT
      trigger the duplicate warning. */
  excludeId?: string;
}

/** Number input display: empty when 0 / missing, so the field shows
    its placeholder instead of a stray pre-filled "0". Submit treats
    empty as 0 (see handleSubmit). */
const numInput = (v: number | undefined | null): string =>
  v === undefined || v === null || v === 0 ? '' : String(Math.abs(v));

const SalesRecordForm: React.FC<Props> = ({
  employees, loadingEmps, initial, submitLabel, saving, onSubmit, onCancel, cardTitle, excludeId,
}) => {
  const [saleDate, setSaleDate] = useState(initial?.sale_date || '');
  const [employeeId, setEmployeeId] = useState(initial?.employee_id || '');
  // Search inside the long Employee dropdown (name / EMP code / role).
  const [empSearch, setEmpSearch] = useState('');
  const [closedBy, setClosedBy] = useState(initial?.closed_by || '');
  const [closedByOther, setClosedByOther] = useState('');
  // Select value: an option name, '__other__', or '' (nothing chosen).
  const [closedBySel, setClosedBySel] = useState('');
  const [customerName, setCustomerName] = useState(initial?.customer_name || '');
  const [customerPhone, setCustomerPhone] = useState(initial?.customer_phone || '');
  const [activationType, setActivationType] = useState(initial?.activation_type || '');
  const [remarks, setRemarks] = useState(initial?.remarks || '');
  const [finalRemarks, setFinalRemarks] = useState(initial?.final_remarks || '');
  const [expense, setExpense] = useState(numInput(initial?.expense));
  const [credit, setCredit] = useState(numInput(initial?.credit));
  const [expenseRemarks, setExpenseRemarks] = useState(initial?.revenue_remarks || '');
  const [followUpDate, setFollowUpDate] = useState(initial?.follow_up_date || '');
  // ── Duplicate number rule (Ricky, corrected 2026-12-18) ──────
  // Notification hamesha aayega, hard stop sirf same date par:
  //  1. Same phone + SAME sale_date in sales_records -> immediate
  //     HARD STOP, everyone incl. admin, no override.
  //  2. Same phone on a DIFFERENT date -> warning + only an ADMIN
  //     may tick the confirmation checkbox and save; non-admin
  //     (employee / field boy) blocked entirely. Admin ke paas hi
  //     rights hai ki duplicate entry system mein ho ya nahi.
  // ALL matching sales are listed (customer / date / employee /
  // activation). The row being edited (excludeId) never counts as
  // its own duplicate. Classification is derived at render/submit
  // from the stored list + current saleDate, so changing the date
  // after the lookup reclassifies correctly.
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  interface DuplicateMatch { customer_name: string | null; sale_date: string; employee_name: string | null; activation_type: string | null }
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [dupConfirmed, setDupConfirmed] = useState(false);
  const sameDateDups = duplicates.filter((d) => !!saleDate && d.sale_date === saleDate);
  const otherDateDups = duplicates.filter((d) => !(saleDate && d.sale_date === saleDate));

  // A fresh number/date needs a fresh admin confirmation.
  useEffect(() => { setDupConfirmed(false); }, [customerPhone, saleDate]);

  // Shared lookup: every existing sale with this exact phone
  // (any date), excluding the row being edited. Throws on query
  // error so the submit re-check can block instead of guessing.
  const findDuplicates = async (phone: string): Promise<DuplicateMatch[]> => {
    const { data, error } = await supabaseSales
      .from('sales_records')
      .select('id,customer_name,sale_date,employee_name,activation_type')
      .eq('customer_phone', phone)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;
    return (data || [])
      .filter((d: any) => d.id !== excludeId)
      .map((d: any) => ({
        customer_name: d.customer_name ?? null,
        sale_date: d.sale_date,
        employee_name: d.employee_name ?? null,
        activation_type: d.activation_type ?? null,
      }));
  };

  // Live warning (debounced) as soon as the phone is a full
  // 10 digits. Any-date lookup; same/other-date classification
  // happens at render from the current saleDate.
  useEffect(() => {
    const phone = customerPhone.replace(/\D/g, '');
    setDuplicates([]);
    if (phone.length !== 10) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const hits = await findDuplicates(phone);
        if (!cancelled && hits.length > 0) setDuplicates(hits);
      } catch {
        // Live warning is best-effort; the submit re-check below is
        // the real gate and blocks if its query fails.
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerPhone, excludeId]);

  // When the dialog is opened for a different row, reset the form.
  useEffect(() => {
    setSaleDate(initial?.sale_date || '');
    setEmployeeId(initial?.employee_id || '');
    setClosedBy(initial?.closed_by || '');
    setClosedByOther('');
    setClosedBySel('');
    setCustomerName(initial?.customer_name || '');
    setCustomerPhone(initial?.customer_phone || '');
    setActivationType(initial?.activation_type || '');
    setRemarks(initial?.remarks || '');
    setFinalRemarks(initial?.final_remarks || '');
    setExpense(numInput(initial?.expense));
    setCredit(numInput(initial?.credit));
    setExpenseRemarks(initial?.revenue_remarks || '');
    setFollowUpDate(initial?.follow_up_date || '');
    setDuplicates([]);
    setDupConfirmed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.sale_date, initial?.employee_id, initial?.closed_by, initial?.customer_name, initial?.customer_phone, initial?.follow_up_date]);

  // Employees matching the dropdown search (name / EMP code / role).
  const filteredEmployees = useMemo(() => {
    // Selection mein sirf active log (Ricky, 1 Jan 2027); edit mode
    // mein sale ka current employee bana rahe, chahe ab disabled ho.
    const selectable = employees.filter(
      (e) => e.is_active !== false || e.id === initial?.employee_id
    );
    const q = empSearch.trim().toLowerCase();
    if (!q) return selectable;
    return selectable.filter((e) =>
      `${e.name} ${e.employee_code || ''} ${e.role}`.toLowerCase().includes(q));
  }, [employees, empSearch, initial?.employee_id]);

  // Closed By options: sirf ACTIVE field boys (Ricky, 1 Jan 2027) —
  // hardcoded naam hata diye, disabled field boy chip mein nahi
  // aayega. Edit mode mein sale ka purana Closed By bana rahega.
  const closedByOptions = useMemo(() => {
    const names = new Set<string>();
    employees
      .filter((e) => e.role === 'field_boy' && e.is_active !== false)
      .forEach((e) => names.add(e.name));
    if (initial?.closed_by) names.add(initial.closed_by);
    return Array.from(names).sort();
  }, [employees, initial?.closed_by]);

  // Keep the select in sync with the initial Closed By (edit mode):
  // a known option selects it, any other saved name selects "Other".
  // '__none__' = user ne chip dobara tap karke selection hataya
  // (edit mode mein initial value par wapas nahi girna chahiye).
  const closedByValue = closedBySel === '__none__' ? ''
    : closedBySel || (initial?.closed_by
      ? (closedByOptions.includes(initial.closed_by) ? initial.closed_by : '__other__')
      : '');
  const effectiveClosedBy = closedByValue === '__other__'
    ? (closedByOther || initial?.closed_by || '')
    : closedByValue;

  // Status derived from Final Remarks, live as the user types
  // (C-S9): a follow-up date only applies to Pending sales.
  const derivedStatus = deriveSaleStatus(finalRemarks);

  const handleSubmit = async () => {
    const phone = customerPhone.replace(/\D/g, '');
    if (!saleDate) { toast.error('Date is required'); return; }
    // Future dates are BLOCKED (C-S10) — a typo like 2027 would
    // land the sale in the wrong month's reports. Today is allowed.
    if (saleDate > todayLocal()) { toast.error('Sale date cannot be in the future — pick today or an earlier date'); return; }
    if (!employeeId) { toast.error('Select an employee'); return; }
    if (!customerName.trim()) { toast.error('Customer Name is required'); return; }
    if (phone.length !== 10) { toast.error('Customer No must be 10 digits'); return; }
    if (!activationType) { toast.error('Select an Activation Type (MNP / New / P2P)'); return; }
    const expenseNum = expense.trim() === '' ? 0 : parseFloat(expense.replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(expenseNum)) { toast.error('Enter a valid number for Expense'); return; }
    if (expenseNum < 0) { toast.error('Negative values are not allowed — Expense must be 0 or more'); return; }
    const creditNum = credit.trim() === '' ? 0 : parseFloat(credit.replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(creditNum)) { toast.error('Enter a valid number for Credit'); return; }
    if (creditNum < 0) { toast.error('Negative values are not allowed — Credit must be 0 or more'); return; }
    // Duplicate check: fresh re-check right before saving
    // (race-proof if the user submits before the debounced warning
    // returns, or the number was entered in the meantime),
    // classified with the FINAL sale date. Same date = hard stop
    // for everyone. Different date = admin confirmation checkbox
    // zaroori hai, non-admin blocked. If the re-check query itself
    // fails, block too — never silently allow a save that could
    // not be verified.
    try {
      const hits = await findDuplicates(phone);
      if (hits.length > 0) {
        setDuplicates(hits);
        const sameDate = hits.filter((d) => d.sale_date === saleDate);
        if (sameDate.length > 0) {
          toast.error('⚠ This number already exists on the same date — duplicate entry will not be saved (hard stop)');
          return;
        }
        if (!isAdmin) {
          toast.error('⚠ This number already exists in the system (another date) — only an admin can confirm and save a duplicate entry');
          return;
        }
        if (!dupConfirmed) {
          toast.error('⚠ This number already exists in the system (another date) — tick admin confirmation to save');
          return;
        }
        // Admin ne confirm kar diya — different-date duplicate save hoga.
      }
    } catch {
      toast.error('Duplicate check failed — please try again');
      return;
    }
    // Follow-up date only applies to Pending sales (C-S9): a date
    // set on a Confirm / Cancel sale is STRIPPED (saved as null),
    // not blocked — the sale still saves, with a toast explaining why.
    let followUpToSave = followUpDate || '';
    if (followUpToSave && derivedStatus !== 'Pending') {
      followUpToSave = '';
      toast.info(`Follow-up date removed — this sale is ${derivedStatus}, and follow-up dates only apply to Pending sales`);
    }
    const closedByName = effectiveClosedBy;
    await onSubmit({
      sale_date: saleDate,
      employee_id: employeeId,
      closed_by: closedByName.trim(),
      customer_name: customerName.trim(),
      customer_phone: phone,
      activation_type: activationType,
      remarks: remarks.trim(),
      final_remarks: finalRemarks.trim(),
      expense: expenseNum,
      credit: creditNum,
      revenue_remarks: expenseRemarks.trim(),
      follow_up_date: followUpToSave,
    });
  };

  // Clean, sectioned layout (Ricky, 28 Dec 2026 — the old flat
  // form looked messy): 1 Sale Details, 2 Customer Details,
  // 3 Amount, 4 Remarks & Follow-up. Same fields, same
  // validation, same duplicate rule — only the arrangement and
  // spacing changed. The duplicate warning sits full-width
  // under the customer fields so it is easy to read.
  const labelCls = 'text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block';
  const inputCls = 'h-9 text-[13px]';
  const helpCls = 'text-[11px] text-slate-400 mt-1';
  const req = <span className="text-red-500"> *</span>;
  // One-tap chip — dropdown kholne ke bajaye seedha tap.
  const chip = (active: boolean, onClick: () => void, label: string) => (
    <button key={label} type="button" onClick={onClick} aria-pressed={active}
      className={`h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${active
        ? 'bg-blue-600 text-white'
        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'}`}>
      {label}
    </button>
  );
  const sectionHead = (n: number, title: string) => (
    <div className="flex items-center gap-2">
      <span className="inline-flex items-center justify-center h-5 w-5 rounded-full bg-blue-600 text-white text-[10px] font-bold shrink-0">{n}</span>
      <p className="text-[13px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">{title}</p>
      <span className="flex-1 border-t border-slate-100 dark:border-slate-800" />
    </div>
  );

  return (
    <Card className="border border-slate-200 dark:border-slate-800 shadow-none py-0 gap-0">
      {cardTitle ? (
        <CardHeader className="px-4 pt-3 pb-0">
          <CardTitle className="text-[15px] font-semibold">{cardTitle}</CardTitle>
        </CardHeader>
      ) : null}
      <CardContent className="px-4 pb-3 pt-2 space-y-4">

        {/* 1 ── Sale Details */}
        <div className="space-y-3">
          {sectionHead(1, 'Sale Details')}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Date{req}</label>
              <div className="flex items-center gap-1.5">
                <Input type="date" value={saleDate} max={todayLocal()} onChange={(e) => { if (e.target.value) setSaleDate(e.target.value); }} className={`${inputCls} flex-1`} />
                {chip(saleDate === todayLocal(), () => setSaleDate(todayLocal()), 'Today')}
              </div>
              <p className={helpCls}>Future dates are not allowed.</p>
            </div>
            <div>
              <label className={labelCls}>Activation Type{req}</label>
              <div className="flex items-center gap-1.5 h-9">
                {ACTIVATION_TYPES.map((t) => chip(activationType === t, () => setActivationType(t), t))}
              </div>
              <p className={helpCls}>P2P = prepaid to postpaid.</p>
            </div>
            <div>
              <label className={labelCls}>Employee{req}</label>
              <Input
                placeholder="Search employee — name or EMP code…"
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                className="h-8 text-xs mb-1.5"
              />
              <Select value={employeeId} onValueChange={setEmployeeId} disabled={loadingEmps}>
                <SelectTrigger className="w-full h-9 text-[13px]"><SelectValue placeholder={loadingEmps ? 'Loading…' : 'Select an employee'} /></SelectTrigger>
                <SelectContent>
                  {filteredEmployees.map((e) => (
                    <SelectItem key={e.id} value={e.id}>{empDisplay(e)}</SelectItem>
                  ))}
                  {filteredEmployees.length === 0 && (
                    <SelectItem value="__none__" disabled>No employee matches "{empSearch}"</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className={labelCls}>Closed By (field boy)</label>
              <div className="flex flex-wrap items-center gap-1.5">
                {closedByOptions.map((n) => chip(closedByValue === n, () => {
                  // Dobara tap = selection hata do (optional hai).
                  if (closedByValue === n) { setClosedBySel('__none__'); setClosedBy(''); }
                  else { setClosedBySel(n); setClosedBy(n); setClosedByOther(''); }
                }, n))}
                {chip(closedByValue === '__other__', () => {
                  setClosedBySel('__other__');
                  setClosedByOther(initial?.closed_by && !closedByOptions.includes(initial.closed_by) ? initial.closed_by : '');
                }, 'Other')}
              </div>
              {closedByValue === '__other__' ? (
                <Input
                  className="mt-2 h-9 text-[13px]"
                  placeholder="Type the Closed By name"
                  value={closedByOther}
                  onChange={(e) => setClosedByOther(e.target.value)}
                />
              ) : (
                <p className={helpCls}>Optional — jis field boy ne sale close ki.</p>
              )}
            </div>
          </div>
        </div>

        {/* 2 ── Customer Details */}
        <div className="space-y-3">
          {sectionHead(2, 'Customer Details')}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Customer Name{req}</label>
              <Input placeholder="e.g. Sachin" value={customerName} onChange={(e) => setCustomerName(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Customer No (10 digit){req}</label>
              <Input
                inputMode="numeric"
                placeholder="e.g. 9690376080"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                className={`${inputCls} tabular-nums`}
              />
            </div>
          </div>
          {sameDateDups.length > 0 ? (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 dark:border-red-700 dark:bg-red-950/40 p-3">
              <p className="text-xs font-bold text-red-800 dark:text-red-300">
                ⚠ This number already exists on the same date — duplicate entry will not be saved (hard stop).
              </p>
              <ul className="mt-1 space-y-0.5 text-xs font-semibold text-red-800 dark:text-red-300 list-disc pl-4">
                {duplicates.map((d, i) => (
                  <li key={i}>{d.customer_name || '—'}, {d.sale_date}{d.sale_date === saleDate ? ' (same date)' : ''}, {d.employee_name || 'Unknown'}, {d.activation_type || '—'}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs font-bold text-red-800 dark:text-red-300">
                Saving is blocked for everyone (admin included) — a second entry for the same number on the same date is not allowed.
              </p>
            </div>
          ) : otherDateDups.length > 0 ? (
            <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 p-3">
              <p className="text-xs font-bold text-amber-800 dark:text-amber-300">
                ⚠ This number already exists in the system (another date) — this is a duplicate entry.
              </p>
              <ul className="mt-1 space-y-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300 list-disc pl-4">
                {otherDateDups.map((d, i) => (
                  <li key={i}>{d.customer_name || '—'}, {d.sale_date}, {d.employee_name || 'Unknown'}, {d.activation_type || '—'}</li>
                ))}
              </ul>
              {isAdmin ? (
                <label className="flex items-start gap-2 mt-2 text-xs font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={dupConfirmed} onChange={(e) => setDupConfirmed(e.target.checked)} />
                  Admin confirmation — save this duplicate-number entry
                </label>
              ) : (
                <p className="mt-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                  Saving is blocked — only an admin can confirm and save a duplicate entry.
                </p>
              )}
            </div>
          ) : null}
        </div>

        {/* 3 ── Amount */}
        <div className="space-y-3">
          {sectionHead(3, 'Amount')}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Expense — Visit charge (₹)</label>
              <Input
                inputMode="decimal"
                type="number"
                min={0}
                placeholder="e.g. 0, 100"
                value={expense}
                onChange={(e) => setExpense(e.target.value)}
                className={`${inputCls} tabular-nums`}
              />
              <div className="flex items-center gap-1.5 mt-1.5">
                {[0, 100, 200].map((v) => chip(expense === String(v) || (v === 0 && expense === ''), () => setExpense(v === 0 ? '' : String(v)), `₹${v}`))}
              </div>
              <p className={helpCls}>Visit charge — leave 0 / blank if there is no charge.</p>
            </div>
            <div>
              <label className={labelCls}>Credit — if collected (₹)</label>
              <Input
                inputMode="decimal"
                type="number"
                min={0}
                placeholder="e.g. 0, 100, 500"
                value={credit}
                onChange={(e) => setCredit(e.target.value)}
                className={`${inputCls} tabular-nums`}
              />
              <div className="flex items-center gap-1.5 mt-1.5">
                {[0, 100, 200, 500].map((v) => chip(credit === String(v) || (v === 0 && credit === ''), () => setCredit(v === 0 ? '' : String(v)), `₹${v}`))}
              </div>
              <p className={helpCls}>Amount collected from the customer — leave 0 / blank if not received.</p>
            </div>
          </div>
        </div>

        {/* 4 ── Remarks & Follow-up */}
        <div className="space-y-3">
          {sectionHead(4, 'Remarks & Follow-up')}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Remarks</label>
              <Input placeholder="e.g. SD 200 Paytm" value={remarks} onChange={(e) => setRemarks(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Final Remarks — Status</label>
              <div className="flex items-center gap-1.5 mb-1.5">
                {(['Confirm', 'Pending', 'Cancel'] as const).map((st) =>
                  chip(derivedStatus === st, () => setFinalRemarks(st), st))}
              </div>
              <Input placeholder="Blank = Confirm, or type Pending / Cancel" value={finalRemarks} onChange={(e) => setFinalRemarks(e.target.value)} className={inputCls} />
              <p className={helpCls}>The sale status comes from this — Confirm / Pending / Cancel.</p>
            </div>
            <div>
              <label className={labelCls}>Expense Remarks</label>
              <Input placeholder="e.g. Visit charge, No Charge" value={expenseRemarks} onChange={(e) => setExpenseRemarks(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Follow-up Date (optional)</label>
              <Input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} className={inputCls} />
              {followUpDate && derivedStatus !== 'Pending' ? (
                <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                  This sale is {derivedStatus} — the follow-up date will not be saved (follow-ups only apply to Pending sales).
                </p>
              ) : (
                <p className={helpCls}>Only for Pending sales — it will show in the Follow-ups tab.</p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap border-t border-slate-100 dark:border-slate-800 pt-3">
          <p className="text-[11px] text-slate-400"><span className="text-red-500 font-semibold">*</span> Required fields</p>
          <div className="flex items-center gap-2">
            {onCancel ? <Button variant="outline" onClick={onCancel}>Cancel</Button> : null}
            <Button onClick={handleSubmit} disabled={saving} className="px-6">
              {saving ? 'Saving…' : submitLabel}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

export default SalesRecordForm;
