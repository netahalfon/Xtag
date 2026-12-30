// 📄 22.12 (Tamuz): is the uploaded file really the document that was asked for? And everything is stored as one PDF.
// Runs INSIDE the worker's browser (public/doccheck: pdf.js + Tesseract Hebrew): an ID photo is never sent to an outside service.
// "ok" = recognised → approved at once, nobody has to look (22.12 evening, Tamuz). Otherwise it is refused with the reason BEFORE the upload;
// only after a second refusal the worker may send it to the office → status "unverified":
// it does not count (still no assignments) until the office opens it and approves.
// 23.12 (Tamuz): an ID card is approved by itself only when the worker's own ID number was read in it. Not read, even in a second, digits-only
// reading → it goes straight to the office ("office"), without refusing the worker.
export type CheckKind = "form101" | "id_card" | "discharge" | "tax_coord";
export type CheckResult = { ok: boolean; reason: string; note: string; years?: number[]; office?: boolean };
/** what an ID card is filed with when its number could not be read. SQL 041 looks for "לא נקרא" too, so an old open page cannot skip it */
export const FORM_UNREAD = "זוהה טופס 101, אבל הכתב בו לא נקרא";
export const ID_UNREAD = "זוהתה תעודת זהות, אבל מספר הת״ז לא נקרא";

const BASE = "/doccheck";
export const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 8;
const MAX_IN = 40 * 1024 * 1024; // what may be chosen; what is stored is up to MAX_BYTES
/** how the refusal of a form with only one page starts */
export const ONE_PAGE = "הועלה רק עמוד אחד";
// 23.12 (Tamuz): the portal has 1GB for everything. The check reads the sharp picture; what is KEPT is smaller: long side 1800px
// (an A4 page at about 150 dpi, handwriting stays readable). A computer-made PDF (real text, a filled form) is never touched.
const KEEP_SIDE = 1800, KEEP_Q = 0.7;

// ── the rules (pure, no browser) ─────────────────────────────────────────────
const FINALS: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };
/** Hebrew letters only, no spaces or final forms: OCR and PDFs split words and lines in odd places */
export const heKey = (s: string) => s.replace(/[^א-ת]/g, "").replace(/[ךםןףץ]/g, (c) => FINALS[c]);

/** does the text contain the phrase, with a few OCR mistakes allowed (1 per 6 letters)? */
export function hasPhrase(key: string, phrase: string): boolean {
  const p = heKey(phrase);
  if (key.includes(p)) return true;
  const max = Math.floor(p.length / 6);
  if (!max) return false;
  let prev = Array.from({ length: p.length + 1 }, (_, i) => i);
  for (let j = 1; j <= key.length; j++) {
    const cur = [0];
    for (let i = 1; i <= p.length; i++) cur[i] = Math.min(prev[i] + 1, cur[i - 1] + 1, prev[i - 1] + (p[i - 1] === key[j - 1] ? 0 : 1));
    if (cur[p.length] <= max) return true;
    prev = cur;
  }
  return false;
}

// need = how many different phrases must appear
const RULES: Record<CheckKind, { need: number; phrases: string[] }> = {
  form101: { need: 4, phrases: ["כרטיס עובד", "ובקשה להקלה ולתיאום מס", "פרטי העובד", "פרטי המעסיק", "פרטי המעביד", "פרטים על הכנסותיי ממעביד זה", "פרטים על הכנסותיי ממעסיק זה", "פרטים על הכנסות אחרות", "אני מבקש פטור או זיכוי ממס", "פרטים על ילדיי שבשנת המס"] },
  id_card: { need: 2, phrases: ["תעודת זהות", "מדינת ישראל", "ספח לתעודת", "משרד הפנים", "רשות האוכלוסין", "מספר הזהות", "תאריך לידה", "מקום הלידה", "שם האב", "הוצאה בתאריך", "אזרחות ישראלית"] },
  discharge: { need: 2, phrases: ["תעודת שחרור", "אישור שירות", "צבא הגנה לישראל", "שירות סדיר", "שירות חובה", "מספר אישי", "תאריך שחרור", "שירות לאומי", "שירות אזרחי", "שוחרר משירות", "תאריך גיוס", "משרד הביטחון"] },
  tax_coord: { need: 2, phrases: ["אישור תיאום מס", "תיאום מס", "פקיד שומה", "רשות המסים", "ניכוי מס במקור", "לנכות מס", "אישור לעובד", "הקלה במס", "שיעור הניכוי", "מעסיק משני", "משכורת נוספת"] },
};
const LABEL: Record<CheckKind, string> = { form101: "טופס 101", id_card: "תעודת זהות", discharge: "תעודת שחרור", tax_coord: "אישור תיאום מס" };

