"use server";

// 📋 06.12 (Tamuz): event crew → attendance → shifts. The RPCs (scripts/008) decide who may fill an event:
// admin, or a manager slot of that event. Shifts are created by the same createShiftsAction as manual entry
// (same pay rules, same mails, status pending → admin approves).
import { createClient } from "@/lib/supabase/server";
import { createShiftsAction } from "@/app/manager/add-shifts/actions";
import type { DayShift, RetroEvent, RetroPull, Roster, RosterRowInput, WorkerHistory } from "./types";

function heError(msg: string) {
  if (/not authenticated|jwt|JWT|session/i.test(msg)) return "החיבור פג. לרענן את הדף ולהתחבר מחדש (הסימונים שמורים בטלפון).";
  if (/already submitted/.test(msg)) return "האירוע הזה כבר נשלח למשכורות.";
  if (/Worker not found/.test(msg)) return "עובד/ת מהרשימה לא נמצא/ה בפורטל. לפנות למשרד.";
  if (/hourly rate/.test(msg)) return "חסר תעריף שעתי לאחד/ת העובדים. לפנות למשרד.";
  if (/No valid assigned workers/.test(msg)) return "אין למי ליצור משמרת (חסרות שעות?).";
  if (/fetch failed|network|Failed to fetch/i.test(msg)) return "אין חיבור כרגע. לנסות שוב בעוד רגע (הסימונים שמורים בטלפון).";
  if (/forbidden/.test(msg)) return "רק מנהל/ת הצוות של האירוע או משרד יכולים למלא אותו.";
  if (/not claimed/.test(msg)) return "השליחה נקטעה. לרענן ולנסות שוב.";
  if (/rating required/.test(msg)) return "חסר דירוג ⭐ למי שהגיע/ה.";
  if (/review required/.test(msg)) return "בדירוג של 1, 2 או 5 כוכבים צריך משפט על העבודה.";
  // ✍️ 08.12: crew changes
  if (/already in crew/.test(msg)) return "העובד/ת כבר בצוות של האירוע הזה.";
  if (/bad time/.test(msg)) return "שעות לא תקינות (צריך התחלה וסיום).";
  if (/docs missing/.test(msg)) return "לעובד/ת חסרים מסמכים חובה (טופס 101 לשנת האירוע, צילום ת״ז, ואם צריך תיאום מס ותעודת שחרור). אחרי שיועלו ב\"המסמכים שלי\" אפשר לשבץ.";
  { const m = /blacklisted (\w+)/.exec(msg); if (m) return `⚠️ העובד/ת ברשימה השחורה (${m[1] === "block" ? "⛔ חסום/ה" : "לבדוק"}).`; }
  if (/not yourself/.test(msg)) return "אי אפשר להחליף או להוריד את עצמך. לפנות למשרד.";
  if (/reason required/.test(msg)) return "לכתוב בקצרה למה מורידים.";
  if (/event closed/.test(msg)) return "האירוע כבר נשלח (או בשליחה): אי אפשר לשנות את הצוות.";
  if (/manual closed/.test(msg)) return "המשרד סימן שהצוות של האירוע הזה כבר הוזן ידנית. אם זו טעות, לפנות למשרד.";
  if (/window closed/.test(msg)) return "עברו יותר משבועיים מהאירוע: ההזנה נסגרה. לפנות למשרד.";
  if (/bad quote/.test(msg)) return "מספר פרויקט לא תקין.";
  if (/too many pulls/.test(msg)) return "יותר מדי משיכות בשעה האחרונה. לנסות שוב מאוחר יותר.";
  if (/event not found/.test(msg)) return "האירוע לא נמצא (אולי נמחק מהיומן). לרענן את הדף.";
  if (/same worker/.test(msg)) return "זה אותו עובד/ת.";
  if (/row not in crew/.test(msg)) return "אפשר להחליף רק מישהו מהצוות.";
  return msg;
}

const HHMM = /^\d{1,2}:\d{2}$/;
const CAME = ["arrived", "late", "early"];
const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const REVIEW_REQUIRED = [1, 2, 5];

async function listRostersAction_(): Promise<Roster[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_list");
  if (error) throw new Error(heError(error.message));
  return (data ?? []) as Roster[];
}

