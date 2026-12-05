import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { supabaseSales, isSalesConfigured, ACTIVATION_TYPES } from '@/lib/supabaseSales';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { PlusCircle, CheckCircle2 } from 'lucide-react';
import { SalesPageHeader, SalesNotConfigured } from '@/components/sales/SalesUi';

/* ─────────────────────────────────────────────────────────────
   Admin — Add Sale, one at a time (per day)
   File: src/pages/Admin/SalesEntryPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).
   For the daily single entry — the month-wise sheet upload
   (SalesUploadPage) stays for old bulk data.

   Columns match the All_Sales_Data sheet exactly:
     Date | Employee | Closed By | CustomerName | CustomerNo |
     ActivationType (MNP / New / P2P — P2P = prepaid to postpaid) | Remarks | Final Remarks |
     Revenue (may be negative) | Revenue Remakrs [sic]
   No Reason column (dropped per Ricky).

   Employee resolution — same pattern as SalesUploadPage:
   the Employee dropdown lists ACTIVE employee + field_boy rows
   from user_profiles in the CALLING project, and the chosen
   profile's UUID is stored as employee_id. That UUID is the
   only link between Calling and Sales — employee_name and
   employee_code are display text only. "Closed By" is stored
   as a plain name string (field boys: Ram, Kunal, Ritik,
   Vikrant, Naveen Vashisht) — it is NOT resolved to a user id.

   After saving, only the customer/amount/remarks fields are
   cleared — date + employee + closed by are kept, so the next
   day's entries for the same person are fast to add.
   ───────────────────────────────────────────────────────────── */

interface Emp { id: string; name: string; employee_code: string | null; role: string; }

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

