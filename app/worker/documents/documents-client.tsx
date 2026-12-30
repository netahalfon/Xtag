"use client";

// 📄 08.12 (Tamuz): the worker's documents. Form 101 = the OFFICIAL form (we may not run our own digital 101 without
// Tax Authority approval): download → fill + sign → upload PDF. ID photo once; discharge certificate for released soldiers.
// 22.12 (Tamuz): every file becomes one PDF and is checked in the browser (lib/docs/check.ts): is it really that document?
// Not recognised → choose another file, or send it to the office; until they approve it does not count.
// Every file waits for the office's review; a rejected file shows the reason and asks for a new upload.
import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import {
  docsLogTryAction, docsSetSoldierAction, docsSetTaxCoordAction, docsStatusAction, docsSubmitAction, FORM101_URL, KIND_LABEL, STATUS_LABEL,
  type DocKind, type DocsStatus, type MyDoc,
} from "@/lib/docs/actions";
import { ONE_PAGE, prepareAndCheck, type CheckResult } from "@/lib/docs/check";

const ACCEPT = "image/*,application/pdf";
type Doubt = { key: string; kind: DocKind; year: number | null; file: File; check: CheckResult };

const day = (iso: string) => iso.split("-").reverse().map(Number).join(".");
const fmt = (iso: string) => new Date(iso).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit" });

function latest(docs: MyDoc[], kind: DocKind, year: number | null): MyDoc | null {
  return docs.find((d) => d.kind === kind && (d.tax_year ?? null) === year) ?? null; // docs come newest first
}

/** may still be replaced by the worker: everything the office itself did not approve */
const open = (d: MyDoc) => d.status !== "approved" || !d.reviewed_at;

/** optional: nothing is asked of this person now (for example exempt by the office), but a file may still be sent (31.12) */
function StatusLine({ doc, optional }: { doc: MyDoc | null; optional?: boolean }) {
  if (!doc) return optional ? <div className="text-muted">לא חובה, אפשר להעלות</div> : <div className="text-danger fw-semibold">⛔ עוד לא הועלה</div>;
  return (
    <div>
      <span className={doc.status === "rejected" ? "text-danger fw-semibold" : doc.status === "approved" ? "text-success fw-semibold" : "fw-semibold"}>
        {STATUS_LABEL[doc.status]}
      </span>
      <span className="text-muted small"> · הועלה {fmt(doc.created_at)}</span>
      {doc.status === "rejected" && doc.reason ? <div className="text-danger small mt-1">סיבה: {doc.reason}. צריך להעלות קובץ חדש.</div> : null}
    </div>
  );
}

