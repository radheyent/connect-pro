// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import type { LateFlag, WeekoffFlag } from '@/lib/attendanceRules';
import { STATUS_META, shortDay } from './helpers';
import type { Status } from './types';

// ═════════════════════════════════════════════════════════════════════════════
// Small presentational pieces (defined OUTSIDE the page, so they never remount)
// ═════════════════════════════════════════════════════════════════════════════
export const StatusBadge: React.FC<{ status: Status }> = ({ status }) => (
  <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', STATUS_META[status]?.badge)}>
    {STATUS_META[status]?.label ?? status}
  </span>
);

/** Late / early and weekly-off flags for a date range, keyed by the attendance row id */
export function useFlags(from: string, to: string, refreshKey: number) {
  const [late, setLate] = useState<Map<string, LateFlag>>(new Map());
  const [weekoff, setWeekoff] = useState<Map<string, WeekoffFlag>>(new Map());

  useEffect(() => {
    let off = false;
    (async () => {
      if (!from || !to) return;
      const [l, w] = await Promise.all([
        supabase.rpc('attendance_late_flags', { p_from: from, p_to: to }),
        supabase.rpc('attendance_weekoff_flags', { p_from: from, p_to: to }),
      ]);
      if (off) return;
      setLate(new Map(((l.data as LateFlag[] | null) ?? []).map(f => [f.att_id, f] as [string, LateFlag])));
      setWeekoff(new Map(((w.data as WeekoffFlag[] | null) ?? []).map(f => [f.att_id, f] as [string, WeekoffFlag])));
    })();
    return () => { off = true; };
  }, [from, to, refreshKey]);

  return { late, weekoff };
}

export const isHot = (late?: LateFlag, weekoff?: WeekoffFlag): boolean =>
  !!((late?.eligible && !late.reviewed) || (weekoff && !weekoff.reviewed));

export const appendNote = (existing: string | null, note: string): string =>
  [existing, note].filter(Boolean).join(' | ');

export const FlagBadges: React.FC<{ late?: LateFlag; weekoff?: WeekoffFlag }> = ({ late, weekoff }) => (
  <>
    {late?.eligible && !late.reviewed && (
      <span
        className="ml-1.5 inline-flex rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white"
        title={`Late or left early on ${late.streak} working days in a row. Review it in the Review tab.`}
      >
        Half day eligible
      </span>
    )}
    {late?.flagged && (
      <span className="ml-1.5 text-[11px] text-amber-700 dark:text-amber-400">
        {late.late_minutes > 0 ? `late ${late.late_minutes}m` : ''}
        {late.late_minutes > 0 && late.early_minutes > 0 ? ', ' : ''}
        {late.early_minutes > 0 ? `left early ${late.early_minutes}m` : ''}
      </span>
    )}
    {weekoff && !weekoff.reviewed && (
      <span
        className="ml-1.5 inline-flex rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white"
        title="Absent or on leave on both Saturday and Monday. Review it in the Review tab."
      >
        Weekly off not earned
      </span>
    )}
  </>
);

export const Stat: React.FC<{ label: string; value: number | string; tone?: string }> = ({ label, value, tone }) => (
  <div className="rounded-xl border bg-card p-3">
    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
    <p className={cn('mt-1 text-2xl font-bold tabular-nums', tone)}>{value}</p>
  </div>
);

export const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block space-y-1">
    <span className="text-xs font-semibold text-muted-foreground">{label}</span>
    {children}
  </label>
);

export const UnmarkedChips: React.FC<{ dates: string[]; onPick: (date: string) => void }> = ({ dates, onPick }) => {
  const [all, setAll] = useState(false);
  if (dates.length === 0) return <span className="text-muted-foreground">—</span>;
  const shown = all ? dates : dates.slice(0, 6);
  return (
    <div className="flex max-w-[260px] flex-wrap gap-1">
      {shown.map(d => (
        <Button
          key={d}
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onPick(d)}
          className="rounded-full border border-dashed border-red-300 px-2 py-0.5 text-[11px] text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950/40"
          title="Mark attendance for this day"
        >
          {shortDay(d)}
        </Button>
      ))}
      {dates.length > 6 && (
        <Button type="button" variant="link" size="xs" onClick={() => setAll(v => !v)} className="h-auto p-0 text-[11px]">
          {all ? 'show less' : `+${dates.length - 6} more`}
        </Button>
      )}
    </div>
  );
};

