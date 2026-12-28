import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Settings2, Inbox, BarChart3, Upload, FileText, BellRing, Clock } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { cn } from '@/lib/utils';

/* ─────────────────────────────────────────────────────────────
   Shared presentational pieces for the Sales pages only.
   File: src/components/sales/SalesUi.tsx

   LOOK-ONLY — no data logic lives here. Colours and spacing
   follow the patterns already used across Connect Pro
   (MyConveyancePage, AdminAttendancePage): white / slate-900
   cards with a ring, tinted icon squares, uppercase small
   labels, tabular numbers, and the existing dark: variants.
   ───────────────────────────────────────────────────────────── */

/** "2026-11-02" -> "02 Nov 2026" (falls back to the raw value). */
export const formatSaleDate = (iso: string): string => {
  try {
    return format(parseISO(iso), 'dd MMM yyyy');
  } catch {
    return iso;
  }
};

/** "2026-11-02" -> "02 Nov" (short Day + Month, for compact tables). */
export const formatSaleDateShort = (iso: string): string => {
  try {
    return format(parseISO(iso), 'dd MMM');
  } catch {
    return iso;
  }
};
/** ONE shared compact table design for every Sales data view
    (Ricky, 24 Dec 2026): Admin Sales, Pending, Reports,
    Follow-ups, My Sales, My Closed Sales, upload preview —
    sab ek jaisa. Font/spacing/dividers `.sales-data-table`
    (src/index.css) se aate hain; har Sales <table> par ye
    class lagao, page-wise alag padding/font mat do. */
export const salesTableCls = 'sales-data-table';

/** Customer/employee naam — halka bold, ek line. */
export const salesNameCls = 'block truncate font-medium leading-tight text-slate-800 dark:text-slate-100';
/** Naam ke neeche number/code — chhota grey. */
export const salesSubCls = 'block text-[10.5px] leading-tight text-slate-400 tabular-nums';

export const ActivationBadge: React.FC<{ type?: string | null }> = ({ type }) => {
  const t = (type || '').toUpperCase();
  const cls =
    t === 'MNP'
      ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800'
      : t === 'NEW'
        ? 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800'
        : t === 'P2P'
          ? 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800'
          : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  return (
    <span className={`inline-flex min-w-[56px] items-center justify-center px-2 py-[3px] text-[10.5px] font-semibold leading-none rounded-full border ${cls}`}>
      {type || '—'}
    </span>
  );
};

/** Derived status pill — Confirm green, Cancel red, Pending slate.
    Status is DERIVED from Final Remarks only (see deriveSaleStatus
    in supabaseSales.ts), never stored. There is no Rejected status. */
export const StatusBadge: React.FC<{ status: 'Confirm' | 'Cancel' | 'Pending' }> = ({ status }) => {
  const cls =
    status === 'Confirm'
      ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800'
      : status === 'Cancel'
        ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  return (
    <span
      className={`inline-flex min-w-[56px] items-center justify-center px-2 py-[3px] text-[10.5px] font-semibold leading-none rounded-full border ${cls}`}
      title="Derived from Final Remarks — not stored in the database"
    >
      {status}
    </span>
  );
};

/** Money cell — right aligned, tabular numbers.
    Expense and Credit are always >= 0 (Dr/Cr are separate, no
    negative amounts in Sales), so there is no red-negative
    styling for normal values — old -100 rows are converted to
    100 on upload / in the migration (see SALES_SETUP.md).
    C-S14: but a negative must never be silently shown as
    positive. If one ever reaches the UI (old row, direct SQL),
    it is flagged in red with a warning instead of absoluting it. */
export const MoneyCell: React.FC<{ value: number | null | undefined; className?: string }> = ({
  value,
  className = '',
}) => {
  const raw = Number(value || 0);
  if (raw < 0) {
    return (
      <span
        className={`tabular-nums font-semibold text-red-600 dark:text-red-400 ${className}`}
        title="⚠️ Negative amount in the data — this should not happen. Please check this row."
      >
        ⚠️ -₹{Math.abs(raw).toFixed(0)}
      </span>
    );
  }
  return (
    <span className={`tabular-nums ${raw === 0 ? 'font-normal text-slate-300 dark:text-slate-600' : 'font-semibold text-slate-800 dark:text-slate-100'} ${className}`}>
      ₹{raw.toFixed(0)}
    </span>
  );
};

/** Page header — NO title/subtitle any more (Ricky, 28 Dec 2026):
    the top bar already shows the page name, so repeating it here
    only ate screen space on every Sales page. Only right-side
    actions (e.g. Refresh on My Sales) render, in one slim row;
    with no actions this renders nothing. Title/subtitle props
    stay so callers do not change. */
export const SalesPageHeader: React.FC<{
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}> = ({ actions }) =>
  actions ? (
    <div className="flex items-center justify-end gap-2 flex-wrap">{actions}</div>
  ) : null;

export interface SalesStatItem {
  label: string;
  value: string;
  subtext?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'blue' | 'green' | 'purple' | 'orange' | 'teal';
}

