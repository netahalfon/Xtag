"use client";

// 💬 06.12 (Tamuz): anonymous feedback on events the worker worked. The answer is stored without the worker;
// the office sees an event only from 3 answers and a team manager only from 5.
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { feedbackGiveAction, feedbackPendingAction } from "@/lib/ops/actions";

const FACES = ["😣", "🙁", "😐", "🙂", "🤩"];
type Ev = { roster_id: string; event_name: string; event_date: string };

export function EventFeedback() {
  const [list, setList] = useState<Ev[]>([]);
  const [score, setScore] = useState<Record<string, number>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  useEffect(() => { feedbackPendingAction().then((r) => setList(r ?? [])).catch(() => {}); }, []);
  if (!list.length) {
    return msg ? <Card dir="rtl" className="mb-4 p-4 text-sm text-black">{msg}</Card> : null;
  }
  const send = async (id: string) => {
    setMsg("");
    try {
      await feedbackGiveAction(id, score[id], note[id] ?? "");
      setList((l) => l.filter((x) => x.roster_id !== id));
      setMsg("תודה! 🙏 המשוב אנונימי.");
    } catch (e: any) { setMsg(e.message); }
  };
  const e = list[0];
  return (
    <Card dir="rtl" className="mb-4 p-4 space-y-2 text-black border-orange-200">
      <div className="font-semibold">💬 איך היה ב{e.event_name}? <span className="text-xs font-normal text-gray-500">(אנונימי)</span></div>
      <div className="flex gap-2">
        {FACES.map((f, i) => (
          <button key={i} type="button" onClick={() => setScore({ ...score, [e.roster_id]: i + 1 })}
            className={score[e.roster_id] === i + 1 ? "text-3xl" : "text-3xl opacity-40"}>{f}</button>
        ))}
      </div>
      {score[e.roster_id] ? (
        <div className="flex gap-2">
          <input className="flex-1 rounded border p-1 text-sm" placeholder="משהו לשפר / לשבח? (לא חובה)" value={note[e.roster_id] ?? ""}
            onChange={(x) => setNote({ ...note, [e.roster_id]: x.target.value })} />
          <button type="button" onClick={() => send(e.roster_id)} className="rounded bg-orange-500 px-3 py-1 text-sm text-white">שליחה</button>
        </div>
      ) : null}
      {msg ? <div className="text-sm text-gray-700">{msg}</div> : null}
      {list.length > 1 ? <div className="text-xs text-gray-500">ועוד {list.length - 1} אירועים מחכים למשוב שלך</div> : null}
    </Card>
  );
}
