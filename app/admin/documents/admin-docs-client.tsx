"use client";

// 📄 08.12 (Tamuz): the office's side of worker documents.
//   🔎 לבדיקה — only files the automatic check refused twice and the worker insisted on. Recognised files are approved at once
//   (22.12 evening) and listed below as 🤖; the office can still open and refuse one (the worker gets one mail).
//   📁 (22.12) December forms: the old upload filed every 101 under the current year; the office says which year it is.
//   🆘 (22.12) who chose a file that was refused and sent nothing since, and why.
//   ✅ (23.12) next to every worker: all done, or what is still missing. One approved document is not "finished".
//   🪪 (23.12) an ID card whose number was not read: the office compares it with the number in the profile.
//   📧 (23.12) one personal reminder to everyone who still has something to do (reminders.tsx).
//   👤 (29.12) a click on a name opens the worker's card: all files, upload for them, answers (worker-card.tsx). /admin/documents?worker=<id>
//   📅 שנה — who has a 101 for the year (+ ID + discharge), active workers first; copy the missing list for WhatsApp.
import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  docsDecideAction, docsExtraAction, docsFormYearAction, docsQueueAction, docsUrlAction, docsYearAction, KIND_LABEL, STATUS_LABEL,
  type DocsExtra, type DocStatus, type QueueDoc, type YearRow,
} from "@/lib/docs/actions";
import Reminders from "./reminders";
import WorkerCardView from "./worker-card";
import { docsMissing, docsNone, taxLater } from "@/lib/docs/missing";

const fmt = (iso: string) => new Date(iso).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
/** an ID card, but the number was not read ("לא נקרא"): approved by itself until 23.12, waits for the office since then */
const noNumber = (d: QueueDoc) => d.kind === "id_card" && !d.reviewed_at && /לא נקרא/.test(d.auto_note ?? "");
const REASONS = ["מספר הת״ז בצילום לא תואם לפרופיל", "הקובץ הוא לא טופס 101", "הטופס לא חתום", "חסרים סעיפים בטופס", "טופס של שנה אחרת", "התמונה לא ברורה", "חסר ספח", "זה לא המסמך הנכון"];
type Show = "all" | "part" | "none" | "done";
/** the line that answers "can this worker be assigned?" */
function Ready({ miss, year, later }: { miss: string[]; year: number; later?: string | null }) {
  const tax = later ? `אישור תיאום מס עד ${later}` : "";
  if (tax) return miss.length
    ? <span className="small fw-semibold text-danger">חסר: {miss.join(", ")} <span className="text-muted fw-normal">· בהמשך: {tax}</span></span>
    : <span className="small fw-semibold text-success">✅ אפשר לשבץ <span className="text-muted fw-normal">· בהמשך: {tax}</span></span>;
  return miss.length
    ? <span className="small fw-semibold text-danger">חסר: {miss.join(", ")}</span>
    : <span className="small fw-semibold text-success">✅ הכול הושלם{year >= 2027 ? ", אפשר לשבץ" : ""}</span>;
}
const chip = (s: DocStatus | null) =>
  s === "approved" ? "✅" : s === "pending" ? "⏳" : s === "unverified" ? "🟠" : s === "legacy" ? "📁" : s === "rejected" ? "❌" : "⛔";

