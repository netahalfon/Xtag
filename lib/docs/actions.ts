// 08.12: the client-facing documents actions — each server action returns its error; here it is thrown again (Hebrew text).
import * as S from "./server-actions";
export type { DocKind, DocStatus, MyDoc, DocsStatus, QueueDoc, YearRow, TryRow, DocsExtra, RemindRow, WorkerCard, CardDoc } from "./server-actions";
import type { DocKind, DocStatus } from "./server-actions";

type ActErr = { __error: string };
async function unwrap<T>(p: Promise<T | ActErr>): Promise<T> {
  const r = await p;
  if (r && typeof r === "object" && "__error" in (r as any)) throw new Error((r as any).__error);
  return r as T;
}

export const KIND_LABEL: Record<DocKind, string> = { form101: "טופס 101", id_card: "צילום תעודת זהות", discharge: "תעודת שחרור", tax_coord: "אישור תיאום מס" };
export const STATUS_LABEL: Record<DocStatus, string> = {
  pending: "⏳ ממתין לבדיקה", unverified: "🟠 לא זוהה, ממתין לאישור המשרד", approved: "✅ אושר", rejected: "❌ נדחה", replaced: "הוחלף", legacy: "📁 קובץ ישן (לא נבדק)",
};
/** the official blank form (Tax Authority) */
export const FORM101_URL = "https://www.gov.il/he/service/itc101";

export const docsStatusAction = () => unwrap(S.docsStatusAction());
export const docsSetSoldierAction = (...a: Parameters<typeof S.docsSetSoldierAction>) => unwrap(S.docsSetSoldierAction(...a));
export const docsSetTaxCoordAction = (...a: Parameters<typeof S.docsSetTaxCoordAction>) => unwrap(S.docsSetTaxCoordAction(...a));
export const docsSubmitAction = (...a: Parameters<typeof S.docsSubmitAction>) => unwrap(S.docsSubmitAction(...a));
export const docsLogTryAction = (...a: Parameters<typeof S.docsLogTryAction>) => unwrap(S.docsLogTryAction(...a));
export const docsExtraAction = () => unwrap(S.docsExtraAction());
export const docsFormYearAction = (...a: Parameters<typeof S.docsFormYearAction>) => unwrap(S.docsFormYearAction(...a));
export const docsRemindListAction = () => unwrap(S.docsRemindListAction());
export const docsRemindSendAction = (...a: Parameters<typeof S.docsRemindSendAction>) => unwrap(S.docsRemindSendAction(...a));
export const docsRemindTestAction = () => unwrap(S.docsRemindTestAction());
export const docsQueueAction = () => unwrap(S.docsQueueAction());
export const docsYearAction = (...a: Parameters<typeof S.docsYearAction>) => unwrap(S.docsYearAction(...a));
export const docsUrlAction = (...a: Parameters<typeof S.docsUrlAction>) => unwrap(S.docsUrlAction(...a));
export const docsDecideAction = (...a: Parameters<typeof S.docsDecideAction>) => unwrap(S.docsDecideAction(...a));
export const docsCardAction = (...a: Parameters<typeof S.docsCardAction>) => unwrap(S.docsCardAction(...a));
export const docsCardSubmitAction = (...a: Parameters<typeof S.docsCardSubmitAction>) => unwrap(S.docsCardSubmitAction(...a));
export const docsCardAnswerAction = (...a: Parameters<typeof S.docsCardAnswerAction>) => unwrap(S.docsCardAnswerAction(...a));
export const docsCardRemoveAction = (...a: Parameters<typeof S.docsCardRemoveAction>) => unwrap(S.docsCardRemoveAction(...a));
