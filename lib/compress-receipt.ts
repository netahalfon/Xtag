"use client";

// 🅿️ 07.12 review: a phone camera photo is often 3–8MB, and the server accepts up to ~4MB per request.
// Images are shrunk in the browser (max 1600px, JPEG) before upload; a PDF must already be under 4MB.
const MAX = 4 * 1024 * 1024;

export async function compressReceipt(file: File): Promise<File> {
  if (file.type === "application/pdf") {
    if (file.size > MAX) throw new Error("קובץ ה-PDF גדול מדי (עד 4MB). לצלם את הקבלה במקום.");
    return file;
  }
  if (!file.type.startsWith("image/")) throw new Error("רק תמונה או PDF.");
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.8));
    if (blob && blob.size < file.size) return new File([blob], "receipt.jpg", { type: "image/jpeg" });
  } catch { /* the browser can't read this format (e.g. HEIC on a computer) → the original, if small enough */ }
  if (file.size > MAX) throw new Error("התמונה גדולה מדי. לצלם שוב (או לשלוח צילום מסך של הקבלה).");
  return file;
}

/** The form's FormData with the receipt already shrunk. */
export async function receiptFormData(form: HTMLFormElement): Promise<FormData> {
  const fd = new FormData(form);
  const f = fd.get("file");
  if (f instanceof File && f.size) fd.set("file", await compressReceipt(f));
  return fd;
}