// carries an ID number too, but is not an ID card
const NOT_ID: [string, string][] = [["רישיון נהיגה", "רישיון נהיגה"], ["רשיון נהיגה", "רישיון נהיגה"], ["דרכון", "דרכון"], ["תלוש שכר", "תלוש שכר"], ["תלוש משכורת", "תלוש שכר"], ["כרטיס חבר", "כרטיס חבר"]];
const WRONG_YEAR = "בקובץ מופיעה שנת המס";
const LONG = 1200; // Hebrew letters: an ID card or a discharge certificate is short, a form or a contract is not

export function hits(kind: CheckKind, key: string): number {
  return RULES[kind].phrases.filter((p) => hasPhrase(key, p)).length;
}
/** the 9-digit ID appears (digits may be split into boxes; leading zeros may be missing) */
export function hasId(text: string, id: string): boolean {
  const n = id.replace(/\D/g, "").replace(/^0+/, "");
  return n.length >= 6 && text.replace(/[^\d]/g, "").includes(n);
}
/** the year printed next to "שנת המס" (0 = not found) */
export function taxYears(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/ש\s*נ\s*ת\s*ה?\s*מ\s*ס[^\d]{0,15}(2\s{0,2}0\s{0,2}\d\s{0,2}\d)(?!\d)|(?:^|[^\d])(20\d\d)[^\d]{0,6}ש\s*נ\s*ת\s*ה?\s*מ\s*ס/g)) out.push(+(m[1] || m[2]).replace(/\s/g, ""));
  return out;
}

export function judge(kind: CheckKind, text: string, o: { year: number | null; idNumber: string; digital: boolean }): CheckResult {
  const bad = (reason: string): CheckResult => ({ ok: false, reason, note: reason });
  const flipped = [...text].reverse().join(""); // some PDFs store Hebrew back to front
  const t = hits("form101", heKey(flipped)) + hits(kind, heKey(flipped)) > hits("form101", heKey(text)) + hits(kind, heKey(text)) ? flipped : text;
  const key = heKey(t);
  const id = hasId(text, o.idNumber) || hasId(flipped, o.idNumber);
  if (key.length < 12) return bad("לא הצלחנו לקרוא טקסט בקובץ. לצלם שוב: ישר, מקרוב, באור טוב ובלי השתקפות.");
  const is101 = hits("form101", key) >= RULES.form101.need;
  if (kind !== "form101" && is101) return bad(`הקובץ נראה כמו טופס 101 ולא כמו ${LABEL[kind]}.`);
  if (kind === "id_card") {
    const not = NOT_ID.find(([p]) => key.includes(heKey(p)));
    if (not) return bad(`הקובץ נראה כמו ${not[1]} ולא כמו תעודת זהות.`);
  }
  if ((kind === "id_card" || kind === "discharge") && key.length > LONG) return bad(`לא נראה כמו ${LABEL[kind]}: זה טופס או מסמך ארוך.`);
  const n = hits(kind, key);
  if (!(n >= RULES[kind].need || (kind === "id_card" && n >= 1 && id))) {
    const other = (Object.keys(RULES) as CheckKind[]).find((k) => k !== kind && k !== "tax_coord" && key.length <= LONG && hits(k, key) >= RULES[k].need);
    return bad(other ? `הקובץ נראה כמו ${LABEL[other]} ולא כמו ${LABEL[kind]}.` : `לא זיהינו בקובץ ${LABEL[kind]}.`);
  }
  const ys = [...taxYears(t), ...taxYears(text)];
  if (o.year) {
    if (ys.length && !ys.includes(o.year)) return { ...bad(`${WRONG_YEAR} ${ys[0]}, וצריך ${LABEL[kind]} לשנת ${o.year}.`), years: ys };
  }
  // 27.12: a form filled with a finger or a pen on the phone (iPhone Markup, Samsung Notes) has only the PRINTED text as text; the writing is a drawing.
  // It used to be refused as "empty" although it was full. Now: recognised, and the office glances at it.
  return { ok: true, reason: "", years: ys, note: id ? "זוהה אוטומטית, כולל מספר ת״ז" : "זוהה אוטומטית. מספר הת״ז לא נקרא, לבדוק שהוא של העובד/ת" };
}