/** Save the marks during the event (on site), without sending anything. */
async function saveRosterAction_(rosterId: string, rows: RosterRowInput[]): Promise<Roster> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_save", { p_roster: rosterId, p_rows: rows });
  if (error) throw new Error(heError(error.message));
  return data as Roster;
}

/**
 * Send to payroll: claim the event (one submit per event-day), create the shifts of whoever came,
 * then close it with the attendance (no-show → ⚠️ on the staff blacklist, in the RPC).
 */
async function submitRosterAction_(rosterId: string, rows: RosterRowInput[], retro = false) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) throw new Error(heError("not authenticated"));
  const { data: meRole } = await supabase.from("users").select("role").eq("id", auth.user.id).single();
  const isAdmin = meRole?.role === "admin";

  const { data: claimed, error: claimErr } = await supabase.rpc("roster_claim", { p_roster: rosterId });
  if (claimErr) throw new Error(heError(claimErr.message));
  const roster = claimed as Roster;
  const byId = new Map(roster.rows.map((r) => [r.id, r]));

  try {
    const missing = roster.rows.filter((r) => r.mgr_change !== "removed" && !rows.find((x) => x.id === r.id)?.attendance);
    if (missing.length) throw new Error(`חסר סימון נוכחות ל-${missing.length} מהצוות.`);
    // ⭐ checked here too, before any shift is created (the RPC checks again on finish)
    for (const x of rows) {
      const r = byId.get(x.id);
      // a no-show = ⭐ 1 "עריק/ה" automatically (the RPC sets it) + a sentence: what happened
      if (r && x.attendance === "no_show" && (r.worker_id || x.worker_id) !== auth.user.id && !(x.review || "").trim())
        throw new Error(`${r.full_name || "עובד/ת"}: לא הגיע/ה — לכתוב משפט הסבר.`);
      if (!r || !CAME.includes(x.attendance || "")) continue;
      // your own row (team manager, not admin): the hours come from your scans / the plan — nothing to check here
      if (!isAdmin && (r.worker_id || x.worker_id) === auth.user.id) continue;
      // late → the hour they started; released early → the hour they finished (the pay follows the real hours)
      if (x.attendance === "late" && (!x.actual_start || !HHMM.test(x.actual_start) || x.actual_start === r.planned_start))
        throw new Error(`${r.full_name || "עובד/ת"}: איחר/ה — לציין באיזו שעה התחיל/ה.`);
      if (x.attendance === "early" && (!x.actual_end || !HHMM.test(x.actual_end) || x.actual_end === r.planned_end))
        throw new Error(`${r.full_name || "עובד/ת"}: שוחרר/ה מוקדם — לציין באיזו שעה סיים/ה.`);
      if ((r.worker_id || x.worker_id) === auth.user.id) continue;
      if (!x.rating) throw new Error(`${r.full_name || "עובד/ת"}: חסר דירוג ⭐.`);
      if (REVIEW_REQUIRED.includes(x.rating) && !(x.review || "").trim()) throw new Error(`${r.full_name || "עובד/ת"}: בדירוג הזה צריך משפט על העבודה.`);
    }

    // one shift per worker per event: a walk-in (QR extra) row and a crew row of the same person → keep the crew row
    // (review 07.12 #4); a worker who already has a shift from another row of this event is skipped too
    const already = new Set(roster.rows.filter((r) => r.has_shift && r.worker_id).map((r) => r.worker_id as string));
    const seen = new Set<string>();
    let toShift = rows
      .filter((x) => {
        const r = byId.get(x.id);
        return r && r.mgr_change !== "removed" && CAME.includes(x.attendance || "") && !r.has_shift;
      })
      .sort((a, b) => Number(!!byId.get(a.id)!.is_extra) - Number(!!byId.get(b.id)!.is_extra))
      .filter((x) => {
        const wid = byId.get(x.id)!.worker_id || x.worker_id;
        if (!wid) return true; // caught by the check below
        if (already.has(wid) || seen.has(wid)) return false;
        seen.add(wid);
        return true;
      });
    // 🕓 11.12 retro: someone who already has another shift that day (a manual entry under another name, or another event)
    // gets a second one only if the sender said so — otherwise the same work could be paid twice
    if (retro && toShift.length) {
      const wid = (x: RosterRowInput) => (byId.get(x.id)!.worker_id || x.worker_id) as string;
      const { data: day, error: dayErr } = await supabase.rpc("roster_day_shifts", { p_roster: rosterId, p_workers: toShift.map(wid).filter(Boolean) });
      if (dayErr) throw new Error(dayErr.message);
      const has = new Set(((day ?? []) as DayShift[]).map((d) => d.worker_id));
      for (const x of toShift) {
        if (has.has(wid(x)) && x.dup !== "skip" && x.dup !== "add")
          throw new Error(`${byId.get(x.id)!.full_name || "עובד/ת"}: כבר יש משמרת ביום הזה — לבחור אם להוסיף עוד אחת.`);
      }
      toShift = toShift.filter((x) => !(has.has(wid(x)) && x.dup === "skip"));
    }
    // 🔒 07.12 review: a team manager's own hours = the server's (their scans / the plan), never what the page sent
    const hrs = (x: RosterRowInput) => {
      const r = byId.get(x.id)!;
      const own = !isAdmin && (r.worker_id || x.worker_id) === auth.user.id;
      return own ? { s: r.actual_start || r.planned_start, e: r.actual_end || r.planned_end }
                 : { s: x.actual_start || r.planned_start, e: x.actual_end || r.planned_end };
    };
    for (const x of toShift) {
      const r = byId.get(x.id)!;
      if (!(r.worker_id || x.worker_id)) throw new Error(`${r.full_name || "עובד/ת"}: לא רשום/ה בפורטל. לבחור עובד/ת מהרשימה.`);
      const { s, e } = hrs(x);
      if (!s || !e || !HHMM.test(s) || !HHMM.test(e)) throw new Error(`${r.full_name}: חסרות שעות התחלה/סיום.`);
    }

    const managers = roster.rows.filter((r) => r.is_manager && r.full_name).map((r) => r.full_name);
    const { data: me } = await supabase.from("users").select("full_name, email").eq("id", auth.user.id).single();
    const teamManager = managers.join(", ") || me?.full_name || me?.email || "—";

    if (toShift.length) {
      await createShiftsAction({
        eventDate: roster.event_date,
        eventLocation: roster.location || roster.event_name || "—",
        eventName: roster.event_name,
        teamManager,
        assignedWorkers: toShift.map((x) => {
          const r = byId.get(x.id)!;
          const notes = [
            x.attendance === "late" && x.actual_start && r.planned_start && mins(x.actual_start) > mins(r.planned_start)
              ? `⏰ איחור ${mins(x.actual_start) - mins(r.planned_start)} דק'` : x.attendance === "late" ? "⏰ איחור" : "",
            x.attendance === "early" ? `🏁 שוחרר/ה מוקדם ב-${x.actual_end}` : "",
            // 08.12: the manager's note is office-only → it stays on the roster, not on the worker's own shift row
            "📋 מהצוות באקדמיה",
          ].filter(Boolean).join(" · ");
          return {
            workerId: (r.worker_id || x.worker_id) as string,
            startTime: hrs(x).s as string,
            endTime: hrs(x).e as string,
            role: r.is_manager ? ("מנהל" as const) : ("דייל" as const),
            notes,
          };
        }),
      });
    }

    const created = new Set(toShift.map((x) => x.id));
    const { data: fin, error: finErr } = await supabase.rpc("roster_finish", {
      p_roster: rosterId,
      p_rows: rows.map((x) => ({ ...x, shift_created: created.has(x.id) })),
    });
    if (finErr) throw new Error(heError(finErr.message));
    return { ok: true, shifts: toShift.length, flagged: Number((fin as any)?.flagged ?? 0) };
  } catch (e: any) {
    // nothing was sent (or the shifts failed): open the event again so it can be fixed and sent
    await supabase.rpc("roster_release", { p_roster: rosterId });
    throw new Error(heError(e?.message || "לא נשלח"));
  }
}

