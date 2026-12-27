// 27.12 (Tamuz): sign-up errors in plain Hebrew (Supabase answers in English)
export function signupErrorHe(m: string): string {
  if (/already registered|already exists/i.test(m)) return "כתובת האימייל הזו כבר רשומה. אפשר להתחבר, או ללחוץ בעמוד ההתחברות על \"שכחת סיסמה?\".";
  if (/password/i.test(m)) return "הסיסמה חלשה מדי. לבחור סיסמה אחרת, ארוכה יותר, עם אותיות ומספרים.";
  if (/rate limit|too many|security purposes/i.test(m)) return "יותר מדי ניסיונות. לחכות דקה ולנסות שוב.";
  if (/fetch|network|load failed/i.test(m)) return "אין חיבור לאינטרנט. לנסות שוב. הפרטים שמילאת נשארו כאן.";
  if (/email/i.test(m)) return "כתובת האימייל לא תקינה. לבדוק ולנסות שוב.";
  return "ההרשמה לא הצליחה. לנסות שוב, ואם זה חוזר לפנות למשרד.";
}
/** an ID number typed without its leading zeros ("17885716" → "017885716"). Fewer than 7 digits is a mistake, not a missing zero */
export function fullId(v: string): string {
  const d = v.replace(/\D/g, "");
  return d.length >= 7 && d.length < 9 ? d.padStart(9, "0") : d;
}