// ── one PDF out of anything ──────────────────────────────────────────────────
/** 31.12: Safari shows an iPhone photo (HEIC) in a page even where createImageBitmap refuses the file */
async function viaImg(file: File): Promise<ImageBitmap> {
  const url = URL.createObjectURL(file);
  try { const im = new Image(); im.src = url; await im.decode(); return await createImageBitmap(im); }
  finally { URL.revokeObjectURL(url); }
}
async function imageToCanvas(file: File, max: number): Promise<HTMLCanvasElement> {
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file).catch(() => viaImg(file)); }
  catch { throw new Error("אי אפשר לפתוח את התמונה הזו (למשל HEIC מאייפון). לצלם ישר מהעמוד הזה, או להעלות JPG או PDF."); }
  if (Math.max(bmp.width, bmp.height) < 500) throw new Error("התמונה קטנה מדי ולא קריאה. להעלות את התמונה המקורית, לא תמונה מוקטנת.");
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // a transparent PNG would turn black
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}
/** the same picture, small enough to keep */
function smaller(c: HTMLCanvasElement): HTMLCanvasElement {
  const s = KEEP_SIDE / Math.max(c.width, c.height);
  if (s >= 1) return c;
  const o = document.createElement("canvas");
  o.width = Math.round(c.width * s); o.height = Math.round(c.height * s);
  const g = o.getContext("2d")!;
  g.imageSmoothingQuality = "high"; g.drawImage(c, 0, 0, o.width, o.height);
  return o;
}
const jpeg = (c: HTMLCanvasElement) => new Promise<Uint8Array>((res, rej) =>
  c.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a))) : rej(new Error("לא הצלחנו לעבד את התמונה."))), "image/jpeg", KEEP_Q));

