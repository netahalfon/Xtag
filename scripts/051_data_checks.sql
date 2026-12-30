-- 051 · 31.12.2026 (night check): "בדיקות נתונים" for the office, on the exceptions page. Admins only, reads only.
--   Needs 050 (bank_changes). Not part of exceptions_(), so nothing here goes out in the evening report. Safe to run twice.
create or replace function public.admin_data_checks()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Jerusalem')::date;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    with p as (select u.*, right(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), 9) as ph,
                      regexp_replace(coalesce(u.id_number, ''), '\D', '', 'g') as idn,
                      coalesce(nullif(trim(u.full_name), ''), u.email) || ' (' || coalesce(u.employee_number::text, '?') || ')' as who
                 from public.users u),
    x as (
      select 'docs_soon' as kind, 3 as sev, '⛔ בצוות של אירוע שכבר נכנס לפורטל, וחסרים להם מסמכים (צוותים עתידיים נבדקים בעמוד השיבוץ)' as title,
             p.who || ' · ' || to_char(r.event_date, 'DD.MM') || ' · ' || left(r.event_name, 60) as detail, p.id as worker_id, r.event_date as ref_date
        from public.event_rosters r join public.event_roster_rows w on w.roster_id = r.id join p on p.id = w.worker_id
       where r.event_date between today and today + 30 and coalesce(w.mgr_change, '') <> 'removed' and public.docs_blocked_(p.id, r.event_date)
      union all
      select 'black_again', 3, '⛔ ברשימה השחורה, ויש חשבון נוסף באותם פרטים', p.who || ' · ' || case when right(regexp_replace(coalesce(b.phone, ''), '\D', '', 'g'), 9) = p.ph and p.ph <> '' then 'אותו טלפון' else 'אותו שם' end || ' כמו ' || b.full_name, p.id, p.created_at::date
        from p join public.staff_blacklist b on b.worker_id is distinct from p.id
         and ((length(p.ph) = 9 and right(regexp_replace(coalesce(b.phone, ''), '\D', '', 'g'), 9) = p.ph)
              or (trim(p.full_name) like '% %' and lower(trim(p.full_name)) = lower(trim(b.full_name))))
       where not exists (select 1 from public.staff_blacklist b2 where b2.worker_id = p.id)
      union all
      select 'bank', 2, '🏦 פרטי בנק שהוחלפו ב-35 הימים האחרונים (לוודא בטלפון לפני תשלום)',
             p.who || ' · ' || to_char(c.at at time zone 'Asia/Jerusalem', 'DD.MM HH24:MI') || ' · …' || coalesce(c.old_end, '') || ' ← …' || coalesce(c.new_end, '')
             || ' · ' || case when c.by_id = c.user_id then 'עודכן מהחשבון של העובד/ת' else 'עודכן ע״י ' || coalesce((select a.full_name from public.users a where a.id = c.by_id), 'המערכת') end,
             p.id, c.at::date
        from public.bank_changes c join p on p.id = c.user_id where c.at > now() - interval '35 days'
      union all
      select 'inquiry', 2, '💬 פניות עובדים שמחכות לתשובה יותר מ-3 ימים', p.who || ' · ' || left(q.subject, 60) || ' · ' || (today - q.created_at::date) || ' ימים', p.id, q.created_at::date
        from public.inquiries q join p on p.id = q.worker_id where q.status = 'open' and q.admin_response is null and q.created_at < now() - interval '3 days'
      union all
      select 'dup_id', 2, '👥 אותו מספר תעודת זהות בשני חשבונות', string_agg(p.who, ' · ' order by p.created_at), null, null from p where length(p.idn) >= 8 group by p.idn having count(*) > 1
      union all
      select 'dup_phone', 2, '👥 אותו טלפון בשני חשבונות', string_agg(p.who, ' · ' order by p.created_at), null, null from p where length(p.ph) = 9 group by p.ph having count(*) > 1
      union all
      select 'odd_shift', 2, '📅 משמרות עם תאריך רחוק או תשלום 0', p.who || ' · ' || to_char(s.shift_date, 'DD.MM.YYYY') || ' · ' || left(coalesce(s.event_name, ''), 50) || ' · ₪' || coalesce(s.shift_pay_total, 0), p.id, s.shift_date
        from public.shifts s join p on p.id = s.worker_id
       where s.shift_date > today + 60 or s.shift_date < date '2024-01-01' or (s.status = 'approved' and coalesce(s.shift_pay_total, 0) = 0)
      union all
      select 'short_name', 1, '✏️ שם בלי שם משפחה (הזיהוי מול היומן עלול להיכשל)', p.who, p.id, null from p where coalesce(trim(p.full_name), '') !~ '\s'
    )
    select jsonb_agg(to_jsonb(x) order by x.sev desc, x.kind, x.ref_date) from x), '[]'::jsonb);
end; $$;
revoke all on function public.admin_data_checks() from public, anon;
grant execute on function public.admin_data_checks() to authenticated;
-- Rollback: drop function if exists public.admin_data_checks();
