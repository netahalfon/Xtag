-- 10 (07.12, found during the live demo at 01:12): the event list and "send to payroll" used the UTC date.
-- Between 00:00 and 02:00/03:00 Israel time, today's event did not show and could not be sent. Now: Israel date.
-- Same signatures, grants unchanged (create or replace keeps them).
create or replace function public.roster_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r text; out jsonb;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(public.roster_json_(e.id) order by e.event_date desc, e.event_name), '[]'::jsonb) into out
  from public.event_rosters e
  where e.event_date between public.il_now_()::date - 14 and public.il_now_()::date
    and (e.status <> 'submitted' or e.submitted_at > now() - interval '2 days')
    and (r = 'admin' or exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.is_manager and x.worker_id = auth.uid()));
  return out;
end; $$;

create or replace function public.roster_claim(p_roster uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok uuid;
begin
  perform public.roster_can_(p_roster);
  update public.event_rosters set status = 'submitting', updated_at = now()
   where id = p_roster and event_date <= public.il_now_()::date
     and (status = 'open' or (status = 'submitting' and updated_at < now() - interval '10 minutes'))
  returning id into ok;
  if ok is null then raise exception 'already submitted' using errcode = '23505'; end if;
  return public.roster_json_(p_roster);
end; $$;
