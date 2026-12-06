-- =====================================================================
-- XTAG Workforce (xtagShifts) — 📋 צוות אירוע ← נוכחות ← משכורות (גל 2, 06.12.2026, תמוז)
-- האקדמיה שולחת כל בוקר (ובמהלך היום) את הצוות של כל יום-אירוע מהיומן.
-- בפורטל: מנהל הצוות של האירוע (או admin) מסמן לכל עובד הגיע / איחר / לא הגיע / לא נדרש,
-- מתקן שעות ושולח. משמרות נוצרות במסלול הקיים (pending ← admin מאשר).
-- מי שלא הגיע: מסומן אוטומטית ⚠️ "לבדוק" ברשימה השחורה (החלטת תמוז).
-- אין גישה ישירה לטבלאות: רק דרך הפונקציות (SECURITY DEFINER). בטוח להרצה חוזרת.
-- תנאי מוקדם: 04_רשימה_שחורה.sql (academy_key_ok_, staff_blacklist).
-- =====================================================================

create table if not exists public.event_rosters (
  id                uuid primary key default gen_random_uuid(),
  src_event_id      text not null unique,          -- Google Calendar event id (one event-day)
  quote             text,
  event_name        text not null default '',
  event_date        date not null,
  location          text,
  status            text not null default 'open' check (status in ('open', 'submitting', 'submitted')),
  submitted_by      uuid references public.users(id) on delete set null,
  submitted_by_name text,
  submitted_at      timestamptz,
  pushed_at         timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists event_rosters_date_idx on public.event_rosters (event_date);

create table if not exists public.event_roster_rows (
  id            uuid primary key default gen_random_uuid(),
  roster_id     uuid not null references public.event_rosters(id) on delete cascade,
  slot          int not null,
  role_label    text not null default '',            -- as written in the calendar: מנהל אירוע / מנהל צוות / דייל / גיבוי / הכוונה
  is_manager    boolean not null default false,
  is_backup     boolean not null default false,
  planned_start text,                                -- "HH:MM"
  planned_end   text,
  full_name     text not null default '',
  phone         text,
  worker_id     uuid references public.users(id) on delete set null,
  attendance    text check (attendance in ('arrived', 'late', 'no_show', 'not_needed')),
  late_min      int,
  actual_start  text,
  actual_end    text,
  note          text,
  shift_created boolean not null default false,
  unique (roster_id, slot)
);
create index if not exists event_roster_rows_worker_idx on public.event_roster_rows (worker_id);

alter table public.event_rosters enable row level security;
alter table public.event_roster_rows enable row level security;
revoke all on table public.event_rosters, public.event_roster_rows from anon, authenticated;

-- ---------- helper: phone digits, 972 → 0 ----------
create or replace function public.roster_phone_(p text)
returns text language sql immutable set search_path = public as $$
  select case when d like '972%' then '0' || substr(d, 4) else nullif(d, '') end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') d) x
$$;

-- ---------- Academy: push event-days (upsert; a submitted event is never touched) ----------
-- p_rosters: [{ src_event_id, quote, event_name, event_date 'YYYY-MM-DD', location,
--               rows: [{ slot, role, is_manager, is_backup, start 'HH:MM', end 'HH:MM', name, phone }] }]
create or replace function public.academy_roster_push(p_key text, p_rosters jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb; x jsonb; rid uuid; st text; n_up int := 0; n_skip int := 0; ph text; wid uuid; nm text;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rosters, '[]'::jsonb)) loop
    if coalesce(r->>'src_event_id', '') = '' or coalesce(r->>'event_date', '') = '' then n_skip := n_skip + 1; continue; end if;
    if (r->>'event_date')::date < current_date - 14 or (r->>'event_date')::date > current_date + 1 then n_skip := n_skip + 1; continue; end if;
    select id, status into rid, st from public.event_rosters where src_event_id = r->>'src_event_id';
    if rid is not null and st <> 'open' then n_skip := n_skip + 1; continue; end if;
    if rid is null then
      insert into public.event_rosters (src_event_id, quote, event_name, event_date, location)
      values (r->>'src_event_id', nullif(r->>'quote', ''), left(coalesce(r->>'event_name', ''), 200), (r->>'event_date')::date, nullif(left(coalesce(r->>'location', ''), 200), ''))
      returning id into rid;
    else
      update public.event_rosters set quote = nullif(r->>'quote', ''), event_name = left(coalesce(r->>'event_name', ''), 200),
             event_date = (r->>'event_date')::date, location = nullif(left(coalesce(r->>'location', ''), 200), ''),
             pushed_at = now(), updated_at = now()
       where id = rid;
    end if;
    -- rows: replace the planned crew (nothing was marked yet: the event is still open)
    delete from public.event_roster_rows where roster_id = rid;
    for x in select * from jsonb_array_elements(coalesce(r->'rows', '[]'::jsonb)) loop
      ph := public.roster_phone_(x->>'phone');
      nm := trim(coalesce(x->>'name', ''));
      wid := null;
      if ph is not null then select u.id into wid from public.users u where u.phone = ph limit 1; end if;
      if wid is null and nm <> '' then   -- no phone in the calendar: an exact, unique name
        select min(u.id::text)::uuid into wid from public.users u where lower(trim(u.full_name)) = lower(nm)
        having count(*) = 1;
      end if;
      insert into public.event_roster_rows (roster_id, slot, role_label, is_manager, is_backup, planned_start, planned_end, full_name, phone, worker_id)
      values (rid, (x->>'slot')::int, left(coalesce(x->>'role', ''), 40), coalesce((x->>'is_manager')::boolean, false),
              coalesce((x->>'is_backup')::boolean, false), nullif(x->>'start', ''), nullif(x->>'end', ''), left(nm, 80), ph, wid)
      on conflict (roster_id, slot) do nothing;
    end loop;
    n_up := n_up + 1;
  end loop;
  return jsonb_build_object('upserted', n_up, 'skipped', n_skip);
