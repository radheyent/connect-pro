import React, { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { supabaseSales, isSalesConfigured } from '@/lib/supabaseSales';
import { Card, CardContent } from '@/components/ui/card';
import { toast } from 'sonner';
import { CheckCircle2 } from 'lucide-react';
import { SalesPageHeader, SalesNotConfigured, SalesTabs } from '@/components/sales/SalesUi';
import SalesRecordForm, { type SalesFormEmp, type SalesFormValues } from '@/components/sales/SalesRecordForm';

/* ─────────────────────────────────────────────────────────────
   Admin — Add Single Sale, one at a time (per day)
   File: src/pages/Admin/SalesEntryPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).
   For the daily single entry — the month-wise sheet upload
   stays for old bulk data. Since 28 Dec 2026 there is NO
   separate Add Sale tab (Ricky): this form lives INSIDE the
   Upload Sales tab as its "Add Single Sale" mode
   (<SalesEntryPage embedded /> in SalesUploadPage), and the
   old /admin/sales/entry route redirects there
   (?mode=single), so old links/bookmarks keep working.

   Columns match the All_Sales_Data sheet exactly:
     Date | Employee | Closed By | CustomerName | CustomerNo |
     ActivationType (MNP / New / P2P — P2P = prepaid to postpaid) | Remarks | Final Remarks |
     Expense (visit charge) | Credit (amount collected — NOT in the
     sheet, entered here) | Expense Remarks (DB column
     revenue_remarks). Expense and Credit are ALWAYS >= 0 —
     no negative amounts in Sales (Dr/Cr are separate).
   No Reason column (dropped per Ricky).

   Employee resolution — the Employee dropdown lists ACTIVE and
   INACTIVE (Disabled) employee + field_boy rows from
   user_profiles in the CALLING project, and the chosen
   profile's UUID is stored as employee_id. That UUID is the
   only link between Calling and Sales — employee_name and
   employee_code are display text only. Inactive profiles are
   listed (marked Disabled) so past entries can be added —
   nobody is reactivated here. "Closed By" is stored as a plain
   name string (field boys: Ram, Kunal, Ritik, Vikrant,
   Naveen Vashisht) — it is NOT resolved to a user id.

   The form itself lives in SalesRecordForm (shared with the
   Edit dialog in SalesDashboardPage) so Add and Edit validate
   and behave the same. After saving, only the customer/amount/
   remarks fields are cleared — date + employee + closed by are
   kept, so the next day's entries for the same person are fast.
   ───────────────────────────────────────────────────────────── */

/** Local (browser-timezone, IST for Ricky) date as YYYY-MM-DD. */
const todayLocal = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const SalesEntryPage: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const [employees, setEmployees] = useState<SalesFormEmp[]>([]);
  const [loadingEmps, setLoadingEmps] = useState(true);

  const [saleDate, setSaleDate] = useState(todayLocal());
  const [employeeId, setEmployeeId] = useState('');
  const [closedBy, setClosedBy] = useState('');

  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  // Bump the key to clear only the customer/amount/remarks fields
  // after a save, while keeping date + employee + closed by.
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('id,name,employee_code,role,is_active')
        .in('role', ['employee', 'field_boy'])
        .eq('is_active', true)
        .order('name');
      if (error) toast.error('Could not load employees: ' + error.message);
      setEmployees((data as SalesFormEmp[]) || []);
      setLoadingEmps(false);
    })();
  }, []);

  const handleSave = async (v: SalesFormValues) => {
    const selectedEmp = employees.find((e) => e.id === v.employee_id) || null;
    if (!selectedEmp) { toast.error('Select an employee'); return; }
    const month = v.sale_date.slice(0, 7); // YYYY-MM, derived from the date
    const [y, m] = month.split('-');
    const sourceSheet = `Manual — ${MONTH_NAMES[parseInt(m, 10) - 1]} ${y}`;

    setSaving(true);
    try {
      const { error } = await supabaseSales.from('sales_records').insert({
        sale_date: v.sale_date,
        month,
        employee_id: selectedEmp.id,
        employee_name: selectedEmp.name,
        employee_code: selectedEmp.employee_code,
        role: selectedEmp.role,
        closed_by: v.closed_by || null,
        customer_name: v.customer_name,
        customer_phone: v.customer_phone,
        activation_type: v.activation_type,
        remarks: v.remarks || null,
        final_remarks: v.final_remarks || null,
        expense: v.expense,
        credit: v.credit,
        revenue: v.expense, // legacy column kept for old rows — never shown in the UI
        revenue_remarks: v.revenue_remarks || null,
        follow_up_date: v.follow_up_date || null,
        source_sheet: sourceSheet,
        source_file: 'manual-entry',
        raw: {},
      });
      if (error) {
        // Duplicate guard backstop (unique index) — the form's
        // same-date duplicate hard stop should catch this first.
        if ((error as any).code === '23505' || /duplicate/i.test(error.message)) {
          toast.error('⚠ This number already exists on the same date — duplicate entry will not be saved (hard stop)');
        } else {
          toast.error('Save failed: ' + error.message);
        }
        return;
      }
      setLastSaved(`${selectedEmp.name} — ${v.customer_name} (${v.customer_phone}), ${v.activation_type}, expense ₹${v.expense} / credit ₹${v.credit} on ${v.sale_date}`);
      toast.success('Sale saved');
      // Keep date + employee + closed by for the next entry.
      setSaleDate(v.sale_date);
      setEmployeeId(v.employee_id);
      setClosedBy(v.closed_by);
      setFormKey((k) => k + 1); // clears customer/amount/remarks in the form
    } catch (e: any) {
      toast.error('Save failed: ' + (e?.message || 'unknown error'));
    } finally {
      setSaving(false);
    }
  };

  // Embedded inside Upload Sales (Add Single Sale mode): the
  // Upload page already shows the header + tabs, so here only
  // the form (or the setup message) renders.
  if (!isSalesConfigured) {
    if (embedded) return <SalesNotConfigured title="Add Single Sale" bare />;
    return (
      <div className="space-y-2 max-w-3xl">
        <SalesPageHeader
          title="Upload Sales"
          subtitle="Add a single sale, or upload a month-wise file."
        />
        <SalesTabs />
        <SalesNotConfigured title="Add Single Sale" bare />
      </div>
    );
  }

  return (
    <div className="space-y-2 max-w-3xl">
      {!embedded && (
        <>
          <SalesPageHeader
            title="Upload Sales"
            subtitle="Add a single sale, or upload a month-wise file."
          />
          <SalesTabs />
        </>
      )}

      {lastSaved && (
        <Card className="border-green-200 bg-green-50/60 dark:border-green-800 dark:bg-green-950/20 py-0 gap-0">
          <CardContent className="px-3 py-2.5 flex items-center gap-3 text-sm">
            <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
            <span>Last saved: <strong>{lastSaved}</strong></span>
          </CardContent>
        </Card>
      )}

      <SalesRecordForm
        key={formKey}
        employees={employees}
        loadingEmps={loadingEmps}
        initial={{ sale_date: saleDate, employee_id: employeeId, closed_by: closedBy }}
        submitLabel="Save Sale"
        saving={saving}
        onSubmit={handleSave}
        cardTitle="Sale details"
      />

      <p className="text-[11px] text-slate-400">
        After saving, the date, employee and Closed By stay filled — so you can enter the next sale right away.
      </p>
    </div>
  );
};

export default SalesEntryPage;
