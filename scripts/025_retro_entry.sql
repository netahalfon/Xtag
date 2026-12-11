-- 025 · 11.12.2026 (Tamuz): 🕓 retro payroll entry — events of the last 14 days that were never entered.
-- The Academy sends the past event-days to a waiting table (retro_events). They are NOT event rosters yet, so nothing
-- changes in the morning screen, the exceptions, the feedback or the parking. Only when someone opens an event in
-- /manager/retro-entry does it become a normal roster, and from there the flow is the existing one
-- (mark → rate → send → pending shifts → admin approves).
-- Needs: 008–022. Safe to run again.
begin;

create table if not exists public.retro_events (
  src_event_id text primary key,             -- Google Calendar event id (one event-day)
  quote        text,
  event_name   text not null default '',
  event_date   date not null,
  location     text,
  rows         jsonb not null default '[]'::jsonb,
  pushed_at    timestamptz not null default now()
);
alter table public.retro_events enable row level security;
revoke all on table public.retro_events from anon, authenticated;

-- calendar name / phone → portal worker (same rule as academy_roster_push: the phone, else an exact and unique name)
create or replace function public.retro_worker_(p_phone text, p_name text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare ph text := public.roster_phone_(p_phone); wid uuid;
begin
  if ph is not null then select u.id into wid from public.users u where u.phone = ph limit 1; end if;
  if wid is null and trim(coalesce(p_name, '')) <> '' then
    select min(u.id::text)::uuid into wid from public.users u where lower(trim(u.full_name)) = lower(trim(p_name)) having count(*) = 1;
  end if;
  return wid;
end; $$;

-- ---------- Academy: the past event-days (full list each time; an event that left the calendar leaves the list) ----------
create or replace function public.academy_retro_push(p_key text, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb; today date := public.il_now_()::date; d date; seen text[] := '{}'; n int := 0;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) loop
    if coalesce(r->>'src_event_id', '') = '' or coalesce(r->>'event_date', '') = '' or jsonb_typeof(r->'rows') is distinct from 'array'
       or jsonb_array_length(r->'rows') = 0 then continue; end if;
    d := (r->>'event_date')::date;
    if d < today - 14 or d >= today then continue; end if;
    insert into public.retro_events (src_event_id, quote, event_name, event_date, location, rows)
    values (r->>'src_event_id', nullif(r->>'quote', ''), left(coalesce(r->>'event_name', ''), 200), d, nullif(left(coalesce(r->>'location', ''), 200), ''), r->'rows')
    on conflict (src_event_id) do update set quote = excluded.quote, event_name = excluded.event_name, event_date = excluded.event_date,
      location = excluded.location, rows = excluded.rows, pushed_at = now();
    seen := seen || (r->>'src_event_id');
    n := n + 1;
  end loop;
  if n > 0 then delete from public.retro_events where not (src_event_id = any (seen)); end if; -- nothing read (a glitch) → keep
  return jsonb_build_object('events', n);
end; $$;

-- ---------- portal: past events with no roster yet (admin: all; team manager: only their own) ----------
create or replace function public.retro_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r text; today date := public.il_now_()::date; out jsonb;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'src_event_id', e.src_event_id, 'quote', e.quote, 'event_name', e.event_name, 'event_date', e.event_date, 'location', e.location,
           'days_left', 14 - (today - e.event_date), 'crew', c.crew, 'unmatched', c.unmatched, 'with_shift', c.with_shift)
           order by e.event_date desc, e.event_name), '[]'::jsonb) into out
  from public.retro_events e
  cross join lateral (
    select count(*) as crew, count(*) filter (where w.wid is null) as unmatched,
           count(*) filter (where exists (select 1 from public.shifts s where s.worker_id = w.wid and s.shift_date = e.event_date
                                          and coalesce(s.role, '') <> 'office' and s.status <> 'rejected')) as with_shift,
           coalesce(bool_or(w.mgr and w.wid = auth.uid()), false) as mine
    from (select public.retro_worker_(x->>'phone', x->>'name') as wid, coalesce((x->>'is_manager')::boolean, false) as mgr
          from jsonb_array_elements(e.rows) x) w
  ) c
  where e.event_date between today - 14 and today - 1
    and not exists (select 1 from public.event_rosters q where q.src_event_id = e.src_event_id)
    and (r = 'admin' or c.mine);
  return out;