export default function AdminDocsClient() {
  const now = new Date();
  const years = now.getMonth() === 11 ? [now.getFullYear() + 1, now.getFullYear()] : [now.getFullYear()];
  const [tab, setTab] = useState<"queue" | "year" | "remind">("queue");
  const [queue, setQueue] = useState<QueueDoc[] | null>(null);
  const [extra, setExtra] = useState<DocsExtra>({ old: [], tries: [] });
  const [year, setYear] = useState(years[0]);
  const [rows, setRows] = useState<YearRow[] | null>(null);
  const [next, setNext] = useState<YearRow[] | null>(null); // everybody's state for the year that is being collected now
  const [show, setShow] = useState<Show>("all");
  const [activeOnly, setActiveOnly] = useState(true);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState(""); // an automatically approved file the office wants to refuse
  const [reason, setReason] = useState<Record<string, string>>({});

  const [card, setCard] = useState(""); // the worker whose card is open
  const nameLink = (id: string, name: string) => (
    <button type="button" className="btn btn-link p-0 fw-semibold align-baseline text-end" title="כל המסמכים של העובד/ת" onClick={() => { setCard(id); setErr(""); setMsg(""); window.scrollTo(0, 0); }}>{name || "ללא שם"}</button>
  );
  const closeCard = () => { setCard(""); window.history.replaceState(null, "", window.location.pathname); loadQueue(); if (tab === "year") loadYear(year); };
  useEffect(() => { const w = new URLSearchParams(window.location.search).get("worker"); if (w && /^[0-9a-f-]{36}$/.test(w)) setCard(w); }, []);

  const loadQueue = async () => {
    try { setQueue(await docsQueueAction()); } catch (e: any) { setErr(e.message); setQueue([]); }
    try { setExtra(await docsExtraAction()); } catch (e: any) { setErr(e.message); }
  };
  const loadNext = async () => { try { setNext(await docsYearAction(years[0])); } catch { /* the lists work without it */ } };
  const loadYear = async (y: number) => {
    setRows(null);
    try { setRows(await docsYearAction(y)); } catch (e: any) { setErr(e.message); setRows([]); }
  };
  useEffect(() => { loadQueue(); }, []);
  useEffect(() => { if (queue) loadNext(); }, [queue]); // again after every decision
  useEffect(() => { if (tab === "year") loadYear(year); }, [tab, year]);

  const pending = (queue ?? []).filter((d) => d.status === "pending" || d.status === "unverified" || noNumber(d));
  const recent = (queue ?? []).filter((d) => d.status !== "pending" && d.status !== "unverified" && !noNumber(d));

  const open = async (d: QueueDoc) => {
    const w = window.open("", "_blank"); // opened now, or the browser blocks the pop-up after the await
    try { const url = await docsUrlAction(d.id); if (w) w.location.href = url; else window.location.href = url; }
    catch (e: any) { w?.close(); setErr(e.message); }
  };
  const decide = async (d: QueueDoc, approve: boolean) => {
    const why = (reason[d.id] || "").trim();
    if (!approve && why.length < 2) { setErr("לדחייה צריך לבחור או לכתוב סיבה (העובד/ת יקבל/תקבל אותה במייל)."); return; }
    setBusy(true); setErr(""); setMsg("");
    try {
      setQueue(await docsDecideAction(d.id, approve, why));
      setMsg(approve ? `✅ אושר: ${d.full_name} · ${KIND_LABEL[d.kind]}` : `❌ נדחה ונשלח מייל: ${d.full_name}`);
    } catch (e: any) { setErr(e.message); loadQueue(); } finally { setBusy(false); }
  };

  const setFormYear = async (d: QueueDoc, y: number) => {
    setBusy(true); setErr(""); setMsg("");
    try {
      await docsFormYearAction(d.id, y);
      setMsg(`✅ ${d.full_name}: טופס 101 אושר לשנת ${y}`);
    } catch (e: any) { setErr(e.message); } finally { await loadQueue(); setBusy(false); }
  };

  const cutoff = useMemo(() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10); }, []);
  const base = useMemo(() => (rows ?? []).map((r) => ({ ...r, miss: docsMissing(r, year), later: taxLater(r, year), none: docsNone(r) }))
    // a search looks at everybody; a new worker who already sent something is shown even without a shift
    .filter((r) => q.trim() ? (r.full_name || "").includes(q.trim()) || String(r.employee_number ?? "").includes(q.trim())
      : !activeOnly || (r.last_shift && r.last_shift >= cutoff) || (r.form101 && r.form101 !== "legacy") || r.id_card),
  [rows, activeOnly, q, cutoff, year]);
  const state = (r: (typeof base)[number]): Show => (!r.miss.length && !r.later ? "done" : r.none ? "none" : "part");
  const num = (s: Show) => base.filter((r) => s === "all" || state(r) === s).length;
  const rank: Record<Show, number> = { part: 0, none: 1, done: 2, all: 3 };
  const view = base.filter((r) => show === "all" || state(r) === show)
    .sort((a, b) => rank[state(a)] - rank[state(b)] || (a.full_name || "").localeCompare(b.full_name || "", "he"));
  const open101 = view.filter((r) => r.miss.length || r.later);
  const missOf = (id: string) => { const r = next?.find((x) => x.user_id === id); return r ? docsMissing(r, years[0]) : null; };
  const laterOf = (id: string) => { const r = next?.find((x) => x.user_id === id); return r ? taxLater(r, years[0]) : null; };
  const copyMissing = async () => {
    const txt = open101.map((r) => `${r.full_name}${r.phone ? " " + r.phone : ""} · חסר: ${[...r.miss, ...(r.later ? [`אישור תיאום מס (עד ${r.later})`] : [])].join(", ")}`).join("\n");
    try { await navigator.clipboard.writeText(txt); setMsg(`📋 הועתקו ${open101.length} שמות, טלפונים ומה חסר לכל אחד/ת`); } catch { setErr("ההעתקה נכשלה"); }
  };

  if (card) return <div className="container py-4" dir="rtl" style={{ maxWidth: 760 }}><WorkerCardView key={card} userId={card} onBack={closeCard} /></div>;

  return (
    <div className="container py-4" dir="rtl" style={{ maxWidth: 1000 }}>
      <h2 className="mb-1">📄 מסמכי עובדים</h2>
      <p className="text-muted mb-3">טופס 101 (הטופס הרשמי, חתום) לכל שנה · צילום תעודת זהות · תיאום מס ותעודת שחרור למי שצריך. קובץ תקין מאושר אוטומטית, וכאן מופיעים רק החריגים. <b>לחיצה על שם פותחת את כל המסמכים של העובד/ת</b>, כולל העלאה בשמו/ה.</p>
      <div className="d-flex gap-2 mb-3">
        <Button variant={tab === "queue" ? "default" : "outline"} onClick={() => setTab("queue")}>🔎 לבדיקה ({pending.length})</Button>
        <Button variant={tab === "year" ? "default" : "outline"} onClick={() => setTab("year")}>📅 מצב לפי שנה</Button>
        <Button variant={tab === "remind" ? "default" : "outline"} onClick={() => setTab("remind")}>📧 תזכורות</Button>
      </div>
      {err ? <div className="alert alert-danger">{err}</div> : null}
      {msg ? <div className="alert alert-success">{msg}</div> : null}

      {tab === "remind" ? <Reminders rows={next} year={years[0]} /> : tab === "queue" ? (
        <>
          {queue === null ? "טוען…" : pending.length === 0 ? <div className="alert alert-light">אין חריגים לבדיקה 👌</div> : null}
          {pending.map((d) => (
            <Card key={d.id} className="p-3 mb-2">
              <div className="d-flex justify-content-between flex-wrap gap-2">
                <div>
                  <div className="fw-semibold">{nameLink(d.user_id, d.full_name)} {d.employee_number ? <span className="text-muted">#{d.employee_number}</span> : null}</div>
                  <div>{KIND_LABEL[d.kind]}{d.tax_year ? ` לשנת ${d.tax_year}` : ""} {d.kind === "discharge" ? "🎖️" : ""}</div>
                  <div className="small text-muted">הועלה {fmt(d.created_at)}{d.id_number ? ` · ת״ז ${d.id_number}` : ""}</div>
                  {noNumber(d)
                    ? <div className="small fw-semibold text-danger">🪪 מספר הזהות לא נקרא בצילום. לפתוח ולוודא שכתוב בו <span dir="ltr">{d.id_number || "(אין מספר בפרופיל)"}</span>.{" "}
                        {d.status === "approved" ? "התעודה כבר אושרה אוטומטית ונחשבת, עד שתחליטו." : "עד האישור כאן אי אפשר לשבץ."}</div>
                    : d.status === "unverified"
                    ? <div className="small fw-semibold text-danger">🟠 לא זוהה אוטומטית, והעובד/ת ביקש/ה שתבדקו: {d.auto_note} עד האישור כאן אי אפשר לשבץ.</div>
                    : d.auto_note ? <div className="small text-success">🤖 {d.auto_note}</div> : null}
                  {missOf(d.user_id) ? <div className="small">שנת {years[0]}: <Ready miss={missOf(d.user_id)!} later={laterOf(d.user_id)} year={years[0]} /></div> : null}
                </div>
                <div className="d-flex flex-wrap gap-2 align-items-start">
                  <Button variant="outline" onClick={() => open(d)}>👁️ פתיחת הקובץ</Button>
                  <Button disabled={busy} onClick={() => decide(d, true)}>{noNumber(d) ? "✅ המספר תואם, לאשר" : "✅ אישור"}</Button>
                  {d.kind === "form101" ? years.filter((y) => y !== d.tax_year).map((y) => (
                    <Button key={y} variant="outline" disabled={busy} onClick={() => setFormYear(d, y)}>זה טופס {y}, לאשר לשנת {y}</Button>
                  )) : null}
                </div>
              </div>
              <div className="mt-2 d-flex flex-wrap gap-1">
                {REASONS.map((r) => (
                  <button key={r} type="button" className={"btn btn-sm " + (reason[d.id] === r ? "btn-danger" : "btn-outline-secondary")}
                    onClick={() => setReason((x) => ({ ...x, [d.id]: r }))}>{r}</button>
                ))}
              </div>
              <div className="mt-2 d-flex gap-2">
                <Input placeholder="סיבת דחייה (נשלחת לעובד/ת במייל)" value={reason[d.id] || ""}
                  onChange={(e) => setReason((x) => ({ ...x, [d.id]: e.target.value }))} />
                <Button variant="destructive" disabled={busy} onClick={() => decide(d, false)}>❌ דחייה</Button>
              </div>
            </Card>
          ))}
          {extra.old.length ? (
            <>
              <h5 className="mt-4 mb-1">📁 טפסי 101 מדצמבר: של איזו שנה? ({extra.old.length})</h5>
              <p className="small text-muted mb-2">הטפסים האלה הועלו לפני 22.12 ונרשמו אוטומטית לשנה שבה הועלו. לפתוח כל טופס, לראות איזו שנת מס כתובה בו, וללחוץ על השנה הנכונה. הלחיצה גם מאשרת את הטופס.</p>
              {extra.old.map((d) => (
                <Card key={d.id} className="p-3 mb-2">
                  <div className="d-flex justify-content-between flex-wrap gap-2">
                    <div>
                      <div className="fw-semibold">{nameLink(d.user_id, d.full_name)} {d.employee_number ? <span className="text-muted">#{d.employee_number}</span> : null}</div>
                      <div className="small text-muted">הועלה {fmt(d.created_at)} · רשום לשנת {d.tax_year}{d.id_number ? ` · ת״ז ${d.id_number}` : ""}</div>
                    </div>
                    <div className="d-flex flex-wrap gap-2 align-items-start">
                      <Button variant="outline" onClick={() => open(d)}>👁️ פתיחת הקובץ</Button>
                      {[d.tax_year! + 1, d.tax_year!].map((y) => (
                        <Button key={y} variant="outline" disabled={busy} onClick={() => setFormYear(d, y)}>זה טופס {y}</Button>
                      ))}
                    </div>
                  </div>
                </Card>
              ))}
            </>
          ) : null}
          {extra.tries.length ? (
            <>
              <h5 className="mt-4 mb-1">🆘 ניסו להעלות ונתקעו ({extra.tries.length})</h5>
              <p className="small text-muted mb-2">הקובץ לא התקבל בבדיקה האוטומטית, ומאז לא נשלח קובץ אחר. הקובץ עצמו לא נשמר, רק הסיבה.</p>
              {extra.tries.map((t) => (
                <div key={t.id} className="border-bottom py-2">
                  <div><b>{t.full_name}</b> · {KIND_LABEL[t.kind]}{t.tax_year ? ` ${t.tax_year}` : ""}{t.phone ? <> · <a href={`tel:${t.phone}`} dir="ltr">{t.phone}</a></> : null}</div>
                  <div className="small text-danger">{t.reason}</div>
                  <div className="small text-muted">{fmt(t.created_at)}{t.times > 1 ? ` · ${t.times} ניסיונות` : ""}</div>
                </div>
              ))}
            </>
          ) : null}
          {recent.length ? (
            <>
              <h6 className="mt-4 text-muted">טופלו ב-7 הימים האחרונים</h6>
              {recent.map((d) => (
                <div key={d.id} className="small border-bottom py-2">
                  {d.status === "approved" && !d.reviewed_at ? "🤖 אושר אוטומטית" : STATUS_LABEL[d.status]} · {nameLink(d.user_id, d.full_name)} · {KIND_LABEL[d.kind]}{d.tax_year ? ` ${d.tax_year}` : ""}
                  {d.reason ? ` · ${d.reason}` : ""}{d.kind !== "id_card" && d.status === "approved" && !d.reviewed_at && /לא נקרא/.test(d.auto_note ?? "") ? " · ⚠️ מספר הת״ז לא נקרא" : ""} · {d.reviewed_by_name || ""} {fmt(d.reviewed_at || d.created_at)}
                  {d.status === "approved" ? <button type="button" className="btn btn-link btn-sm py-0" onClick={() => open(d)}>👁️ פתיחה</button> : null}
                  {d.status === "approved" && !d.reviewed_at ? <button type="button" className="btn btn-link btn-sm py-0 text-danger" onClick={() => setUndo(undo === d.id ? "" : d.id)}>לפסול</button> : null}
                  {missOf(d.user_id) ? <div>{d.full_name} · שנת {years[0]}: <Ready miss={missOf(d.user_id)!} later={laterOf(d.user_id)} year={years[0]} /></div> : null}
                  {undo === d.id && d.status === "approved" ? (
                    <div className="d-flex gap-2 my-1">
                      <Input placeholder="סיבת הפסילה (נשלחת לעובד/ת במייל)" value={reason[d.id] || ""} onChange={(e) => setReason((x) => ({ ...x, [d.id]: e.target.value }))} />
                      <Button size="sm" variant="destructive" disabled={busy} onClick={() => decide(d, false)}>❌ לפסול ולשלוח</Button>
                    </div>
                  ) : null}
                  {d.kind === "form101" && d.status === "approved" ? years.filter((y) => y !== d.tax_year).map((y) => (
                    <button key={y} type="button" className="btn btn-link btn-sm py-0" disabled={busy} onClick={() => setFormYear(d, y)}>↩️ שנה לא נכונה? להעביר ל-{y}</button>
                  )) : null}
                </div>
              ))}
            </>
          ) : null}
        </>
      ) : (
        <>
          <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
            {years.map((y) => (
              <Button key={y} size="sm" variant={year === y ? "default" : "outline"} onClick={() => setYear(y)}>101 לשנת {y}</Button>
            ))}
            <label className="small d-flex align-items-center gap-1 ms-2">
              <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> רק פעילים (משמרת ב-12 החודשים האחרונים)
            </label>
            <Input className="w-auto" placeholder="חיפוש שם / מספר עובד" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {rows === null ? "טוען…" : (
            <>
              <div className="mb-2 d-flex flex-wrap gap-2 align-items-center">
                {([["all", "כולם"], ["part", "🟠 חסר חלק"], ["none", "⛔ לא התחילו"], ["done", "✅ השלימו"]] as [Show, string][]).map(([k, t]) => (
                  <Button key={k} size="sm" variant={show === k ? "default" : "outline"} onClick={() => setShow(k)}>{t} ({num(k)})</Button>
                ))}
                {open101.length ? <Button size="sm" variant="outline" onClick={copyMissing}>📋 העתקת החסרים ({open101.length})</Button> : null}
              </div>
              <div className="table-responsive">
                <table className="table table-sm align-middle">
                  <thead><tr><th>שם</th><th>מצב</th><th>101 {year}</th><th>ת״ז</th><th>תיאום מס</th><th>חייל/ת משוחרר/ת</th><th>משמרת אחרונה</th></tr></thead>
                  <tbody>
                    {view.map((r) => (
                      <tr key={r.user_id}>
                        <td>{nameLink(r.user_id, r.full_name)} {r.employee_number ? <span className="small text-muted">#{r.employee_number}</span> : null}</td>
                        <td style={{ minWidth: 190 }}><Ready miss={r.miss} later={r.later} year={year} /></td>
                        <td>{chip(r.form101)}</td>
                        <td>{chip(r.id_card)}</td>
                        <td>{r.tax_need === null ? "—" : r.tax_need ? `כן ${chip(r.tax_coord)}` : "לא"}</td>
                        <td>{r.released_soldier === null ? "—" : r.released_soldier ? `כן ${chip(r.discharge)}` : "לא"}</td>
                        <td className="small text-muted">{r.last_shift ? r.last_shift.split("-").reverse().join(".") : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="small text-muted">✅ אושר · ⏳ ממתין לבדיקה · 🟠 לא זוהה, לא נספר עד אישור · 📁 קובץ ישן שלא נבדק · ❌ נדחה · ⛔ לא הועלה · — עוד לא ענה/תה</div>
            </>
          )}
        </>
      )}
    </div>
  );
}
