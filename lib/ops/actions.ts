"use server";

// 🧰 06.12 (Tamuz): the management pack — QR check-in/out, exceptions, parking, office hours, promotion,
// worker feedback, admin rating of team managers. Every rule lives in the RPCs (scripts/010); here only calls.
import { createClient } from "@/lib/supabase/server";

function he(msg: string) {
  const map: [RegExp, string][] = [
    [/qr expired/, "הקוד פג. לסרוק שוב את ה-QR שעל המסך של מנהל/ת הצוות."],
    [/event closed/, "האירוע כבר נסגר או שהוא לא היום."],
    [/no checkin/, "עוד לא נרשמה הגעה לאירוע הזה."],
    [/not today/, "QR זמין רק ביום האירוע, לאירוע שעוד לא נשלח."],
    [/not office staff/, "את/ה לא מוגדר/ת כעובד/ת משרד. לפנות למשרד."],
    [/already entered/, "כבר הוזנו שעות משרד לחודש הזה."],
    [/too long/, "יותר מ-16 שעות? לבדוק את השעות."],
    [/bad date/, "תאריך לא תקין (עד 35 יום אחורה, לא עתידי)."],
    [/bad month/, "אפשר להזין רק את החודש הנוכחי או את החודש הקודם."],
    [/empty note/, "לכתוב הערה."],
    [/bad hours/, "שעות לא תקינות."],
    [/not your event/, "אפשר לבקש חנייה רק לאירוע שבו היית מנהל/ת צוות."],
    [/bad amount/, "סכום לא תקין (מעל התקרה או אפס)."],
    [/receipt required/, "חובה לצרף צילום קבלה."],
    [/already claimed/, "כבר הוגשה בקשת חנייה לאירוע הזה."],
    [/already answered/, "כבר ענית על האירוע הזה. תודה!"],
    [/review required/, "בדירוג של 1, 2 או 5 כוכבים צריך משפט."],
    [/forbidden|not authenticated/, "אין הרשאה."],
  ];
  for (const [re, t] of map) if (re.test(msg)) return t;
  return msg;
}

async function rpc<T = any>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) throw new Error(he(error.message));
  return data as T;
}

// ---------- 📱 QR ----------
export async function rosterQrAction(rosterId: string) {
  return rpc<{ t: string; ttl: number }>("roster_qr", { p_roster: rosterId });
}
export async function checkinAction(rosterId: string, token: string, kind: "in" | "out") {
  return rpc<{ ok: boolean; kind: string; time: string; event: string; late?: number; early?: boolean; extra?: boolean; again?: boolean }>(
    "roster_checkin", { p_roster: rosterId, p_token: token, p_kind: kind });
}

/** 📱 a note from the phone at check-in → the row's note (the manager sees it in "הזנה מאירוע") */
export async function myNoteAction(rosterId: string, note: string) {
  return rpc<{ ok: boolean; event: string }>("roster_my_note", { p_roster: rosterId, p_note: note });
}

// ---------- ⭐ admin rates a row (team managers after the client's review) ----------
export async function adminRateRowAction(rowId: string, rating: number, review: string, clientReview: string) {
  return rpc("admin_rate_row", { p_row: rowId, p_rating: rating, p_review: review, p_client_review: clientReview });
}

// ---------- 🏢 office ----------
export async function officeGetAction(workerId: string) {
  return rpc<{ rate: number; active: boolean } | null>("office_get", { p_worker: workerId });
}
export async function officeSetAction(workerId: string, rate: number | null) {
  return rpc("office_set", { p_worker: workerId, p_rate: rate });
}
/** 🏢 once a month: the month's total hours (Tamuz 07.12) */
export async function officeMonthAddAction(month: string, hours: number, note: string) {
  return rpc<{ hours: number; pay: number; month: string }>("office_month_add", { p_month: month, p_hours: hours, p_note: note });
}
export async function officeMyMonthsAction() {
  return rpc<{ month: string; hours: number; pay: number; status: string }[]>("office_my_months");
}

// ---------- 🅿️ parking ----------
export type ParkingEvent = { roster_id: string; event_name: string; event_date: string; claim: { amount: number; status: string; admin_note: string | null } | null };
export async function parkingEventsAction() {
  return rpc<ParkingEvent[]>("parking_events");
}
/** The receipt goes to the private bucket under the manager's own folder, then the claim. */
export async function parkingAddAction(formData: FormData) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) throw new Error("אין הרשאה.");
  const file = formData.get("file");
  const rosterId = String(formData.get("roster_id") || "");
  const amount = Number(formData.get("amount"));
  const note = String(formData.get("note") || "");
  if (!(file instanceof File) || !file.size) throw new Error("חובה לצרף צילום קבלה.");
  if (file.size > 8 * 1024 * 1024) throw new Error("הקובץ גדול מדי (עד 8MB).");
  const ok = /^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || file.type === "application/pdf";
  if (!ok) throw new Error("רק תמונה או PDF.");
  const ext = file.type === "application/pdf" ? "pdf" : (file.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
  const path = `${auth.user.id}/${rosterId}_${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage.from("receipts").upload(path, file, { upsert: false, contentType: file.type });
  if (upErr) throw new Error(upErr.message);
  const { error } = await supabase.rpc("parking_add", { p_roster: rosterId, p_amount: amount, p_path: path, p_note: note });
  if (error) {
    await supabase.storage.from("receipts").remove([path]);
    throw new Error(he(error.message));
  }
  return { ok: true };
}
export type ExpenseClaim = {
  id: string; worker: string; employee_number: string | null; event_name: string; claim_date: string; amount: number;
  receipt_path: string | null; note: string | null; status: "pending" | "approved" | "rejected"; admin_note: string | null; decided_by_name: string | null;
  quote?: string | null; location?: string | null;
};
export async function adminExpensesAction(status: string | null) {
  return rpc<ExpenseClaim[]>("admin_expenses", { p_status: status });
}
export async function adminExpenseDecideAction(id: string, status: "approved" | "rejected" | "pending", note: string) {
  return rpc("admin_expense_decide", { p_id: id, p_status: status, p_note: note });
}
export async function receiptUrlAction(path: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from("receipts").createSignedUrl(path, 300);
  if (error) throw new Error("לא נמצאה הקבלה.");
  return data.signedUrl;
}

// ---------- 🚨 exceptions / ⚙️ settings / 🎖️ promotion / 💬 feedback ----------
export type ExceptionRow = { kind: string; sev: number; title: string; detail: string; worker_id: string | null; ref_date: string | null };
export async function adminExceptionsAction(from: string, to: string) {
  return rpc<ExceptionRow[]>("admin_exceptions", { p_from: from, p_to: to });
}
export async function adminSettingsAction() {
  return rpc<Record<string, number>>("admin_settings");
}
export async function adminSettingSetAction(key: string, value: number) {
  return rpc("admin_setting_set", { p_key: key, p_value: value });
}
export async function adminFeedbackAction() {
  return rpc<{ events: { event_name: string; event_date: string; n: number; avg: number; notes: string[] | null; managers: string | null }[];
    managers: { manager: string; n: number; avg: number }[] }>("admin_feedback");
}
export async function feedbackPendingAction() {
  return rpc<{ roster_id: string; event_name: string; event_date: string }[]>("feedback_pending");
}
export async function feedbackGiveAction(rosterId: string, score: number, note: string) {
  return rpc("feedback_give", { p_roster: rosterId, p_score: score, p_note: note });
}
