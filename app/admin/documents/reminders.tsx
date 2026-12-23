"use client";

// 📧 23.12 (Tamuz): the office sends each worker one mail with exactly what is missing for them. Nothing is sent without the click + the confirmation.
// People who are already on an event come first. Nobody gets two mails within 3 days (SQL 041 keeps it, also with two open pages).
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { docsRemindListAction, docsRemindSendAction, docsRemindTestAction, type RemindRow, type YearRow } from "@/lib/docs/actions";
import { askShort, remindMail } from "@/lib/docs/remind";

type Group = "event" | "90" | "year" | "all";
const ago = (days: number) => { const d = new Date(); d.setDate(d.getDate() - days); return d.toISOString().slice(0, 10); };
const day = (iso: string) => iso.slice(0, 10).split("-").reverse().map(Number).slice(0, 2).join(".");
const when = (iso: string) => new Date(iso).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

export default function Reminders({ rows, year }: { rows: YearRow[] | null; year: number }) {
  const [list, setList] = useState<RemindRow[] | null>(null);
  const [group, setGroup] = useState<Group>("90");
  const [off, setOff] = useState<Set<string>>(new Set()); // taken out by hand
  const [ask, setAsk] = useState(false);
  const [prog, setProg] = useState<{ done: number; of: number } | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const stop = useRef(false);

  const load = async () => { try { setList(await docsRemindListAction()); } catch (e: any) { setErr(e.message); setList([]); } };
  useEffect(() => { load(); return () => { stop.current = true; }; }, []);

  const all = useMemo(() => {
    const by = new Map((rows ?? []).map((r) => [r.user_id, r]));
    return (list ?? []).flatMap((x) => { const u = by.get(x.user_id); return u ? [{ ...x, name: u.full_name || "", no: u.employee_number, last: u.last_shift ?? "" }] : []; })
      .sort((a, b) => (a.next_event ?? "9").localeCompare(b.next_event ?? "9") || b.last.localeCompare(a.last) || a.name.localeCompare(b.name, "he"));
  }, [rows, list]);
  const d90 = ago(90), d365 = ago(365);
  const inGroup = (r: (typeof all)[number], g: Group) => g === "all" || !!r.next_event || (g === "90" && r.last >= d90) || (g === "year" && r.last >= d365);
  const view = all.filter((r) => inGroup(r, group));
  const to = view.filter((r) => r.has_email && !r.recent && !off.has(r.user_id));
  const sample = to[0] ? remindMail(to[0].name, to[0].asked, to[0].next_event, "https://xtag-workforce.vercel.app") : null;

  const send = async () => {
    const ids = to.map((r) => r.user_id);
    setAsk(false); setErr(""); setMsg(""); stop.current = false; setProg({ done: 0, of: ids.length });
    let sent = 0, failed = 0, why = "";
    try {
      for (let i = 0; i < ids.length && !stop.current; i += 5) {
        const r = await docsRemindSendAction(ids.slice(i, i + 5));
        sent += r.sent.length; failed += r.failed.length; why = r.error || why;
        setProg({ done: Math.min(i + 5, ids.length), of: ids.length });
        if (r.failed.length && !r.sent.length) break; // the mailbox refuses (for example the daily limit): no point in going on
      }
    } catch (e: any) { why = e.message; }
    setProg(null);
    if (sent) setMsg(`✅ נשלחו ${sent} תזכורות`);
    const rest = ids.length - sent - failed;
    if (why) setErr(`${failed ? `${failed} לא נשלחו. ` : ""}${rest > 0 ? `${rest} עוד לא נשלחו. ` : ""}סיבה: ${why}. אפשר ללחוץ שוב, ומי שכבר קיבל/ה לא יקבל/תקבל פעם שנייה.`);
    await load();
  };
  const test = async () => {
    setErr(""); setMsg("");
    try { setMsg(`📧 מייל ניסיון נשלח אל ${await docsRemindTestAction()}`); } catch (e: any) { setErr(e.message); }
  };

  if (!list || !rows) return <div>{err ? <div className="alert alert-danger">{err}</div> : "טוען…"}</div>;
  return (
    <div>
      <p className="small text-muted mb-2">מייל אישי לכל מי שעוד חסר לו/לה משהו לשנת {year}, עם הרשימה המדויקת וקישור לעמוד המסמכים. מי שהקובץ שלו/ה מחכה לכם לא מקבל/ת תזכורת עליו. תשובות מגיעות ל-clientops, ואף אחד לא מקבל פעמיים בתוך 3 ימים.</p>
      {err ? <div className="alert alert-danger">{err}</div> : null}
      {msg ? <div className="alert alert-success">{msg}</div> : null}
      <div className="d-flex flex-wrap gap-2 mb-3">
        {([["event", "📅 כבר משובצים בפורטל"], ["90", "עבדו ב-90 הימים האחרונים"], ["year", "עבדו בשנה האחרונה"], ["all", "כולם"]] as [Group, string][]).map(([g, t]) => (
          <Button key={g} size="sm" variant={group === g ? "default" : "outline"} disabled={!!prog} onClick={() => { setGroup(g); setAsk(false); }}>{t} ({all.filter((r) => inGroup(r, g)).length})</Button>
        ))}
      </div>
      {prog ? (
        <div className="alert alert-info d-flex justify-content-between align-items-center gap-2">
          <span>שולח… {prog.done} מתוך {prog.of}. להשאיר את העמוד פתוח.</span>
          <Button size="sm" variant="outline" onClick={() => { stop.current = true; }}>⏹️ עצירה</Button>
        </div>
      ) : ask && sample ? (
        <div className="border rounded p-3 mb-3 bg-light">
          <div className="fw-semibold mb-2">לשלוח מייל ל-{to.length} אנשים? כל אחד/ת מקבל/ת רק את מה שחסר לו/לה. לדוגמה, {to[0].name}:</div>
          <div className="bg-white border rounded p-2 small mb-2"><b>{sample.subject}</b><div style={{ whiteSpace: "pre-wrap" }}>{sample.text}</div></div>
          <div className="d-flex gap-2"><Button onClick={send}>📧 כן, לשלוח ל-{to.length}</Button><Button variant="outline" onClick={() => setAsk(false)}>ביטול</Button></div>
        </div>
      ) : (
        <div className="d-flex flex-wrap gap-2 mb-3">
          <Button disabled={!to.length} onClick={() => setAsk(true)}>📧 שליחת תזכורת ({to.length})</Button>
          <Button variant="outline" onClick={test}>🧪 מייל ניסיון אליי</Button>
        </div>
      )}
      <div className="table-responsive">
        <table className="table table-sm align-middle">
          <thead><tr><th></th><th>שם</th><th>מה חסר</th><th>שיבוץ קרוב</th><th>משמרת אחרונה</th><th>תזכורת אחרונה</th></tr></thead>
          <tbody>
            {view.map((r) => (
              <tr key={r.user_id} className={r.recent || !r.has_email ? "text-muted" : ""}>
                <td><input type="checkbox" aria-label={`לשלוח ל${r.name}`} disabled={r.recent || !r.has_email || !!prog || ask} checked={r.has_email && !r.recent && !off.has(r.user_id)}
                  onChange={(e) => { const s = new Set(off); if (e.target.checked) s.delete(r.user_id); else s.add(r.user_id); setOff(s); }} /></td>
                <td>{r.name} {r.no ? <span className="small text-muted">#{r.no}</span> : null}</td>
                <td className="small">{r.asked.map(askShort).join(" · ")}</td>
                <td>{r.next_event ? <b className="text-danger">{day(r.next_event)}</b> : ""}</td>
                <td className="small">{r.last ? r.last.split("-").reverse().join(".") : ""}</td>
                <td className="small">{!r.has_email ? "אין מייל" : r.last_at ? `${when(r.last_at)}${r.times > 1 ? ` (${r.times})` : ""}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.length === 0 ? <div className="alert alert-light">אין למי לשלוח 👌</div> : null}
      <div className="small text-muted">"שיבוץ קרוב" כולל רק שיבוצים שאושרו דרך הפורטל. מי ששובץ/ה ישירות ביומן לא מסומן/ת כאן.</div>
    </div>
  );
}
