"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableFooter,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Download } from "lucide-react";
import dynamic from "next/dynamic";

const TruncatedTooltip = dynamic(
  () =>
    import("@/components/truncated-tooltip").then((m) => m.TruncatedTooltip),
  { ssr: false },
);

export interface PayrollRow {
  fullName: string;
  phone: string;
  email: string;
  idNumber: string;
  employeeNumber: string;
  bankDetails: string;
  amountToPay: number;
  travelSum: number;
  parkingSum: number; // 🅿️ its own column (Tamuz 06.12), not inside travel
  totalSum: number;
  totalHours: number;
  totalShifts: number;
}

interface PayrollReportClientProps {
  initialMonth: number;
  initialYear: number;
  initialRows: PayrollRow[];
  bankAlerts: Record<string, string> | null; // 🏦 employee number → what changed; null = could not be checked
}

const HEBREW_MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

// Generate last 5 years including current year
const getCurrentYear = () => new Date().getFullYear();
const getYearOptions = () => {
  const currentYear = getCurrentYear();
  return Array.from({ length: 5 }, (_, i) => currentYear - i);
};

export function PayrollReportClient({
  initialMonth,
  initialYear,
  initialRows,
  bankAlerts,
}: PayrollReportClientProps) {
  const bankNote = (row: PayrollRow) =>
    bankAlerts?.[row.employeeNumber] ? (
      <div className="mt-1 text-xs font-semibold text-red-700">⚠️ הוחלף: {bankAlerts[row.employeeNumber]}</div>
    ) : null;
  const [selectedYear, setSelectedYear] = useState<number>(initialYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(initialMonth);
  const [rows, setRows] = useState<PayrollRow[]>(initialRows);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // 20.12: the file changed while downloading

  const years = getYearOptions();
  // 🔒 a finished month is locked at its first download (07.12)
  const [lock, setLock] = useState<{ locked_at: string; by: string | null } | null>(null);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  const monthEnded = `${selectedYear}-${String(selectedMonth).padStart(2, "0")}-01` < today.slice(0, 7) + "-01";

  // Fetch data when year or month changes
  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      setError(null);

      try {
        // Import the server action dynamically
        const { getPayrollReport } = await import("./actions");
        const data = await getPayrollReport({
          year: selectedYear,
          month: selectedMonth,
        });
        setRows(data);
        setNotice(null);
        const { getPayrollLock } = await import("./actions");
        setLock(await getPayrollLock({ year: selectedYear, month: selectedMonth }));
      } catch (err) {
        setError(err instanceof Error ? err.message : "שגיאה בטעינת נתונים");
        setRows([]);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [selectedYear, selectedMonth]);

  // Calculate totals
  const totals = rows.reduce(
    (acc, row) => ({
      amountToPay: acc.amountToPay + row.amountToPay,
      travelSum: acc.travelSum + row.travelSum,
      parkingSum: acc.parkingSum + row.parkingSum,
      totalSum: acc.totalSum + row.totalSum,
      totalHours: acc.totalHours + row.totalHours,
      totalShifts: acc.totalShifts + row.totalShifts,
    }),
    { amountToPay: 0, travelSum: 0, parkingSum: 0, totalSum: 0, totalHours: 0, totalShifts: 0 },
  );

  // Download CSV function
  const downloadCSV = async () => {
    if (monthEnded && !lock) {
      if (!window.confirm(`הורדת הדוח סוגרת את ${HEBREW_MONTHS[selectedMonth - 1]} ${selectedYear} לתשלום.
משמרת שתאושר מעכשיו לחודש הזה תיכנס לדוח של החודש שבו אושרה (לא תלך לאיבוד), ומשמרת ששולמה כבר לא תוכל לחזור ל"ממתין".
להמשיך?`)) return;
    }
    // 🔒 20.12: lock + build the file in one call, and write the file from what the database returned now
    const { lockAndGetPayroll } = await import("./actions");
    const r = await lockAndGetPayroll({ year: selectedYear, month: selectedMonth });
    if (r.error) { setError(r.error); return; }
    setLock(r.lock);
    const fresh = r.rows;
    const sum = (list: PayrollRow[]) =>
      Math.round(list.reduce((a, x) => a + x.totalSum, 0) * 100) / 100 + "|" + list.reduce((a, x) => a + x.totalShifts, 0);
    const changed = sum(fresh) !== sum(rows);
    setRows(fresh);
    if (changed) {
      setNotice("הדוח התעדכן בזמן ההורדה (נוספה או השתנתה משמרת). הקובץ שירד הוא המעודכן, ואלה גם המספרים שעל המסך עכשיו.");
    } else {
      setNotice(null);
    }
    const rows_ = fresh;
    const totals_ = fresh.reduce(
      (acc, row) => ({
        amountToPay: acc.amountToPay + row.amountToPay,
        travelSum: acc.travelSum + row.travelSum,
        parkingSum: acc.parkingSum + row.parkingSum,
        totalSum: acc.totalSum + row.totalSum,
        totalHours: acc.totalHours + row.totalHours,
        totalShifts: acc.totalShifts + row.totalShifts,
      }),
      { amountToPay: 0, travelSum: 0, parkingSum: 0, totalSum: 0, totalHours: 0, totalShifts: 0 },
    );
    const headers = [
      "שם מלא",
      "טלפון",
      "מייל",
      'ת"ז',
      "מס' עובד",
      "פרטי חשבון בנק",
      "סהכ שעות",
      "סהכ משמרות",
      "סכום לתשלום",
      "סכום נסיעות",
      "סכום חנייה",
      "סכום סופי",
    ];
    // 08.12: quote every text cell and neutralise formulas (=, +, -, @) so Excel never runs a worker-typed value
    const csvCell = (v: unknown) => {
      let t = String(v ?? "");
      if (/^[=+@-]/.test(t) || t.charCodeAt(0) === 9 || t.charCodeAt(0) === 13) t = "'" + t;
      return `"${t.replace(/"/g, '""')}"`;
    };
    const csvRows = [
      headers.join(","),
      ...rows_.map((row) =>
        [
          csvCell(row.fullName),
          csvCell(row.phone),
          csvCell(row.email),
          csvCell(row.idNumber),
          csvCell(row.employeeNumber),
          csvCell(row.bankDetails),
          row.totalHours,
          row.totalShifts,
          row.amountToPay,
          row.travelSum,
          row.parkingSum,
          row.totalSum,
        ].join(","),
      ),
      // Add totals row
      [
        '"סה"כ"',
        '""',
        '""',
        '""',
        '""',
        '""',
        totals_.totalHours,
        totals_.totalShifts,
        totals_.amountToPay,
        totals_.travelSum,
        totals_.parkingSum,
        totals_.totalSum,
      ].join(","),
    ];

    // Add BOM for Hebrew support in Excel
    const BOM = "\uFEFF";
    const csvContent = BOM + csvRows.join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);

    const fileName = `payroll_${selectedYear}-${String(selectedMonth).padStart(2, "0")}.csv`;
    link.setAttribute("href", url);
    link.setAttribute("download", fileName);
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <Card className="w-full" dir="rtl">
      <CardHeader>
        <CardTitle className="text-2xl">דוח שכר חודשי</CardTitle>
        <CardDescription>בחר חודש ושנה לצפייה בדוח השכר</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Controls */}
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[150px] space-y-2">
            <label className="text-sm font-medium">שנה</label>
            <Select
              value={selectedYear.toString()}
              onValueChange={(value) => setSelectedYear(Number.parseInt(value))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {years.map((year) => (
                  <SelectItem key={year} value={year.toString()}>
                    {year}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex-1 min-w-[150px] space-y-2">
            <label className="text-sm font-medium">חודש</label>
            <Select
              value={(selectedMonth - 1).toString()}
              onValueChange={(value) =>
                setSelectedMonth(Number.parseInt(value) + 1)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HEBREW_MONTHS.map((month, index) => (
                  <SelectItem key={index} value={index.toString()}>
                    {month}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button
            onClick={downloadCSV}
            disabled={rows.length === 0 || isLoading}
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            הורד CSV
          </Button>
        </div>

        {lock ? (
          <div className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-900">
            🔒 החודש נסגר לתשלום ב-{lock.locked_at}{lock.by ? ` (${lock.by})` : ""}. משמרות שאושרו אחרי זה מופיעות בדוח של החודש שבו אושרו.
          </div>
        ) : monthEnded ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            החודש הסתיים ועוד לא נסגר. הורדת ה-CSV תסגור אותו לתשלום.
          </div>
        ) : null}

        {/* 🏦 bank details that were replaced lately: call the worker before paying */}
        {!isLoading && bankAlerts === null ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            לא הצלחתי לבדוק אם פרטי בנק הוחלפו לאחרונה. לרענן את העמוד לפני תשלום.
          </div>
        ) : !isLoading && rows.some((r) => bankAlerts?.[r.employeeNumber]) ? (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
            ⚠️ פרטי בנק הוחלפו ב-35 הימים האחרונים אצל {rows.filter((r) => bankAlerts?.[r.employeeNumber]).map((r) => r.fullName).join(", ")}. לוודא בטלפון לפני תשלום.
          </div>
        ) : null}

        {/* Error State */}
        {notice && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <p className="text-sm font-medium">{notice}</p>
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-destructive bg-destructive/10 p-4 text-destructive">
            <p className="text-sm font-medium">{error}</p>
          </div>
        )}

        {/* Loading State */}
        {isLoading && (
          <div className="space-y-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        )}

        {/* Empty State */}
        {!isLoading && !error && rows.length === 0 && (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <p className="text-muted-foreground">
              לא נמצאו נתונים לחודש ושנה שנבחרו
            </p>
          </div>
        )}

        {/* Table */}
        {/* 📱 08.12 (Tamuz): on a phone the 11-column table ran off the screen → one card per worker + a total */}
        {!isLoading && !error && rows.length > 0 && (
          <div className="space-y-2 md:hidden">
            <div className="rounded-lg border-2 border-orange-300 bg-orange-50 p-3 text-sm">
              <div className="font-bold">סה״כ: ₪{totals.totalSum.toLocaleString("he-IL")}</div>
              <div className="text-gray-700">{rows.length} עובדים · {totals.totalShifts.toLocaleString("he-IL")} משמרות · {totals.totalHours.toLocaleString("he-IL")} שעות</div>
            </div>
            {rows.map((row, index) => (
              <div key={index} className="rounded-lg border bg-white p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 font-semibold truncate">{row.fullName}</div>
                  <div className="shrink-0 font-bold">₪{row.totalSum.toLocaleString("he-IL")}</div>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-gray-700">
                  <span>מס׳ {row.employeeNumber}</span>
                  <span>{row.totalShifts.toLocaleString("he-IL")} משמרות</span>
                  <span>{row.totalHours.toLocaleString("he-IL")} שעות</span>
                  <span>לתשלום ₪{row.amountToPay.toLocaleString("he-IL")}</span>
                  {row.parkingSum ? <span>🅿️ ₪{row.parkingSum.toLocaleString("he-IL")}</span> : null}
                </div>
                <div className="mt-1 text-xs text-gray-500">🏦 {row.bankDetails}</div>
                {bankNote(row)}
              </div>
            ))}
          </div>
        )}

        {!isLoading && !error && rows.length > 0 && (
          <div className="hidden md:block rounded-lg border">
            <table className="w-full caption-bottom text-sm">
              <TableHeader>
                <TableRow>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">שם מלא</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right w-24 shadow-sm">טלפון</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right w-28 shadow-sm">מייל</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right w-24 shadow-sm">ת"ז</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">מס' עובד</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">פרטי חשבון בנק</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">סהכ שעות</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">סהכ משמרות</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">סכום לתשלום</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">🅿️ חנייה</TableHead>
                  <TableHead className="sticky top-20 z-30 bg-background text-right shadow-sm">סכום סופי (כולל נסיעות וחנייה)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, index) => (
                  <TableRow key={index}>
                    <TableCell className="font-medium">
                      {row.fullName}
                    </TableCell>
                    <TableCell className="w-24 max-w-24">
                      <TruncatedTooltip text={row.phone} />
                    </TableCell>
                    <TableCell className="w-28 max-w-28">
                      <TruncatedTooltip text={row.email} />
                    </TableCell>
                    <TableCell className="w-24 max-w-24">
                      <TruncatedTooltip text={row.idNumber} />
                    </TableCell>
                    <TableCell>{row.employeeNumber}</TableCell>
                    <TableCell className="text-sm">{row.bankDetails}{bankNote(row)}</TableCell>
                    <TableCell>{row.totalHours.toLocaleString("he-IL")}</TableCell>
                    <TableCell>{row.totalShifts.toLocaleString("he-IL")}</TableCell>
                    <TableCell className="font-medium">
                      {row.amountToPay.toLocaleString("he-IL")}
                    </TableCell>
                    <TableCell>{row.parkingSum ? row.parkingSum.toLocaleString("he-IL") : ""}</TableCell>
                    <TableCell className="font-medium">
                      {row.totalSum.toLocaleString("he-IL")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={6} className="text-right font-bold">
                    סה"כ
                  </TableCell>
                  <TableCell className="font-bold">
                    {totals.totalHours.toLocaleString("he-IL")}
                  </TableCell>
                  <TableCell className="font-bold">
                    {totals.totalShifts.toLocaleString("he-IL")}
                  </TableCell>
                  <TableCell className="font-bold">
                    {totals.amountToPay.toLocaleString("he-IL")}
                  </TableCell>
                  <TableCell className="font-bold">
                    {totals.parkingSum ? totals.parkingSum.toLocaleString("he-IL") : ""}
                  </TableCell>
                  <TableCell className="font-bold">
                    {totals.totalSum.toLocaleString("he-IL")}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
