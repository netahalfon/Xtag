"use client"

// 31.12: instead of the English "This page couldn't load"
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="container mt-5 text-center" dir="rtl">
      <h2 className="mb-2">העמוד לא נטען</h2>
      <p className="text-muted mb-4">זו תקלה אצלנו, לא אצלך. לנסות שוב, ואם זה חוזר לשלוח למשרד צילום מסך.</p>
      <div className="d-flex gap-3 justify-content-center">
        <button type="button" className="btn btn-primary" onClick={() => reset()}>לנסות שוב</button>
        <a href="/" className="btn btn-outline-secondary">לעמוד הראשי</a>
      </div>
    </div>
  )
}
