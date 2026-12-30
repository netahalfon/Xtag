-- =====================================================================
-- 048 · 30.12.2026 · an office shift never carries travel money (Tamuz)
--  1. The office rate comes from office_staff; whoever is not listed there gets 50 (Tamuz: "כל השאר 50").
--  2. A shift added by a team manager: office = hours × office rate, travel 0. Event shifts exactly as before (25).
--  3. Whoever writes the shift: role 'office' → travel 0, and the total goes down by the same amount.
-- Existing rows are not touched; an update changes travel only when the role or the travel itself was changed.
-- Safe to run twice. Rollback: drop trigger shifts_a_office_no_travel on public.shifts, and run section 1 of 020.
-- =====================================================================

create or replace function public.shift_rate_internal_(p_worker uuid, p_role text)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare r numeric;
begin
  if pg_trigger_depth() < 1 then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_role = 'office' then
    if not exists (select 1 from public.users u where u.id = p_worker) then raise exception 'worker not found' using errcode = '22023'; end if;
    return coalesce((select o.hourly_rate from public.office_staff o where o.worker_id = p_worker and o.active), 50);
  end if;
  select case when p_role = 'manager' then u.salary_manager else u.salary_regular end into r from public.users u where u.id = p_worker;
  if not found then raise exception 'worker not found' using errcode = '22023'; end if;
  return coalesce(r, 0);
end; $$;
revoke all on function public.shift_rate_internal_(uuid, text) from public, anon;
grant execute on function public.shift_rate_internal_(uuid, text) to authenticated;

create or replace function public.shifts_insert_guard_()
returns trigger language plpgsql security invoker set search_path = public as $$
declare mins int;
begin
  if current_user <> 'authenticated' or public.is_admin() then return new; end if;
  if new.start_time is null or new.end_time is null then raise exception 'bad time' using errcode = '22023'; end if;
  mins := (extract(epoch from (new.end_time - new.start_time)) / 60)::int;
  if mins < 0 then mins := mins + 1440; end if;
  new.status := 'pending';
  new.approved_at := null;
  new.hourly_rate := public.shift_rate_internal_(new.worker_id, new.role);
  new.total_hours := round(mins / 60.0, 2);
  new.wage_bonus := 0;
  if new.role = 'office' then
    new.travel_amount := 0;
    new.shift_pay_total := round(new.total_hours * new.hourly_rate, 2);
  else
    new.travel_amount := 25;
    new.shift_pay_total := public.shift_pay_(new.total_hours, new.hourly_rate) + 25;
  end if;
  return new;
end; $$;

-- the name sorts before shifts_approved_at on purpose: a paid month still refuses the change
create or replace function public.shifts_office_no_travel_()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.role is distinct from 'office' or coalesce(new.travel_amount, 0) = 0 then return new; end if;
  if tg_op = 'UPDATE' then
    if new.role is not distinct from old.role and new.travel_amount is not distinct from old.travel_amount then return new; end if;
  end if;
  new.shift_pay_total := new.shift_pay_total - new.travel_amount;
  new.travel_amount := 0;
  return new;
end; $$;
drop trigger if exists shifts_a_office_no_travel on public.shifts;
create trigger shifts_a_office_no_travel before insert or update on public.shifts
  for each row execute function public.shifts_office_no_travel_();
