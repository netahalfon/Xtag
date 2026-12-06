"use client";

// 🏢 06.12 (Tamuz): office staff enter their hours here → a pending shift (hours × their rate) → admin approves → payroll.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { officeHoursAddAction } from "@/lib/ops/actions";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });

export function OfficeHours({ rate }: { rate: number }) {
  const router = useRouter();
  const [date, setDate] = useState(today());
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("17:00");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const add = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await officeHoursAddAction(date, start, end, note);
      setMsg({ ok: true, text: `נשמר ✓ ${r.hours} שעות · ₪${r.pay} — ממתין לאישור המשרד` });
      setNote("");
      router.refresh();
    } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  return (
    <Card dir="rtl" className="mb-4 p-4 space-y-2 text-black">
      <div className="font-semibold">🏢 שעות משרד <span className="text-sm font-normal text-gray-600">(₪{rate} לשעה)</span></div>
      <div className="flex flex-wrap items-end gap-2 text-sm">
        <label>תאריך<Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} className="w-40" /></label>
        <label>התחלה<Input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="w-28" /></label>
        <label>סיום<Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="w-28" /></label>
        <label className="flex-1 min-w-40">הערה<Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="על מה עבדת (לא חובה)" /></label>
        <Button disabled={busy} onClick={add} className="bg-orange-500 hover:bg-orange-600">{busy ? "שומר…" : "הוספה"}</Button>
      </div>
      {msg ? <div className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</div> : null}
    </Card>
  );
}
