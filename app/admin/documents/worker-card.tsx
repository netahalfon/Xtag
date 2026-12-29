"use client";

// 👤 29.12 (Tamuz): one worker's documents in one place: what is missing, every file ever sent (open / approve / refuse / take off),
//   uploading for the worker (came by WhatsApp or on paper) and answering the two questions for them. Every office action keeps a name.
//   The same automatic check as the worker's own upload runs here. When it is not sure, the office looks at the file and decides.
import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { prepareAndCheck, type CheckResult } from "@/lib/docs/check";
import {
  docsCardAction, docsCardAnswerAction, docsCardRemoveAction, docsCardSubmitAction, docsDecideAction, docsFormYearAction, docsUrlAction,
  KIND_LABEL, STATUS_LABEL, type CardDoc, type DocKind, type WorkerCard,
} from "@/lib/docs/actions";

const fmt = (iso: string) => new Date(iso).toLocaleString("he-IL", { day: "numeric", month: "numeric", year: "2-digit", hour: "2-digit", minute: "2-digit" });
const ACCEPT = "image/*,application/pdf";
const what = (kind: string, year?: number | string | null) => (KIND_LABEL[kind as DocKind] ?? kind) + (year ? ` לשנת ${year}` : "");
const YESNO = (v: boolean | null) => (v === null ? "אין תשובה" : v ? "כן" : "לא");

function missLabel(k: string) {
  const [kind, y] = k.split(":");
  if (kind === "tax") return "תשובה על תיאום מס";
  if (kind === "soldier") return "תשובה אם חייל/ת משוחרר/ת";
  return what(kind, y);
}
function logLine(x: WorkerCard["log"][number]) {
  if (x.what === "tax") { const [y, v] = (x.detail ?? "").split(":"); return `תיאום מס לשנת ${y}: ${v === "yes" ? "צריך" : "לא צריך"}`; }
  if (x.what === "soldier") return `חייל/ת משוחרר/ת: ${x.detail === "yes" ? "כן" : "לא"}`;
  const [doc, ...why] = (x.detail ?? "").split(" · "), [kind, y] = doc.split(":");
  return `${x.what === "upload" ? "הועלה" : "הוסר"}: ${what(kind, y)}${why.length ? ` (${why.join(" · ")})` : ""}`;
}

type Doubt = { key: string; kind: DocKind; year: number | null; file: File; check: CheckResult };

