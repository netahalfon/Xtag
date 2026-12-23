// 23.12 (Tamuz): the personal reminder: exactly what this person still has to do, in the words of the documents page.
// The codes come from SQL (docs_ask_). The same text is shown to the office before sending.
export function askText(code: string): string {
  const [k, y] = code.split(":");
  return k === "form101" ? `להעלות טופס 101 לשנת ${y}, מלא וחתום (שני העמודים)`
    : k === "id_card" ? "להעלות צילום ברור של תעודת הזהות, כולל הספח"
    : k === "tax" ? "לענות אם צריך תיאום מס (כן או לא)"
    : k === "tax_coord" ? `להעלות אישור תיאום מס לשנת ${y}`
    : k === "soldier" ? "לענות אם את/ה חייל/ת משוחרר/ת (כן או לא)"
    : k === "discharge" ? "להעלות תעודת שחרור" : code;
}
const SHORT: Record<string, string> = { form101: "101", id_card: "ת״ז", tax: "תשובה על תיאום מס", tax_coord: "אישור תיאום מס", soldier: "תשובה על שירות", discharge: "תעודת שחרור" };
export const askShort = (code: string) => SHORT[code.split(":")[0]] ?? code;

export function remindMail(name: string | null, asked: string[], nextEvent: string | null, site: string): { subject: string; text: string } {
  const day = nextEvent ? nextEvent.split("-").reverse().map(Number).join(".") : "";
  const n = asked.length;
  return {
    subject: n === 1 ? "📄 XTAG: נשאר לך דבר אחד להשלים במסמכים" : `📄 XTAG: נשארו לך ${n} דברים להשלים במסמכים`,
    text: [
      `היי${name?.trim() ? " " + name.trim() : ""},`, "",
      n === 1 ? "כדי לעבוד באירועים מ-1.1.2027 נשאר לך רק:" : "כדי לעבוד באירועים מ-1.1.2027 נשאר לך:",
      ...asked.map((a) => `• ${askText(a)}`), "",
      ...(day ? [`כבר יש לך שיבוץ ב-${day}, אז חשוב להשלים לפני כן.`, ""] : []),
      `משלימים כאן, מהטלפון או מהמחשב: ${site}/worker/documents`, "",
      "כל קובץ נבדק מיד בהעלאה, ואם משהו לא תקין יהיה כתוב מה לתקן.",
      "נתקעת? אפשר להשיב למייל הזה, והמשרד יעזור.", "",
      "תודה, צוות XTAG",
    ].join("\n"),
  };
}
