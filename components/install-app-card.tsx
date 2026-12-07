"use client";

// 📲 07.12 (Tamuz): invite workers to put "XTAG" on the home screen (one tap to the portal / check-in).
// Android/Chrome: the browser's own install prompt. iPhone: Safari has no prompt → 2 short steps.
// Hidden once installed (standalone) or after "לא עכשיו" (for 30 days).
import { useEffect, useState } from "react";

const KEY = "xtag_install_dismissed";

export function InstallAppCard() {
  const [mode, setMode] = useState<"" | "android" | "ios">("");
  const [prompt, setPrompt] = useState<any>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
    const until = Number(localStorage.getItem(KEY) || 0);
    if (standalone || until > Date.now()) return;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    if (ios) { setMode("ios"); return; }
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e); setMode("android"); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const onInstalled = () => setDone(true);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  const later = () => { localStorage.setItem(KEY, String(Date.now() + 30 * 864e5)); setMode(""); };
  const install = async () => {
    if (!prompt) return;
    prompt.prompt();
    const r = await prompt.userChoice.catch(() => null);
    if (r?.outcome === "accepted") setDone(true);
    setPrompt(null);
  };

  if (done) return <div dir="rtl" className="mb-4 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">✅ XTAG נוסף למסך הבית</div>;
  if (!mode) return null;
  return (
    <div dir="rtl" className="mb-4 flex items-start gap-3 rounded-xl border border-orange-200 bg-orange-50 p-3 text-black">
      <img src="/pwa-192.png" alt="" className="h-12 w-12 rounded-xl border bg-white" />
      <div className="flex-1 text-sm">
        <div className="font-semibold">📲 XTAG במסך הבית</div>
        {mode === "android" ? (
          <>
            <div className="text-gray-700">כניסה לפורטל וצ׳ק-אין בלחיצה אחת, כמו אפליקציה.</div>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={install} className="rounded-lg bg-orange-500 px-4 py-1.5 font-bold text-white">הוספה</button>
              <button type="button" onClick={later} className="px-2 text-gray-600 underline">לא עכשיו</button>
            </div>
          </>
        ) : (
          <>
            <div className="text-gray-700">כניסה לפורטל בלחיצה אחת, כמו אפליקציה (בספארי):</div>
            <div className="mt-1">1. ללחוץ על <b>שיתוף</b> <span aria-hidden>⬆️</span> בתחתית המסך</div>
            <div>2. לבחור <b>״הוסף למסך הבית״</b> ← <b>הוסף</b></div>
            <button type="button" onClick={later} className="mt-1 text-gray-600 underline">הבנתי / לא עכשיו</button>
          </>
        )}
      </div>
    </div>
  );
}
