"use client";

// 🚨 06.12 (Tamuz): exceptions control + ⚙️ settings + 💬 anonymous worker feedback (admin only).
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  adminExceptionsAction, adminFeedbackAction, adminSettingsAction, adminSettingSetAction, type ExceptionRow,
  adminDataChecksAction, adminManualMatchesAction, rosterManualMarkAction, type ManualMatch, type ManualClosed,
} from "@/lib/ops/actions";

const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
const monthStart = (offset: number) => {
  const [y, m] = ymd(new Date()).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return d.toISOString().slice(0, 10);
};
const fmt = (d: string | null) => (d ? d.split("-").reverse().slice(0, 2).join(".") : "");
const SEV: Record<number, string> = { 3: "border-red-300 bg-red-50", 2: "border-amber-300 bg-amber-50", 1: "border-gray-200 bg-white" };
const SETTINGS: { key: string; label: string; hint: string }[] = [
  { key: "promo_min_fives", label: "🎖️ דירוגי ⭐5 לקידום", hint: "כמה דירוגי 5 כוכבים עד שעובד/ת הופך/ת למועמד/ת למנהל/ת צוות" },
  { key: "late_grace_min", label: "⏰ דקות חסד באיחור", hint: "סריקת QR אחרי השעה המתוכננת + הדקות האלה = איחור" },
  { key: "day_steps", label: "✅ צ׳קליסט יום האירוע", hint: "0 = כבוי, 1 = רק קבוצת הניסיון, 2 = כל מנהלי הצוות" },
  { key: "parking_max", label: "🅿️ תקרת החזר חנייה (₪)", hint: "הסכום המקסימלי לבקשה אחת" },
];

