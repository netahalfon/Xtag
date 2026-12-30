"use server"

import { createClient } from "@/lib/supabase/server"
import type { User } from "@/types/user"

async function assertAdmin() {
  const supabase = await createClient()

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) throw new Error("Not authenticated")

  const { data, error } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .single()

  if (error || !data || data.role !== "admin") throw new Error("Not authorized (admin only)")

  return supabase
}

// ✅ Update user (admin only)
export async function updateUser(updated: User) {
  let supabase
  try { supabase = await assertAdmin() } catch { return { ok: false as const, error: "אין הרשאה, או שהחיבור פג. להתחבר מחדש." } }

  const { error } = await supabase
    .from("users")
    .update({
      email: updated.email,
      full_name: updated.full_name,
      role: updated.role,
      phone: updated.phone,
      birth_date: updated.birth_date, // string (YYYY-MM-DD) | null
      city: updated.city,
      salary_regular: updated.salary_regular,
      salary_manager: updated.salary_manager, // number | null
      form101_pdf_path: updated.form101_pdf_path,
      bank_name: updated.bank_name,
      bank_branch_number: updated.bank_branch_number,
      bank_account_number: updated.bank_account_number,
      id_number: updated.id_number,
      car_number: updated.car_number, // string | null
      emergency_contact_name: updated.emergency_contact_name,
      emergency_contact_phone: updated.emergency_contact_phone,
    })
    .eq("id", updated.id)

  if (error) return { ok: false as const, error: "לא נשמר: " + error.message }

  // 08.12: the admin's notes are kept apart from the user's own row (the worker can read their own row)
  const { error: nErr } = await supabase
    .from("user_admin_notes")
    .upsert({ user_id: updated.id, notes: updated.notes ?? "", updated_at: new Date().toISOString() })
  if (nErr) return { ok: false as const, error: "הפרטים נשמרו, אבל ההערות לא: " + nErr.message }

  return { ok: true as const, error: "" }
}

// ✅ Delete user (admin only)
export async function deleteUser(userId: string) {
  let supabase
  try { supabase = await assertAdmin() } catch { return { ok: false as const, error: "אין הרשאה, או שהחיבור פג. להתחבר מחדש." } }

  // 31.12 (SQL 050): deleting a person used to delete their shifts and documents too. With shifts, the database refuses.
  const { error } = await supabase.from("users").delete().eq("id", userId)
  if (error) {
    return { ok: false as const, error: /worker has shifts/.test(error.message)
      ? "יש לעובד/ת משמרות רשומות, ומחיקה הייתה מוחקת גם אותן ואת המסמכים. כדי שלא ישובצו שוב: להוסיף לרשימה השחורה."
      : "לא נמחק: " + error.message }
  }

  return { ok: true as const, error: "" }
}
