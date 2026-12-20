"use server";

import { createClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/mailer";
import { shiftApproved, shiftRejected } from "@/lib/email/templates";
import type { Shift } from "@/types/shift";

async function assertAdmin() {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    console.error("❌ assertAdmin: Not authenticated");
    throw new Error("Not authenticated");
  }

  const { data, error } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .single();

  if (error || !data || data.role !== "admin") {
    console.error("❌ assertAdmin: Not authorized", {
      userId: user.id,
      role: data?.role,
    });
    throw new Error("Not authorized (admin only)");
  }

  console.log("✅ assertAdmin: Authorized admin", user.id);
  return supabase;
}

// ✅ Update shift (admin only)
export async function updateShift(updated: Shift) {
  console.log("🟡 updateShift: START", {
    shiftId: updated.id,
  });

  const supabase = await assertAdmin();

  const { data: existing } = await supabase
    .from("shifts")
    .select("status, worker:users!shifts_worker_id_fkey(email, full_name)")
    .eq("id", updated.id)
    .single();

  const { error } = await supabase
    .from("shifts")
    .update({
      shift_date: updated.shift_date,
      event_name: updated.event_name,
      location: updated.location,
      manager: updated.manager,
      role: updated.role,
      start_time: updated.start_time,
      end_time: updated.end_time,
      total_hours: updated.total_hours,
      hourly_rate: updated.hourly_rate,
      wage_bonus: updated.wage_bonus,
      travel_amount: updated.travel_amount,
      shift_pay_total: updated.shift_pay_total,
      status: updated.status,
      notes: updated.notes?.trim() ? updated.notes : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", updated.id);

  if (error) {
    console.error("❌ updateShift: FAILED", {
      shiftId: updated.id,
      error: error.message,
    });
    return { ok: false as const, error: /paid month locked/.test(error.message) ? "המשמרת כבר שולמה (דוח השכר של החודש הורד). אי אפשר לשנות בה שעות, תעריף או סכומים, לבטל את האישור או למחוק אותה. תיקון נכנס כמשמרת השלמה בחודש הבא." : "לא נשמר: " + error.message };
  }

  console.log("✅ updateShift: SUCCESS", {
    shiftId: updated.id,
  });

  try {
    const prevStatus = existing?.status;
    const workerEmail = (existing as any)?.worker?.email as string | undefined;

    if (workerEmail && prevStatus && prevStatus !== updated.status) {
      if (updated.status === "approved") {
        const { subject, text } = shiftApproved(updated.shift_date);
        await sendEmail(workerEmail, subject, text);
      } else if (updated.status === "rejected") {
        const { subject, text } = shiftRejected(updated.shift_date);
        await sendEmail(workerEmail, subject, text);
      }
    }
  } catch (mailErr) {
    console.error("[updateShift] notification failed:", mailErr);
  }

  return { ok: true as const, error: "" };
}

// ✅ Delete shift (admin only)
export async function deleteShift(shiftId: string) {
  console.log("🟡 deleteShift: START", { shiftId });

  const supabase = await assertAdmin();

  const { data: existing } = await supabase
    .from("shifts")
    .select(
      "shift_date, worker:users!shifts_worker_id_fkey(email, full_name)",
    )
    .eq("id", shiftId)
    .single();

  const { error } = await supabase.from("shifts").delete().eq("id", shiftId);

  if (error) {
    console.error("❌ deleteShift: FAILED", {
      shiftId,
      error: error.message,
    });
    return { ok: false as const, error: /paid month locked/.test(error.message) ? "המשמרת כבר שולמה (דוח השכר של החודש הורד). אי אפשר לשנות בה שעות, תעריף או סכומים, לבטל את האישור או למחוק אותה. תיקון נכנס כמשמרת השלמה בחודש הבא." : "לא נשמר: " + error.message };
  }

  console.log("✅ deleteShift: SUCCESS", { shiftId });

  try {
    const workerEmail = (existing as any)?.worker?.email as string | undefined;
    const shiftDate = existing?.shift_date as string | undefined;
    if (workerEmail && shiftDate) {
      const { subject, text } = shiftRejected(shiftDate);
      await sendEmail(workerEmail, subject, text);
    }
  } catch (mailErr) {
    console.error("[deleteShift] notification failed:", mailErr);
  }

  return { ok: true as const, error: "" };
}

// ✅ 19.12 (Tamuz): approve several waiting shifts at once (admin only). Only "ממתין" shifts change; each worker gets the
// same "approved" mail as a single approval. Returns, never throws.
type Skipped = { id: string; date: string; name: string };
export async function approveShifts(ids: string[]) {
  const list = Array.from(new Set((ids || []).filter((x) => typeof x === "string" && x))).slice(0, 500);
  if (!list.length) return { ok: false as const, error: "לא סומנו משמרות.", approved: [] as string[], skipped: [] as Skipped[] };
  let supabase;
  try { supabase = await assertAdmin(); } catch { return { ok: false as const, error: "רק מנהל/ת מערכת יכול/ה לאשר.", approved: [] as string[], skipped: [] as Skipped[] }; }

  // 💰 20.12: a shift with no rate and no bonus, or a total of ₪0, is never approved in bulk (it would be paid ₪0).
  // It stays waiting and is listed back, to fix and approve on its own.
  // 20.12: ids go in the URL, so read and write in chunks of 100
  const chunks = (a: string[]) => Array.from({ length: Math.ceil(a.length / 100) }, (_, i) => a.slice(i * 100, i * 100 + 100));
  const waiting: any[] = [];
  for (const part of chunks(list)) {
    const { data: got, error: readErr } = await supabase
      .from("shifts")
      .select("id, shift_date, hourly_rate, wage_bonus, shift_pay_total, worker:users!shifts_worker_id_fkey(full_name)")
      .in("id", part)
      .eq("status", "pending");
    if (readErr) return { ok: false as const, error: "לא נשמר: " + readErr.message, approved: [] as string[], skipped: [] as Skipped[] };
    waiting.push(...(got ?? []));
  }
  const noPay = (r: any) =>
    !(Number(r.shift_pay_total) > 0) || (!(Number(r.hourly_rate) > 0) && !(Number(r.wage_bonus) > 0));
  const skipped: Skipped[] = waiting.filter(noPay)
    .map((r) => ({ id: r.id as string, date: r.shift_date as string, name: (r?.worker?.full_name as string) || "" }));
  const okIds = waiting.filter((r) => !noPay(r)).map((r) => r.id as string);
  if (!okIds.length) return { ok: true as const, error: "", approved: [] as string[], skipped };

  const rows: any[] = [];
  for (const part of chunks(okIds)) {
    const { data, error } = await supabase
      .from("shifts")
      .update({ status: "approved", updated_at: new Date().toISOString() })
      .in("id", part)
      .eq("status", "pending")
      .gt("shift_pay_total", 0)
      .select("id, shift_date, worker:users!shifts_worker_id_fkey(email)");
    if (error) {
      if (!rows.length) return { ok: false as const, error: "לא נשמר: " + error.message, approved: [] as string[], skipped };
      break; // part went through: report what was approved; the rest stays waiting
    }
    rows.push(...(data ?? []));
  }
  for (const r of rows) {
    try {
      const email = r?.worker?.email as string | undefined;
      if (email) { const { subject, text } = shiftApproved(r.shift_date); await sendEmail(email, subject, text); }
    } catch (mailErr) { console.error("[approveShifts] notification failed:", mailErr); }
  }
  return { ok: true as const, error: "", approved: rows.map((r) => r.id as string), skipped };
}
