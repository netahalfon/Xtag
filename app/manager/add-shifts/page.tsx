import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import ManagerAddShiftsClient from "./manager-add-shifts-client";
import type { BlacklistMark } from "@/lib/blacklist/types";

type UserRow = {
  id: string;
  email: string;
  full_name: string;
  employee_number?: string | null;
};

export default async function ManagerAddShiftsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect("/auth/login")
  }

  const { data: userData } = await supabase.from("users").select("role").eq("id", user.id).single()

  if (!userData) {
    redirect("/")
  }

  if (userData.role !== "manager" && userData.role !== "admin") {
    redirect("/worker/my-salary")
  }

  // Fetch users from DB (08.12: managers read the safe directory, not the users table)
  const { data, error } = await supabase
    .from("staff_directory")
    .select("id,email,full_name,employee_number")
    .order("full_name", { ascending: true });

  if (error) throw new Error(error.message);

  const users: UserRow[] = (data ?? []).map((u) => ({
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    employee_number: u.employee_number,
  }));

  // ⛔ 06.12: the staff blacklist marks (no reasons for managers; the RPC decides)
  const { data: bl, error: blErr } = await supabase.rpc("blacklist_marks");
  if (blErr) console.error("blacklist_marks:", blErr.message);

  return (
    <ManagerAddShiftsClient
      workers={users}
      blacklist={(bl ?? []) as BlacklistMark[]}
      isAdmin={userData.role === "admin"}
    />
  );
 
}
