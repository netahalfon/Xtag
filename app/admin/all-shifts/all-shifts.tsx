"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { Search, Trash2 } from "lucide-react";
import type { Shift } from "@/types/shift";
import { updateShift, deleteShift, approveShifts } from "./actions";
import { ShiftDetailPanel } from "./shift-detail-panel";
import { overlapsOf } from "@/lib/shift-overlap";

import dynamic from "next/dynamic";

const TruncatedTooltip = dynamic(
  () =>
    import("@/components/truncated-tooltip").then((m) => m.TruncatedTooltip),
  { ssr: false },
);

const roleLabels: Record<Shift["role"], string> = {
  worker: "עובד",
  manager: "מנהל",
  office: "משרד",
};

const statusLabels: Record<Shift["status"], string> = {
  pending: "ממתין",
  approved: "מאושר",
  rejected: "נדחה",
};

const statusStyles: Record<Shift["status"], string> = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
};

interface AllShiftsProps {
  shifts: Shift[];
}

// 🧭 19.12 (Tamuz): where the shift came from
const formatILStamp = (value: string | null) => {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);
};
const sourceLabel = (s: Shift) => {
  const src = s.source;
  if (!src) return { head: "—", sub: "" };
  const when = formatILStamp(src.at);
  if (src.kind === "roster") return { head: "📋 הזנה מאירוע", sub: [src.by, when].filter(Boolean).join(" · ") };
  return { head: "✍️ ידני", sub: [src.by ? "מנהל/ת: " + src.by : "", when].filter(Boolean).join(" · ") };
};

const formatILDate = (value: string | Date) => {
  const d = typeof value === "string" ? new Date(value) : value;

  return new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit", // 👈 שינוי כאן
  }).format(d);
};

/** ⚠️ 31.12: the other shift(s) on the same hours, in words */
export function OverlapNote({ shift, hits }: { shift: Shift; hits?: Shift[] }) {
  if (!hits?.length) return null;
  const hrs = (s: Shift) => `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`;
  return (
    <div className="mt-1 whitespace-normal break-words rounded bg-amber-100 px-2 py-1 text-xs text-amber-900">
      ⚠️ חופפת למשמרת אחרת. זו: <bdi dir="ltr" className="whitespace-nowrap">{hrs(shift)}</bdi>.{" "}
      {hits.map((h) => (
        <span key={h.id}>השנייה: <bdi dir="ltr" className="whitespace-nowrap">{hrs(h)}</bdi>{h.shift_date !== shift.shift_date ? ` (${formatILDate(h.shift_date)})` : ""}, {h.event_name || "משרד"}, {statusLabels[h.status]}. </span>
      ))}
    </div>
  );
}