end; $$;

-- ---------- portal: may the caller fill this event? admin, or a manager slot of this event ----------
create or replace function public.roster_can_(p_roster uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r = 'admin' then return 'admin'; end if;
  if r = 'manager' and exists (select 1 from public.event_roster_rows x where x.roster_id = p_roster and x.is_manager and x.worker_id = auth.uid()) then
    return 'manager';
  end if;
  raise exception 'forbidden' using errcode = '42501';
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
        'bl_level', (select b.level from public.staff_blacklist b where b.worker_id = x.worker_id limit 1),
        'has_shift', exists (select 1 from public.shifts s where s.worker_id = x.worker_id and s.shift_date = e.event_date)
      ) order by x.slot) from public.event_roster_rows x left join public.users u on u.id = x.worker_id where x.roster_id = e.id), '[]'::jsonb))
  from public.event_rosters e where e.id = p_roster
$$;

-- ---------- portal: the events waiting for the caller (from the morning of the event day) ----------
create or replace function public.roster_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r text; out jsonb;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(public.roster_json_(e.id) order by e.event_date desc, e.event_name), '[]'::jsonb) into out
  from public.event_rosters e
  where e.event_date between current_date - 14 and current_date
    and (e.status <> 'submitted' or e.submitted_at > now() - interval '2 days')
    and (r = 'admin' or exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.is_manager and x.worker_id = auth.uid()));
  return out;
end; $$;

