import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { supabase } from '@/lib/supabase';
import { supabaseSales, isSalesConfigured, sheetRowToExpenseCredit } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, FileUp, ListChecks, Eye, Check, Search, PlusCircle, Undo2 } from 'lucide-react';
import {
  SalesPageHeader, SalesNotConfigured, SalesTabs, StepIndicator,
  ActivationBadge, MoneyCell, formatSaleDate, formatSaleDateShort,
  salesTableCls,
} from '@/components/sales/SalesUi';
import SalesEntryPage from './SalesEntryPage';

/* ─────────────────────────────────────────────────────────────
   Admin — Upload Sales (2nd Supabase project: HR + Sales)
   File: src/pages/Admin/SalesUploadPage.tsx
   Admin-only (route is ProtectedRoute allowedRoles=['admin']).

   Flow for old month-wise Google Sheet data ("All_Sales_Data",
   one tab per month, Table1_12, cols A-J):
     Date | Employee | Closed By | CustomerName | CustomerNo |
     ActivationType | Remarks | Final Remarks | the sheet's
     visit-charge column (it maps to Expense here) | the
     visit-charge remarks column (maps to Expense Remarks).
     Credit comes from the sheet's Credit column when the file
     has one (map it in Step 2 — "Credit — Collected (₹)"); if
     the file has no Credit column, every uploaded row gets
     credit = 0 (see sheetRowToExpenseCredit in
     src/lib/supabaseSales.ts) and it is entered later in
     Add Sale / Edit. Rows with a blank customer name or a
     phone that isn't exactly 10 digits are skipped, like
     unmatched employees — the phone is stored digits-only,
     the same as Add Sale.
     1. Export ONE month tab to .xlsx / .csv (one month at a time)
     2. Pick that month (YYYY-MM) + the sheet/tab name
     3. Choose the file — parsed in the browser with xlsx
     4. Map each detected header to a sales_records field
        (unmapped columns are kept verbatim in `raw` JSONB)
     5. Preview the first 10 mapped rows
     6. Resolve employee NAME (the sheet has NO code/email
        column, so matching is name-only) to a user_profiles
        UUID — case-insensitive full-name match, with the
        aliases "Manisha 1" = Manisha Josrotia (EMP5556) and
        "Manisha 2" = Manisha2 (EMP5510), plus "Naveen" =
        Naveen Vashisht, and first-name match when it is
        unambiguous. Unmatched rows are listed as SKIPPED and
        never guessed. "Closed By" is stored as a plain name
        string — it is NOT resolved to a user id.
        Each row's month is derived from ITS OWN sale_date
        (YYYY-MM), not from the picker month — the picker is
        only the default/source label, and rows whose month
        differs are flagged in the preview.
     7. Insert in batches. Duplicate rule (Ricky, corrected
        2026-12-18): same phone + SAME date (in system or repeated
        in file) = hard skip, never uploaded. Same phone on a
        DIFFERENT date = warning row — uploads only if the admin
        ticks the confirmation checkbox in the preview, otherwise
        skipped. Bulk upload sends NO notification to anyone.
     8. A row is written to sales_uploads with the counts.

   Employee resolution uses user_profiles from the CALLING
   project — the link is always the UUID, never the name.
   Date is DD/MM/YYYY in the sheet. Expense and Credit are
   ALWAYS >= 0 (Dr/Cr are separate — NO negative amounts in
   Sales): a -100 in an old sheet becomes Expense 100 on
   upload (see sheetRowToExpenseCredit in supabaseSales.ts).
   ───────────────────────────────────────────────────────────── */

type FieldKey =
  | 'sale_date' | 'employee_name' | 'closed_by' | 'customer_name'
  | 'customer_phone' | 'activation_type' | 'remarks' | 'final_remarks'
  | 'expense' | 'credit' | 'revenue_remarks' | 'ignore';

const FIELD_OPTIONS: Array<{ value: FieldKey; label: string }> = [
  { value: 'ignore', label: '— Ignore this column —' },
  { value: 'sale_date', label: 'Date (DD/MM/YYYY)' },
  { value: 'employee_name', label: 'Employee' },
  { value: 'closed_by', label: 'Closed By' },
  { value: 'customer_name', label: 'CustomerName' },
  { value: 'customer_phone', label: 'CustomerNo (phone)' },
  { value: 'activation_type', label: 'ActivationType (MNP / New / P2P)' },
  { value: 'remarks', label: 'Remarks' },
  { value: 'final_remarks', label: 'Final Remarks' },
  { value: 'expense', label: 'Expense — Visit charge (₹, always 0 or more; -100 → 100)' },
  { value: 'credit', label: 'Credit — Collected (₹, always 0 or more)' },
  { value: 'revenue_remarks', label: 'Expense Remarks' },
];

/** Guess a mapping from a header's text, so the admin usually only fixes a few.
    Exact sheet headers (All_Sales_Data, Table1_12) are matched first:
    Date | Employee | Closed By | CustomerName | CustomerNo |
    ActivationType | Remarks | Final Remarks | the visit-charge
    column | the visit-charge remarks column. "Final Remarks" is
    checked before "Remarks", and the remarks column before the
    amount column. The sheet's visit-charge column maps to Expense;
    the sheet's Credit column (when present) maps to Credit. */
const guessField = (header: string): FieldKey => {
  const h = header.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (h === 'date' || h === 'saledate') return 'sale_date';
  if (h === 'employee') return 'employee_name';
  if (h === 'closedby') return 'closed_by';
  if (h === 'customername') return 'customer_name';
  if (h === 'customerno' || h === 'customerphone' || h === 'customerphonenumber') return 'customer_phone';
  if (h === 'activationtype') return 'activation_type';
  if (h === 'finalremarks') return 'final_remarks';
  if (h === 'remarks') return 'remarks';
  if (h === 'revenueremakrs' || h === 'revenueremarks') return 'revenue_remarks';
  if (h === 'credit' || h === 'creditcollected' || h === 'collected' || h === 'creditamount' || h === 'amountcollected') return 'credit';
  if (h === 'revenue') return 'expense'; // sheet's visit-charge column -> Expense
  // Fallbacks for differently-worded exports of the same sheet.
  if (/date/.test(h)) return 'sale_date';
  if (/closedby/.test(h)) return 'closed_by';
  if (/employee/.test(h)) return 'employee_name';
  if (/customername|custname/.test(h)) return 'customer_name';
  if (/phone|mobile|contact|number/.test(h)) return 'customer_phone';
  if (/activation/.test(h)) return 'activation_type';
  if (/final/.test(h)) return 'final_remarks';
  if (/credit|collected/.test(h)) return 'credit';
  if (/remark/.test(h)) return 'remarks';
  if (/revenue/.test(h)) return 'expense'; // sheet's visit-charge column -> Expense
  return 'ignore';
};

