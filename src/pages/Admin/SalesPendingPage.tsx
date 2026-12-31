import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { supabaseSales, isSalesConfigured, todayLocal } from '@/lib/supabaseSales';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { CheckCircle2, Clock, Search, Undo2, UserCheck } from 'lucide-react';
import { SalesPageHeader, SalesNotConfigured, SalesTabs } from '@/components/sales/SalesUi';
import SalesRecordForm, { type SalesFormEmp, type SalesFormValues } from '@/components/sales/SalesRecordForm';
import { useSalesEmployees, escapeLike } from '@/components/sales/salesAdminShared';

/* ─────────────────────────────────────────────────────────────
   Admin — Pending Sales (the GATE between a completed calling
   lead and a confirmed sale)
   File: src/pages/Admin/SalesPendingPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).

   A sale can stay Pending in the Sales Dashboard even after the
   lead is Complete — but it only gets there AFTER the admin
   reviews it here. This tab lists Complete leads that have NOT
   been added to Sales yet. The admin reviews one lead, fills the
   missing details (Activation Type, Closed By, Expense, Credit),
   and approves — the sale lands in Sales as Confirm (Final
   Remarks blank) or Pending (Final Remarks "Pending"). A Pending
   sale is later confirmed from the Sales tab, never here — a
   Pending sale never stays in the gate.

   Matching (per Ricky, 2026-12-08): by customer PHONE ONLY —
   the date does not matter. Once any sale exists for that phone,
   the lead leaves the gate. There are no old leads in the system,
   so no date cut-off is needed. No new table / SQL / schema
   change: the gate is derived from leads (Calling project) minus
   sales_records (Sales project).

   Port code: NO entry is created for it anywhere — the port code
   goes into TRAI's application, and the admin changes Pending to
   Confirm manually in Sales after the sale is confirmed.

   Multi-number customers (per Ricky, 2026-12-08): if a customer
   takes 2 or more numbers, the admin can add another sale for the
   same customer right after approving — the form reopens with the
   same customer details, only the number / connection type /
   amounts are entered fresh.
   ───────────────────────────────────────────────────────────── */

interface GateLead {
  id: string;
  name: string;
  phone: string;
  matching_number: string | null;
  current_operator: string | null;
  status: string;
  assigned_to: string | null;
  notes: string | null;
  completed_date: string | null;
  last_call_date: string | null;
  created_date: string | null;
}

const PAGE_SIZE = 30;

/** ISO timestamp -> local YYYY-MM-DD (for the sale-date field). */
const toLocalDate = (iso: string | null | undefined): string => {
  if (!iso) return todayLocal();
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return todayLocal();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

/** Short date for the list, e.g. "05 Dec". */
const shortDate = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};

