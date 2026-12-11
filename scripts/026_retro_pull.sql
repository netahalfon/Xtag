-- 026 · 11.12.2026 (Tamuz): 🕓 retro entry — pull one project now, by its number, instead of waiting for the 3-hour sync.
-- The portal only writes a request; the Academy asks every minute, reads that project from the calendar and answers.
-- Nothing is entered to payroll. Needs: 025. Safe to run again.
begin;

create table if not exists public.retro_pulls (
  id          uuid primary key default gen_random_uuid(),
  quote       text not null,
  status      text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  events      int not null default 0,
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  done_at     timestamptz
);
alter table public.retro_pulls enable row level security;
revoke all on table public.retro_pulls from anon, authenticated;

-- portal: ask for a project (manager / admin). → the request's id
create or replace function public.retro_pull(p_quote text)
returns uuid language plpgsql security definer set search_path = public as $$
declare q text := trim(coalesce(p_quote, '')); rid uuid;
begin
  if not public.is_role_(array['manager', 'admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if q !~ '^[0-9A-Za-z-]{3,20}$' then raise exception 'bad quote' using errcode = '22023'; end if;
  select id into rid from public.retro_pulls where quote = q and created_by = auth.uid() and status = 'pending' and created_at > now() - interval '5 minutes' limit 1;
  if rid is not null then return rid; end if;
  if (select count(*) from public.retro_pulls where created_by = auth.uid() and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'too many pulls' using errcode = '22023';
  end if;
  insert into public.retro_pulls (quote, created_by) values (q, auth.uid()) returning id into rid;
  return rid;
end; $$;

-- portal: did it arrive? (my own request only)
create or replace function public.retro_pull_status(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  select jsonb_build_object('status', status, 'events', events) into out from public.retro_pulls where id = p_id and created_by = auth.uid();
  if out is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return out;
end; $$;

-- Academy: the open requests (older than 15 minutes = nobody is waiting any more)
create or replace function public.academy_retro_pulls(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'quote', quote) order by created_at)
    from public.retro_pulls where status = 'pending' and created_at > now() - interval '15 minutes'), '[]'::jsonb);
end; $$;

-- Academy: the answer. p_events = that project's event-days (added / updated; never deletes others). p_events null = it failed
create or replace function public.academy_retro_pull_done(p_key text, p_id uuid, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb; today date := public.il_now_()::date; d date; n int := 0;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if jsonb_typeof(p_events) = 'array' then
    for r in select * from jsonb_array_elements(p_events) loop
      if coalesce(r->>'src_event_id', '') = '' or coalesce(r->>'event_date', '') = '' or jsonb_typeof(r->'rows') is distinct from 'array'
         or jsonb_array_length(r->'rows') = 0 then continue; end if;
      d := (r->>'event_date')::date;
      if d < today - 14 or d >= today then continue; end if;
      insert into public.retro_events (src_event_id, quote, event_name, event_date, location, rows)
      values (r->>'src_event_id', nullif(r->>'quote', ''), left(coalesce(r->>'event_name', ''), 200), d, nullif(left(coalesce(r->>'location', ''), 200), ''), r->'rows')
      on conflict (src_event_id) do update set quote = excluded.quote, event_name = excluded.event_name, event_date = excluded.event_date,
        location = excluded.location, rows = excluded.rows, pushed_at = now();
      n := n + 1;
    end loop;
  end if;
  update public.retro_pulls set status = case when jsonb_typeof(p_events) = 'array' then 'done' else 'failed' end, events = n, done_at = now()
   where id = p_id and status = 'pending';
  delete from public.retro_pulls where created_at < now() - interval '30 days';
  return jsonb_build_object('events', n);
end; $$;

revoke all on function public.retro_pull(text), public.retro_pull_status(uuid), public.academy_retro_pulls(text),
  public.academy_retro_pull_done(text, uuid, jsonb) from public, anon;
grant execute on function public.academy_retro_pulls(text), public.academy_retro_pull_done(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.retro_pull(text), public.retro_pull_status(uuid) to authenticated;

commit;
-- undo: drop function public.retro_pull(text), public.retro_pull_status(uuid), public.academy_retro_pulls(text),
--   public.academy_retro_pull_done(text,uuid,jsonb); drop table public.retro_pulls;
