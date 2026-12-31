"use client";

// 🏢 office staff: ONCE A MONTH, the month's total hours (Tamuz 07.12) → a pending shift (hours × their rate)
// → admin approves → payroll. This month or last month only; one entry per month.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { officeMonthAddAction, officeMyMonthsAction } from "@/lib/ops/actions";

const HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const STATUS: Record<string, string> = { pending: "⏳ ממתין לאישור", approved: "✅ אושר", draft: "טיוטה" };

/** 31.12: near the end of a month people send the month that is ending, not the one before it (47 hours of December went into November) */
const dayIL = () => Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }).slice(8, 10));

function months() {
  const [y, m] = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }).split("-").map(Number);
  const prev = m === 1 ? [y - 1, 12] : [y, m - 1];
  const key = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, "0")}`;
  return [
    { key: key(y, m), label: `${HE_MONTHS[m - 1]} ${y}` },
    { key: key(prev[0], prev[1]), label: `${HE_MONTHS[prev[1] - 1]} ${prev[0]}` },
  ];
}

export function OfficeHours({ rate }: { rate: number }) {
  const router = useRouter();
  const opts = months();
  const [done, setDone] = useState<{ month: string; hours: number; pay: number; status: string }[]>([]);
  const [month, setMonth] = useState(opts[dayIL() >= 21 ? 0 : 1].key); // until the 20th: last month. From the 21st: this month
  const [hours, setHours] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [loaded, setLoaded] = useState(false);
  const load = () => officeMyMonthsAction().then((d) => { setDone(d); setLoaded(true); }).catch(() => {});
  useEffect(() => { load(); }, []);
  const doneKeys = new Set(done.map((d) => d.month));
  const free = opts.filter((o) => !doneKeys.has(o.key));
  useEffect(() => { if (free.length && !free.find((o) => o.key === month)) setMonth(free[0].key); }, [done]); // eslint-disable-line

  const h = Number(hours);
  const add = async () => {
    if (!(h > 0 && h <= 300)) { setMsg({ ok: false, text: "לכתוב את סך השעות של החודש (עד 300)." }); return; }
    const label = opts.find((o) => o.key === month)?.label;
    if (!window.confirm(`השעות הן של חודש ${label}?\n${h} שעות משרד, ₪${Math.round(h * rate)}. אפשר להגיש פעם אחת בחודש.`)) return;
    setBusy(true); setMsg(null);
    try {
      const r = await officeMonthAddAction(`${month}-01`, h, note);
      setMsg({ ok: true, text: `נשמר ✓ ${r.month}: ${r.hours} שעות · ₪${r.pay} — ממתין לאישור המשרד` });
      setHours(""); setNote("");
      load();
      router.refresh();
    } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };

  return (
    <Card dir="rtl" className="mb-4 p-4 space-y-2 text-black">
      <div className="font-semibold">🏢 שעות משרד – סיכום חודשי <span className="text-sm font-normal text-gray-600">(₪{rate} לשעה)</span></div>
      <p className="text-xs text-gray-600">פעם בחודש: סך כל השעות של החודש. אחרי אישור המשרד זה נכנס למשכורת.</p>
      {loaded && dayIL() < 21 && !doneKeys.has(opts[1].key) ? (
        <div className="rounded-lg border border-orange-300 bg-orange-50 p-2 text-sm font-semibold text-orange-900">
          ⏰ עוד לא הוגשו שעות {opts[1].label}. להגיש עכשיו כדי שייכנסו למשכורת.
        </div>
      ) : null}
      {done.map((d) => (
        <div key={d.month} className="text-sm">✓ {opts.find((o) => o.key === d.month)?.label ?? d.month}: {d.hours} שעות · ₪{d.pay} · {STATUS[d.status] ?? d.status}</div>
      ))}
      {free.length ? (
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label>חודש
            <select value={month} onChange={(e) => setMonth(e.target.value)} className="block h-9 rounded-md border px-2">
              {free.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </label>
          <label>סה״כ שעות<Input type="number" min={1} max={300} step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} className="w-28" /></label>
          <label className="flex-1 min-w-40">הערה<Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="לא חובה" /></label>
          <Button disabled={busy} onClick={add} className="bg-orange-500 hover:bg-orange-600">{busy ? "שומר…" : "הגשה"}</Button>
        </div>
      ) : <div className="text-sm text-gray-600">החודשים הפתוחים כבר הוגשו.</div>}
      {h > 0 ? <div className="text-xs text-gray-600">{h} שעות × ₪{rate} = ₪{Math.round(h * rate * 100) / 100}</div> : null}
      {msg ? <div className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</div> : null}
    </Card>
  );
}
