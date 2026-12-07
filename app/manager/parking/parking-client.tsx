"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { parkingAddAction, parkingEventsAction, type ParkingEvent } from "@/lib/ops/actions";
import { receiptFormData } from "@/lib/compress-receipt";

const fmt = (d: string) => d.split("-").reverse().join(".");
const STATUS: Record<string, string> = { pending: "⏳ ממתין לאישור", approved: "✅ אושר", rejected: "❌ נדחה" };

export default function ParkingClient({ initial }: { initial: ParkingEvent[] }) {
  const [list, setList] = useState(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await parkingAddAction(await receiptFormData(e.currentTarget));
      setMsg({ ok: true, text: "נשלח ✓ המשרד יאשר ויתווסף למשכורת." });
      setOpen(null);
      setList(await parkingEventsAction());
    } catch (x: any) { setMsg({ ok: false, text: x.message }); } finally { setBusy(false); }
  };

  return (
    <div dir="rtl" className="mx-auto max-w-3xl p-4 sm:p-6 space-y-4 text-black">
      <h1 className="text-2xl font-bold">🅿️ החזר חנייה</h1>
      <p className="text-sm text-gray-600">למנהלי צוות בלבד: אירוע שניהלת ב-30 הימים האחרונים → סכום + צילום קבלה. רק אם הייתה חנייה: מזינים סכום ומצרפים קבלה. אחרי אישור המשרד זה נכנס למשכורת בעמודה נפרדת (בנוסף לנסיעות).</p>
      {msg ? <div className={`rounded-md border p-3 text-sm ${msg.ok ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.text}</div> : null}
      {list.length === 0 ? <Card className="p-6 text-center text-gray-600">אין אירועים שניהלת ב-30 הימים האחרונים.</Card> : list.map((ev) => (
        <Card key={ev.roster_id} className="p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><b>{ev.event_name}</b> · {fmt(ev.event_date)}</div>
            {ev.claim ? (
              <div className="text-sm">₪{ev.claim.amount} · {STATUS[ev.claim.status] ?? ev.claim.status}{ev.claim.admin_note ? ` · ${ev.claim.admin_note}` : ""}</div>
            ) : open === ev.roster_id ? null : (
              <Button variant="outline" size="sm" onClick={() => { setOpen(ev.roster_id); setMsg(null); }}>בקשת החזר</Button>
            )}
          </div>
          {open === ev.roster_id && !ev.claim ? (
            <form onSubmit={submit} className="flex flex-wrap items-end gap-2 text-sm">
              <input type="hidden" name="roster_id" value={ev.roster_id} />
              <label>סכום ₪<Input name="amount" type="number" min={1} step="0.5" required className="w-24" /></label>
              <label>צילום קבלה<Input name="file" type="file" accept="image/*,application/pdf" capture="environment" required className="w-56" /></label>
              <label className="flex-1 min-w-32">הערה<Input name="note" placeholder="לא חובה" /></label>
              <Button type="submit" disabled={busy} className="bg-orange-500 hover:bg-orange-600">{busy ? "שולח…" : "שליחה"}</Button>
              <button type="button" className="text-gray-600 underline" onClick={() => setOpen(null)}>ביטול</button>
            </form>
          ) : null}
        </Card>
      ))}
    </div>
  );
}
