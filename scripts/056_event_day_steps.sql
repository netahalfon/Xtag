-- 056 · 31.12.2026 (s67): the event-day checklist of the team manager, and the office's view of it. Nothing is sent to anybody. Safe to run twice.
-- app_settings.day_steps: 0 = off, 1 = only the pilot people (event_day_pilot), 2 = every team manager. Never blocks the payroll send.
insert into public.app_settings (key, value) values ('day_steps', '1'::jsonb) on conflict (key) do nothing;
create table if not exists public.event_day_pilot (user_id uuid primary key references public.users(id) on delete cascade);
create table if not exists public.event_day_steps (
  roster_id uuid not null references public.event_rosters(id) on delete cascade,
  step      text not null check (step in ('equip', 'left', 'setup', 'check', 'brief', 'open', 'photos', 'count', 'collect', 'sos')),
  state     text not null check (state in ('done', 'gap', 'open')),
  note      text not null default '',
  by_id     uuid references public.users(id) on delete set null,
  by_name   text,
  at        timestamptz not null default now(),
  primary key (roster_id, step)
);
alter table public.event_day_pilot enable row level security;
alter table public.event_day_steps enable row level security;
revoke all on table public.event_day_pilot, public.event_day_steps from anon, authenticated;

create or replace function public.day_steps_on_()
returns boolean language sql stable security definer set search_path = public as $$
  select case coalesce((select s.value #>> '{}' from public.app_settings s where s.key = 'day_steps'), '0')
           when '2' then true when '1' then exists (select 1 from public.event_day_pilot p where p.user_id = auth.uid()) else false end
$$;
create or replace function public.day_steps_json_(p_roster uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(d.step, jsonb_build_object('state', d.state, 'note', d.note, 'by', d.by_name, 'at', to_char(d.at at time zone 'Asia/Jerusalem', 'HH24:MI'))), '{}'::jsonb)
  from public.event_day_steps d where d.roster_id = p_roster and d.state <> 'open'
$$;
create or replace function public.day_steps_get(p_roster uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.roster_can_(p_roster);
  if not public.day_steps_on_() then return jsonb_build_object('on', false); end if;
  return jsonb_build_object('on', true, 'steps', public.day_steps_json_(p_roster));
end; $$;
create or replace function public.day_steps_set(p_roster uuid, p_step text, p_state text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare d date; t date := public.il_now_()::date; v text := left(trim(coalesce(p_note, '')), 300);
begin
  perform public.roster_can_(p_roster);
  if not public.day_steps_on_() then raise exception 'forbidden' using errcode = '42501'; end if;
  select e.event_date into d from public.event_rosters e where e.id = p_roster;
  if d is null or d not between t - 1 and t + 1 then raise exception 'not event day' using errcode = '22023'; end if;
  if p_state = 'gap' and v = '' then raise exception 'empty note' using errcode = '22023'; end if;
  insert into public.event_day_steps as x (roster_id, step, state, note, by_id, by_name)
  values (p_roster, p_step, p_state, v, auth.uid(), (select nullif(trim(u.full_name), '') from public.users u where u.id = auth.uid()))
  on conflict (roster_id, step) do update set state = excluded.state, note = excluded.note, by_id = excluded.by_id, by_name = excluded.by_name, at = now();
  return jsonb_build_object('on', true, 'steps', public.day_steps_json_(p_roster));
end; $$;
-- office: { roster id: steps } of one day, only events where somebody has already marked something
create or replace function public.admin_day_steps(p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(e.id, public.day_steps_json_(e.id)) from public.event_rosters e
                   where e.event_date = p_date and exists (select 1 from public.event_day_steps d where d.roster_id = e.id and d.state <> 'open')), '{}'::jsonb);
end; $$;
-- 010 + the new key
create or replace function public.admin_setting_set(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key not in ('promo_min_fives', 'late_grace_min', 'parking_max', 'day_steps') or jsonb_typeof(p_value) <> 'number' then raise exception 'bad setting' using errcode = '22023'; end if;
  if p_key = 'day_steps' and p_value not in ('0'::jsonb, '1'::jsonb, '2'::jsonb) then raise exception 'bad setting' using errcode = '22023'; end if;
  update public.app_settings set value = p_value, updated_at = now() where key = p_key;
end; $$;

revoke all on function public.day_steps_on_(), public.day_steps_json_(uuid) from public, anon, authenticated;
revoke all on function public.day_steps_get(uuid), public.day_steps_set(uuid, text, text, text), public.admin_day_steps(date) from public, anon;
grant execute on function public.day_steps_get(uuid), public.day_steps_set(uuid, text, text, text), public.admin_day_steps(date) to authenticated;
-- Off at once: update public.app_settings set value = '0' where key = 'day_steps';
