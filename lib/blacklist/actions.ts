"use server";

import { createClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/mailer";
import type { BlacklistLevel, BlacklistMark } from "./types";

// Hebrew messages for the RPC errors (the RPCs enforce the rules: manager = 'check' only and new entries only,
// admin = anything, only admin removes).
function heError(msg: string) {
  if (/reason required/.test(msg)) return "חובה לכתוב סיבה.";
  if (/already listed/.test(msg)) return "העובד/ת כבר ברשימה. רק משרד יכול לשנות או להסיר.";
  if (/forbidden/.test(msg)) return "אין הרשאה לפעולה הזו.";
  if (/worker not found/.test(msg)) return "העובד/ת לא נמצא/ה.";
  return msg;
}

export async function getBlacklistAction(): Promise<BlacklistMark[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("blacklist_marks");
  if (error) throw new Error(heError(error.message));
  return (data ?? []) as BlacklistMark[];
}

export async function addToBlacklistAction(input: {
  workerId: string;
  level: BlacklistLevel;
  reason: string;
  context?: string; // e.g. the event, for the notification
}): Promise<BlacklistMark[]> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) throw new Error("Not authenticated");

  const reason = (input.reason || "").trim();
  if (reason.length < 2) throw new Error("חובה לכתוב סיבה.");

  const { data: result, error } = await supabase.rpc("blacklist_add", {
    p_worker: input.workerId,
    p_level: input.level,
    p_reason: reason,
  });
  if (error) throw new Error(heError(error.message));

  // Notify the office (fire-and-forget: a mail failure must not undo the mark)
  try {
    const { data: rows } = await supabase
      .from("staff_directory")
      .select("id, full_name, email, employee_number, role")
      .in("id", [auth.user.id, input.workerId]);
    const me = rows?.find((r: any) => r.id === auth.user.id);
    const w = rows?.find((r: any) => r.id === input.workerId);
    const lvl = me?.role === "admin" && input.level === "block" ? "⛔ חסום" : "⚠️ לבדוק";
    const to = process.env.ADMIN_EMAIL || process.env.EMAIL;
    if (to) {
      await sendEmail(
        to,
        `רשימה שחורה: ${w?.full_name ?? "עובד/ת"} (${lvl})`,
        [
          `${me?.full_name || me?.email || "משתמש"} ${result === "updated" ? "עדכן/ה" : "הוסיף/ה"} לרשימה השחורה:`,
          "",
          `עובד/ת: ${w?.full_name ?? input.workerId}${w?.employee_number ? ` (מס' ${w.employee_number})` : ""}`,
          `רמה: ${lvl}`,
          `סיבה: ${reason}`,
          input.context ? `הקשר: ${input.context}` : "",
          "",
          "ניהול: פורטל העובדים ← כל העובדים (רק משרד יכול לשנות רמה או להסיר).",
        ]
          .filter((l, i, a) => l !== "" || a[i - 1] !== "")
          .join("\n"),
      );
    }
  } catch (e) {
    console.error("[addToBlacklistAction] notification failed:", e);
  }

  return getBlacklistAction();
}

export async function removeFromBlacklistAction(id: string): Promise<BlacklistMark[]> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("blacklist_remove", { p_id: id });
  if (error) throw new Error(heError(error.message));
  return getBlacklistAction();
}
