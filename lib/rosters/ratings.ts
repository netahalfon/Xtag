// ⭐ 06.12 (Tamuz): the "דלפק" star scale — each star has a name from our work at the registration desk.
export const STARS: Record<1 | 2 | 3 | 4 | 5, { name: string; hint: string }> = {
  1: { name: "נפל מהעמדה", hint: "פגע באירוע או בשם שלנו" },
  2: { name: "תקע את התור", hint: "איטי, טעויות בתגים, צריך השגחה" },
  3: { name: "מדפיס תגים", hint: "עשה את העבודה, בלי יוזמה" },
  4: { name: "בעל/ת עמדה", hint: "עצמאי/ת, מהיר/ה, מסתדר/ת לבד עם תקלות" },
  5: { name: "שובר/ת תורים", hint: "מחזיק/ה את השיא, VIP, מועמד/ת למנהל/ת צוות" },
};

/** A sentence on the work is required for these. */
export const REVIEW_REQUIRED = [1, 2, 5];

export type Tier = "top" | "regular" | "new" | "low";
export const TIER_LABELS: Record<Tier, string> = {
  top: "⭐ מוביל/ה",
  regular: "רגיל/ה",
  new: "🌱 חדש/ה",
  low: "📉 דירוג נמוך",
};
