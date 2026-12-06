"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { checkinAction } from "@/lib/ops/actions";

export default function CheckinClient({ rosterId, token, name }: { rosterId: string; token: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null);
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
    </div>
  );
}
