import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import RetroEntryClient from "./retro-entry-client";
import type { RetroEvent, Roster } from "@/lib/rosters/types";

// 🕓 11.12 (Tamuz): payroll entry after the fact — events of the last 14 days, crew from the Academy calendar.
export default async function RetroEntryPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me) redirect("/");
  if (me.role !== "manager" && me.role !== "admin") redirect("/worker/my-salary");

  const [ev, ro, wk] = await Promise.all([
    supabase.rpc("retro_list"),
    supabase.rpc("roster_list"),
    supabase.from("staff_directory").select("id,email,full_name,employee_number").order("full_name", { ascending: true }),
  ]);
  const error = ev.error || ro.error;
  if (error) console.error("retro_list:", error.message);

  return (
    <RetroEntryClient
      events={(ev.data ?? []) as RetroEvent[]}
      rosters={(ro.data ?? []) as Roster[]}
      workers={(wk.data ?? []) as any[]}
      isAdmin={me.role === "admin"}
      meId={user.id}
      loadError={error ? error.message : null}
    />
  );
}
