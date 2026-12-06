import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import CheckinClient from "./checkin-client";

// 📱 06.12 (Tamuz): the worker scans the QR on the team manager's screen → this page (logged in = identified)
// → "📍 הגעתי" / "🏁 סיימתי". The real hours go straight into the event entry.
export default async function CheckinPage({ searchParams }: { searchParams: Promise<{ r?: string; t?: string }> }) {
  const { r, t } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(`/worker/checkin?r=${r ?? ""}&t=${t ?? ""}`)}`);
  const { data: me } = await supabase.from("users").select("full_name").eq("id", user.id).single();
  return <CheckinClient rosterId={r ?? ""} token={t ?? ""} name={me?.full_name ?? ""} />;
}
