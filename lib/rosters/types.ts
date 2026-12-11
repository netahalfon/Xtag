// 📋 06.12 (Tamuz): event crew from the Academy calendar → attendance → shifts (wave 2).
export type Attendance = "arrived" | "late" | "early" | "no_show" | "not_needed";

export const ATTENDANCE_LABELS: Record<Attendance, string> = {
  arrived: "✅ הגיע/ה",
  late: "⏰ איחר/ה",
  early: "🏁 שוחרר/ה מוקדם",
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
  rating: number | null; // ⭐ wave 3
  review: string | null;
  is_extra?: boolean; // 📱 came by QR without being on the calendar crew
  checkin_at?: string | null; // HH:MM, Israel time
  checkout_at?: string | null;
  bl_level: "block" | "check" | null;
  has_shift: boolean;
  // ✍️ 08.12: changed by the team manager in the portal (locked: the Academy push never overwrites it)
  mgr_change?: "added" | "replaced" | "removed" | null;
  mgr_change_by_name?: string | null;
  mgr_change_note?: string | null; // "במקום X: reason" / the removal reason
  mgr_change_at?: string | null; // HH:MM
  academy_sync?: "pending" | "done" | "failed" | null; // the change → the Academy calendar
  academy_sync_note?: string | null;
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
  rating?: number | null; // ⭐ 1–5, whoever came (not yourself)
  review?: string | null; // required for 1, 2 and 5 stars
  dup?: DupChoice | null; // 🕓 retro: the worker already has another shift that day
};

/** 🕓 11.12 retro entry: the worker already has a shift that day → don't create another / create it, it's a different one. */
export type DupChoice = "skip" | "add";
export type DayShift = { worker_id: string; event_name: string | null; start: string; end: string; status: string };
export type RetroPull = { status: "pending" | "done" | "failed"; events: number };
export type RetroEvent = {
  src_event_id: string; quote: string | null; event_name: string; event_date: string; location: string | null;
  days_left: number; crew: number; unmatched: number; with_shift: number;
};

/** ⭐ wave 3: the worker card (admin). */
export type WorkerScore = {
  events: number; arrived: number; late: number; no_show: number;
  reliability: number | null; rated: number; avg_rating: number | null;
  tier: "top" | "regular" | "new" | "low";
};
export type WorkerHistory = {
  score: WorkerScore | null;
  fives?: number; promo_need?: number; promo?: boolean; // 🎖️ ops pack
  events: {
    row_id?: string; is_manager?: boolean; client_review?: string | null;
    event_name: string; event_date: string; role_label: string; attendance: Attendance | null; late_min: number | null;
    rating: number | null; review: string | null; note: string | null; actual_start: string | null; actual_end: string | null;
    rated_by_name: string | null; submitted_by_name: string | null;
  }[];
};
