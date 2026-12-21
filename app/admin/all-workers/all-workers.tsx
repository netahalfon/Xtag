"use client"

import { useMemo, useState } from "react"
import { Input } from "@/components/ui/input"
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Search } from "lucide-react"
import type { User } from "@/types/user"
import { WorkerDetails } from "./worker-details"
import { BlacklistBadge, BlacklistControl } from "@/components/blacklist-control"
import type { BlacklistMark } from "@/lib/blacklist/types"
import { WorkerRatingCard } from "@/components/worker-rating-card"
import { OfficeControl } from "@/components/office-control"
import { ResetRequestsBanner, TempPasswordButton } from "@/components/temp-password-control"

const roleLabels: Record<User["role"], string> = {
  worker: "עובד",
  manager: "מנהל",
  admin: "אדמין",
}

interface AllWorkersProps {
  users: User[]
  blacklist?: BlacklistMark[]
}

export function AllWorkers({ users, blacklist = [] }: AllWorkersProps) {
  const [searchQuery, setSearchQuery] = useState("")
  // ⛔ 06.12: staff blacklist marks + "only listed" filter
  const [marks, setMarks] = useState<BlacklistMark[]>(blacklist)
  const [onlyListed, setOnlyListed] = useState(false)
  const markByWorker = useMemo(() => new Map(marks.filter((m) => m.worker_id).map((m) => [m.worker_id as string, m])), [marks])
  const unregistered = marks.filter((m) => !m.worker_id)
  const [selectedUser, setSelectedUser] = useState<User | null>(null)
  const [usersState, setUsersState] = useState<User[]>(users)

  const filteredUsers = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return usersState.filter(
      (u) =>
        (!onlyListed || markByWorker.has(u.id)) &&
        (u.full_name.toLowerCase().includes(q) ||
          String(u.employee_number ?? "").toLowerCase().includes(q))
    )
  }, [usersState, searchQuery, onlyListed, markByWorker])

  const handleRowClick = (user: User) => setSelectedUser(user)

  const handleUserUpdated = (updated: User) => {
    setUsersState((prev) => prev.map((u) => (u.id === updated.id ? updated : u)))
    setSelectedUser(updated)
  }

    const handleUserDeleted = (userId: string) => {
    setUsersState((prev) => prev.filter((u) => u.id !== userId))
    setSelectedUser(null)
  }

  if (selectedUser) {
    return (
      <>
        <div dir="rtl" className="mx-auto max-w-7xl px-6 pt-6 space-y-4">
          <div className="rounded-lg border border-orange-200 bg-orange-50/40 p-4">
            <div className="mb-2 font-semibold text-black">⭐ דירוג ואירועים (רק משרד רואה)</div>
            <WorkerRatingCard workerId={selectedUser.id} />
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
            <div className="mb-2 font-semibold text-black">🏢 עובד/ת משרד (שעות × תעריף)</div>
            <OfficeControl workerId={selectedUser.id} />
          </div>
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="mb-2 font-semibold text-black">🔑 סיסמה לפורטל</div>
            <TempPasswordButton userId={selectedUser.id} name={selectedUser.full_name} role={selectedUser.role} />
          </div>
          <div className="rounded-lg border border-red-200 bg-red-50/40 p-4">
            <div className="mb-2 font-semibold text-black">⛔ רשימה שחורה - צוות</div>
            <BlacklistControl workerId={selectedUser.id} mark={markByWorker.get(selectedUser.id)} isAdmin onChange={setMarks} />
          </div>
        </div>
      <WorkerDetails
        user={selectedUser}
        onBack={() => setSelectedUser(null)}
        onSaved={handleUserUpdated}
        onDeleted={handleUserDeleted}
      />
      </>
    )
  }

  return (
    <div dir="rtl" className="min-h-screen bg-white p-6">
      <div className="mx-auto max-w-7xl">
        <h1 className="mb-8 text-3xl font-bold text-black">כל העובדים</h1>
        <ResetRequestsBanner />

        <div className="sticky top-20 z-40 -mx-1 mb-4 bg-white px-1 py-3 relative">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            type="text"
            placeholder="    חיפוש לפי שם / מספר עובד..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pr-10 border-gray-200 focus:border-orange-500 focus:ring-orange-500"
          />
          <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-sm text-black">
            <input type="checkbox" checked={onlyListed} onChange={(e) => setOnlyListed(e.target.checked)} />
            ⛔ רק מי שברשימה השחורה ({marks.length})
          </label>
        </div>

        {onlyListed && unregistered.length > 0 ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50/40 p-3 text-sm text-black">
            <b>ברשימה ולא רשומים בפורטל ({unregistered.length}):</b>{" "}
            {unregistered.map((m) => m.full_name + (m.phone ? ` (${m.phone})` : "")).join(" · ")}
            <div className="text-xs text-gray-600">אם יירשמו, החסימה תתפוס אותם לפי הטלפון באקדמיה. ניהול שלהם: בדף השיבוץ באקדמיה.</div>
          </div>
        ) : null}

        {/* 📱 08.12 (Tamuz): on a phone the table was cut off → cards (tap = the worker's page) */}
        <div className="space-y-2 md:hidden">
          {filteredUsers.length === 0 ? (
            <div className="rounded-lg border p-6 text-center text-gray-500">לא נמצאו עובדים</div>
          ) : (
            filteredUsers.map((user) => (
              <div key={user.id} role="button" tabIndex={0} onClick={() => handleRowClick(user)}
                className="rounded-lg border bg-white p-3 active:bg-orange-50">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 font-semibold text-black">
                    {user.full_name} <BlacklistBadge mark={markByWorker.get(user.id)} className="ms-1" />
                  </div>
                  <span className="shrink-0 inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-medium text-orange-800">
                    {roleLabels[user.role]}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-gray-700">
                  <span>מס׳ {user.employee_number ?? "—"}</span>
                  <span>₪{user.salary_regular.toLocaleString()} רגיל</span>
                  {user.salary_manager ? <span>₪{user.salary_manager.toLocaleString()} מנהל</span> : null}
                </div>
                <div className="mt-1 truncate text-xs text-gray-500" dir="ltr">{user.email}</div>
              </div>
            ))
          )}
        </div>

        <div className="hidden md:block rounded-lg border border-gray-200">
          <table className="w-full caption-bottom text-sm">
            <TableHeader>
              <TableRow className="bg-gray-50">
                <TableHead className="sticky top-[144px] z-30 bg-gray-50 text-right text-black font-semibold shadow-sm">שם</TableHead>
                <TableHead className="sticky top-[144px] z-30 bg-gray-50 text-right text-black font-semibold shadow-sm">מספר עובד</TableHead>
                <TableHead className="sticky top-[144px] z-30 bg-gray-50 text-right text-black font-semibold shadow-sm">אימייל</TableHead>
                <TableHead className="sticky top-[144px] z-30 bg-gray-50 text-right text-black font-semibold shadow-sm">תפקיד</TableHead>
                <TableHead className="sticky top-[144px] z-30 bg-gray-50 text-right text-black font-semibold shadow-sm">שכר (רגיל)</TableHead>
                <TableHead className="sticky top-[144px] z-30 bg-gray-50 text-right text-black font-semibold shadow-sm">שכר (מנהל)</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {filteredUsers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-gray-500 py-8">
                    לא נמצאו עובדים
                  </TableCell>
                </TableRow>
              ) : (
                filteredUsers.map((user) => (
                  <TableRow
                    key={user.id}
                    onClick={() => handleRowClick(user)}
                    className="cursor-pointer hover:bg-orange-50 transition-colors"
                  >
                    <TableCell className="text-right font-medium text-black">
                      {user.full_name} <BlacklistBadge mark={markByWorker.get(user.id)} className="ms-1" />
                    </TableCell>
                    <TableCell className="text-right text-gray-700">{user.employee_number ?? "—"}</TableCell>
                    <TableCell className="text-right text-gray-700">{user.email}</TableCell>
                    <TableCell className="text-right">
                      <span className="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-medium text-orange-800">
                        {roleLabels[user.role]}
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-black">₪{user.salary_regular.toLocaleString()}</TableCell>
                    <TableCell className="text-right text-black">
                      {user.salary_manager !== null ? `₪${user.salary_manager.toLocaleString()}` : "0"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </table>
        </div>
      </div>
    </div>
  )
}
