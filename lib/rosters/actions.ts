// 07.12: the client-facing actions. Each server action returns its error (production hides thrown messages);
// here it becomes a normal thrown Error again, so every caller keeps its try/catch and sees the Hebrew text.
import * as S from "./server-actions";

type ActErr = { __error: string };
async function unwrap<T>(p: Promise<T | ActErr>): Promise<T> {
  const r = await p;
  if (r && typeof r === "object" && "__error" in (r as any)) throw new Error((r as any).__error);
  return r as T;
}

export const listRostersAction = (...a: Parameters<typeof S.listRostersAction>) => unwrap(S.listRostersAction(...a));
export const saveRosterAction = (...a: Parameters<typeof S.saveRosterAction>) => unwrap(S.saveRosterAction(...a));
export const submitRosterAction = (...a: Parameters<typeof S.submitRosterAction>) => unwrap(S.submitRosterAction(...a));
export const listRetroAction = (...a: Parameters<typeof S.listRetroAction>) => unwrap(S.listRetroAction(...a));
export const openRetroAction = (...a: Parameters<typeof S.openRetroAction>) => unwrap(S.openRetroAction(...a));
export const retroPullAction = (...a: Parameters<typeof S.retroPullAction>) => unwrap(S.retroPullAction(...a));
export const retroPullStatusAction = (...a: Parameters<typeof S.retroPullStatusAction>) => unwrap(S.retroPullStatusAction(...a));
export const dayShiftsAction = (...a: Parameters<typeof S.dayShiftsAction>) => unwrap(S.dayShiftsAction(...a));
export const workerHistoryAction = (...a: Parameters<typeof S.workerHistoryAction>) => unwrap(S.workerHistoryAction(...a));
export const crewAddAction = (...a: Parameters<typeof S.crewAddAction>) => unwrap(S.crewAddAction(...a));
export const crewReplaceAction = (...a: Parameters<typeof S.crewReplaceAction>) => unwrap(S.crewReplaceAction(...a));
export const crewRemoveAction = (...a: Parameters<typeof S.crewRemoveAction>) => unwrap(S.crewRemoveAction(...a));
