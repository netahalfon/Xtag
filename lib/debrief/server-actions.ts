"use server";

// 🧭 m47 (Tamuz, 24.12.2026): the team manager's own points after an event. The RPCs (scripts/042) decide who may write.
import { createClient } from "@/lib/supabase/server";
import type { DebriefEvent, DebriefInput } from "./types";

function heError(msg: string) {
  if (/not authenticated|jwt|session/i.test(msg)) return "החיבור פג. לרענן את הדף ולהתחבר מחדש (מה שנכתב שמור בטלפון).";
  if (/forbidden/.test(msg)) return "רק מנהל/ת הצוות של האירוע או המשרד יכולים לכתוב עליו.";
  if (/window closed/.test(msg)) return "אפשר לכתוב מיום האירוע ועד 14 יום אחריו. לפנות למשרד.";
  if (/empty report/.test(msg)) return "לסמן מה קרה או לכתוב כמה מילים.";
  if (/bad minutes/.test(msg)) return "מספר הדקות צריך להיות בין 0 ל-600.";
  if (/fetch failed|network/i.test(msg)) return "אין חיבור כרגע. מה שנכתב שמור בטלפון, לנסות שוב בעוד רגע.";
  return "השליחה לא הצליחה. מה שנכתב שמור בטלפון, לנסות שוב.";
}

type ActErr = { __error: string };

// production hides thrown messages from server actions, so the error is returned (same as lib/rosters)
export async function debriefSaveAction(rosterId: string, d: DebriefInput): Promise<DebriefEvent[] | ActErr> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("debrief_save", {
      p_roster: rosterId, p_all_good: d.all_good, p_marks: d.marks, p_note: d.note, p_good: d.good, p_ideas: d.ideas, p_arrived: d.arrived,
    });
    if (error) { console.error("debrief_save:", error.message); return { __error: heError(error.message) }; }
    return (data ?? []) as DebriefEvent[];
  } catch (e: any) {
    console.error("debrief_save:", e);
    return { __error: heError(String(e?.message || e)) };
  }
}
