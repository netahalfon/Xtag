"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { checkinAction, myNoteAction } from "@/lib/ops/actions";
import { LateRule } from "@/components/late-rule";

export default function CheckinClient({ rosterId, token, name }: { rosterId: string; token: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null);
  // 🏁 Tamuz 07.12: after "סיימתי" comes the note step; only after it the screen says "אפשר להשתחרר"
  // (the end time is recorded at the press itself, so a slow note doesn't change the hours or expire the QR)
  const [stage, setStage] = useState<"" | "note" | "done">("");
  const [out, setOut] = useState("");
  const [note, setNote] = useState("");
  const [noteErr, setNoteErr] = useState("");
  const finish = async (withNote: boolean) => {
    if (withNote) {
      if (!note.trim()) { setNoteErr("לכתוב הערה, או ללחוץ \"אין לי הערות\"."); return; }
      setBusy(true); setNoteErr("");
      try { await myNoteAction(rosterId, note); }
      catch (e: any) { setNoteErr(e.message + " אפשר לסיים בלי הערה."); setBusy(false); return; }
      setBusy(false);
    }
    setStage("done");
  };
  const valid = /^[0-9a-f-]{36}$/i.test(rosterId) && /^[0-9a-f]{20}$/i.test(token);

  const [early, setEarly] = useState(false);
  const go = async (kind: "in" | "out") => {
    // 🏁 07.12 review: "סיימתי" ends the shift now — ask first (a wrong tap on arrival used to end it)
    if (kind === "out" && !window.confirm("לסיים את המשמרת עכשיו?\nשעת הסיום תירשם עכשיו. לוחצים רק כשמנהל/ת הצוות שחרר/ה אותך.")) return;
    setBusy(true); setRes(null);
    try {
      const r = await checkinAction(rosterId, token, kind);
      if (r.kind === "in") {
        setRes({ ok: true, text: r.again ? `כבר נרשמת ב-${r.time} ✓` :
          `📍 נרשמה הגעה ב-${r.time} · ${r.event}${r.late ? ` · איחור ${r.late} דק'` : ""}${r.extra ? " · לא היית בשיבוץ: מנהל/ת הצוות צריך/ה לאשר שעבדת" : ""}` });
      } else {
        setOut(`${r.time} · ${r.event}${r.early ? " · לפני הזמן המתוכנן" : ""}`);
        setEarly(!!r.early);
        setStage("note");
      }
    } catch (e: any) { setRes({ ok: false, text: e.message }); } finally { setBusy(false); }
  };

  return (
    <div dir="rtl" className="mx-auto max-w-md p-4 space-y-4 text-black">
      <h1 className="text-2xl font-bold text-center">📱 צ׳ק-אין לאירוע</h1>
      {name ? <div className="text-center text-gray-700">שלום {name}</div> : null}
      {!valid ? (
        <Card className="p-6 text-center text-red-700">הקישור לא תקין. לסרוק את ה-QR שעל המסך של מנהל/ת הצוות.</Card>
      ) : stage ? null : (
        <Card className="p-6 space-y-3">
          <button type="button" disabled={busy} onClick={() => go("in")} className="w-full rounded-lg bg-orange-500 py-4 text-xl font-bold text-white disabled:opacity-50">📍 הגעתי</button>
          <button type="button" disabled={busy} onClick={() => go("out")} className="w-full rounded-lg border-2 border-orange-500 py-4 text-xl font-bold text-orange-700 disabled:opacity-50">🏁 סיימתי</button>
          <p className="text-xs text-gray-500 text-center">הקוד מתחלף כל 30 שניות. אם כתוב שפג — לסרוק שוב.</p>
          <LateRule />
        </Card>
      )}
      {res ? <div className={`rounded-md border p-4 text-center ${res.ok ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{res.text}</div> : null}
      {stage === "note" ? (
        <Card className="p-4 space-y-2 border-2 border-orange-400">
          <div className="font-semibold">🏁 סיום נרשם ב-{out}</div>
          {early ? <div className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">⚠️ זה לפני הסיום המתוכנן. אם לחצת בטעות: לספר עכשיו למנהל/ת הצוות.</div> : null}
          <div className="font-semibold">📝 שלב אחרון לפני השחרור: הערה למנהל/ת הצוות</div>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} rows={3} autoFocus
            placeholder="למשל: הגעתי מוקדם לעזור בהקמה / יצאתי לחצי שעה באישור / היה חסר ציוד"
            className="w-full rounded-md border p-2 text-base" />
          <button type="button" disabled={busy} onClick={() => finish(true)}
            className="w-full rounded-lg bg-orange-500 py-3 font-bold text-white disabled:opacity-40">{busy ? "שולח…" : "שליחת הערה וסיום"}</button>
          <button type="button" disabled={busy} onClick={() => finish(false)}
            className="w-full rounded-lg border py-3 font-bold text-gray-700 disabled:opacity-40">אין לי הערות – סיום</button>
          {noteErr ? <div className="text-sm text-red-700">{noteErr}</div> : null}
        </Card>
      ) : null}
      {stage === "done" ? (
        <div className="rounded-md border-2 border-green-400 bg-green-50 p-5 text-center text-green-800">
          <div className="text-4xl">✅</div>
          <div className="text-lg font-bold">סיימת · {out}</div>
          <div>אפשר להשתחרר. להראות את המסך הזה למנהל/ת הצוות. תודה! 🙏</div>
        </div>
      ) : null}
    </div>
  );
}