/** Parse a sheet date: Excel serial, DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD. */
const parseDate = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // Excel serial date (days since 1899-12-30)
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

interface Emp { id: string; name: string; employee_code: string | null; role: string; is_active?: boolean | null; }

interface PreviewRow {
  /** Row number as seen in the sheet (header = row 1, first data row = 2). */
  rowNumber: number;
  sale_date: string | null;
  month: string; // derived from this row's own sale_date, never the picker
  monthMismatch: boolean; // row month differs from the picked month
  employee_id: string | null;
  employee_name: string;
  employee_code: string;
  closed_by: string;
  customer_name: string;
  customer_phone: string;
  activation_type: string;
  remarks: string;
  final_remarks: string;
  expense: number; // visit charge — from the sheet's visit-charge column
  credit: number; // amount collected — from the sheet's Credit column when mapped, else 0
  expenseConverted: boolean; // a negative Expense in the sheet was converted to positive
  creditConverted: boolean; // a negative Credit in the sheet was converted to positive
  revenue_remarks: string; // shown as "Expense Remarks"; DB column name unchanged
  raw: Record<string, unknown>;
  skipNote?: string;
  /** Existing sales with this phone (any date), for the duplicate
      warning. All matches are listed in the preview pill. */
  duplicates?: Array<{ customer_name: string | null; sale_date: string; employee_name: string | null; activation_type: string | null }>;
  /** 'same-date' = hard skip (skipNote set, never uploads).
      'other-date' = warning row, uploads only with the admin
      confirmation checkbox ticked. Undefined = not a duplicate. */
  duplicateKind?: 'same-date' | 'other-date';
}

