import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import TodayClient from "./today-client";

// 📍 31.12: every event of the day on one screen, who has arrived and who is missing (SQL 055). Admins only, reads only.
export default async function TodayPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me || me.role !== "admin") redirect("/");
  return <TodayClient />;
}