end; $$;

-- ---------- portal: open a past event → a normal roster (not allowed → everything rolls back) ----------
create or replace function public.retro_open(p_src text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.retro_events; rid uuid; today date := public.il_now_()::date;
begin
  if not public.is_role_(array['manager', 'admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  select id into rid from public.event_rosters where src_event_id = p_src;
  if rid is null then
    select * into e from public.retro_events where src_event_id = p_src;
    if not found then raise exception 'event not found' using errcode = '22023'; end if;
    if e.event_date < today - 14 or e.event_date >= today then raise exception 'window closed' using errcode = '22023'; end if;
    insert into public.event_rosters (src_event_id, quote, event_name, event_date, location)
    values (e.src_event_id, e.quote, e.event_name, e.event_date, e.location)
    on conflict (src_event_id) do nothing returning id into rid;
    if rid is null then  -- someone opened it this very second
      select id into rid from public.event_rosters where src_event_id = p_src;
    else
      insert into public.event_roster_rows (roster_id, slot, role_label, is_manager, is_backup, planned_start, planned_end, full_name, phone, worker_id, note)
      select rid, (x->>'slot')::int, left(coalesce(x->>'role', ''), 40), coalesce((x->>'is_manager')::boolean, false),
             coalesce((x->>'is_backup')::boolean, false), nullif(x->>'start', ''), nullif(x->>'end', ''), left(trim(coalesce(x->>'name', '')), 80),
             public.roster_phone_(x->>'phone'), public.retro_worker_(x->>'phone', x->>'name'), nullif(left(coalesce(x->>'note', ''), 300), '')
      from jsonb_array_elements(e.rows) x
      on conflict (roster_id, slot) do nothing;
    end if;
  end if;
  perform public.roster_can_(rid);
  return public.roster_json_(rid);
end; $$;

-- ---------- portal: what these workers already have on the event's date (against paying twice). No pay amounts. ----------
create or replace function public.roster_day_shifts(p_roster uuid, p_workers uuid[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.roster_can_(p_roster);
  return coalesce((select jsonb_agg(jsonb_build_object('worker_id', s.worker_id, 'event_name', coalesce(nullif(s.event_name, ''), s.location),
      'start', left(s.start_time::text, 5), 'end', left(s.end_time::text, 5), 'status', s.status) order by s.start_time)
    from public.shifts s join public.event_rosters e on e.id = p_roster and s.shift_date = e.event_date
    where coalesce(s.role, '') <> 'office' and s.status <> 'rejected'
      and (s.worker_id = any (coalesce(p_workers, '{}')) or s.worker_id in (select x.worker_id from public.event_roster_rows x where x.roster_id = p_roster))), '[]'::jsonb);
end; $$;

-- ---------- sending: up to 14 days after the event, enforced here too (the rest = 016) ----------
create or replace function public.roster_claim(p_roster uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok uuid;
begin
  perform public.roster_can_(p_roster);
  if exists (select 1 from public.event_rosters where id = p_roster and event_date < public.il_now_()::date - 14) then
    raise exception 'window closed' using errcode = '22023';
  end if;
  update public.event_rosters set status = 'submitting', claimed_by = auth.uid(), updated_at = now()
   where id = p_roster and event_date <= public.il_now_()::date
     and (status = 'open' or (status = 'submitting' and updated_at < now() - interval '10 minutes'))
  returning id into ok;
  if ok is null then raise exception 'already submitted' using errcode = '23505'; end if;
  return public.roster_json_(p_roster);
end; $$;

revoke all on function public.retro_worker_(text, text) from public, anon, authenticated;
revoke all on function public.academy_retro_push(text, jsonb), public.retro_list(), public.retro_open(text),
  public.roster_day_shifts(uuid, uuid[]) from public, anon;
grant execute on function public.academy_retro_push(text, jsonb) to anon, authenticated;
grant execute on function public.retro_list(), public.retro_open(text), public.roster_day_shifts(uuid, uuid[]) to authenticated;

commit;
-- undo: drop function public.academy_retro_push(text,jsonb), public.retro_list(), public.retro_open(text),
--   public.roster_day_shifts(uuid,uuid[]), public.retro_worker_(text,text); drop table public.retro_events; + roster_claim from 016.
