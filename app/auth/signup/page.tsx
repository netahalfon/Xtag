"use client";

import type React from "react";

import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { fullId, signupErrorHe } from "@/lib/auth-errors";
import { notifyTamuzNewEmployee } from "./actions";
const bankNames = [
  'בנק יהב לעובדי המדינה בע"מ (מספר בנק - 4)',
  'בנק לאומי לישראל בע"מ (מספר בנק - 10)',
  'בנק דיסקונט לישראל בע"מ (מספר בנק - 11)',
  'בנק הפועלים בע"מ (מספר בנק - 12)',
  'בנק אגוד לישראל בע"מ (מספר בנק - 13)',
  'בנק אוצר החייל בע"מ (מספר בנק - 14)',
  'בנק מרכנתיל דיסקונט בע"מ (מספר בנק - 17)',
  'בנק מזרחי טפחות בע"מ (מספר בנק - 20)',
  "בנק הדואר (מספר בנק - 9)",
  "Citibank N.A (מספר בנק - 22)",
  "HSBC Bank plc (מספר בנק - 23)",
  'יובנק בע"מ (מספר בנק - 26)',
  "Barclays Bank PLC (מספר בנק - 27)",
  'הבנק הבינלאומי הראשון לישראל בע"מ (מספר בנק - 31)',
  'בנק מסד בע"מ (מספר בנק - 46)',
  'בנק ירושלים בע"מ (מספר בנק - 54)',
  "בנק ישראל (מספר בנק - 99)",
];

