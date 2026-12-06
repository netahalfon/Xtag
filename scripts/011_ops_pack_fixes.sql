-- 09 (Tamuz 06.12): fixes to 08 after review
--  1. payroll v4: parking is its own column — NOT inside travel (travel = 25/shift as before); total = shifts + parking
--  2. exceptions: shift checks only on shifts still waiting for approval (approved months stay quiet);
--     hours gap / walk-ins only from the last 14 days
create or replace function public.payroll_report_v4(from_date date, to_date date)
returns table (full_name text, phone text, email text, id_number text, employee_number bigint, bank_account_number text, bank_name text,
               bank_branch_number text, amount_to_pay numeric, travel_sum numeric, parking_sum numeric, total_sum numeric, total_hours numeric, total_shifts bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden'; end if;
  return query
  with s as (
    select x.worker_id, sum(x.shift_pay_total) pay, sum(x.travel_amount) trav, sum(x.total_hours) hrs, count(*) n
    from public.shifts x where x.shift_date >= from_date and x.shift_date < to_date and x.status = 'approved' group by x.worker_id
  ), p as (
    select c.worker_id, sum(c.amount) park
    from public.expense_claims c where c.claim_date >= from_date and c.claim_date < to_date and c.status = 'approved' group by c.worker_id
  )
  select u.full_name, u.phone, u.email, u.id_number, u.employee_number, u.bank_account_number, u.bank_name, u.bank_branch_number,
         coalesce(s.pay, 0) - coalesce(s.trav, 0),
         coalesce(s.trav, 0),
         coalesce(p.park, 0),
         coalesce(s.pay, 0) + coalesce(p.park, 0),
         coalesce(s.hrs, 0),
         coalesce(s.n, 0)
  from public.users u left join s on s.worker_id = u.id left join p on p.worker_id = u.id
  where s.worker_id is not null or p.worker_id is not null
  order by u.full_name;
end; $$;

create or replace function public.exceptions_(p_from date, p_to date)
returns table (kind text, sev int, title text, detail text, worker_id uuid, ref_date date)
language sql stable security definer set search_path = public as $$
  -- overlapping / double shifts
  select 'double', 3, 'משמרות חופפות', u.full_name || ' · ' || to_char(a.shift_date, 'DD.MM') || ' · ' || a.start_time::text || '-' || a.end_time::text || ' / ' || b.start_time::text || '-' || b.end_time::text,
         a.worker_id, a.shift_date
  from public.shifts a join public.shifts b on b.worker_id = a.worker_id and b.shift_date = a.shift_date and b.id > a.id
  join public.users u on u.id = a.worker_id
  where a.shift_date >= p_from and a.shift_date < p_to and a.status <> 'rejected' and b.status <> 'rejected' and (a.status = 'pending' or b.status = 'pending')
    and a.start_time < case when b.end_time <= b.start_time then '24:00'::time else b.end_time end
    and b.start_time < case when a.end_time <= a.start_time then '24:00'::time else a.end_time end
  union all
  select 'long', 2, 'משמרת ארוכה מ-12 שעות', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM') || ' · ' || s.total_hours || ' שעות', s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and s.total_hours > 12
  union all
  select 'no_rate', 3, 'משמרת בלי תעריף', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM'), s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and coalesce(s.hourly_rate, 0) = 0
  union all
  select 'no_101', 2, 'עובד/ת בלי טופס 101', u.full_name || ' · ' || count(*) || ' משמרות ממתינות', u.id, max(s.shift_date)
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and coalesce(u.form101_pdf_path, '') = ''
  group by u.id, u.full_name
  union all
  select 'pending', 1, 'משמרות שממתינות לאישור', count(*) || ' משמרות', null::uuid, min(s.shift_date)
  from public.shifts s where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending'
  having count(*) > 0
  union all
  select 'roster_open', 3, 'אירוע שלא נשלח למשכורות', e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), null::uuid, e.event_date
  from public.event_rosters e where e.status <> 'submitted' and e.event_date < public.il_now_()::date
  union all
  select 'hours_gap', 1, 'שעות בפועל רחוקות מהמתוכנן', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || x.planned_start || '-' || x.planned_end || ' → ' || x.actual_start || '-' || x.actual_end,
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to and x.attendance in ('arrived', 'late', 'early')
    and (abs(coalesce(public.hm_(x.actual_start), 0) - coalesce(public.hm_(x.planned_start), 0)) > 60
      or abs(coalesce(public.hm_(x.actual_end), 0) - coalesce(public.hm_(x.planned_end), 0)) > 60)
  union all
  select 'walkin', 2, 'הגיע/ה בלי להיות בשיבוץ', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.is_extra and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
  union all
  select 'mgr_unrated', 1, 'מנהל/ת צוות מחכה לדירוג שלך', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and x.is_manager and x.rating is null and x.attendance in ('arrived', 'late', 'early') and e.event_date >= public.il_now_()::date - 45
  union all
  select 'parking', 1, 'החזר חנייה מחכה לאישור', u.full_name || ' · ' || c.event_name || ' · ₪' || c.amount, c.worker_id, c.claim_date
  from public.expense_claims c join public.users u on u.id = c.worker_id where c.status = 'pending'
  union all
  select 'promo', 1, '🎖️ מועמד/ת למנהל צוות', p.full_name || ' · ' || p.fives || ' דירוגי ⭐5', p.worker_id, null::date
  from public.promo_candidates_() p
$$;
