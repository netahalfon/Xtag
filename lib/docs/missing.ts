// 23.12 (Tamuz): one line per worker: everything is done, or exactly what is still missing. The same rules as docs_missing_ in SQL 035,
// which is what really blocks an assignment. "Approved" on one document used to look as if the worker had finished.
import type { DocStatus, YearRow } from "./server-actions";

type R = Pick<YearRow, "form101" | "id_card" | "discharge" | "tax_need" | "tax_coord" | "released_soldier">;
export function docsMissing(r: R, year: number): string[] {
  const out: string[] = [];
  const need = (s: DocStatus | null, name: string, ok: DocStatus[]) => {
    if (s && ok.includes(s)) return;
    out.push(name + (s === "unverified" ? " (מחכה לאישור שלכם)" : s === "rejected" ? " (נדחה)" : ""));
  };
  need(r.form101, `טופס 101 לשנת ${year}`, ["approved", "pending", "legacy"]);
  need(r.id_card, "צילום ת״ז", ["approved", "pending"]);
  if (r.tax_need === null) out.push("תשובה על תיאום מס"); else if (r.tax_need && !taxLater(r, year)) need(r.tax_coord, "אישור תיאום מס", ["approved", "pending"]);
  if (r.released_soldier === null) out.push("תשובה אם חייל/ת משוחרר/ת"); else if (r.released_soldier) need(r.discharge, "תעודת שחרור", ["approved", "pending"]);
  return out;
}
/** SQL 040: the approval for a year exists only from its January, so until 1 March it does not block. "28.2.2027" while it is only expected later */
export function taxLater(r: Pick<YearRow, "tax_need" | "tax_coord">, year: number, now = new Date()): string | null {
  if (!r.tax_need || r.tax_coord === "approved" || r.tax_coord === "pending" || now >= new Date(year, 2, 1)) return null;
  const d = new Date(year, 2, 0);
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}
/** nothing at all was done yet */
export const docsNone = (r: R) => !r.form101 && !r.id_card && r.tax_need === null && r.released_soldier === null;
