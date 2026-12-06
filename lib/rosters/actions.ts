"use server";

// 📋 06.12 (Tamuz): event crew → attendance → shifts. The RPCs (scripts/008) decide who may fill an event:
// admin, or a manager slot of that event. Shifts are created by the same createShiftsAction as manual entry
// (same pay rules, same mails, status pending → admin approves).
import { createClient } from "@/lib/supabase/server";
import { createShiftsAction } from "@/app/manager/add-shifts/actions";
import type { Roster, RosterRowInput, WorkerHistory } from "./types";

function heError(msg: string) {
  if (/already submitted/.test(msg)) return "האירוע הזה כבר נשלח למשכורות.";
  if (/forbidden/.test(msg)) return "רק מנהל/ת הצוות של האירוע או משרד יכולים למלא אותו.";
  if (/not claimed/.test(msg)) return "השליחה נקטעה. לרענן ולנסות שוב.";
  if (/rating required/.test(msg)) return "חסר דירוג ⭐ למי שהגיע/ה.";
  if (/review required/.test(msg)) return "בדירוג של 1, 2 או 5 כוכבים צריך משפט על העבודה.";
  return msg;
}

const HHMM = /^\d{1,2}:\d{2}$/;
const CAME = ["arrived", "late", "early"];
const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const REVIEW_REQUIRED = [1, 2, 5];

export async function listRostersAction(): Promise<Roster[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_list");
  if (error) throw new Error(heError(error.message));
  return (data ?? []) as Roster[];
}

/** Save the marks during the event (on site), without sending anything. */
export async function saveRosterAction(rosterId: string, rows: RosterRowInput[]): Promise<Roster> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("roster_save", { p_roster: rosterId, p_rows: rows });
  if (error) throw new Error(heError(error.message));
  return data as Roster;
}

/**
 * Send to payroll: claim the event (one submit per event-day), create the shifts of whoever came,
 * then close it with the attendance (no-show → ⚠️ on the staff blacklist, in the RPC).
 */
export async function submitRosterAction(rosterId: string, rows: RosterRowInput[]) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) throw new Error("Not authenticated");

  const { data: claimed, error: claimErr } = await supabase.rpc("roster_claim", { p_roster: rosterId });
  if (claimErr) throw new Error(heError(claimErr.message));
  const roster = claimed as Roster;
  const byId = new Map(roster.rows.map((r) => [r.id, r]));

  try {
    const missing = roster.rows.filter((r) => !rows.find((x) => x.id === r.id)?.attendance);
    if (missing.length) throw new Error(`חסר סימון נוכחות ל-${missing.length} מהצוות.`);
    // ⭐ checked here too, before any shift is created (the RPC checks again on finish)
    for (const x of rows) {
      const r = byId.get(x.id);
      // a no-show = ⭐ 1 "נפל מהעמדה" automatically (the RPC sets it) + a sentence: what happened
      if (r && x.attendance === "no_show" && (r.worker_id || x.worker_id) !== auth.user.id && !(x.review || "").trim())
        throw new Error(`${r.full_name || "עובד/ת"}: לא הגיע/ה — לכתוב משפט הסבר.`);
      if (!r || !CAME.includes(x.attendance || "")) continue;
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
    const toShift = rows
      .filter((x) => {
        const r = byId.get(x.id);
        return r && CAME.includes(x.attendance || "") && !r.has_shift;
      })
      .sort((a, b) => Number(!!byId.get(a.id)!.is_extra) - Number(!!byId.get(b.id)!.is_extra))
      .filter((x) => {
        const wid = byId.get(x.id)!.worker_id || x.worker_id;
        if (!wid) return true; // caught by the check below
        if (already.has(wid) || seen.has(wid)) return false;
        seen.add(wid);
        return true;
      });
    for (const x of toShift) {
      const r = byId.get(x.id)!;
      if (!(r.worker_id || x.worker_id)) throw new Error(`${r.full_name || "עובד/ת"}: לא רשום/ה בפורטל. לבחור עובד/ת מהרשימה.`);
      const s = x.actual_start || r.planned_start, e = x.actual_end || r.planned_end;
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
            (x.note || "").trim(),
            "📋 מהצוות באקדמיה",
          ].filter(Boolean).join(" · ");
          return {
            workerId: (r.worker_id || x.worker_id) as string,
            startTime: (x.actual_start || r.planned_start) as string,
            endTime: (x.actual_end || r.planned_end) as string,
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

/** ⭐ Admin only (the RPC checks): a worker's score + every sent event with its rating and review. */
export async function workerHistoryAction(workerId: string): Promise<WorkerHistory> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("worker_history", { p_worker: workerId });
  if (error) throw new Error(heError(error.message));
  return (data ?? { score: null, events: [] }) as WorkerHistory;
}
