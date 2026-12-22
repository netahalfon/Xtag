"use client";

// 📄 08.12 (Tamuz): the worker's documents. Form 101 = the OFFICIAL form (we may not run our own digital 101 without
// Tax Authority approval): download → fill + sign → upload PDF. ID photo once; discharge certificate for released soldiers.
// Every file waits for the office's review; a rejected file shows the reason and asks for a new upload.
import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import {
  docsSetSoldierAction, docsSetTaxCoordAction, docsStatusAction, docsSubmitAction, FORM101_URL, KIND_LABEL, STATUS_LABEL,
  type DocKind, type DocsStatus, type MyDoc,
} from "@/lib/docs/actions";

const MAX = 10 * 1024 * 1024;
const fmt = (iso: string) => new Date(iso).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit" });

/** a phone photo is 3–8MB: shrink it in the browser (max 2000px, JPEG) so it uploads fast and stays readable */
async function prepareImage(file: File): Promise<File> {
  if (file.type === "application/pdf") {
    if (file.size > MAX) throw new Error("קובץ ה-PDF גדול מדי (עד 10MB).");
    return file;
  }
  if (!file.type.startsWith("image/") && !/\.(heic|heif)$/i.test(file.name)) throw new Error("רק תמונה או PDF.");
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.85));
    if (blob && blob.size < file.size) return new File([blob], "doc.jpg", { type: "image/jpeg" });
  } catch { /* e.g. HEIC on a computer → the original, if small enough */ }
  if (file.size > MAX) throw new Error("התמונה גדולה מדי. לצלם שוב.");
  return file;
}
const extOf = (f: File) =>
  f.type === "application/pdf" ? "pdf" : f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp"
    : /heif/.test(f.type) || /\.heif$/i.test(f.name) ? "heif" : /heic/.test(f.type) || /\.heic$/i.test(f.name) ? "heic" : "jpg";

function latest(docs: MyDoc[], kind: DocKind, year: number | null): MyDoc | null {
  return docs.find((d) => d.kind === kind && (d.tax_year ?? null) === year) ?? null; // docs come newest first
}