export function AllShifts({ shifts: initialShifts }: AllShiftsProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [shifts, setShifts] = useState<Shift[]>(initialShifts);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [shiftToDelete, setShiftToDelete] = useState<string | null>(null);
  const [selectedShift, setSelectedShift] = useState<Shift | null>(null);
  const [detailPanelOpen, setDetailPanelOpen] = useState(false);
  // ✅ 19.12 (Tamuz): approve several waiting shifts at once
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [approveOpen, setApproveOpen] = useState(false);
  const [approving, setApproving] = useState(false);

  const filteredShifts = shifts.filter((shift) => {
    const workerName = shift.worker?.full_name || "";
    const query = searchQuery.toLowerCase();
    const matchesSearch =
      workerName.toLowerCase().includes(query) ||
      shift.event_name.toLowerCase().includes(query);
    const matchesStatus =
      statusFilter === "all" || shift.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const overlaps = useMemo(() => overlapsOf(shifts), [shifts]);
  const visiblePending = filteredShifts.filter((s) => s.status === "pending");
  const pickedRows = shifts.filter((s) => picked.has(s.id) && s.status === "pending");
  const pickedOverlap = pickedRows.filter((s) => overlaps.has(s.id)).length;
  const pickedTotal = pickedRows.reduce((a, s) => a + (Number(s.shift_pay_total) || 0), 0);
  const allVisiblePicked = visiblePending.length > 0 && visiblePending.every((s) => picked.has(s.id));
  const togglePick = (id: string) =>
    setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAllVisible = () =>
    setPicked((prev) => {
      const n = new Set(prev);
      if (allVisiblePicked) visiblePending.forEach((s) => n.delete(s.id)); else visiblePending.forEach((s) => n.add(s.id));
      return n;
    });
  const handleApprovePicked = async () => {
    setApproving(true);
    const res = await approveShifts(pickedRows.map((s) => s.id));
    setApproving(false);
    setApproveOpen(false);
    if (!res.ok) { window.alert(res.error); return; }
    const done = new Set(res.approved);
    setShifts((prev) => prev.map((s) => (done.has(s.id) ? { ...s, status: "approved" as const } : s)));
    setPicked(new Set());
    const skipped = res.skipped ?? [];
    const missed = pickedRows.length - done.size - skipped.length;
    const lines: string[] = [];
    if (skipped.length) {
      const fmt = (d: string) => (d ? d.slice(8, 10) + "." + d.slice(5, 7) : "");
      lines.push(`${skipped.length} לא אושרו כי אין בהן תעריף או סכום לתשלום (העובד/ת היה מקבל/ת ₪0):`);
      skipped.slice(0, 15).forEach((s) => lines.push(`• ${s.name || "בלי שם"} ${fmt(s.date)}`));
      if (skipped.length > 15) lines.push(`ועוד ${skipped.length - 15}.`);
      lines.push("פותחים כל אחת, מתקנים תעריף או סכום, ומאשרים לבד.");
    }
    if (missed > 0) lines.push(`${missed} כבר לא היו בהמתנה (מישהו שינה אותן בינתיים), ולא נגעתי בהן.`);
    if (lines.length) window.alert([`אושרו ${done.size}.`, ...lines].join("\n"));
  };
  const handleRowClick = (shift: Shift) => {
    setSelectedShift(shift);
    setDetailPanelOpen(true);
  };

  const handleShiftSave = async (updatedShift: Shift) => {
    const res = await updateShift(updatedShift);
    if (!res.ok) { window.alert(res.error); return; }
    setShifts((prevShifts) =>
      prevShifts.map((s) => (s.id === updatedShift.id ? updatedShift : s)),
    );
    setSelectedShift(updatedShift);
  };

  const handleDeleteClick = (e: React.MouseEvent, shiftId: string) => {
    e.stopPropagation();
    setShiftToDelete(shiftId);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!shiftToDelete) return;
    const res = await deleteShift(shiftToDelete);
    if (!res.ok) { window.alert(res.error); setDeleteDialogOpen(false); setShiftToDelete(null); return; }
    setShifts((prevShifts) =>
      prevShifts.filter((shift) => shift.id !== shiftToDelete),
    );
    if (selectedShift?.id === shiftToDelete) {
      setDetailPanelOpen(false);
      setSelectedShift(null);
    }
    setDeleteDialogOpen(false);
    setShiftToDelete(null);
  };

  const handleDeleteCancel = () => {
    setDeleteDialogOpen(false);
    setShiftToDelete(null);
  };

  return (
    <div dir="rtl" className="min-h-screen bg-background p-3 sm:p-6">
      <div className="mx-auto max-w-450">
        <h1 className="mb-4 sm:mb-8 text-2xl sm:text-3xl font-bold text-foreground">כל המשמרות</h1>

        {/* Search Input + Status Filter */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
          <div className="relative w-full sm:flex-1">
            <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              placeholder="חיפוש לפי שם עובד או שם כנס..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pr-10 border-input focus:border-orange-500 focus:ring-orange-500"
            />
          </div>
          <Select
            dir="rtl"
            value={statusFilter}
            onValueChange={setStatusFilter}
          >
            <SelectTrigger className="w-full sm:w-44 border-input focus:border-orange-500 focus:ring-orange-500">
              <SelectValue placeholder="סינון לפי סטטוס" />
            </SelectTrigger>
            <SelectContent dir="rtl">
              <SelectItem value="all">הכל</SelectItem>
              <SelectItem value="pending">ממתין</SelectItem>
              <SelectItem value="approved">מאושר</SelectItem>
              <SelectItem value="rejected">נדחה</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* ✅ 19.12: approve the marked shifts in one go */}
        {pickedRows.length > 0 && (
          <div className="sticky top-16 z-40 mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3">
            <span className="font-semibold">סומנו {pickedRows.length} משמרות · ₪{pickedTotal.toFixed(2)}</span>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setApproveOpen(true)}>
              ✓ לאשר {pickedRows.length} משמרות
            </Button>
            <Button variant="outline" onClick={() => setPicked(new Set())}>ניקוי סימון</Button>
          </div>
        )}
        {visiblePending.length > 0 && (
          <label className="mb-3 flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground md:hidden">
            <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={allVisiblePicked} onChange={toggleAllVisible} />
            לסמן את כל הממתינות שברשימה ({visiblePending.length})
          </label>
        )}

        {/* 📱 07.12 (Tamuz): on a phone the 15-column table ran off the screen → cards instead (tap = details) */}
        <div className="space-y-2 md:hidden">
          {filteredShifts.length === 0 ? (
            <div className="rounded-lg border p-6 text-center text-muted-foreground">לא נמצאו משמרות</div>
          ) : (
            filteredShifts.map((shift) => (
              <div
                key={shift.id}
                role="button"
                tabIndex={0}
                onClick={() => handleRowClick(shift)}
                className="rounded-lg border bg-white p-3 active:bg-muted/50"
              >
                <div className="flex items-start justify-between gap-2">
                  {shift.status === "pending" && (
                    <input
                      type="checkbox"
                      aria-label="לסמן לאישור"
                      className="mt-1 h-5 w-5 shrink-0 accent-emerald-600"
                      checked={picked.has(shift.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => togglePick(shift.id)}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{shift.worker?.full_name || "לא ידוע"}</div>
                    <div className="text-sm text-muted-foreground truncate">{shift.event_name}</div>
                    <div className="text-xs text-muted-foreground truncate">{sourceLabel(shift).head} {sourceLabel(shift).sub}</div>
                    <OverlapNote shift={shift} hits={overlaps.get(shift.id)} />
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[shift.status]}`}>
                      {statusLabels[shift.status]}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteClick(e, shift.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-red-500 text-red-500"
                      aria-label="מחק"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span>📅 {formatILDate(shift.shift_date)}</span>
                  <span dir="ltr">{shift.start_time.slice(0, 5)}–{shift.end_time.slice(0, 5)}</span>
                  <span>{shift.total_hours.toFixed(2)} ש׳</span>
                  <span className="font-bold">₪{shift.shift_pay_total.toFixed(2)}</span>
                  <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs text-orange-800">{roleLabels[shift.role]}</span>
                </div>
                {shift.notes?.trim() ? <div className="mt-1 text-xs text-muted-foreground truncate">📝 {shift.notes}</div> : null}
              </div>
            ))
          )}
        </div>

        {/* Shifts Table (computer) */}
        <div className="hidden md:block rounded-lg border border-border">
          <table className="table-fixed w-full caption-bottom text-sm">
            <TableHeader>
              <TableRow className="bg-muted">
                <TableHead className="sticky top-20 z-30 bg-muted text-right w-10 shadow-sm">
                  <input
                    type="checkbox"
                    aria-label="לסמן את כל הממתינות שברשימה"
                    title="לסמן את כל הממתינות שברשימה"
                    className="h-4 w-4 accent-emerald-600"
                    disabled={visiblePending.length === 0}
                    checked={allVisiblePicked}
                    onChange={toggleAllVisible}
                  />
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-24 shadow-sm">
                  תאריך
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-[200px] shadow-sm">
                  שם הכנס
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-32.5 shadow-sm">
                  שם העובד
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-21.25 shadow-sm">
                  מספר עובד
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-17.5 shadow-sm">
                  תפקיד
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-20 shadow-sm">
                  התחלה
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-20 shadow-sm">
                  סיום
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-18.75 shadow-sm">
                  {'סה"כ שעות'}
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-18.75 shadow-sm">
                  שכר שעתי
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-16.25 shadow-sm">
                  בונוס
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-20 shadow-sm">
                  נסיעות
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-22.5 shadow-sm">
                  {'סה"כ '}
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-18.75 shadow-sm">
                  סטטוס
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-44 shadow-sm">
                  הערות · מקור
                </TableHead>
                <TableHead className="sticky top-20 z-30 bg-muted text-right text-foreground font-semibold w-12.5 shadow-sm">
                  <span className="sr-only">פעולות</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredShifts.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={16}
                    className="text-center text-muted-foreground py-8"
                  >
                    לא נמצאו משמרות
                  </TableCell>
                </TableRow>
              ) : (
                filteredShifts.map((shift) => {
                  const workerName = shift.worker?.full_name || "לא ידוע";
                  const employeeNumber = shift.worker?.employee_number || "---";

                  return (
                    <TableRow
                      key={shift.id}
                      className="hover:bg-muted/50 cursor-pointer"
                      onClick={() => handleRowClick(shift)}
                    >
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        {shift.status === "pending" ? (
                          <input
                            type="checkbox"
                            aria-label="לסמן לאישור"
                            className="h-4 w-4 accent-emerald-600"
                            checked={picked.has(shift.id)}
                            onChange={() => togglePick(shift.id)}
                          />
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right text-foreground whitespace-nowrap">
                        {formatILDate(shift.shift_date)}
                      </TableCell>
                      <TableCell className="text-right text-foreground">
                        <TruncatedTooltip text={shift.event_name} />
                        <OverlapNote shift={shift} hits={overlaps.get(shift.id)} />
                      </TableCell>
                      <TableCell className="text-right text-foreground">
                        <span className="block truncate max-w-full">
                          {workerName}
                        </span>
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {employeeNumber}
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-medium text-orange-800">
                          {roleLabels[shift.role]}
                        </span>
                      </TableCell>
                      <TableCell className="text-right text-foreground whitespace-nowrap">
                        {shift.start_time.slice(0, 5)}
                      </TableCell>
                      <TableCell className="text-right text-foreground whitespace-nowrap">
                        {shift.end_time.slice(0, 5)}
                      </TableCell>
                      <TableCell className="text-right text-foreground font-medium">
                        {shift.total_hours.toFixed(2)}
                      </TableCell>
                      <TableCell className="text-right text-foreground whitespace-nowrap">
                        {"₪"}
                        {shift.hourly_rate}
                      </TableCell>
                      <TableCell className="text-right text-foreground whitespace-nowrap">
                        {"₪"}
                        {shift.wage_bonus}
                      </TableCell>
                      <TableCell className="text-right text-foreground whitespace-nowrap">
                        {"₪"}
                        {shift.travel_amount}
                      </TableCell>
                      <TableCell className="text-right text-foreground font-bold whitespace-nowrap">
                        {"₪"}
                        {shift.shift_pay_total.toFixed(2)}
                      </TableCell>
                      <TableCell className="text-right">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[shift.status]}`}
                        >
                          {statusLabels[shift.status]}
                        </span>
                      </TableCell>
                      <TableCell className="text-right text-foreground">
                        {shift.notes?.trim() && shift.notes.trim() !== "📋 מהצוות באקדמיה" ? (
                          <TruncatedTooltip text={shift.notes} />
                        ) : null}
                        {/* 🧭 19.12: where it came from (who, when) */}
                        <div className="truncate text-xs text-muted-foreground" title={`${sourceLabel(shift).head} ${sourceLabel(shift).sub}`}>
                          {sourceLabel(shift).head}{sourceLabel(shift).sub ? " · " + sourceLabel(shift).sub : ""}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <button
                          type="button"
                          onClick={(e) => handleDeleteClick(e, shift.id)}
                          className="inline-flex items-center justify-center rounded-md border border-red-500 text-red-500 hover:bg-red-50 h-8 w-8"
                          aria-label="מחק"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </table>
        </div>
      </div>

      {/* Shift Detail / Edit Panel */}
      <ShiftDetailPanel
        shift={selectedShift}
        open={detailPanelOpen}
        onOpenChange={setDetailPanelOpen}
        onSave={handleShiftSave}
        warning={selectedShift && overlaps.has(selectedShift.id) ? <OverlapNote shift={selectedShift} hits={overlaps.get(selectedShift.id)} /> : null}
      />

      {/* ✅ 19.12: confirm approving the marked shifts */}
      <AlertDialog open={approveOpen} onOpenChange={(o) => !approving && setApproveOpen(o)}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>לאשר {pickedRows.length} משמרות?</AlertDialogTitle>
            <AlertDialogDescription>
              {`סה"כ ₪${pickedTotal.toFixed(2)}. כל עובד/ת יקבל/תקבל מייל שהמשמרת אושרה, והמשמרות ייכנסו לדוח השכר.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pickedOverlap ? (
            <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
              ⚠️ {pickedOverlap === 1 ? "משמרת אחת חופפת" : `${pickedOverlap} משמרות חופפות`} למשמרת אחרת של אותו אדם. כדאי לבדוק לפני האישור, כדי לא לשלם פעמיים על אותן שעות.
            </div>
          ) : null}
          <div className="max-h-60 overflow-auto rounded border text-sm">
            {pickedRows.map((s) => (
              <div key={s.id} className="border-b px-2 py-1 last:border-b-0">
                <div className="flex justify-between gap-2">
                  <span className="truncate">{formatILDate(s.shift_date)} · {s.worker?.full_name || "לא ידוע"}</span>
                  <span className="shrink-0">₪{Number(s.shift_pay_total).toFixed(2)}</span>
                </div>
                <OverlapNote shift={s} hits={overlaps.get(s.id)} />
              </div>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={approving}>לא</AlertDialogCancel>
            <AlertDialogAction
              disabled={approving}
              onClick={(e) => { e.preventDefault(); handleApprovePicked(); }}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              {approving ? "מאשר…" : "כן, לאשר"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>{"האם אתה בטוח?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {"פעולה זו תמחק את המשמרת לצמיתות ולא ניתן לשחזר אותה."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleDeleteCancel}>
              לא
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteConfirm}
              className="bg-red-500 hover:bg-red-600"
            >
              {"כן, מחק"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
