"use client";

// 📋 06.12 (Tamuz): mark the event crew (from the Academy) and send to payroll.
import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { WorkerCombobox } from "../add-shifts/worker-combobox";
import { BlacklistBadge } from "@/components/blacklist-control";
import { ATTENDANCE_LABELS, type Attendance, type Roster, type RosterRow, type RosterRowInput } from "@/lib/rosters/types";
import { listRostersAction, saveRosterAction, submitRosterAction } from "@/lib/rosters/actions";

type Worker = { id: string; email: string; full_name: string; employee_number?: string | null };
type Props = { rosters: Roster[]; workers: Worker[]; isAdmin: boolean; loadError: string | null };

const fmtDate = (d: string) => {
  const [y, m, day] = d.split("-");
  return `${day}.${m}.${y}`;
};
const isToday = (d: string) => d === new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });

function initRows(r: Roster): Record<string, RosterRowInput> {
  const o: Record<string, RosterRowInput> = {};
  r.rows.forEach((x) => {
    o[x.id] = {
      id: x.id,
      worker_id: x.worker_id,
      attendance: x.attendance ?? (x.is_backup ? "not_needed" : null),
      late_min: x.late_min,
      actual_start: x.actual_start ?? x.planned_start,
      actual_end: x.actual_end ?? x.planned_end,
      note: x.note ?? "",
    };
  });
  return o;
}

