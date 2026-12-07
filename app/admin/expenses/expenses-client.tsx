"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { adminExpenseDecideAction, adminExpensesAction, receiptUrlAction, type ExpenseClaim } from "@/lib/ops/actions";

const fmt = (d: string) => d.split("-").reverse().join(".");
const TABS: { key: string | null; label: string }[] = [
  { key: "pending", label: "⏳ ממתינים" }, { key: "approved", label: "✅ אושרו" }, { key: "rejected", label: "❌ נדחו" }, { key: null, label: "הכול" },
];

export default function ExpensesClient() {
  const [tab, setTab] = useState<string | null>("pending");
  const [list, setList] = useState<ExpenseClaim[] | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");
  const load = async (t = tab) => {
    setList(null); setErr("");
    try { setList(await adminExpensesAction(t)); } catch (e: any) { setErr(e.message); setList([]); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const decide = async (id: string, status: "approved" | "rejected") => {
    try { await adminExpenseDecideAction(id, status, note[id] ?? ""); load(); } catch (e: any) { setErr(e.message); }
  };
  const openReceipt = async (path: string) => {
    try { window.open(await receiptUrlAction(path), "_blank", "noopener"); } catch (e: any) { setErr(e.message); }
  };

  return (
    <div dir="rtl" className="mx-auto max-w-4xl p-4 sm:p-6 space-y-4 text-black">
      <h1 className="text-2xl font-bold">🅿️ החזרי חנייה</h1>
      <div className="flex gap-2 text-sm">
        {TABS.map((t) => (
          <button key={String(t.key)} type="button" onClick={() => { setTab(t.key); load(t.key); }}
            className={`rounded-full border px-3 py-1 ${tab === t.key ? "bg-orange-500 text-white" : "bg-white"}`}>{t.label}</button>
        ))}
      </div>
      {err ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{err}</div> : null}
      {list === null ? <Card className="p-6 text-center text-gray-600">טוען…</Card>
        : list.length === 0 ? <Card className="p-6 text-center text-gray-600">אין בקשות.</Card>
        : list.map((c) => (
          <Card key={c.id} className="p-4 space-y-2 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <div><b>{c.worker}</b>{c.employee_number ? ` (${c.employee_number})` : ""} · {c.event_name} · {fmt(c.claim_date)}{c.quote ? ` · הצעה ${c.quote}` : ""}{c.location ? ` · ${c.location}` : ""}</div>
              <div className="font-semibold">₪{c.amount}</div>
            </div>
            {c.note ? <div className="text-gray-700">📝 {c.note}</div> : null}
            <div className="flex flex-wrap items-center gap-2">
              {c.receipt_path ? <button type="button" className="text-orange-700 underline" onClick={() => openReceipt(c.receipt_path!)}>🧾 לראות קבלה</button> : null}
              {c.status === "pending" ? (
                <>
                  <input className="flex-1 min-w-32 rounded border p-1" placeholder="הערה (לא חובה)" value={note[c.id] ?? ""} onChange={(e) => setNote({ ...note, [c.id]: e.target.value })} />
                  <button type="button" onClick={() => decide(c.id, "approved")} className="rounded bg-green-600 px-3 py-1 text-white">אישור</button>
                  <button type="button" onClick={() => decide(c.id, "rejected")} className="rounded bg-red-600 px-3 py-1 text-white">דחייה</button>
                </>
              ) : (
                <span className="text-gray-600">{c.status === "approved" ? "✅ אושר" : "❌ נדחה"}{c.decided_by_name ? ` ע"י ${c.decided_by_name}` : ""}{c.admin_note ? ` · ${c.admin_note}` : ""}</span>
              )}
            </div>
          </Card>
        ))}
    </div>
  );
}
