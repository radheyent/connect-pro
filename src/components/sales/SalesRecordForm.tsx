import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { ACTIVATION_TYPES, supabaseSales } from '@/lib/supabaseSales';

/* ─────────────────────────────────────────────────────────────
   Shared sales-record form — used by Add Sale (SalesEntryPage)
   and by the Edit dialog in SalesDashboardPage.
   File: src/components/sales/SalesRecordForm.tsx

   Fields match the All_Sales_Data sheet exactly:
     Date | Employee | Closed By | CustomerName | CustomerNo |
     ActivationType (MNP / New / P2P — P2P = prepaid to postpaid) |
     Remarks | Final Remarks | Expense (visit charge) | Credit
     (amount collected from the customer — NOT in the sheet,
     entered here) | Expense Remarks (DB column revenue_remarks).
   Expense and Credit are ALWAYS >= 0 — Dr/Cr are separate,
   so there are NO negative amounts anywhere in Sales
   (no -100). A negative typed here is rejected with an error.
   Employee is picked from user_profiles (Calling project) —
   the chosen profile's UUID is the employee_id. Inactive
   (Disabled) employees are listed too, marked "(Disabled)",
   so past entries (e.g. Tara's) can still be added / edited —
   nobody is reactivated here. Closed By is a plain name string.
   Validation lives here so Add and Edit behave the same.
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
  const [expense, setExpense] = useState(
    initial?.expense === undefined || initial?.expense === null ? '0' : String(Math.abs(initial.expense)),
  );
  const [credit, setCredit] = useState(
    initial?.credit === undefined || initial?.credit === null ? '0' : String(Math.abs(initial.credit)),
  );
  const [expenseRemarks, setExpenseRemarks] = useState(initial?.revenue_remarks || '');
  const [followUpDate, setFollowUpDate] = useState(initial?.follow_up_date || '');
  // ── Duplicate customer warning (Feature 4) ─────────────────
  // If this phone already exists in sales_records (any month), show
  // an amber warning with the existing row's date / employee /
  // activation type. Saving is still allowed — admin's choice —
  // but only after ticking "Save anyway". The row being
  // edited (excludeId) never counts as its own duplicate.
  const [duplicate, setDuplicate] = useState<{ sale_date: string; employee_name: string | null; activation_type: string | null } | null>(null);
  const [dupConfirmed, setDupConfirmed] = useState(false);

  // Look the phone up (debounced) once it is a full 10 digits.
  useEffect(() => {
    const phone = customerPhone.replace(/\D/g, '');
    setDuplicate(null);
    setDupConfirmed(false);
    if (phone.length !== 10) return;
    const t = setTimeout(async () => {
      try {
        const { data } = await supabaseSales
          .from('sales_records')
          .select('id,sale_date,employee_name,activation_type')
          .eq('customer_phone', phone)
          .order('sale_date', { ascending: false })
          .limit(5);
        // The row being edited (excludeId) is not its own duplicate.
        const hit = (data || []).find((d: any) => d.id !== excludeId);
        if (hit) setDuplicate({ sale_date: hit.sale_date, employee_name: hit.employee_name, activation_type: hit.activation_type });
      } catch {
        // Warning is best-effort — a failed lookup must never block saving.
      }
    }, 400);
    return () => clearTimeout(t);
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
    setExpense(initial?.expense === undefined || initial?.expense === null ? '0' : String(Math.abs(initial.expense)));
    setCredit(initial?.credit === undefined || initial?.credit === null ? '0' : String(Math.abs(initial.credit)));
    setExpenseRemarks(initial?.revenue_remarks || '');
    setFollowUpDate(initial?.follow_up_date || '');
    setDuplicate(null);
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

  const handleSubmit = async () => {
    const phone = customerPhone.replace(/\D/g, '');
    if (!saleDate) { toast.error('Date is required'); return; }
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
    // Duplicate phone: admin may still save, but only after ticking
    // the "Save anyway" checkbox under the warning.
    if (duplicate && !dupConfirmed) { toast.error('This customer already exists — tick "Save anyway" to save'); return; }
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
      follow_up_date: followUpDate || '',
    });
  };

  return (
    <Card>
      {cardTitle ? (
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">{cardTitle}</CardTitle>
        </CardHeader>
      ) : null}
      <CardContent className="p-4 pt-0 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Date *</label>
            <Input type="date" value={saleDate} onChange={(e) => { if (e.target.value) setSaleDate(e.target.value); }} />
            <p className="text-[11px] text-slate-400 mt-1">Sale date — the month is derived from this date.</p>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Employee *</label>
            <Input
              placeholder="Search employee — name or EMP code…"
              value={empSearch}
              onChange={(e) => setEmpSearch(e.target.value)}
              className="h-8 text-xs mb-1"
            />
            <Select value={employeeId} onValueChange={setEmployeeId} disabled={loadingEmps}>
              <SelectTrigger><SelectValue placeholder={loadingEmps ? 'Loading…' : 'Select an employee'} /></SelectTrigger>
              <SelectContent>
                {filteredEmployees.map((e) => (
                  <SelectItem key={e.id} value={e.id}>{empDisplay(e)}</SelectItem>
                ))}
                {filteredEmployees.length === 0 && (
                  <SelectItem value="__none__" disabled>No employee matches "{empSearch}"</SelectItem>
                )}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-slate-400 mt-1">The employee whose sale this is — their ID is linked automatically. Disabled employees are listed for old entries.</p>
          </div>
        </div>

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
            <SelectTrigger><SelectValue placeholder="Select a field boy (optional)" /></SelectTrigger>
            <SelectContent>
              {closedByOptions.map((n) => (
                <SelectItem key={n} value={n}>{n}</SelectItem>
              ))}
              <SelectItem value="__other__">Other (type below)</SelectItem>
            </SelectContent>
          </Select>
          {closedByValue === '__other__' && (
            <Input
              className="mt-2"
              placeholder="Type the Closed By name"
              value={closedByOther}
              onChange={(e) => setClosedByOther(e.target.value)}
            />
          )}
          <p className="text-[11px] text-slate-400 mt-1">The field boy who closed the sale — only the name is saved.</p>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-3">Customer</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Customer Name *</label>
              <Input placeholder="e.g. Sachin" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Customer No (10 digit) *</label>
              <Input
                inputMode="numeric"
                placeholder="e.g. 9690376080"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              />
              <p className="text-[11px] text-slate-400 mt-1">10 digits, no spaces.</p>
              {duplicate && (
                <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 p-3">
                  <p className="text-xs font-bold text-amber-800 dark:text-amber-300">
                    ⚠ This customer already exists — {duplicate.sale_date}, {duplicate.employee_name || 'Unknown'}, {duplicate.activation_type || '—'}
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">
                    A sale already exists for this phone number. If this is a different sale, tick the box to save it anyway.
                  </p>
                  <label className="flex items-center gap-2 mt-2 text-xs font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
                    <input type="checkbox" checked={dupConfirmed} onChange={(e) => setDupConfirmed(e.target.checked)} />
                    Save anyway
                  </label>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-3">Activation &amp; expense / credit</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Activation Type *</label>
              <Select value={activationType} onValueChange={setActivationType}>
                <SelectTrigger><SelectValue placeholder="MNP / New / P2P" /></SelectTrigger>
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
              />
              <p className="text-[11px] text-slate-400 mt-1">Visit charge — 0 or 100. Negative values are not allowed.</p>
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
              />
              <p className="text-[11px] text-slate-400 mt-1">If any amount was collected from the customer, enter it here, otherwise leave 0.</p>
            </div>
          </div>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Remarks</p>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Remarks</label>
            <Input placeholder="e.g. port Code, SD 200 pytm" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Final Remarks</label>
            <Input placeholder="e.g. Pending" value={finalRemarks} onChange={(e) => setFinalRemarks(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Expense Remarks</label>
            <Input placeholder="e.g. Visit charge, No Charge" value={expenseRemarks} onChange={(e) => setExpenseRemarks(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Follow-up Date (optional)</label>
            <Input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} />
            <p className="text-[11px] text-slate-400 mt-1">When to follow up on this Pending sale — this date appears in "Pending Follow-ups" (overdue first).</p>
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
