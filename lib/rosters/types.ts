// 📋 06.12 (Tamuz): event crew from the Academy calendar → attendance → shifts (wave 2).
export type Attendance = "arrived" | "late" | "no_show" | "not_needed";

export const ATTENDANCE_LABELS: Record<Attendance, string> = {
  arrived: "✅ הגיע/ה",
  late: "⏰ איחר/ה",
  no_show: "❌ לא הגיע/ה",
  not_needed: "➖ לא נדרש/ה",
};

export type RosterRow = {
  id: string;
  slot: number;
  role_label: string;
  is_manager: boolean;
  is_backup: boolean;
  planned_start: string | null;
  planned_end: string | null;
  full_name: string;
  phone: string | null;
  worker_id: string | null;
  employee_number: string | number | null;
  attendance: Attendance | null;
  late_min: number | null;
  actual_start: string | null;
  actual_end: string | null;
  note: string | null;
  bl_level: "block" | "check" | null;
  has_shift: boolean;
};

export type Roster = {
  id: string;
  quote: string | null;
  event_name: string;
  event_date: string; // YYYY-MM-DD
  location: string | null;
  status: "open" | "submitting" | "submitted";
  submitted_by_name: string | null;
  submitted_at: string | null;
  rows: RosterRow[];
};

/** What the page sends for each row. */
export type RosterRowInput = {
  id: string;
  worker_id?: string | null; // chosen by hand when the calendar name had no portal match
  attendance: Attendance | null;
  late_min?: number | null;
  actual_start?: string | null;
  actual_end?: string | null;
  note?: string | null;
};
