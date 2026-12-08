import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import AdminBookingClient from "./admin-booking-client";

// 🙋 08.12 (Tamuz): approve / reject team managers' shift requests (admin only; the RPCs check too).
export default async function AdminBookingPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me || me.role !== "admin") redirect("/");
  return <AdminBookingClient />;
}
