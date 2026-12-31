// 07.12: the client-facing actions. Each server action returns its error (production hides thrown messages);
// here it becomes a normal thrown Error again, so every caller keeps its try/catch and sees the Hebrew text.
import * as S from "./server-actions";
export type { ParkingEvent, ExpenseClaim, ExceptionRow, ManualMatch, ManualClosed, TodayData, TodayPerson } from "./server-actions";

type ActErr = { __error: string };
async function unwrap<T>(p: Promise<T | ActErr>): Promise<T> {
  const r = await p;
  if (r && typeof r === "object" && "__error" in (r as any)) throw new Error((r as any).__error);
  return r as T;
}

export const rosterQrAction = (...a: Parameters<typeof S.rosterQrAction>) => unwrap(S.rosterQrAction(...a));
export const checkinAction = (...a: Parameters<typeof S.checkinAction>) => unwrap(S.checkinAction(...a));
export const myNoteAction = (...a: Parameters<typeof S.myNoteAction>) => unwrap(S.myNoteAction(...a));
export const adminRateRowAction = (...a: Parameters<typeof S.adminRateRowAction>) => unwrap(S.adminRateRowAction(...a));
export const officeGetAction = (...a: Parameters<typeof S.officeGetAction>) => unwrap(S.officeGetAction(...a));
export const officeSetAction = (...a: Parameters<typeof S.officeSetAction>) => unwrap(S.officeSetAction(...a));
export const officeMonthAddAction = (...a: Parameters<typeof S.officeMonthAddAction>) => unwrap(S.officeMonthAddAction(...a));
export const officeMyMonthsAction = (...a: Parameters<typeof S.officeMyMonthsAction>) => unwrap(S.officeMyMonthsAction(...a));
export const parkingEventsAction = (...a: Parameters<typeof S.parkingEventsAction>) => unwrap(S.parkingEventsAction(...a));
export const parkingAddAction = (...a: Parameters<typeof S.parkingAddAction>) => unwrap(S.parkingAddAction(...a));
export const adminExpensesAction = (...a: Parameters<typeof S.adminExpensesAction>) => unwrap(S.adminExpensesAction(...a));
export const adminExpenseDecideAction = (...a: Parameters<typeof S.adminExpenseDecideAction>) => unwrap(S.adminExpenseDecideAction(...a));
export const receiptUrlAction = (...a: Parameters<typeof S.receiptUrlAction>) => unwrap(S.receiptUrlAction(...a));
export const adminExceptionsAction = (...a: Parameters<typeof S.adminExceptionsAction>) => unwrap(S.adminExceptionsAction(...a));
export const adminDataChecksAction = (...a: Parameters<typeof S.adminDataChecksAction>) => unwrap(S.adminDataChecksAction(...a));
export const adminTodayAction = (...a: Parameters<typeof S.adminTodayAction>) => unwrap(S.adminTodayAction(...a));
export const dayStepsGetAction = (...a: Parameters<typeof S.dayStepsGetAction>) => unwrap(S.dayStepsGetAction(...a));
export const dayStepsSetAction = (...a: Parameters<typeof S.dayStepsSetAction>) => unwrap(S.dayStepsSetAction(...a));
export const adminDayStepsAction = (...a: Parameters<typeof S.adminDayStepsAction>) => unwrap(S.adminDayStepsAction(...a));
export const adminManualMatchesAction = (...a: Parameters<typeof S.adminManualMatchesAction>) => unwrap(S.adminManualMatchesAction(...a));
export const rosterManualMarkAction = (...a: Parameters<typeof S.rosterManualMarkAction>) => unwrap(S.rosterManualMarkAction(...a));
export const adminSettingsAction = (...a: Parameters<typeof S.adminSettingsAction>) => unwrap(S.adminSettingsAction(...a));
export const adminSettingSetAction = (...a: Parameters<typeof S.adminSettingSetAction>) => unwrap(S.adminSettingSetAction(...a));
export const adminFeedbackAction = (...a: Parameters<typeof S.adminFeedbackAction>) => unwrap(S.adminFeedbackAction(...a));
export const feedbackPendingAction = (...a: Parameters<typeof S.feedbackPendingAction>) => unwrap(S.feedbackPendingAction(...a));
export const feedbackGiveAction = (...a: Parameters<typeof S.feedbackGiveAction>) => unwrap(S.feedbackGiveAction(...a));