/** 🕓 11.12 (Tamuz): retro entry — past events (14 days) that have no roster yet; opening one makes it a normal roster. */
async function listRetroAction_(): Promise<RetroEvent[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("retro_list");
  if (error) throw new Error(heError(error.message));
  return (data ?? []) as RetroEvent[];
}
async function openRetroAction_(srcEventId: string): Promise<Roster> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("retro_open", { p_src: srcEventId });
  if (error) throw new Error(heError(error.message));
  return data as Roster;
}
/** 🕓 SQL 026: ask the Academy for one project now (it answers within a minute or two). */
async function retroPullAction_(quote: string): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("retro_pull", { p_quote: quote });
  if (error) throw new Error(heError(error.message));
  return data as string;
}
async function retroPullStatusAction_(id: string): Promise<RetroPull> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("retro_pull_status", { p_id: id });
  if (error) throw new Error(heError(error.message));
  return data as RetroPull;
}
async function dayShiftsAction_(rosterId: string, workerIds: string[]): Promise<DayShift[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_day_shifts", { p_roster: rosterId, p_workers: workerIds });
  if (error) throw new Error(heError(error.message));
  return (data ?? []) as DayShift[];
}

/** ✍️ 08.12 (Tamuz): the event's team manager (or an admin) changes the crew — the RPCs check who and when. */
async function crewAddAction_(rosterId: string, workerId: string, role: string, start: string, end: string, force = false): Promise<Roster> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_crew_add", { p_roster: rosterId, p_worker: workerId, p_role: role, p_start: start, p_end: end, p_force: force });
  if (error) throw new Error(heError(error.message));
  return data as Roster;
}
async function crewReplaceAction_(rowId: string, workerId: string, reason: string, force = false): Promise<Roster> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_crew_replace", { p_row: rowId, p_worker: workerId, p_reason: reason, p_force: force });
  if (error) throw new Error(heError(error.message));
  return data as Roster;
}
async function crewRemoveAction_(rowId: string, reason: string): Promise<Roster> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_crew_remove", { p_row: rowId, p_reason: reason });
  if (error) throw new Error(heError(error.message));
  return data as Roster;
}