export default function WorkerCardView({ userId, onBack }: { userId: string; onBack: () => void }) {
  const [c, setC] = useState<WorkerCard | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [step, setStep] = useState("");
  const [doubt, setDoubt] = useState<Doubt | null>(null);
  const [ask, setAsk] = useState<{ id: string; how: "reject" | "remove" } | null>(null);
  const [why, setWhy] = useState("");

  const run = async (key: string, f: () => Promise<WorkerCard | void>, ok = "") => {
    setBusy(key); setErr(""); setMsg("");
    try { const r = await f(); setC(r ?? (await docsCardAction(userId))); setMsg(ok); setAsk(null); setWhy(""); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(""); setStep(""); }
  };
  useEffect(() => { if (err) window.scrollTo({ top: 0, behavior: "smooth" }); }, [err]); // the message is at the top, the button may be far below
  useEffect(() => { run("load", async () => {}); }, [userId]);

  const open = async (d: CardDoc) => {
    const w = window.open("", "_blank"); // opened now, or the browser blocks the pop-up after the await
    try { const url = await docsUrlAction(d.id); if (w) w.location.href = url; else window.location.href = url; }
    catch (e: any) { w?.close(); setErr(e.message); }
  };
  const look = (f: File) => { const url = URL.createObjectURL(f); window.open(url, "_blank"); setTimeout(() => URL.revokeObjectURL(url), 60000); };

  const send = async (kind: DocKind, year: number | null, file: File, note: string) => {
    setStep("מעלה…");
    let bucket = "worker-docs", path = `${userId}/${kind}/${Date.now()}.pdf`;
    if (kind === "form101") {
      const n = new Date(), p2 = (x: number) => String(x).padStart(2, "0");
      bucket = "forms101"; path = `${year}/${c!.id_number}_${p2(n.getDate())}-${p2(n.getMonth() + 1)}-${n.getFullYear()}_${Date.now()}/form101.pdf`;
    }
    const { error } = await createClient().storage.from(bucket).upload(path, file, { upsert: false, contentType: "application/pdf" });
    if (error) throw new Error("ההעלאה נכשלה: " + error.message);
    const r = await docsCardSubmitAction(userId, kind, year, path, note);
    setDoubt(null);
    return r;
  };
  const pick = async (kind: DocKind, year: number | null, files: File[]) => {
    if (!files.length || !c) return;
    const key = kind + (year ?? "");
    setBusy(key); setStep("בודקים את הקובץ… (עד דקה)"); setErr(""); setMsg(""); setDoubt(null);
    try {
      const { file, check } = await prepareAndCheck(kind, files, { year, idNumber: c.id_number });
      // sent at once only when everything was read, the ID number included. Anything else: the office looks first
      if (check.ok && check.note.includes("כולל מספר ת״ז")) { setC(await send(kind, year, file, check.note)); setMsg(`✅ ${what(kind, year)} של ${c.full_name} הועלה ואושר.`); }
      else setDoubt({ key, kind, year, file, check });
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(""); setStep(""); }
  };

  if (!c) return <div>{err ? <><div className="alert alert-danger">{err}</div><Button variant="outline" onClick={onBack}>→ חזרה</Button></> : "טוען…"}</div>;

  const live = c.docs.filter((d) => d.status !== "replaced"), old = c.docs.filter((d) => d.status === "replaced");
  const latest = (kind: DocKind, year: number | null) => live.find((d) => d.kind === kind && (d.tax_year ?? null) === year) ?? null;
  const askBox = (d: CardDoc) => ask?.id !== d.id ? null : (
    <div className="mt-2 d-flex flex-wrap gap-2">
      <Input className="w-auto flex-grow-1" autoFocus value={why} onChange={(e) => setWhy(e.target.value)}
        placeholder={ask.how === "reject" ? "סיבת הדחייה (נשלחת לעובד/ת במייל)" : "למה להסיר? (לתיעוד, לא נשלח מייל)"} />
      <Button size="sm" variant="destructive" disabled={!!busy || why.trim().length < 2}
        onClick={() => ask.how === "reject"
          ? run(d.id, async () => { await docsDecideAction(d.id, false, why.trim()); }, c.email ? "❌ נדחה. מייל עם הסיבה יוצא לעובד/ת." : "❌ נדחה. אין לעובד/ת כתובת מייל, צריך להודיע בדרך אחרת.")
          : run(d.id, () => docsCardRemoveAction(userId, d.id, why.trim()), "הקובץ הוסר. הוא נשאר בהיסטוריה.")}>
        {ask.how === "reject" ? "לדחות ולשלוח מייל" : "להסיר"}
      </Button>
      <Button size="sm" variant="outline" onClick={() => { setAsk(null); setWhy(""); }}>ביטול</Button>
    </div>
  );
  const file = (d: CardDoc) => {
    const waiting = d.status === "pending" || d.status === "unverified" || d.status === "legacy", auto = d.status === "approved" && !d.reviewed_at;
    return (
      <div className="mt-2">
        <div className="small">
          <b>{auto ? "🤖 אושר אוטומטית" : STATUS_LABEL[d.status]}</b> · הועלה {fmt(d.created_at)}{d.uploaded_by_name ? ` ע״י ${d.uploaded_by_name} (משרד)` : ""}
          {d.reviewed_by_name && d.reviewed_by_name !== d.uploaded_by_name ? ` · טופל ע״י ${d.reviewed_by_name}` : ""}
        </div>
        {d.reason ? <div className={"small " + (d.status === "rejected" ? "text-danger" : "text-muted")}>{d.reason}</div> : null}
        {d.auto_note ? <div className="small text-muted">{d.auto_note.startsWith("המשרד") ? "" : "בדיקה אוטומטית: "}{d.auto_note}</div> : null}
        <div className="d-flex flex-wrap gap-2 mt-2">
          <Button size="sm" variant="outline" onClick={() => open(d)}>👁️ פתיחה</Button>
          {waiting ? <Button size="sm" disabled={!!busy} onClick={() => run(d.id, async () => {
            if (d.status === "legacy") await docsFormYearAction(d.id, d.tax_year!); else await docsDecideAction(d.id, true, "");
          }, `✅ ${what(d.kind, d.tax_year)} אושר.`)}>✅ אישור</Button> : null}
          {d.status === "pending" || d.status === "unverified" || auto ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setAsk({ id: d.id, how: "reject" }); setWhy(""); }}>❌ דחייה</Button> : null}
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => { setAsk({ id: d.id, how: "remove" }); setWhy(""); }}>🗑️ הסרה</Button>
        </div>
        {askBox(d)}
      </div>
    );
  };
  const doc = (kind: DocKind, year: number | null) => {
    const d = latest(kind, year), key = kind + (year ?? ""), noId = kind === "form101" && c.id_number.length !== 9, x = doubt?.key === key ? doubt : null;
    const other = x?.kind === "form101" ? x.check.years?.find((y) => y !== year && c.years.includes(y)) : undefined;
    const must = c.missing.includes(kind + (year ? ":" + year : ""));
    return (
      <Card key={key} className="p-3 mb-2">
        <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
          <div className="fw-semibold">{what(kind, year)}{!d ? <span className={"small fw-normal " + (must ? "text-danger" : "text-muted")}> · {must ? "⛔ חסר" : "לא הועלה"}</span> : null}</div>
          <FilePick label={d ? "📤 החלפת הקובץ" : "📤 העלאה בשם העובד/ת"} step={busy === key ? step : ""} off={!!busy || noId} onPick={(f) => pick(kind, year, f)} />
        </div>
        {noId ? <div className="small text-danger">בפרופיל חסר מספר ת״ז תקין (9 ספרות), ובלעדיו אי אפשר להעלות טופס 101. להשלים במסך <a href="/admin/all-workers">״כל העובדים״</a>.</div> : null}
        {x ? (
          <div className="alert alert-warning mt-2 mb-0" role="alert">
            <div className="fw-semibold">🟠 הקובץ עוד לא נשמר. {x.check.reason || x.check.note}</div>
            <div className="small my-2">לפתוח את הקובץ ולוודא: זה {what(kind, year)} של <b>{c.full_name}</b>{c.id_number ? <>, ת״ז <span dir="ltr">{c.id_number}</span></> : null}.</div>
            <div className="d-flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => look(x.file)}>👁️ לראות את הקובץ</Button>
              {other ? <Button size="sm" disabled={!!busy} onClick={() => run(key, () => send(kind, other, x.file, `המשרד העלה ואישר. ${x.check.note || ""}`), `✅ ${what(kind, other)} הועלה ואושר.`)}>זה טופס {other}, לשמור לשנת {other}</Button> : null}
              <Button size="sm" variant={other ? "outline" : "default"} disabled={!!busy} onClick={() => run(key, () => send(kind, year, x.file, `המשרד בדק ואישר. הבדיקה האוטומטית: ${x.check.reason || x.check.note}`), `✅ ${what(kind, year)} הועלה ואושר.`)}>{other ? `זה כן טופס ${year}, לשמור ולאשר` : "בדקתי, לשמור ולאשר"}</Button>
              <Button size="sm" variant="ghost" onClick={() => setDoubt(null)}>ביטול</Button>
            </div>
          </div>
        ) : null}
        {d ? file(d) : null}
      </Card>
    );
  };
  const question = (key: "tax" | "soldier", title: string, v: boolean | null) => (
    <Card className="p-3 mb-2">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
        <div><span className="fw-semibold">{title}</span> <span className={"small " + (v === null ? "text-danger" : "text-muted")}>· {YESNO(v)}</span></div>
        <div className="d-flex gap-2">
          {[true, false].map((x) => (
            <Button key={String(x)} size="sm" variant={v === x ? "default" : "outline"} disabled={!!busy || v === x} aria-pressed={v === x}
              onClick={() => run(key, () => docsCardAnswerAction(userId, key, x), "✅ התשובה נשמרה.")}>{x ? "כן" : "לא"}</Button>
          ))}
        </div>
      </div>
    </Card>
  );

  return (
    <div>
      <div className="d-flex align-items-center gap-2 mb-2"><Button variant="outline" size="sm" onClick={onBack}>→ חזרה לרשימה</Button></div>
      <h3 className="mb-1">👤 {c.full_name} {c.employee_number ? <span className="text-muted fs-6">#{c.employee_number}</span> : null}</h3>
      <div className="small text-muted mb-2 d-flex flex-wrap gap-3">
        {c.phone ? <a href={`tel:${c.phone}`} dir="ltr">{c.phone}</a> : null}{c.email ? <span dir="ltr">{c.email}</span> : null}{c.id_number ? <span>ת״ז <span dir="ltr">{c.id_number}</span></span> : null}
      </div>
      {c.exempt ? <div className="alert alert-success">✅ פטור/ה ממסמכים, אפשר לשבץ.</div>
        : c.blocked ? <div className="alert alert-danger">⛔ אי אפשר לשבץ לאירועים של {c.tax_year}. חסר: {c.missing.map(missLabel).join(", ")}</div>
        : c.missing.length ? <div className="alert alert-success">✅ אפשר לשבץ. בהמשך: {c.missing.map(missLabel).join(", ")}</div>
        : <div className="alert alert-success">✅ הכול הושלם, אפשר לשבץ.</div>}
      {err ? <div className="alert alert-danger" role="alert">{err}</div> : null}
      {msg ? <div className="alert alert-info" role="status">{msg}</div> : null}

      {c.years.map((y) => doc("form101", y))}
      {doc("id_card", null)}
      {question("tax", `צריך/ה תיאום מס לשנת ${c.tax_year}?`, c.tax_need)}
      {c.tax_need || latest("tax_coord", c.tax_year) ? doc("tax_coord", c.tax_year) : null}
      {question("soldier", "חייל/ת משוחרר/ת?", c.released_soldier)}
      {c.released_soldier || latest("discharge", null) ? doc("discharge", null) : null}

      {(() => {
        const shown = new Set([...c.years.map((y) => latest("form101", y)?.id), latest("id_card", null)?.id, latest("tax_coord", c.tax_year)?.id, latest("discharge", null)?.id]);
        const rest = [...live.filter((d) => !shown.has(d.id)), ...old].sort((a, b) => b.created_at.localeCompare(a.created_at));
        return rest.length ? (
          <details className="mt-3"><summary className="fw-semibold">📁 קבצים קודמים ({rest.length})</summary>
            {rest.map((d) => (
              <div key={d.id} className="small border-bottom py-2">
                {what(d.kind, d.tax_year)} · {STATUS_LABEL[d.status]} · {fmt(d.created_at)}{d.uploaded_by_name ? ` · ${d.uploaded_by_name} (משרד)` : ""}{d.reason ? ` · ${d.reason}` : ""}
                <button type="button" className="btn btn-link btn-sm py-0" onClick={() => open(d)}>👁️ פתיחה</button>
              </div>
            ))}
          </details>
        ) : null;
      })()}
      {c.log.length ? (
        <details className="mt-3"><summary className="fw-semibold">🖊️ מה המשרד עשה כאן ({c.log.length})</summary>
          {c.log.map((x) => <div key={x.id} className="small border-bottom py-1">{fmt(x.at)} · {x.by_name || "לא ידוע"} · {logLine(x)}</div>)}
        </details>
      ) : null}
    </div>
  );
}

function FilePick({ label, step, off, onPick }: { label: string; step: string; off: boolean; onPick: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={ACCEPT} multiple className="d-none" aria-label={label} onChange={(e) => { onPick(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      <Button type="button" size="sm" variant="outline" disabled={off} onClick={() => ref.current?.click()}>{step || label}</Button>
    </>
  );
}
