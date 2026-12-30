import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"

// 31.12: signed in → straight to your own page (this used to be an English page asking to log in again,
// also right after choosing a new password). Signed out → the same two choices, in Hebrew.
export default async function Home() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) {
    const { data } = await supabase.from("users").select("role").eq("id", user.id).limit(1)
    const role = data?.[0]?.role
    if (role) redirect(role === "admin" ? "/admin/all-shifts" : role === "manager" ? "/manager/add-shifts" : "/worker/my-salary")
  }
  return (
    <div className="container mt-5" dir="rtl">
      <div className="row justify-content-center">
        <div className="col-md-8 text-center">
          <h1 className="mb-3">פורטל העובדים של XTAG</h1>
          <p className="lead mb-4">משמרות, משכורת ומסמכים במקום אחד</p>
          <div className="d-flex gap-3 justify-content-center">
            <Link href="/auth/login" className="btn btn-primary btn-lg">התחברות</Link>
            <Link href="/auth/signup" className="btn btn-outline-primary btn-lg">הרשמה</Link>
          </div>
        </div>
      </div>
    </div>
  )
}
