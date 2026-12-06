"use client";

// ⭐ 06.12 (Tamuz): the worker's rating card (admin only) — tier, stars, reliability, every event and review.
import { useEffect, useState } from "react";
import { workerHistoryAction } from "@/lib/rosters/actions";
import { adminRateRowAction } from "@/lib/ops/actions";
import { REVIEW_REQUIRED, STARS, TIER_LABELS } from "@/lib/rosters/ratings";
import { ATTENDANCE_LABELS, type WorkerHistory } from "@/lib/rosters/types";

const fmt = (d: string) => d.split("-").reverse().join(".");

export function WorkerRatingCard({ workerId }: { workerId: string }) {
  const [h, setH] = useState<WorkerHistory | null>(null);
  const [err, setErr] = useState("");
  const [rateRow, setRateRow] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setH(null); setErr("");
    workerHistoryAction(workerId).then((x) => live && setH(x)).catch((e) => live && setErr(e?.message || "לא נטען"));
    return () => { live = false; };
  }, [workerId, tick]);

  if (err) return <div className="text-sm text-red-700">{err}</div>;
  if (!h) return <div className="text-sm text-gray-500">טוען…</div>;
  const s = h.score;
  if (!s && !h.events.length) return <div className="text-sm text-gray-600">עוד אין אירועים שנשלחו מ"📋 הזנה מאירוע".</div>;

  return (
    <div className="space-y-3 text-black">
      {s ? (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <span className="font-semibold">{TIER_LABELS[s.tier]}</span>
          <span>⭐ {s.avg_rating ?? "—"} ({s.rated} דירוגים)</span>
          <span>אמינות {s.reliability != null ? Math.round(s.reliability * 100) + "%" : "—"}</span>
          <span className="text-gray-600">{s.events} אירועים ב-180 יום · ✅ {s.arrived} · ⏰ {s.late} · ❌ {s.no_show}</span>
        </div>
      ) : null}
      {h.promo ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm">
          🎖️ <b>מועמד/ת למנהל/ת צוות</b> — {h.fives} דירוגי ⭐5 (הסף: {h.promo_need}). לקידום: לשנות תפקיד ל"מנהל" למעלה.
        </div>
      ) : h.fives ? <div className="text-xs text-gray-600">🎖️ {h.fives}/{h.promo_need} דירוגי ⭐5 בדרך לקידום</div> : null}
      <div className="divide-y rounded-md border bg-white">
        {h.events.map((e, i) => (
          <div key={i} className="p-2 text-sm space-y-0.5">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-medium">{e.event_name} · {fmt(e.event_date)}</span>
              <span className="text-gray-600">{e.role_label || "דייל"} · {e.attendance ? ATTENDANCE_LABELS[e.attendance] : "—"}{e.attendance === "late" && e.late_min ? ` ${e.late_min} דק'` : ""}{e.attendance === "early" && e.actual_end ? ` ב-${e.actual_end}` : ""}</span>
            </div>
            {e.rating ? (
              <div>
                {"⭐".repeat(e.rating)} <b>{STARS[e.rating as 1 | 2 | 3 | 4 | 5].name}</b>
                {e.rated_by_name ? <span className="text-gray-500"> · דירג/ה: {e.rated_by_name}</span> : null}
              </div>
            ) : null}
            {e.review ? <div className="text-gray-800">💬 {e.review}</div> : null}
            {e.client_review ? <div className="text-gray-800">🏢 ביקורת הלקוח/ה: {e.client_review}</div> : null}
            {e.note ? <div className="text-xs text-gray-600">📝 {e.note}</div> : null}
            {e.is_manager && e.row_id && e.attendance && e.attendance !== "no_show" ? (
              rateRow === e.row_id ? (
                <AdminRate rowId={e.row_id} initial={e} onDone={() => { setRateRow(null); setTick((t) => t + 1); }} onCancel={() => setRateRow(null)} />
              ) : (
                <button type="button" className="text-xs text-orange-700 underline" onClick={() => setRateRow(e.row_id!)}>
                  {e.rating ? "✏️ לעדכן דירוג מנהל/ת צוות" : "⭐ לדרג את מנהל/ת הצוות (אחרי ביקורת הלקוח/ה)"}
                </button>
              )
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** ⭐ The office rates a team manager after the client's review, with the review attached. */
function AdminRate({ rowId, initial, onDone, onCancel }: {
  rowId: string; initial: { rating: number | null; review: string | null; client_review?: string | null }; onDone: () => void; onCancel: () => void;
}) {
  const [rating, setRating] = useState<number | null>(initial.rating);
  const [review, setReview] = useState(initial.review ?? "");
  const [client, setClient] = useState(initial.client_review ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const need = rating != null && REVIEW_REQUIRED.includes(rating);
  const save = async () => {
    if (!rating) return setMsg("לבחור כוכבים.");
    if (need && !review.trim()) return setMsg("בדירוג הזה צריך משפט.");
    setBusy(true); setMsg("");
    try { await adminRateRowAction(rowId, rating, review, client); onDone(); } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="mt-1 space-y-1 rounded-md border border-orange-200 bg-orange-50 p-2">
      <div className="flex flex-wrap items-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" onClick={() => setRating(n)} className={rating && n <= rating ? "text-xl" : "text-xl opacity-30"}>⭐</button>
        ))}
        {rating ? <b className="ms-1">{STARS[rating as 1 | 2 | 3 | 4 | 5].name}</b> : null}
      </div>
      <textarea className="w-full rounded border p-1 text-sm" rows={2} placeholder="📋 ביקורת הלקוח/ה (להדביק מהמייל/וואטסאפ)" value={client} onChange={(e) => setClient(e.target.value)} />
      <input className="w-full rounded border p-1 text-sm" placeholder={need ? "משפט על העבודה (חובה)" : "משפט על העבודה"} value={review} onChange={(e) => setReview(e.target.value)} />
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={save} className="rounded bg-orange-500 px-3 py-1 text-sm text-white">{busy ? "שומר…" : "שמירה"}</button>
        <button type="button" onClick={onCancel} className="text-sm text-gray-600 underline">ביטול</button>
        {msg ? <span className="text-sm text-red-700">{msg}</span> : null}
      </div>
    </div>
  );
}
