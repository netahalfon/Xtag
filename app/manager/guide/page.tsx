import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";

// 📖 07.12 (Tamuz): the team manager's guide — the event day in the portal, step by step, short.
// The numbers (grace minutes, parking cap) come from the live settings, so the guide never lies.
export default async function ManagerGuidePage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me) redirect("/");
  if (me.role !== "manager" && me.role !== "admin") redirect("/worker/my-salary");

  const { data: s } = await supabase.rpc("guide_settings");
  const grace = Number((s as any)?.late_grace_min ?? 5);
  const cap = Number((s as any)?.parking_max ?? 150);

  return (
    <div dir="rtl" className="mx-auto max-w-2xl p-4 sm:p-6 space-y-4 text-black">
      <h1 className="text-2xl font-bold">📖 מדריך למנהל/ת צוות</h1>
      <p className="text-gray-700">יום אירוע בפורטל, מהכניסה ועד השליחה למשכורות. 3 דקות קריאה.</p>

      <div className="rounded-xl border-2 border-green-400 bg-green-50 p-4">
        <div className="text-lg font-bold">✅ הכלל הכי חשוב</div>
        <div>משחררים עובד/ת <b>רק</b> אחרי שהראה/תה לך במסך הטלפון <b>מסך ירוק: "✅ סיימת · אפשר להשתחרר"</b>.</div>
      </div>

      {/* 📲 07.12 (Tamuz): install the portal as an app — computer + phone, once per device */}
      <section className="rounded-xl border-2 border-orange-300 bg-orange-50 p-4">
        <h2 className="mb-2 text-lg font-bold">📲 XTAG כאפליקציה (פעם אחת, דקה)</h2>
        <p className="mb-2 text-sm text-gray-700">נפתח בלחיצה אחת, בחלון משלו, ונשארים מחוברים.</p>
        <div className="font-semibold">💻 במחשב</div>
        <ul className="list-disc space-y-1 ps-5 pe-0 mb-2">
          <li><b>Chrome:</b> נכנסים לפורטל ← מימין בשורת הכתובת אייקון התקנה (מסך עם חץ קטן) ← <b>"התקן"</b>.
            אם האייקון לא מופיע: תפריט ⋮ ← <b>"העברה, שמירה ושיתוף"</b> ← <b>"התקנת הדף כאפליקציה"</b>.</li>
          <li><b>Edge:</b> תפריט ⋯ ← <b>"אפליקציות"</b> ← <b>"התקן אתר זה כאפליקציה"</b>.</li>
          <li><b>Safari במק:</b> תפריט "קובץ" ← <b>"הוסף ל-Dock"</b>.</li>
          <li>אחר כך: קליק ימני על אייקון XTAG בשורת המשימות ← <b>"הצמד לשורת המשימות"</b>.</li>
        </ul>
        <div className="font-semibold">📱 בטלפון</div>
        <ul className="list-disc space-y-1 ps-5 pe-0 mb-0">
          <li><b>אייפון:</b> פותחים את הפורטל <b>בספארי</b> ← כפתור השיתוף ← <b>"הוסף למסך הבית"</b>.</li>
          <li><b>אנדרואיד:</b> Chrome ← תפריט ⋮ ← <b>"הוספה למסך הבית"</b> (או "התקנת אפליקציה").</li>
        </ul>
      </section>

      <Step n={1} title="לפני האירוע">
        <li>הצוות מגיע לבד מהשיבוץ באקדמיה. מסך האירוע וה-QR נפתחים <b>מחצות של יום האירוע</b>.</li>
        <li>פותחים <Link href="/manager/event-entry" className="text-orange-700 underline">📋 הזנה מאירוע</Link> ← בוחרים את האירוע.</li>
        <li><b>שינוי בצוות</b> (מישהו לא מגיע, הגיע מחליף, צריך עוד איש): בשורה של העובד/ת <b>🔄 החלפה</b> או <b>➖ הורדה מהאירוע</b> (עם סיבה), ולמטה <b>➕ הוספת איש/ת צוות</b>.
          השינוי נשמר מיד, העדכון מהאקדמיה לא דורס אותו, והמשרד רואה כל שינוי. מי שהוסר/ה לא מקבל/ת משמרת ולא יכול/ה לסרוק.</li>
      </Step>

      <Step n={2} title="📍 בכניסה: QR">
        <li>לוחצים <b>"📱 QR צ׳ק-אין לצוות"</b> ומשאירים את המסך פתוח (טלפון או טאבלט).</li>
        <li>כל עובד/ת סורק/ת במצלמה של הטלפון ← <b>"📍 הגעתי"</b>. במסך שלך רואים "סרקו: X / Y".</li>
        <li>הקוד מתחלף כל 30 שניות, ולכן <b>צילום מסך של הקוד לא עובד</b>. סורקים רק במקום.</li>
        <li>איחור של יותר מ-{grace} דקות מסומן לבד ⏰. מי שמגיע/ה מוקדם מקבל/ת שכר מהשעה המתוכננת.</li>
        <li><b>איחור למשמרת:</b> השכר מחושב משעת ההגעה בפועל. זמן האיחור מנוכה מהשכר, ואין השלמה ל-4 שעות. הכלל כתוב לעובדים בדף אישור ההגעה ובפורטל.</li>
        <li>מי שסרק/ה בלי להיות בשיבוץ מופיע/ה עם תווית <b>"לא בשיבוץ (QR)"</b> ומחכה להחלטה שלך: ✅ הגיע/ה ועבד/ה (תיווצר משמרת) או ➖ לא נדרש/ה.</li>
        <li>אייפון: העובדים צריכים להיות מחוברים לפורטל <b>בספארי</b> לפני הסריקה (המצלמה פותחת את הקישור בספארי).</li>
      </Step>

      <Step n={3} title="🏁 ביציאה: סיימתי + מסך ירוק">
        <li>כל עובד/ת סורק/ת שוב ← <b>"🏁 סיימתי"</b> (המערכת שואלת לפני). שעת הסיום נרשמת ברגע הלחיצה.</li>
        <li>"סיימתי" אפשרי רק אחרי "הגעתי" בסריקה, ולא בחצי השעה הראשונה (נגד לחיצה בטעות).</li>
        <li>מיד אחר כך: הערה אליך (או "אין לי הערות") ← <b>מסך ירוק</b>.</li>
        <li>הערות מהטלפון מופיעות אצלך בשורה של העובד/ת (📝 … 📱).</li>
      </Step>

      <Step n={4} title="✍️ סימון ודירוג">
        <li>לכל שורה: ✅ הגיע/ה · ⏰ איחר/ה · 🏁 שוחרר/ה מוקדם · ❌ לא הגיע/ה.</li>
        <li>שורה של מי שסרק/ה QR: שינוי הסימון ידרוס את הסריקה, ולכן המערכת שואלת לפני.</li>
        <li>איחר/ה ← לכתוב באיזו שעה התחיל/ה. שוחרר/ה מוקדם ← באיזו שעה סיים/ה. השכר הולך לפי השעות האלה.</li>
        <li>⭐ דירוג לכל מי שהגיע/ה (לא לעצמך). ב-1, 2 או 5 כוכבים צריך משפט על העבודה.</li>
        <li>🎖️ הסולם: ⭐1 עריק/ה · ⭐2 טירון/ית · ⭐3 לוחם/ת · ⭐4 מפקד/ת · ⭐5 קצין/ה מצטיין/ת.</li>
        <li>❌ לא הגיע/ה ← משפט הסבר. נרשם ⭐1 אוטומטית.</li>
        <li>גיבוי תמיד מגיע: מסומן מראש כ"הגיע/ה".</li>
        <li>השורה שלך: רק "הגעתי". השעות שלך נלקחות מהסריקות שלך (או מהתכנון). תיקון: דרך המשרד.</li>
      </Step>

      <Step n={5} title="🅿️ חנייה (מנהלי צוות בלבד)">
        <li>רק אם באמת הייתה חנייה: באירוע ← <b>"🅿️ חנייה"</b> ← סכום + צילום קבלה (עד ₪{cap}).</li>
        <li>הבקשה משויכת לבד לאירוע ולהצעה, כדי שהמשרד יחייב את הלקוח. אחרי אישור היא נכנסת למשכורת בעמודה נפרדת מהנסיעות.</li>
        <li>הכי טוב באותו יום. אפשר גם אחר כך: תפריט ← 📋 אירועים ← 🅿️ חנייה (עד 30 יום).</li>
      </Step>

      <Step n={6} title="📤 שליחה למשכורות (באותו יום)">
        <li><b>"💾 שמירה"</b> שומרת בלי לשלוח. אפשר לחזור ולהמשיך. כל סימון נשמר גם בטלפון עד השמירה, כך שמעבר לוואטסאפ או רענון לא מוחקים אותו.</li>
        <li>המסך מתעדכן לבד כל 20 שניות עם הסריקות החדשות.</li>
        <li>שינוי צוות באמצע האירוע: רק כאן בפורטל (🔄 / ➖ / ➕), לא ביומן — היומן באקדמיה מתעדכן לבד תוך שעה (📅 עודכן ביומן; אם ⚠️ — המשרד מטפל). מי שכבר סרק/ה והוחלף/ה נשאר/ת עם תווית "הוחלף" — להחליט עליו/ה בסוף.</li>
        <li><b>"📤 שליחה למשכורות"</b>: נוצרות המשמרות של כל מי שהגיע/ה, והן ממתינות לאישור המשרד.</li>
        <li>אחרי השליחה אי אפשר לשנות. טעות? לפנות למשרד.</li>
      </Step>

      <Step n={7} title="🧭 איך היה האירוע (באותו יום, דקה)">
        <li>אחרי <b>כל</b> אירוע, גם כשהכול עבר טוב: <Link href="/manager/debrief" className="text-orange-700 underline">🧭 איך היה האירוע</Link> ← בוחרים את האירוע ← <b>"הכול עבר טוב"</b> או <b>"היה מה לשפר"</b>.</li>
        <li>מסמנים מה עבד טוב, כמה הגיעו בערך, ומה אפשר להציע ללקוח לפעם הבאה. לכתוב דברים מסוימים: "הכניסה זרמה" עוזר יותר מ"היה מעולה".</li>
        <li>מזה נכתב הסיכום ללקוח. המטרה היא לתקן את התהליך, לא לחפש אשמים.</li>
        <li>אירוע של כמה ימים: דיווח קצר על כל יום. כמה מנהלים באותו אירוע: כל אחד כותב את שלו. אפשר לכתוב ולתקן עד 14 יום אחרי האירוע.</li>
      </Step>

      <p className="text-sm text-gray-600">יש שאלה או משהו לא עובד? לפנות למשרד, או דרך "פניות" בתפריט.</p>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-white p-4">
      <h2 className="mb-2 text-lg font-bold"><span className="me-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-orange-500 text-sm text-white">{n}</span>{title}</h2>
      <ul className="list-disc space-y-1 ps-5 pe-0 mb-0">{children}</ul>
    </section>
  );
}