const TONE: Record<SalesStatItem['tone'], { icon: string; value: string }> = {
  blue: { icon: 'bg-blue-50 text-blue-600 dark:bg-blue-950/40', value: 'text-slate-900 dark:text-white' },
  green: { icon: 'bg-green-50 text-green-600 dark:bg-green-950/40', value: 'text-slate-900 dark:text-white' },
  purple: { icon: 'bg-purple-50 text-purple-600 dark:bg-purple-950/40', value: 'text-slate-900 dark:text-white' },
  orange: { icon: 'bg-orange-50 text-orange-600 dark:bg-orange-950/40', value: 'text-slate-900 dark:text-white' },
  teal: { icon: 'bg-teal-50 text-teal-600 dark:bg-teal-950/40', value: 'text-slate-900 dark:text-white' },
};

/** Summary chips — compact PROFESSIONAL horizontal chips.
    One chip is a fixed 52px-tall horizontal unit: a 28px tinted
    icon square on the left, label + value + subtext stacked on
    the right. Every chip shares one font treatment (15px bold
    tabular-nums value, 9px uppercase label, 9px subtext), one
    padding (px-2.5) and one height, with a subtle border and
    soft shadow — so the row reads as a neat strip, not a stack
    of big cards. The chip box itself is small, not just its font.
    Layout: 4 across on phones (7 chips = 2 lines), 7 across on
    desktop (one line). */
