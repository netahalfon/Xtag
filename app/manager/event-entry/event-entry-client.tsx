"use client";

// 📋 06.12 (Tamuz): mark the event crew (from the Academy) and send to payroll.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { WorkerCombobox } from "../add-shifts/worker-combobox";
import { BlacklistBadge } from "@/components/blacklist-control";
import { ATTENDANCE_LABELS, type Attendance, type DayShift, type DupChoice, type Roster, type RosterRow, type RosterRowInput } from "@/lib/rosters/types";
import { listRostersAction, saveRosterAction, submitRosterAction, crewAddAction, crewReplaceAction, crewRemoveAction, dayShiftsAction } from "@/lib/rosters/actions";
import { REVIEW_REQUIRED, STARS } from "@/lib/rosters/ratings";
import { rosterQrAction, parkingAddAction, parkingEventsAction, type ParkingEvent } from "@/lib/ops/actions";
import qrcode from "@/lib/vendor/qrcode-generator";
import { receiptFormData } from "@/lib/compress-receipt";
import { DayStepsCard } from "./day-steps";

export type Worker = { id: string; email: string; full_name: string; employee_number?: string | null };
type Props = { rosters: Roster[]; workers: Worker[]; isAdmin: boolean; meId: string; loadError: string | null };

export const fmtDate = (d: string) => {
  const [y, m, day] = d.split("-");
  return `${day}.${m}.${y}`;
};
const CAME: Attendance[] = ["arrived", "late", "early"];
const lateMin = (plan: string | null, real: string) => {
  if (!plan || !/^\d{1,2}:\d{2}$/.test(real)) return null;
  const m = (t: string) => +t.split(":")[0] * 60 + +t.split(":")[1];
  return Math.max(0, m(real) - m(plan)) || null;
};
export const isToday = (d: string) => d === new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
// 📱 QR works on the event day (and the night after it)
const qrDay = (d: string) => isToday(d) || d === new Date(Date.now() - 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });

function initRow(x: RosterRow): RosterRowInput {
  return {
      id: x.id,
      worker_id: x.worker_id,
      attendance: x.attendance ?? (x.is_backup ? "arrived" : null), // a backup always comes (Tamuz 06.12)
      late_min: x.late_min,
      actual_start: x.actual_start ?? x.planned_start,
      actual_end: x.actual_end ?? x.planned_end,
      note: x.note ?? "",
      rating: x.rating ?? null,
      review: x.review ?? "",
  };
}
function initRows(r: Roster): Record<string, RosterRowInput> {
  const o: Record<string, RosterRowInput> = {};
  r.rows.forEach((x) => { o[x.id] = initRow(x); });
  return o;
}

