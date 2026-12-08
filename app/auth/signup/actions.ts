"use server";

import { sendEmail } from "@/lib/email/mailer";
import { newEmployeeRegistered } from "@/lib/email/templates";
import { createClient } from "@/lib/supabase/server";

// 08.12: no longer trusts the caller — the DB confirms a real sign-up from the last 30 minutes
// (once per user) and the mail is built from the DB row, not from what was sent here.
export async function notifyTamuzNewEmployee(employee: {
  full_name: string;
  id_number: string;
  email: string;
}) {
  const tamuzEmail = process.env.EMAIL;
  if (!tamuzEmail) {
    console.error("[notifyTamuzNewEmployee] EMAIL not configured");
    return { ok: false };
  }

  const supabase = await createClient();
  const { data: row, error } = await supabase.rpc("signup_notify_claim", {
    p_email: String(employee?.email ?? ""),
    p_id: String(employee?.id_number ?? ""),
  });
  if (error || !row) return { ok: false };

  const { subject, text } = newEmployeeRegistered({
    full_name: String((row as any).full_name ?? ""),
    id_number: String((row as any).id_number ?? ""),
    email: String((row as any).email ?? ""),
  });
  return sendEmail(tamuzEmail, subject, text);
}
