"use server";

// 📋 06.12 (Tamuz): event crew → attendance → shifts. The RPCs (scripts/008) decide who may fill an event:
// admin, or a manager slot of that event. Shifts are created by the same createShiftsAction as manual entry
// (same pay rules, same mails, status pending → admin approves).
import { createClient } from "@/lib/supabase/server";
import { createShiftsAction } from "@/app/manager/add-shifts/actions";
import type { Roster, RosterRowInput } from "./types";

function heError(msg: string) {
  if (/already submitted/.test(msg)) return "האירוע הזה כבר נשלח למשכורות.";
  if (/forbidden/.test(msg)) return "רק מנהל/ת הצוות של האירוע או משרד יכולים למלא אותו.";
  if (/not claimed/.test(msg)) return "השליחה נקטעה. לרענן ולנסות שוב.";
  return msg;
}

const HHMM = /^\d{1,2}:\d{2}$/;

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

    const toShift = rows.filter((x) => {
      const r = byId.get(x.id);
      return r && (x.attendance === "arrived" || x.attendance === "late") && !r.has_shift;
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
            x.attendance === "late" ? `⏰ איחור${x.late_min ? ` ${x.late_min} דק'` : ""}` : "",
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
