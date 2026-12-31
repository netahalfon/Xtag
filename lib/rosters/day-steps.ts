// ✅ 31.12 (s67): the steps of the event day. To change the wording, the order or the hours, change only this list
// (a new key must also be added to the check in SQL 056). due: minutes from the team manager's start ("s") or end ("e").
export type StepMark = { state: "done" | "gap"; note: string; by: string | null; at: string };
export type DaySteps = Record<string, StepMark>;
export type Step = { key: string; title: string; hint?: string; from?: "s" | "e"; due?: number; ask?: string; list?: string[]; after?: string };
export const STEPS: Step[] = [
  { key: "equip", title: "ציוד, תגים ושרוכים נספרו", from: "s", due: 0 },
  { key: "left", title: "יצאתי לאירוע", from: "s", due: 0 },
  { key: "setup", title: "שולחנות, חשמל ורשת תקינים", from: "s", due: 30 },
  {
    key: "check", title: "בדיקת בוקר בכל עמדה", hint: "5 דקות לעמדה, אחרי ההקמה ולפני פתיחת הדלתות", from: "s", due: 40, ask: "כמה עמדות מוכנות מתוך כמה? למשל: 3 מתוך 3",
    list: [
      "חשמל וכבלים: המחשב בטעינה, המדפסת דולקת והנורה לא אדומה.",
      "מדבקות: הגליל ישר, המכסה נסגר בקליק, ויש גליל נוסף ליד.",
      "רשת ואירוע: נפתח האירוע הנכון, בלי הודעת \"אין חיבור\".",
      "תג ניסיון: יוצא תג אחד מיד, והשם שלם וממורכז.",
      "תור הדפסה: מדפיסים עוד תג אחד, ויוצא רק הוא. לא יוצאים תגים ישנים.",
      "סריקה, אם יש QR או קיוסק: נפתח המשתתף הנכון.",
      "ניקוי: מבטלים את הצ׳ק-אין של משתתף הבדיקה בלבד, אף פעם לא של משתתף אמיתי.",
    ],
    after: "תקלה שלא נפתרה תוך 3 דקות: עוברים לעמדה או למדפסת חלופית, ואז מתקשרים.",
  },
  { key: "brief", title: "תדריך לצוות", from: "s", due: 55 },
  { key: "open", title: "העמדות פתוחות", from: "s", due: 60 },
  { key: "photos", title: "15 תמונות הועלו", hint: "הקישור להעלאה נמצא ביומן, בפרטי האירוע" },
  { key: "count", title: "כמה הגיעו, ומה נוסף במקום", from: "e", due: 0, ask: "מספר משתתפים, ותוספות אם היו" },
  { key: "collect", title: "הציוד נאסף ונספר", from: "e", due: 60 },
];
export const SOS = "sos";
const mins = (t?: string | null) => (t && /^\d{1,2}:\d{2}$/.test(t) ? +t.split(":")[0] * 60 + +t.split(":")[1] : null);
/** steps whose hour has passed and nobody marked. now = "HH:MM" of the event day in Israel */
export function lateSteps(done: DaySteps, start: string | null | undefined, end: string | null | undefined, now: string): string[] {
  const n = mins(now), s = mins(start), e = mins(end);
  if (n === null) return [];
  return STEPS.filter((x) => {
    const base = x.from === "e" ? e : x.from === "s" ? s : null;
    return !done[x.key] && base !== null && n > base + (x.due ?? 0);
  }).map((x) => x.key);
}
