"use client";

// 🙋 08.12 (Tamuz): the office's side of shift requests — pending grouped by slot (tier order), approve / reject,
// cancel an approved shift, and the calendar sync status (⚠️ = the Academy could not write it: check the staffing tab).
import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { bookingAdminCancelAction, bookingAdminListAction, bookingDecideAction, type AdminRequest } from "@/lib/booking/actions";

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const fmt = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return `יום ${DAYS[new Date(Date.UTC(y, m - 1, day)).getUTCDay()]} ${day}.${m}`;
};
const STATUS: Record<string, string> = {
  pending: "⏳ ממתין", approved: "✅ אושר", rejected: "❌ נדחה", withdrawn: "↩️ בוטל ע״י המבקש/ת", cancelled: "🚫 בוטל",
};
const TIER: Record<number, string> = { 1: "🥇 עדיפות 1", 2: "🥈 עדיפות 2", 3: "🥉 עדיפות 3" };
const cal = (r: AdminRequest) =>
  r.calendar === "done" ? (r.calendar_kind === "unassign" ? "🗓️ הוסר מהיומן ✓" : "🗓️ ביומן ✓")
  : r.calendar === "failed" ? `⚠️ היומן לא עודכן: ${r.calendar_note || "לבדוק בשיבוץ צוות באקדמיה"}`
  : r.calendar === "pending" ? "🗓️ ממתין לסנכרון (עד 10 דק׳)" : "";

