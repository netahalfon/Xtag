import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import BookingClient from "./booking-client";

// 🙋 08.12 (Tamuz): shift requests — only the team managers in booking_priority (the RPC decides).
export default async function BookingPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: ok } = await supabase.rpc("booking_eligible");
  if (!ok) redirect("/");
  return <BookingClient />;
}
