-- 018 · 08.12.2026 (Tamuz):
--   1. 🔁 a crew change in the portal (➕ / 🔄 / ➖) goes back to the Academy calendar: every change is queued
--      (academy_sync = 'pending'); the Academy pulls the queue every 10 minutes, assigns / clears the slot in the
--      calendar event (the same functions the office uses) and acks. A change it can't apply → 🚨 in exceptions.
--   2. 🎖️ the star scale is military ranks: ⭐1 עריק/ה … ⭐5 קצין/ה מצטיין/ת (the automatic blacklist text too)
begin;

alter table public.event_roster_rows add column if not exists academy_sync      text;
alter table public.event_roster_rows drop constraint if exists event_roster_rows_academy_sync_check;
alter table public.event_roster_rows add constraint event_roster_rows_academy_sync_check check (academy_sync in ('pending', 'done', 'failed'));
alter table public.event_roster_rows add column if not exists academy_sync_note text;
alter table public.event_roster_rows add column if not exists academy_slot      int;   -- the calendar slot an added person got

-- every manager change (new / another person / removed) → queued for the calendar
create or replace function public.roster_sync_mark_()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.mgr_change is not null and (tg_op = 'INSERT' or new.mgr_change is distinct from old.mgr_change
                                     or new.worker_id is distinct from old.worker_id) then
    new.academy_sync := 'pending';
    new.academy_sync_note := null;
  end if;
  return new;
end; $$;
revoke all on function public.roster_sync_mark_() from public, anon, authenticated;
drop trigger if exists roster_sync_mark on public.event_roster_rows;
create trigger roster_sync_mark before insert or update on public.event_roster_rows
  for each row execute function public.roster_sync_mark_();

-- the Academy: what to apply in the calendar
create or replace function public.academy_crew_pending(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', x.id, 'src_event_id', e.src_event_id, 'quote', e.quote, 'event_name', e.event_name,
      'event_date', to_char(e.event_date, 'FMDD.FMMM.YYYY'), 'kind', x.mgr_change, 'is_extra', x.is_extra,
      'calendar_slot', case when x.slot < 1000 and not x.is_extra then x.slot else x.academy_slot end,
      'name', coalesce(u.full_name, x.full_name), 'phone', coalesce(u.phone, x.phone), 'role', x.role_label,
      'row_name', x.full_name, 'row_phone', x.phone,
      'prev_name', nullif(trim(substring(coalesce(x.mgr_change_note, '') from '^במקום ([^:]+)')), ''),
      'by', x.mgr_change_by_name) order by e.event_date, x.mgr_change_at)
    from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
    where x.academy_sync = 'pending' and e.event_date >= public.il_now_()::date - 2), '[]'::jsonb);
end; $$;

