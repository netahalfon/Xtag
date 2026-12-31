"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { adminTodayAction, adminDayStepsAction, type TodayData, type TodayPerson } from "@/lib/ops/actions";
import { STEPS, SOS, lateSteps, type DaySteps } from "@/lib/rosters/day-steps";

const day = (offset: number) => {
  const [y, m, d] = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
};
const DAYS = [{ label: "אתמול", off: -1 }, { label: "היום", off: 0 }, { label: "מחר", off: 1 }];
const STATE: Record<TodayPerson["state"], { label: string; cls: string }> = {
  missing: { label: "⛔ עוד לא הגיע/ה", cls: "font-semibold text-red-700" },
  no_show: { label: "❌ לא הגיע/ה", cls: "text-red-700" },
  late: { label: "⏰ באיחור", cls: "text-amber-700" },
  came: { label: "✅ הגיע/ה", cls: "text-green-700" },
  waiting: { label: "עוד לא התחיל", cls: "text-gray-500" },
  not_needed: { label: "לא נדרש/ה", cls: "text-gray-500" },
  unknown: { label: "לא נרשם", cls: "text-gray-500" },
};

export default function TodayClient() {
  const [off, setOff] = useState(0);
  const [data, setData] = useState<TodayData | null>(null);
  const [steps, setSteps] = useState<Record<string, DaySteps>>({});
  const [err, setErr] = useState("");
  const asked = useRef(0);

  const load = useCallback(async () => {
    const n = ++asked.current; // an answer for a day that is no longer chosen is dropped
    try { const d = await adminTodayAction(day(off)); if (n === asked.current) { setData(d); setErr(""); } }
    catch (e: any) { if (n === asked.current) setErr(e.message); }
    adminDayStepsAction(day(off)).then((s) => { if (n === asked.current) setSteps(s); }).catch(() => { /* the arrivals are shown without it */ });
  }, [off]);
  useEffect(() => {
    setData(null); setSteps({}); load();
    if (off !== 0) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, 60000); // only while somebody is looking
    const seen = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", seen);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", seen); };
  }, [off, load]);

  const missing = (data?.events ?? []).reduce((n, e) => n + e.crew.filter((p) => p.state === "missing").length, 0);
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4" dir="rtl">
      <div>
        <h1 className="text-2xl font-bold">📍 היום באירועים</h1>
        <p className="text-sm text-gray-600">מי הגיע לפי סריקת ה-QR או הסימון של מנהל/ת הצוות. &quot;עוד לא הגיע/ה&quot; מופיע 10 דקות אחרי שעת ההתחלה.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {DAYS.map((d) => (
          <button key={d.off} type="button" aria-pressed={off === d.off} onClick={() => setOff(d.off)}
            className={`min-h-11 rounded-md border px-4 text-sm ${off === d.off ? "border-orange-600 bg-orange-50 font-semibold" : "border-gray-300 bg-white"}`}>{d.label}</button>
        ))}
        <button type="button" onClick={load} className="min-h-11 rounded-md border border-gray-300 bg-white px-4 text-sm">רענון</button>
        {data ? <span className="text-sm text-gray-500">עודכן ב-{data.at}</span> : null}
      </div>
      {err ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{err}{data ? " (מוצג המצב האחרון שנטען)" : ""}</div> : null}
      {missing ? <div role="status" className="rounded-md border border-red-300 bg-red-50 p-3 font-semibold text-red-800">⛔ {missing === 1 ? "אדם אחד עוד לא הגיע" : `${missing} אנשים עוד לא הגיעו`}</div> : null}
      {!data && !err ? <Card className="p-6 text-center text-gray-600">טוען…</Card> : null}
      {data && data.events.length === 0 ? <Card className="p-6 text-center text-gray-600">{off === 1 ? "אין אירועים של מחר בפורטל. הצוותים נכנסים מהיומן סביב יום האירוע." : "אין אירועים ביום הזה."}</Card> : null}
      {data?.events.map((e) => {
        const st = steps[e.id], mgr = e.crew.find((p) => p.manager && !p.extra), late = st && off === 0 ? lateSteps(st, mgr?.start, mgr?.end, data.at) : [];
        const gaps = st ? [{ key: SOS, title: "🆘" }, ...STEPS].filter((x) => st[x.key]?.state === "gap") : [];
        const crew = e.crew.filter((p) => !p.extra && p.state !== "not_needed"), came = crew.filter((p) => p.state === "came" || p.state === "late").length;
        return (
          <Card key={e.id} className={`gap-2 p-4 ${crew.some((p) => p.state === "missing") ? "border-red-300" : ""}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">{e.name}</h2>
              <span className="text-sm font-semibold">{came} מתוך {crew.length} הגיעו</span>
            </div>
            <div className="text-sm text-gray-600">{e.location || "אין מיקום ביומן"}{e.status === "submitted" ? ` · נשלח למשכורות${e.by ? ` ע״י ${e.by}` : ""}` : ""}</div>
            {st ? (
              <div className="rounded-md border border-gray-200 bg-gray-50 p-2 text-sm">
                <div>צ׳קליסט: {STEPS.filter((x) => st[x.key]?.state === "done").length} מתוך {STEPS.length} בוצעו{late.length ? <span className="text-amber-800"> · מאחר: {STEPS.filter((x) => late.includes(x.key)).map((x) => x.title).join(", ")}</span> : null}</div>
                {gaps.map((g) => <div key={g.key} className="break-words font-semibold text-red-800">{g.key === SOS ? "🆘" : `פער, ${g.title}:`} {st[g.key].note} ({st[g.key].at})</div>)}
                {st.count?.note ? <div className="break-words">הגיעו: {st.count.note}</div> : null}
              </div>
            ) : null}
            <ul className="divide-y divide-gray-100">
              {e.crew.map((p, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className={p.manager ? "font-semibold" : ""}>{p.name}</span>
                  <span className="text-gray-500">{p.role}</span>
                  {p.start ? <span className="text-gray-500" dir="ltr">{p.start}–{p.end}</span> : null}
                  <span className={STATE[p.state].cls}>{p.extra && p.state === "unknown" ? "מחכה לאישור מנהל/ת הצוות" : STATE[p.state].label}{p.in ? ` ב-${p.in}` : ""}{p.state === "late" && p.late ? ` (${p.late} דק׳)` : ""}{p.out ? `, סיים/ה ב-${p.out}` : ""}</span>
                  {!p.linked ? <span className="text-amber-700">לא מחובר/ת לפורטל</span> : null}
                  {p.phone ? <a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`} className="ms-auto inline-flex min-h-11 items-center px-2 text-orange-700 underline" dir="ltr">{p.phone}</a> : null}
                </li>
              ))}
              {e.crew.length === 0 ? <li className="py-2 text-sm text-gray-500">אין צוות רשום.</li> : null}
            </ul>
          </Card>
        );
      })}
    </div>
  );
}