export default function AdminBookingClient() {
  const [rows, setRows] = useState<AdminRequest[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<Record<string, string>>({});

  const load = async () => {
    setErr("");
    try { setRows(await bookingAdminListAction()); } catch (e: any) { setErr(e.message); setRows([]); }
  };
  useEffect(() => { load(); }, []);

  const pending = useMemo(() => {
    const g = new Map<string, AdminRequest[]>();
    (rows ?? []).filter((r) => r.status === "pending").forEach((r) => g.set(r.slot_id, [...(g.get(r.slot_id) ?? []), r]));
    return [...g.values()];
  }, [rows]);
  const approved = (rows ?? []).filter((r) => r.status === "approved");
  const failed = (rows ?? []).filter((r) => r.calendar === "failed" && r.status !== "approved");
  const recent = (rows ?? []).filter((r) => r.status !== "pending" && r.status !== "approved");

  const act = async (f: () => Promise<AdminRequest[]>) => {
    setBusy(true); setErr("");
    try { setRows(await f()); } catch (e: any) { setErr(e.message); load(); } finally { setBusy(false); }
  };
  const decide = (r: AdminRequest, approve: boolean) => {
    if (approve && r.rivals > 0 && !confirm(`יש עוד ${r.rivals} בקשות לאותה משבצת. הן יידחו אוטומטית (עם מייל). לאשר את ${r.full_name}?`)) return;
    act(() => bookingDecideAction(r.request_id, approve, reason[r.request_id] || ""));
  };
  const cancel = (r: AdminRequest) => {
    const why = (reason[r.request_id] || "").trim();
    if (why.length < 2) { setErr("לביטול צריך לכתוב סיבה (תישלח במייל)."); return; }
    if (!confirm(`לבטל את המשמרת של ${r.full_name}? המשבצת תוסר מהיומן ותחזור ללוח.`)) return;
    act(() => bookingAdminCancelAction(r.request_id, why));
  };
  const reasonBox = (r: AdminRequest, ph: string) => (
    <Input className="h-8 w-56 text-sm" placeholder={ph} value={reason[r.request_id] ?? ""} onChange={(e) => setReason({ ...reason, [r.request_id]: e.target.value })} />
  );
  const head = (r: AdminRequest) => (
    <div>
      <div className="font-semibold">{r.event_name} · {fmt(r.event_date)} · {r.start}–{r.end}</div>
      <div className="text-sm text-gray-600">{r.role}{r.location ? ` · ${r.location}` : ""}{r.quote ? ` · הצעה ${r.quote}` : ""}</div>
    </div>
  );

  return (
    <div dir="rtl" className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 text-black">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">🙋 בקשות שיבוץ</h1>
        <Button variant="outline" size="sm" onClick={load}>רענון</Button>
      </div>
      <p className="text-sm text-gray-600">
        מנהלי הצוות שבתעדוף מבקשים משבצות פנויות מהיומן. אישור = נכנס ליומן האירועים אוטומטית תוך ~10 דקות (כמו שיבוץ מהאקדמיה).
        אישור של בקשה אחת דוחה אוטומטית את שאר הבקשות לאותה משבצת.
      </p>
      {err ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{err}</div> : null}

      {failed.length ? (
        <Card className="p-4 border border-red-300 bg-red-50 space-y-1 text-sm">
          <div className="font-semibold">⚠️ לא עודכן ביומן</div>
          {failed.map((r) => <div key={r.request_id}>{r.full_name} · {r.event_name} {fmt(r.event_date)} · {cal(r)}</div>)}
        </Card>
      ) : null}

      <h2 className="text-lg font-semibold">⏳ ממתינות לאישור {rows ? `(${pending.reduce((n, l) => n + l.length, 0)})` : ""}</h2>
      {!rows ? <Card className="p-6 text-center text-gray-600">טוען…</Card>
        : pending.length === 0 ? <Card className="p-6 text-center text-gray-600">אין בקשות ממתינות 🎉</Card>
        : pending.map((list) => (
          <Card key={list[0].slot_id} className="p-4 space-y-2">
            {head(list[0])}
            {!list[0].slot_open ? <div className="text-sm text-red-700">המשבצת כבר לא פנויה ביומן.</div> : null}
            {list.map((r) => (
              <div key={r.request_id} className="flex flex-wrap items-center gap-2 rounded-md border border-gray-200 p-2 text-sm">
                <b>{r.full_name}</b>
                {r.tier ? <span className="text-gray-600">{TIER[r.tier]}</span> : null}
                <span className="text-gray-500">ביקש/ה {new Date(r.created_at).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short" })}</span>
                {r.same_day ? <span className="text-amber-700">· כבר משובץ/ת ב-{r.same_day} משמרות באותו יום</span> : null}
                <span className="flex-1" />
                {reasonBox(r, "סיבה (לא חובה)")}
                <Button size="sm" disabled={busy} className="bg-green-600 hover:bg-green-700" onClick={() => decide(r, true)}>אישור</Button>
                <Button size="sm" disabled={busy} variant="outline" onClick={() => decide(r, false)}>דחייה</Button>
              </div>
            ))}
          </Card>
        ))}

      <h2 className="text-lg font-semibold">✅ מאושרות</h2>
      {rows && approved.length === 0 ? <Card className="p-4 text-sm text-gray-600">אין.</Card> : null}
      {approved.map((r) => (
        <Card key={r.request_id} className="p-3 space-y-1">
          {head(r)}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <b>{r.full_name}</b>
            <span className={r.calendar === "failed" ? "text-red-700" : "text-gray-600"}>{cal(r)}</span>
            <span className="flex-1" />
            {reasonBox(r, "סיבת ביטול")}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => cancel(r)}>ביטול משמרת</Button>
          </div>
        </Card>
      ))}

      {recent.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-gray-600">היסטוריה (7 ימים) · {recent.length}</summary>
          <ul className="mt-2 space-y-1">
            {recent.map((r) => (
              <li key={r.request_id}>
                {STATUS[r.status]} · {r.full_name} · {r.event_name} {fmt(r.event_date)} {r.start}–{r.end} · {r.role}
                {r.reason ? ` · ${r.reason}` : ""}{r.decided_by_name ? ` · ${r.decided_by_name}` : ""}{r.calendar ? ` · ${cal(r)}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
