import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import DebriefClient from "./debrief-client";
import type { DebriefEvent } from "@/lib/debrief/types";

// 🧭 m47 (Tamuz, 24.12.2026): one minute after an event, "all good" or what happened. Only the events you managed.
export default async function DebriefPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me) redirect("/");
  if (me.role !== "manager" && me.role !== "admin") redirect("/worker/my-salary");
  const { data, error } = await supabase.rpc("debrief_list");
  if (error) console.error("debrief_list:", error.message);
  return <DebriefClient initial={(data ?? []) as DebriefEvent[]} failed={!!error} />;
}
