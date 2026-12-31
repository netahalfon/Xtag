"use client";

// ✅ 31.12 (s67): the team manager's checklist, on top of "הזנה מאירוע". It never blocks the send to payroll and sends nothing.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dayStepsGetAction, dayStepsSetAction } from "@/lib/ops/actions";
import { STEPS, SOS, lateSteps, type DaySteps as Marks } from "@/lib/rosters/day-steps";
import type { Roster } from "@/lib/rosters/types";

const nowIL = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" });

export function DayStepsCard({ roster, today }: { roster: Roster; today: boolean }) {
  const [marks, setMarks] = useState<Marks | null>(null); // null = not open for this person, or not loaded
  const [ask, setAsk] = useState<{ key: string; state: "done" | "gap" } | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [now, setNow] = useState(nowIL);

  useEffect(() => {
    let live = true;
    dayStepsGetAction(roster.id).then((r) => { if (live && r.on) setMarks(r.steps); }).catch(() => { /* the attendance screen works without it */ });
    const t = setInterval(() => setNow(nowIL()), 60000);
    return () => { live = false; clearInterval(t); };
  }, [roster.id]);

  if (!marks) return null;
  const set = async (key: string, state: "done" | "gap" | "open", note = "") => {
    setBusy(key); setErr("");
    try { const r = await dayStepsSetAction(roster.id, key, state, note); setMarks(r.steps ?? {}); setAsk(null); setText(""); }
    catch (e: any) { setErr(e?.message || "לא נשמר. לנסות שוב."); }
    finally { setBusy(""); }
  };
  const crew = roster.rows.filter((r) => r.mgr_change !== "removed" && !r.is_extra), here = crew.filter((r) => r.checkin_at);
  const mgr = crew.find((r) => r.is_manager), late = today ? lateSteps(marks, mgr?.planned_start, mgr?.planned_end, now) : [];
  const done = STEPS.filter((s) => marks[s.key]).length, sos = marks[SOS];
  const start = (key: string, state: "done" | "gap", old = "") => { setAsk({ key, state }); setText(old); setErr(""); };
  const form = (label: string, required: boolean) => (
    <div className="mt-2 space-y-2">
      <label className="block text-sm">{label}
        <textarea value={text} maxLength={300} rows={2} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-md border border-gray-300 p-2 text-base" />
      </label>
      <div className="flex gap-2">
        <Button className="min-h-11 bg-orange-700 text-white hover:bg-orange-800" disabled={!!busy || (required && !text.trim())} onClick={() => ask && set(ask.key, ask.state, text.trim())}>{busy ? "שומר…" : "שמירה"}</Button>
        <Button variant="outline" className="min-h-11" onClick={() => setAsk(null)}>ביטול</Button>
      </div>
    </div>
  );

  return (
    <details open={today} className="rounded-xl border border-gray-300 bg-white p-4">
      <summary className="min-h-11 cursor-pointer text-lg font-semibold">יום האירוע: {done} מתוך {STEPS.length}{late.length ? <span className="text-sm text-amber-800"> · {late.length === 1 ? "שלב אחד מאחר" : `${late.length} שלבים מאחרים`}</span> : null}</summary>
      <p className="mt-1 text-sm text-gray-700">
        {mgr ? (mgr.checkin_at ? `הגעת מנהל/ת הצוות נרשמה ב-${mgr.checkin_at}. ` : "הגעת מנהל/ת הצוות נרשמת לבד מסריקת ה-QR. ") : ""}{here.length} מתוך {crew.length} בצוות סרקו כניסה.
      </p>
      <div className={cn("mt-3 rounded-md border p-3", sos ? "border-red-400 bg-red-50" : "border-gray-200")}>
        {ask?.key === SOS ? form("מה קרה ומה צריך?", true) : sos ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-red-800">🆘 {sos.note}</span><span className="text-gray-600">{sos.at}</span>
            <Button variant="outline" className="ms-auto min-h-11" disabled={!!busy} onClick={() => set(SOS, "open")}>נפתר</Button>
          </div>
        ) : <Button variant="outline" className="min-h-11 w-full border-red-400 text-red-800" onClick={() => start(SOS, "gap")}>🆘 יש פער</Button>}
        <p className="mt-2 text-xs text-gray-600">המשרד רואה את זה בעמוד &quot;היום באירועים&quot;. לא נשלחת הודעה, אז בדבר דחוף מתקשרים.</p>
      </div>
      {err ? <div role="alert" className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-800">{err}</div> : null}
      <ul className="mt-2 list-none divide-y divide-gray-200 p-0">
        {STEPS.map((s) => {
          const m = marks[s.key];
          return (
            <li key={s.key} className="py-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className={cn("font-medium", m?.state === "done" && "text-green-800", m?.state === "gap" && "text-red-800", !m && late.includes(s.key) && "text-amber-800")}>
                    {m?.state === "done" ? "✓ " : m?.state === "gap" ? "פער: " : ""}{s.title}{!m && late.includes(s.key) ? " (מאחר)" : ""}
                  </div>
                  <div className="break-words text-sm text-gray-600">{m ? `${m.at}${m.by ? ` · ${m.by}` : ""}${m.note ? ` · ${m.note}` : ""}` : s.hint}</div>
                </div>
                {ask?.key === s.key ? null : m ? (
                  <Button variant="outline" className="min-h-11 shrink-0 px-3" disabled={!!busy} onClick={() => set(s.key, "open")} aria-label={`ביטול הסימון: ${s.title}`}>ביטול</Button>
                ) : (<>
                  <Button className="min-h-11 shrink-0 bg-orange-700 px-3 text-white hover:bg-orange-800" disabled={!!busy} aria-label={`בוצע: ${s.title}`} onClick={() => (s.ask ? start(s.key, "done") : set(s.key, "done"))}>{busy === s.key ? "שומר…" : "בוצע"}</Button>
                  <Button variant="outline" className="min-h-11 shrink-0 px-3" disabled={!!busy} aria-label={`יש פער: ${s.title}`} onClick={() => start(s.key, "gap")}>פער</Button>
                </>)}
              </div>
              {s.list && m?.state !== "done" ? (
                <details className="mt-1 text-sm text-gray-700">
                  <summary className="flex min-h-11 cursor-pointer items-center text-orange-700 underline">מה בודקים בכל עמדה</summary>
                  <ol className="list-decimal space-y-1 ps-5">{s.list.map((x) => <li key={x}>{x}</li>)}</ol>
                  {s.after ? <p className="mt-2 font-semibold">{s.after}</p> : null}
                </details>
              ) : null}
              {ask?.key === s.key ? form(ask.state === "gap" ? "מה חסר?" : s.ask || "", true) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