const normalizePhone = (raw: string): string => {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
};

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const SalesPendingPage: React.FC = () => {
  const { employees, empMap } = useSalesEmployees();
  const [leads, setLeads] = useState<GateLead[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // The lead being reviewed (null = list view).
  const [reviewLead, setReviewLead] = useState<GateLead | null>(null);
  // After a save: the just-saved sale, for the "add another number"
  // flow (same customer, new number / connection type).
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [lastSavedId, setLastSavedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Bump to reset the form between reviews / "add another" rounds.
  const [formKey, setFormKey] = useState(0);
  // Prefill for the "add another number" round (same customer details).
  const [anotherPrefill, setAnotherPrefill] = useState<Partial<SalesFormValues> | null>(null);
  // Approved TODAY from this gate — shown with an Undo button.
  // Tomorrow they are gone from here (Undo is same-day only).
  const [approvedToday, setApprovedToday] = useState<Array<{
    id: string; customer_name: string | null; customer_phone: string | null;
    employee_name: string | null; activation_type: string | null; final_remarks: string | null;
  }>>([]);
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const fetchGate = useCallback(async () => {
    setLoading(true);
    try {
      // 1) All phones that already have a sale (phone-only matching).
      const soldPhones = new Set<string>();
      const soldLeadIds = new Set<string>();
      let from = 0;
      for (;;) {
        const { data, error } = await supabaseSales
          .from('sales_records')
          .select('customer_phone,raw')
          .range(from, from + 999);
        if (error) throw error;
        (data || []).forEach((r: any) => {
          const p = normalizePhone(r.customer_phone || '');
          if (p) soldPhones.add(p);
          // Lead ID match too — if the admin edited the number
          // while approving, phone matching alone left the lead
          // showing here (Ricky, 29 Dec 2026).
          const leadId = r.raw?.lead_id;
          if (leadId) soldLeadIds.add(String(leadId));
        });
        if (!data || data.length < 1000) break;
        from += 1000;
      }
      // Approved today from this gate (Undo is same-day only —
      // tomorrow this list is empty and the button is gone).
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const { data: approvedRows } = await supabaseSales
        .from('sales_records')
        .select('id,customer_name,customer_phone,employee_name,activation_type,final_remarks')
        .eq('source_file', 'pending-gate')
        .gte('created_at', startOfToday.toISOString())
        .order('created_at', { ascending: false })
        .limit(50);
      setApprovedToday((approvedRows as typeof approvedToday) ?? []);
      // 2) Complete leads (server-side page + search), newest first.
      const qFrom = (page - 1) * PAGE_SIZE;
      let q: any = supabase
        .from('leads')
        .select('id,name,phone,matching_number,current_operator,status,assigned_to,notes,completed_date,last_call_date,created_date', { count: 'exact' })
        .eq('status', 'Complete');
      const sl = search.trim();
      if (sl) {
        const esc = escapeLike(sl);
        q = q.or(`name.ilike.%${esc}%,phone.ilike.%${esc}%`);
      }
      const { data, count, error } = await q
        .order('completed_date', { ascending: false, nullsFirst: false })
        .order('created_date', { ascending: false })
        .range(qFrom, qFrom + PAGE_SIZE - 1);
      if (error) throw error;
      // 3) Gate = Complete leads whose phone has NO sale yet.
      // The count is the page's count; the true gate total can only be
      // known after filtering, so the list shows the filtered page and
      // the header count is computed from the filtered rows on this page
      // plus a note — keep it simple: total = unfiltered count is NOT
      // shown; only the filtered page length is used for paging.
      const filtered = ((data || []) as GateLead[]).filter(
        (l) => !soldLeadIds.has(l.id) && !soldPhones.has(normalizePhone(l.phone || ''))
      );
      setLeads(filtered);
      // Paging is by Complete leads; a page may show fewer rows when
      // some leads on it are already sold. Total is the Complete-lead
      // count, used only for the page count.
      setTotalCount(count ?? 0);
    } catch (e: any) {
      toast.error('Could not load pending sales: ' + (e?.message || 'unknown error'));
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => { fetchGate(); }, [fetchGate]);
  useEffect(() => { setPage(1); }, [search]);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const empName = (lead: GateLead): string => {
    const e = lead.assigned_to ? empMap.get(lead.assigned_to) : undefined;
    return e ? e.name : '—';
  };

  const completionDate = (lead: GateLead): string =>
    lead.completed_date || lead.last_call_date || lead.created_date || '';

  const openReview = (lead: GateLead) => {
    setReviewLead(lead);
    setLastSaved(null);
    setAnotherPrefill(null);
    setFormKey((k) => k + 1);
  };

  const handleApprove = async (v: SalesFormValues) => {
    if (!reviewLead) return;
    const selectedEmp = (employees as SalesFormEmp[]).find((e) => e.id === v.employee_id) || null;
    if (!selectedEmp) { toast.error('Select an employee'); return; }
    const month = v.sale_date.slice(0, 7); // YYYY-MM, derived from the date
    const [y, m] = month.split('-');
    const sourceSheet = `Manual — ${MONTH_NAMES[parseInt(m, 10) - 1]} ${y}`;

    setSaving(true);
    try {
      const { data: insertedSale, error } = await supabaseSales.from('sales_records').insert({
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
        source_file: 'pending-gate',
        raw: { lead_id: reviewLead.id },
      }).select('id').single();
      if (error) {
        if ((error as any).code === '23505' || /duplicate/i.test(error.message)) {
          toast.error('⚠ This number already exists on the same date — duplicate entry will not be saved (hard stop)');
        } else {
          toast.error('Save failed: ' + error.message);
        }
        return;
      }
      const status = v.final_remarks.trim().toLowerCase() === 'pending' ? 'Pending' : 'Confirm';
      setLastSaved(
        `${selectedEmp.name} — ${v.customer_name} (${v.customer_phone}), ${v.activation_type}, ${status}, expense ₹${v.expense} / credit ₹${v.credit} on ${v.sale_date}`
      );
      setLastSavedId((insertedSale as { id: string } | null)?.id ?? null);
      toast.success(`Sale added as ${status}`);
      // Keep the same customer details for a possible second number.
      setAnotherPrefill({
        sale_date: v.sale_date,
        employee_id: v.employee_id,
        closed_by: v.closed_by,
        customer_name: v.customer_name,
      });
    } catch (e: any) {
      toast.error('Save failed: ' + (e?.message || 'unknown error'));
    } finally {
      setSaving(false);
    }
  };

  /** Undo an approval made today: delete the sale, the lead
      comes back into the gate. Same-day only by design. */
  const handleUndo = async (saleId: string, label: string) => {
    if (undoingId) return;
    if (!window.confirm(`Undo this approval? The sale (${label}) will be deleted and the lead will come back to Pending Sales.`)) return;
    setUndoingId(saleId);
    try {
      const { error } = await supabaseSales.from('sales_records').delete().eq('id', saleId);
      if (error) throw error;
      toast.success('Approval undone — the lead is back in Pending Sales');
      await fetchGate();
    } catch (e: any) {
      toast.error('Undo failed: ' + (e?.message || 'unknown error'));
    } finally {
      setUndoingId(null);
    }
  };

  // Prefill for the review form: what the lead already knows.
  const reviewInitial: Partial<SalesFormValues> | undefined = useMemo(() => {
    if (!reviewLead) return undefined;
    if (anotherPrefill) return anotherPrefill;
    const empId = reviewLead.assigned_to && empMap.has(reviewLead.assigned_to)
      ? reviewLead.assigned_to
      : '';
    return {
      sale_date: toLocalDate(completionDate(reviewLead)),
      employee_id: empId,
      closed_by: '',
      customer_name: reviewLead.name || '',
      customer_phone: normalizePhone(reviewLead.phone || ''),
      activation_type: '',
      remarks: reviewLead.notes || '',
      final_remarks: '',
      expense: 0,
      credit: 0,
      revenue_remarks: '',
      follow_up_date: '',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewLead, anotherPrefill, formKey]);

  if (!isSalesConfigured) {
    return (
      <div className="space-y-2 max-w-3xl">
        <SalesPageHeader
          title="Pending Sales"
          subtitle="Completed leads waiting for admin review before they become sales."
        />
        <SalesTabs />
        <SalesNotConfigured title="Pending Sales" bare />
      </div>
    );
  }

  // ── Review view ──────────────────────────────────────────────────
  if (reviewLead) {
    return (
      <div className="space-y-2 max-w-3xl">
        <SalesPageHeader
          title="Pending Sales"
          subtitle="Review the completed lead, fill the missing details, then approve — the sale lands in Sales as Confirm (or Pending if something is still awaited)."
        />
        <SalesTabs />

        <Card className="border border-slate-200 dark:border-slate-800 shadow-none py-0 gap-0">
          <CardContent className="px-3 py-2.5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <span className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-slate-400" />
              <strong>{reviewLead.name}</strong> · {reviewLead.phone}
            </span>
            <span className="text-slate-500">
              Completed {shortDate(completionDate(reviewLead))} · by {empName(reviewLead)}
            </span>
            {reviewLead.current_operator ? (
              <span className="text-slate-500">Operator: {reviewLead.current_operator}</span>
            ) : null}
            {reviewLead.matching_number ? (
              <span className="text-slate-500">Matching No: {reviewLead.matching_number}</span>
            ) : null}
          </CardContent>
        </Card>

        {lastSaved ? (
          <Card className="border-green-200 bg-green-50/60 dark:border-green-800 dark:bg-green-950/20 py-0 gap-0">
            <CardContent className="px-3 py-2.5 space-y-2 text-sm">
              <p className="flex items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
                <span>Saved: <strong>{lastSaved}</strong></span>
              </p>
              <p className="text-slate-500">
                This lead has left the gate. If the customer took another number, add it now with the same details — a new number is best. The same number on the same date is a hard stop; on another date it needs admin confirmation.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => { setLastSaved(null); setFormKey((k) => k + 1); }}
                >
                  Add another number for this customer
                </Button>
                {lastSavedId && (
                  <Button
                    variant="outline"
                    disabled={!!undoingId}
                    className="gap-1.5 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400"
                    onClick={async () => {
                      await handleUndo(lastSavedId, lastSaved || 'this sale');
                      setReviewLead(null); setLastSaved(null); setLastSavedId(null); setAnotherPrefill(null);
                    }}
                  >
                    <Undo2 className="h-4 w-4" /> Undo approval
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => { setReviewLead(null); setLastSaved(null); setLastSavedId(null); setAnotherPrefill(null); fetchGate(); }}
                >
                  Back to Pending list
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <>
            <SalesRecordForm
              key={formKey}
              employees={employees as SalesFormEmp[]}
              initial={reviewInitial}
              submitLabel="Approve & Add to Sales"
              saving={saving}
              onSubmit={handleApprove}
              onCancel={() => { setReviewLead(null); setAnotherPrefill(null); }}
              cardTitle={anotherPrefill ? 'Add another number — same customer (a new number is best)' : 'Sale details'}
            />
            <p className="text-[11px] text-slate-400">
              Leave Final Remarks blank for a Confirm sale. Type “Pending” in Final Remarks if something is still awaited — the sale stays Pending in Sales until the admin confirms it there.
            </p>
          </>
        )}
      </div>
    );
  }

  // ── List view ────────────────────────────────────────────────────
  return (
    <div className="space-y-2 max-w-4xl">
      <SalesPageHeader
        title="Pending Sales"
        subtitle="Completed leads waiting for admin review — approve one to add it to Sales. Pending sales are confirmed from the Sales tab, never here."
      />
      <SalesTabs />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Search customer name or phone…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 text-sm"
          />
        </div>
        <span className="text-xs font-semibold text-slate-500">
          {loading ? 'Loading…' : `${leads.length} awaiting review on this page`}
        </span>
      </div>

      {approvedToday.length > 0 && (
        <div className="rounded-xl border border-green-200 bg-green-50/60 px-3 py-2 dark:border-green-800 dark:bg-green-950/20">
          <p className="mb-1 text-xs font-bold uppercase tracking-wide text-green-700 dark:text-green-400">
            Approved today ({approvedToday.length}) — Undo available today only
          </p>
          <div className="divide-y divide-green-100 dark:divide-green-900/50">
            {approvedToday.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
                <span className="font-medium">{a.customer_name || '—'}</span>
                <span className="tabular-nums text-slate-500">{a.customer_phone || ''}</span>
                <span className="text-xs text-slate-500">{a.employee_name || ''} · {a.activation_type || ''}</span>
                <Button size="sm" variant="outline" disabled={!!undoingId}
                  className="ml-auto h-7 gap-1 border-red-300 px-2.5 text-xs text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400"
                  onClick={() => handleUndo(a.id, `${a.customer_name || 'customer'} (${a.customer_phone || ''})`)}>
                  <Undo2 className="h-3.5 w-3.5" /> Undo
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <Card className="border border-slate-200 dark:border-slate-800 shadow-none">
          <CardContent className="p-6 text-sm text-slate-400">Loading completed leads…</CardContent>
        </Card>
      ) : leads.length === 0 ? (
        <Card className="border border-slate-200 dark:border-slate-800 shadow-none">
          <CardContent className="p-6 text-center">
            <UserCheck className="h-6 w-6 mx-auto text-slate-300 mb-2" />
            <p className="text-sm font-semibold">No completed leads awaiting review</p>
            <p className="text-xs text-slate-400 mt-1">
              When a lead is completed from the Calling page, it appears here for admin review.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-1.5">
          {leads.map((lead) => (
            <Card key={lead.id} className="border border-slate-200 dark:border-slate-800 shadow-none py-0 gap-0">
              <CardContent className="px-3 py-2 flex flex-wrap items-center gap-x-5 gap-y-1">
                <div className="min-w-[180px] flex-1">
                  <p className="text-[13px] font-medium leading-tight text-slate-800 dark:text-slate-100">{lead.name}</p>
                  <p className="text-[11px] leading-tight text-slate-400 tabular-nums">{lead.phone}</p>
                </div>
                <div className="text-xs text-slate-500">
                  <p>Completed {shortDate(completionDate(lead))}</p>
                  <p>by {empName(lead)}</p>
                </div>
                {lead.current_operator ? (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {lead.current_operator}
                  </span>
                ) : null}
                {lead.notes ? (
                  <p className="text-xs text-slate-500 max-w-[220px] truncate" title={lead.notes}>
                    {lead.notes}
                  </p>
                ) : null}
                <Button size="sm" onClick={() => openReview(lead)}>
                  Review & Add
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center gap-2 justify-center pt-1">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-xs text-slate-500">Page {page} of {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
};

export default SalesPendingPage;
