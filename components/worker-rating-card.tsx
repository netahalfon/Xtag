"use client";

// ⭐ 06.12 (Tamuz): the worker's rating card (admin only) — tier, stars, reliability, every event and review.
import { useEffect, useState } from "react";
import { workerHistoryAction } from "@/lib/rosters/actions";
import { STARS, TIER_LABELS } from "@/lib/rosters/ratings";
import { ATTENDANCE_LABELS, type WorkerHistory } from "@/lib/rosters/types";

const fmt = (d: string) => d.split("-").reverse().join(".");

export function WorkerRatingCard({ workerId }: { workerId: string }) {
  const [h, setH] = useState<WorkerHistory | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    setH(null); setErr("");
    workerHistoryAction(workerId).then((x) => live && setH(x)).catch((e) => live && setErr(e?.message || "לא נטען"));
    return () => { live = false; };
  }, [workerId]);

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
            {e.note ? <div className="text-xs text-gray-600">📝 {e.note}</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
