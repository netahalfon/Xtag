-- 045 (27.12.2026, Tamuz): from 15 December the documents page asked everyone for BOTH years, so somebody who starts in January
--   was asked for a 101 of a year they never worked in. Now this year's form is asked only from people who have work this year.
--   Changes only what docs_status asks for. Nothing about who is blocked from which event changes. Safe to run twice.
--   Undo: run docs_status from 040, then 044 part A again.
begin;
/** any shift, crew row or approved request in that year */
create or replace function public.docs_worked_(p_uid uuid, p_year int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shifts s where s.worker_id = p_uid and s.shift_date >= make_date(p_year, 1, 1) and s.shift_date < make_date(p_year + 1, 1, 1))
      or exists (select 1 from public.event_roster_rows w join public.event_rosters e on e.id = w.roster_id
                  where w.worker_id = p_uid and w.mgr_change is distinct from 'removed' and extract(year from e.event_date)::int = p_year)
      or exists (select 1 from public.booking_requests r join public.booking_slots b on b.id = r.slot_id
                  where r.user_id = p_uid and r.status = 'approved' and extract(year from b.event_date)::int = p_year)
$$;
revoke all on function public.docs_worked_(uuid, int) from public, anon, authenticated;
do $do$
declare f text; a text := 'if y < ty and not exists (';
begin
  f := pg_get_functiondef('public.docs_status()'::regprocedure);
  if position('docs_worked_' in f) = 0 then
    if position(a in f) = 0 then raise exception 'anchor missing: docs_status'; end if;
    execute replace(f, a, 'if y < ty and public.docs_worked_(uid, y) and not exists (');
  end if;
end $do$;
commit;
