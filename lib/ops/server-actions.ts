"use server";

// 🧰 06.12 (Tamuz): the management pack — QR check-in/out, exceptions, parking, office hours, promotion,
// worker feedback, admin rating of team managers. Every rule lives in the RPCs (scripts/010); here only calls.
import { createClient } from "@/lib/supabase/server";
import type { DaySteps } from "@/lib/rosters/day-steps";

function he(msg: string) {
  const map: [RegExp, string][] = [
    [/qr expired/, "הקוד פג. לסרוק שוב את ה-QR שעל המסך של מנהל/ת הצוות."],
    [/event closed/, "האירוע כבר נסגר או שהוא לא היום."],
    [/no checkin/, "לא נרשמה הגעה בסריקה (📍 הגעתי). לבקש ממנהל/ת הצוות לרשום את שעת הסיום."],
    [/removed from crew/, "הוסרת מהצוות של האירוע הזה. לפנות למנהל/ת הצוות."],
    [/too soon/, "עברו פחות מ-30 דקות מההגעה. \"🏁 סיימתי\" לוחצים רק בסוף המשמרת."],
    [/paid month locked/, "כבר שולם: דוח השכר של החודש הזה הורד. אי אפשר לבטל את האישור."],
    [/not authenticated|jwt/i, "החיבור פג. להתחבר מחדש ולנסות שוב."],
    [/not today/, "QR זמין רק ביום האירוע, לאירוע שעוד לא נשלח."],
    [/not office staff/, "את/ה לא מוגדר/ת כעובד/ת משרד. לפנות למשרד."],
    [/already entered/, "כבר הוזנו שעות משרד לחודש הזה."],
    [/too long/, "יותר מ-16 שעות? לבדוק את השעות."],
    [/bad date/, "תאריך לא תקין (עד 35 יום אחורה, לא עתידי)."],
    [/bad month/, "אפשר להזין רק את החודש הנוכחי או את החודש הקודם."],
    [/not event day/, "אפשר לסמן שלבים רק מיום לפני האירוע ועד יום אחריו."],
    [/empty note/, "לכתוב הערה."],
    [/bad hours/, "שעות לא תקינות."],
    [/not your event/, "אפשר לבקש חנייה רק לאירוע שבו היית מנהל/ת צוות."],
    [/bad amount/, "סכום לא תקין (מעל התקרה או אפס)."],
    [/receipt required/, "חובה לצרף צילום קבלה."],
    [/already claimed/, "כבר הוגשה בקשת חנייה לאירוע הזה."],
    [/already answered/, "כבר ענית על האירוע הזה. תודה!"],
    [/review required/, "בדירוג של 1, 2 או 5 כוכבים צריך משפט."],
    [/already submitted/, "האירוע כבר נשלח למשכורות, אין מה לסגור."],
    [/bad action/, "פעולה לא מוכרת."],
    [/forbidden/, "אין הרשאה."],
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
async function rosterQrAction_(rosterId: string) {
  return rpc<{ t: string; ttl: number }>("roster_qr", { p_roster: rosterId });
}
async function checkinAction_(rosterId: string, token: string, kind: "in" | "out") {
  return rpc<{ ok: boolean; kind: string; time: string; event: string; late?: number; early?: boolean; extra?: boolean; again?: boolean }>(
    "roster_checkin", { p_roster: rosterId, p_token: token, p_kind: kind });
}

/** 📱 a note from the phone at check-in → the row's note (the manager sees it in "הזנה מאירוע") */
async function myNoteAction_(rosterId: string, note: string) {
  return rpc<{ ok: boolean; event: string }>("roster_my_note", { p_roster: rosterId, p_note: note });
}

// ---------- ⭐ admin rates a row (team managers after the client's review) ----------
async function adminRateRowAction_(rowId: string, rating: number, review: string, clientReview: string) {
  return rpc("admin_rate_row", { p_row: rowId, p_rating: rating, p_review: review, p_client_review: clientReview });
}

// ---------- 🏢 office ----------
async function officeGetAction_(workerId: string) {
  return rpc<{ rate: number; active: boolean } | null>("office_get", { p_worker: workerId });
}
async function officeSetAction_(workerId: string, rate: number | null) {
  return rpc("office_set", { p_worker: workerId, p_rate: rate });
}
/** 🏢 once a month: the month's total hours (Tamuz 07.12) */
async function officeMonthAddAction_(month: string, hours: number, note: string) {
  return rpc<{ hours: number; pay: number; month: string }>("office_month_add", { p_month: month, p_hours: hours, p_note: note });
}
async function officeMyMonthsAction_() {
  return rpc<{ month: string; hours: number; pay: number; status: string }[]>("office_my_months");
}

// ---------- 🅿️ parking ----------
export type ParkingEvent = { roster_id: string; event_name: string; event_date: string; claim: { amount: number; status: string; admin_note: string | null } | null };
async function parkingEventsAction_() {
  return rpc<ParkingEvent[]>("parking_events");
}
/** The receipt goes to the private bucket under the manager's own folder, then the claim. */
async function parkingAddAction_(formData: FormData) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) throw new Error("אין הרשאה.");
  const file = formData.get("file");
  const rosterId = String(formData.get("roster_id") || "");
  const amount = Number(formData.get("amount"));
  const note = String(formData.get("note") || "");
  if (!(file instanceof File) || !file.size) throw new Error("חובה לצרף צילום קבלה.");
  if (file.size > 8 * 1024 * 1024) throw new Error("הקובץ גדול מדי. לצלם שוב.");
  const ok = /^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || file.type === "application/pdf";
  if (!ok) throw new Error("רק תמונה או PDF.");
  const ext = file.type === "application/pdf" ? "pdf" : (file.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
  const path = `${auth.user.id}/${rosterId}_${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage.from("receipts").upload(path, file, { upsert: false, contentType: file.type });
  if (upErr) { console.error("receipt upload:", upErr.message); throw new Error("העלאת הקבלה נכשלה. לנסות שוב (או לצלם שוב)."); }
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
async function adminExpensesAction_(status: string | null) {
  return rpc<ExpenseClaim[]>("admin_expenses", { p_status: status });
}
async function adminExpenseDecideAction_(id: string, status: "approved" | "rejected" | "pending", note: string) {
  return rpc("admin_expense_decide", { p_id: id, p_status: status, p_note: note });
}
async function receiptUrlAction_(path: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from("receipts").createSignedUrl(path, 300);
  if (error) throw new Error("לא נמצאה הקבלה.");
  return data.signedUrl;
}

// ---------- 🚨 exceptions / ⚙️ settings / 🎖️ promotion / 💬 feedback ----------
export type ExceptionRow = { kind: string; sev: number; title: string; detail: string; worker_id: string | null; ref_date: string | null };
async function adminExceptionsAction_(from: string, to: string) {
  return rpc<ExceptionRow[]>("admin_exceptions", { p_from: from, p_to: to });
}
/** 31.12 (SQL 051): documents, duplicates, bank changes, unanswered inquiries. Not tied to the dates on the page */
async function adminDataChecksAction_() {
  // pay gaps (SQL 054) come together; if only they fail, say so in the list and still show the rest
  const [data, pay] = await Promise.all([
    rpc<ExceptionRow[]>("admin_data_checks"),
    rpc<ExceptionRow[]>("admin_pay_checks").catch((): ExceptionRow[] => [
      { kind: "pay_error", sev: 2, title: "💰 בדיקת השכר לא נטענה", detail: "לרענן את העמוד. אם זה חוזר, לפנות לתמיכה.", worker_id: null, ref_date: null },
    ]),
  ]);
  return [...data, ...pay];
}
// 📍 31.12: every event of one day and who has arrived (SQL 055)
export type TodayPerson = { name: string; phone: string | null; role: string; manager: boolean; extra: boolean; start: string | null; end: string | null; in: string | null; out: string | null; late: number | null; linked: boolean; state: "came" | "late" | "missing" | "waiting" | "no_show" | "not_needed" | "unknown" };
export type TodayData = { date: string; at: string; events: { id: string; name: string; location: string | null; status: string; by: string | null; crew: TodayPerson[] }[] };
async function adminTodayAction_(date: string) {
  return rpc<TodayData>("admin_today", { p_date: date });
}
// ✅ 31.12 (s67): the event-day checklist (SQL 056)
async function dayStepsGetAction_(rosterId: string) {
  return rpc<{ on: boolean; steps: DaySteps }>("day_steps_get", { p_roster: rosterId });
}
async function dayStepsSetAction_(rosterId: string, step: string, state: "done" | "gap" | "open", note: string) {
  return rpc<{ on: boolean; steps: DaySteps }>("day_steps_set", { p_roster: rosterId, p_step: step, p_state: state, p_note: note });
}
async function adminDayStepsAction_(date: string) {
  return rpc<Record<string, DaySteps>>("admin_day_steps", { p_date: date });
}
// 🔎 19.12 (Tamuz): events never sent from "הזנה מאירוע" whose crew was entered by hand (SQL 027)
export type ManualMatch = { id: string; event_name: string; event_date: string; location: string | null; crew: number; matched: number; names: string | null };
export type ManualClosed = { id: string; event_name: string; event_date: string; by: string | null; at: string };
async function adminManualMatchesAction_() {
  return rpc<{ open: ManualMatch[]; closed: ManualClosed[] }>("admin_manual_matches");
}
async function rosterManualMarkAction_(rosterId: string, action: "close" | "keep" | "undo") {
  return rpc("roster_manual_mark", { p_roster: rosterId, p_action: action });
}
async function adminSettingsAction_() {
  return rpc<Record<string, number>>("admin_settings");
}
async function adminSettingSetAction_(key: string, value: number) {
  return rpc("admin_setting_set", { p_key: key, p_value: value });
}
async function adminFeedbackAction_() {
  return rpc<{ events: { event_name: string; event_date: string; n: number; avg: number; notes: string[] | null; managers: string | null }[];
    managers: { manager: string; n: number; avg: number }[] }>("admin_feedback");
}
async function feedbackPendingAction_() {
  return rpc<{ roster_id: string; event_name: string; event_date: string }[]>("feedback_pending");
}
async function feedbackGiveAction_(rosterId: string, score: number, note: string) {
  return rpc("feedback_give", { p_roster: rosterId, p_score: score, p_note: note });
}


// ---- 07.12: production hides thrown messages from server actions → every action RETURNS its error instead.
// The client wrappers in the sibling module turn it back into a thrown Error with the Hebrew text.
type ActErr = { __error: string };
async function guard<T>(f: () => Promise<T>): Promise<T | ActErr> {
  try { return await f(); } catch (e: any) { return { __error: String(e?.message || e || "שגיאה") }; }
}
export async function rosterQrAction(...a: Parameters<typeof rosterQrAction_>) { return guard(() => rosterQrAction_(...a)); }
export async function checkinAction(...a: Parameters<typeof checkinAction_>) { return guard(() => checkinAction_(...a)); }
export async function myNoteAction(...a: Parameters<typeof myNoteAction_>) { return guard(() => myNoteAction_(...a)); }
export async function adminRateRowAction(...a: Parameters<typeof adminRateRowAction_>) { return guard(() => adminRateRowAction_(...a)); }
export async function officeGetAction(...a: Parameters<typeof officeGetAction_>) { return guard(() => officeGetAction_(...a)); }
export async function officeSetAction(...a: Parameters<typeof officeSetAction_>) { return guard(() => officeSetAction_(...a)); }
export async function officeMonthAddAction(...a: Parameters<typeof officeMonthAddAction_>) { return guard(() => officeMonthAddAction_(...a)); }
export async function officeMyMonthsAction(...a: Parameters<typeof officeMyMonthsAction_>) { return guard(() => officeMyMonthsAction_(...a)); }
export async function parkingEventsAction(...a: Parameters<typeof parkingEventsAction_>) { return guard(() => parkingEventsAction_(...a)); }
export async function parkingAddAction(...a: Parameters<typeof parkingAddAction_>) { return guard(() => parkingAddAction_(...a)); }
export async function adminExpensesAction(...a: Parameters<typeof adminExpensesAction_>) { return guard(() => adminExpensesAction_(...a)); }
export async function adminExpenseDecideAction(...a: Parameters<typeof adminExpenseDecideAction_>) { return guard(() => adminExpenseDecideAction_(...a)); }
export async function receiptUrlAction(...a: Parameters<typeof receiptUrlAction_>) { return guard(() => receiptUrlAction_(...a)); }
export async function adminExceptionsAction(...a: Parameters<typeof adminExceptionsAction_>) { return guard(() => adminExceptionsAction_(...a)); }
export async function adminDataChecksAction(...a: Parameters<typeof adminDataChecksAction_>) { return guard(() => adminDataChecksAction_(...a)); }
export async function adminTodayAction(...a: Parameters<typeof adminTodayAction_>) { return guard(() => adminTodayAction_(...a)); }
export async function dayStepsGetAction(...a: Parameters<typeof dayStepsGetAction_>) { return guard(() => dayStepsGetAction_(...a)); }
export async function dayStepsSetAction(...a: Parameters<typeof dayStepsSetAction_>) { return guard(() => dayStepsSetAction_(...a)); }
export async function adminDayStepsAction(...a: Parameters<typeof adminDayStepsAction_>) { return guard(() => adminDayStepsAction_(...a)); }
export async function adminManualMatchesAction(...a: Parameters<typeof adminManualMatchesAction_>) { return guard(() => adminManualMatchesAction_(...a)); }
export async function rosterManualMarkAction(...a: Parameters<typeof rosterManualMarkAction_>) { return guard(() => rosterManualMarkAction_(...a)); }
export async function adminSettingsAction(...a: Parameters<typeof adminSettingsAction_>) { return guard(() => adminSettingsAction_(...a)); }
export async function adminSettingSetAction(...a: Parameters<typeof adminSettingSetAction_>) { return guard(() => adminSettingSetAction_(...a)); }
export async function adminFeedbackAction(...a: Parameters<typeof adminFeedbackAction_>) { return guard(() => adminFeedbackAction_(...a)); }
export async function feedbackPendingAction(...a: Parameters<typeof feedbackPendingAction_>) { return guard(() => feedbackPendingAction_(...a)); }
export async function feedbackGiveAction(...a: Parameters<typeof feedbackGiveAction_>) { return guard(() => feedbackGiveAction_(...a)); }
