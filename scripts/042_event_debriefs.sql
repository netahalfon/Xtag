-- =====================================================================
-- 042 · תחקירי אירועים (m47): the team manager's own points after an event → the Academy writes the debrief.
-- Portal: only the event's team manager (or an admin) writes. Academy: pulls with the existing key, sends back
-- "what changes" and the reminders for the next event. No direct table access. Safe to run again.
-- Needs: 008 (event_rosters, roster_can_), 007 (academy_key_ok_), 010 (il_now_), 017 (mgr_change).
-- Undo: drop function debrief_list, debrief_save, academy_debrief_pull, academy_debrief_out; drop the two tables.
-- =====================================================================
create table if not exists public.event_debriefs (
  roster_id   uuid not null references public.event_rosters(id) on delete cascade,
  author_id   uuid not null references public.users(id) on delete cascade,
  author_name text not null default '',
  all_good    boolean not null default false,
  marks       jsonb not null default '{}'::jsonb,   -- { "desks": 25, "unreg": null }: kind → minutes, if known
  note        text,
  good        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (roster_id, author_id)
);
create table if not exists public.event_debrief_out (  -- written by the Academy only
  src_event_id text primary key,
  changes      jsonb not null default '[]'::jsonb,     -- after approval: what changes for the crew
  hints        jsonb not null default '[]'::jsonb,     -- reminders from this client's earlier events
  updated_at   timestamptz not null default now()
);
alter table public.event_debriefs enable row level security;
alter table public.event_debrief_out enable row level security;
revoke all on table public.event_debriefs, public.event_debrief_out from anon, authenticated;

-- the caller's events of the last 14 days (Israel date)
create or replace function public.debrief_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r text; out jsonb;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'roster_id', e.id, 'event_name', e.event_name, 'event_date', e.event_date, 'location', e.location,
      'mine', (select jsonb_build_object('all_good', d.all_good, 'marks', d.marks, 'note', d.note, 'good', d.good, 'updated_at', d.updated_at)
                 from public.event_debriefs d where d.roster_id = e.id and d.author_id = auth.uid()),
      'changes', coalesce(o.changes, '[]'::jsonb), 'hints', coalesce(o.hints, '[]'::jsonb)
    ) order by e.event_date desc, e.event_name), '[]'::jsonb) into out
  from public.event_rosters e left join public.event_debrief_out o on o.src_event_id = e.src_event_id
  where e.event_date between public.il_now_()::date - 14 and public.il_now_()::date
    and (r = 'admin' or exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.is_manager
         and coalesce(x.mgr_change, '') <> 'removed' and x.worker_id = auth.uid()));
  return out;
end; $$;

-- one report per person per event: sending again updates it
create or replace function public.debrief_save(p_roster uuid, p_all_good boolean, p_marks jsonb, p_note text, p_good text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m jsonb := '{}'::jsonb; k text; v jsonb; n text := nullif(left(trim(coalesce(p_note, '')), 1500), '');
        g text := nullif(left(trim(coalesce(p_good, '')), 500), ''); ok boolean := coalesce(p_all_good, false); d date;
begin
  perform public.roster_can_(p_roster);
  select event_date into d from public.event_rosters where id = p_roster;
  if d is null or d > public.il_now_()::date or d < public.il_now_()::date - 14 then raise exception 'window closed' using errcode = '22023'; end if;
  if not ok then
    if jsonb_typeof(coalesce(p_marks, '{}'::jsonb)) <> 'object' then raise exception 'bad marks' using errcode = '22023'; end if;
    for k, v in select * from jsonb_each(coalesce(p_marks, '{}'::jsonb)) loop
      if k not in ('desks', 'unreg', 'queue', 'complain', 'net', 'print', 'crew', 'change') then raise exception 'bad marks' using errcode = '22023'; end if;
      if jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric between 0 and 600 then m := m || jsonb_build_object(k, round((v #>> '{}')::numeric)::int);
      elsif jsonb_typeof(v) = 'null' then m := m || jsonb_build_object(k, null);
      else raise exception 'bad minutes' using errcode = '22023'; end if;
    end loop;
    if m = '{}'::jsonb and n is null then raise exception 'empty report' using errcode = '22023'; end if;
  end if;
  insert into public.event_debriefs as t (roster_id, author_id, author_name, all_good, marks, note, good)
  values (p_roster, auth.uid(), coalesce((select u.full_name from public.users u where u.id = auth.uid()), ''), ok, m, n, g)
  on conflict (roster_id, author_id) do update set author_name = excluded.author_name, all_good = excluded.all_good, marks = excluded.marks,
    note = excluded.note, good = excluded.good, updated_at = now()
    where (t.all_good, t.marks, t.note, t.good) is distinct from (excluded.all_good, excluded.marks, excluded.note, excluded.good);
  return public.debrief_list();
end; $$;

-- Academy: every event with a report. Crew = numbers, plus names only so the Academy can keep them out of the client's text.
create or replace function public.academy_debrief_pull(p_key text, p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.src_event_id, 'quote', e.quote, 'event', e.event_name, 'date', e.event_date, 'place', e.location,
      'reports', (select jsonb_agg(jsonb_build_object('by', d.author_name, 'ok', d.all_good, 'marks', d.marks, 'note', d.note, 'good', d.good, 'at', d.updated_at) order by d.created_at)
                    from public.event_debriefs d where d.roster_id = e.id),
      'crew', (select jsonb_build_object('n', count(*) filter (where x.attendance in ('arrived', 'late', 'early')), 'late', count(*) filter (where x.attendance = 'late'),
                 'no_show', count(*) filter (where x.attendance = 'no_show'), 'names', coalesce(jsonb_agg(distinct x.full_name) filter (where x.full_name <> ''), '[]'::jsonb))
                 from public.event_roster_rows x where x.roster_id = e.id and coalesce(x.mgr_change, '') <> 'removed')
    ) order by e.event_date) from public.event_rosters e
    where e.event_date >= public.il_now_()::date - least(greatest(coalesce(p_days, 30), 1), 120)
      and exists (select 1 from public.event_debriefs d where d.roster_id = e.id)), '[]'::jsonb);
end; $$;

-- Academy → portal. p_items: [{ id, changes?: [text], hints?: [text] }]; a missing list is left as it was
create or replace function public.academy_debrief_out(p_key text, p_items jsonb)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare x jsonb; n int := 0;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if coalesce(x->>'id', '') = '' then continue; end if;
    insert into public.event_debrief_out as t (src_event_id, changes, hints)
    values (x->>'id', case when jsonb_typeof(x->'changes') = 'array' then x->'changes' else '[]'::jsonb end,
                      case when jsonb_typeof(x->'hints') = 'array' then x->'hints' else '[]'::jsonb end)
    on conflict (src_event_id) do update set updated_at = now(),
      changes = case when jsonb_typeof(x->'changes') = 'array' then x->'changes' else t.changes end,
      hints = case when jsonb_typeof(x->'hints') = 'array' then x->'hints' else t.hints end;
    n := n + 1;
  end loop;
  return n;
end; $$;

revoke all on function public.debrief_list(), public.debrief_save(uuid, boolean, jsonb, text, text),
  public.academy_debrief_pull(text, int), public.academy_debrief_out(text, jsonb) from public, anon;
grant execute on function public.debrief_list(), public.debrief_save(uuid, boolean, jsonb, text, text) to authenticated;
grant execute on function public.academy_debrief_pull(text, int), public.academy_debrief_out(text, jsonb) to anon, authenticated;
