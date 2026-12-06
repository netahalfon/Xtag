-- =====================================================================
-- XTAG Workforce — ⭐ דירוג עובדים וביקורות (גל 3, 06.12.2026, תמוז)
-- בסוף אירוע ("📋 הזנה מאירוע") מנהל הצוות (או admin) נותן לכל מי שהגיע 1–5 כוכבים, סדרת "הדלפק":
--   1 נפל מהעמדה · 2 תקע את התור · 3 מדפיס תגים · 4 בעל/ת עמדה · 5 שובר/ת תורים
-- + משפט על העבודה (חובה ב-1, 2 ו-5 כוכבים). לא מדרגים את עצמך.
-- לא הגיע/ה = אוטומטית ⭐ 1 "נפל מהעמדה" + משפט הסבר חובה (תמוז 06.12).
-- נוכחות חדשה: early = שוחרר/ה מוקדם (מציינים שעת סיום). באיחור מציינים שעת התחלה. השכר לפי השעות בפועל.
-- 1 כוכב → ⚠️ "לבדוק" ברשימה השחורה (כמו הברזה).
-- מזה מחושבת רמת עובד: ⭐ מוביל / רגיל / 🌱 חדש / 📉 דירוג נמוך (אמינות = נוכחות של 180 הימים האחרונים).
-- הביקורות עצמן: admin בלבד. האקדמיה מקבלת רק את הרמה (בלי טקסט). העובד לא רואה כלום.
-- תנאי מוקדם: 05_צוות_אירוע_נוכחות.sql. בטוח להרצה חוזרת.
-- =====================================================================

alter table public.event_roster_rows add column if not exists rating        smallint check (rating between 1 and 5);
-- attendance: + early (שוחרר/ה מוקדם)
alter table public.event_roster_rows drop constraint if exists event_roster_rows_attendance_check;
alter table public.event_roster_rows add constraint event_roster_rows_attendance_check
  check (attendance in ('arrived', 'late', 'early', 'no_show', 'not_needed'));
alter table public.event_roster_rows add column if not exists review        text;
alter table public.event_roster_rows add column if not exists rated_by      uuid references public.users(id) on delete set null;
alter table public.event_roster_rows add column if not exists rated_by_name text;

-- ---------- rows → json (now with the rating) ----------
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
        'rating', x.rating, 'review', x.review,
        'bl_level', (select b.level from public.staff_blacklist b where b.worker_id = x.worker_id limit 1),
        'has_shift', exists (select 1 from public.shifts s where s.worker_id = x.worker_id and s.shift_date = e.event_date)
      ) order by x.slot) from public.event_roster_rows x left join public.users u on u.id = x.worker_id where x.roster_id = e.id), '[]'::jsonb))
  from public.event_rosters e where e.id = p_roster
$$;

