"use client";

// 🔑 21.12: admin sends a worker a temporary password (mail + shown here for WhatsApp).
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  adminTempPasswordAction,
  openResetRequestsAction,
  type OpenResetRequest,
} from "@/lib/password-reset/actions";

type Result = { password: string; email: string; name: string; mailed: boolean };

function ResultBox({ r, onClose }: { r: Result; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const msg = `היי ${r.name}, הסיסמה הזמנית שלך לפורטל העובדים: ${r.password}\nלהתחברות: https://xtag-workforce.vercel.app/auth/login\nאחרי ההתחברות המערכת תבקש לבחור סיסמה חדשה.`;
  return (
    <div className="rounded-md border border-green-300 bg-green-50 p-3 text-sm space-y-2" dir="rtl">
      <div>
        סיסמה זמנית ל{r.name || r.email}:{" "}
        <b style={{ direction: "ltr", display: "inline-block", fontFamily: "monospace", fontSize: 16 }}>{r.password}</b>
      </div>
      <div>{r.mailed ? `✅ נשלחה במייל ל-${r.email}` : `⚠️ המייל לא נשלח. לשלוח את ההודעה בוואטסאפ.`}</div>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            try { await navigator.clipboard.writeText(msg); setCopied(true); } catch { /* ignore */ }
          }}
        >
          {copied ? "הועתק ✓" : "העתקת הודעה לוואטסאפ"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>סגירה</Button>
      </div>
      <div className="text-xs text-gray-600">הסיסמה מוצגת רק עכשיו. בכניסה הבאה העובד/ת יתבקש/תתבקש לבחור סיסמה חדשה.</div>
    </div>
  );
}

async function runReset(userId: string, label: string): Promise<Result | null> {
  if (!window.confirm(`לאפס את הסיסמה של ${label} ולשלוח סיסמה זמנית למייל?\nהסיסמה הנוכחית תפסיק לעבוד.`)) return null;
  const res = await adminTempPasswordAction(userId);
  if ("error" in res) {
    window.alert(res.error);
    return null;
  }
  return res;
}

/** Button inside the worker's card. */
export function TempPasswordButton({ userId, name, role }: { userId: string; name: string; role: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  if (role === "admin") return null;
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try { setResult(await runReset(userId, name)); } finally { setBusy(false); }
        }}
      >
        {busy ? "שולח..." : "🔑 שליחת סיסמה זמנית"}
      </Button>
      {result && <ResultBox r={result} onClose={() => setResult(null)} />}
    </div>
  );
}

/** Open requests from "שכחתי סיסמה", at the top of "כל העובדים". */
export function ResetRequestsBanner() {
  const [rows, setRows] = useState<OpenResetRequest[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    openResetRequestsAction().then((r) => { if (Array.isArray(r)) setRows(r); });
  }, []);

  if (!rows.length && !result) return null;
  return (
    <div className="mb-4 rounded-lg border border-orange-300 bg-orange-50 p-3 text-sm space-y-2" dir="rtl">
      {rows.length > 0 && <div className="font-semibold">🔑 בקשות לאיפוס סיסמה ({rows.length})</div>}
      {rows.map((r) => (
        <div key={r.email} className="flex flex-wrap items-center gap-2">
          <span>
            {r.full_name ? <b>{r.full_name}</b> : <span className="text-gray-500">לא נמצא עובד עם הכתובת</span>}{" "}
            <span style={{ direction: "ltr", display: "inline-block" }}>{r.email}</span>{" "}
            <span className="text-gray-500">
              · {new Date(r.requested_at).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
            </span>
          </span>
          {r.user_id && (
            <Button
              size="sm"
              disabled={busyId === r.user_id}
              className="bg-orange-500 hover:bg-orange-600 text-white"
              onClick={async () => {
                setBusyId(r.user_id);
                try {
                  const res = await runReset(r.user_id as string, r.full_name || r.email);
                  if (res) {
                    setResult(res);
                    setRows((all) => all.filter((x) => x.email !== r.email));
                  }
                } finally { setBusyId(null); }
              }}
            >
              {busyId === r.user_id ? "שולח..." : "🔑 שליחת סיסמה זמנית"}
            </Button>
          )}
        </div>
      ))}
      {result && <ResultBox r={result} onClose={() => setResult(null)} />}
    </div>
  );
}