export default function ExceptionsClient() {
  const [from, setFrom] = useState(monthStart(-1));
  const [to, setTo] = useState(monthStart(1));
  const [rows, setRows] = useState<ExceptionRow[] | null>(null);
  const [err, setErr] = useState("");
  const [settings, setSettings] = useState<Record<string, number>>({});
  const [saved, setSaved] = useState("");
  const [fb, setFb] = useState<Awaited<ReturnType<typeof adminFeedbackAction>> | null>(null);
  const [mm, setMm] = useState<{ open: ManualMatch[]; closed: ManualClosed[] } | null>(null);
  const [busy, setBusy] = useState("");
  const [checks, setChecks] = useState<ExceptionRow[] | null>(null);
  const [checksErr, setChecksErr] = useState("");

  const load = async () => {
    setErr(""); setRows(null);
    try { setRows(await adminExceptionsAction(from, to)); } catch (e: any) { setErr(e.message); setRows([]); }
    adminManualMatchesAction().then(setMm).catch(() => setMm({ open: [], closed: [] }));
  };
  // 🔎 19.12: "already entered by hand" — the office decides, nothing closes by itself
  const mark = async (id: string, action: "close" | "keep" | "undo") => {
    setBusy(id + action); setErr("");
    try { await rosterManualMarkAction(id, action); await load(); } catch (e: any) { setErr(e.message); } finally { setBusy(""); }
  };
  useEffect(() => {
    load();
    adminSettingsAction().then(setSettings).catch(() => {});
    adminFeedbackAction().then(setFb).catch(() => {});
    adminDataChecksAction().then(setChecks).catch((e) => { setChecks([]); setChecksErr(e.message); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const byTitle = (list: ExceptionRow[] | null) => {
    const g = new Map<string, ExceptionRow[]>();
    (list ?? []).forEach((r) => g.set(r.title, [...(g.get(r.title) ?? []), r]));
    return [...g.entries()];
  };
  const groups = useMemo(() => byTitle(rows), [rows]);
  const checkGroups = useMemo(() => byTitle(checks), [checks]);

  const saveSetting = async (key: string) => {
    setSaved("");
    try { await adminSettingSetAction(key, Number(settings[key])); setSaved(key); } catch (e: any) { setErr(e.message); }
  };

  return (
    <div dir="rtl" className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 text-black">
      <h1 className="text-2xl font-bold">🚨 בקרת חריגים</h1>
      <div className="flex flex-wrap items-end gap-2 text-sm">
        <label>מ-<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></label>
        <label>עד (לא כולל)<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></label>
        <Button onClick={load} className="bg-orange-500 hover:bg-orange-600">רענון</Button>
      </div>
      {err ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{err}</div> : null}
      {mm && (mm.open.length > 0 || mm.closed.length > 0) ? (
        <Card id="manual" className="p-4 border border-amber-300 bg-amber-50 space-y-2">
          <div className="font-semibold">🔎 אירועים שנראה שכבר הוזנו ידנית</div>
          <p className="text-xs text-gray-600">
            האירוע לא נשלח מ&quot;הזנה מאירוע&quot;, אבל לרוב הצוות שלו כבר יש משמרת באותו יום (בשם אחר). לבדוק, ואם זה אותו אירוע לסגור.
            שום דבר לא נסגר לבד.
          </p>
          {mm.open.length === 0 ? <div className="text-sm text-gray-600">אין הצעות פתוחות.</div> : (
            <ul className="space-y-2">
              {mm.open.map((m) => (
                <li key={m.id} className="rounded-md border border-amber-200 bg-white p-2 text-sm">
                  <div><b>{m.event_name}</b> · {fmt(m.event_date)}{m.location ? ` · ${m.location}` : ""}</div>
                  <div className="text-gray-700">
                    {m.matched} מתוך {m.crew} עובדים כבר עם משמרת באותו יום{m.names ? <> · הוזן בשם: «{m.names}»</> : null}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Button size="sm" disabled={!!busy} onClick={() => mark(m.id, "close")} className="bg-orange-500 hover:bg-orange-600">
                      {busy === m.id + "close" ? "סוגר…" : "הוזן, לסגור"}
                    </Button>
                    <Button size="sm" variant="outline" disabled={!!busy} onClick={() => mark(m.id, "keep")}>לא אותו אירוע, להשאיר</Button>
                    <Link href="/admin/all-shifts" className="self-center text-orange-700 underline">לבדוק במשמרות</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {mm.closed.length > 0 ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-gray-600">נסגרו לאחרונה ({mm.closed.length})</summary>
              <ul className="mt-1 space-y-1">
                {mm.closed.map((c) => (
                  <li key={c.id}>
                    {c.event_name} · {fmt(c.event_date)} · נסגר ע״י {c.by ?? "?"}
                    <button type="button" disabled={!!busy} onClick={() => mark(c.id, "undo")} className="ms-2 text-orange-700 underline">ביטול</button>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </Card>
      ) : null}
      {rows === null ? <Card className="p-6 text-center text-gray-600">טוען…</Card>
        : groups.length === 0 ? <Card className="p-6 text-center text-gray-600">אין חריגים בתקופה הזו 🎉</Card>
        : groups.map(([title, list]) => (
          <Card key={title} className={`p-4 border ${SEV[list[0].sev] ?? SEV[1]}`}>
            <div className="font-semibold mb-1">{title} <span className="text-gray-500 font-normal">({list.length})</span></div>
            <ul className="text-sm space-y-0.5">
              {list.slice(0, 30).map((r, i) => (
                <li key={i}>
                  {r.detail}
                  {r.kind === "parking" ? <Link href="/admin/expenses" className="ms-2 text-orange-700 underline">לטיפול</Link> : null}
                  {r.kind === "roster_open" ? <Link href="/manager/event-entry" className="ms-2 text-orange-700 underline">לפתוח</Link> : null}
                  {r.kind === "roster_manual" ? <a href="#manual" className="ms-2 text-orange-700 underline">לבדוק ולסגור</a> : null}
                  {r.kind === "pending" ? <Link href="/admin/all-shifts" className="ms-2 text-orange-700 underline">למשמרות</Link> : null}
                  {r.worker_id && (r.kind === "mgr_unrated" || r.kind === "promo") ? <Link href="/admin/all-workers" className="ms-2 text-orange-700 underline">לכרטיס העובד</Link> : null}
                </li>
              ))}
              {list.length > 30 ? <li className="text-gray-500">ועוד {list.length - 30}…</li> : null}
            </ul>
          </Card>
        ))}

      {/* 31.12: checks of the workers' data itself, whatever dates are chosen above */}
      <div className="space-y-2" id="checks">
        <h2 className="text-lg font-bold">🧹 בדיקות נתונים</h2>
        {checksErr ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{checksErr}</div>
          : checks === null ? <Card className="p-4 text-center text-gray-600">טוען…</Card>
          : checkGroups.length === 0 ? <Card className="p-4 text-center text-gray-600">הכול תקין</Card>
          : checkGroups.map(([title, list]) => (
            <details key={title} open={list[0].sev === 3} className={`rounded-md border p-3 ${SEV[list[0].sev] ?? SEV[1]}`}>
              <summary className="cursor-pointer font-semibold">{title} <span className="text-gray-500 font-normal">({list.length})</span></summary>
              <ul className="mt-1 text-sm space-y-0.5">
                {list.map((r, i) => (
                  <li key={i}>
                    {r.detail}
                    {r.kind === "docs_soon" && r.worker_id ? <Link href={`/admin/documents?worker=${r.worker_id}`} className="ms-2 text-orange-700 underline">למסמכים</Link> : null}
                    {r.kind === "inquiry" ? <Link href="/admin/inquiries" className="ms-2 text-orange-700 underline">לענות</Link> : null}
                    {r.kind === "odd_shift" || (r.kind.startsWith("pay_") && r.kind !== "pay_error") ? <Link href="/admin/all-shifts" className="ms-2 text-orange-700 underline">למשמרות</Link> : null}
                    {["black_again", "bank", "dup_id", "dup_phone", "short_name"].includes(r.kind) ? <Link href="/admin/all-workers" className="ms-2 text-orange-700 underline">לכל העובדים</Link> : null}
                  </li>
                ))}
              </ul>
            </details>
          ))}
      </div>

      <Card className="p-4 space-y-3">
        <div className="font-semibold">⚙️ הגדרות</div>
        {SETTINGS.map((s) => (
          <div key={s.key} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-48">{s.label}</span>
            <Input type="number" min={0} className="w-24" value={settings[s.key] ?? ""} onChange={(e) => setSettings({ ...settings, [s.key]: Number(e.target.value) })} />
            <Button variant="outline" size="sm" onClick={() => saveSetting(s.key)}>שמירה</Button>
            {saved === s.key ? <span className="text-green-700">נשמר ✓</span> : null}
            <span className="text-gray-500 w-full sm:w-auto">{s.hint}</span>
          </div>
        ))}
      </Card>

      <Card className="p-4 space-y-2">
        <div className="font-semibold">💬 משוב אנונימי מהעובדים</div>
        <p className="text-xs text-gray-500">אירוע מוצג רק מ-3 תשובות, מנהל/ת צוות רק מ-5 — כדי שלא יהיה אפשר לזהות מי כתב.</p>
        {!fb ? <div className="text-sm text-gray-500">טוען…</div>
          : fb.events.length === 0 && fb.managers.length === 0 ? <div className="text-sm text-gray-500">עוד אין מספיק תשובות.</div>
          : (
            <>
              {fb.managers.length ? (
                <div className="text-sm"><b>מנהלי צוות:</b> {fb.managers.map((m) => `${m.manager} ${m.avg}/5 (${m.n})`).join(" · ")}</div>
              ) : null}
              <ul className="text-sm space-y-1">
                {fb.events.map((e, i) => (
                  <li key={i}>
                    <b>{e.event_name}</b> {fmt(e.event_date)} · {e.avg}/5 ({e.n}){e.managers ? ` · מנהל/ת: ${e.managers}` : ""}
                    {e.notes?.length ? <div className="text-gray-600 pe-4">„{e.notes.join("” · „")}”</div> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
      </Card>
    </div>
  );
}
