"use server";

// 📄 08.12 (Tamuz): worker documents — Form 101 per tax year, ID photo, discharge certificate (released soldiers).
// The office reviews every file (approve / reject + reason). Every rule lives in the RPCs (scripts/035); here: calls + one mail.
import { createClient } from "@/lib/supabase/server";
import { sendEmail, workersDesk } from "@/lib/email/mailer";
import { remindMail } from "./remind";

export type DocKind = "form101" | "id_card" | "discharge" | "tax_coord";
export type DocStatus = "pending" | "unverified" | "approved" | "rejected" | "replaced" | "legacy";
export type MyDoc = { id: string; kind: DocKind; tax_year: number | null; status: DocStatus; reason: string | null; created_at: string; reviewed_at: string | null };
export type DocsStatus = {
  year: number; renew_year: number | null; tax_year: number; tax_coord: boolean | null; enforce_from: string; has_id_number: boolean; released_soldier: boolean | null;
  missing: string[]; blocked: boolean; urge: boolean; docs: MyDoc[];
  tax_due?: string | null; // 23.12: until this event day the tax approval may still be missing
};
export type QueueDoc = {
  id: string; kind: DocKind; tax_year: number | null; path: string; status: DocStatus; reason: string | null; auto_note: string | null; created_at: string;
  reviewed_at: string | null; reviewed_by_name: string | null; user_id: string; full_name: string; employee_number: number | null;
  phone: string | null; id_number: string | null; released_soldier: boolean | null;
};
export type YearRow = {
  user_id: string; full_name: string; employee_number: number | null; phone: string | null; role: string; email: string | null;
  released_soldier: boolean | null; last_shift: string | null; form101: DocStatus | null; id_card: DocStatus | null; discharge: DocStatus | null;
  tax_need: boolean | null; tax_coord: DocStatus | null;
};

/** 22.12: a file the browser check refused and that was not sent (only the reason is kept) */
export type TryRow = { id: number; kind: DocKind; tax_year: number | null; reason: string; created_at: string; full_name: string; phone: string | null; times: number };
/** 23.12: someone who still has something to do. next_event = already on an event that needs the documents */
export type RemindRow = { user_id: string; asked: string[]; has_email: boolean; next_event: string | null; last_at: string | null; times: number; recent: boolean };
/** 29.12: one worker's card for the office (SQL 047) */
export type CardDoc = {
  id: string; kind: DocKind; tax_year: number | null; status: DocStatus; reason: string | null; auto_note: string | null; created_at: string;
  reviewed_at: string | null; reviewed_by_name: string | null; uploaded_by_name: string | null;
};
export type WorkerCard = {
  user_id: string; full_name: string; employee_number: number | null; phone: string | null; email: string | null; id_number: string; exempt: boolean;
  year: number; tax_year: number; years: number[]; tax_need: boolean | null; released_soldier: boolean | null; missing: string[]; blocked: boolean;
  docs: CardDoc[]; log: { id: number; what: "upload" | "remove" | "tax" | "soldier"; detail: string | null; by_name: string | null; at: string }[];
};
export type DocsExtra = { old: QueueDoc[]; tries: TryRow[] };

const KIND_LABEL: Record<DocKind, string> = { form101: "טופס 101", id_card: "צילום תעודת זהות", discharge: "תעודת שחרור", tax_coord: "אישור תיאום מס" };

