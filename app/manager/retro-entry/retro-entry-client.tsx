"use client";

// 🕓 11.12 (Tamuz): same form as 📋 הזנה מאירוע, for events of the last 14 days that were never sent to payroll.
import { useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { RosterForm, fmtDate, isToday, type Worker } from "../event-entry/event-entry-client";
import { listRetroAction, listRostersAction, openRetroAction } from "@/lib/rosters/actions";
import type { RetroEvent, Roster } from "@/lib/rosters/types";

type Props = { events: RetroEvent[]; rosters: Roster[]; workers: Worker[]; isAdmin: boolean; meId: string; loadError: string | null };

const daysLeft = (d: string) => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  return 14 - Math.round((Date.parse(today) - Date.parse(d)) / 864e5);
};

export default function RetroEntryClient({ events: initialEvents, rosters: initialRosters, workers, isAdmin, meId, loadError }: Props) {
  const [events, setEvents] = useState(initialEvents);
  const [rosters, setRosters] = useState(initialRosters);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const open = rosters.find((r) => r.id === openId) || null;
  const past = rosters.filter((r) => !isToday(r.event_date));
  const started = past.filter((r) => r.status !== "submitted");
  const done = past.filter((r) => r.status === "submitted");
  // everyone already has a shift that day → probably entered by hand
  const entered = events.filter((e) => e.crew > 0 && e.with_shift >= e.crew);
  const waiting = events.filter((e) => !entered.includes(e));

  const refresh = async () => {
    try {
      const [e, r] = await Promise.all([listRetroAction(), listRostersAction()]);
      setEvents(e); setRosters(r);
    } catch { /* keep what we have */ }
  };
  const start = async (src: string) => {
    if (busy) return;
    setBusy(src); setErr("");
    try {
      const r = await openRetroAction(src);
      setRosters((all) => [r, ...all.filter((x) => x.id !== r.id)]);
      setEvents((all) => all.filter((x) => x.src_event_id !== src));
      setOpenId(r.id);
    } catch (e: any) { setErr(e?.message || "לא נפתח"); } finally { setBusy(""); }
  };

  if (open) {
    return <RosterForm key={open.id} retro roster={open} workers={workers} isAdmin={isAdmin} meId={meId}
      onBack={() => { setOpenId(null); refresh(); }} onSaved={(r) => setRosters((all) => all.map((x) => (x.id === r.id ? r : x)))} />;
  }

  const EventCard = ({ e }: { e: RetroEvent }) => (
    <Card className="p-4 cursor-pointer hover:bg-orange-50 transition-colors" onClick={() => start(e.src_event_id)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <EventTitle name={e.event_name} date={e.event_date} location={e.location} quote={e.quote} />
        <div className="text-sm">
          {busy === e.src_event_id ? "פותח…" : <>{e.crew} בצוות <Left n={e.days_left} /></>}
          {e.with_shift ? <div className="text-xs text-amber-800">ל-{e.with_shift} כבר יש משמרת ביום הזה</div> : null}
          {e.unmatched ? <div className="text-xs text-red-700">{e.unmatched} לא זוהו בפורטל (לבחור מהרשימה)</div> : null}
        </div>
      </div>
    </Card>
  );

  return (
    <div dir="rtl" className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 text-black">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">🕓 הזנת משכורות בדיעבד</h1>
        <Link href="/manager/event-entry" className="text-sm text-orange-700 underline">הזנה מאירוע של היום ←</Link>
      </div>
      <p className="text-sm text-gray-600">
        אירועים מ-14 הימים האחרונים שעוד לא נשלחו למשכורות. הצוות והשעות מגיעים מהשיבוץ ביומן: פותחים אירוע, מסמנים מי הגיע, מתקנים שעות ושולחים.
        {isAdmin ? " (משרד: רואים את כל האירועים.)" : " רואים רק אירועים שבהם את/ה מנהל/ת הצוות."}
      </p>
      {loadError || err ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{err || `לא הצלחתי לטעון: ${loadError}`}</div> : null}

      {started.length ? (
        <section className="space-y-2">
          <h2 className="font-semibold">✍️ נפתחו ועוד לא נשלחו</h2>
          {started.map((r) => {
            const crew = r.rows.filter((x) => x.mgr_change !== "removed");
            return (
              <Card key={r.id} className="p-4 cursor-pointer hover:bg-orange-50 transition-colors" onClick={() => setOpenId(r.id)}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <EventTitle name={r.event_name} date={r.event_date} location={r.location} quote={r.quote} />
                  <div className="text-sm">{crew.length} בצוות · סומנו {crew.filter((x) => x.attendance).length} <Left n={daysLeft(r.event_date)} /></div>
                </div>
              </Card>
            );
          })}
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="font-semibold">📋 מחכים להזנה</h2>
        {waiting.length ? waiting.map((e) => <EventCard key={e.src_event_id} e={e} />)
          : <Card className="p-6 text-center text-gray-600">אין אירועים שמחכים להזנה 🎉</Card>}
      </section>

      {entered.length ? (
        <details className="rounded-md border bg-gray-50 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-gray-700">כנראה כבר הוזנו ידנית ({entered.length})</summary>
          <p className="my-2 text-xs text-gray-600">לכל הצוות כבר יש משמרת ביום האירוע.</p>
          <div className="space-y-2">{entered.map((e) => <EventCard key={e.src_event_id} e={e} />)}</div>
        </details>
      ) : null}

      {done.length ? (
        <div className="pt-2 text-sm text-gray-600">
          <b>נשלחו לאחרונה:</b> {done.map((r) => `${r.event_name} ${fmtDate(r.event_date)} (${r.submitted_by_name || ""})`).join(" · ")}
        </div>
      ) : null}
    </div>
  );
}

function EventTitle({ name, date, location, quote }: { name: string; date: string; location: string | null; quote: string | null }) {
  return (
    <div>
      <div className="font-semibold">{name || "אירוע"}</div>
      <div className="text-sm text-gray-600">{fmtDate(date)}{location ? ` · ${location}` : ""}{quote ? ` · הצעה ${quote}` : ""}</div>
    </div>
  );
}

function Left({ n }: { n: number }) {
  return <span className={n <= 3 ? "font-semibold text-red-700" : "text-gray-600"}>· {n <= 0 ? "יום אחרון להזנה" : n === 1 ? "נשאר יום אחד" : `נשארו ${n} ימים`}</span>;
}
