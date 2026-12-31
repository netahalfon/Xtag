// ⚠️ 31.12: two paid shifts of one person on the same hours, shown before the approval. A warning only: it blocks nothing and changes no sum.
import type { Shift } from "@/types/shift";
type S = Pick<Shift, "id" | "worker_id" | "shift_date" | "start_time" | "end_time" | "status" | "shift_pay_total">;

/** minutes since 1970 of the start and the end (an end before the start = after midnight). null = no real hours (a month's office total) */
function span(s: S): [number, number] | null {
  const m = (t: string | null) => { const x = /^(\d{1,2}):(\d{2})/.exec(t || ""); return x ? +x[1] * 60 + +x[2] : null; };
  const a = m(s.start_time), b = m(s.end_time), d = Date.parse(`${String(s.shift_date).slice(0, 10)}T00:00:00Z`) / 60000;
  if (a === null || b === null || a === b || !Number.isFinite(d)) return null;
  return [d + a, d + b + (b < a ? 1440 : 0)];
}

/** waiting shift id → the other paid shifts (waiting or approved) of the same person that share time with it. Touching ends do not count. */
export function overlapsOf<T extends S>(all: T[]): Map<string, T[]> {
  const by = new Map<string, { s: T; t: [number, number] }[]>(), out = new Map<string, T[]>();
  for (const s of all) {
    if (s.status === "rejected" || !(Number(s.shift_pay_total) > 0)) continue;
    const t = span(s);
    if (t) by.set(s.worker_id, [...(by.get(s.worker_id) ?? []), { s, t }]);
  }
  for (const list of by.values())
    for (const x of list) {
      if (x.s.status !== "pending") continue;
      const hit = list.filter((y) => y.s.id !== x.s.id && x.t[0] < y.t[1] && y.t[0] < x.t[1]).map((y) => y.s);
      if (hit.length) out.set(x.s.id, hit);
    }
  return out;
}