const SalesEntryPage: React.FC = () => {
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [loadingEmps, setLoadingEmps] = useState(true);

  const [saleDate, setSaleDate] = useState(todayLocal());
  const [employeeId, setEmployeeId] = useState('');
  const [closedBy, setClosedBy] = useState('');
  const [closedByOther, setClosedByOther] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [activationType, setActivationType] = useState('');
  const [remarks, setRemarks] = useState('');
  const [finalRemarks, setFinalRemarks] = useState('');
  const [revenue, setRevenue] = useState('0');
  const [revenueRemarks, setRevenueRemarks] = useState('');

  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('id,name,employee_code,role')
        .in('role', ['employee', 'field_boy'])
        .eq('is_active', true)
        .order('name');
      if (error) toast.error('Could not load employees: ' + error.message);
      setEmployees((data as Emp[]) || []);
      setLoadingEmps(false);
    })();
  }, []);

  const selectedEmp = useMemo(
    () => employees.find((e) => e.id === employeeId) || null,
    [employees, employeeId],
  );

  // Closed By options: field boys from user_profiles first, then the
  // known field-boy names (Ram, Kunal, Ritik, Vikrant, Naveen Vashisht)
  // in case one of them has no profile yet. Duplicates removed.
  const closedByOptions = useMemo(() => {
    const names = new Set<string>();
    employees.filter((e) => e.role === 'field_boy').forEach((e) => names.add(e.name));
    ['Ram', 'Kunal', 'Ritik', 'Vikrant', 'Naveen Vashisht'].forEach((n) => names.add(n));
    return Array.from(names).sort();
  }, [employees]);

  const resetEntryFields = () => {
    setCustomerName('');
    setCustomerPhone('');
    setActivationType('');
    setRemarks('');
    setFinalRemarks('');
    setRevenue('0');
    setRevenueRemarks('');
  };

  const handleSave = async () => {
    const phone = customerPhone.replace(/\D/g, '');
    if (!saleDate) { toast.error('Date chahiye'); return; }
    if (!employeeId || !selectedEmp) { toast.error('Employee chuno'); return; }
    if (!customerName.trim()) { toast.error('Customer Name chahiye'); return; }
    if (phone.length !== 10) { toast.error('Customer No 10 digit ka hona chahiye'); return; }
    if (!activationType) { toast.error('Activation Type chuno (MNP / New / P2P)'); return; }
    const revenueNum = revenue.trim() === '' ? 0 : parseFloat(revenue.replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(revenueNum)) { toast.error('Revenue mein sahi number daalo'); return; }

    const closedByName = closedBy === '__other__' ? closedByOther.trim() : closedBy;
    const month = saleDate.slice(0, 7); // YYYY-MM, derived from the date
    const [y, m] = month.split('-');
    const sourceSheet = `Manual — ${MONTH_NAMES[parseInt(m, 10) - 1]} ${y}`;

    setSaving(true);
    try {
      const { error } = await supabaseSales.from('sales_records').insert({
        sale_date: saleDate,
        month,
        employee_id: selectedEmp.id,
        employee_name: selectedEmp.name,
        employee_code: selectedEmp.employee_code,
        role: selectedEmp.role,
        closed_by: closedByName || null,
        customer_name: customerName.trim(),
        customer_phone: phone,
        activation_type: activationType,
        remarks: remarks.trim() || null,
        final_remarks: finalRemarks.trim() || null,
        revenue: revenueNum,
        revenue_remarks: revenueRemarks.trim() || null,
        source_sheet: sourceSheet,
        source_file: 'manual-entry',
        raw: {},
      });
      if (error) {
        // Duplicate guard (unique index on employee_id + sale_date +
        // customer_phone + revenue) — same sale already saved.
        if ((error as any).code === '23505' || /duplicate/i.test(error.message)) {
          toast.error('Ye sale pehle se hai — same employee, date, customer phone aur revenue pehle se save hai.');
        } else {
          toast.error('Save nahi hua: ' + error.message);
        }
        return;
      }
      setLastSaved(`${selectedEmp.name} — ${customerName.trim()} (${phone}), ${activationType}, ₹${revenueNum} on ${saleDate}`);
      toast.success('Sale save ho gaya');
      resetEntryFields(); // keep date + employee + closed by for the next entry
    } catch (e: any) {
      toast.error('Save nahi hua: ' + (e?.message || 'unknown error'));
    } finally {
      setSaving(false);
    }
  };

  if (!isSalesConfigured) {
    return <SalesNotConfigured title="Add Sale" />;
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <SalesPageHeader
        title="Add Sale"
        subtitle="Per-day single entry — one sale at a time. For old month-wise sheet data, use Upload Sales instead."
      />

      {lastSaved && (
        <Card className="border-green-200 bg-green-50/60 dark:border-green-800 dark:bg-green-950/20">
          <CardContent className="p-4 flex items-center gap-3 text-sm">
            <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
            <span>Last saved: <strong>{lastSaved}</strong></span>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Sale details</CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Date *</label>
              <Input type="date" value={saleDate} onChange={(e) => { if (e.target.value) setSaleDate(e.target.value); }} />
              <p className="text-[11px] text-slate-400 mt-1">Sale ki date — aaj ki date pehle se bhari hai.</p>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Employee *</label>
              <Select value={employeeId} onValueChange={setEmployeeId} disabled={loadingEmps}>
                <SelectTrigger><SelectValue placeholder={loadingEmps ? 'Loading…' : 'Employee chuno'} /></SelectTrigger>
                <SelectContent>
                  {employees.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}{e.employee_code ? ` (${e.employee_code})` : ''} — {e.role.replace('_', ' ')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-slate-400 mt-1">Jis employee ki sale hai — uski ID khud jud jayegi.</p>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Closed By (field boy)</label>
            <Select value={closedBy} onValueChange={(v) => { setClosedBy(v); if (v !== '__other__') setClosedByOther(''); }}>
              <SelectTrigger><SelectValue placeholder="Field boy chuno (optional)" /></SelectTrigger>
              <SelectContent>
                {closedByOptions.map((n) => (
                  <SelectItem key={n} value={n}>{n}</SelectItem>
                ))}
                <SelectItem value="__other__">Other (type below)</SelectItem>
              </SelectContent>
            </Select>
            {closedBy === '__other__' && (
              <Input
                className="mt-2"
                placeholder="Closed By ka naam likho"
                value={closedByOther}
                onChange={(e) => setClosedByOther(e.target.value)}
              />
            )}
            <p className="text-[11px] text-slate-400 mt-1">Field boy jisne close kiya — sirf naam save hoga.</p>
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
                <p className="text-[11px] text-slate-400 mt-1">10 digit, bina space ke.</p>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-3">Activation &amp; revenue</p>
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
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Revenue (₹)</label>
                <Input
                  inputMode="decimal"
                  placeholder="e.g. -100, 0, 100"
                  value={revenue}
                  onChange={(e) => setRevenue(e.target.value)}
                />
                <p className="text-[11px] text-slate-400 mt-1">Visit charge −100, 0 ya 100 — negative bhi chalega.</p>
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
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 block">Revenue Remarks</label>
              <Input placeholder="e.g. Visit charge, No Charge" value={revenueRemarks} onChange={(e) => setRevenueRemarks(e.target.value)} />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1 flex-wrap">
            <Button onClick={handleSave} disabled={saving}>
              <PlusCircle className="h-4 w-4 mr-1.5" />
              {saving ? 'Saving…' : 'Save Sale'}
            </Button>
            <Link to="/admin/sales">
              <Button variant="outline">View Sales Dashboard</Button>
            </Link>
          </div>
          <p className="text-[11px] text-slate-400">
            Save karne ke baad date, employee aur Closed By wahi rehte hain — agla sale turant daal sakte ho.
          </p>
        </CardContent>
      </Card>
    </div>
  );
};

export default SalesEntryPage;
