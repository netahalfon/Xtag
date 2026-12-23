"use client";

import type React from "react";

import { requestPasswordResetAction } from "@/lib/password-reset/actions";
import Link from "next/link";
import { useState } from "react";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    setSuccess(false);

    try {
      // 21.12: Supabase's own reset mail reaches only the project team, so the office sends a temporary password
      const res = await requestPasswordResetAction(email);
      if ("error" in res) throw new Error(res.error);

      setSuccess(true);
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : "אירעה שגיאה");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-container" dir="rtl">
      <div className="card shadow" style={{ maxWidth: "400px", width: "100%" }}>
        <div className="card-body p-4">
          <h2 className="card-title text-center mb-4">שכחת סיסמה</h2>

          {success ? (
            // 23.12: the same text for everybody, so it never tells whether an email is registered
            <>
              <div className="alert alert-success" role="alert">
                הבקשה נשלחה למשרד עבור <b dir="ltr" style={{ overflowWrap: "anywhere" }}>{email.trim()}</b>.
                <br />
                אם זה המייל שאיתו נרשמת, המשרד ישלח אליו סיסמה זמנית (כדאי לבדוק גם בספאם). אחרי ההתחברות המערכת תבקש לבחור סיסמה חדשה.
              </div>
              <div className="border rounded p-3">
                <div className="fw-semibold mb-2">לא הגיע מייל?</div>
                <div className="small mb-2">ייתכן שנרשמת עם כתובת אחרת, או שעוד לא נרשמת לפורטל.</div>
                <button type="button" className="btn btn-outline-primary w-100 mb-2" onClick={() => { setSuccess(false); setEmail(""); }}>
                  ניסיון עם מייל אחר
                </button>
                <Link href="/auth/signup" className="btn btn-outline-secondary w-100">
                  עוד לא נרשמתי, להרשמה
                </Link>
                <div className="small text-muted mt-2">כבר נרשמת פעם? לא לפתוח חשבון נוסף. לא בטוחים באיזה מייל? לפנות למשרד.</div>
              </div>
            </>
          ) : (
            <form onSubmit={handleResetPassword}>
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
                  style={{ direction: "ltr" }} // אימייל תמיד יותר נוח ב-LTR
                />
                <div className="form-text">המייל שאיתו נרשמת לפורטל. המשרד ישלח אליו סיסמה זמנית</div>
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
                    שולחים...
                  </>
                ) : (
                  "שליחת בקשה לאיפוס"
                )}
              </button>
            </form>
          )}

          <hr />
          <div className="text-center">
            <Link href="/auth/login" className="text-decoration-none small">
              חזרה להתחברות
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
