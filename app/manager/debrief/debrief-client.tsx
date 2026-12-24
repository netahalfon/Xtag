"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { debriefSaveAction } from "@/lib/debrief/server-actions";
import type { DebriefEvent, DebriefInput } from "@/lib/debrief/types";

// key → label, and whether "how many minutes" makes sense. The same keys are checked in scripts/042.
const KINDS: [string, string, boolean][] = [
  ["desks", "עמדות לא מוכנות", true], ["unreg", "לא רשומים", false], ["queue", "תור או עומס", true], ["complain", "תלונת לקוח", false],
  ["net", "אינטרנט או חשמל", true], ["print", "מדפסת או תגים", true], ["crew", "צוות חסר או מאחר", true], ["change", "שינוי ברגע האחרון", false],
];
const fmt = (d: string) => d.split("-").reverse().join(".");
const draftKey = (id: string) => "xtag_debrief_" + id;
const EMPTY: DebriefInput = { all_good: false, marks: {}, note: "", good: "" };

function readDraft(id: string): DebriefInput | null {
  try { const s = localStorage.getItem(draftKey(id)); return s ? { ...EMPTY, ...JSON.parse(s) } : null; } catch { return null; }
}
function writeDraft(id: string, d: DebriefInput | null) {
  try { if (d) localStorage.setItem(draftKey(id), JSON.stringify(d)); else localStorage.removeItem(draftKey(id)); } catch { /* private mode */ }
}

function ReportForm({ ev, onSaved, onClose }: { ev: DebriefEvent; onSaved: (list: DebriefEvent[]) => void; onClose: () => void }) {
  const [d, setD] = useState<DebriefInput>(() =>
    readDraft(ev.roster_id) ?? (ev.mine ? { all_good: false, marks: ev.mine.marks, note: ev.mine.note ?? "", good: ev.mine.good ?? "" } : EMPTY));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const change = (n: Partial<DebriefInput>) => { const x = { ...d, ...n }; setD(x); writeDraft(ev.roster_id, x); };

  const send = async (allGood: boolean) => {
    setBusy(true); setErr("");
    try {
      const r = await debriefSaveAction(ev.roster_id, allGood ? { ...d, all_good: true, marks: {} } : d);
      if ("__error" in r) { setErr(r.__error); return; }
      writeDraft(ev.roster_id, null);
      onSaved(r);
    } catch { setErr("אין חיבור כרגע. מה שנכתב שמור בטלפון, לנסות שוב בעוד רגע."); } finally { setBusy(false); }
  };
  const marked = Object.keys(d.marks).length > 0;

  return (
    <div className="space-y-4 border-t border-gray-200 pt-4">
      {!marked && !d.note.trim() ? (
        <Button type="button" disabled={busy} onClick={() => send(true)} className="h-12 w-full bg-slate-900 text-base hover:bg-slate-700">הכול עבר טוב</Button>
      ) : null}
      <fieldset>
        <legend className="mb-2 font-semibold">מה קרה?</legend>
        <div className="flex flex-wrap gap-2">
          {KINDS.map(([k, label]) => {
            const on = k in d.marks;
            return (
              <button key={k} type="button" aria-pressed={on}
                onClick={() => { const m = { ...d.marks }; if (on) delete m[k]; else m[k] = null; change({ marks: m }); }}
                className={`min-h-11 rounded-full border px-4 text-sm ${on ? "border-slate-900 bg-slate-900 text-white" : "border-gray-400 bg-white text-black"}`}>
                {label}
              </button>
            );
          })}
        </div>
      </fieldset>
      {KINDS.filter(([k, , min]) => min && k in d.marks).map(([k, label]) => (
        <label key={k} className="block text-sm">{label}: כמה דקות, אם ידוע
          <Input type="number" inputMode="numeric" min={0} max={600} className="mt-1 h-11 text-base" value={d.marks[k] ?? ""}
            onChange={(e) => change({ marks: { ...d.marks, [k]: e.target.value === "" ? null : Math.min(600, Math.max(0, Math.round(Number(e.target.value)))) } })} />
        </label>
      ))}
      <label className="block text-sm">במילים שלך
        <textarea rows={4} maxLength={1500} value={d.note} onChange={(e) => change({ note: e.target.value })}
          className="mt-1 w-full rounded-md border border-gray-300 bg-white p-3 text-base" />
      </label>
      <label className="block text-sm">מה עבד טוב
        <Input maxLength={500} className="mt-1 h-11 text-base" value={d.good} onChange={(e) => change({ good: e.target.value })} />
      </label>
      <p className="text-sm text-gray-600">המטרה היא לתקן את התהליך, לא לחפש אשמים.</p>
      {err ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{err}</div> : null}
      <div className="flex items-center gap-4">
        <Button type="button" disabled={busy || (!marked && !d.note.trim())} onClick={() => send(false)} className="h-12 flex-1 bg-orange-700 text-base hover:bg-orange-800">{busy ? "שולח…" : "שליחה"}</Button>
        <button type="button" className="min-h-11 px-2 text-sm underline" onClick={onClose}>סגירה</button>
      </div>
    </div>
  );
}

