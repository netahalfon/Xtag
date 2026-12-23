"use server";

// 21.12: password reset without Supabase auth emails (see scripts/033_password_reset.sql).
// Server actions return {error} instead of throwing: Next prod hides thrown messages.

import { createClient } from "@/lib/supabase/server";
import { sendEmail, workersDesk } from "@/lib/email/mailer";

const SITE = "https://xtag-workforce.vercel.app";

export type OpenResetRequest = {
  email: string;
  requested_at: string;
  user_id: string | null;
  full_name: string | null;
};

/** "שכחתי סיסמה": records the request and tells the office. Same answer whether or not the email is a worker. */
export async function requestPasswordResetAction(email: string): Promise<{ ok: true } | { error: string }> {
  const clean = (email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) return { error: "כתובת האימייל לא תקינה." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pw_reset_request", { p_email: clean });
  if (error) {
    console.error("pw_reset_request:", error.message);
    return { error: "לא הצלחנו לשלוח את הבקשה. לנסות שוב בעוד דקה." };
  }
  if (data === "notify") {
    const to = workersDesk();
    if (to) {
      const res = await sendEmail(
        to,
        `🔑 בקשת איפוס סיסמה בפורטל: ${clean}`,
        [
          `התקבלה בקשה לאיפוס סיסמה בפורטל העובדים עבור: ${clean}`,
          "",
          "מה לעשות:",
          `1. להיכנס ל"כל העובדים" בפורטל: ${SITE}/admin/all-workers`,
          "2. בראש העמוד מופיעה הבקשה. ללחוץ \"🔑 שליחת סיסמה זמנית\".",
          "3. הסיסמה נשלחת לעובד/ת במייל, ומופיעה גם אצלך כדי לשלוח בוואטסאפ.",
          "",
          "כתוב שם \"לא נמצא עובד עם הכתובת\"? אין סיסמה לאפס. לברר בטלפון שכבר מוכר לכם מי ביקש/ה, ואם יש חשבון עם מייל אחר.",
          "סיסמה של אדמין מאפס רק תמוז.",
        ].join("\n"),
      );
      if (!res.ok) console.error("reset notify mail failed:", res.error);
    }
  }
  return { ok: true };
}

/** Admin: open requests (shown at the top of "כל העובדים"). */
export async function openResetRequestsAction(): Promise<OpenResetRequest[] | { error: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pw_reset_open");
  if (error) return { error: /forbidden/.test(error.message) ? "אין הרשאה." : error.message };
  return (data ?? []) as OpenResetRequest[];
}

/** Admin: set a temporary password, mail it to the worker, and show it to the admin (for WhatsApp). */
export async function adminTempPasswordAction(
  userId: string,
): Promise<{ password: string; email: string; name: string; mailed: boolean } | { error: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_temp_password", { p_user: userId });
  if (error) {
    const m = error.message || "";
    return {
      error: /forbidden/.test(m) ? "רק אדמין יכול לאפס סיסמה."
        : /admin target/.test(m) ? "סיסמה של אדמין מאפס רק תמוז."
        : /worker not found/.test(m) ? "העובד/ת לא נמצא/ה."
        : m,
    };
  }
  const row = (Array.isArray(data) ? data[0] : data) as { email: string; full_name: string | null; password: string } | undefined;
  if (!row?.password) return { error: "האיפוס לא הצליח. לנסות שוב." };

  const name = row.full_name || "";
  const res = await sendEmail(
    row.email,
    "הסיסמה הזמנית שלך לפורטל העובדים של XTAG",
    [
      `היי ${name},`,
      "",
      "קיבלנו בקשה לאיפוס הסיסמה שלך לפורטל העובדים.",
      "",
      `האימייל להתחברות: ${row.email}`,
      `סיסמה זמנית: ${row.password}`,
      "",
      `להתחברות: ${SITE}/auth/login`,
      "מיד אחרי ההתחברות המערכת תבקש לבחור סיסמה חדשה משלך.",
      "",
      "אם לא ביקשת איפוס, כדאי לפנות למשרד.",
      "",
      "XTAG",
    ].join("\n"),
    workersDesk(),
  );
  return { password: row.password, email: row.email, name, mailed: res.ok };
}

/** After login: does this user have to choose a new password? */
export async function mustChangePasswordAction(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pw_must_change_status");
  if (error) return false;
  return data === true;
}

/** After the user chose a new password. */
export async function clearMustChangeAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.rpc("pw_must_change_clear");
}