export default function DocumentsClient({ userId, idNumber, name }: { userId: string; idNumber: string; name: string }) {
  const [st, setSt] = useState<DocsStatus | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState("");
  const [doubt, setDoubt] = useState<Doubt | null>(null);
  const [refused, setRefused] = useState<Record<string, number>>({}); // how many times this document was refused in this visit

  const [held, setHeld] = useState<{ key: string; files: File[] } | null>(null); // 27.12: page 1 of a 101, waiting for page 2

  const load = async () => {
    setErr("");
    try { setSt(await docsStatusAction()); } catch (e: any) { setErr(e.message); }
  };
  useEffect(() => { load(); }, []);

  const pick = async (kind: DocKind, year: number | null, files: File[]) => {
    if (!files.length) return;
    const key = kind + (year ?? "");
    // 27.12: a 101 has two pages, and a phone camera gives one photo at a time: keep the first and ask for the second
    if (kind === "form101") {
      const pdf = files.some((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
      if (held?.key === key) files = [...held.files, ...files];
      if (files.length < 2 && !pdf) { setHeld({ key, files }); setErr(""); setMsg(""); setDoubt(null); return; }
    }
    setHeld(null);
    setBusy(key); setStep("בודקים את הקובץ… (עד דקה)"); setErr(""); setMsg(""); setDoubt(null);
    try {
      if (kind === "form101" && idNumber.length !== 9) throw new Error("חסר מספר תעודת זהות בפרופיל. לעדכן בפרופיל ואז להעלות.");
      const { file, check } = await prepareAndCheck(kind, files, { year, idNumber });
      // 27.12: a good form for the other open year, dropped in the wrong card: file it where it belongs instead of refusing it
      const other = kind === "form101" && !check.ok && !check.office ? check.years?.find((y) => y !== year && (y === st?.year || y === st?.renew_year)) : undefined;
      if (other) {
        const again = await prepareAndCheck(kind, files, { year: other, idNumber });
        if (again.check.ok || again.check.office) { await send(kind, other, again.file, again.check); return; }
      }
      // 23.12: an ID card whose number was not read goes to the office at once. The worker did nothing wrong and is not refused
      if (check.ok || check.office) await send(kind, year, file, check);
      else if (kind === "form101" && files.length === 1 && check.reason.startsWith(ONE_PAGE)) setHeld({ key, files }); // 31.12: a PDF of page 1 only: keep it and ask for page 2
      else { setDoubt({ key, kind, year, file, check }); setRefused((x) => ({ ...x, [key]: (x[key] ?? 0) + 1 })); logTry(kind, year, check.reason); }
    } catch (e: any) { setErr(e.message); logTry(kind, year, e.message); window.scrollTo({ top: 0, behavior: "smooth" }); }
    finally { setBusy(null); setStep(""); }
  };
  // 22.12: the office sees who got stuck and why; a failed report never bothers the worker
  const logTry = (kind: DocKind, year: number | null, reason: string) => { docsLogTryAction(kind, year, reason).catch(() => {}); };
  const send = async (kind: DocKind, year: number | null, file: File, check: CheckResult) => {
    setStep("מעלה…");
    let bucket = "worker-docs", path = `${userId}/${kind}/${Date.now()}.pdf`;
    if (kind === "form101") {
      const n = new Date();
      const dmy = `${String(n.getDate()).padStart(2, "0")}-${String(n.getMonth() + 1).padStart(2, "0")}-${n.getFullYear()}`;
      bucket = "forms101"; path = `${year}/${idNumber}_${dmy}_${Date.now()}/form101.pdf`;
    }
    const { error } = await createClient().storage.from(bucket).upload(path, file, { upsert: false, contentType: "application/pdf" });
    if (error) throw new Error("ההעלאה נכשלה: " + error.message);
    setSt(await docsSubmitAction(kind, year, path, check.ok, check.note));
    setDoubt(null);
    const what = `${KIND_LABEL[kind]}${year ? " " + year : ""}`;
    setMsg(check.office ? `✅ ${what} התקבל, ואפשר להמשיך. המשרד יעבור עליו, ואם יהיה צורך בתיקון יישלח מייל.`
      : check.ok ? `✅ ${what} נבדק ואושר.` : `🟠 ${what} נשלח למשרד. הוא ייחשב רק אחרי שהמשרד יאשר אותו.`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const sendAnyway = async () => {
    if (!doubt) return;
    setBusy(doubt.key); setErr(""); setMsg("");
    try { await send(doubt.kind, doubt.year, doubt.file, doubt.check); } catch (e: any) { setErr(e.message); logTry(doubt.kind, doubt.year, e.message); }
    finally { setBusy(null); setStep(""); }
  };
  const doubtBox = (key: string) => doubt?.key !== key ? null : (
    <div className="alert alert-warning mt-2 mb-0">
      <div className="fw-semibold">❌ הקובץ לא התקבל ולא הועלה. {doubt.check.reason}</div>
      <div className="small mt-2">לתקן ולבחור קובץ בכפתור למעלה. קובץ תקין מאושר מיד.</div>
      {(refused[key] ?? 0) >= 1 ? (
        <>
          <div className="small my-2">זה באמת המסמך הנכון? אפשר לשלוח אותו לבדיקת המשרד, והוא ייחשב רק אחרי שיאשרו אותו.</div>
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={sendAnyway}>{busy === key ? "שולח…" : "זה המסמך הנכון, לשלוח למשרד"}</Button>
        </>
      ) : null}
    </div>
  );

  const heldBox = (key: string) => held?.key !== key ? null : (
    <div className="alert alert-info small mt-2 mb-0" role="status">
      <b>✅ עמוד 1 נשמר.</b> עכשיו להוסיף את עמוד 2, באותו כפתור.{" "}
      <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setHeld(null)}>להתחיל מחדש</button>
    </div>
  );
  const formLabel = (key: string, label: string) => (held?.key === key ? "📷 הוספת עמוד 2" : label);

  const setTax = async (v: boolean) => {
    setBusy("tax"); setErr("");
    try { setSt(await docsSetTaxCoordAction(v)); } catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };
  const setSoldier = async (v: boolean) => {
    setBusy("soldier"); setErr("");
    try { setSt(await docsSetSoldierAction(v)); } catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };

  if (!st) return <div className="container py-4" dir="rtl">{err ? <div className="alert alert-danger">{err}</div> : "טוען…"}</div>;

  const years = [st.year, ...(st.renew_year ? [st.renew_year] : [])];
  const done = st.missing.length === 0;

  return (
    <div className="container py-4" dir="rtl" style={{ maxWidth: 720 }}>
      <h2 className="mb-1">📄 המסמכים שלי</h2>
      <p className="text-muted mb-3">{name ? `${name}, ` : ""}כל קובץ נבדק אוטומטית לפני ההעלאה: תקין מאושר מיד, ואם משהו לא תקין כתוב מה לתקן.</p>

      {st.blocked ? (
        <div className="alert alert-danger">⛔ חסרים מסמכים לשנת {st.tax_year}. בלעדיהם אי אפשר לבקש שיבוץ או להשתבץ לאירועים מ-{st.enforce_from.split("-").reverse().map(Number).join(".")}. קובץ תקין מאושר מיד.</div>
      ) : done ? (
        <div className="alert alert-success">✅ לא חסר שום מסמך. תודה!</div>
      ) : st.tax_due && st.missing.length === 1 ? (
        <div className="alert alert-success">✅ אפשר להשתבץ. נשאר רק אישור תיאום מס לשנת {st.tax_year}, עד {day(st.tax_due)}.</div>
      ) : (
        <div className="alert alert-warning">⚠️ חסר טופס 101 לשנת {st.year}. להשלים כאן.</div>
      )}
      {err ? <div className="alert alert-danger">{err}</div> : null}
      {msg ? <div className="alert alert-success">{msg}</div> : null}

      {years.map((y) => {
        const d = latest(st.docs, "form101", y);
        const needs = st.missing.includes(`form101:${y}`);
        if (y < st.tax_year && !needs && !d) return null; // no work this year (SQL 045): only next year's form is needed
        return (
          <Card key={y} className="p-3 mb-3">
            <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
              <h5 className="mb-1">🧾 טופס 101 לשנת {y}{y === st.renew_year ? " (חידוש שנתי)" : ""}</h5>
              <StatusLine doc={d} optional={!needs} />
            </div>
            {needs || !d || d.status === "rejected" ? (
              <>
                <ol className="small mt-2 mb-2">
                  <li>להוריד את הטופס הרשמי מאתר רשות המסים: <a href={FORM101_URL} target="_blank" rel="noreferrer">טופס 101 ↗</a></li>
                  <li>למלא <b>את כל הסעיפים</b> (כולל ילדים, הכנסות אחרות ונקודות זיכוי) ולחתום.</li>
                  <li>להעלות כאן: קובץ PDF אחד, או צילום ברור של שני העמודים, אחד אחרי השני או יחד.</li>
                </ol>
                <FilePick accept={ACCEPT} label={formLabel("form101" + y, `📤 העלאת טופס 101 לשנת ${y} `)} busy={busy === "form101" + y} step={step} off={busy !== null}
                  onPick={(f) => pick("form101", y, f)} />{heldBox("form101" + y)}{doubtBox("form101" + y)}
                <div className="small text-muted mt-1">הטופס מתחלף כל שנה: ב-1 בינואר צריך למלא טופס חדש לשנה החדשה.</div>
              </>
            ) : d && open(d) ? (
              <><FilePick accept={ACCEPT} label={formLabel("form101" + y, "📤 להחליף קובץ")} small busy={busy === "form101" + y} step={step} off={busy !== null} onPick={(f) => pick("form101", y, f)} />{heldBox("form101" + y)}{doubtBox("form101" + y)}</>
            ) : null}
          </Card>
        );
      })}

      {(() => {
        const d = latest(st.docs, "id_card", null);
        const needs = st.missing.includes("id_card");
        return (
          <Card className="p-3 mb-3">
            <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
              <h5 className="mb-1">🪪 צילום תעודת זהות</h5>
              <StatusLine doc={d} optional={!needs} />
            </div>
            {needs || !d || open(d) ? (
              <>
                <div className="small mt-2 mb-2">צילום ברור של תעודת הזהות (שני הצדדים בתעודה חכמה), כולל <b>הספח</b>. אפשר לבחור כמה תמונות וקובצי PDF יחד.</div>
                <FilePick accept={ACCEPT} label="📷 העלאת צילום תעודת זהות" busy={busy === "id_card"} step={step} off={busy !== null}
                  small={!needs} onPick={(f) => pick("id_card", null, f)} />{doubtBox("id_card")}
              </>
            ) : null}
          </Card>
        );
      })()}

      {(() => {
        const d = latest(st.docs, "tax_coord", st.tax_year);
        return (
          <Card className="p-3 mb-3">
            <h5 className="mb-2">🧮 צריך תיאום מס לשנת {st.tax_year}?</h5>
            <div className="small text-muted mb-2">מי שיש לו/לה עוד מקום עבודה או הכנסה נוספת צריך/ה בדרך כלל אישור תיאום מס מרשות המסים.</div>
            <div className="d-flex gap-2 mb-2">
              <Button variant={st.tax_coord === true ? "default" : "outline"} disabled={busy === "tax"} onClick={() => setTax(true)}>כן</Button>
              <Button variant={st.tax_coord === false ? "default" : "outline"} disabled={busy === "tax"} onClick={() => setTax(false)}>לא</Button>
              {st.tax_coord === null ? <span className="text-danger small align-self-center">⛔ צריך לבחור</span> : null}
            </div>
            {st.tax_coord ? (
              <div className="border-top pt-2">
                <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
                  <div className="fw-semibold">אישור תיאום מס {st.tax_year}</div>
                  <StatusLine doc={d} />
                </div>
                {st.tax_due ? (
                  <div className="alert alert-info small my-2">
                    רשות המסים נותנת אישור רק לשנה הנוכחית, ולכן אישור ל-{st.tax_year} אפשר להוציא רק מינואר {st.tax_year}, <a href="https://www.gov.il/he/service/tax-coordination-online" target="_blank" rel="noreferrer">באתר רשות המסים ↗</a>.
                    <br /><b>בינתיים אפשר להשתבץ כרגיל לאירועים עד {day(st.tax_due)}.</b> אחרי התאריך הזה צריך שהאישור יהיה כאן.
                  </div>
                ) : null}
                {!d || open(d) ? (
                  <><FilePick accept={ACCEPT} label={`📤 העלאת אישור תיאום מס ${st.tax_year}`} busy={busy === "tax_coord" + st.tax_year} step={step} off={busy !== null}
                    small={!!d && (d.status === "pending" || d.status === "approved")} onPick={(f) => pick("tax_coord", st.tax_year, f)} />{doubtBox("tax_coord" + st.tax_year)}</>
                ) : null}
              </div>
            ) : null}
          </Card>
        );
      })()}

      {(() => {
        const d = latest(st.docs, "discharge", null);
        return (
          <Card className="p-3 mb-3">
            <h5 className="mb-2">🎖️ חייל/ת משוחרר/ת?</h5>
            <div className="small text-muted mb-2">חייל/ת משוחרר/ת (או שירות לאומי) זכאי/ת לנקודות זיכוי במס. צריך לצרף תעודת שחרור.</div>
            <div className="d-flex gap-2 mb-2">
              <Button variant={st.released_soldier === true ? "default" : "outline"} disabled={busy === "soldier"} onClick={() => setSoldier(true)}>כן</Button>
              <Button variant={st.released_soldier === false ? "default" : "outline"} disabled={busy === "soldier"} onClick={() => setSoldier(false)}>לא</Button>
              {st.released_soldier === null ? <span className="text-danger small align-self-center">⛔ צריך לבחור</span> : null}
            </div>
            {st.released_soldier ? (
              <div className="border-top pt-2">
                <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
                  <div className="fw-semibold">תעודת שחרור</div>
                  <StatusLine doc={d} />
                </div>
                {!d || open(d) ? (
                  <><FilePick accept={ACCEPT} label="📤 העלאת תעודת שחרור" busy={busy === "discharge"} step={step} off={busy !== null}
                    small={!!d && (d.status === "pending" || d.status === "approved")} onPick={(f) => pick("discharge", null, f)} />{doubtBox("discharge")}</>
                ) : null}
              </div>
            ) : null}
          </Card>
        );
      })()}
    </div>
  );
}

function FilePick({ accept, label, busy, step, off, small, onPick }: { accept: string; label: string; busy: boolean; step: string; off: boolean; small?: boolean; onPick: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={accept} multiple className="d-none"
        onChange={(e) => { onPick(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      <Button type="button" variant={small ? "outline" : "default"} size={small ? "sm" : "default"} disabled={off} onClick={() => ref.current?.click()}>
        {busy ? step || "מעלה…" : label}
      </Button>
    </>
  );
}
