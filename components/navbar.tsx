"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Menu, X } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import LogoutModal from "./logout-modal";

const navItemsWorker = [
  { name: "המשכורת שלי", href: "/worker/my-salary" },
  { name: "פניות", href: "/worker/inquiries" },
  { name: "פרופיל", href: "/worker/settings" },
  { name: "📄 המסמכים שלי", href: "/worker/documents" },
];

const navItemsManager = [
  ...navItemsWorker,
  { name: "📋 הזנה מאירוע", href: "/manager/event-entry" },
  { name: "🕓 הזנה בדיעבד", href: "/manager/retro-entry" },
  { name: "🧭 איך היה האירוע", href: "/manager/debrief" },
  { name: "הוספת משמרת", href: "/manager/add-shifts" },
  { name: "🅿️ חנייה", href: "/manager/parking" },
  { name: "📖 מדריך למנהל צוות", href: "/manager/guide" },
];

const navItemsAdmin = [
  ...navItemsManager,
  { name: "📍 היום באירועים", href: "/admin/today" },
  { name: "משמרות", href: "/admin/all-shifts" },
  { name: "עובדים", href: "/admin/all-workers" },
  { name: "ניהול פניות", href: "/admin/inquiries" },
  { name: "📄 מסמכי עובדים", href: "/admin/documents" },
  { name: "טפסי 101", href: "/admin/forms101" },
  { name: "משכורות", href: "/admin/payroll" },
  { name: "🚨 חריגים", href: "/admin/exceptions" },
  { name: "🅿️ החזרים", href: "/admin/expenses" },
  { name: "🙋 בקשות שיבוץ", href: "/admin/booking" },
];

type Role = "worker" | "manager" | "admin" | null;
type Item = { name: string; href: string };

// 🧭 07.12 (Tamuz): the admin menu was ~1,600px wide and pushed the whole page sideways.
// On a computer the items are grouped: the worker's own items stay visible, the rest open from 2 short menus.
const managerExtra = navItemsManager.slice(navItemsWorker.length);
const adminExtra = navItemsAdmin.slice(navItemsManager.length);
// 🙋 08.12: only the team managers in the booking priority list see "בקשת שיבוץ" (booking_eligible RPC)
const bookingItem: Item = { name: "🙋 בקשת שיבוץ", href: "/manager/booking" };

