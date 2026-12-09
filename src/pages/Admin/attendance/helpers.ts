// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import { dayHours } from '@/lib/attendanceRules';
import type { AttRow, Emp, Status } from './types';

// ═════════════════════════════════════════════════════════════════════════════
// Constants + helpers  (all dates are India dates, same as the database)
// ═════════════════════════════════════════════════════════════════════════════
export const IST = 'Asia/Kolkata';
export const COLS = 'id,emp_id,date,status,in_time,out_time,check_in_at,check_out_at,remarks,source';

export const STATUS_META: Record<Status, { label: string; badge: string }> = {
  present: { label: 'Present', badge: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' },
  absent:  { label: 'Absent',  badge: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300' },
  halfday: { label: 'Half Day', badge: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' },
  leave:   { label: 'Leave',   badge: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' },
  weekoff: { label: 'Week Off', badge: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300' },
  holiday: { label: 'Holiday', badge: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300' },
};
export const STATUSES = Object.keys(STATUS_META) as Status[];

export const istToday = (): string => new Date().toLocaleDateString('en-CA', { timeZone: IST });

export const monthLabel = (m: string): string =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

/** Only the current and the previous month are kept in the database */
export const keptMonths = (today: string): string[] => {
  const [y, m] = today.split('-').map(Number);
  return [0, 1].map(i => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
};

export const monthRange = (m: string): { start: string; end: string } => {
  const [y, mo] = m.split('-').map(Number);
  const end = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`;
  return { start: `${m}-01`, end };
};

export const fmtIso = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST })
    : '—';

export const fmt24 = (t: string | null): string => {
  if (!t) return '—';
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
};

export const inOf = (r: AttRow): string => (r.check_in_at ? fmtIso(r.check_in_at) : fmt24(r.in_time));
export const outOf = (r: AttRow): string => (r.check_out_at ? fmtIso(r.check_out_at) : fmt24(r.out_time));

export const workedOf = (r: AttRow): string => dayHours(r.status, r);

/** ISO timestamp -> 'HH:MM' in India time (for <input type="time">) */
export const isoToHHMM = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: IST })
    : '';

export const timeInputOf = (r?: AttRow): { inT: string; outT: string } => {
  if (!r) return { inT: '', outT: '' };
  const pick = (iso: string | null, txt: string | null): string =>
    iso ? isoToHHMM(iso) : /^(\d{1,2}):(\d{2})/.test(txt ?? '') ? (txt as string).slice(0, 5).padStart(5, '0') : '';
  return { inT: pick(r.check_in_at, r.in_time), outT: pick(r.check_out_at, r.out_time) };
};

export const hhmmToIso = (date: string, hhmm: string): string | null =>
  hhmm ? new Date(`${date}T${hhmm}:00+05:30`).toISOString() : null;

export const dayLabel = (d: string): string =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', weekday: 'short' });

export const shortDay = (d: string): string =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

export const n = (v: number | string | null | undefined): number => Number(v ?? 0) || 0;
export const fmtDays = (v: number | string | null | undefined): string => {
  const x = n(v);
  return x % 1 === 0 ? String(x) : x.toFixed(1);
};

export const empName = (e?: Emp): string => e?.name || e?.employee_code || 'Unknown';
export const isActive = (e: Emp): boolean => e.is_active !== false;
export const isTimed = (s: Status): boolean => s === 'present' || s === 'halfday';

/** PostgREST returns max 1000 rows per request, so read in pages. */
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const out: T[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await build(from, from + size - 1);
    if (error) throw new Error(error.message);
    const page = (data as T[]) ?? [];
    out.push(...page);
    if (page.length < size) break;
  }
  return out;
}

export const csvCell = (v: unknown): string => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const downloadCsv = (fileName: string, rows: Array<Array<string | number>>) => {
  const csv = '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'); // BOM so Excel reads UTF-8 names
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

/** Dates in the month (up to today, from the joining date) that have no record */
export const unmarkedDatesOf = (emp: Emp, month: string, today: string, marked: Set<string>): string[] => {
  const { start, end } = monthRange(month);
  const first = emp.joining_date && emp.joining_date > start ? emp.joining_date : start;
  const out: string[] = [];
  const cur = new Date(`${first}T00:00:00Z`);
  const endD = new Date(`${end}T00:00:00Z`);
  while (cur < endD) {
    const ds = cur.toISOString().slice(0, 10);
    if (ds > today) break;
    if (!marked.has(ds)) out.push(ds);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
};

