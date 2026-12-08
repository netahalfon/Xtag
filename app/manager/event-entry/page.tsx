import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import EventEntryClient from "./event-entry-client";
import type { Roster } from "@/lib/rosters/types";

// 📋 06.12 (Tamuz): the events waiting for entry. The event crew comes from the Academy calendar
// (from the morning of the event day); the event's team manager or an admin marks attendance and sends.
export default async function EventEntryPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me) redirect("/");
  if (me.role !== "manager" && me.role !== "admin") redirect("/worker/my-salary");

  const { data: rosters, error } = await supabase.rpc("roster_list");
  if (error) console.error("roster_list:", error.message);

  // for crew whose calendar name had no portal match: pick the worker by hand
  const { data: workers } = await supabase
    .from("staff_directory")
    .select("id,email,full_name,employee_number")
    .order("full_name", { ascending: true });

  return (
    <EventEntryClient
      rosters={(rosters ?? []) as Roster[]}
      workers={(workers ?? []) as any[]}
      isAdmin={me.role === "admin"}
      meId={user.id}
      loadError={error ? error.message : null}
    />
  );
}