/** ⭐ Admin only (the RPC checks): a worker's score + every sent event with its rating and review. */
async function workerHistoryAction_(workerId: string): Promise<WorkerHistory> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("worker_history", { p_worker: workerId });
  if (error) throw new Error(heError(error.message));
  return (data ?? { score: null, events: [] }) as WorkerHistory;
}


// ---- 07.12: production hides thrown messages from server actions → every action RETURNS its error instead.
// The client wrappers in the sibling module turn it back into a thrown Error with the Hebrew text.
type ActErr = { __error: string };
async function guard<T>(f: () => Promise<T>): Promise<T | ActErr> {
  try { return await f(); } catch (e: any) { return { __error: String(e?.message || e || "שגיאה") }; }
}
export async function listRostersAction(...a: Parameters<typeof listRostersAction_>) { return guard(() => listRostersAction_(...a)); }
export async function saveRosterAction(...a: Parameters<typeof saveRosterAction_>) { return guard(() => saveRosterAction_(...a)); }
export async function submitRosterAction(...a: Parameters<typeof submitRosterAction_>) { return guard(() => submitRosterAction_(...a)); }
export async function listRetroAction(...a: Parameters<typeof listRetroAction_>) { return guard(() => listRetroAction_(...a)); }
export async function openRetroAction(...a: Parameters<typeof openRetroAction_>) { return guard(() => openRetroAction_(...a)); }
export async function retroPullAction(...a: Parameters<typeof retroPullAction_>) { return guard(() => retroPullAction_(...a)); }
export async function retroPullStatusAction(...a: Parameters<typeof retroPullStatusAction_>) { return guard(() => retroPullStatusAction_(...a)); }
export async function dayShiftsAction(...a: Parameters<typeof dayShiftsAction_>) { return guard(() => dayShiftsAction_(...a)); }
export async function workerHistoryAction(...a: Parameters<typeof workerHistoryAction_>) { return guard(() => workerHistoryAction_(...a)); }
export async function crewAddAction(...a: Parameters<typeof crewAddAction_>) { return guard(() => crewAddAction_(...a)); }
export async function crewReplaceAction(...a: Parameters<typeof crewReplaceAction_>) { return guard(() => crewReplaceAction_(...a)); }
export async function crewRemoveAction(...a: Parameters<typeof crewRemoveAction_>) { return guard(() => crewRemoveAction_(...a)); }
