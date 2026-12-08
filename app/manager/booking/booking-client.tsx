"use client";

// 🙋 08.12 (Tamuz): free calendar slots → ask (per day, any role) → the office approves → the Academy calendar.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { bookingBoardAction, bookingCancelAction, bookingRequestAction, type Board, type BoardSlot } from "@/lib/booking/actions";

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const fmt = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return `יום ${DAYS[new Date(Date.UTC(y, m - 1, day)).getUTCDay()]} ${day}.${m}`;
};
const STATUS: Record<string, string> = {
  pending: "⏳ ממתין לאישור המשרד", approved: "✅ אושר", rejected: "❌ לא אושר", withdrawn: "↩️ בוטל על ידך", cancelled: "🚫 בוטל",
};
const shekel = (n: number) => `₪${Math.round(n).toLocaleString("he-IL")}`;

export default function BookingClient() {
  const [board, setBoard] = useState<Board | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setErr("");
    try { setBoard(await bookingBoardAction()); } catch (e: any) { setErr(e.message); }
  };
  useEffect(() => { load(); }, []);

  const groups = useMemo(() => {
    const g = new Map<string, BoardSlot[]>();
    (board?.slots ?? []).forEach((s) => {
      const k = `${s.event_date}|${s.event_name}|${s.quote}`;
      g.set(k, [...(g.get(k) ?? []), s]);
    });
    return [...g.entries()];
  }, [board]);

  const request = async (slotId: string) => {
    setBusy(true); setErr(""); setMsg("");
    try {
      setBoard(await bookingRequestAction(slotId, ack));
      setMsg("הבקשה נשלחה ✓ המשרד יאשר ותקבל/י מייל. אחרי האישור המשמרת נכנסת ליומן.");
      setOpen(null); setAck(false);
    } catch (e: any) { setErr(e.message); load(); } finally { setBusy(false); }
  };
  const cancel = async (requestId: string, approved: boolean) => {
    if (!confirm(approved ? "לבטל את המשמרת שאושרה? המשבצת תתפנה ותחזור ללוח." : "לבטל את הבקשה?")) return;
    setBusy(true); setErr(""); setMsg("");
    try { setBoard(await bookingCancelAction(requestId)); setMsg("בוטל ✓"); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const active = (board?.mine ?? []).filter((r) => r.status === "pending" || r.status === "approved");
  const past = (board?.mine ?? []).filter((r) => r.status !== "pending" && r.status !== "approved");

  return (
    <div dir="rtl" className="mx-auto max-w-3xl p-4 sm:p-6 space-y-4 text-black">
      <h1 className="text-2xl font-bold">🙋 בקשת שיבוץ</h1>
      <p className="text-sm text-gray-600">
        משבצות פנויות ביומן האירועים. בוחרים משבצת (כל יום בנפרד, כל תפקיד), המשרד מאשר, והמשמרת נכנסת ליומן אוטומטית.
        ביטול: עד 48 שעות לפני המשמרת כאן; אחר כך רק דרך המשרד ועם מחליף/ה.
      </p>
      {err ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{err}</div> : null}
      {msg ? <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">{msg}</div> : null}

      <Card className="p-4 space-y-2">
        <div className="font-semibold">📅 המשמרות הקרובות שלי</div>
        {!board ? <div className="text-sm text-gray-500">טוען…</div>
          : active.length === 0 ? <div className="text-sm text-gray-500">אין כרגע בקשות או משמרות מהלוח.</div>
          : active.map((r) => (
            <div key={r.request_id} className={`rounded-md border p-3 text-sm ${r.status === "approved" ? "border-green-300 bg-green-50" : "border-amber-200 bg-amber-50"}`}>
              <div className="font-medium">{r.event_name} · {fmt(r.event_date)} · {r.start}–{r.end}</div>
              <div className="text-gray-700">{r.role}{r.location ? ` · ${r.location}` : ""}</div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span>{STATUS[r.status]}</span>
                {r.status === "approved" ? <span className="text-gray-600">{r.calendar === "done" ? "· ביומן ✓" : r.calendar === "failed" ? "· ⚠️ המשרד בודק את היומן" : "· נכנס ליומן…"}</span> : null}
                {r.can_cancel ? (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => cancel(r.request_id, r.status === "approved")}>ביטול</Button>
                ) : r.status === "approved" ? <span className="text-xs text-red-700">פחות מ-48 שעות: ביטול רק דרך המשרד</span> : null}
              </div>
            </div>
          ))}
        {past.length ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-gray-600">היסטוריה (7 ימים)</summary>
            <ul className="mt-1 space-y-1">
              {past.map((r) => (
                <li key={r.request_id}>{STATUS[r.status]} · {r.event_name} {fmt(r.event_date)} {r.start}–{r.end} · {r.role}{r.reason ? ` · ${r.reason}` : ""}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>

      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">משבצות פנויות</h2>
        <Button variant="outline" size="sm" onClick={load}>רענון</Button>
      </div>
      {!board ? <Card className="p-6 text-center text-gray-600">טוען…</Card>
        : groups.length === 0 ? <Card className="p-6 text-center text-gray-600">אין כרגע משבצות פנויות. הלוח מתעדכן כל שעה.</Card>
        : groups.map(([k, list]) => (
          <Card key={k} className="p-4 space-y-2">
            <div>
              <div className="font-semibold">{list[0].event_name}</div>
              <div className="text-sm text-gray-600">{fmt(list[0].event_date)}{list[0].location ? ` · ${list[0].location}` : ""}</div>
            </div>
            {list.map((s) => (
              <div key={s.slot_id} className="rounded-md border border-gray-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <b>{s.role || "משבצת"}</b> · {s.start && s.end ? <>{s.start}–{s.end} ({s.hours} ש׳)
                    <span className="ms-2 text-gray-600">צפי שכר: {shekel(s.expected_pay)}</span></> : <span className="text-gray-600">שעות טרם נקבעו</span>}
                  </div>
                  {s.my_request ? <span>{STATUS[s.my_request.status]}</span>
                    : <Button size="sm" className="bg-orange-500 hover:bg-orange-600" onClick={() => { setOpen(open === s.slot_id ? null : s.slot_id); setAck(false); }}>🙋 בקש</Button>}
                </div>
                {open === s.slot_id ? (
                  <div className="mt-3 space-y-2 border-t pt-3">
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                      <span>
                        אני מתחייב/ת להגיע בזמן, בקוד הלבוש ולפי נהלי XTAG (<Link href="/manager/guide" className="text-orange-700 underline">המדריך</Link>),
                        ויודע/ת שביטול פחות מ-48 שעות לפני המשמרת הוא רק דרך המשרד ועם מחליף/ה.
                      </span>
                    </label>
                    <div className="text-xs text-gray-500">צפי השכר משוער (לפי התעריף שלך + נסיעות); השכר בפועל לפי השעות שנרשמות באירוע.</div>
                    <div className="flex gap-2">
                      <Button size="sm" disabled={!ack || busy} className="bg-orange-500 hover:bg-orange-600" onClick={() => request(s.slot_id)}>שליחת בקשה</Button>
                      <Button size="sm" variant="outline" onClick={() => setOpen(null)}>סגירה</Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </Card>
        ))}
    </div>
  );
}