function he(msg: string) {
  const map: [RegExp, string][] = [
    [/bad year/, "אפשר להעלות רק לשנה הנוכחית (ומ-15.12 גם לשנה הבאה)."],
    [/id number missing/, "חסר מספר תעודת זהות בפרופיל. לעדכן בפרופיל ואז להעלות."],
    [/forbidden: path/, "הקובץ לא נשמר במקום הנכון. לנסות להעלות שוב."],
    [/file not uploaded/, "הקובץ לא עלה. לנסות שוב."],
    [/too many uploads/, "יותר מדי העלאות היום. לנסות מחר או לפנות למשרד."],
    [/answer required/, "צריך לבחור כן או לא."],
    [/reason required/, "חובה לכתוב סיבה."],
    [/bad list/, "רשימת השליחה לא תקינה. לרענן ולנסות שוב."],
    [/already approved/, "כבר יש מסמך מאושר. קובץ שלא זוהה לא מחליף אותו."],
    [/year taken/, "כבר יש לעובד/ת טופס 101 לשנה הזאת. לרענן ולבדוק."],
    [/not pending/, "המסמך כבר טופל. לרענן."],
    [/not found/, "המסמך לא נמצא."],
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

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://xtag-workforce.vercel.app").replace(/\/$/, "");

// ── the worker ────────────────────────────────────────────────────────────────
async function docsStatusAction_(): Promise<DocsStatus> {
  return await rpc<DocsStatus>("docs_status");
}
async function docsSetSoldierAction_(value: boolean): Promise<DocsStatus> {
  await rpc("docs_set_soldier", { p_value: value });
  return docsStatusAction_();
}
async function docsSetTaxCoordAction_(value: boolean): Promise<DocsStatus> {
  await rpc("docs_set_tax_coord", { p_value: value });
  return docsStatusAction_();
}
/** the file is already in storage (uploaded from the browser): register it for review */
async function docsSubmitAction_(kind: DocKind, year: number | null, path: string, ok: boolean, note: string): Promise<DocsStatus> {
  await rpc("docs_submit", { p_kind: kind, p_year: year, p_path: path, p_ok: ok, p_note: note });
  // 08.12 (Tamuz): no mail per upload — the office sees the queue in /admin/documents
  return docsStatusAction_();
}

/** 22.12: keep the reason of a refused file, so the office can help. Never the file itself. */
async function docsLogTryAction_(kind: DocKind, year: number | null, reason: string): Promise<null> {
  await rpc("docs_log_try", { p_kind: kind, p_year: year, p_reason: reason });
  return null;
}

// ── the office (admin) ────────────────────────────────────────────────────────
async function docsQueueAction_(): Promise<QueueDoc[]> {
  return (await rpc<QueueDoc[]>("docs_admin_queue")) ?? [];
}
/** 22.12: December forms filed under the wrong year + who got stuck */
async function docsExtraAction_(): Promise<DocsExtra> {
  return (await rpc<DocsExtra>("docs_admin_extra")) ?? { old: [], tries: [] };
}
/** the office read the form and says which year it is for: approved for that year */
async function docsFormYearAction_(id: string, year: number): Promise<null> {
  await rpc("docs_admin_form_year", { p_id: id, p_year: year });
  return null;
}
async function docsYearAction_(year: number): Promise<YearRow[]> {
  return (await rpc<YearRow[]>("docs_admin_year", { p_year: year })) ?? [];
}
async function docsUrlAction_(id: string): Promise<string> {
  const p = await rpc<{ bucket: string; path: string }>("docs_admin_path", { p_id: id });
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(p.bucket).createSignedUrl(p.path, 60 * 5);
  if (error || !data?.signedUrl) throw new Error("הקובץ לא נמצא באחסון.");
  return data.signedUrl;
}
async function docsDecideAction_(id: string, approve: boolean, reason: string): Promise<QueueDoc[]> {
  const res = await rpc<{ user_id: string; kind: DocKind; tax_year: number | null }>("docs_admin_decide", {
    p_id: id, p_approve: approve, p_reason: reason || null,
  });
  // only a rejection mails the worker (they must upload again); an approval is just visible on their page
  if (!approve) {
    try {
      const supabase = await createClient();
      const { data: u } = await supabase.from("users").select("email, full_name").eq("id", res.user_id).single();
      const what = KIND_LABEL[res.kind] + (res.tax_year ? ` לשנת ${res.tax_year}` : "");
      if (u?.email) {
        await sendEmail(u.email, `📄 צריך להעלות שוב: ${what}`, [
          `היי ${u.full_name || ""},`, "", `המשרד בדק את המסמך "${what}" ולא אישר אותו.`, `סיבה: ${reason}`, "",
          `להעלאה מחדש: ${site()}/worker/documents`, "", "תודה, צוות XTAG",
        ].join("\n"), workersDesk());
      }
    } catch (e) { console.error("docs mail:", e); } // a mail never undoes the decision
  }
  return docsQueueAction_();
}

// ── one worker's card (SQL 047) ───────────────────────────────────────────────
async function docsCardAction_(uid: string): Promise<WorkerCard> {
  return await rpc<WorkerCard>("docs_admin_card", { p_uid: uid });
}
/** the file is already in storage (uploaded from the office's browser). Approved in the name of whoever uploaded it; no mail */
async function docsCardSubmitAction_(uid: string, kind: DocKind, year: number | null, path: string, note: string): Promise<WorkerCard> {
  await rpc("docs_admin_submit", { p_uid: uid, p_kind: kind, p_year: year, p_path: path, p_note: note });
  return docsCardAction_(uid);
}
async function docsCardAnswerAction_(uid: string, what: "tax" | "soldier", value: boolean): Promise<WorkerCard> {
  await rpc("docs_admin_answer", { p_uid: uid, p_what: what, p_value: value });
  return docsCardAction_(uid);
}
async function docsCardRemoveAction_(uid: string, id: string, reason: string): Promise<WorkerCard> {
  await rpc("docs_admin_remove", { p_id: id, p_reason: reason });
  return docsCardAction_(uid);
}

// ── reminders (SQL 041) ───────────────────────────────────────────────────────
async function docsRemindListAction_(): Promise<RemindRow[]> {
  return (await rpc<RemindRow[]>("docs_admin_remind")) ?? [];
}
/** up to 5 people a call (the page calls again and again): one personal mail each. Answers go to clientops */
async function docsRemindSendAction_(ids: string[]): Promise<{ sent: string[]; failed: string[]; error: string }> {
  const list = await rpc<{ reminder: number; user_id: string; asked: string[]; email: string; full_name: string | null; next_event: string | null }[]>("docs_admin_remind_take", { p_ids: ids });
  const res = await Promise.all(list.map(async (p) => {
    const m = remindMail(p.full_name, p.asked, p.next_event, site());
    return { ...p, ...(await sendEmail(p.email, m.subject, m.text, workersDesk())) };
  }));
  const bad = res.filter((r) => !r.ok);
  if (bad.length) await rpc("docs_admin_remind_failed", { p_ids: bad.map((b) => b.reminder) });
  return { sent: res.filter((r) => r.ok).map((r) => r.user_id), failed: bad.map((b) => b.user_id), error: bad[0]?.error ?? "" };
}
/** the same mail with sample content, only to the admin who asks */
async function docsRemindTestAction_(): Promise<string> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) throw new Error("אין מייל לחשבון שלך.");
  await rpc("docs_admin_remind"); // admins only
  const y = new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0);
  const m = remindMail("דוגמה", [`form101:${y}`, "id_card", "tax", "soldier"], null, site());
  const r = await sendEmail(user.email, "[ניסיון] " + m.subject, m.text, workersDesk());
  if (!r.ok) throw new Error("המייל לא נשלח: " + r.error);
  return user.email;
}