function StatusLine({ doc }: { doc: MyDoc | null }) {
  if (!doc) return <div className="text-danger fw-semibold">⛔ עוד לא הועלה</div>;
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

  const load = async () => {
    setErr("");
    try { setSt(await docsStatusAction()); } catch (e: any) { setErr(e.message); }
  };
  useEffect(() => { load(); }, []);

  const upload = async (kind: DocKind, year: number | null, file: File | undefined) => {
    if (!file) return;
    const key = kind + (year ?? "");
    setBusy(key); setErr(""); setMsg("");
    try {
      const supabase = createClient();
      let bucket: string, path: string, f: File;
      if (kind === "form101") {
        if (file.type !== "application/pdf") throw new Error("טופס 101: רק קובץ PDF (סריקה של הטופס החתום).");
        if (file.size > MAX) throw new Error("קובץ ה-PDF גדול מדי (עד 10MB).");
        if (idNumber.length !== 9) throw new Error("חסר מספר תעודת זהות בפרופיל. לעדכן בפרופיל ואז להעלות.");
        const n = new Date();
        const dmy = `${String(n.getDate()).padStart(2, "0")}-${String(n.getMonth() + 1).padStart(2, "0")}-${n.getFullYear()}`;
        bucket = "forms101"; path = `${year}/${idNumber}_${dmy}_${Date.now()}/form101.pdf`; f = file;
      } else {
        f = await prepareImage(file);
        bucket = "worker-docs"; path = `${userId}/${kind}/${Date.now()}.${extOf(f)}`;
      }
      const { error } = await supabase.storage.from(bucket).upload(path, f, { upsert: false, contentType: f.type || undefined });
      if (error) throw new Error("ההעלאה נכשלה: " + error.message);
      setSt(await docsSubmitAction(kind, year, path));
      setMsg(`✅ ${KIND_LABEL[kind]}${year ? " " + year : ""} הועלה. המשרד יבדוק ויעדכן.`);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(null); }
  };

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
      <p className="text-muted mb-3">{name ? `${name}, ` : ""}כל מסמך נבדק במשרד. אם משהו לא תקין, נכתוב לך מה לתקן.</p>

      {st.blocked ? (
        <div className="alert alert-danger">⛔ חסרים מסמכים לשנת {st.tax_year}. בלעדיהם אי אפשר לבקש שיבוץ או להשתבץ לאירועים מ-{st.enforce_from.split("-").reverse().map(Number).join(".")}. מספיק להעלות, לא צריך לחכות לאישור.</div>
      ) : done ? (
        <div className="alert alert-success">✅ כל המסמכים הועלו. תודה!</div>
      ) : (
        <div className="alert alert-warning">⚠️ חסר טופס 101 לשנת {st.year}. להשלים כאן.</div>
      )}
      {err ? <div className="alert alert-danger">{err}</div> : null}
      {msg ? <div className="alert alert-success">{msg}</div> : null}

      {years.map((y) => {
        const d = latest(st.docs, "form101", y);
        const needs = st.missing.includes(`form101:${y}`);
        return (
          <Card key={y} className="p-3 mb-3">
            <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
              <h5 className="mb-1">🧾 טופס 101 לשנת {y}{y === st.renew_year ? " (חידוש שנתי)" : ""}</h5>
              <StatusLine doc={d} />
            </div>
            {needs || d?.status === "rejected" ? (
              <>
                <ol className="small mt-2 mb-2">
                  <li>להוריד את הטופס הרשמי מאתר רשות המסים: <a href={FORM101_URL} target="_blank" rel="noreferrer">טופס 101 ↗</a></li>
                  <li>למלא <b>את כל הסעיפים</b> (כולל ילדים, הכנסות אחרות ונקודות זיכוי) ולחתום.</li>
                  <li>לסרוק או לצלם לקובץ PDF אחד ולהעלות כאן.</li>
                </ol>
                <FilePick accept="application/pdf" label={`📤 העלאת טופס 101 לשנת ${y} (PDF)`} busy={busy === "form101" + y}
                  onPick={(f) => upload("form101", y, f)} />
                <div className="small text-muted mt-1">הטופס מתחלף כל שנה: ב-1 בינואר צריך למלא טופס חדש לשנה החדשה.</div>
              </>
            ) : d && d.status !== "approved" ? (
              <FilePick accept="application/pdf" label="📤 להחליף קובץ" small busy={busy === "form101" + y} onPick={(f) => upload("form101", y, f)} />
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
              <StatusLine doc={d} />
            </div>
            {needs || (d && d.status !== "approved") ? (
              <>
                <div className="small mt-2 mb-2">צילום ברור של תעודת הזהות (שני הצדדים בתעודה חכמה), כולל <b>הספח</b>. תמונה או PDF.</div>
                <FilePick accept="image/*,application/pdf" label="📷 העלאת צילום תעודת זהות" busy={busy === "id_card"}
                  small={!needs} onPick={(f) => upload("id_card", null, f)} />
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
                {!d || d.status !== "approved" ? (
                  <FilePick accept="image/*,application/pdf" label={`📤 העלאת אישור תיאום מס ${st.tax_year}`} busy={busy === "tax_coord" + st.tax_year}
                    small={!!d && d.status === "pending"} onPick={(f) => upload("tax_coord", st.tax_year, f)} />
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
                {!d || d.status !== "approved" ? (
                  <FilePick accept="image/*,application/pdf" label="📤 העלאת תעודת שחרור" busy={busy === "discharge"}
                    small={!!d && d.status === "pending"} onPick={(f) => upload("discharge", null, f)} />
                ) : null}
              </div>
            ) : null}
          </Card>
        );
      })()}
    </div>
  );
}

function FilePick({ accept, label, busy, small, onPick }: { accept: string; label: string; busy: boolean; small?: boolean; onPick: (f: File | undefined) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={accept} className="d-none"
        onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ""; }} />
      <Button type="button" variant={small ? "outline" : "default"} size={small ? "sm" : "default"} disabled={busy} onClick={() => ref.current?.click()}>
        {busy ? "מעלה…" : label}
      </Button>
    </>
  );
}
