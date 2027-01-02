import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import type { Shift } from "@/types/shift";
import { AllShifts } from "./all-shifts";

export default async function AdminAllShiftsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/auth/login");

  const { data: userData, error: userErr } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .single();

  if (userErr || !userData || userData.role !== "admin") redirect("/");

  // 31.12: the database answers with 1,000 rows at most, so the older shifts were missing from this page. Read in pages.
  const shifts: any[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error: shiftsErr } = await supabase
      .from("shifts")
      .select(
        `
      id, shift_date, event_name, location, manager, worker_id, role, start_time, end_time, total_hours, hourly_rate,
      wage_bonus, travel_amount, shift_pay_total, status, created_at, updated_at,
      worker:users!shifts_worker_id_fkey (
        full_name,
        email,
        employee_number
      )
    `,
      )
      .order("shift_date", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (shiftsErr) console.error("❌ Error fetching shifts:", shiftsErr.message);
    shifts.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }

  // 02.01.2027: the notes are remarks about the worker, so they are not readable with the shift itself. Admins get them here (SQL 058)
  const { data: noteMap, error: notesErr } = await supabase.rpc("admin_shift_notes");
  if (notesErr) console.error("admin_shift_notes:", notesErr.message);
  // an edit saves the whole shift, so without the notes the page would erase them: better no page than lost notes
  if (notesErr) throw new Error("ההערות של המשמרות לא נטענו. לרענן את הדף.");
  for (const s of shifts) s.notes = (noteMap as Record<string, string> | null)?.[s.id] ?? null;

  // 🧭 19.12 (Tamuz): where each shift came from. "📋 מהצוות באקדמיה" is written only by "📋 הזנה מאירוע" (and retro entry);
  // the event it was sent from gives who sent it and when. Anything else was entered by hand (its team-manager field + created_at).
  const { data: sent } = await supabase.rpc("admin_shift_sources", { p_from: null });
  const sentBy = new Map<string, { by: string | null; at: string | null }>();
  for (const e of (Array.isArray(sent) ? sent : []) as { d: string; n: string; by: string | null; at: string | null }[])
    sentBy.set(`${e.d}|${e.n}`, { by: e.by, at: e.at });

  const shiftsWithWorker: Shift[] = shifts.map((s: any) => {
    const fromRoster = typeof s.notes === "string" && s.notes.includes("📋 מהצוות באקדמיה");
    const hit = fromRoster ? sentBy.get(`${s.shift_date}|${s.event_name}`) : undefined;
    return {
      ...s,
      worker_full_name: s.worker?.full_name ?? "",
      worker_email: s.worker?.email ?? "",
      source: fromRoster
        ? { kind: "roster" as const, by: hit?.by ?? null, at: hit?.at ?? null }
        : { kind: "manual" as const, by: s.manager || null, at: s.created_at ?? null },
    };
  });

  return <AllShifts shifts={shiftsWithWorker} />;
}
