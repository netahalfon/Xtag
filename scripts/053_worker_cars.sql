-- 053 · 31.12.2026 (m25): the staffing page of the חמ״ל shows the car number of whoever is on an event. Read only, needs the Academy key.
--   Adds one function, changes nothing. Safe to run twice. Rollback: drop function if exists public.academy_worker_cars(text);
create or replace function public.academy_worker_cars(p_key text)
returns table (worker_id uuid, car text)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select u.id, regexp_replace(u.car_number, '\D', '', 'g') from public.users u
    where length(regexp_replace(coalesce(u.car_number, ''), '\D', '', 'g')) between 7 and 8;
end; $$;
revoke all on function public.academy_worker_cars(text) from public;
grant execute on function public.academy_worker_cars(text) to anon, authenticated;
