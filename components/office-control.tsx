"use client";

// 🏢 06.12 (Tamuz): office staff are paid by hours × their own hourly rate. Admin turns it on per worker;
// the worker then enters office hours on "המשכורת שלי" and they reach payroll after admin approval.
import { useEffect, useState } from "react";
import { officeGetAction, officeSetAction } from "@/lib/ops/actions";

/** Office hourly rates (Tamuz 06.12): 50 by default, 55 or 60. */
const OFFICE_RATES = [50, 55, 60];

export function OfficeControl({ workerId }: { workerId: string }) {
  const [rate, setRate] = useState<string>("");
  const [on, setOn] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    setOn(null); setMsg("");
    officeGetAction(workerId).then((o) => { setOn(!!o); setRate(o ? String(Number(o.rate)) : "50"); }).catch((e) => setMsg(e.message));
  }, [workerId]);
  const save = async (active: boolean) => {
    setMsg("");
    const r = Number(rate);
    if (active && !OFFICE_RATES.includes(r)) return setMsg("לבחור תעריף: 50, 55 או 60.");
    try { await officeSetAction(workerId, active ? r : null); setOn(active); setMsg("נשמר ✓"); } catch (e: any) { setMsg(e.message); }
  };
  if (on === null) return <div className="text-sm text-gray-500">{msg || "טוען…"}</div>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-black">
      <span>{on ? "✅ עובד/ת משרד" : "לא עובד/ת משרד"}</span>
      <span>· תעריף שעתי:</span>
      {OFFICE_RATES.map((r) => (
        <button key={r} type="button" onClick={() => setRate(String(r))}
          className={`rounded-full border px-3 py-1 ${rate === String(r) ? "border-orange-600 bg-orange-600 text-white" : "bg-white"}`}>₪{r}</button>
      ))}
      <button type="button" onClick={() => save(true)} className="rounded bg-orange-500 px-3 py-1 text-white">{on ? "עדכון" : "להגדיר כעובד/ת משרד"}</button>
      {on ? <button type="button" onClick={() => save(false)} className="text-gray-600 underline">להסיר</button> : null}
      {msg ? <span className={msg.includes("✓") ? "text-green-700" : "text-red-700"}>{msg}</span> : null}
    </div>
  );
}