-- the Academy: what happened (ok → done; not → failed + why, shown in 🚨 exceptions)
create or replace function public.academy_crew_ack(p_key text, p_items jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.event_roster_rows x set
         academy_sync = case when coalesce((i->>'ok')::boolean, false) then 'done' else 'failed' end,
         academy_sync_note = left(coalesce(i->>'note', ''), 200),
         academy_slot = coalesce(case when coalesce(i->>'academy_slot', '') ~ '^\d{1,3}$' then (i->>'academy_slot')::int end, x.academy_slot)
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
   where x.id = (i->>'id')::uuid and x.academy_sync = 'pending';
  get diagnostics n = row_count;
  return n;
end; $$;

create or replace function public.roster_finish(p_roster uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text; ev text; d date; flagged int := 0; w record; why text;
begin
  perform public.roster_can_(p_roster);
  if not exists (select 1 from public.event_rosters where id = p_roster and status = 'submitting' and (claimed_by is null or claimed_by = auth.uid())) then
    raise exception 'not claimed' using errcode = '22023';
  end if;
  select coalesce(nullif(trim(u.full_name), ''), u.email) into me from public.users u where u.id = auth.uid();
  select e.event_name, e.event_date into ev, d from public.event_rosters e where e.id = p_roster;
  perform public.roster_apply_rows_(p_roster, p_rows);
  -- the rating is required for whoever came (except yourself); 1, 2 and 5 stars need a sentence
  if exists (select 1 from public.event_roster_rows x where x.roster_id = p_roster and x.attendance in ('arrived', 'late', 'early')
             and x.worker_id is distinct from auth.uid() and x.rating is null) then
    raise exception 'rating required' using errcode = '22023';
  end if;
  if exists (select 1 from public.event_roster_rows x where x.roster_id = p_roster and x.rating in (1, 2, 5) and coalesce(x.review, '') = '') then
    raise exception 'review required' using errcode = '22023';
  end if;
  for w in select x.worker_id, u.full_name, u.phone, x.attendance, x.review from public.event_roster_rows x join public.users u on u.id = x.worker_id
           where x.roster_id = p_roster and (x.attendance = 'no_show' or x.rating = 1) loop
    if not exists (select 1 from public.staff_blacklist b where b.worker_id = w.worker_id or (w.phone is not null and b.phone = w.phone)) then
      why := case when w.attendance = 'no_show'
        then 'לא הגיע/ה לאירוע ' || coalesce(ev, '') || ' ' || to_char(d, 'DD.MM.YY') || ': ' || coalesce(w.review, '') || ' (סומן אוטומטית)'
        else '⭐1 עריק/ה באירוע ' || coalesce(ev, '') || ' ' || to_char(d, 'DD.MM.YY') || ': ' || coalesce(w.review, '') end;
      insert into public.staff_blacklist (worker_id, full_name, phone, level, reason, added_by, added_by_name)
      values (w.worker_id, w.full_name, w.phone, 'check', left(why, 300), auth.uid(), 'אוטומטי: ' || coalesce(me, ''));
      flagged := flagged + 1;
    end if;
  end loop;
  update public.event_rosters set status = 'submitted', submitted_by = auth.uid(), submitted_by_name = me, submitted_at = now(), updated_at = now()
   where id = p_roster;
  return jsonb_build_object('flagged', flagged);
end; $$;

create or replace function public.roster_json_(p_roster uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'quote', e.quote, 'event_name', e.event_name, 'event_date', e.event_date, 'location', e.location,
    'status', e.status, 'submitted_by_name', e.submitted_by_name, 'submitted_at', e.submitted_at,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'slot', x.slot, 'role_label', x.role_label, 'is_manager', x.is_manager, 'is_backup', x.is_backup,
        'planned_start', x.planned_start, 'planned_end', x.planned_end, 'full_name', coalesce(u.full_name, x.full_name),
        'phone', coalesce(u.phone, x.phone), 'worker_id', x.worker_id, 'employee_number', u.employee_number,
        'attendance', x.attendance, 'late_min', x.late_min, 'actual_start', x.actual_start, 'actual_end', x.actual_end, 'note', x.note,
        'rating', x.rating, 'review', x.review, 'is_extra', x.is_extra,
        'mgr_change', x.mgr_change, 'mgr_change_by_name', x.mgr_change_by_name, 'mgr_change_note', x.mgr_change_note,
        'mgr_change_at', to_char(x.mgr_change_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'academy_sync', x.academy_sync, 'academy_sync_note', x.academy_sync_note,
        'checkin_at', to_char(x.checkin_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'checkout_at', to_char(x.checkout_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'bl_level', (select b.level from public.staff_blacklist b where b.worker_id = x.worker_id limit 1),
        'has_shift', exists (select 1 from public.shifts s where s.worker_id = x.worker_id and s.shift_date = e.event_date
                             and coalesce(s.role, '') <> 'office' and s.status <> 'rejected'
                             and (lower(trim(coalesce(s.event_name, ''))) = lower(trim(coalesce(e.event_name, '')))
                                  or (coalesce(e.location, '') <> '' and lower(trim(coalesce(s.location, ''))) = lower(trim(e.location)))))
      ) order by coalesce(x.mgr_change, '') = 'removed', x.is_extra, x.slot) from public.event_roster_rows x left join public.users u on u.id = x.worker_id where x.roster_id = e.id), '[]'::jsonb))
  from public.event_rosters e where e.id = p_roster
$$;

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
  select 'hours_gap', 1, 'שעות בפועל רחוקות מהמתוכנן', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || x.planned_start || '-' || x.planned_end || ' → ' || coalesce(x.actual_start, x.planned_start) || '-' || coalesce(x.actual_end, x.planned_end),
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to and x.attendance in ('arrived', 'late', 'early')
    and public.hm_(x.planned_start) is not null and public.hm_(x.planned_end) is not null and not x.is_extra
    and (abs(((coalesce(public.hm_(x.actual_start), public.hm_(x.planned_start)) - public.hm_(x.planned_start) + 720) % 1440 + 1440) % 1440 - 720) > 60
      or abs(((coalesce(public.hm_(x.actual_end), public.hm_(x.planned_end)) - public.hm_(x.planned_end) + 720) % 1440 + 1440) % 1440 - 720) > 60)
  union all
  select 'walkin', 2, 'הגיע/ה בלי להיות בשיבוץ', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.is_extra and x.attendance in ('arrived', 'late', 'early') and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
  union all
  select 'mgr_unrated', 1, 'מנהל/ת צוות מחכה לדירוג שלך', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and x.is_manager and x.rating is null and x.attendance in ('arrived', 'late', 'early') and e.event_date >= public.il_now_()::date - 45
  union all
  select 'crew_change', 1, 'שינוי צוות באירוע',
         coalesce(u.full_name, x.full_name) || ' · ' || case x.mgr_change when 'added' then '➕ נוסף/ה' when 'replaced' then '🔄 נכנס/ה' else '➖ הוסר/ה' end
           || coalesce(' (' || x.mgr_change_note || ')', '') || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM') || ' · ע״י ' || coalesce(x.mgr_change_by_name, ''),
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.mgr_change is not null and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
  union all
  select 'crew_sync', 2, 'שינוי צוות שלא עודכן ביומן',
         coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM') || ' · ' || coalesce(x.academy_sync_note, ''),
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.academy_sync = 'failed' and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
  union all
  select 'parking', 1, 'החזר חנייה מחכה לאישור', u.full_name || ' · ' || c.event_name || ' · ₪' || c.amount, c.worker_id, c.claim_date
  from public.expense_claims c join public.users u on u.id = c.worker_id where c.status = 'pending'
  union all
  select 'promo', 1, '🎖️ מועמד/ת למנהל צוות', p.full_name || ' · ' || p.fives || ' דירוגי ⭐5', p.worker_id, null::date
  from public.promo_candidates_() p
$$;

commit;
