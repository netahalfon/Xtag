// 22.12 (Tamuz): the late rule, one text for every page of the portal
export function LateRule({ className = "" }: { className?: string }) {
  return (
    <div dir="rtl" className={`rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 ${className}`}>
      ⏰ <b>איחור למשמרת:</b> השכר מחושב משעת ההגעה בפועל. זמן האיחור מנוכה מהשכר, ואין השלמה ל-4 שעות.
    </div>
  );
}