// ---- production hides thrown messages from server actions → every action RETURNS its error (see actions.ts)
type ActErr = { __error: string };
async function guard<T>(f: () => Promise<T>): Promise<T | ActErr> {
  try { return await f(); } catch (e: any) { return { __error: String(e?.message || e || "שגיאה") }; }
}
export async function docsStatusAction() { return guard(() => docsStatusAction_()); }
export async function docsSetSoldierAction(...a: Parameters<typeof docsSetSoldierAction_>) { return guard(() => docsSetSoldierAction_(...a)); }
export async function docsSetTaxCoordAction(...a: Parameters<typeof docsSetTaxCoordAction_>) { return guard(() => docsSetTaxCoordAction_(...a)); }
export async function docsSubmitAction(...a: Parameters<typeof docsSubmitAction_>) { return guard(() => docsSubmitAction_(...a)); }
export async function docsLogTryAction(...a: Parameters<typeof docsLogTryAction_>) { return guard(() => docsLogTryAction_(...a)); }
export async function docsExtraAction() { return guard(() => docsExtraAction_()); }
export async function docsFormYearAction(...a: Parameters<typeof docsFormYearAction_>) { return guard(() => docsFormYearAction_(...a)); }
export async function docsRemindListAction() { return guard(() => docsRemindListAction_()); }
export async function docsRemindSendAction(...a: Parameters<typeof docsRemindSendAction_>) { return guard(() => docsRemindSendAction_(...a)); }
export async function docsRemindTestAction() { return guard(() => docsRemindTestAction_()); }
export async function docsQueueAction() { return guard(() => docsQueueAction_()); }
export async function docsYearAction(...a: Parameters<typeof docsYearAction_>) { return guard(() => docsYearAction_(...a)); }
export async function docsUrlAction(...a: Parameters<typeof docsUrlAction_>) { return guard(() => docsUrlAction_(...a)); }
export async function docsDecideAction(...a: Parameters<typeof docsDecideAction_>) { return guard(() => docsDecideAction_(...a)); }
export async function docsCardAction(...a: Parameters<typeof docsCardAction_>) { return guard(() => docsCardAction_(...a)); }
export async function docsCardSubmitAction(...a: Parameters<typeof docsCardSubmitAction_>) { return guard(() => docsCardSubmitAction_(...a)); }
export async function docsCardAnswerAction(...a: Parameters<typeof docsCardAnswerAction_>) { return guard(() => docsCardAnswerAction_(...a)); }
export async function docsCardRemoveAction(...a: Parameters<typeof docsCardRemoveAction_>) { return guard(() => docsCardRemoveAction_(...a)); }