-- ---------- portal: claim an event for submitting (one submit per event-day) ----------
create or replace function public.roster_claim(p_roster uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok uuid;
begin
  perform public.roster_can_(p_roster);
  update public.event_rosters set status = 'submitting', updated_at = now()
   where id = p_roster and event_date <= current_date
     and (status = 'open' or (status = 'submitting' and updated_at < now() - interval '10 minutes'))
  returning id into ok;
  if ok is null then raise exception 'already submitted' using errcode = '23505'; end if;
  return public.roster_json_(p_roster);
end; $$;

create or replace function public.roster_release(p_roster uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.roster_can_(p_roster);
  update public.event_rosters set status = 'open', updated_at = now() where id = p_roster and status = 'submitting';
end; $$;

-- ---------- internal: write the marks of the rows (worker chosen by hand only where the calendar name had no match) ----------
create or replace function public.roster_apply_rows_(p_roster uuid, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    update public.event_roster_rows set
      worker_id     = coalesce(worker_id, (select u.id from public.users u where u.id = nullif(x->>'worker_id', '')::uuid)),
      attendance    = case when x->>'attendance' in ('arrived', 'late', 'no_show', 'not_needed') then x->>'attendance' else null end,
      late_min      = case when coalesce(x->>'late_min', '') ~ '^\d{1,4}$' then (x->>'late_min')::int else null end,
      actual_start  = case when coalesce(x->>'actual_start', '') ~ '^\d{1,2}:\d{2}$' then x->>'actual_start' else null end,
      actual_end    = case when coalesce(x->>'actual_end', '') ~ '^\d{1,2}:\d{2}$' then x->>'actual_end' else null end,
      note          = nullif(left(trim(coalesce(x->>'note', '')), 300), ''),
      shift_created = coalesce((x->>'shift_created')::boolean, false)
    where id = (x->>'id')::uuid and roster_id = p_roster;
  end loop;
end; $$;

-- ---------- portal: save the marks during the event (live, on site) without closing it ----------
create or replace function public.roster_save(p_roster uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.roster_can_(p_roster);
  if not exists (select 1 from public.event_rosters where id = p_roster and status = 'open') then
    raise exception 'already submitted' using errcode = '23505';
  end if;
  perform public.roster_apply_rows_(p_roster, jsonb_build_array() || (select coalesce(jsonb_agg(r - 'shift_created'), '[]'::jsonb) from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r));
  update public.event_rosters set updated_at = now() where id = p_roster;
  return public.roster_json_(p_roster);
end; $$;

-- ---------- portal: save the attendance and close the event; no-show → ⚠️ "לבדוק" ----------
-- p_rows: [{ id, attendance, late_min, actual_start, actual_end, note, shift_created }]
create or replace function public.roster_finish(p_roster uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; me text; ev text; d date; flagged int := 0; w record;
begin
  perform public.roster_can_(p_roster);
  if not exists (select 1 from public.event_rosters where id = p_roster and status = 'submitting') then
    raise exception 'not claimed' using errcode = '22023';
  end if;
  select coalesce(nullif(trim(u.full_name), ''), u.email) into me from public.users u where u.id = auth.uid();
  select e.event_name, e.event_date into ev, d from public.event_rosters e where e.id = p_roster;
  perform public.roster_apply_rows_(p_roster, p_rows);
  -- no-show (not a backup that wasn't needed) → ⚠️ unless already listed
  for w in select x.worker_id, u.full_name, u.phone from public.event_roster_rows x join public.users u on u.id = x.worker_id
           where x.roster_id = p_roster and x.attendance = 'no_show' loop
    if not exists (select 1 from public.staff_blacklist b where b.worker_id = w.worker_id or (w.phone is not null and b.phone = w.phone)) then
      insert into public.staff_blacklist (worker_id, full_name, phone, level, reason, added_by, added_by_name)
      values (w.worker_id, w.full_name, w.phone, 'check', left('לא הגיע/ה לאירוע ' || coalesce(ev, '') || ' ' || to_char(d, 'DD.MM.YY') || ' (סומן אוטומטית)', 300),
              auth.uid(), 'אוטומטי: ' || coalesce(me, ''));
      flagged := flagged + 1;
    end if;
  end loop;
  update public.event_rosters set status = 'submitted', submitted_by = auth.uid(), submitted_by_name = me, submitted_at = now(), updated_at = now()
   where id = p_roster;
  return jsonb_build_object('flagged', flagged);
end; $$;

revoke all on function public.roster_phone_(text), public.academy_roster_push(text, jsonb), public.roster_can_(uuid), public.roster_json_(uuid),
  public.roster_list(), public.roster_claim(uuid), public.roster_release(uuid), public.roster_finish(uuid, jsonb),
  public.roster_apply_rows_(uuid, jsonb), public.roster_save(uuid, jsonb) from public, anon;
revoke all on function public.roster_phone_(text), public.roster_can_(uuid), public.roster_json_(uuid), public.roster_apply_rows_(uuid, jsonb) from authenticated; -- internal helpers only
grant execute on function public.roster_list(), public.roster_claim(uuid), public.roster_release(uuid), public.roster_finish(uuid, jsonb), public.roster_save(uuid, jsonb) to authenticated;
grant execute on function public.academy_roster_push(text, jsonb) to anon, authenticated;

-- בדיקה: select count(*) from public.event_rosters;
-- ביטול מלא:
-- drop function if exists public.academy_roster_push(text,jsonb), public.roster_list(), public.roster_claim(uuid), public.roster_release(uuid),
--   public.roster_finish(uuid,jsonb), public.roster_save(uuid,jsonb), public.roster_apply_rows_(uuid,jsonb), public.roster_json_(uuid), public.roster_can_(uuid), public.roster_phone_(text);
-- drop table if exists public.event_roster_rows, public.event_rosters;
