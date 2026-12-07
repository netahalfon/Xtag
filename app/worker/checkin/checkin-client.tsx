"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { checkinAction, myNoteAction } from "@/lib/ops/actions";

export default function CheckinClient({ rosterId, token, name }: { rosterId: string; token: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [noteMsg, setNoteMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const sendNote = async () => {
    if (!note.trim()) return;
    setBusy(true); setNoteMsg(null);
    try { await myNoteAction(rosterId, note); setNoteMsg({ ok: true, text: "📝 ההערה נשלחה למנהל/ת הצוות ✓" }); setNote(""); }
    catch (e: any) { setNoteMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const valid = /^[0-9a-f-]{36}$/i.test(rosterId) && /^[0-9a-f]{20}$/i.test(token);

  const go = async (kind: "in" | "out") => {
    setBusy(true); setRes(null);
    try {
      const r = await checkinAction(rosterId, token, kind);
      if (r.kind === "in") {
        setRes({ ok: true, text: r.again ? `כבר נרשמת ב-${r.time} ✓` :
          `📍 נרשמה הגעה ב-${r.time} · ${r.event}${r.late ? ` · איחור ${r.late} דק'` : ""}${r.extra ? " · (לא היית בשיבוץ — המנהל/ת יאשר/תאשר)" : ""}` });
      } else {
        setRes({ ok: true, text: `🏁 נרשם סיום ב-${r.time} · ${r.event}${r.early ? " · לפני הזמן המתוכנן" : ""}. תודה! 🙏` });
      }
    } catch (e: any) { setRes({ ok: false, text: e.message }); } finally { setBusy(false); }
  };

  return (
    <div dir="rtl" className="mx-auto max-w-md p-4 space-y-4 text-black">
      <h1 className="text-2xl font-bold text-center">📱 צ׳ק-אין לאירוע</h1>
      {name ? <div className="text-center text-gray-700">שלום {name}</div> : null}
      {!valid ? (
        <Card className="p-6 text-center text-red-700">הקישור לא תקין. לסרוק את ה-QR שעל המסך של מנהל/ת הצוות.</Card>
      ) : (
        <Card className="p-6 space-y-3">
          <button type="button" disabled={busy} onClick={() => go("in")} className="w-full rounded-lg bg-orange-500 py-4 text-xl font-bold text-white disabled:opacity-50">📍 הגעתי</button>
          <button type="button" disabled={busy} onClick={() => go("out")} className="w-full rounded-lg border-2 border-orange-500 py-4 text-xl font-bold text-orange-700 disabled:opacity-50">🏁 סיימתי</button>
          <p className="text-xs text-gray-500 text-center">הקוד מתחלף כל 30 שניות. אם כתוב שפג — לסרוק שוב.</p>
        </Card>
      )}
      {res ? <div className={`rounded-md border p-4 text-center ${res.ok ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{res.text}</div> : null}
      {valid && res?.ok ? (
        <Card className="p-4 space-y-2">
          <div className="font-semibold">📝 הערה למנהל/ת הצוות <span className="text-sm font-normal text-gray-500">(לא חובה)</span></div>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} rows={2}
            placeholder="למשל: הגעתי מוקדם לעזור בהקמה / יצאתי לחצי שעה באישור"
            className="w-full rounded-md border p-2 text-base" />
          <button type="button" disabled={busy || !note.trim()} onClick={sendNote}
            className="w-full rounded-lg bg-gray-800 py-2 font-bold text-white disabled:opacity-40">שליחת הערה</button>
          {noteMsg ? <div className={noteMsg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{noteMsg.text}</div> : null}
        </Card>
      ) : null}
    </div>
  );
}
