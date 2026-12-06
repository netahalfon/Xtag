import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import ParkingClient from "./parking-client";

// 🅿️ 06.12 (Tamuz): parking reimbursement — team managers only, per event they managed, with a receipt photo.
export default async function ParkingPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me) redirect("/");
  if (me.role !== "manager" && me.role !== "admin") redirect("/worker/my-salary");
  const { data: settings } = await supabase.rpc("parking_events");
  return <ParkingClient initial={(settings ?? []) as any[]} />;
}