const SalesUploadPage: React.FC = () => {
  const { user } = useAuth();
  // Two modes inside this one tab (Ricky, 28 Dec 2026): adding a
  // single sale lives HERE now — there is no separate Add Sale
  // tab. ?mode=single opens the single-sale form directly (the
  // old /admin/sales/entry route redirects to it); no param =
  // bulk file upload, as before.
  const [searchParams, setSearchParams] = useSearchParams();
  const mode: 'single' | 'bulk' = searchParams.get('mode') === 'single' ? 'single' : 'bulk';
  const setMode = (m: 'single' | 'bulk') =>
    setSearchParams(m === 'single' ? { mode: 'single' } : {}, { replace: true });
  const modeSwitch = (
    <div role="tablist" aria-label="Add sale or upload file"
      className="flex gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 w-full sm:w-fit">
      {([
        { key: 'single', label: 'Add Single Sale', icon: PlusCircle },
        { key: 'bulk', label: 'Upload File (Bulk)', icon: FileUp },
      ] as const).map(({ key, label, icon: Icon }) => (
        <button key={key} type="button" role="tab" aria-selected={mode === key}
          onClick={() => setMode(key)}
          className={`flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-md text-[13px] font-medium whitespace-nowrap flex-1 sm:flex-none transition-colors ${mode === key
            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
            : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'}`}>
          <Icon className="h-4 w-4 shrink-0" /> {label}
        </button>
      ))}
    </div>
  );
  const [employees, setEmployees] = useState<Emp[]>([]);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [sourceSheet, setSourceSheet] = useState('');
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [mapping, setMapping] = useState<Record<string, FieldKey>>({});
  const [uploading, setUploading] = useState(false);
  const [sheetNames, setSheetNames] = useState<string[]>([]); // all tabs in the file
  const [result, setResult] = useState<{ inserted: number; skipped: number; duplicates: number; hardDuplicates: number; otherDateSkipped: number; otherDateInserted: number; total: number; batchId: string } | null>(null);
  // Last bulk upload that can still be undone (batch stamped in
  // raw.upload_batch on every inserted row).
  const [lastBatch, setLastBatch] = useState<{ batchId: string; count: number; fileName: string | null; at: string | null } | null>(null);
  const [undoingBatch, setUndoingBatch] = useState(false);
  // Admin confirmation for different-date duplicate rows (Ricky,
  // corrected 2026-12-18): ticked = those rows upload, unticked =
  // they are skipped. Same-date duplicates never upload either way.
  const [allowDuplicateOtherDate, setAllowDuplicateOtherDate] = useState(false);
  // Search inside the preview table (customer / employee / phone / Closed By / activation / remarks).
  const [previewSearch, setPreviewSearch] = useState('');
  // ── Duplicate rule (Ricky, corrected 2026-12-18) — existing
  // sales for the preview. Map: "<10-digit phone>" -> ALL existing
  // rows with that phone. Same phone + same date (system or file
  // repeat) = hard skip; same phone, different date = warning row
  // needing the admin confirmation checkbox. Only phones actually
  // IN THE FILE are looked up (batched .in('customer_phone', …)).
  // handleUpload re-checks before inserting, so a failed preview
  // lookup can never let a same-date duplicate through.
  const [existingByPhone, setExistingByPhone] = useState<Map<string, Array<{ customer_name: string | null; sale_date: string; employee_name: string | null; activation_type: string | null }>>>(new Map());
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  useEffect(() => {
    if (rows.length === 0) { setExistingByPhone(new Map()); setCheckingDuplicates(false); return; }
    let cancelled = false;
    (async () => {
      setCheckingDuplicates(true);
      try {
        const get = (row: Record<string, unknown>, field: FieldKey): unknown => {
          const header = headers.find((h) => mapping[h] === field);
          return header === undefined ? '' : row[header];
        };
        const phones = new Set<string>();
        rows.forEach((row) => {
          const ph = String(get(row, 'customer_phone') ?? '').replace(/\D/g, '');
          if (ph.length === 10) phones.add(ph);
        });
        const map = new Map<string, Array<{ customer_name: string | null; sale_date: string; employee_name: string | null; activation_type: string | null }>>();
        const phoneList = [...phones];
        for (let i = 0; i < phoneList.length; i += 200) {
          const chunk = phoneList.slice(i, i + 200);
          const { data, error } = await supabaseSales
            .from('sales_records')
            .select('customer_phone,customer_name,sale_date,employee_name,activation_type')
            .in('customer_phone', chunk);
          if (error) throw error;
          (data || []).forEach((r: any) => {
            const ph = String(r.customer_phone || '').replace(/\D/g, '');
            if (!ph) return;
            const list = map.get(ph) || [];
            list.push({ customer_name: r.customer_name ?? null, sale_date: r.sale_date, employee_name: r.employee_name ?? null, activation_type: r.activation_type ?? null });
            map.set(ph, list);
          });
        }
        if (!cancelled) setExistingByPhone(map);
      } catch {
        // Preview warning is best-effort — handleUpload re-checks
        // and enforces the duplicate rule even if this lookup failed.
      } finally {
        if (!cancelled) setCheckingDuplicates(false);
      }
    })();
    return () => { cancelled = true; };
  }, [rows, headers, mapping]);

  useEffect(() => {
    (async () => {
      // All profiles, active AND inactive — a Disabled employee (e.g.
      // Tara) still has Nov rows in the sheet; those must upload, not
      // skip as "Employee not found". Read-only lookup; nobody is
      // reactivated here.
      const { data } = await supabase
        .from('user_profiles')
        .select('id,name,employee_code,role,is_active')
        .in('role', ['employee', 'field_boy']);
      setEmployees((data as Emp[]) || []);
    })();
  }, []);

  // Name-only resolution (the sheet has no code/email column).
  // Full name first; then explicit aliases; then first name
  // only when it is unambiguous (Manisha is ambiguous — the
  // sheet's "Manisha 1" / "Manisha 2" are resolved by alias,
  // never by first name alone).
  const empByName = useMemo(() => {
    const m = new Map<string, Emp>();
    const firstNameCount = new Map<string, number>();
    employees.forEach((e) => {
      const first = e.name.trim().split(/\s+/)[0]?.toLowerCase();
      if (first) firstNameCount.set(first, (firstNameCount.get(first) || 0) + 1);
    });
    employees.forEach((e) => {
      const full = e.name.trim().toLowerCase();
      m.set(full, e);
      m.set(full.replace(/\s+/g, ''), e); // e.g. "manisha1"
      if (e.employee_code === 'EMP5556') { m.set('manisha 1', e); m.set('manisha1', e); } // Manisha Josrotia
      if (e.employee_code === 'EMP5510') { m.set('manisha 2', e); m.set('manisha2', e); } // Manisha2
      if (full === 'naveen vashisht') { m.set('naveen', e); } // Naveen = Naveen Vashisht, field boy
      const first = e.name.trim().split(/\s+/)[0]?.toLowerCase();
      if (first && firstNameCount.get(first) === 1 && !m.has(first)) m.set(first, e);
    });
    return m;
  }, [employees]);

  const handleFile = async (file: File) => {
    setResult(null);
    setAllowDuplicateOtherDate(false); // fresh file = fresh admin confirmation
    setFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      setSheetNames(wb.SheetNames || []);
      if ((wb.SheetNames || []).length > 1) {
        toast.warning(`File has ${(wb.SheetNames || []).length} tabs — only the first tab ("${wb.SheetNames[0]}") will be imported. Upload the other tabs (${(wb.SheetNames || []).slice(1).join(', ')}) separately.`);
      }
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true });
      if (aoa.length < 2) { toast.error('File has no data rows'); return; }
      const hdrs = (aoa[0] as unknown[]).map((h, i) => String(h || '').trim() || `Column ${i + 1}`);
      const dataRows = aoa.slice(1)
        .filter((r) => (r as unknown[]).some((c) => String(c ?? '').trim() !== ''))
        .map((r) => {
          const obj: Record<string, unknown> = {};
          hdrs.forEach((h, i) => { obj[h] = (r as unknown[])[i] ?? ''; });
          return obj;
        });
      setHeaders(hdrs);
      setRows(dataRows);
      const initial: Record<string, FieldKey> = {};
      hdrs.forEach((h) => { initial[h] = guessField(h); });
      setMapping(initial);
      if (!sourceSheet) setSourceSheet(wb.SheetNames[0] || '');
      toast.success(`${dataRows.length} rows found in ${file.name}`);
    } catch (e: any) {
      toast.error('Could not read file: ' + e.message);
    }
  };

  const preview: PreviewRow[] = useMemo(() => {
    if (rows.length === 0) return [];
    // Phones/dates claimed by earlier candidate rows in this file —
    // a later row repeating phone+same date is a hard skip, phone
    // on a different date is a warning row (admin confirmation).
    const seenInFile = new Map<string, Set<string>>();
    return rows.map((row, rowIndex) => {
      const get = (field: FieldKey): unknown => {
        const header = headers.find((h) => mapping[h] === field);
        return header === undefined ? '' : row[header];
      };
      const raw: Record<string, unknown> = {};
      headers.forEach((h) => { if (mapping[h] === 'ignore') raw[h] = row[h]; });

      const saleDate = parseDate(get('sale_date')) || `${month}-01`;
      const empName = String(get('employee_name') ?? '').trim();
      const emp = (empName && empByName.get(empName.toLowerCase())) || null;

      let skipNote: string | undefined;
      if (!emp) skipNote = empName ? `Employee not found: ${empName}` : 'No employee name in row';
      else if (!parseDate(get('sale_date'))) skipNote = 'Sale date not recognised (expected DD/MM/YYYY)';

      const activation = String(get('activation_type') ?? '').trim();
      const activationNorm = activation.toUpperCase() === 'MNP' ? 'MNP'
        : activation.toLowerCase() === 'new' ? 'New'
        : activation.toUpperCase() === 'P2P' ? 'P2P' : activation;
      if (!skipNote && activation && activationNorm !== 'MNP' && activationNorm !== 'New' && activationNorm !== 'P2P') {
        skipNote = `ActivationType not recognised: ${activation}`;
      }

      // ── C-S6: same rule as the Add Sale form (SalesRecordForm) —
      // a sale needs a customer name and a 10-digit phone. The
      // phone is normalised to digits only (spaces / dashes /
      // country-code formatting stripped), so "98765 43210"
      // uploads as 9876543210, matching what Add Sale stores —
      // which also keeps the duplicate guard below comparing
      // like with like. Blank name / bad phone rows are skipped,
      // never guessed, like the other skip reasons above.
      const customerName = String(get('customer_name') ?? '').trim();
      const phoneDigits = String(get('customer_phone') ?? '').replace(/\D/g, '');
      if (!skipNote && !customerName) skipNote = 'Customer name is blank';
      else if (!skipNote && phoneDigits.length !== 10) {
        skipNote = phoneDigits.length === 0
          ? 'Customer phone is blank'
          : `Customer phone must be 10 digits (found ${phoneDigits.length})`;
      }

      const rowMonth = saleDate.slice(0, 7);
      // Duplicate rule: same phone + SAME date (system or earlier
      // file row) = hard skip. Same phone, different date = warning
      // row (duplicateKind 'other-date', no skipNote) — uploads only
      // if the admin confirmation checkbox is ticked.
      const duplicates = phoneDigits.length === 10
        ? existingByPhone.get(phoneDigits)
        : undefined;
      let duplicateKind: PreviewRow['duplicateKind'];
      if (!skipNote && phoneDigits.length === 10) {
        const seenDates = seenInFile.get(phoneDigits);
        const sameDate = duplicates?.some((d) => d.sale_date === saleDate) || seenDates?.has(saleDate);
        const otherDate = duplicates?.some((d) => d.sale_date !== saleDate) || (!!seenDates && seenDates.size > 0);
        if (sameDate) {
          duplicateKind = 'same-date';
          skipNote = duplicates?.some((d) => d.sale_date === saleDate)
            ? 'Duplicate number — already in the system on the same date (hard stop)'
            : 'Duplicate number — repeated in the file on the same date (hard stop)';
        } else if (otherDate) {
          duplicateKind = 'other-date';
        }
        // Candidate rows (incl. other-date warnings) claim their
        // phone+date for later within-file classification.
        if (duplicateKind !== 'same-date') {
          const dates = seenInFile.get(phoneDigits) || new Set<string>();
          dates.add(saleDate);
          seenInFile.set(phoneDigits, dates);
        }
      }
      return {
        rowNumber: rowIndex + 2, // sheet row (header is row 1)
        sale_date: saleDate,
        month: rowMonth,
        monthMismatch: rowMonth !== month,
        employee_id: emp ? emp.id : null,
        employee_name: emp ? emp.name : empName,
        employee_code: emp ? (emp.employee_code || '') : '',
        closed_by: String(get('closed_by') ?? '').trim(),
        customer_name: customerName,
        customer_phone: phoneDigits, // normalised to 10 digits (C-S6)
        activation_type: activationNorm,
        remarks: String(get('remarks') ?? '').trim(),
        final_remarks: String(get('final_remarks') ?? '').trim(),
        duplicates,
        duplicateKind,
        // Sheet visit-charge column -> Expense, sheet Credit column
        // -> Credit (0 when the file has no Credit column — see
        // sheetRowToExpenseCredit). NO negative amounts in Sales:
        // an old sheet's -100 becomes Expense 100 (Dr/Cr are
        // separate), flagged below.
        ...sheetRowToExpenseCredit(get('expense'), get('credit')),
        expenseConverted: parseFloat(String(get('expense') ?? '').replace(/[₹,\s]/g, '')) < 0,
        creditConverted: parseFloat(String(get('credit') ?? '').replace(/[₹,\s]/g, '')) < 0,
        revenue_remarks: String(get('revenue_remarks') ?? '').trim(),
        raw,
        skipNote,
      };
    });
  }, [rows, headers, mapping, month, empByName, existingByPhone]);

  const previewCounts = useMemo(() => {
    const hardDuplicates = preview.filter((r) => r.duplicateKind === 'same-date').length;
    const otherDateDuplicates = preview.filter((r) => r.duplicateKind === 'other-date' && !r.skipNote).length;
    // Other-date duplicate rows count as "will insert" only when the
    // admin has ticked the confirmation checkbox.
    const ok = preview.filter((r) => !r.skipNote && (r.duplicateKind !== 'other-date' || allowDuplicateOtherDate)).length;
    return {
      ok,
      skipped: preview.length - ok,
      duplicates: hardDuplicates + otherDateDuplicates,
      hardDuplicates,
      otherDateDuplicates,
    };
  }, [preview, allowDuplicateOtherDate]);

  // Every row that will NOT upload, with its exact reason — shown as
  // its own list under the summary so the admin can see why each row
  // is skipped before uploading (the preview table only shows the
  // first 10 rows, so skipped rows beyond that were invisible).
  // Other-date duplicates are listed only while the admin
  // confirmation checkbox is unticked; ticking it removes them here.
  const skippedRows = useMemo(() => preview
    .filter((r) => r.skipNote || (r.duplicateKind === 'other-date' && !allowDuplicateOtherDate))
    .map((r) => ({
      row: r,
      reason: r.skipNote
        ? r.skipNote + (r.duplicates?.length
          ? `: ${r.duplicates.map((d) => `${d.customer_name || '—'}, ${d.sale_date}, ${d.employee_name || 'Unknown'}, ${d.activation_type || '—'}`).join(' ; ')}`
          : '')
        : `Duplicate number — already present on another date${r.duplicates?.length
          ? `: ${r.duplicates.map((d) => `${d.customer_name || '—'}, ${d.sale_date}, ${d.employee_name || 'Unknown'}, ${d.activation_type || '—'}`).join(' ; ')}`
          : ' (repeated in file)'} — it will upload only if admin confirmation is ticked`,
    })), [preview, allowDuplicateOtherDate]);

  // True when a sheet column is mapped to Credit — only then does
  // the preview show real Credit values; otherwise every row gets
  // Credit 0 (old files without a Credit column keep working).
  const hasCreditColumn = useMemo(
    () => headers.some((h) => mapping[h] === 'credit'),
    [headers, mapping],
  );

  // Preview rows matching the preview search (first 10 shown).
  const filteredPreview = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    if (!q) return preview;
    return preview.filter((r) =>
      `${r.customer_name} ${r.customer_phone} ${r.employee_name} ${r.employee_code} ${r.closed_by} ${r.activation_type} ${r.remarks} ${r.final_remarks} ${r.revenue_remarks}`.toLowerCase().includes(q));
  }, [preview, previewSearch]);

  const handleUpload = async () => {
    if (!isSalesConfigured) { toast.error('Sales project is not configured yet'); return; }
    if (preview.length === 0) { toast.error('Choose a file first'); return; }
    setUploading(true);
    setResult(null);
    try {
      // ── Duplicate rule re-checked at upload time (never trust
      // preview state alone): same phone + SAME date (system or
      // earlier file row) = hard skip; same phone, different date =
      // insert only if the admin confirmation checkbox is ticked,
      // otherwise skip. Only phones in this file are looked up
      // (batched .in()), never the whole table. The old exact key
      // (employee+date+phone+expense) is a subset of same-date. ──
      const candidatePhones = [...new Set(preview.map((r) => r.customer_phone).filter((ph) => ph.length === 10))];
      const existingDatesByPhone = new Map<string, Set<string>>();
      const existing = new Set<string>();
      for (let i = 0; i < candidatePhones.length; i += 200) {
        const chunk = candidatePhones.slice(i, i + 200);
        const { data, error } = await supabaseSales
          .from('sales_records')
          .select('employee_id,sale_date,customer_phone,expense')
          .in('customer_phone', chunk);
        if (error) throw error;
        (data || []).forEach((r: any) => {
          const ph = String(r.customer_phone || '').replace(/\D/g, '');
          if (ph && r.sale_date) {
            const dates = existingDatesByPhone.get(ph) || new Set<string>();
            dates.add(r.sale_date);
            existingDatesByPhone.set(ph, dates);
          }
          existing.add(`${r.employee_id}|${r.sale_date}|${r.customer_phone || ''}|${Number(r.expense) || 0}`);
        });
      }

      const toInsert: any[] = [];
      let skipped = 0;
      let hardDuplicateCount = 0;
      let otherDateSkipped = 0;
      let otherDateInserted = 0;
      const duplicateExamples: string[] = [];
      const seenInFile = new Map<string, Set<string>>();
      const noteExample = (phone: string) => {
        if (duplicateExamples.length < 5 && !duplicateExamples.includes(phone)) duplicateExamples.push(phone);
      };
      preview.forEach((r) => {
        // Non-duplicate skip reasons (employee/date/phone…) stay skipped.
        // Duplicate skipNotes are re-evaluated fresh below.
        if (r.skipNote && !r.skipNote.startsWith('Duplicate number')) { skipped += 1; return; }
        const sysDates = existingDatesByPhone.get(r.customer_phone);
        const seenDates = seenInFile.get(r.customer_phone);
        const sameDate = !!sysDates?.has(r.sale_date || '') || !!seenDates?.has(r.sale_date || '');
        const otherDate = (!!sysDates && sysDates.size > 0) || (!!seenDates && seenDates.size > 0);
        const key = `${r.employee_id}|${r.sale_date}|${r.customer_phone}|${r.expense}`;
        if (sameDate || existing.has(key)) {
          skipped += 1; hardDuplicateCount += 1; noteExample(r.customer_phone); return;
        }
        if (otherDate && !allowDuplicateOtherDate) {
          skipped += 1; otherDateSkipped += 1; noteExample(r.customer_phone);
          // Still claim phone+date so later repeats classify the
          // same way as the preview showed.
          const dates = seenInFile.get(r.customer_phone) || new Set<string>();
          if (r.sale_date) dates.add(r.sale_date);
          seenInFile.set(r.customer_phone, dates);
          return;
        }
        if (otherDate) otherDateInserted += 1;
        existing.add(key);
        const dates = seenInFile.get(r.customer_phone) || new Set<string>();
        if (r.sale_date) dates.add(r.sale_date);
        seenInFile.set(r.customer_phone, dates);
        toInsert.push({
          sale_date: r.sale_date,
          month: r.month, // this row's own month, from its sale_date
          employee_id: r.employee_id,
          employee_name: r.employee_name || null,
          employee_code: r.employee_code || null,
          role: employees.find((e) => e.id === r.employee_id)?.role || null,
          closed_by: r.closed_by || null,
          customer_name: r.customer_name || null,
          customer_phone: r.customer_phone || null,
          activation_type: r.activation_type || null,
          remarks: r.remarks || null,
          final_remarks: r.final_remarks || null,
          expense: r.expense,
          credit: r.credit, // from the sheet's Credit column when mapped, else 0
          revenue: r.expense, // legacy column kept for old rows — never shown in the UI
          revenue_remarks: r.revenue_remarks || null,
          source_sheet: sourceSheet || null,
          source_file: fileName || null,
          raw: r.raw,
        });
      });

      // One batch id for the whole file — Undo deletes exactly
      // these rows, nothing else (Ricky, 29 Dec 2026).
      const batchId = (crypto as any).randomUUID
        ? crypto.randomUUID()
        : `batch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      toInsert.forEach((row: any) => {
        row.raw = { ...(row.raw || {}), upload_batch: batchId };
      });
      let inserted = 0;
      for (let i = 0; i < toInsert.length; i += 100) {
        const batch = toInsert.slice(i, i + 100);
        const { error } = await supabaseSales.from('sales_records').insert(batch);
        if (error) throw error;
        inserted += batch.length;
      }

      await supabaseSales.from('sales_uploads').insert({
        month,
        source_sheet: sourceSheet || null,
        file_name: fileName || null,
        rows_total: preview.length,
        rows_inserted: inserted,
        rows_skipped: skipped,
        uploaded_by: user?.id || null,
      });

      const duplicateCount = hardDuplicateCount + otherDateSkipped;
      setResult({ inserted, skipped, duplicates: duplicateCount, hardDuplicates: hardDuplicateCount, otherDateSkipped, otherDateInserted, total: preview.length, batchId });
      setLastBatch({ batchId, count: inserted, fileName: fileName || null, at: new Date().toISOString() });
      // This toast is only for the uploader himself — a bulk upload
      // sends NO notification to anyone else.
      toast.success(`Uploaded: ${inserted} inserted, ${skipped} skipped (bulk upload — no notification was sent to anyone)`);
      if (hardDuplicateCount > 0) {
        toast.warning(`⚠ ${hardDuplicateCount} duplicate numbers skipped — already present on the same date (hard stop)${duplicateExamples.length ? `: ${duplicateExamples.join(', ')}` : ''}`);
      }
      if (otherDateSkipped > 0) {
        toast.warning(`⚠ ${otherDateSkipped} duplicate numbers (already present on another date) skipped — admin confirmation was not ticked${duplicateExamples.length ? `: ${duplicateExamples.join(', ')}` : ''}`);
      }
      if (otherDateInserted > 0) {
        toast.info(`Admin confirmation se ${otherDateInserted} duplicate-number rows (another date) uploaded with admin confirmation`);
      }
    } catch (e: any) {
      toast.error('Upload failed: ' + e.message);
    } finally {
      setUploading(false);
    }
  };

  // Find the most recent bulk-upload batch (for Undo), even
  // after leaving and coming back to this page.
  const loadLastBatch = React.useCallback(async () => {
    if (!isSalesConfigured) return;
    const { data } = await supabaseSales
      .from('sales_records')
      .select('raw,source_file,created_at')
      .not('raw->>upload_batch', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1);
    const latest = (data as any[])?.[0];
    const batchId = latest?.raw?.upload_batch;
    if (!batchId) { setLastBatch(null); return; }
    const { count } = await supabaseSales
      .from('sales_records')
      .select('id', { count: 'exact', head: true })
      .eq('raw->>upload_batch', batchId);
    setLastBatch({
      batchId,
      count: count ?? 0,
      fileName: latest.source_file ?? null,
      at: latest.created_at ?? null,
    });
  }, []);

  useEffect(() => { loadLastBatch(); }, [loadLastBatch]);

  /** Undo a whole bulk upload: delete exactly that batch's rows. */
  const undoBatch = async (batchId: string, count: number) => {
    if (undoingBatch) return;
    if (!window.confirm(`Undo this bulk upload? All ${count} rows from this file will be deleted from Sales. This cannot be reversed.`)) return;
    setUndoingBatch(true);
    try {
      let deleted = 0;
      for (;;) {
        const { data, error } = await supabaseSales
          .from('sales_records')
          .select('id')
          .eq('raw->>upload_batch', batchId)
          .limit(500);
        if (error) throw error;
        const ids = ((data as any[]) ?? []).map((r) => r.id);
        if (ids.length === 0) break;
        const { error: delErr } = await supabaseSales
          .from('sales_records').delete().in('id', ids);
        if (delErr) throw delErr;
        deleted += ids.length;
        if (ids.length < 500) break;
      }
      toast.success(`Upload undone — ${deleted} rows removed from Sales`);
      setResult((r) => (r && r.batchId === batchId ? null : r));
      await loadLastBatch();
    } catch (e: any) {
      toast.error('Undo failed: ' + (e?.message || 'unknown error'));
    } finally {
      setUndoingBatch(false);
    }
  };

  // Header + tabs + mode switch must ALWAYS render, even when
  // the 2nd Supabase project is not configured yet. Only the
  // area below is replaced by the setup message.
  if (!isSalesConfigured) {
    return (
      <div className="space-y-2">
        <SalesPageHeader
          title="Upload Sales"
          subtitle="Add a single sale, or upload a month-wise file (.xlsx / .csv)."
        />
        <SalesTabs />
        {modeSwitch}
        <SalesNotConfigured title="Upload Sales" bare />
      </div>
    );
  }

  // Add Single Sale mode — the old Add Sale tab's form, inside
  // this tab. Saving, duplicate rules and notifications are
  // exactly as before (source_file 'manual-entry').
  if (mode === 'single') {
    return (
      <div className="space-y-2">
        <SalesPageHeader
          title="Upload Sales"
          subtitle="Add a single sale, or upload a month-wise file (.xlsx / .csv)."
        />
        <SalesTabs />
        {modeSwitch}
        <SalesEntryPage embedded />
      </div>
    );
  }

  // Upload flow step: 1 Choose file → 2 Map columns → 3 Preview → 4 Upload done.
  const currentStep = result ? 4 : preview.length > 0 ? 3 : headers.length > 0 ? 2 : 1;

  return (
    <div className="space-y-2">
      <SalesPageHeader
        title="Upload Sales"
        subtitle="Add a single sale, or upload a month-wise file (.xlsx / .csv) — one month at a time."
      />
      <SalesTabs />
      {modeSwitch}
      <StepIndicator current={currentStep} />

      {lastBatch && lastBatch.count > 0 && (!result || result.batchId !== lastBatch.batchId) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm dark:border-amber-800 dark:bg-amber-950/20">
          <span>
            Last bulk upload: <strong>{lastBatch.count} rows</strong>
            {lastBatch.fileName ? <> from <strong>{lastBatch.fileName}</strong></> : null}
            {lastBatch.at ? <span className="text-slate-500"> · {new Date(lastBatch.at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })}</span> : null}
          </span>
          <Button size="sm" variant="outline" disabled={undoingBatch}
            className="ml-auto h-8 gap-1.5 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400"
            onClick={() => undoBatch(lastBatch.batchId, lastBatch.count)}>
            <Undo2 className="h-4 w-4" /> {undoingBatch ? 'Undoing…' : 'Undo this upload'}
          </Button>
        </div>
      )}

      {/* Step 1 — month + sheet + file */}
      <Card className="py-0 gap-0">
        <CardHeader className="px-3 pt-2.5 pb-1.5">
          <CardTitle className="flex items-center gap-2 text-sm">
            <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-blue-600 text-white text-[11px] font-bold">1</span>
            <FileUp className="h-4 w-4" /> Choose file
            <span className="font-normal text-slate-400">— one month tab at a time</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-3 pb-3 pt-0 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Month (YYYY-MM) *</label>
              <Input type="month" value={month} onChange={(e) => { if (e.target.value) setMonth(e.target.value); }} />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">Source sheet name</label>
              <Input placeholder="e.g. Nov 2026" value={sourceSheet} onChange={(e) => setSourceSheet(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 mb-1 block">File (.xlsx / .csv) *</label>
              <label className="flex items-center gap-2 h-9 px-3 rounded-md border border-input cursor-pointer text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                <FileSpreadsheet className="h-4 w-4 text-green-600" />
                <span className="truncate">{fileName || 'Choose file…'}</span>
                <input type="file" accept=".xlsx,.xls,.csv" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }} />
              </label>
            </div>
          </div>
          {rows.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="inline-flex items-center px-2 py-1 rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 font-semibold">{rows.length} rows in file</span>
              <span className="inline-flex items-center px-2 py-1 rounded-full bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300 font-semibold">{previewCounts.ok} will be inserted</span>
              <span className="inline-flex items-center px-2 py-1 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 font-semibold">{previewCounts.skipped} will be skipped</span>
              {previewCounts.hardDuplicates > 0 && (
                <span className="inline-flex items-center px-2 py-1 rounded-full bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 font-semibold">⚠ {previewCounts.hardDuplicates} duplicate — same date, hard skip</span>
              )}
              {previewCounts.otherDateDuplicates > 0 && (
                <span className="inline-flex items-center px-2 py-1 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 font-semibold">⚠ {previewCounts.otherDateDuplicates} duplicate — another date, admin confirmation needed</span>
              )}
            </div>
          )}
          <p className="text-[11px] text-slate-400">
            Columns: Date | Employee | Closed By | CustomerName | CustomerNo | ActivationType | Remarks |
            Final Remarks | Expense (visit charge) | Credit (collected) | Expense Remarks. If the file has no
            Credit column, every uploaded row gets Credit 0; enter it later in Add Single Sale / Edit. Employees are matched by name
            ("Manisha 1" = Manisha Josrotia, "Manisha 2" = Manisha2) — unmatched rows are skipped,
            never guessed. "Closed By" is kept as a name only. For a single sale today, use{' '}
            <Link to="/admin/sales/upload?mode=single" className="text-blue-600 underline">Add Single Sale</Link> above.
          </p>
        </CardContent>
      </Card>

      {/* Step 2 — column mapping */}
      {headers.length > 0 && (
        <Card className="py-0 gap-0">
          <CardHeader className="px-3 pt-2.5 pb-1.5">
            <CardTitle className="flex items-center gap-2 text-sm">
              <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-blue-600 text-white text-[11px] font-bold">2</span>
              <ListChecks className="h-4 w-4" /> Map columns
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 space-y-2.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Each sheet header → one sales field. Columns set to "Ignore" are kept verbatim in the row's <code>raw</code> data, not lost.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {headers.map((h) => (
                <div key={h} className="flex items-center gap-2">
                  <span className="text-xs font-medium truncate flex-1" title={h}>{h}</span>
                  {(mapping[h] || 'ignore') !== 'ignore' && (
                    <Check className="h-3.5 w-3.5 text-green-600 shrink-0" />
                  )}
                  <select
                    value={mapping[h] || 'ignore'}
                    onChange={(e) => setMapping((p) => ({ ...p, [h]: e.target.value as FieldKey }))}
                    className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                  >
                    {FIELD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 3 — preview */}
      {preview.length > 0 && (
        <Card className="py-0 gap-0">
          <CardHeader className="px-3 pt-2.5 pb-1.5">
            <CardTitle className="flex items-center gap-2 text-sm">
              <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-blue-600 text-white text-[11px] font-bold">3</span>
              <Eye className="h-4 w-4" /> Preview — first 10 rows
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 space-y-2.5">
            <div className="relative max-w-sm">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
              <Input
                placeholder="Preview search — customer / employee / phone / Closed By…"
                value={previewSearch}
                onChange={(e) => setPreviewSearch(e.target.value)}
                className="h-9 pl-8 text-sm"
              />
            </div>
            {previewSearch.trim() && (
              <p className="text-xs text-slate-400">{filteredPreview.length} of {preview.length} rows match "{previewSearch}" (first 10 shown).</p>
            )}
            {sheetNames.length > 1 && (
              <p className="text-xs text-amber-600 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" />
                File has {sheetNames.length} tabs — only the first tab ("{sheetNames[0]}") is imported.
                Upload {sheetNames.slice(1).join(', ')} separately.
              </p>
            )}
            {!hasCreditColumn ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No Credit column in this file — every uploaded row gets Credit 0. Enter the collected amount later in Add Single Sale / Edit, or add a Credit column to the sheet and re-upload.
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Credit is read from the sheet's Credit column — rows with no value get Credit 0.
              </p>
            )}
            {preview.some((r) => (r.expenseConverted || r.creditConverted) && !r.skipNote) && (
              <p className="text-xs text-amber-600 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" />
                Negative values are not allowed — old sheet rows of −100 become Expense 100
                (and a negative Credit becomes positive the same way — Dr/Cr are separate, so there are no minus amounts).
              </p>
            )}
            {preview.some((r) => r.monthMismatch && !r.skipNote) && (
              <p className="text-xs text-amber-600 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" />
                Some rows have a different month than the picked month ({month}) — each row is saved
                under its own date's month. Check the dates before uploading.
              </p>
            )}
            {checkingDuplicates && (
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-full border-2 border-slate-300 border-t-blue-600 animate-spin" />
                Checking existing sales for duplicates…
              </p>
            )}
            {previewCounts.hardDuplicates > 0 && (
              <p className="text-xs font-semibold text-red-600 dark:text-red-400 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" />
                ⚠ {previewCounts.hardDuplicates} rows are duplicate numbers — already present on the same date (system or file). These rows will be hard SKIPPED and will not upload.
              </p>
            )}
            {previewCounts.otherDateDuplicates > 0 && (
              <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 p-3">
                <p className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  ⚠ {previewCounts.otherDateDuplicates} rows are duplicate numbers — this number already exists in the system on another date (or repeats in the file).
                </p>
                <label className="flex items-start gap-2 mt-2 text-xs font-semibold text-amber-800 dark:text-amber-300 cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={allowDuplicateOtherDate} onChange={(e) => setAllowDuplicateOtherDate(e.target.checked)} />
                  Admin confirmation — upload duplicate-number rows too
                </label>
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                  If ticked, these rows will upload; if not ticked, they will be skipped. Same-date duplicate rows are always skipped.
                </p>
              </div>
            )}
            {skippedRows.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50/60 dark:border-amber-700 dark:bg-amber-950/20 p-3 space-y-2">
                <p className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Skipped rows — {skippedRows.length} rows will not upload, reason for each row:
                </p>
                <div className="overflow-x-auto max-h-[40vh] overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900">
                  <table className={salesTableCls}>
                    <thead className="sticky top-0 z-10">
                      <tr className="text-left text-slate-500 dark:text-slate-400 border-b bg-slate-50 dark:bg-slate-900">
                        <th className="py-2 px-2">Row</th><th className="py-2 px-2">Customer</th>
                        <th className="py-2 px-2">Date</th><th className="py-2 px-2">Employee</th>
                        <th className="py-2 px-2">Reason — kyun skip hogi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {skippedRows.map(({ row: r, reason }) => (
                        <tr key={r.rowNumber} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                          <td className="py-1.5 px-2 tabular-nums font-semibold">{r.rowNumber}</td>
                          <td className="py-1.5 px-2">{r.customer_name || '—'}{r.customer_phone ? <span className="block text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                          <td className="py-1.5 px-2 whitespace-nowrap tabular-nums">{formatSaleDate(r.sale_date)}</td>
                          <td className="py-1.5 px-2">{r.employee_name || '—'}</td>
                          <td className="py-1.5 px-2">
                            <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded-full border ${r.duplicateKind === 'same-date' ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800' : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'}`}>{reason}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Row numbers follow the sheet (header is row 1). Fix the sheet or mapping and choose the file again to update this list.
                </p>
              </div>
            )}
            <div className="overflow-x-auto max-h-[50vh] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className={salesTableCls}>
                <thead className="sticky top-0 z-10">
                  <tr className="text-left text-slate-500 dark:text-slate-400 border-b bg-slate-50 dark:bg-slate-900">
                    <th className="py-2 px-2">Row</th>
                    <th className="py-2 px-2">Date</th><th className="py-2 px-2">Employee</th>
                    <th className="py-2 px-2">Closed By</th><th className="py-2 px-2">Customer</th>
                    <th className="py-2 px-2">Activation</th><th className="py-2 px-2 text-right">Expense</th>
                    <th className="py-2 px-2 text-right">Credit</th>
                    <th className="py-2 px-2">Remarks</th>
                    <th className="py-2 px-2">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPreview.slice(0, 10).map((r, i) => (
                    <tr key={i} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                      <td className="py-1.5 px-2 tabular-nums text-slate-400">{r.rowNumber}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums" title={formatSaleDate(r.sale_date)}>{formatSaleDateShort(r.sale_date)}</td>
                      <td className="py-1.5 pr-2">{r.employee_name}{r.employee_code ? ` (${r.employee_code})` : ''}{(() => { const e = employees.find((x) => x.id === r.employee_id); return e && e.is_active === false ? ' (Disabled)' : ''; })()}</td>
                      <td className="py-1.5 pr-2">{r.closed_by || '—'}</td>
                      <td className="py-1.5 pr-2">{r.customer_name || '—'}{r.customer_phone ? <span className="block text-slate-400 tabular-nums">{r.customer_phone}</span> : null}</td>
                      <td className="py-1.5 pr-2"><ActivationBadge type={r.activation_type} /></td>
                      <td className="py-1.5 pr-2 text-right"><MoneyCell value={r.expense} /></td>
                      <td className="py-1.5 pr-2 text-right"><MoneyCell value={r.credit} /></td>
                      <td className="py-1.5 pr-2">{r.remarks || '—'}</td>
                      <td className="py-1.5">{r.skipNote
                        ? <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded-full border ${r.duplicateKind === 'same-date' ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800' : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'}`}>Skip — {r.skipNote}{r.duplicates?.length ? `: ${r.duplicates.map((d) => `${d.customer_name || '—'}, ${d.sale_date}, ${d.employee_name || 'Unknown'}, ${d.activation_type || '—'}`).join(' ; ')}` : ''}</span>
                        : r.duplicateKind === 'other-date'
                          ? <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded-full bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">⚠ Duplicate — already present on another date{r.duplicates?.length ? `: ${r.duplicates.map((d) => `${d.customer_name || '—'}, ${d.sale_date}, ${d.employee_name || 'Unknown'}, ${d.activation_type || '—'}`).join(' ; ')}` : ' (repeated in file)'} — {allowDuplicateOtherDate ? 'admin confirmation is on, it will upload' : 'it will upload only if admin confirmation is ticked, warna skip'}</span>
                          : r.monthMismatch
                            ? <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded-full bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">OK — month {r.month}</span>
                            : <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded-full bg-green-50 text-green-700 border border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800">OK</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {previewCounts.skipped > 0 && (
              <p className="text-xs text-amber-600 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" />
                {previewCounts.skipped} rows will be skipped (same-date duplicate / other-date duplicate without admin confirmation / unmatched employee / bad date / bad ActivationType / blank customer name / bad phone).
                Fix the sheet or the mapping and re-upload — skipped rows are never guessed.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-400">
                <span className="inline-flex items-center justify-center h-5 w-5 rounded-full bg-blue-600 text-white text-[10px] font-bold mr-1.5">4</span>
                Step 4 — Upload: same-date duplicates will be hard skipped, other-date duplicates upload only if admin confirmation is ticked, and a bulk upload sends no notification to anyone.
              </p>
              <Button onClick={handleUpload} disabled={uploading || previewCounts.ok === 0}>
                <Upload className="h-4 w-4 mr-1.5" />
                {uploading ? 'Uploading…' : `Upload ${previewCounts.ok} rows`}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Result */}
      {result && (
        <Card className="border-green-200 bg-green-50/60 dark:border-green-800 dark:bg-green-950/20 py-0 gap-0">
          <CardContent className="px-3 py-2.5 flex items-center gap-3 text-sm">
            <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
            <span>
              <strong>{result.inserted} inserted</strong>, {result.skipped} skipped
              {result.hardDuplicates > 0 ? <> (⚠ {result.hardDuplicates} same-date duplicates — hard stop, skipped)</> : null}
              {result.otherDateSkipped > 0 ? <> (⚠ {result.otherDateSkipped} other-date duplicates — no admin confirmation, skipped)</> : null}
              {result.otherDateInserted > 0 ? <> ({result.otherDateInserted} other-date duplicate rows uploaded with admin confirmation)</> : null},
              out of {result.total} rows
              (batch: {month} — each row saved under its own date's month).
              This was a bulk upload, so no notification was sent to anyone.
              Upload is recorded in sales_uploads.{' '}
              <Link to="/admin/sales" className="text-blue-600 underline">View Sales Dashboard</Link>
            </span>
            {result.inserted > 0 && (
              <Button size="sm" variant="outline" disabled={undoingBatch}
                className="ml-auto h-8 shrink-0 gap-1.5 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400"
                onClick={() => undoBatch(result.batchId, result.inserted)}>
                <Undo2 className="h-4 w-4" /> {undoingBatch ? 'Undoing…' : 'Undo upload'}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default SalesUploadPage;
