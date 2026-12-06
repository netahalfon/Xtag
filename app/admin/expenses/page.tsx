import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import ExpensesClient from "./expenses-client";

// 🅿️ 06.12 (Tamuz): the office approves parking claims (receipt opens with a 5-minute signed link).
export default async function ExpensesPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me || me.role !== "admin") redirect("/");
  return <ExpensesClient />;
}