function NavDropdown({ label, items, pathname }: { label: string; items: Item[]; pathname: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  const active = items.some((i) => pathname === i.href || pathname.startsWith(i.href + "/"));
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className={cn("inline-flex items-center gap-1 rounded-full px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
          active || open ? "bg-orange-50 text-slate-900" : "text-slate-900 hover:bg-orange-50")}>
        {label} <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div dir="rtl" className="absolute end-0 top-full z-50 mt-1 min-w-48 rounded-xl border border-gray-200 bg-white p-1 shadow-lg">
          {items.map((item) => (
            <Link key={item.href} href={item.href}
              className={cn("block rounded-lg px-3 py-2 text-sm no-underline whitespace-nowrap",
                pathname === item.href ? "bg-orange-50 font-semibold text-slate-900" : "text-slate-900 hover:bg-orange-50")}>
              {item.name}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();

  const [user, setUser] = useState<any>(null);
  const [role, setRole] = useState<Role>(null);
  const [canBook, setCanBook] = useState(false);
  // 📄 08.12: missing/rejected documents (101 per year, ID, discharge) → a strip under the menu
  const [docs, setDocs] = useState<{ urge: boolean; blocked: boolean; tax_year: number; tax_due?: string | null } | null>(null);
  // 🧭 31.12: events this manager ran in the last 14 days that nobody wrote about → a strip under the menu
  const [due, setDue] = useState(0);
  const mgrItems = canBook ? [bookingItem, ...managerExtra] : managerExtra;

  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const navItems = useMemo(() => {
    if (!user || !role) return [];
    if (role === "admin") return navItemsAdmin;
    if (role === "manager") return navItemsManager;
    return navItemsWorker;
  }, [user, role]);

  const closeMenu = () => setMenuOpen(false);

  useEffect(() => { setMenuOpen(false); }, [pathname]);
  // re-read on every page change: an upload on /worker/documents clears the strip right away
  useEffect(() => {
    if (!user) return;
    createClient().rpc("docs_status").then(({ data: ds }) =>
      setDocs(ds ? { urge: !!ds.urge, blocked: !!ds.blocked, tax_year: ds.tax_year, tax_due: ds.missing?.length === 1 ? ds.tax_due : null } : null));
  }, [user, pathname]);
  useEffect(() => {
    if (!user || role !== "manager") { setDue(0); return; }
    createClient().rpc("debrief_due").then(({ data: n }) => setDue(Number(n) || 0)); // a failure shows nothing
  }, [user, role, pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [menuOpen]);

  const handleLogoutButton = () => {
    setShowLogoutModal(true);
    closeMenu();
  };

  const handleConfirmLogout = async () => {
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      setShowLogoutModal(false);
      router.push("/auth/login");
    } catch (err) {
      console.error("Logout failed:", err);
    }
  };

  const handleCancelLogout = () => setShowLogoutModal(false);

  useEffect(() => {
    const supabase = createClient();

    const fetchUserAndRole = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      setUser(user);

      if (!user) {
        setRole(null);
        setCanBook(false);
        setDocs(null);
        return;
      }

      const { data, error } = await supabase
        .from("users")
        .select("role")
        .eq("id", user.id)
        .single();

      if (error) {
        console.error("Failed to fetch role:", error);
        setRole(null);
        return;
      }

      setRole((data?.role as Role) ?? null);
      const { data: ok } = await supabase.rpc("booking_eligible");
      setCanBook(!!ok);
    };

    fetchUserAndRole();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      fetchUserAndRole();
    });

    return () => subscription.unsubscribe();
  }, []);

  return (
    <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-20 items-center justify-between">
          {/* Logo */}
          <Link href="/worker/my-salary" prefetch={false} className="flex-shrink-0">
            <img
              src="/xtag-icon.svg"
              alt="Xtag Logo"
              height="35"
              width="80"
              className="h-8"
            />
          </Link>

          {/* Desktop Navigation (single render) */}
          {user && (
            <nav className="hidden md:flex min-w-0 flex-1 items-center justify-end gap-1">
              {navItemsWorker.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className={cn(
                    "inline-flex items-center justify-center rounded-full px-3 py-2 text-sm font-medium no-underline transition-colors whitespace-nowrap",
                    pathname === item.href
                      ? "bg-orange-50 text-slate-900"
                      : "text-slate-900 hover:bg-orange-50"
                  )}
                >
                  {item.name}
                </Link>
              ))}
              {role === "manager" || role === "admin" ? <NavDropdown label="📋 אירועים" items={mgrItems} pathname={pathname} /> : null}
              {role === "admin" ? <NavDropdown label="⚙️ ניהול" items={adminExtra} pathname={pathname} /> : null}

              <button
                onClick={handleLogoutButton}
                className="ms-1 rounded-full px-4 py-2 text-sm font-medium text-orange-600 border-2 border-orange-600 hover:bg-orange-600 hover:text-white transition-colors whitespace-nowrap"
              >
                התנתקות
              </button>
            </nav>
          )}

          {/* Mobile toggle */}
          {user && (
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="md:hidden p-2 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
              aria-label="Toggle menu"
            >
              {menuOpen ? (
                <X className="h-6 w-6" />
              ) : (
                <Menu className="h-6 w-6" />
              )}
            </button>
          )}
        </div>

        {/* 📱 08.12 (Tamuz): the admin menu (~17 items) was taller than the phone and the header is pinned,
            so the bottom items couldn't be reached. Now: its own scroll area up to the screen's bottom,
            grouped by section, compact rows; the page behind doesn't scroll while it's open. */}
        {user && menuOpen && (
          <div className="md:hidden border-t border-gray-200 max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain pb-6">
            <nav className="flex flex-col pt-2">
              {[
                { title: "", items: navItemsWorker },
                { title: "📋 אירועים", items: role === "manager" || role === "admin" ? mgrItems : [] },
                { title: "⚙️ ניהול", items: role === "admin" ? adminExtra : [] },
              ].filter((g) => g.items.length).map((g) => (
                <div key={g.title || "me"} className="py-1">
                  {g.title ? <div className="px-4 pt-2 pb-1 text-xs font-semibold text-gray-500">{g.title}</div> : null}
                  {g.items.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={closeMenu}
                      className={cn(
                        "block rounded-lg mx-2 px-3 py-2.5 text-base no-underline",
                        pathname === item.href ? "bg-orange-50 font-semibold text-slate-900" : "text-slate-900 active:bg-orange-50"
                      )}
                    >
                      {item.name}
                    </Link>
                  ))}
                </div>
              ))}

              <button
                onClick={handleLogoutButton}
                className="mt-3 mx-4 rounded-full px-6 py-2.5 text-base font-medium text-orange-600 border-2 border-orange-600 active:bg-orange-50 text-center"
              >
                התנתקות
              </button>
            </nav>
          </div>
        )}
      </div>

      {user && docs && (docs.urge || docs.blocked) && pathname !== "/worker/documents" ? (
        <Link href="/worker/documents" dir="rtl"
          className={cn("block px-4 py-2 text-center text-sm font-medium no-underline",
            docs.blocked ? "bg-red-600 text-white" : "bg-amber-100 text-amber-900")}>
          {docs.blocked
            ? `⛔ חסרים מסמכים לשנת ${docs.tax_year}. בלעדיהם אי אפשר להשתבץ לאירועים מ-1.1.2027. להשלמה ←`
            : docs.tax_due ? `🧮 צריך להעלות אישור תיאום מס לשנת ${docs.tax_year}, עד ${docs.tax_due.split("-").reverse().map(Number).join(".")}. להעלאה ←`
            : "📄 חסר טופס 101 לשנה הנוכחית. להשלמה ←"}
        </Link>
      ) : null}

      {due > 0 && pathname !== "/manager/debrief" && pathname !== "/manager/event-entry" ? (
        <Link href="/manager/debrief" dir="rtl" className="block bg-orange-100 px-4 py-2 text-center text-sm font-medium text-orange-900 no-underline">
          {due === 1 ? "🧭 אירוע אחד שניהלת מחכה לדיווח. לוקח דקה ←" : `🧭 ${due} אירועים שניהלת מחכים לדיווח. דקה לכל אחד ←`}
        </Link>
      ) : null}

      {showLogoutModal && (
        <LogoutModal
          onConfirm={handleConfirmLogout}
          onCancel={handleCancelLogout}
        />
      )}
    </header>
  );
}