export default function SignupPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");

  // NEW: missing fields
  const [phone, setPhone] = useState("");
  const [birthDate, setBirthDate] = useState(""); // YYYY-MM-DD
  const [city, setCity] = useState("");
  const [idNumber, setIdNumber] = useState("");

  const [bankName, setBankName] = useState("");
  const [bankBranchNumber, setBankBranchNumber] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");

  const [carNumber, setCarNumber] = useState(""); // optional

  const [emergencyContactName, setEmergencyContactName] = useState("");
  const [emergencyContactPhone, setEmergencyContactPhone] = useState("");
  const [bankDetailsConfirmed, setBankDetailsConfirmed] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  // NEW: minimal helpers
  const digitsOnly = (v: string) => v.replace(/[^\d]/g, "");
  const isEmailValid = (v: string) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

  const isPhoneValid = (v: string) => {
    const d = digitsOnly(v);
    return d.length === 10 && d.startsWith("0");
  };

  const isIdValid = (id: string) => {
    const str = digitsOnly(id).padStart(9, "0");
    if (!/^\d{9}$/.test(str)) return false;

    const sum = str
      .split("")
      .map((ch, i) => {
        let n = Number(ch) * ((i % 2) + 1);
        if (n > 9) n -= 9;
        return n;
      })
      .reduce((a, b) => a + b, 0);

    return sum % 10 === 0;
  };


  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    // existing validations
    if (password !== confirmPassword) {
      setError("הסיסמאות לא תואמות");
      setIsLoading(false);
      return;
    }

    if (password.length < 6) {
      setError("הסיסמה חייבת להכיל לפחות 6 תווים");
      setIsLoading(false);
      return;
    }

    // NEW: minimal validations for new fields
    if (!fullName.trim()) {
      setError("חובה להזין שם מלא");
      setIsLoading(false);
      return;
    }
    if (!/\S\s+\S/.test(fullName.trim())) {
      setError("לכתוב שם פרטי ושם משפחה, כמו בתעודת הזהות");
      setIsLoading(false);
      return;
    }

    if (!email.trim() || !isEmailValid(email)) {
      setError("אימייל לא תקין");
      setIsLoading(false);
      return;
    }

    if (!phone.trim() || !isPhoneValid(phone)) {
      setError("טלפון לא תקין (לדוגמה: 05XXXXXXXX)");
      setIsLoading(false);
      return;
    }

    if (!birthDate) {
      setError("חובה להזין תאריך לידה");
      setIsLoading(false);
      return;
    }

    if (!city.trim()) {
      setError("חובה להזין כתובת/עיר");
      setIsLoading(false);
      return;
    }

    const cleanedId = fullId(idNumber); // 27.12: a missing leading zero is completed
    if (!cleanedId || cleanedId.length !== 9 || !isIdValid(cleanedId)) {
      setError("מספר תעודת הזהות לא תקין. לבדוק שכל הספרות נכונות, כולל ספרת הביקורת (האחרונה).");
      setIsLoading(false);
      return;
    }

    if (!bankName.trim()) {
      setError("חובה להזין שם בנק");
      setIsLoading(false);
      return;
    }

    if (
      !bankBranchNumber.trim() ||
      !/^\d{2,5}$/.test(digitsOnly(bankBranchNumber))
    ) {
      setError("מספר סניף לא תקין");
      setIsLoading(false);
      return;
    }

    if (
      !bankAccountNumber.trim() ||
      !/^\d{5,12}$/.test(digitsOnly(bankAccountNumber))
    ) {
      setError("מספר חשבון לא תקין");
      setIsLoading(false);
      return;
    }

    if (carNumber.trim() && !/^\d{7,8}$/.test(digitsOnly(carNumber))) {
      setError("מספר רכב לא תקין (7–8 ספרות)");
      setIsLoading(false);
      return;
    }

    if (!emergencyContactName.trim()) {
      setError("חובה להזין שם איש קשר לחירום");
      setIsLoading(false);
      return;
    }

    if (!emergencyContactPhone.trim() || !isPhoneValid(emergencyContactPhone)) {
      setError("טלפון לחירום לא תקין (לדוגמה: 05XXXXXXXX)");
      setIsLoading(false);
      return;
    }

    if (!bankDetailsConfirmed) {
      setError("יש לאשר שפרטי הבנק שהוזנו נכונים ומעודכנים לפני הרשמה");
      setIsLoading(false);
      return;
    }

    const supabase = createClient();

    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo:
            process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL ||
            `${window.location.origin}/auth/login`,
          data: {
            full_name: fullName.trim().replace(/\s+/g, " "),
            role: "worker",
            phone: digitsOnly(phone),
            birth_date: birthDate,
            city: city.trim(),
            id_number: cleanedId,

            bank_name: bankName.trim(),
            bank_branch_number: digitsOnly(bankBranchNumber),
            bank_account_number: digitsOnly(bankAccountNumber),

            car_number: carNumber.trim() ? digitsOnly(carNumber) : null,

            emergency_contact_name: emergencyContactName.trim(),
            emergency_contact_phone: digitsOnly(emergencyContactPhone),
          },
        },
      });

      if (error) throw error;

      try {
        await notifyTamuzNewEmployee({
          full_name: fullName,
          id_number: cleanedId,
          email: email.trim(),
        });
      } catch (notifyErr) {
        console.error("notifyTamuzNewEmployee failed:", notifyErr);
      }

      // 27.12: accounts are confirmed at once, no mail is sent. Straight to the documents instead of "check your email"
      if (data.session) {
        window.location.assign("/worker/documents"); // a full load: router.push stayed on this page after the mail action (tested 27.12)
      } else {
        alert("החשבון נוצר. נשלח אליך מייל עם קישור לאישור. אחרי האישור אפשר להתחבר.");
        router.push("/auth/login");
      }
    } catch (error: unknown) {
      console.error("signup:", error);
      setError(signupErrorHe(error instanceof Error ? error.message : ""));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-container" dir="rtl">
      <div className="card shadow" style={{ maxWidth: "400px", width: "100%" }}>
        <div className="card-body p-4">
          <h2 className="card-title text-center mb-4">הרשמה</h2>

          <form onSubmit={handleSignup}>
            {/* existing fields - unchanged */}
            <div className="mb-3">
              <label htmlFor="fullName" className="form-label">
                שם מלא
              </label>
              <input
                type="text"
                className="form-control"
                id="fullName"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                disabled={isLoading}
              />
            </div>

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
                style={{ direction: "ltr" }}
              />
            </div>

            {/* NEW fields (added, same style) */}
            <div className="mb-3">
              <label htmlFor="phone" className="form-label">
                טלפון
              </label>
              <input
                type="tel"
                className="form-control"
                id="phone"
                placeholder="05XXXXXXXX"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
            </div>

            <div className="mb-3">
              <label htmlFor="birthDate" className="form-label">
                תאריך לידה
              </label>
              <input
                type="date"
                className="form-control"
                id="birthDate"
                required
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
            </div>

            <div className="mb-3">
              <label htmlFor="city" className="form-label">
                כתובת מגורים מלאה
              </label>
              <input
                type="text"
                className="form-control"
                id="city"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                disabled={isLoading}
              />
            </div>

            <div className="mb-3">
              <label htmlFor="idNumber" className="form-label">
                תעודת זהות
              </label>
              <input
                type="text"
                className="form-control"
                id="idNumber"
                placeholder="9 ספרות"
                required
                value={idNumber}
                onChange={(e) =>
                  setIdNumber(digitsOnly(e.target.value).slice(0, 9))
                }
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
              <div className="form-text">9 ספרות, כולל ספרת ביקורת. אפס חסר בהתחלה יושלם לבד.</div>
            </div>

            {/* original password fields - unchanged */}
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
                style={{ direction: "ltr" }}
              />
              <div className="form-text">חייבת להכיל לפחות 6 תווים</div>
            </div>

            <div className="mb-3">
              <label htmlFor="confirmPassword" className="form-label">
                אימות סיסמה
              </label>
              <input
                type="password"
                className="form-control"
                id="confirmPassword"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
            </div>

            {/* NEW bank fields */}
            <div className="mb-3">
              <label htmlFor="bankName" className="form-label">
                שם בנק
              </label>
              <select
                id="bankName"
                className="form-control"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                disabled={isLoading}
              >
                <option value="">לבחור בנק</option>
                {bankNames.map((bank) => (
                  <option key={bank} value={bank}>
                    {bank}
                  </option>
                ))}
              </select>
            </div>

            <div className="mb-3">
              <label htmlFor="bankBranchNumber" className="form-label">
                מספר סניף
              </label>
              <input
                type="text"
                className="form-control"
                id="bankBranchNumber"
                required
                value={bankBranchNumber}
                onChange={(e) =>
                  setBankBranchNumber(digitsOnly(e.target.value).slice(0, 5))
                }
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
            </div>

            <div className="mb-3">
              <label htmlFor="bankAccountNumber" className="form-label">
                מספר חשבון
              </label>
              <input
                type="text"
                className="form-control"
                id="bankAccountNumber"
                required
                value={bankAccountNumber}
                onChange={(e) =>
                  setBankAccountNumber(digitsOnly(e.target.value).slice(0, 12))
                }
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
            </div>

            {/* NEW optional car number */}
            <div className="mb-3">
              <label htmlFor="carNumber" className="form-label">
                מספר רכב <span className="text-muted">(לא חובה)</span>
              </label>
              <input
                type="text"
                className="form-control"
                id="carNumber"
                value={carNumber}
                onChange={(e) =>
                  setCarNumber(digitsOnly(e.target.value).slice(0, 8))
                }
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
            </div>

            {/* NEW emergency fields */}
            <div className="mb-3">
              <label htmlFor="emergencyContactName" className="form-label">
                שם איש קשר לחירום
              </label>
              <input
                type="text"
                className="form-control"
                id="emergencyContactName"
                required
                value={emergencyContactName}
                onChange={(e) => setEmergencyContactName(e.target.value)}
                disabled={isLoading}
              />
            </div>

            <div className="mb-3">
              <label htmlFor="emergencyContactPhone" className="form-label">
                טלפון לחירום
              </label>
              <input
                type="tel"
                className="form-control"
                id="emergencyContactPhone"
                placeholder="05XXXXXXXX"
                required
                value={emergencyContactPhone}
                onChange={(e) => setEmergencyContactPhone(e.target.value)}
                disabled={isLoading}
                style={{ direction: "ltr" }}
              />
            </div>

            {/* 📄 08.12 (Tamuz): documents are uploaded after the first login (each one is checked by the office) */}
            <div className="alert alert-info small" role="note">
              📄 מיד אחרי ההרשמה נבקש להעלות (אפשר גם אחר כך):
              <ul className="mb-0 mt-1">
                <li>טופס 101 רשמי, ממולא וחתום (PDF)</li>
                <li>צילום תעודת זהות כולל ספח</li>
                <li>אישור תיאום מס, אם צריך</li>
                <li>תעודת שחרור, למי שחייל/ת משוחרר/ת</li>
              </ul>
            </div>

            {error && (
              <div className="alert alert-danger" role="alert">
                {error}
              </div>
            )}

            <div className="mb-3">
              <label
                htmlFor="bankDetailsConfirmed"
                className="flex items-start gap-2 cursor-pointer text-sm text-gray-500"
                dir="rtl"
              >
                <input
                  type="checkbox"
                  id="bankDetailsConfirmed"
                  checked={bankDetailsConfirmed}
                  onChange={(e) => setBankDetailsConfirmed(e.target.checked)}
                  disabled={isLoading}
                  className="mt-1"
                />
                <span>
                  אני מאשר/ת כי פרטי הבנק/התשלום שהזנתי נכונים ומעודכנים,
                  והאחריות לכל טעות בהזנה חלה עליי בלבד.
                </span>
              </label>
            </div>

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
                  יוצרים חשבון...
                </>
              ) : (
                "הרשמה"
              )}
            </button>

            <hr />

            <div className="text-center">
              <span className="text-muted small">כבר יש לך חשבון? </span>
              <Link href="/auth/login" className="text-decoration-none small">
                התחברות
              </Link>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