-- ---------- write the marks + the rating (never your own row) ----------
create or replace function public.roster_apply_rows_(p_roster uuid, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb; me text; rt int;
begin
  select coalesce(nullif(trim(u.full_name), ''), u.email) into me from public.users u where u.id = auth.uid();
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    rt := case when coalesce(x->>'rating', '') ~ '^[1-5]$' then (x->>'rating')::int else null end;
    update public.event_roster_rows set
      worker_id     = coalesce(worker_id, (select u.id from public.users u where u.id = nullif(x->>'worker_id', '')::uuid)),
      attendance    = case when x->>'attendance' in ('arrived', 'late', 'early', 'no_show', 'not_needed') then x->>'attendance' else null end,
      late_min      = case when coalesce(x->>'late_min', '') ~ '^\d{1,4}$' then (x->>'late_min')::int else null end,
      actual_start  = case when coalesce(x->>'actual_start', '') ~ '^\d{1,2}:\d{2}$' then x->>'actual_start' else null end,
      actual_end    = case when coalesce(x->>'actual_end', '') ~ '^\d{1,2}:\d{2}$' then x->>'actual_end' else null end,
      note          = nullif(left(trim(coalesce(x->>'note', '')), 300), ''),
      shift_created = coalesce((x->>'shift_created')::boolean, false)
    where id = (x->>'id')::uuid and roster_id = p_roster;
    -- the rating: someone who came (the stars given), a no-show = 1 automatically; never by themself
    update public.event_roster_rows set
      rating        = case when attendance = 'no_show' then 1 when attendance in ('arrived', 'late', 'early') then rt else null end,
      review        = case when attendance in ('arrived', 'late', 'early', 'no_show') then nullif(left(trim(coalesce(x->>'review', '')), 400), '') else null end,
      rated_by      = case when attendance = 'no_show' or (attendance in ('arrived', 'late', 'early') and rt is not null) then auth.uid() else null end,
      rated_by_name = case when attendance = 'no_show' or (attendance in ('arrived', 'late', 'early') and rt is not null) then me else null end
    where id = (x->>'id')::uuid and roster_id = p_roster and worker_id is distinct from auth.uid();
  end loop;
end; $$;

-- ---------- close the event: no-show or 1 ⭐ → ⚠️ "לבדוק" ----------
create or replace function public.roster_finish(p_roster uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text; ev text; d date; flagged int := 0; w record; why text;
begin
  perform public.roster_can_(p_roster);
  if not exists (select 1 from public.event_rosters where id = p_roster and status = 'submitting') then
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
        else '⭐ נפל מהעמדה באירוע ' || coalesce(ev, '') || ' ' || to_char(d, 'DD.MM.YY') || ': ' || coalesce(w.review, '') end;
      insert into public.staff_blacklist (worker_id, full_name, phone, level, reason, added_by, added_by_name)
      values (w.worker_id, w.full_name, w.phone, 'check', left(why, 300), auth.uid(), 'אוטומטי: ' || coalesce(me, ''));
      flagged := flagged + 1;
    end if;
  end loop;
  update public.event_rosters set status = 'submitted', submitted_by = auth.uid(), submitted_by_name = me, submitted_at = now(), updated_at = now()
   where id = p_roster;
  return jsonb_build_object('flagged', flagged);
end; $$;

-- ---------- the score of every worker (internal) ----------
-- events/reliability: the last 180 days of sent events. rating: the average of the last 10 ratings.
-- tier: new (< 3 events) · low (avg < 3 or 2+ no-shows) · top (avg ≥ 4.5, reliability ≥ 95%, 3+ ratings) · regular
create or replace function public.worker_scores_()
returns table (worker_id uuid, events int, arrived int, late int, no_show int, reliability numeric, rated int, avg_rating numeric, tier text)
language sql stable security definer set search_path = public as $$
  with att as (
    select x.worker_id,
           count(*) filter (where x.attendance in ('arrived', 'late', 'early', 'no_show'))::int events,
           count(*) filter (where x.attendance in ('arrived', 'early'))::int arrived, -- released early by the manager = on time
           count(*) filter (where x.attendance = 'late')::int late,
           count(*) filter (where x.attendance = 'no_show')::int no_show
    from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id
    where e.status = 'submitted' and x.worker_id is not null and e.event_date >= current_date - 180
    group by x.worker_id
  ), rt as (
    select z.worker_id, count(*)::int rated, round(avg(z.rating)::numeric, 1) avg_rating
    from (select x.worker_id, x.rating, row_number() over (partition by x.worker_id order by e.event_date desc) n
          from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id
          where e.status = 'submitted' and x.rating is not null and x.worker_id is not null) z
    where z.n <= 10 group by z.worker_id
  )
  select a.worker_id, a.events, a.arrived, a.late, a.no_show,
         case when a.events > 0 then round((a.arrived + 0.5 * a.late) / a.events, 2) end,
         coalesce(r.rated, 0), r.avg_rating,
         case when a.events < 3 then 'new'
              when r.avg_rating < 3 or a.no_show >= 2 then 'low'
              when r.avg_rating >= 4.5 and r.rated >= 3 and (a.arrived + 0.5 * a.late) / a.events >= 0.95 then 'top'
              else 'regular' end
  from att a left join rt r on r.worker_id = a.worker_id
$$;

-- ---------- portal, admin only: a worker's card (score + every event + every review) ----------
create or replace function public.worker_history(p_worker uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'score', (select to_jsonb(s) from public.worker_scores_() s where s.worker_id = p_worker),
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'event_name', e.event_name, 'event_date', e.event_date, 'role_label', x.role_label, 'attendance', x.attendance,
        'late_min', x.late_min, 'rating', x.rating, 'review', x.review, 'actual_start', x.actual_start, 'actual_end', x.actual_end,
        'note', x.note, 'rated_by_name', x.rated_by_name, 'submitted_by_name', e.submitted_by_name
      ) order by e.event_date desc)
      from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id
      where x.worker_id = p_worker and e.status = 'submitted'), '[]'::jsonb)
  ) into out;
  return out;
end; $$;

-- ---------- Academy (with the key): the tier only, no texts ----------
create or replace function public.academy_worker_tiers(p_key text)
returns table (worker_id uuid, full_name text, phone text, tier text, avg_rating numeric, rated int, reliability numeric, events int)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select s.worker_id, u.full_name, u.phone, s.tier, s.avg_rating, s.rated, s.reliability, s.events
               from public.worker_scores_() s join public.users u on u.id = s.worker_id;
end; $$;

revoke all on function public.worker_scores_(), public.worker_history(uuid), public.academy_worker_tiers(text) from public, anon;
revoke all on function public.worker_scores_() from authenticated; -- internal
grant execute on function public.worker_history(uuid) to authenticated;
grant execute on function public.academy_worker_tiers(text) to anon, authenticated;
-- (roster_json_ / roster_apply_rows_ / roster_finish keep the grants of 05)

-- בדיקה: select * from public.worker_scores_() limit 5;
-- ביטול: drop function if exists public.academy_worker_tiers(text), public.worker_history(uuid), public.worker_scores_();
--        alter table public.event_roster_rows drop column if exists rating, drop column if exists review,
--          drop column if exists rated_by, drop column if exists rated_by_name;
--        + להריץ שוב את 05 (מחזיר את roster_json_/roster_apply_rows_/roster_finish הקודמים)
