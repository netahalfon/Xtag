// ⛔ Staff blacklist (06.12.2026, Tamuz). Stored in public.staff_blacklist, read/written only through RPCs:
// blacklist_marks / blacklist_add / blacklist_remove (scripts/007_staff_blacklist.sql).
export type BlacklistLevel = "block" | "check";

export type BlacklistMark = {
  id: string;
  worker_id: string | null;
  full_name: string;
  phone: string | null;
  level: BlacklistLevel;
  reason: string | null; // admins only (null for managers)
  added_by_name: string | null; // admins only
  added_at: string;
};

export const BLACKLIST_LABELS: Record<BlacklistLevel, string> = {
  block: "⛔ ברשימה השחורה",
  check: "⚠️ לבדוק לפני שיבוץ",
};
