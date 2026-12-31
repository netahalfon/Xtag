"use server";

import type { PayrollRow } from "./payroll-report-client";
import { createClient } from "@/lib/supabase/server";

// The exact row shape returned from the RPC function
type PayrollReportRpcRow = {
  full_name: string | null;
  phone: string | null;
  email: string | null;
  id_number: string | null;
  employee_number: string | number | null;
  bank_account_number: string | null;
  bank_name: string | null;
  bank_branch_number: string | null;
  amount_to_pay: number | string | null;
  travel_sum: number | string | null;
  total_sum: number | string | null;
  total_hours: number | string | null;
  total_shifts: number | string | null;
};

function getMonthRange(year: number, month: number) {
  // month: 1–12
  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 1));

  const toDate = (d: Date) => d.toISOString().slice(0, 10);

  return {
    from_date: toDate(from),
    to_date: toDate(to),
  };
}

export async function getPayrollReport({
  year,
  month,
}: {
  year: number;
  month: number;
}): Promise<PayrollRow[]> {
  const supabase = await createClient();
  const { from_date, to_date } = getMonthRange(year, month);

  const { data, error } = await supabase.rpc("payroll_report_v4", {
    from_date,
    to_date,
  });

  if (error) throw new Error(error.message);

  return toPayrollRows((data ?? []) as PayrollReportRpcRow[]);
}

function toPayrollRows(rows: PayrollReportRpcRow[]): PayrollRow[] {
  return rows.map((row) => ({
    fullName: row.full_name ?? "",
    phone: row.phone ?? "",
    email: row.email ?? "",
    idNumber: row.id_number ?? "",
    employeeNumber: row.employee_number?.toString() ?? "",
    bankDetails: `${row.bank_name ?? ""} | ${row.bank_branch_number ?? ""} | ${
      row.bank_account_number ?? ""
    }`,
    amountToPay: Number(row.amount_to_pay ?? 0),
    travelSum: Number(row.travel_sum ?? 0),
    parkingSum: Number((row as any).parking_sum ?? 0), // 🅿️ approved parking, its own column
    totalSum: Number(row.total_sum ?? 0),
    totalHours: Number(row.total_hours ?? 0),
    totalShifts: Number(row.total_shifts ?? 0),
  }));
}

// 🏦 31.12: whose bank details were replaced in the last 35 days (admin_data_checks, SQL 051), by employee number.
// null = the check itself failed, so the page can say so instead of looking clean.
export async function getBankAlerts(): Promise<Record<string, string> | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_data_checks");
  if (error || !Array.isArray(data)) return null;
  const out: Record<string, string> = {};
  for (const x of data as { kind: string; detail: string }[]) {
    const m = x.kind === "bank" ? /\((\d+)\) · (.+)$/.exec(x.detail) : null;
    if (m) out[m[1]] = out[m[1]] ? `${out[m[1]]} | ${m[2]}` : m[2];
  }
  return out;
}

// 🔒 07.12 (deep review): downloading a finished month's payroll locks it. A shift approved after that goes to the
// month it was approved in (so it's paid next time, never lost); a paid shift can't be un-approved. Returns, never throws.
export type PayrollLock = { locked_at: string; by: string | null } | null;
function monthStart(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}-01`;
}
export async function getPayrollLock({ year, month }: { year: number; month: number }): Promise<PayrollLock> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("payroll_lock_info", { p_month: monthStart(year, month) });
  if (error) return null;
  return (data ?? null) as PayrollLock;
}

// 🔒 20.12 (031): lock the month (if it ended) and build the file in ONE database call, so a shift approved at
// the same moment is either in this file or goes to next month. Never "paid" without being in a file.
export async function lockAndGetPayroll({ year, month }: { year: number; month: number }): Promise<{
  lock: PayrollLock; rows: PayrollRow[]; error?: string;
}> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("payroll_lock_report", { p_month: monthStart(year, month) });
  if (error) return { lock: null, rows: [], error: "לא הצלחתי להכין את הדוח: " + error.message };
  const d = (data ?? {}) as { lock?: PayrollLock; rows?: PayrollReportRpcRow[] };
  return { lock: (d.lock ?? null) as PayrollLock, rows: toPayrollRows(d.rows ?? []) };
}
