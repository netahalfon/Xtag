// 08.12: the client-facing booking actions — each server action returns its error; here it is thrown again (Hebrew text).
import * as S from "./server-actions";
export type { Board, BoardSlot, MyRequest, AdminRequest, BookingSlot } from "./server-actions";

type ActErr = { __error: string };
async function unwrap<T>(p: Promise<T | ActErr>): Promise<T> {
  const r = await p;
  if (r && typeof r === "object" && "__error" in (r as any)) throw new Error((r as any).__error);
  return r as T;
}

export const bookingEligibleAction = () => unwrap(S.bookingEligibleAction());
export const bookingBoardAction = () => unwrap(S.bookingBoardAction());
export const bookingRequestAction = (...a: Parameters<typeof S.bookingRequestAction>) => unwrap(S.bookingRequestAction(...a));
export const bookingCancelAction = (...a: Parameters<typeof S.bookingCancelAction>) => unwrap(S.bookingCancelAction(...a));
export const bookingAdminListAction = () => unwrap(S.bookingAdminListAction());
export const bookingDecideAction = (...a: Parameters<typeof S.bookingDecideAction>) => unwrap(S.bookingDecideAction(...a));
export const bookingAdminCancelAction = (...a: Parameters<typeof S.bookingAdminCancelAction>) => unwrap(S.bookingAdminCancelAction(...a));
