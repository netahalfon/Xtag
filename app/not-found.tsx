import Link from "next/link"

export default function NotFound() {
  return (
    <div className="container mt-5 text-center" dir="rtl">
      <h2 className="mb-2">אין עמוד כזה</h2>
      <p className="text-muted mb-4">ייתכן שהקישור ישן או שנחתך בהעתקה.</p>
      <Link href="/" className="btn btn-primary">לעמוד הראשי</Link>
    </div>
  )
}
