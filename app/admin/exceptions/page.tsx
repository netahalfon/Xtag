import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import ExceptionsClient from "./exceptions-client";

// 🚨 06.12 (Tamuz): one place for everything that looks wrong — overlaps, missing rates/101, open events,
// walk-ins, pending parking, team managers waiting for a rating, promotion candidates. Plus settings and worker feedback.
export default async function ExceptionsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me || me.role !== "admin") redirect("/");
  return <ExceptionsClient />;
}
