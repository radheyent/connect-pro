// Split out of AdminAttendancePage.tsx (review point B-F41, 2026-12-09).
// Same code, same behaviour — only the file layout changed.

// ═════════════════════════════════════════════════════════════════════════════
// Types
// ═════════════════════════════════════════════════════════════════════════════
export type Status = 'present' | 'absent' | 'halfday' | 'leave' | 'weekoff' | 'holiday';

export interface Emp {
  id: string;
  name: string | null;
  employee_code: string | null;
  designation: string | null;
  joining_date: string | null;
  is_active: boolean | null;
}

export interface AttRow {
  id: string;
  emp_id: string;
  date: string; // YYYY-MM-DD
  status: Status;
  in_time: string | null;
  out_time: string | null;
  check_in_at: string | null;
  check_out_at: string | null;
  remarks: string | null;
  source: string | null;
}

export interface SummaryRow {
  employee_id: string;
  present_days: number;
  absent_days: number;
  half_days: number;
  leave_days: number;
  weekoff_days: number;
  holiday_days: number;
  payable_days: number | string;
  days_in_month: number;
  marked_days: number;
  unmarked_days: number;
  worked_minutes?: number;
  timed_days?: number;
}

export interface DialogState {
  empId?: string;
  date?: string;
  row?: AttRow;
}

export interface BulkLine {
  status: Status;
  inT: string;
  outT: string;
  remarks: string;
}

export type Tab = 'live' | 'leave' | 'mark' | 'review' | 'records' | 'summary' | 'rules';

