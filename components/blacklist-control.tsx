"use client";

// ⛔ Staff blacklist mark + add / change / remove, used on the shifts entry page and on "כל העובדים".
// Managers: see the mark (no reason), can add a new worker as ⚠️ "לבדוק" with a reason.
// Admins: see the reason, can add ⛔ / ⚠️, change the level, and remove.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { BLACKLIST_LABELS, type BlacklistLevel, type BlacklistMark } from "@/lib/blacklist/types";
import { addToBlacklistAction, removeFromBlacklistAction } from "@/lib/blacklist/actions";

export function BlacklistBadge({ mark, className }: { mark?: BlacklistMark | null; className?: string }) {
  if (!mark) return null;
  return (
    <span
      title={mark.reason || "לפנות למשרד"}
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
        mark.level === "block" ? "bg-red-600 text-white" : "bg-amber-100 text-amber-900",
        className,
      )}
    >
      {BLACKLIST_LABELS[mark.level]}
    </span>
  );
}

type Props = {
  workerId: string;
  mark?: BlacklistMark | null;
  isAdmin: boolean;
  context?: string;
  disabled?: boolean;
  onChange: (marks: BlacklistMark[]) => void;
};

export function BlacklistControl({ workerId, mark, isAdmin, context, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<BlacklistLevel>(mark?.level ?? (isAdmin ? "block" : "check"));
  const [reason, setReason] = useState(mark?.reason ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (!workerId) return null;
  const canEdit = isAdmin || !mark; // a manager can only add someone who is not listed yet

  const save = async () => {
    if (reason.trim().length < 2) return setMsg({ ok: false, text: "חובה לכתוב סיבה." });
    setBusy(true);
    setMsg(null);
    try {
      const marks = await addToBlacklistAction({ workerId, level: isAdmin ? level : "check", reason, context });
      onChange(marks);
      setOpen(false);
      setMsg({ ok: true, text: isAdmin ? "✓ עודכן" : "✓ סומן לבדיקה. המשרד קיבל הודעה." });
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || "לא נשמר" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!mark || !confirm("להסיר מהרשימה השחורה?")) return;
    setBusy(true);
    setMsg(null);
    try {
      onChange(await removeFromBlacklistAction(mark.id));
      setMsg({ ok: true, text: "✓ הוסר/ה מהרשימה" });
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || "לא הוסר" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-2">
        <BlacklistBadge mark={mark} />
        {mark && isAdmin && mark.reason ? <span className="text-xs text-slate-600">{mark.reason}</span> : null}
        {mark && !isAdmin ? <span className="text-xs text-slate-500">לפנות למשרד לפני שיבוץ הבא</span> : null}
        {canEdit && !open ? (
          <Button type="button" variant="outline" size="sm" disabled={disabled || busy}
            className="h-7 border-red-200 text-red-700 hover:bg-red-50"
            onClick={() => { setLevel(mark?.level ?? (isAdmin ? "block" : "check")); setReason(mark?.reason ?? ""); setOpen(true); setMsg(null); }}>
            {mark ? "שינוי" : "➕ לרשימה השחורה"}
          </Button>
        ) : null}
        {mark && isAdmin ? (
          <Button type="button" variant="ghost" size="sm" disabled={disabled || busy} className="h-7 text-slate-600" onClick={remove}>
            הסר מהרשימה
          </Button>
        ) : null}
        {msg ? <span className={cn("text-xs", msg.ok ? "text-green-700" : "text-red-700")}>{msg.text}</span> : null}
      </div>

      {open ? (
        <div className="rounded-md border border-red-200 bg-red-50/60 p-3 space-y-2">
          {isAdmin ? (
            <div className="flex gap-2 text-sm">
              {(["block", "check"] as BlacklistLevel[]).map((l) => (
                <label key={l} className="flex items-center gap-1 cursor-pointer">
                  <input type="radio" name={`bl-${workerId}`} checked={level === l} onChange={() => setLevel(l)} />
                  {l === "block" ? "⛔ חסום (לא משובץ/ת)" : "⚠️ לבדוק לפני שיבוץ"}
                </label>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-700">יסומן ⚠️ "לבדוק לפני שיבוץ". המשרד יחליט אם לחסום.</div>
          )}
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300}
            placeholder="מה קרה? (עובדתי וקצר: איחור, לא הגיע/ה, התנהגות…). רק המשרד רואה."
            className="bg-white resize-none text-sm" />
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={busy} className="bg-red-600 hover:bg-red-700 text-white" onClick={save}>
              {busy ? "שומר…" : "שמירה"}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>ביטול</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
