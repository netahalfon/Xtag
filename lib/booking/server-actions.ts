"use server";

// 🙋 08.12 (Tamuz): shift requests. Only the 5 in booking_priority ask for a free calendar slot (per day, any role);
// an ADMIN approves; the Academy writes it to the calendar. Every rule lives in the RPCs (scripts/022); here: calls + mails.
import { createClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/mailer";

export type BookingSlot = {
  slot_id: string; event_name: string; event_date: string; location: string; role: string; is_manager_role: boolean;
  start: string; end: string; quote: string; hours: number;
};
export type BoardSlot = BookingSlot & { expected_pay: number; my_request: { id: string; status: string } | null };
export type MyRequest = BookingSlot & {
  request_id: string; status: "pending" | "approved" | "rejected" | "withdrawn" | "cancelled"; reason: string | null;
  decided_by_name: string | null; created_at: string; calendar: "pending" | "done" | "failed" | null; can_cancel: boolean;
};
export type Board = { tier: number; slots: BoardSlot[]; mine: MyRequest[] };
export type AdminRequest = BookingSlot & {
  request_id: string; status: MyRequest["status"]; created_at: string; decided_at: string | null; decided_by_name: string | null;
  reason: string | null; calendar: "pending" | "done" | "failed" | null; calendar_kind: "assign" | "unassign" | null;
  calendar_note: string | null; slot_open: boolean; user_id: string; full_name: string; phone: string | null;
  employee_number: number | null; tier: number | null; rivals: number; same_day: number;
};

function he(msg: string) {
  const map: [RegExp, string][] = [
    [/not eligible/, "בקשת שיבוץ פתוחה כרגע רק למנהלי הצוות שבתעדוף."],
    [/docs missing/, "חסרים מסמכים חובה לאירועים מ-1.1.2027: טופס 101 לשנת האירוע, צילום ת״ז, ואם צריך גם תיאום מס ותעודת שחרור. להשלים בעמוד \"המסמכים שלי\"."],
    [/ack required/, "צריך לאשר את קוד הלבוש והנהלים לפני הבקשה."],
    [/slot not open/, "המשבצת כבר לא פנויה (אוישה או נסגרה). לרענן את הלוח."],
    [/already requested/, "כבר ביקשת את המשבצת הזו."],
    [/overlap/, "יש לך כבר בקשה או משמרת באותו יום בשעות חופפות."],
    [/late cancel/, "פחות מ-48 שעות לפני המשמרת: ביטול רק דרך המשרד ועם מחליף/ה. המשרד קיבל התראה."],
    [/not active/, "הבקשה כבר לא פעילה."],
    [/not pending/, "הבקשה כבר טופלה. לרענן."],
    [/slot taken/, "המשבצת כבר אושרה למישהו/י אחר/ת."],
    [/slot closed/, "המשבצת אוישה ביומן ע״י המשרד בינתיים."],
    [/reason required/, "חובה לכתוב סיבה."],
    [/not found/, "הבקשה לא נמצאה."],
    [/not authenticated|jwt/i, "החיבור פג. להתחבר מחדש ולנסות שוב."],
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

const fmtDate = (d: string) => d.split("-").reverse().join(".");
const slotLine = (s: BookingSlot) =>
  `${s.event_name || "אירוע"} · ${fmtDate(s.event_date)} · ${s.start || "?"}–${s.end || "?"} · ${s.role || "משבצת"}${s.location ? " · " + s.location : ""}`;
const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://xtag-workforce.vercel.app").replace(/\/$/, "");
const officeTo = () => process.env.ADMIN_EMAIL || process.env.EMAIL || "";

async function me() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) throw new Error("Not authenticated");
  const { data } = await supabase.from("users").select("id, full_name, email").eq("id", auth.user.id).single();
  return { id: auth.user.id, name: data?.full_name || data?.email || "מנהל/ת צוות", email: data?.email || "" };
}

/** a mail never undoes the action */
async function mail(to: string | string[], subject: string, lines: string[]) {
  try { if ((Array.isArray(to) ? to.length : to)) await sendEmail(to, subject, lines.join("\n")); }
  catch (e) { console.error("booking mail:", e); }
}

async function emailsOf(ids: string[]): Promise<Record<string, { email: string; name: string }>> {
  if (!ids.length) return {};
  const supabase = await createClient();
  const { data } = await supabase.from("users").select("id, email, full_name").in("id", ids); // admin reads all users
  const out: Record<string, { email: string; name: string }> = {};
  (data ?? []).forEach((u: any) => { out[u.id] = { email: u.email || "", name: u.full_name || "" }; });
  return out;
}

// ── the team manager ──────────────────────────────────────────────────────────
async function bookingEligibleAction_(): Promise<boolean> {
  try { return !!(await rpc<boolean>("booking_eligible")); } catch { return false; }
}

async function bookingBoardAction_(): Promise<Board> {
  return (await rpc<Board>("booking_board")) ?? { tier: 0, slots: [], mine: [] };
}

async function bookingRequestAction_(slotId: string, ack: boolean): Promise<Board> {
  await rpc("booking_request", { p_slot: slotId, p_ack: !!ack });
  // 08.12 (Tamuz): no mail per request — the office sees them in /admin/booking
  return bookingBoardAction_();
}

async function bookingCancelAction_(requestId: string): Promise<Board> {
  const m = await me();
  const before = await bookingBoardAction_();
  const s = before.mine.find((x) => x.request_id === requestId);
  try {
    await rpc<string>("booking_cancel", { p_req: requestId }); // a normal cancel (>48h) needs no mail: the slot just reopens
  } catch (e: any) {
    if (/48/.test(String(e?.message)) && s) {
      await mail(officeTo(), `🚨 ביטול מאוחר: ${m.name} · ${s.event_name} ${fmtDate(s.event_date)}`, [
        `🚨 ${m.name} ניסה/תה לבטל פחות מ-48 שעות לפני המשמרת:`,
        slotLine(s),
        "",
        "הביטול לא בוצע בפורטל. לטפל במחליף/ה, ואם צריך לבטל ב-" + `${site()}/admin/booking`,
      ]);
    }
    throw e;
  }
  return bookingBoardAction_();
}

// ── the office (admin) ────────────────────────────────────────────────────────
async function bookingAdminListAction_(): Promise<AdminRequest[]> {
  return (await rpc<AdminRequest[]>("booking_admin_list")) ?? [];
}

async function bookingDecideAction_(requestId: string, approve: boolean, reason: string): Promise<AdminRequest[]> {
  const list = await bookingAdminListAction_();
  const r = list.find((x) => x.request_id === requestId);
  const res = await rpc<{ status: string; user_id: string; auto_rejected: string[] }>("booking_decide", {
    p_req: requestId, p_approve: approve, p_reason: reason || null,
  });
  if (r) {
    const ids = [res.user_id];
    const who = await emailsOf(ids);
    const req = who[res.user_id];
    if (req?.email) {
      await mail(req.email, approve ? `✅ שובצת: ${r.event_name} ${fmtDate(r.event_date)}` : `❌ בקשת השיבוץ לא אושרה: ${r.event_name} ${fmtDate(r.event_date)}`, approve
        ? [`היי ${req.name || ""},`, "", "בקשת השיבוץ שלך אושרה ✅", slotLine(r), "", "המשמרת נכנסת ליומן האירועים תוך כ-10 דקות.",
           "ביטול: עד 48 שעות לפני המשמרת דרך הפורטל; אחר כך רק דרך המשרד ועם מחליף/ה.", "", `המשמרות שלי: ${site()}/manager/booking`]
        : [`היי ${req.name || ""},`, "", "בקשת השיבוץ שלך לא אושרה:", slotLine(r), reason ? `סיבה: ${reason}` : "", "", `משבצות פנויות נוספות: ${site()}/manager/booking`]);
    }
    // the other requesters of this slot get no mail: their board shows it (08.12, Tamuz: fewer mails)
  }
  return bookingAdminListAction_();
}

async function bookingAdminCancelAction_(requestId: string, reason: string): Promise<AdminRequest[]> {
  const list = await bookingAdminListAction_();
  const r = list.find((x) => x.request_id === requestId);
  const userId = await rpc<string>("booking_admin_cancel", { p_req: requestId, p_reason: reason });
  if (r) {
    const u = (await emailsOf([userId]))[userId];
    if (u?.email) {
      await mail(u.email, `⚠️ המשמרת בוטלה: ${r.event_name} ${fmtDate(r.event_date)}`, [
        `היי ${u.name || ""},`, "", "המשרד ביטל את המשמרת:", slotLine(r), `סיבה: ${reason}`, "", "המשבצת תוסר מהיומן אוטומטית.",
      ]);
    }
  }
  return bookingAdminListAction_();
}

// ---- production hides thrown messages from server actions → every action RETURNS its error (see actions.ts)
type ActErr = { __error: string };
async function guard<T>(f: () => Promise<T>): Promise<T | ActErr> {
  try { return await f(); } catch (e: any) { return { __error: String(e?.message || e || "שגיאה") }; }
}
export async function bookingEligibleAction() { return guard(() => bookingEligibleAction_()); }
export async function bookingBoardAction() { return guard(() => bookingBoardAction_()); }
export async function bookingRequestAction(...a: Parameters<typeof bookingRequestAction_>) { return guard(() => bookingRequestAction_(...a)); }
export async function bookingCancelAction(...a: Parameters<typeof bookingCancelAction_>) { return guard(() => bookingCancelAction_(...a)); }
export async function bookingAdminListAction() { return guard(() => bookingAdminListAction_()); }
export async function bookingDecideAction(...a: Parameters<typeof bookingDecideAction_>) { return guard(() => bookingDecideAction_(...a)); }
export async function bookingAdminCancelAction(...a: Parameters<typeof bookingAdminCancelAction_>) { return guard(() => bookingAdminCancelAction_(...a)); }
