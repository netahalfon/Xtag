-- 054 · 31.12.2026 (s59): pay gaps, on the "בדיקות נתונים" part of the exceptions page. Admins only, reads only, changes no pay.
--   From the first day of last month until today. Not part of exceptions_(), so nothing here is mailed. Safe to run twice.
create or replace function public.admin_pay_checks()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Jerusalem')::date;
        d0 date := (date_trunc('month', (now() at time zone 'Asia/Jerusalem')::date) - interval '1 month')::date;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    with s as (
      select s.id, s.worker_id, s.shift_date, s.start_time a, s.end_time b, s.role, s.total_hours h, coalesce(s.hourly_rate, 0) rate, coalesce(s.shift_pay_total, 0) tot,
             coalesce(s.travel_amount, 0) trav, coalesce(s.wage_bonus, 0) bon, left(coalesce(nullif(s.event_name, ''), s.location, ''), 45) ev,
             coalesce(nullif(trim(u.full_name), ''), u.email) || ' (' || coalesce(u.employee_number::text, '?') || ') · ' || to_char(s.shift_date, 'DD.MM') who,
             coalesce(case when s.role = 'manager' then u.salary_manager else u.salary_regular end, 0) cur,
             (extract(epoch from (s.end_time - s.start_time)) / 60)::int + case when s.end_time <= s.start_time then 1440 else 0 end mins
        from public.shifts s join public.users u on u.id = s.worker_id
       where s.shift_date between d0 and today and s.status <> 'rejected' and s.role <> 'office'
    ), att as (
      select x.worker_id, e.event_date, left(e.event_name, 45) ev, coalesce(nullif(trim(u.full_name), ''), x.full_name) || ' (' || coalesce(u.employee_number::text, '?') || ') · ' || to_char(e.event_date, 'DD.MM') who,
             bool_or(x.attendance in ('arrived', 'late', 'early')) came, bool_or(x.attendance = 'no_show') missed
        from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id join public.users u on u.id = x.worker_id
       where e.status = 'submitted' and e.event_date between d0 and today and coalesce(x.mgr_change, '') <> 'removed'
       group by x.worker_id, e.event_date, e.event_name, u.full_name, x.full_name, u.employee_number
    ), g as (
      select 'pay_missing' as kind, 3 as sev, '💰 הגיע/ה לאירוע ואין משמרת לתשלום באותו יום' as title, t.who || ' · ' || t.ev as detail, t.worker_id, t.event_date as ref_date
        from att t where t.came and not exists (select 1 from public.shifts z where z.worker_id = t.worker_id and z.shift_date = t.event_date and z.status <> 'rejected')
      union all
      select 'pay_noshow', 3, '💰 סומן/ה "לא הגיע/ה" ויש משמרת בתשלום באותו יום', t.who || ' · ' || t.ev, t.worker_id, t.event_date
        from att t where t.missed and exists (select 1 from s where s.worker_id = t.worker_id and s.shift_date = t.event_date and s.tot > 0)
         and not exists (select 1 from att o where o.worker_id = t.worker_id and o.event_date = t.event_date and o.came)
      union all
      select 'pay_overlap', 3, '💰 שתי משמרות בתשלום על אותן שעות', x.who || ' · ' || left(x.a::text, 5) || '-' || left(x.b::text, 5) || ' ' || x.ev || ' (₪' || x.tot || ')  /  '
             || left(y.a::text, 5) || '-' || left(y.b::text, 5) || ' ' || y.ev || ' (₪' || y.tot || ')', x.worker_id, x.shift_date
        from s x join s y on y.worker_id = x.worker_id and y.shift_date = x.shift_date and y.id > x.id and x.tot > 0 and y.tot > 0
         and extract(epoch from x.a) / 60 < extract(epoch from y.a) / 60 + y.mins and extract(epoch from y.a) / 60 < extract(epoch from x.a) / 60 + x.mins
      union all
      select 'pay_sum', 3, '💰 הסכום לא מתאים לשעות, לתעריף ולנסיעות', s.who || ' · ' || s.ev || ' · רשום ₪' || s.tot || ', לפי החישוב ₪' || (public.shift_pay_(s.h, s.rate) + s.trav + s.bon), s.worker_id, s.shift_date
        from s where abs(s.tot - (public.shift_pay_(s.h, s.rate) + s.trav + s.bon)) > 0.05
      union all
      select 'pay_hours', 2, '💰 מספר השעות לא מתאים להתחלה ולסיום', s.who || ' · ' || s.ev || ' · ' || left(s.a::text, 5) || '-' || left(s.b::text, 5) || ', רשום ' || s.h || ' שעות', s.worker_id, s.shift_date
        from s where s.a is not null and s.b is not null and abs(s.h - s.mins / 60.0) > 0.05
      union all
      select 'pay_rate', 2, '💰 תעריף נמוך מהתעריף של היום בכרטיס העובד (תקין אם התעריף עלה אחר כך)', s.who || ' · ' || s.ev || ' · ₪' || s.rate || ' במקום ₪' || s.cur || ' · הפרש ₪' || (public.shift_pay_(s.h, s.cur) - public.shift_pay_(s.h, s.rate)), s.worker_id, s.shift_date
        from s where s.rate < s.cur and not (s.tot = 0 and exists (select 1 from s o where o.worker_id = s.worker_id and o.shift_date = s.shift_date and o.id <> s.id and o.tot > 0 and o.a <= s.a and o.mins >= s.mins))
      union all
      select 'pay_travel', 1, '💰 משמרת של 3 שעות ומעלה בלי דמי נסיעות (תקין בעבודה מהבית)', s.who || ' · ' || s.ev || ' · ' || s.h || ' שעות', s.worker_id, s.shift_date
        from s where s.trav = 0 and s.h >= 3 and s.tot > 0
    ) select jsonb_agg(to_jsonb(g) order by g.sev desc, g.kind, g.ref_date) from g), '[]'::jsonb);
end; $$;
revoke all on function public.admin_pay_checks() from public, anon;
grant execute on function public.admin_pay_checks() to authenticated;
-- Rollback: drop function if exists public.admin_pay_checks();