export const SalesStats: React.FC<{ items: SalesStatItem[] }> = ({ items }) => (
  <div className="grid grid-cols-4 gap-1.5 lg:[grid-template-columns:repeat(var(--stat-cols),minmax(0,1fr))]"
    style={{ '--stat-cols': items.length } as React.CSSProperties}>
    {items.map(({ label, value, subtext, icon: Icon, tone }) => (
      <Card key={label} className="shadow-sm py-0 gap-0">
        <CardContent className="p-0">
          <div className="flex h-[40px] items-center gap-1.5 px-2">
            <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${TONE[tone].icon}`}>
              <Icon className="h-3 w-3" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[9px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {label}
              </p>
              <p className={`truncate text-[13px] leading-tight font-bold tabular-nums ${TONE[tone].value}`}>
                {value}
              </p>
              {subtext ? <p className="truncate text-[9px] leading-tight text-slate-400">{subtext}</p> : null}
            </div>
          </div>
        </CardContent>
      </Card>
    ))}
  </div>
);

/** Consistent "Sales project not set up yet" state.
    `bare` renders only the setup card (no page header) — callers use
    it when they already rendered their own header + tabs above it,
    so the header/tabs stay visible even when Sales is not configured. */
export const SalesNotConfigured: React.FC<{ title: string; forEmployee?: boolean; bare?: boolean }> = ({
  title,
  forEmployee,
  bare,
}) => (
  <div className="space-y-4">
    {!bare && <SalesPageHeader title={title} subtitle="Sales Dashboard — 2nd Supabase project (HR + Sales)" />}
    <Card>
      <CardContent className="p-6">
        <div className="flex items-start gap-3">
          <span className="inline-flex items-center justify-center h-10 w-10 rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/40 shrink-0">
            <Settings2 className="h-5 w-5" />
          </span>
          <div className="text-sm">
            <p className="font-bold dark:text-white">Sales project is not configured yet</p>
            {forEmployee ? (
              <p className="text-slate-500 dark:text-slate-400 mt-1">
                Please ask Admin to set it up — see SALES_SETUP.md.
              </p>
            ) : (
              <ol className="list-decimal ml-4 mt-2 space-y-1 text-slate-500 dark:text-slate-400">
                <li>
                  Create the 2nd Supabase project (<code>connect-pro-sales</code>).
                </li>
                <li>
                  Run <code>sales-setup.sql</code> in that project only.
                </li>
                <li>
                  Add <code>VITE_SALES_SUPABASE_URL</code> and <code>VITE_SALES_SUPABASE_ANON_KEY</code>{' '}
                  to .env and Vercel, then redeploy.
                </li>
              </ol>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  </div>
);

/** Empty table state — icon, title and a hint. */
export const SalesEmptyState: React.FC<{ title: string; hint?: string }> = ({ title, hint }) => (
  <div className="py-8 px-4 text-center space-y-1.5">
    <span className="inline-flex items-center justify-center h-10 w-10 rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800 mx-auto">
      <Inbox className="h-6 w-6" />
    </span>
    <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">{title}</p>
    {hint ? <p className="text-xs text-slate-400">{hint}</p> : null}
  </div>
);

/** Loading skeleton — pulsing table rows, same shape as the real table. */
export const SalesTableSkeleton: React.FC<{ rows?: number }> = ({ rows = 6 }) => (
  <div className="p-2.5 space-y-2" aria-label="Loading sales">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="flex items-center gap-3 animate-pulse">
        <div className="h-3.5 w-20 rounded bg-slate-200 dark:bg-slate-700" />
        <div className="h-3.5 w-28 rounded bg-slate-200 dark:bg-slate-700" />
        <div className="h-3.5 w-24 rounded bg-slate-200 dark:bg-slate-700 hidden sm:block" />
        <div className="h-3.5 w-16 rounded bg-slate-200 dark:bg-slate-700 ml-auto" />
      </div>
    ))}
  </div>
);

/** Upload step indicator — 1 Choose file → 2 Map columns → 3 Preview → 4 Upload. */export const StepIndicator: React.FC<{ current: number }> = ({ current }) => {
  const steps = ['Choose file', 'Map columns', 'Preview', 'Upload'];
  return (
    <ol className="flex items-center gap-0 flex-wrap">
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const active = n === current;
        return (
          <li key={label} className="flex items-center">
            <span className="flex items-center gap-2">
              <span
                className={`inline-flex items-center justify-center h-6 w-6 rounded-full text-[11px] font-bold ${
                  done
                    ? 'bg-green-600 text-white'
                    : active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                }`}
              >
                {done ? '✓' : n}
              </span>
              <span
                className={`text-xs font-medium ${
                  active ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {label}
              </span>
            </span>
            {n < steps.length ? (
              <span className={`mx-2 sm:mx-3 h-px w-6 sm:w-10 ${done ? 'bg-green-600' : 'bg-slate-200 dark:bg-slate-700'}`} />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
};

/* ── CSV export (in-browser Blob download, no new dependency) ──
   Headers: Date | Employee | Closed By | CustomerName |
   CustomerNo | ActivationType | Remarks | Final Remarks |
   Expense | Credit | Expense Remarks. Expense is the sheet's
   old visit-charge column; Credit is the amount collected
   (0 on upload — the sheet has no such column). Employee is
   shown by name + EMP code resolved by the caller (the CSV
   stores names, like the sheet). The DB column for the remarks
   is still named revenue_remarks; only its visible label here
   is "Expense Remarks". */
import type { SalesRecord as _SalesRecord } from '@/lib/supabaseSales';

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const salesToCsv = (
  rows: _SalesRecord[],
  empLabel: (r: _SalesRecord) => string,
): string => {
  const header = ['Date', 'Employee', 'Closed By', 'CustomerName', 'CustomerNo', 'ActivationType', 'Remarks', 'Final Remarks', 'Expense', 'Credit', 'Expense Remarks'];
  const lines = rows.map((r) => [
    r.sale_date || '',
    empLabel(r),
    r.closed_by || '',
    r.customer_name || '',
    r.customer_phone || '',
    r.activation_type || '',
    r.remarks || '',
    r.final_remarks || '',
    r.expense === null || r.expense === undefined ? '' : String(r.expense),
    r.credit === null || r.credit === undefined ? '' : String(r.credit),
    r.revenue_remarks || '',
  ].map(csvCell).join(','));
  return [header.join(','), ...lines].join('\r\n');
};

export const downloadSalesCsv = (fileName: string, rows: _SalesRecord[], empLabel: (r: _SalesRecord) => string): void => {
  const blob = new Blob(['\uFEFF' + salesToCsv(rows, empLabel)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

/* ── Admin Sales tabs ──────────────────────────────────────────
   The side menu has only ONE Sales entry (/admin/sales). All
   Sales pages live INSIDE it as tabs, in Ricky's order
   (28 Dec 2026): Sales / Reports / Upload Sales /
   Pending Sales / Follow-ups. There is NO separate Add Sale
   tab — adding a single sale lives INSIDE Upload Sales
   (Add Single Sale / Upload File switch there; the old
   /admin/sales/entry route redirects to it). Each tab is its
   own route, so deep links and bookmarks keep working, and
   the active tab follows the current route. */
const SALES_TABS = [
  { label: 'Sales', path: '/admin/sales', icon: BarChart3 },
  { label: 'Reports', path: '/admin/sales/reports', icon: FileText },
  { label: 'Upload Sales', path: '/admin/sales/upload', icon: Upload },
  { label: 'Pending Sales', path: '/admin/sales/pending', icon: Clock },
  { label: 'Follow-ups', path: '/admin/sales/follow-ups', icon: BellRing },
] as const;

export const SalesTabs: React.FC<{ inHeader?: boolean }> = ({ inHeader }) => {
  const { pathname } = useLocation();
  return (
    <div
      role="tablist"
      aria-label="Sales"
      // Ricky, 28 Dec 2026: tabs heading ke saath upar wali bar
      // mein (DashboardLayout, md+ screens). Page ke andar wali
      // copy sirf chhoti screen par dikhti hai, jahan heading bar
      // mein jagah nahi hoti.
      className={inHeader
        ? 'hidden md:flex gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-x-auto'
        : 'sticky top-2 z-20 flex md:hidden gap-0.5 p-0.5 rounded-lg bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur shadow-sm w-full overflow-x-auto'}
    >
      {SALES_TABS.map(({ label, path, icon: Icon }) => {
        const active = pathname === path;
        return (
          <Link
            key={path}
            to={path}
            role="tab"
            aria-selected={active}
            className={cn(
              'flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex-1 sm:flex-none justify-center',
              active
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </Link>
        );
      })}
    </div>
  );
};
