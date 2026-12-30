-- =====================================================================
-- 052 · event debriefs: how many people came, "somebody already wrote", and how many events wait for the caller. Needs 042 and 046.
-- Safe to run again. Run BEFORE the portal deploy: the old screen (6 arguments) keeps working.
-- The 6-argument debrief_save is dropped, otherwise a call with 6 arguments would match two functions.
-- Undo: drop debrief_due() and debrief_save(uuid,boolean,jsonb,text,text,text,int), then run 046 again. The column may stay.
-- =====================================================================
begin;
alter table public.event_debriefs add column if not exists arrived int;
drop function if exists public.debrief_save(uuid, boolean, jsonb, text, text, text);

create or replace function public.debrief_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r text; out jsonb;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'roster_id', e.id, 'event_name', e.event_name, 'event_date', e.event_date, 'location', e.location,
      'mine', (select jsonb_build_object('all_good', d.all_good, 'marks', d.marks, 'note', d.note, 'good', d.good, 'ideas', d.ideas, 'arrived', d.arrived, 'updated_at', d.updated_at)
                 from public.event_debriefs d where d.roster_id = e.id and d.author_id = auth.uid()),
      'written', exists (select 1 from public.event_debriefs d where d.roster_id = e.id and d.author_id <> auth.uid()),
      'changes', coalesce(o.changes, '[]'::jsonb), 'hints', coalesce(o.hints, '[]'::jsonb)
    ) order by e.event_date desc, e.event_name), '[]'::jsonb) into out
  from public.event_rosters e left join public.event_debrief_out o on o.src_event_id = e.src_event_id
  where e.event_date between public.il_now_()::date - 14 and public.il_now_()::date
    and (r = 'admin' or exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.is_manager
         and coalesce(x.mgr_change, '') <> 'removed' and x.worker_id = auth.uid()));
  return out;
end; $$;

create or replace function public.debrief_save(p_roster uuid, p_all_good boolean, p_marks jsonb, p_note text, p_good text, p_ideas text default null, p_arrived int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m jsonb := '{}'::jsonb; k text; v jsonb; n text := nullif(left(trim(coalesce(p_note, '')), 1500), '');
        g text := nullif(left(trim(coalesce(p_good, '')), 500), ''); i text := nullif(left(trim(coalesce(p_ideas, '')), 500), ''); ok boolean := coalesce(p_all_good, false); d date;
        c int := case when p_arrived between 1 and 100000 then p_arrived end;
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
  insert into public.event_debriefs as t (roster_id, author_id, author_name, all_good, marks, note, good, ideas, arrived)
  values (p_roster, auth.uid(), coalesce((select u.full_name from public.users u where u.id = auth.uid()), ''), ok, m, n, g, i, c)
  on conflict (roster_id, author_id) do update set author_name = excluded.author_name, all_good = excluded.all_good, marks = excluded.marks,
    note = excluded.note, good = excluded.good, ideas = excluded.ideas, arrived = excluded.arrived, updated_at = now()
    where (t.all_good, t.marks, t.note, t.good, t.ideas, t.arrived) is distinct from (excluded.all_good, excluded.marks, excluded.note, excluded.good, excluded.ideas, excluded.arrived);
  return public.debrief_list();
end; $$;

create or replace function public.academy_debrief_pull(p_key text, p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.src_event_id, 'quote', e.quote, 'event', e.event_name, 'date', e.event_date, 'place', e.location,
      'reports', (select jsonb_agg(jsonb_build_object('by', d.author_name, 'ok', d.all_good, 'marks', d.marks, 'note', d.note, 'good', d.good, 'ideas', d.ideas, 'arrived', d.arrived, 'at', d.updated_at) order by d.created_at)
                    from public.event_debriefs d where d.roster_id = e.id),
      'crew', (select jsonb_build_object('n', count(*) filter (where x.attendance in ('arrived', 'late', 'early')), 'late', count(*) filter (where x.attendance = 'late'),
                 'no_show', count(*) filter (where x.attendance = 'no_show'), 'names', coalesce(jsonb_agg(distinct x.full_name) filter (where x.full_name <> ''), '[]'::jsonb))
                 from public.event_roster_rows x where x.roster_id = e.id and coalesce(x.mgr_change, '') <> 'removed')
    ) order by e.event_date) from public.event_rosters e
    where e.event_date >= public.il_now_()::date - least(greatest(coalesce(p_days, 30), 1), 120)
      and exists (select 1 from public.event_debriefs d where d.roster_id = e.id)), '[]'::jsonb);
end; $$;

-- how many events the caller managed that ended (yesterday or earlier) and nobody wrote about; for the strip under the menu
create or replace function public.debrief_due()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.event_rosters e
  where auth.uid() is not null and e.event_date between public.il_now_()::date - 14 and public.il_now_()::date - 1
    and exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.is_manager and coalesce(x.mgr_change, '') <> 'removed' and x.worker_id = auth.uid())
    and not exists (select 1 from public.event_debriefs d where d.roster_id = e.id)
$$;

revoke all on function public.debrief_due(), public.debrief_list(), public.debrief_save(uuid, boolean, jsonb, text, text, text, int), public.academy_debrief_pull(text, int) from public, anon;
grant execute on function public.debrief_due(), public.debrief_list(), public.debrief_save(uuid, boolean, jsonb, text, text, text, int) to authenticated;
grant execute on function public.academy_debrief_pull(text, int) to anon, authenticated;
commit;
