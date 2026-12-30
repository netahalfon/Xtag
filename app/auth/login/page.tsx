"use client";

import type React from "react";

import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;


      const { error: profileErr } = await supabase.rpc("create_user_profile_if_missing", {
        user_id: data.user.id,
        user_email: data.user.email || email,
      });
      if (/account removed/.test(profileErr?.message ?? "")) {
        await supabase.auth.signOut();
        setError("החשבון הזה הוסר מהפורטל. לשאלות אפשר לפנות למשרד.");
        return;
      }

      const { data: userData, error: userError } = await supabase
        .from("users")
        .select("role")
        .eq("id", data.user.id)
        .limit(1);


      if (userError) {
        console.error("[v0] Error fetching user data:", userError);
        throw userError;
      }

      const userRole =
        userData && userData.length > 0 ? userData[0].role : "worker";

      let redirectPath = "/";

      // 🔑 21.12: signed in with a temporary password from the office -> choose a new one first
      const { data: mustChange } = await supabase.rpc("pw_must_change_status");
      if (mustChange === true) {
        router.push("/auth/reset-password?forced=1");
        router.refresh();
        return;
      }
      switch (userRole) {
        case "admin":
          redirectPath = "/admin/all-shifts";
          break;
        case "manager":
          redirectPath = "/manager/add-shifts";
          break;
        case "worker":
          redirectPath = "/worker/my-salary";
          break;
        default:
          redirectPath = "/";
      }

      // 📄 08.12: a new worker / the yearly 101 renewal / missing docs → the documents page first (admins only see the strip)
      if (userRole !== "admin") {
        try {
          const { data: ds } = await supabase.rpc("docs_status");
          if (ds?.urge || ds?.blocked) redirectPath = "/worker/documents";
        } catch { /* never block the login */ }
      }

      // 📱 back to where the user was going (only our own paths)
      const next = new URLSearchParams(window.location.search).get("next");
      // parsed by the browser itself, so tricks like "/\evil.com" or "/%09/evil.com" can't leave the site (review 07.12 #2)
      if (next) {
        try {
          const u = new URL(next, window.location.origin);
          if (u.origin === window.location.origin && !u.pathname.startsWith("/auth")) redirectPath = u.pathname + u.search;
        } catch { /* ignore a broken next */ }
      }
      // 31.12: a full page load, on purpose. The logo's link was loaded ahead while signed out, so its saved answer was "go to login",
      // and router.push landed a worker back on this page after a correct password.
      window.location.assign(redirectPath);
    } catch (error: unknown) {
      console.error("[v0] Login error:", error);
      const m = error instanceof Error ? error.message : "";
      setError(/invalid login credentials/i.test(m) ? "אימייל או סיסמה לא נכונים."
        : /email not confirmed/i.test(m) ? "צריך לאשר את כתובת האימייל (קישור נשלח למייל)."
        : /fetch|network/i.test(m) ? "אין חיבור לאינטרנט. לנסות שוב."
        : /rate limit|too many/i.test(m) ? "יותר מדי ניסיונות. לחכות דקה ולנסות שוב."
        : m || "אירעה שגיאה");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-container" dir="rtl">
      <div className="card shadow" style={{ maxWidth: "400px", width: "100%" }}>
        <div className="card-body p-4">
          <h2 className="card-title text-center mb-4">התחברות</h2>

          <form onSubmit={handleLogin}>
            <div className="mb-3">
              <label htmlFor="email" className="form-label">
                כתובת אימייל
              </label>
              <input
                type="email"
                className="form-control"
                id="email"
                placeholder="name@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                style={{ direction: "ltr" }} // אימייל נוח יותר ב-LTR
              />
            </div>

            <div className="mb-3">
              <label htmlFor="password" className="form-label">
                סיסמה
              </label>
              <input
                type="password"
                className="form-control"
                id="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                style={{ direction: "ltr" }} // סיסמה נוח יותר ב-LTR
              />
            </div>

            {error && (
              <div className="alert alert-danger" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary w-100 mb-3"
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <span
                    className="spinner-border spinner-border-sm ms-2"
                    role="status"
                    aria-hidden="true"
                  ></span>
                  מתחברים...
                </>
              ) : (
                "התחברות"
              )}
            </button>

            <div className="text-center">
              <Link
                href="/auth/forgot-password"
                className="text-decoration-none small"
              >
                שכחת סיסמה?
              </Link>
            </div>

            <hr />

            <div className="text-center">
              <span className="text-muted small">אין לך חשבון? </span>
              <Link href="/auth/signup" className="text-decoration-none small">
                הרשמה
              </Link>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
