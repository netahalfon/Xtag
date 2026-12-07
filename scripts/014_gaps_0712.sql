-- 12 (07.12.2026, Tamuz's gaps after the review) — run with Tamuz's OK.
--  📱 a note from the phone at check-in (goes into the manager's note field of that row, marked 📱)
--  🏢 office hours = ONE entry a month with the month's total hours (not daily)
--  🚨 exceptions: a monthly office entry is not a "long shift" / "overlap"
--  🅿️ refunds list for the office: + quote number, so parking can be charged to the client
begin;

-- 📱 the worker (already in the event's crew or scanned) adds a note from the phone
create or replace function public.roster_my_note(p_roster uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e record; x record; n text := left(trim(coalesce(p_note, '')), 200);
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if n = '' then raise exception 'empty note' using errcode = '22023'; end if;
  select * into e from public.event_rosters where id = p_roster;
  if not found or e.status <> 'open' or e.event_date not between public.il_now_()::date - 1 and public.il_now_()::date then
    raise exception 'event closed' using errcode = '22023';
  end if;
  select * into x from public.event_roster_rows where roster_id = p_roster and worker_id = auth.uid() order by is_extra limit 1;
  if not found then raise exception 'no checkin' using errcode = '22023'; end if;
  update public.event_roster_rows set note = left(concat_ws(' · ', nullif(trim(coalesce(note, '')), ''), '📱 ' || n), 400) where id = x.id;
  return jsonb_build_object('ok', true, 'event', e.event_name);
end; $$;
revoke all on function public.roster_my_note(uuid, text) from public, anon;
grant execute on function public.roster_my_note(uuid, text) to authenticated;

-- 🏢 monthly: one entry per worker per month = a pending shift dated the 1st of that month (this month or last month)
drop function if exists public.office_hours_add(date, text, text, text);
create or replace function public.office_month_add(p_month date, p_hours numeric, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; m date := date_trunc('month', p_month)::date; cur date := date_trunc('month', public.il_now_()::date)::date;
        h numeric := round(coalesce(p_hours, 0), 2); me text; sid uuid;
begin
  select * into o from public.office_staff where worker_id = auth.uid() and active;
  if not found then raise exception 'not office staff' using errcode = '42501'; end if;
  if p_month is null or m not in (cur, (cur - interval '1 month')::date) then raise exception 'bad month' using errcode = '22023'; end if;
  if h <= 0 or h > 300 then raise exception 'bad hours' using errcode = '22023'; end if;
  if exists (select 1 from public.shifts x where x.worker_id = auth.uid() and x.shift_date = m and x.role = 'office' and x.status <> 'rejected') then
    raise exception 'already entered' using errcode = '23505';
  end if;
  select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
  insert into public.shifts (shift_date, location, event_name, manager, worker_id, role, start_time, end_time, total_hours, hourly_rate,
                             wage_bonus, travel_amount, shift_pay_total, notes, status)
  values (m, 'משרד', 'שעות משרד · ' || to_char(m, 'MM/YYYY'), me, auth.uid(), 'office', '00:00'::time, '00:00'::time, h, o.hourly_rate,
          0, 0, round(h * o.hourly_rate, 2), -- a month's total: hours × rate (no daily overtime)
          concat_ws(' · ', '🏢 סיכום חודשי ' || to_char(m, 'MM/YYYY'), nullif(left(trim(coalesce(p_note, '')), 300), '')), 'pending')
  returning id into sid;
  return jsonb_build_object('id', sid, 'hours', h, 'pay', round(h * o.hourly_rate, 2), 'month', to_char(m, 'MM/YYYY'));
exception when unique_violation then raise exception 'already entered' using errcode = '23505';
end; $$;
revoke all on function public.office_month_add(date, numeric, text) from public, anon;
grant execute on function public.office_month_add(date, numeric, text) to authenticated;

-- 🏢 what was already entered (this month + last month) — to show it and not offer it again
create or replace function public.office_my_months()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('month', to_char(s.shift_date, 'YYYY-MM'), 'hours', s.total_hours, 'pay', s.shift_pay_total, 'status', s.status)
         order by s.shift_date desc), '[]'::jsonb)
  from public.shifts s where s.worker_id = auth.uid() and s.role = 'office' and s.status <> 'rejected'
    and s.shift_date >= (date_trunc('month', public.il_now_()::date) - interval '1 month')::date
$$;
revoke all on function public.office_my_months() from public, anon;
grant execute on function public.office_my_months() to authenticated;

-- 🅿️ the office list: + quote / event date / location, to charge the client
create or replace function public.admin_expenses(p_status text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'worker', u.full_name, 'employee_number', u.employee_number,
      'event_name', c.event_name, 'claim_date', c.claim_date, 'amount', c.amount, 'receipt_path', c.receipt_path, 'note', c.note,
      'status', c.status, 'admin_note', c.admin_note, 'decided_by_name', c.decided_by_name,
      'quote', e.quote, 'location', e.location) order by c.claim_date desc)
    from public.expense_claims c join public.users u on u.id = c.worker_id left join public.event_rosters e on e.id = c.roster_id
    where p_status is null or c.status = p_status), '[]'::jsonb);
end; $$;

create or replace function public.exceptions_(p_from date, p_to date)
returns table (kind text, sev int, title text, detail text, worker_id uuid, ref_date date)
language sql stable security definer set search_path = public as $$
  -- overlapping / double shifts
  select 'double', 3, 'משמרות חופפות', u.full_name || ' · ' || to_char(a.shift_date, 'DD.MM') || ' · ' || a.start_time::text || '-' || a.end_time::text || ' / ' || b.start_time::text || '-' || b.end_time::text,
         a.worker_id, a.shift_date
  from public.shifts a join public.shifts b on b.worker_id = a.worker_id and b.shift_date = a.shift_date and b.id > a.id
  join public.users u on u.id = a.worker_id
  where a.shift_date >= p_from and a.shift_date < p_to and a.role <> 'office' and b.role <> 'office' and a.status <> 'rejected' and b.status <> 'rejected' and (a.status = 'pending' or b.status = 'pending')
    and a.start_time < case when b.end_time <= b.start_time then '24:00'::time else b.end_time end
    and b.start_time < case when a.end_time <= a.start_time then '24:00'::time else a.end_time end
  union all
  select 'long', 2, 'משמרת ארוכה מ-12 שעות', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM') || ' · ' || s.total_hours || ' שעות', s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and s.role <> 'office' and s.total_hours > 12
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
    and x.planned_start is not null and x.planned_end is not null and not x.is_extra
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

commit;