export default function EventEntryClient({ rosters: initial, workers, isAdmin, meId, loadError }: Props) {
  const [rosters, setRosters] = useState<Roster[]>(initial);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = rosters.find((r) => r.id === openId) || null;
  const waiting = rosters.filter((r) => r.status !== "submitted");
  const done = rosters.filter((r) => r.status === "submitted");

  const refresh = async () => {
    try { setRosters(await listRostersAction()); } catch { /* keep what we have */ }
  };

  if (open) {
    return <RosterForm key={open.id} roster={open} workers={workers} isAdmin={isAdmin} meId={meId}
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
          const crew = r.rows.filter((x) => x.mgr_change !== "removed");
          const marked = crew.filter((x) => x.attendance).length;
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
                  {crew.length} בצוות · סומנו {marked}/{crew.length}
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

export function RosterForm({ roster, workers, isAdmin, meId, onBack, onSaved, retro = false }: {
  retro?: boolean; // 🕓 11.12: entered after the fact (/manager/retro-entry)
  roster: Roster; workers: Worker[]; isAdmin: boolean; meId: string; onBack: () => void; onSaved: (r: Roster) => void;
}) {
  // ✍️ per row: only the FIELDS the manager changed. Everything else (QR check-in times, walk-ins) always comes
  // fresh from the server, so a save/send never overwrites a scan with a stale value (review 07.12 #1)
  const touched = useRef(new Map<string, Set<keyof RosterRowInput>>());
  // 💾 07.12 deep review: what the manager marked is also kept on the phone (a draft) until it's saved, so a reload,
  // a switch to WhatsApp or the camera for the parking receipt never loses it
  const draftKey = `xtag_roster_draft_${roster.id}`;
  const [restored, setRestored] = useState(0);
  const [rows, setRows] = useState<Record<string, RosterRowInput>>(() => {
    const o = initRows(roster);
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) || "null") as Record<string, Partial<RosterRowInput>> | null;
      if (d) Object.entries(d).forEach(([id, patch]) => {
        if (!o[id]) return;
        o[id] = { ...o[id], ...patch };
        touched.current.set(id, new Set(Object.keys(patch) as (keyof RosterRowInput)[]));
      });
    } catch { /* no draft */ }
    return o;
  });
  useEffect(() => { setRestored(touched.current.size); }, []); // eslint-disable-line
  const [busy, setBusy] = useState<"" | "save" | "send">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sent, setSent] = useState<{ shifts: number; flagged: number } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [dirty, setDirty] = useState(0);
  const [qr, setQr] = useState(false);
  const [park, setPark] = useState(false);
  // ✍️ 08.12 (Tamuz): add / replace / remove crew — the event's team manager or an admin, while the event is open
  const [crew, setCrew] = useState<null | { mode: "add" } | { mode: "replace" | "remove"; row: RosterRow }>(null);
  const canCrew = roster.status === "open";
  // 🅿️ only the event's team manager(s) — never stewards (Tamuz 07.12)
  const iManage = roster.rows.some((r) => r.is_manager && r.worker_id === meId);
  // who is in each row — if the Academy puts another person in a row, the marks typed for the previous one are dropped
  const who = useRef(new Map(roster.rows.map((r) => [r.id, r.worker_id || r.full_name])));
  const writeDraft = (all: Record<string, RosterRowInput>) => {
    const d: Record<string, Partial<RosterRowInput>> = {};
    touched.current.forEach((keys, id) => {
      if (!all[id]) return;
      const p: Partial<RosterRowInput> = {};
      keys.forEach((k) => { (p as any)[k] = all[id][k]; });
      d[id] = p;
    });
    try { if (Object.keys(d).length) localStorage.setItem(draftKey, JSON.stringify(d)); else localStorage.removeItem(draftKey); } catch { /* full / private */ }
    setDirty(Object.keys(d).length);
  };
  const clearTouched = () => {
    touched.current.clear();
    try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
    setDirty(0); setRestored(0);
  };
  const set = (id: string, patch: Partial<RosterRowInput>) => {
    const t = touched.current.get(id) || new Set<keyof RosterRowInput>();
    (Object.keys(patch) as (keyof RosterRowInput)[]).forEach((k) => t.add(k));
    touched.current.set(id, t);
    setRows((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
    setMsg(null);
  };
  useEffect(() => { writeDraft(rows); }, [rows]); // eslint-disable-line
  const merge = (fresh: Roster, all: Record<string, RosterRowInput>) => {
    const o: Record<string, RosterRowInput> = {};
    fresh.rows.forEach((x) => {
      const now = x.worker_id || x.full_name, before = who.current.get(x.id);
      if (before !== undefined && before !== now) touched.current.delete(x.id); // another person in this row now
      who.current.set(x.id, now);
      const base = initRow(x), cur = all[x.id], t = touched.current.get(x.id);
      if (cur && t) t.forEach((k) => { (base as any)[k] = cur[k]; });
      o[x.id] = base;
    });
    return o;
  };
  // 📱 pull QR check-ins (and walk-ins) into the form, keeping only what the manager typed
  const pull = async () => {
    try {
      const fresh = (await listRostersAction()).find((x) => x.id === roster.id);
      if (!fresh) return;
      onSaved(fresh);
      setRows((all) => merge(fresh, all));
    } catch { /* keep what we have */ }
  };
  // after a crew change: the server's event (the new / replaced rows come in, what the manager typed stays)
  const applyFresh = (fresh: Roster) => { onSaved(fresh); setRows((all) => merge(fresh, all)); };
  // 🔄 the form refreshes itself every 20 s (and when the phone comes back to the page) — not only with the QR open
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") pull(); }, 20000);
    const onVis = () => { if (document.visibilityState === "visible") pull(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster.id]);
  // ⚠️ leaving the page with unsaved marks: the browser asks (the draft is kept on the phone anyway)
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);
  // right before save/send: the freshest server rows + the manager's own edits. No connection → stop (never send stale rows)
  const freshList = async (): Promise<RosterRowInput[]> => {
    let fresh: Roster | undefined;
    try { fresh = (await listRostersAction()).find((x) => x.id === roster.id); }
    catch { throw new Error("אין חיבור כרגע, לא נשמר. הסימונים שמורים בטלפון, לנסות שוב בעוד רגע."); }
    if (!fresh) throw new Error("האירוע לא נמצא (אולי כבר נשלח). לחזור לרשימת האירועים.");
    const m = merge(fresh, rows);
    setRows(m);
    return Object.values(m);
  };
  // what a save sends: only the fields the manager changed (the server keeps everything else as it is)
  const changedOnly = (all: Record<string, RosterRowInput>): RosterRowInput[] => {
    const out: RosterRowInput[] = [];
    touched.current.forEach((keys, id) => {
      if (!all[id]) return;
      const p: any = { id };
      keys.forEach((k) => { p[k] = all[id][k]; });
      out.push(p);
    });
    return out;
  };
  const back = () => {
    if (dirty && !window.confirm("יש סימונים שעוד לא נשמרו. הם נשמרים בטלפון כטיוטה ויחזרו כשתפתח/י את האירוע שוב.\nלצאת בכל זאת?")) return;
    onBack();
  };
  // a removed person (➖ by the manager) is not part of the counts
  const removedIds = new Set(roster.rows.filter((r) => r.mgr_change === "removed").map((r) => r.id));
  const list = Object.values(rows).filter((x) => !removedIds.has(x.id));
  const missing = roster.rows.filter((r) => !rows[r.id]?.attendance).length;
  // ⭐ whoever came gets stars (not yourself); 1, 2 and 5 stars need a sentence on the work
  const isSelf = (r: RosterRow) => (r.worker_id || rows[r.id]?.worker_id) === meId;
  const cameRow = (r: RosterRow) => CAME.includes(rows[r.id]?.attendance as Attendance);
  const unrated = roster.rows.filter((r) => cameRow(r) && !isSelf(r) && !rows[r.id]?.rating).length;
  const noReview = roster.rows.filter((r) => !isSelf(r) && ((cameRow(r) && REVIEW_REQUIRED.includes(rows[r.id]?.rating || 0)) || rows[r.id]?.attendance === "no_show")
    && !(rows[r.id]?.review || "").trim()).length;
  // late → the start hour, released early → the end hour (the pay follows them)
  const noHour = roster.rows.filter((r) => {
    const v = rows[r.id];
    return (v?.attendance === "late" && (!v.actual_start || v.actual_start === r.planned_start)) ||
      (v?.attendance === "early" && (!v.actual_end || v.actual_end === r.planned_end));
  }).length;
  // 🕓 retro: what each worker already has that day (a manual entry / another event) — a second shift only by choice
  const [dayShifts, setDayShifts] = useState<DayShift[]>([]);
  const [dups, setDups] = useState<Record<string, DupChoice>>({});
  const picked = retro ? Object.values(rows).map((x) => x.worker_id).filter(Boolean).sort().join(",") : "";
  useEffect(() => {
    if (!retro) return;
    let live = true;
    dayShiftsAction(roster.id, picked ? picked.split(",") : []).then((d) => { if (live) setDayShifts(d); }).catch(() => { /* the send checks again */ });
    return () => { live = false; };
  }, [retro, roster.id, picked]);
  const dupOf = (r: RosterRow) => {
    const w = r.worker_id || rows[r.id]?.worker_id;
    return retro && w && cameRow(r) && !r.has_shift && r.mgr_change !== "removed" ? dayShifts.filter((d) => d.worker_id === w) : [];
  };
  const noDup = roster.rows.filter((r) => dupOf(r).length && !dups[r.id]).length;
  const dupSkips = roster.rows.filter((r) => dupOf(r).length && dups[r.id] === "skip").length;
  const blocked = missing + unrated + noReview + noHour + noDup;
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    list.forEach((x) => { if (x.attendance) c[x.attendance] = (c[x.attendance] || 0) + 1; });
    return c;
  }, [list]);

  const save = async () => {
    setBusy("save");
    try {
      await freshList();
      const saved = await saveRosterAction(roster.id, changedOnly(rows));
      clearTouched();                       // saved: from now on the server's values win again
      onSaved(saved);
      setRows((all) => merge(saved, all));
      setMsg({ ok: true, text: "✓ נשמר (עוד לא נשלח למשכורות)" });
    }
    catch (e: any) { setMsg({ ok: false, text: e?.message || "לא נשמר" }); }
    finally { setBusy(""); }
  };

  const send = async () => {
    setConfirm(false);
    setBusy("send");
    try { setSent(await submitRosterAction(roster.id, (await freshList()).map((x) => ({ ...x, dup: dups[x.id] ?? null })), retro)); clearTouched(); }
    catch (e: any) { setMsg({ ok: false, text: e?.message || "לא נשלח" }); }
    finally { setBusy(""); }
  };

  if (sent) {
    return (
      <div dir="rtl" className="mx-auto max-w-2xl p-6 text-center space-y-3 text-black">
        <div className="text-5xl">✅</div>
        <h2 className="text-xl font-bold">נשלח למשכורות</h2>
        <p>{sent.shifts} משמרות נוצרו וממתינות לאישור משרד.</p>
        {sent.flagged ? <p className="text-amber-800">⚠️ {sent.flagged} סומנו "לבדוק" ברשימה השחורה.</p> : null}
        {/* 🧭 31.12: the report is written while the event is still fresh */}
        <div className="rounded-xl border border-orange-300 bg-orange-50 p-4">
          <p className="mb-2 font-semibold">נשאר דבר אחד: איך היה האירוע? דקה, גם אם הכול עבר טוב.</p>
          <a href="/manager/debrief" className="inline-flex min-h-11 items-center rounded-md bg-orange-700 px-5 font-medium text-white no-underline hover:bg-orange-800">לכתוב עכשיו</a>
        </div>
        <Button variant="outline" onClick={onBack}>חזרה לאירועים</Button>
      </div>
    );
  }

  return (
    <div dir="rtl" className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 text-black">
      <button onClick={back} className="text-sm text-gray-600 hover:text-black">→ חזרה לאירועים</button>
      {restored ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
          💾 שוחזרו סימונים שלא נשמרו ({restored} שורות). לבדוק וללחוץ "שמירה".
        </div>
      ) : null}
      <div>
        <h1 className="text-xl font-bold">{roster.event_name || "אירוע"}</h1>
        <div className="text-sm text-gray-600">
          {fmtDate(roster.event_date)}{roster.location ? ` · ${roster.location}` : ""}{roster.quote ? ` · הצעה ${roster.quote}` : ""}
        </div>
        {roster.status === "open" && qrDay(roster.event_date) ? (
          <Button variant="outline" size="sm" className="mt-2" onClick={() => setQr(true)}>📱 QR צ׳ק-אין לצוות</Button>
        ) : null}
        {iManage ? (
          <Button variant="outline" size="sm" className="mt-2 ms-2" onClick={() => setPark(true)}>🅿️ חנייה</Button>
        ) : null}
        <div className="mt-1 text-sm">
          {(Object.keys(ATTENDANCE_LABELS) as Attendance[]).map((a) => (counts[a] ? <span key={a} className="me-3">{ATTENDANCE_LABELS[a]} {counts[a]}</span> : null))}
          {missing ? <span className="text-red-700 me-3">חסר סימון: {missing}</span> : null}
          {unrated ? <span className="text-red-700 me-3">חסר דירוג: {unrated}</span> : null}
          {noReview ? <span className="text-red-700 me-3">חסר משפט על העבודה: {noReview}</span> : null}
          {noHour ? <span className="text-red-700 me-3">חסרה שעה (איחור / שחרור מוקדם): {noHour}</span> : null}
          {noDup ? <span className="text-red-700">כבר יש משמרת ביום הזה, לבחור: {noDup}</span> : null}
        </div>
      </div>

      {!retro && qrDay(roster.event_date) ? <DayStepsCard roster={roster} today={isToday(roster.event_date)} /> : null}

      {roster.rows.filter((r) => r.mgr_change !== "removed").map((r) => (
        <CrewRow key={r.id} r={r} retro={retro} dayShifts={dupOf(r)} dup={dups[r.id]} onDup={(c) => setDups((all) => ({ ...all, [r.id]: c }))} v={rows[r.id] ?? initRow(r)} workers={workers} self={isSelf(r)} lockSelf={isSelf(r) && !isAdmin} onChange={(p) => set(r.id, p)}
          onReplace={canCrew && !r.is_extra && (isAdmin || !isSelf(r)) ? () => setCrew({ mode: "replace", row: r }) : undefined}
          onRemove={canCrew && !r.is_extra && (isAdmin || !isSelf(r)) ? () => setCrew({ mode: "remove", row: r }) : undefined} />
      ))}

      {canCrew ? (
        <Button variant="outline" className="w-full border-dashed border-orange-400 text-orange-700" onClick={() => setCrew({ mode: "add" })}>
          ➕ הוספת איש/ת צוות
        </Button>
      ) : null}

      {roster.rows.some((r) => r.mgr_change === "removed") ? (
        <details className="rounded-md border bg-gray-50 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-gray-700">➖ הוסרו מהאירוע ({roster.rows.filter((r) => r.mgr_change === "removed").length})</summary>
          <ul className="mt-2 space-y-1">
            {roster.rows.filter((r) => r.mgr_change === "removed").map((r) => (
              <li key={r.id} className="text-gray-700">
                <span className="line-through">{r.full_name}</span> · {r.role_label || "דייל"}
                {r.checkin_at ? ` · 📍 ${r.checkin_at}` : ""} · {r.mgr_change_note}
                <span className="text-xs text-gray-500"> ({r.mgr_change_by_name}{r.mgr_change_at ? ` ${r.mgr_change_at}` : ""})</span>
                {retro ? null : <SyncBadge r={r} />}
              </li>
            ))}
          </ul>
          <div className="mt-1 text-xs text-gray-500">מי שהוסר/ה לא מקבל/ת משמרת ולא יכול/ה לסרוק QR לאירוע הזה.</div>
        </details>
      ) : null}

      {msg ? <div className={cn("rounded-md p-3 text-sm", msg.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800")}>{msg.text}</div> : null}

      <div className="sticky bottom-0 flex flex-wrap gap-2 border-t bg-white py-3">
        <Button variant="outline" disabled={!!busy} onClick={save}>{busy === "save" ? "שומר…" : `💾 שמירה (בלי לשלוח)${dirty ? ` · ${dirty} לא נשמרו` : ""}`}</Button>
        <Button disabled={!!busy || blocked > 0} onClick={() => setConfirm(true)} className="bg-orange-600 hover:bg-orange-700 text-white">
          {busy === "send" ? "שולח…" : "📤 שליחה למשכורות"}
        </Button>
        {blocked ? <span className="self-center text-xs text-gray-600">כדי לשלוח: לסמן את כל הצוות, לדרג את מי שהגיע/ה ולמלא את השעות החסרות.</span> : null}
      </div>

      {park ? <ParkingModal roster={roster} onClose={() => setPark(false)} /> : null}
      {crew ? <CrewModal roster={roster} workers={workers} meId={meId} state={crew} onClose={() => setCrew(null)} onDone={(fresh) => { applyFresh(fresh); setCrew(null); }} /> : null}
      {qr ? <QrModal roster={roster} onPull={pull} onClose={() => { setQr(false); pull(); }} /> : null}

      {confirm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setConfirm(false)}>
          <Card className="max-w-md p-5 space-y-3 text-black" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold">לשלוח למשכורות?</h3>
            <p className="text-sm">
              ייווצרו משמרות למי שהגיע/ה ({(counts.arrived || 0) + (counts.late || 0) + (counts.early || 0) - dupSkips}) לפי השעות בפועל, ממתינות לאישור משרד.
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

function CrewRow({ r, v, workers, self, lockSelf, onChange, onReplace, onRemove, retro, dayShifts, dup, onDup }: {
  retro: boolean; dayShifts: DayShift[]; dup?: DupChoice; onDup: (c: DupChoice) => void;
  r: RosterRow; v: RosterRowInput; workers: Worker[]; self: boolean; lockSelf: boolean; onChange: (p: Partial<RosterRowInput>) => void;
  onReplace?: () => void; onRemove?: () => void;
}) {
  const came = CAME.includes(v.attendance as Attendance);
  // a QR walk-in (or someone the Academy took off the crew): the manager decides — came, or wasn't needed (07.12 review)
  // your own row (team manager): only "הגעתי"; your hours come from your own scans / the plan, the office fixes them
  const options: Attendance[] = lockSelf ? ["arrived"] : r.is_extra ? ["arrived", "late", "early", "not_needed"] : ["arrived", "late", "early", "no_show"];
  // late → the start hour must be filled again; released early → the end hour
  // only the fields that really change go into the patch (so a QR time stays "server-owned")
  const pick = (a: Attendance) => {
    // 📱 the row came from a QR scan: changing it overwrites the scan (Tamuz 07.12)
    if (r.checkin_at && v.attendance && a !== v.attendance &&
        !window.confirm(`${r.full_name || "העובד/ת"} סרק/ה QR (הגעה ${r.checkin_at}${r.checkout_at ? `, סיום ${r.checkout_at}` : ""}).
לשנות ל"${ATTENDANCE_LABELS[a]}"? זה ידרוס את הנתונים מהסריקה.`)) return;
    const s = a === "late" ? "" : v.attendance === "late" ? r.planned_start : v.actual_start;
    const e = a === "early" ? "" : v.attendance === "early" ? r.planned_end : v.actual_end;
    const p: Partial<RosterRowInput> = { attendance: a };
    if (s !== v.actual_start) p.actual_start = s;
    if (e !== v.actual_end) p.actual_end = e;
    onChange(p);
  };
  return (
    <Card className={cn("p-3 space-y-2", !v.attendance && "border-orange-300")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold">{r.full_name || "—"}</span>
          {r.is_extra ? <span className="ms-2 rounded bg-amber-100 px-1.5 text-xs text-amber-900">{/^הוחלף|^הוסר/.test(r.role_label || "") ? r.role_label : "לא בשיבוץ (QR)"}</span> : null}
          {r.mgr_change === "added" ? <span className="ms-2 rounded bg-blue-100 px-1.5 text-xs text-blue-900">➕ נוסף/ה ע״י {r.mgr_change_by_name}</span> : null}
          {r.mgr_change === "replaced" ? <span className="ms-2 rounded bg-blue-100 px-1.5 text-xs text-blue-900">🔄 {r.mgr_change_note}</span> : null}
          {retro ? null : <SyncBadge r={r} />}
          {r.checkin_at ? <span className="ms-2 rounded bg-green-100 px-1.5 text-xs text-green-900">📍 {r.checkin_at}{r.checkout_at ? ` · 🏁 ${r.checkout_at}` : ""}</span> : null}
          {r.bl_level ? <BlacklistBadge mark={{ level: r.bl_level } as any} className="ms-2" /> : null}
          <div className="text-xs text-gray-600">
            {r.role_label || "דייל"}{r.planned_start ? ` · ${r.planned_start}-${r.planned_end || "?"}` : ""}
            {r.employee_number ? ` · מס' ${r.employee_number}` : ""}{r.phone ? ` · ${r.phone}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          {options.map((a) => (
            <button key={a} type="button" onClick={() => pick(a)}
              className={cn("rounded-full border px-3 py-1 text-sm",
                v.attendance === a ? "border-orange-600 bg-orange-600 text-white" : "border-gray-300 bg-white hover:bg-gray-50")}>
              {ATTENDANCE_LABELS[a]}
            </button>
          ))}
        </div>
      </div>

      {onReplace || onRemove ? (
        <div className="flex gap-3 text-xs">
          {onReplace ? <button type="button" onClick={onReplace} className="text-blue-700 underline">🔄 החלפה</button> : null}
          {onRemove ? <button type="button" onClick={onRemove} className="text-red-700 underline">➖ הורדה מהאירוע</button> : null}
        </div>
      ) : null}
      {!r.worker_id ? (
        <div className="rounded-md bg-red-50 p-2 text-xs text-red-800 space-y-1">
          <div>⚠️ השם מהיומן לא נמצא בפורטל. אם הגיע/ה: לבחור את העובד/ת מהרשימה (אחרת לא תיווצר משמרת).</div>
          <WorkerCombobox workers={workers} value={v.worker_id || ""} onChange={(id) => onChange({ worker_id: id })} label="" placeholder="בחירת עובד/ת" />
        </div>
      ) : null}
      {r.has_shift && came ? (
        <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">כבר הוזנה משמרת לעובד/ת הזה/ו לאירוע הזה: לא תיווצר משמרת נוספת.</div>
      ) : null}

      {dayShifts.length ? (
        <div className={cn("rounded-md border bg-amber-50 p-2 text-xs text-amber-900 space-y-1", dup ? "border-amber-200" : "border-red-400")}>
          <div>⚠️ כבר יש משמרת ביום הזה: {dayShifts.map((d) => `${d.event_name || "ללא שם"} ${d.start}-${d.end}${d.status === "approved" ? " (אושרה)" : ""}`).join(" · ")}</div>
          {([["skip", "זו אותה עבודה: לא ליצור משמרת"], ["add", "עבודה אחרת: ליצור משמרת נוספת"]] as [DupChoice, string][]).map(([c, label]) => (
            <label key={c} className="flex items-center gap-2"><input type="radio" name={`dup-${r.id}`} checked={dup === c} onChange={() => onDup(c)} />{label}</label>
          ))}
        </div>
      ) : null}

      {r.is_extra && !v.attendance ? (
        <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">סרק/ה QR בלי להיות בשיבוץ. לבחור: הגיע/ה ועבד/ה (תיווצר משמרת) או ➖ לא נדרש/ה.</div>
      ) : null}
      {came && lockSelf ? (
        <div className="text-xs text-gray-600">השעות שלך: {r.actual_start || r.planned_start || "?"}-{r.actual_end || r.planned_end || "?"} (מהסריקה או לפי התכנון). תיקון: דרך המשרד.</div>
      ) : null}
      {came && !lockSelf ? (
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label className="space-y-1"><div className={cn("text-xs", v.attendance === "late" ? "font-semibold text-red-700" : "text-gray-600")}>{v.attendance === "late" ? "באיזו שעה התחיל/ה?" : "התחלה"}</div>
            <Input type="time" value={v.actual_start || ""} onChange={(e) => onChange({ actual_start: e.target.value, late_min: lateMin(r.planned_start, e.target.value) })}
              className={cn("w-28", v.attendance === "late" && (!v.actual_start || v.actual_start === r.planned_start) && "border-red-400")} /></label>
          <label className="space-y-1"><div className={cn("text-xs", v.attendance === "early" ? "font-semibold text-red-700" : "text-gray-600")}>{v.attendance === "early" ? "באיזו שעה סיים/ה?" : "סיום"}</div>
            <Input type="time" value={v.actual_end || ""} onChange={(e) => onChange({ actual_end: e.target.value })}
              className={cn("w-28", v.attendance === "early" && (!v.actual_end || v.actual_end === r.planned_end) && "border-red-400")} /></label>
        </div>
      ) : null}
      {came && self ? <div className="text-xs text-gray-600">את/ה לא מדרג/ת את עצמך.</div> : null}
      {came && !self ? <StarPicker v={v} onChange={onChange} /> : null}
      {v.attendance === "no_show" && !self ? (
        <div className="space-y-1">
          <div className="text-sm"><span className="text-2xl leading-none">⭐</span> <b>{STARS[1].name}</b> <span className="text-xs text-gray-600">(אוטומטי, וגם ⚠️ "לבדוק" ברשימה השחורה)</span></div>
          <Input value={v.review || ""} maxLength={400} onChange={(e) => onChange({ review: e.target.value })}
            placeholder="משפט הסבר: מה קרה? (חובה)" className={cn("text-sm", !(v.review || "").trim() && "border-red-400")} />
        </div>
      ) : null}
      {v.attendance && !((came || v.attendance === "no_show") && !self) ? (
        <Input value={v.note || ""} maxLength={400} onChange={(e) => onChange({ note: e.target.value })}
          placeholder="הערה (רק משרד רואה)" className="text-sm" />
      ) : r.note ? (
        // 📱 what the worker wrote from the phone after "סיימתי" (and any earlier note) — read only
        <div className="rounded-md bg-gray-50 p-2 text-xs text-gray-800">📝 {r.note}</div>
      ) : null}
    </Card>
  );
}

// ⭐ 06.12 (Tamuz): the military rank scale (08.12; was "דלפק") — tap the stars, the name shows; a sentence on the work (required for 1, 2, 5).
function StarPicker({ v, onChange }: { v: RosterRowInput; onChange: (p: Partial<RosterRowInput>) => void }) {
  const rating = v.rating || 0;
  const must = REVIEW_REQUIRED.includes(rating);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <div className="flex">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-label={STARS[n as 1].name} title={STARS[n as 1].name} onClick={() => onChange({ rating: n })}
              className={cn("px-0.5 text-2xl leading-none transition-opacity", n <= rating ? "opacity-100" : "opacity-25 grayscale hover:opacity-60")}>⭐</button>
          ))}
        </div>
        <span className={cn("text-sm", rating ? "font-semibold" : "text-orange-700")}>{rating ? STARS[rating as 1].name : "לדרג"}</span>
        {rating ? <span className="text-xs text-gray-500">{STARS[rating as 1].hint}</span> : null}
      </div>
      {rating ? (
        <Input value={v.review || ""} maxLength={400} onChange={(e) => onChange({ review: e.target.value })}
          placeholder={must ? "משפט על העבודה (חובה)" : "משפט על העבודה"}
          className={cn("text-sm", must && !(v.review || "").trim() && "border-red-400")} />
      ) : null}
    </div>
  );
}

// 📱 06.12 (Tamuz): a QR on the manager's screen; each worker scans with their phone (logged in = identified).
// The code changes every 30 seconds, so a photo sent on WhatsApp stops working within ~2 minutes.
function QrModal({ roster, onPull, onClose }: { roster: Roster; onPull: () => void; onClose: () => void }) {
  const [svg, setSvg] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const { t, ttl } = await rosterQrAction(roster.id);
        const q = qrcode(0, "M");
        q.addData(`${window.location.origin}/worker/checkin?r=${roster.id}&t=${t}`);
        q.make();
        if (live) { setSvg(q.createSvgTag({ cellSize: 6, margin: 2, scalable: true })); setErr(""); }
        timer = setTimeout(tick, Math.max(2, ttl) * 1000 + 300);
      } catch (e: any) {
        if (live) setErr(e?.message || "QR לא נטען");
        timer = setTimeout(tick, 10000);
      }
    };
    tick();
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster.id]);
  const inCount = roster.rows.filter((x) => x.checkin_at).length;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <Card className="w-full max-w-sm p-5 space-y-3 text-center text-black" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-bold">📱 לסרוק עם המצלמה</h3>
        <div className="text-sm text-gray-600">{roster.event_name} · "📍 הגעתי" בהתחלה, "🏁 סיימתי" בסוף</div>
        {err ? <div className="text-sm text-red-700">{err}</div> : null}
        {svg ? <div className="mx-auto w-64 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="py-20 text-gray-500">טוען…</div>}
        <div className="text-sm">סרקו: <b>{inCount}</b> / {roster.rows.filter((x) => !x.is_extra).length}</div>
        <Button variant="outline" onClick={onClose}>סגירה</Button>
      </Card>
    </div>
  );
}

/** 🅿️ parking for THIS event, from the event entry (Tamuz 07.12): amount + receipt → the office approves → payroll,
 *  and the claim is tied to the event (quote) so it can be charged to the client. */
function ParkingModal({ roster, onClose }: { roster: Roster; onClose: () => void }) {
  const [ev, setEv] = useState<ParkingEvent | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => parkingEventsAction().then((l) => setEv(l.find((x) => x.roster_id === roster.id) ?? null)).catch(() => setEv(null));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const STATUS: Record<string, string> = { pending: "⏳ ממתין לאישור", approved: "✅ אושר", rejected: "❌ נדחה" };
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await parkingAddAction(await receiptFormData(e.currentTarget));
      setMsg({ ok: true, text: "נשלח ✓ המשרד יאשר, ויתווסף למשכורת בעמודה נפרדת." });
      load();
    } catch (x: any) { setMsg({ ok: false, text: x.message }); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <Card dir="rtl" className="w-full max-w-md p-5 space-y-3 text-black" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">🅿️ חנייה · {roster.event_name}</h3>
          <button type="button" className="text-gray-500" onClick={onClose}>✕</button>
        </div>
        <p className="text-sm text-gray-600">רק אם הייתה חנייה: סכום + צילום קבלה. משויך אוטומטית לאירוע הזה{roster.quote ? ` (הצעה ${roster.quote})` : ""}.</p>
        {ev === undefined ? <div className="text-sm text-gray-500">טוען…</div>
          : ev === null ? <div className="text-sm text-red-700">אפשר לבקש חנייה רק לאירוע שבו את/ה מנהל/ת הצוות (עד 30 יום אחורה).</div>
          : ev.claim ? <div className="text-sm">₪{ev.claim.amount} · {STATUS[ev.claim.status] ?? ev.claim.status}{ev.claim.admin_note ? ` · ${ev.claim.admin_note}` : ""}</div>
          : (
            <form onSubmit={submit} className="space-y-2 text-sm">
              <input type="hidden" name="roster_id" value={roster.id} />
              <label className="block">סכום ₪<Input name="amount" type="number" min={1} step="0.5" required className="w-28" /></label>
              <label className="block">צילום קבלה<Input name="file" type="file" accept="image/*,application/pdf" capture="environment" required /></label>
              <label className="block">הערה<Input name="note" placeholder="לא חובה" /></label>
              <Button type="submit" disabled={busy} className="w-full bg-orange-500 hover:bg-orange-600">{busy ? "שולח…" : "שליחה"}</Button>
            </form>
          )}
        {msg ? <div className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</div> : null}
      </Card>
    </div>
  );
}

/** ✍️ 08.12 (Tamuz): ➕ add · 🔄 replace · ➖ remove a crew member of an automatic (Academy) event.
 *  The change is locked: the hourly crew update from the Academy never overwrites it. The office sees every change (🚨). */
function CrewModal({ roster, workers, meId, state, onClose, onDone }: {
  roster: Roster; workers: Worker[]; meId: string;
  state: { mode: "add" } | { mode: "replace" | "remove"; row: RosterRow };
  onClose: () => void; onDone: (fresh: Roster) => void;
}) {
  const row = state.mode === "add" ? null : state.row;
  // the default hours of a new person: the team manager's row (or the first crew row)
  const ref = roster.rows.find((r) => r.is_manager && r.worker_id === meId) || roster.rows.find((r) => r.planned_start && !r.is_extra);
  const [worker, setWorker] = useState("");
  const [role, setRole] = useState("דייל רישום");
  const [start, setStart] = useState(ref?.planned_start || "");
  const [end, setEnd] = useState(ref?.planned_end || "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const inCrew = new Set(roster.rows.filter((r) => !r.is_extra && r.mgr_change !== "removed" && r.worker_id).map((r) => r.worker_id as string));
  const choices = workers.filter((w) => !inCrew.has(w.id));
  const go = async (force = false) => {
    setErr("");
    if (state.mode !== "remove" && !worker) { setErr("לבחור עובד/ת."); return; }
    if (state.mode === "add" && (!start || !end)) { setErr("למלא שעת התחלה וסיום."); return; }
    if (state.mode === "remove" && reason.trim().length < 2) { setErr("לכתוב בקצרה למה מורידים."); return; }
    setBusy(true);
    try {
      const fresh = state.mode === "add" ? await crewAddAction(roster.id, worker, role, start, end, force)
        : state.mode === "replace" ? await crewReplaceAction(row!.id, worker, reason, force)
        : await crewRemoveAction(row!.id, reason);
      onDone(fresh);
    } catch (e: any) {
      const m = e?.message || "לא נשמר";
      // ⚠️ on the staff blacklist: the manager decides, knowingly
      if (!force && m.includes("ברשימה השחורה") && window.confirm(m + "\nלהמשיך בכל זאת?")) { setBusy(false); return go(true); }
      setErr(m);
    } finally { setBusy(false); }
  };
  const title = state.mode === "add" ? "➕ הוספת איש/ת צוות" : state.mode === "replace" ? `🔄 החלפה של ${row!.full_name}` : `➖ הורדה של ${row!.full_name}`;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <Card dir="rtl" className="w-full max-w-md rounded-b-none sm:rounded-b-xl p-5 space-y-3 text-black max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">{title}</h3>
          <button type="button" className="text-gray-500" onClick={onClose}>✕</button>
        </div>
        {state.mode !== "remove" ? (
          <div className="space-y-1">
            <WorkerCombobox workers={choices} value={worker} onChange={setWorker} label={state.mode === "replace" ? "מי נכנס/ת במקום" : "עובד/ת"} placeholder="חיפוש לפי שם" />
          </div>
        ) : null}
        {state.mode === "add" ? (
          <>
            <label className="block text-sm">תפקיד
              <select value={role} onChange={(e) => setRole(e.target.value)} className="mt-1 block w-full rounded-md border p-2 text-base">
                <option value="דייל רישום">דייל רישום</option>
                <option value="דייל הכוונה">דייל הכוונה</option>
                <option value="מנהל צוות">מנהל צוות</option>
                <option value="גיבוי">גיבוי</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <label className="block">התחלה<Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
              <label className="block">סיום<Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
            </div>
          </>
        ) : null}
        {state.mode === "replace" ? (
          <>
            <div className="text-xs text-gray-600">התפקיד והשעות נשארים כמו בשורה ({row!.role_label || "דייל"}{row!.planned_start ? ` · ${row!.planned_start}-${row!.planned_end || "?"}` : ""}).
              {row!.checkin_at ? ` ${row!.full_name} כבר סרק/ה QR: השורה שלו/ה נשארת עם תווית "הוחלף", ולהחליט עליה בסוף (עבד/ה או לא נדרש/ה).` : ""}</div>
            <Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="סיבה (לא חובה), למשל: חולה" />
          </>
        ) : null}
        {state.mode === "remove" ? (
          <>
            <div className="text-sm text-gray-700">{row!.full_name} יוסר/תוסר מהאירוע: לא תיווצר משמרת, ולא יהיה אפשר לסרוק QR. השורה נשמרת למשרד.</div>
            <Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="למה? (חובה), למשל: לא היה צורך / הודיע/ה שלא מגיע/ה"
              className={cn(reason.trim().length < 2 && "border-red-300")} autoFocus />
          </>
        ) : null}
        {err ? <div className="text-sm text-red-700">{err}</div> : null}
        <div className="text-xs text-gray-500">השינוי נשמר מיד ונעול: העדכון מהאקדמיה לא ידרוס אותו. המשרד רואה כל שינוי.</div>
        <Button disabled={busy} onClick={() => go()} className={cn("w-full text-white", state.mode === "remove" ? "bg-red-600 hover:bg-red-700" : "bg-orange-600 hover:bg-orange-700")}>
          {busy ? "שומר…" : state.mode === "add" ? "הוספה לצוות" : state.mode === "replace" ? "החלפה" : "הורדה מהאירוע"}
        </Button>
      </Card>
    </div>
  );
}

// 📅 did the change reach the Academy calendar (synced hourly)
function SyncBadge({ r }: { r: RosterRow }) {
  if (!r.mgr_change || !r.academy_sync) return null;
  if (r.academy_sync === "done") return <span className="ms-2 rounded bg-green-100 px-1.5 text-xs text-green-900">📅 עודכן ביומן</span>;
  if (r.academy_sync === "failed") return <span className="ms-2 rounded bg-amber-100 px-1.5 text-xs text-amber-900" title={r.academy_sync_note ?? ""}>⚠️ לא עודכן ביומן{r.academy_sync_note ? ` · ${r.academy_sync_note}` : ""}</span>;
  return <span className="ms-2 rounded bg-gray-100 px-1.5 text-xs text-gray-600">⏳ יעודכן ביומן תוך שעה</span>;
}
