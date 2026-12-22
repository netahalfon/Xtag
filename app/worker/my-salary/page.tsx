import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { ShiftsList } from "./shifts-list";
import { OfficeHours } from "./office-hours";
import { EventFeedback } from "./event-feedback";
import { InstallAppCard } from "@/components/install-app-card";
import { LateRule } from "@/components/late-rule";

export default async function WorkerMySalaryPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/auth/login");
  }

  const { data: userData, error: userErr } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .single();

  if (userErr || !userData) {
    redirect("/");
  }

  // ✅ שליפת המשמרות של העובד
  const { data: shifts, error: shiftsErr } = await supabase
    .from("shifts")
    .select(
      "id, shift_date, location, event_name, manager, start_time, end_time, total_hours, hourly_rate, wage_bonus, travel_amount, shift_pay_total, status",
    )
    .eq("worker_id", user.id)
    .order("shift_date", { ascending: false });

  if (shiftsErr) {
    console.error("❌ Error fetching shifts:", shiftsErr.message);
  } else {
    console.log("✅ My shifts:", shifts);
  }

  // 🏢 office staff enter their own hours (ops pack)
  const { data: office } = await supabase.rpc("office_get", { p_worker: user.id });

  return (
    <div className="container mt-5">
      <InstallAppCard />
      <LateRule className="mb-4" />
      <EventFeedback />
      {office ? <OfficeHours rate={Number((office as any).rate)} /> : null}
            <ShiftsList shifts={shifts ?? []} />
    </div>
  );
}