export default function EventEntryClient({ rosters: initial, workers, isAdmin, loadError }: Props) {
  const [rosters, setRosters] = useState<Roster[]>(initial);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = rosters.find((r) => r.id === openId) || null;
  const waiting = rosters.filter((r) => r.status !== "submitted");
  const done = rosters.filter((r) => r.status === "submitted");

  const refresh = async () => {
    try { setRosters(await listRostersAction()); } catch { /* keep what we have */ }
  };

  if (open) {
    return <RosterForm key={open.id} roster={open} workers={workers} isAdmin={isAdmin}
      onBack={() => { setOpenId(null); refresh(); }} onSaved={(r) => setRosters((all) => all.map((x) => (x.id === r.id ? r : x)))} />;
  }

  return (
    <div dir="rtl" className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 text-black">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">📋 הזנה מאירוע</h1>
        <Link href="/manager/add-shifts" className="text-sm text-orange-700 underline">הזנה ידנית ←</Link>
      </div>
      <p className="text-sm text-gray-600">
        הצוות של כל אירוע מגיע מהשיבוץ באקדמיה, מהבוקר של יום האירוע. מסמנים מי הגיע, מתקנים שעות ושולחים למשכורות.
        {isAdmin ? " (משרד: רואים את כל האירועים.)" : " רואים רק אירועים שבהם את/ה מנהל/ת הצוות."}
      </p>
      {loadError ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">לא הצלחתי לטעון: {loadError}</div> : null}

      {waiting.length === 0 ? (
        <Card className="p-6 text-center text-gray-600">אין אירועים שמחכים להזנה 🎉</Card>
      ) : (
        waiting.map((r) => {
          const marked = r.rows.filter((x) => x.attendance).length;
          return (
            <Card key={r.id} className="p-4 cursor-pointer hover:bg-orange-50 transition-colors" onClick={() => setOpenId(r.id)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{r.event_name || "אירוע"}</div>
                  <div className="text-sm text-gray-600">
                    {fmtDate(r.event_date)}{isToday(r.event_date) ? " · היום" : ""}{r.location ? ` · ${r.location}` : ""}{r.quote ? ` · הצעה ${r.quote}` : ""}
                  </div>
                </div>
                <div className="text-sm">
                  {r.rows.length} בצוות · סומנו {marked}/{r.rows.length}
                  {r.status === "submitting" ? <span className="ms-2 text-amber-700">(בשליחה…)</span> : null}
                </div>
              </div>
            </Card>
          );
        })
      )}

      {done.length ? (
        <div className="pt-2 text-sm text-gray-600">
          <b>נשלחו לאחרונה:</b> {done.map((r) => `${r.event_name} ${fmtDate(r.event_date)} (${r.submitted_by_name || ""})`).join(" · ")}
        </div>
      ) : null}
    </div>
  );
}

function RosterForm({ roster, workers, isAdmin, onBack, onSaved }: {
  roster: Roster; workers: Worker[]; isAdmin: boolean; onBack: () => void; onSaved: (r: Roster) => void;
}) {
  const [rows, setRows] = useState<Record<string, RosterRowInput>>(() => initRows(roster));
  const [busy, setBusy] = useState<"" | "save" | "send">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sent, setSent] = useState<{ shifts: number; flagged: number } | null>(null);
  const [confirm, setConfirm] = useState(false);

  const set = (id: string, patch: Partial<RosterRowInput>) => {
    setRows((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
    setMsg(null);
  };
  const list = Object.values(rows);
  const missing = roster.rows.filter((r) => !rows[r.id]?.attendance).length;
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    list.forEach((x) => { if (x.attendance) c[x.attendance] = (c[x.attendance] || 0) + 1; });
    return c;
  }, [list]);

  const save = async () => {
    setBusy("save");
    try { onSaved(await saveRosterAction(roster.id, list)); setMsg({ ok: true, text: "✓ נשמר (עוד לא נשלח למשכורות)" }); }
    catch (e: any) { setMsg({ ok: false, text: e?.message || "לא נשמר" }); }
    finally { setBusy(""); }
  };

  const send = async () => {
    setConfirm(false);
    setBusy("send");
    try { setSent(await submitRosterAction(roster.id, list)); }
    catch (e: any) { setMsg({ ok: false, text: e?.message || "לא נשלח" }); }
    finally { setBusy(""); }
  };

  if (sent) {
    return (
      <div dir="rtl" className="mx-auto max-w-2xl p-6 text-center space-y-3 text-black">
        <div className="text-5xl">✅</div>
        <h2 className="text-xl font-bold">נשלח למשכורות</h2>
        <p>{sent.shifts} משמרות נוצרו וממתינות לאישור משרד.</p>
        {sent.flagged ? <p className="text-amber-800">⚠️ {sent.flagged} שלא הגיעו סומנו "לבדוק" ברשימה השחורה.</p> : null}
        <Button onClick={onBack} className="bg-orange-600 hover:bg-orange-700 text-white">חזרה לאירועים</Button>
      </div>
    );
  }

  return (
    <div dir="rtl" className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 text-black">
      <button onClick={onBack} className="text-sm text-gray-600 hover:text-black">→ חזרה לאירועים</button>
      <div>
        <h1 className="text-xl font-bold">{roster.event_name || "אירוע"}</h1>
        <div className="text-sm text-gray-600">
          {fmtDate(roster.event_date)}{roster.location ? ` · ${roster.location}` : ""}{roster.quote ? ` · הצעה ${roster.quote}` : ""}
        </div>
        <div className="mt-1 text-sm">
          {(Object.keys(ATTENDANCE_LABELS) as Attendance[]).map((a) => (counts[a] ? <span key={a} className="me-3">{ATTENDANCE_LABELS[a]} {counts[a]}</span> : null))}
          {missing ? <span className="text-red-700">חסר סימון: {missing}</span> : null}
        </div>
      </div>

      {roster.rows.map((r) => (
        <CrewRow key={r.id} r={r} v={rows[r.id]} workers={workers} onChange={(p) => set(r.id, p)} />
      ))}

      {msg ? <div className={cn("rounded-md p-3 text-sm", msg.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800")}>{msg.text}</div> : null}

      <div className="sticky bottom-0 flex flex-wrap gap-2 border-t bg-white py-3">
        <Button variant="outline" disabled={!!busy} onClick={save}>{busy === "save" ? "שומר…" : "💾 שמירה (בלי לשלוח)"}</Button>
        <Button disabled={!!busy || missing > 0} onClick={() => setConfirm(true)} className="bg-orange-600 hover:bg-orange-700 text-white">
          {busy === "send" ? "שולח…" : "📤 שליחה למשכורות"}
        </Button>
        {missing ? <span className="self-center text-xs text-gray-600">כדי לשלוח צריך לסמן את כל הצוות.</span> : null}
      </div>

      {confirm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setConfirm(false)}>
          <Card className="max-w-md p-5 space-y-3 text-black" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold">לשלוח למשכורות?</h3>
            <p className="text-sm">
              ייווצרו משמרות למי שהגיע/ה או איחר/ה ({(counts.arrived || 0) + (counts.late || 0)}), ממתינות לאישור משרד.
              {counts.no_show ? ` ${counts.no_show} שלא הגיעו יסומנו ⚠️ "לבדוק" ברשימה השחורה.` : ""}
              {" "}אחרי השליחה אי אפשר לשלוח שוב את האירוע הזה.
            </p>
            <div className="flex gap-2">
              <Button onClick={send} className="bg-orange-600 hover:bg-orange-700 text-white">כן, לשלוח</Button>
              <Button variant="ghost" onClick={() => setConfirm(false)}>ביטול</Button>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

function CrewRow({ r, v, workers, onChange }: { r: RosterRow; v: RosterRowInput; workers: Worker[]; onChange: (p: Partial<RosterRowInput>) => void }) {
  const came = v.attendance === "arrived" || v.attendance === "late";
  const options: Attendance[] = r.is_backup ? ["arrived", "late", "not_needed", "no_show"] : ["arrived", "late", "no_show"];
  return (
    <Card className={cn("p-3 space-y-2", !v.attendance && "border-orange-300")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold">{r.full_name || "—"}</span>
          {r.bl_level ? <BlacklistBadge mark={{ level: r.bl_level } as any} className="ms-2" /> : null}
          <div className="text-xs text-gray-600">
            {r.role_label || "דייל"}{r.planned_start ? ` · ${r.planned_start}-${r.planned_end || "?"}` : ""}
            {r.employee_number ? ` · מס' ${r.employee_number}` : ""}{r.phone ? ` · ${r.phone}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          {options.map((a) => (
            <button key={a} type="button" onClick={() => onChange({ attendance: a })}
              className={cn("rounded-full border px-3 py-1 text-sm",
                v.attendance === a ? "border-orange-600 bg-orange-600 text-white" : "border-gray-300 bg-white hover:bg-gray-50")}>
              {ATTENDANCE_LABELS[a]}
            </button>
          ))}
        </div>
      </div>

      {!r.worker_id ? (
        <div className="rounded-md bg-red-50 p-2 text-xs text-red-800 space-y-1">
          <div>⚠️ השם מהיומן לא נמצא בפורטל. אם הגיע/ה: לבחור את העובד/ת מהרשימה (אחרת לא תיווצר משמרת).</div>
          <WorkerCombobox workers={workers} value={v.worker_id || ""} onChange={(id) => onChange({ worker_id: id })} label="" placeholder="בחירת עובד/ת" />
        </div>
      ) : null}
      {r.has_shift && came ? (
        <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">כבר הוזנה משמרת לעובד/ת הזה/ו בתאריך הזה: לא תיווצר משמרת נוספת.</div>
      ) : null}

      {came ? (
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label className="space-y-1"><div className="text-xs text-gray-600">התחלה</div>
            <Input type="time" value={v.actual_start || ""} onChange={(e) => onChange({ actual_start: e.target.value })} className="w-28" /></label>
          <label className="space-y-1"><div className="text-xs text-gray-600">סיום</div>
            <Input type="time" value={v.actual_end || ""} onChange={(e) => onChange({ actual_end: e.target.value })} className="w-28" /></label>
          {v.attendance === "late" ? (
            <label className="space-y-1"><div className="text-xs text-gray-600">איחור (דקות)</div>
              <Input type="number" min={0} max={600} value={v.late_min ?? ""} onChange={(e) => onChange({ late_min: e.target.value === "" ? null : Number(e.target.value) })} className="w-24" /></label>
          ) : null}
        </div>
      ) : null}
      {v.attendance === "no_show" ? (
        <div className="text-xs text-amber-800">יסומן/תסומן אוטומטית ⚠️ "לבדוק" ברשימה השחורה בשליחה.</div>
      ) : null}
      {v.attendance ? (
        <Input value={v.note || ""} maxLength={300} onChange={(e) => onChange({ note: e.target.value })}
          placeholder="הערה (רק משרד רואה)" className="text-sm" />
      ) : null}
    </Card>
  );
}
