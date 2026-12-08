// 🎖️ 08.12 (Tamuz): the star scale is military ranks (option ג). 06.12 it was the "דלפק" scale.
export const STARS: Record<1 | 2 | 3 | 4 | 5, { name: string; hint: string }> = {
  1: { name: "עריק/ה", hint: "נטש/ה את המשימה, פגע/ה באירוע או בשם שלנו" },
  2: { name: "טירון/ית", hint: "איטי/ת, טעויות, צריך/ה השגחה צמודה" },
  3: { name: "לוחם/ת", hint: "ביצע/ה את המשימה, בלי יוזמה" },
  4: { name: "מפקד/ת", hint: "עצמאי/ת, מהיר/ה, פותר/ת תקלות לבד" },
  5: { name: "קצין/ה מצטיין/ת", hint: "מחזיק/ה את הגזרה, VIP, מועמד/ת למנהל/ת צוות" },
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