export default function DebriefClient({ initial, failed }: { initial: DebriefEvent[]; failed: boolean }) {
  const [list, setList] = useState(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  useEffect(() => { setDrafts(Object.fromEntries(list.map((e) => [e.roster_id, !!readDraft(e.roster_id)]))); }, [list, open]);

  return (
    <div dir="rtl" className="mx-auto max-w-xl space-y-4 p-4 text-black sm:p-6">
      <h1 className="text-2xl font-bold">איך היה האירוע?</h1>
      <p className="text-sm text-gray-600">האירועים שניהלת ב-14 הימים האחרונים. לוקח דקה.</p>
      {failed ? <Card role="alert" className="p-4 text-red-800">הרשימה לא נטענה. לרענן את הדף.</Card> : null}
      {!failed && !list.length ? <Card className="p-6 text-center text-gray-600">אין אירועים שניהלת ב-14 הימים האחרונים.</Card> : null}
      {list.map((ev) => (
        <Card key={ev.roster_id} className="gap-3 p-4">
          <div>
            <p className="font-bold">{ev.event_name}</p>
            <p className="text-sm text-gray-600">{fmt(ev.event_date)}</p>
          </div>
          {ev.hints.length ? (
            <div className="rounded-md bg-orange-50 p-3 text-sm">
              <b>מהאירוע הקודם של הלקוח:</b>
              <ul className="mt-1 list-disc space-y-1 ps-5">{ev.hints.map((h) => <li key={h}>{h}</li>)}</ul>
            </div>
          ) : null}
          {ev.changes.length ? (
            <div className="rounded-md bg-green-50 p-3 text-sm">
              <b>מה משתנה בעקבות הדיווח:</b>
              <ul className="mt-1 list-disc space-y-1 ps-5">{ev.changes.map((h) => <li key={h}>{h}</li>)}</ul>
            </div>
          ) : null}
          {open === ev.roster_id ? (
            <ReportForm ev={ev} onClose={() => setOpen(null)} onSaved={(l) => { setList(l); setOpen(null); setSaved(ev.roster_id); }} />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span role="status" className="text-sm">
                {saved === ev.roster_id ? "✓ נשלח, תודה. " : ""}
                {drafts[ev.roster_id] ? "יש טיוטה שלא נשלחה" : ev.mine ? (ev.mine.all_good ? "דיווחת: הכול עבר טוב" : "הדיווח שלך התקבל") : "עוד לא כתבת"}
              </span>
              <Button type="button" variant={ev.mine ? "outline" : "default"} className="h-11"
                onClick={() => { setOpen(ev.roster_id); setSaved(null); }}>{ev.mine ? "להוסיף או לתקן" : "לכתוב"}</Button>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