/** a minimal PDF: one JPEG per A4 page (upright or sideways, like the photo) */
export function pdfFromJpegs(pages: { data: Uint8Array; w: number; h: number }[]): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], offs: number[] = [];
  let len = 0;
  const put = (x: string | Uint8Array) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n: number, body: () => void) => { offs[n] = len; put(`${n} 0 obj\n`); body(); put("\nendobj\n"); };
  put("%PDF-1.4\n");
  obj(1, () => put("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => put(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`));
  pages.forEach((p, i) => {
    const n = 3 + i * 3, W = p.w > p.h ? 842 : 595, H = p.w > p.h ? 595 : 842, k = Math.min((W - 20) / p.w, (H - 20) / p.h);
    const w = p.w * k, h = p.h * k, cs = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((W - w) / 2).toFixed(2)} ${((H - h) / 2).toFixed(2)} cm /I Do Q`;
    obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /I ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`));
    obj(n + 1, () => { put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.data.length} >>\nstream\n`); put(p.data); put("\nendstream"); });
    obj(n + 2, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
  });
  const xref = len, N = 3 + pages.length * 3;
  put(`xref\n0 ${N}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join(""));
  put(`trailer\n<< /Size ${N} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}

/** a PDF that is only scanned pictures → the same pages, smaller. null = leave the file as it is */
async function shrinkScan(pdf: any, size: number, must = false): Promise<Uint8Array | null> {
  if (pdf.numPages > MAX_PAGES || (!must && size < 400 * 1024 * pdf.numPages)) return null;
  const jp: { data: Uint8Array; w: number; h: number }[] = [], pgs: any[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const pg = await pdf.getPage(i);
    // any real text, form field or signature on any page: not a plain scan
    if ((await pg.getTextContent()).items.some((x: any) => x.str?.trim()) || (await pg.getAnnotations()).length) return null;
    pgs.push(pg);
  }
  for (const pg of pgs) {
    const v0 = pg.getViewport({ scale: 1 }), v = pg.getViewport({ scale: KEEP_SIDE / Math.max(v0.width, v0.height) });
    const c = document.createElement("canvas"); c.width = Math.round(v.width); c.height = Math.round(v.height);
    await pg.render({ canvasContext: c.getContext("2d")!, viewport: v, intent: "print" }).promise;
    const data = await jpeg(c);
    if (data.length < 30 * 1024) return null; // nearly blank: maybe a picture this reader cannot draw. Keep the original
    jp.push({ data, w: c.width, h: c.height });
    c.width = c.height = 0; // a phone has little memory
  }
  const out = pdfFromJpegs(jp);
  return out.length < size * 0.7 ? out : null;
}

// ── reading the text ─────────────────────────────────────────────────────────
let pdfjs: Promise<any> | null = null;
function loadPdfjs(): Promise<any> {
  const url = `${BASE}/pdf.min.mjs`;
  pdfjs ??= import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url).then((m: any) => {
    m.GlobalWorkerOptions.workerSrc = `${BASE}/pdf.worker.min.mjs`;
    return m;
  }).catch((e: unknown) => { pdfjs = null; throw e; });
  return pdfjs;
}
let tess: Promise<any> | null = null;
function loadTess(): Promise<any> {
  tess ??= new Promise<void>((res, rej) => {
    if ((window as any).Tesseract) return res();
    const s = document.createElement("script");
    s.src = `${BASE}/tesseract.min.js`; s.onload = () => res(); s.onerror = () => rej(new Error("ocr load"));
    document.head.appendChild(s);
  }).then(() => (window as any).Tesseract.createWorker("heb", 1, { workerPath: `${BASE}/worker.min.js`, corePath: BASE, langPath: BASE, workerBlobURL: false }))
    .catch((e) => { tess = null; throw e; });
  return tess;
}
function turned(c: HTMLCanvasElement, deg: number): HTMLCanvasElement {
  if (!deg) return c;
  const o = document.createElement("canvas"), side = deg % 180 !== 0;
  o.width = side ? c.height : c.width; o.height = side ? c.width : c.height;
  const g = o.getContext("2d")!;
  g.translate(o.width / 2, o.height / 2); g.rotate((deg * Math.PI) / 180); g.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}

type Page = { text: string; canvas: () => Promise<HTMLCanvasElement> };
const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

/** the official form has four boxes next to "שנת המס": in a PDF the digits are separate pieces, far away in the text order.
    Put them together by their place on the page. Digits typed into form fields (not printed yet) count too. */
export function boxedYears(items: { s: string; x: number; y: number }[]): number[] {
  const out: number[] = [];
  for (const h of items) {
    if (heKey(h.s) !== heKey("שנת המס")) continue;
    const d = items.filter((i) => Math.abs(i.y - h.y) < 7 && /^\d{1,4}$/.test(i.s.trim())).sort((a, b) => a.x - b.x).map((i) => i.s.trim()).join("");
    if (/^20\d\d$/.test(d)) out.push(+d);
  }
  return out;
}

/** a photo: find the "שנת המס" line in the upper part and read only the digits next to it, enlarged. 0 = could not read */
async function yearFromPicture(c: HTMLCanvasElement): Promise<number> {
  const w = await loadTess();
  const { data } = await w.recognize(c, {}, { text: true, blocks: true });
  const lines: any[] = data.lines ?? (data.blocks ?? []).flatMap((b: any) => b.paragraphs.flatMap((p: any) => p.lines));
  const line = lines.find((l) => heKey(l.text).includes(heKey("שנת המס")) && l.bbox.y0 < c.height * 0.45 && l.text.length < 40);
  if (!line) return 0;
  const b = line.bbox, h = b.y1 - b.y0, W = (b.x1 - b.x0) * 0.62 + h * 0.4; // the boxes are the left part of the line
  const votes: number[] = [];
  const vote = (t: string) => { const y = t.replace(/\D/g, "").match(/20[2-4]\d/); if (y) votes.push(+y[0]); };
  vote(line.text);
  try {
    await w.setParameters({ tessedit_char_whitelist: "0123456789", tessedit_pageseg_mode: "7" });
    for (const [pad, size] of [[0.05, 60], [0.2, 80]]) {
      const s = size / h, H = h * (1 + 2 * pad);
      const o = document.createElement("canvas"); o.width = Math.round(W * s) + 40; o.height = Math.round(H * s) + 20;
      const g = o.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, o.width, o.height);
      g.drawImage(c, b.x0 - h * 0.4, b.y0 - h * pad, W, H, 20, 10, W * s, H * s);
      vote((await w.recognize(o)).data.text);
    }
  } finally { await w.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: "3" }); }
  return votes.length && votes.every((v) => v === votes[0]) ? votes[0] : 0; // two different readings = not sure
}

/** an ID card whose number was not read with the rest of the text: read only the digits, enlarged and in strong grey.
    (Hebrew reading often puts the last digit first, "2 12345678", so a perfectly clear number did not match.)
    Every digit must match (brothers and sisters can have nearly the same number). Never longer than about 30 seconds */
async function idFromPicture(canvases: (() => Promise<HTMLCanvasElement>)[], idNumber: string): Promise<boolean> {
  const w = await loadTess(), until = Date.now() + 30000;
  try {
    const tries: [number, number, string, number][] = [[0, 2400, "11", 1.6], [0, 1700, "11", 1], [0, 2400, "6", 1.6]];
    const sideways: typeof tries = [[90, 2400, "11", 1.6], [270, 2400, "11", 1.6], [180, 2400, "11", 1.6]]; // the words can be read sideways, the digits cannot
    for (const round of [tries, sideways]) for (const get of canvases) {
      const upright = await get();
      for (const [deg, side, psm, contrast] of round) {
        if (Date.now() > until) return false;
        const c = turned(upright, deg);
        const s = side / Math.max(c.width, c.height);
        const o = document.createElement("canvas"); o.width = Math.round(c.width * s); o.height = Math.round(c.height * s);
        const g = o.getContext("2d")!;
        g.imageSmoothingQuality = "high"; g.drawImage(c, 0, 0, o.width, o.height);
        strongGrey(g, o.width, o.height, contrast);
        await w.setParameters({ tessedit_char_whitelist: "0123456789", tessedit_pageseg_mode: psm });
        const { data } = await w.recognize(o);
        o.width = o.height = 0;
        // line by line: digits of two different lines must not make up a number
        if (data.text.split("\n").some((l: string) => hasId(l, idNumber))) return true;
      }
    }
    return false;
  } finally { await w.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: "3" }); }
}
function strongGrey(g: CanvasRenderingContext2D, w: number, h: number, k: number) {
  const d = g.getImageData(0, 0, w, h), a = d.data;
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += a[i] = a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
  const mid = sum / (a.length / 4);
  for (let i = 0; i < a.length; i += 4) a[i] = a[i + 1] = a[i + 2] = mid + (a[i] - mid) * k; // the array itself cuts to 0–255
  g.putImageData(d, 0, 0);
}
/** a recognised ID card: approved only with the worker's own number in it, otherwise the office compares */
async function finishId(r: CheckResult, canvases: (() => Promise<HTMLCanvasElement>)[], idNumber: string): Promise<CheckResult> {
  if (r.note.includes("כולל מספר")) return r;
  let read = false;
  try { read = !!idNumber && await idFromPicture(canvases, idNumber); } catch (e) { console.warn("id number:", e); }
  return read ? { ...r, note: "זוהה אוטומטית, כולל מספר ת״ז" } : { ...r, ok: false, office: true, reason: ID_UNREAD + ".", note: ID_UNREAD };
}

/** a recognised 101 needs both pages. Year and number read → approved. Not read → the office glances ("office"), the worker is not refused */
async function finish101(r: CheckResult, count: number, canvas: () => Promise<HTMLCanvasElement>, year: number | null, digital: boolean): Promise<CheckResult> {
  const bad = (reason: string): CheckResult => ({ ok: false, reason, note: reason });
  if (count < 2) return bad(ONE_PAGE + ". בטופס 101 יש שני עמודים, וצריך להעלות את שניהם יחד.");
  const read = r.note.includes("כולל מספר");
  const glance = (what: string): CheckResult => ({ ...r, ok: false, office: true, reason: what, note: what });
  if (!year) return r;
  // the number was not read either: nobody approves by machine a form that may be empty
  if (r.years?.includes(year)) return read || !digital ? r : glance(`${FORM_UNREAD}: מספר הת״ז לא נקרא`);
  let y = 0;
  try { y = await yearFromPicture(await canvas()); } catch (e) { console.warn("form year:", e); }
  if (y === year) return read || !digital ? r : glance(`${FORM_UNREAD}: מספר הת״ז לא נקרא`);
  // handwriting is easily misread: only the year before or after is believed, anything else = not read
  if (y === year - 1 || y === year + 1) return { ...bad(`${WRONG_YEAR} ${y}, וצריך טופס 101 לשנת ${year}.`), years: [y] };
  return glance(`${FORM_UNREAD}: שנת המס לא נקראה`);
}

async function readPages(kind: CheckKind, pages: Page[], opt: { year: number | null; idNumber: string }, count: number): Promise<CheckResult> {
  const typed = pages.map((p) => p.text).join("\n");
  let best: CheckResult | null = null;
  if (heKey(typed).length >= 40 || heKey([...typed].reverse().join("")).length >= 40) {
    best = judge(kind, typed, { ...opt, digital: true });
    if (best.ok) return kind === "form101" ? finish101(best, count, pages[0].canvas, opt.year, true) : kind === "id_card" ? finishId(best, pages.slice(0, 3).map((p) => p.canvas), opt.idNumber) : best;
    if (best.reason.startsWith(WRONG_YEAR)) return best; // the year was read as text: no need to look at the picture
  }
  // a scan or a photo: read the picture; when it does not look right, try it turned
  const w = await loadTess();
  for (const deg of [0, 90, 270, 180]) {
    let seen = ""; // each direction on its own: the wrong ones read as noise
    for (const p of pages.slice(0, 2)) {
      const { data } = await w.recognize(turned(await p.canvas(), deg));
      seen += "\n" + data.text;
      const r = judge(kind, seen, { ...opt, digital: false });
      if (r.ok)
        return kind === "form101" ? finish101(r, count, async () => turned(await p.canvas(), deg), opt.year, false)
          : kind === "id_card" ? finishId(r, pages.slice(0, 3).map((x) => async () => turned(await x.canvas(), deg)), opt.idNumber) : r;
      if (!best || best.reason.startsWith("לא ")) best = r;
    }
    if (best && !best.reason.startsWith("לא ")) break; // read well enough to know what it is
  }
  return best!;
}

/** 31.12: several files with a PDF among them (front as PDF + back as a photo, page 1 and page 2 as two PDFs): every page becomes a picture, in the order chosen */
async function toPictures(files: File[]): Promise<HTMLCanvasElement[]> {
  const out: HTMLCanvasElement[] = [];
  const room = () => { if (out.length >= MAX_PAGES) throw new Error(`יותר מדי עמודים. עד ${MAX_PAGES} עמודים בפעם אחת.`); };
  for (const f of files) {
    if (!isPdf(f)) { room(); out.push(await imageToCanvas(f, 2200)); continue; }
    if (f.size > MAX_IN) throw new Error("קובץ ה-PDF גדול מדי. לצלם את המסמך מהעמוד הזה במקום.");
    let pdf: any;
    try { pdf = await withTimeout((await loadPdfjs()).getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise, 20000); }
    catch (e: any) {
      throw new Error(e?.name === "PasswordException" ? "הקובץ נעול בסיסמה. לשמור אותו בלי סיסמה ולהעלות שוב." : "לא הצלחנו לפתוח את אחד מקובצי ה-PDF. לצלם את המסמך מהעמוד הזה במקום.");
    }
    try {
      for (let i = 1; i <= pdf.numPages; i++) {
        room();
        const pg = await pdf.getPage(i), v0 = pg.getViewport({ scale: 1 }), v = pg.getViewport({ scale: 2200 / Math.max(v0.width, v0.height) });
        const c = document.createElement("canvas"); c.width = Math.round(v.width); c.height = Math.round(v.height);
        await pg.render({ canvasContext: c.getContext("2d")!, viewport: v, intent: "print" }).promise;
        out.push(c);
      }
    } finally { try { await pdf.destroy(); } catch { /* nothing to free */ } }
  }
  return out;
}
const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

/** any photos and PDFs → one PDF + is it the right document */
export async function prepareAndCheck(kind: CheckKind, files: File[], opt: { year: number | null; idNumber: string }): Promise<{ file: File; check: CheckResult }> {
  let bytes: Uint8Array, pages: Page[] = [], pdf: any = null;
  if (files.length === 1 && isPdf(files[0])) {
    if (files[0].size > MAX_IN) throw new Error("קובץ ה-PDF גדול מדי. לצלם את המסמך מהעמוד הזה במקום.");
    bytes = new Uint8Array(await files[0].arrayBuffer());
    if (!new TextDecoder("latin1").decode(bytes.slice(0, 1024)).includes("%PDF-")) throw new Error("הקובץ הוא לא באמת PDF ולא ייפתח במשרד. לייצא מחדש כ-PDF או לצלם.");
    let lib: any = null;
    try { lib = await loadPdfjs(); } catch { /* an old phone: the office will check by eye */ }
    if (lib) {
      try { pdf = await withTimeout(lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise, 20000); }
      catch (e: any) {
        if (e?.name === "PasswordException") throw new Error("הקובץ נעול בסיסמה. לשמור אותו בלי סיסמה ולהעלות שוב.");
        if (e?.name === "InvalidPDFException") throw new Error("קובץ ה-PDF פגום ולא נפתח. לייצא מחדש או לצלם.");
      }
    }
    if (pdf) for (let i = 1; i <= Math.min(pdf.numPages, 3); i++) {
      const pg = await pdf.getPage(i);
      const items = (await pg.getTextContent()).items, ann = await pg.getAnnotations();
      const t = items.map((x: any) => (x.str ?? "") + (x.hasEOL ? "\n" : " ")).join("");
      const ys = boxedYears([...items.filter((x: any) => x.str?.trim()).map((x: any) => ({ s: x.str, x: x.transform[4], y: x.transform[5] })),
        ...ann.filter((a: any) => typeof a.fieldValue === "string" && a.rect).map((a: any) => ({ s: a.fieldValue, x: a.rect[0], y: a.rect[1] + 3 }))]);
      const f = ann.map((a: any) => (typeof a.fieldValue === "string" ? a.fieldValue : "") + " " + (a.contentsObj?.str ?? "")).join(" ");
      pages.push({ text: t + "\n" + f + ys.map((y) => `\nשנת המס ${y}\n`).join(""), canvas: async () => {
        const v0 = pg.getViewport({ scale: 1 }), v = pg.getViewport({ scale: 1900 / Math.max(v0.width, v0.height) });
        const c = document.createElement("canvas"); c.width = Math.round(v.width); c.height = Math.round(v.height);
        await pg.render({ canvasContext: c.getContext("2d")!, viewport: v, intent: "print" }).promise; // "print": also draws while the tab is in the background
        return c;
      } });
    }
  } else {
    if (files.length > MAX_PAGES) throw new Error(`עד ${MAX_PAGES} תמונות בפעם אחת.`);
    if (files.some((f) => !isPdf(f) && !f.type.startsWith("image/") && !/\.(heic|heif)$/i.test(f.name))) throw new Error("רק תמונות או PDF.");
    const jp: { data: Uint8Array; w: number; h: number }[] = [];
    for (const c of await toPictures(files)) {
      const k = smaller(c);
      jp.push({ data: await jpeg(k), w: k.width, h: k.height });
      pages.push({ text: "", canvas: async () => c });
    }
    bytes = pdfFromJpegs(jp);
    if (bytes.length > MAX_BYTES) throw new Error("התמונות גדולות מדי יחד. לבחור פחות תמונות.");
  }
  const cant: CheckResult = { ok: false, reason: "לא הצלחנו לבדוק את הקובץ במכשיר הזה.", note: "הבדיקה האוטומטית לא רצה במכשיר של העובד/ת" };
  let check = cant;
  if (pages.length) { try { check = await withTimeout(readPages(kind, pages, opt, pdf ? pdf.numPages : pages.length), kind === "id_card" ? 130000 : 90000); } catch (e) { console.warn("doc check:", e); } }
  if (pdf && (check.ok || check.office)) { try { bytes = (await withTimeout(shrinkScan(pdf, bytes.length), 30000)) ?? bytes; } catch (e) { console.warn("doc shrink:", e); } } // any problem → the original
  // 31.12: a heavy scan (over 10MB, what the storage takes) is made lighter also when it was not recognised, so it can still go to the office
  if (pdf && bytes.length > MAX_BYTES) { try { bytes = (await withTimeout(shrinkScan(pdf, bytes.length, true), 45000)) ?? bytes; } catch (e) { console.warn("doc shrink:", e); } }
  if (bytes.length > MAX_BYTES) throw new Error("הקובץ כבד מדי ולא הצלחנו להקטין אותו. לצלם את המסמך מהעמוד הזה במקום.");
  const file = new File([bytes as BlobPart], "doc.pdf", { type: "application/pdf" });
  try { await pdf?.destroy(); } catch { /* nothing to free */ }
  return { file, check };
}
