import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { ACTIVATION_TYPES, deriveSaleStatus, supabaseSales, todayLocal } from '@/lib/supabaseSales';

/* ─────────────────────────────────────────────────────────────
   Shared sales-record form — used by Add Sale (SalesEntryPage)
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
   - Duplicate (C-S5): SAME customer phone (digits only) on the SAME
     sale_date — regardless of employee or expense, NEVER the
     customer name. All matching sales are listed in the warning.
     Non-admin users (employee / field boy) are BLOCKED from saving
     a duplicate entirely; an admin may still save, but only after
     ticking "Save anyway". The unique index (23505) in
     SalesEntryPage / SalesDashboardPage stays as the backstop.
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
  // ── Duplicate customer warning (Feature 4, C-S5) ─────────────
  // Duplicate = SAME phone (digits only) on the SAME sale_date,
  // regardless of employee or expense — NEVER the customer name.
  // ALL matching sales are listed (date / employee / activation
  // type), not just the most recent one. The row being edited
  // (excludeId) never counts as its own duplicate.
  // Role rule: a non-admin (employee / field boy) is BLOCKED from
  // saving a duplicate at all — no "Save anyway" for them. An
  // admin may still save, but only after ticking "Save anyway".
  // Role comes from the existing useAuth profile (same pattern as
  // the sales pages); if the profile hasn't loaded yet, the admin
  // behaviour (override allowed) applies, so a slow profile fetch
  // can never block a save that used to work.
  const { profile } = useAuth();
  const isNonAdmin = profile?.role === 'employee' || profile?.role === 'field_boy';
  interface DuplicateMatch { sale_date: string; employee_name: string | null; activation_type: string | null }
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [dupConfirmed, setDupConfirmed] = useState(false);

  // Look the phone up (debounced) once it is a full 10 digits AND a
  // sale date is set — the duplicate check needs both (same phone +
  // same date). Extends the existing check; no second lookup exists.
  useEffect(() => {
    const phone = customerPhone.replace(/\D/g, '');
    setDuplicates([]);
    setDupConfirmed(false);
    if (phone.length !== 10 || !saleDate) return;
    const t = setTimeout(async () => {
      try {
        const { data } = await supabaseSales
          .from('sales_records')
          .select('id,sale_date,employee_name,activation_type')
          .eq('customer_phone', phone)
          .eq('sale_date', saleDate)
          .order('created_at', { ascending: false })
          .limit(5);
        // The row being edited (excludeId) is not its own duplicate.
        const hits = (data || []).filter((d: any) => d.id !== excludeId);
        if (hits.length > 0) {
          setDuplicates(hits.map((d: any) => ({
            sale_date: d.sale_date,
            employee_name: d.employee_name ?? null,
            activation_type: d.activation_type ?? null,
          })));
        }
      } catch {
        // Warning is best-effort — a failed lookup must never block saving.
      }
    }, 400);
    return () => clearTimeout(t);
  }, [customerPhone, saleDate, excludeId]);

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
    const q = empSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) =>
      `${e.name} ${e.employee_code || ''} ${e.role}`.toLowerCase().includes(q));
  }, [employees, empSearch]);

  // Closed By options: field boys from user_profiles first, then the
  // known field-boy names (Ram, Kunal, Ritik, Vikrant, Naveen Vashisht)
  // in case one of them has no profile yet. Duplicates removed.
  const closedByOptions = useMemo(() => {
    const names = new Set<string>();
    employees.filter((e) => e.role === 'field_boy').forEach((e) => names.add(e.name));
    ['Ram', 'Kunal', 'Ritik', 'Vikrant', 'Naveen Vashisht'].forEach((n) => names.add(n));
    if (initial?.closed_by) names.add(initial.closed_by);
    return Array.from(names).sort();
  }, [employees, initial?.closed_by]);

  // Keep the select in sync with the initial Closed By (edit mode):
  // a known option selects it, any other saved name selects "Other".
  const closedByValue = closedBySel || (initial?.closed_by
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
    // Duplicate (same phone + same date, C-S5): non-admin users are
    // BLOCKED entirely — no "Save anyway" for them. An admin may
    // still save, but only after ticking the checkbox.
    if (duplicates.length > 0) {
      if (isNonAdmin) { toast.error('Duplicate sale — this customer already has a sale on this date. Only an admin can save a duplicate.'); return; }
      if (!dupConfirmed) { toast.error('This customer already has a sale on this date — tick "Save anyway" to save'); return; }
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

  return (
    <Card className="border border-slate-200 dark:border-slate-800 shadow-none">
      {cardTitle ? (
        <CardHeader className="px-4 pt-4 pb-3">
          <CardTitle className="text-[15px] font-semibold">{cardTitle}</CardTitle>
        </CardHeader>
      ) : null}
      <CardContent className="px-4 pb-4 pt-0 space-y-4">
        {/* Date + Employee */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Date *</label>
            <Input type="date" value={saleDate} max={todayLocal()} onChange={(e) => { if (e.target.value) setSaleDate(e.target.value); }} className="text-sm" />
            <p className="text-[11px] text-slate-400 mt-1">Future dates are not allowed.</p>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Employee *</label>
            <Input
              placeholder="Search employee — name or EMP code…"
              value={empSearch}
              onChange={(e) => setEmpSearch(e.target.value)}
              className="text-sm mb-1.5"
            />
            <Select value={employeeId} onValueChange={setEmployeeId} disabled={loadingEmps}>
              <SelectTrigger className="w-full text-sm"><SelectValue placeholder={loadingEmps ? 'Loading…' : 'Select an employee'} /></SelectTrigger>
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
        </div>

        {/* Closed By (field boy) */}
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Closed By (field boy)</label>
          <Select
            value={closedByValue}
            onValueChange={(v) => {
              setClosedBySel(v);
              if (v === '__other__') setClosedByOther(initial?.closed_by && !closedByOptions.includes(initial.closed_by) ? initial.closed_by : '');
              else { setClosedBy(v); setClosedByOther(''); }
            }}
          >
            <SelectTrigger className="w-full text-sm"><SelectValue placeholder="Select a field boy (optional)" /></SelectTrigger>
            <SelectContent>
              {closedByOptions.map((n) => (
                <SelectItem key={n} value={n}>{n}</SelectItem>
              ))}
              <SelectItem value="__other__">Other (type below)</SelectItem>
            </SelectContent>
          </Select>
          {closedByValue === '__other__' && (
            <Input
              className="mt-2 text-sm"
              placeholder="Type the Closed By name"
              value={closedByOther}
              onChange={(e) => setClosedByOther(e.target.value)}
            />
          )}
        </div>

        {/* Customer */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Customer Name *</label>
            <Input placeholder="e.g. Sachin" value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Customer No (10 digit) *</label>
            <Input
              inputMode="numeric"
              placeholder="e.g. 9690376080"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              className="text-sm"
            />
            {duplicates.length > 0 && (
              <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 p-3">
                <p className="text-xs font-bold text-amber-800 dark:text-amber-300">
                  ⚠ Duplicate sale — this customer phone already has {duplicates.length === 1 ? 'a sale' : `${duplicates.length} sales`} on {saleDate}:
                </p>
                <ul className="mt-1 space-y-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300 list-disc pl-4">
                  {duplicates.map((d, i) => (
                    <li key={i}>{d.sale_date}, {d.employee_name || 'Unknown'}, {d.activation_type || '—'}</li>
                  ))}
                </ul>
                {isNonAdmin ? (
                  <p className="mt-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                    Saving is blocked — only an admin can save a duplicate sale.
                  </p>
                ) : (
                  <label className="flex items-center gap-2 mt-2 text-xs font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
                    <input type="checkbox" checked={dupConfirmed} onChange={(e) => setDupConfirmed(e.target.checked)} />
                    Save anyway
                  </label>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Activation + Expense + Credit — one row on desktop */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Activation Type *</label>
            <Select value={activationType} onValueChange={setActivationType}>
              <SelectTrigger className="w-full text-sm"><SelectValue placeholder="MNP / New / P2P" /></SelectTrigger>
              <SelectContent>
                {ACTIVATION_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-slate-400 mt-1">P2P = prepaid to postpaid.</p>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Expense — Visit charge (₹)</label>
            <Input
              inputMode="decimal"
              type="number"
              min={0}
              placeholder="e.g. 0, 100"
              value={expense}
              onChange={(e) => setExpense(e.target.value)}
              className="text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Credit — if collected (₹)</label>
            <Input
              inputMode="decimal"
              type="number"
              min={0}
              placeholder="e.g. 0, 100, 500"
              value={credit}
              onChange={(e) => setCredit(e.target.value)}
              className="text-sm"
            />
          </div>
        </div>

        {/* Remarks — grouped and visually separate from the fields above */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-3">Remarks</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Remarks</label>
              <Input placeholder="e.g. Port code, SD 200 Paytm" value={remarks} onChange={(e) => setRemarks(e.target.value)} className="text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Final Remarks</label>
              <Input placeholder="e.g. Pending" value={finalRemarks} onChange={(e) => setFinalRemarks(e.target.value)} className="text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Expense Remarks</label>
              <Input placeholder="e.g. Visit charge, No Charge" value={expenseRemarks} onChange={(e) => setExpenseRemarks(e.target.value)} className="text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Follow-up Date (optional)</label>
              <Input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} className="text-sm" />
              {followUpDate && derivedStatus !== 'Pending' ? (
                <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                  This sale is {derivedStatus} — the follow-up date will not be saved (follow-ups only apply to Pending sales).
                </p>
              ) : (
                <p className="text-[11px] text-slate-400 mt-1">Shown in Pending Follow-ups.</p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1 flex-wrap">
          <Button onClick={handleSubmit} disabled={saving}>
            {saving ? 'Saving…' : submitLabel}
          </Button>
          {onCancel ? <Button variant="outline" onClick={onCancel}>Cancel</Button> : null}
        </div>
      </CardContent>
    </Card>
  );
};

export default SalesRecordForm;
