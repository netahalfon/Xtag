-- 020 · 08.12.2026 (Tamuz): security wave 0 (items 1, 2, 4, 7 of the 07.12 code scan).
--   1. A manager could insert a shift with ANY status/amount straight through the API.
--      → before-insert guard: for a non-admin caller the row is always 'pending' and the rate/hours/pay
--        are recomputed from the worker's own salary (same OT rule as the portal: shift_pay_ + travel 25).
--        Inserts made inside SECURITY DEFINER RPCs (rosters, office hours) are not touched (current_user ≠ authenticated).
--   2. Managers could read every column of every user (bank, ID number, salary, notes).
--      → the all-users read is now ADMIN only; managers get public.staff_directory (name/phone/email/no./role/city only).
--   4. The "new employee registered" mail could be triggered by anyone with any text.
--      → signup_notify_claim(email, id): only for a row created in the last 30 minutes, once per user; the mail text comes from the DB.
--   7. A worker could point form101_pdf_path at someone else's file; create_user_profile_if_missing was open to anon.
--      → form101 path must carry the worker's own ID number; the profile function works only for the caller's own id.
begin;

-- 1 ───────────────────────────────────────────────────────────────────────────
-- the rate lookup runs with owner rights, but ONLY from inside a trigger (pg_trigger_depth), so it can't be called as an RPC
create or replace function public.shift_rate_internal_(p_worker uuid, p_role text)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare r numeric;
begin
  if pg_trigger_depth() < 1 then raise exception 'forbidden' using errcode = '42501'; end if;
  select case when p_role = 'manager' then u.salary_manager else u.salary_regular end into r from public.users u where u.id = p_worker;
  if not found then raise exception 'worker not found' using errcode = '22023'; end if;
  return coalesce(r, 0);
end; $$;
revoke all on function public.shift_rate_internal_(uuid, text) from public, anon;
grant execute on function public.shift_rate_internal_(uuid, text) to authenticated;

-- SECURITY INVOKER on purpose: current_user is the real caller ('authenticated' from the API,
-- the function owner inside the roster/office RPCs, which are left alone)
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
  new.travel_amount := 25;
  new.shift_pay_total := public.shift_pay_(new.total_hours, new.hourly_rate) + 25;
  return new;
end; $$;
drop trigger if exists shifts_insert_guard on public.shifts;
create trigger shifts_insert_guard before insert on public.shifts for each row execute function public.shifts_insert_guard_();

-- 2 ───────────────────────────────────────────────────────────────────────────
drop policy if exists "Managers can read all users (v2)" on public.users;
drop policy if exists "Admins can read all users" on public.users;
create policy "Admins can read all users" on public.users for select to authenticated using (public.is_admin());

create or replace view public.staff_directory with (security_invoker = false) as
  select u.id, u.full_name, u.phone, u.email, u.employee_number, u.role, u.city,
         (coalesce(u.form101_pdf_path, '') <> '') as has_form101
    from public.users u
   where public.is_manager_or_admin();
revoke all on public.staff_directory from anon, public;
grant select on public.staff_directory to authenticated;

-- 4 ───────────────────────────────────────────────────────────────────────────
create table if not exists public.signup_notified (user_id uuid primary key, at timestamptz not null default now());
alter table public.signup_notified enable row level security;   -- no policies: RPC only

create or replace function public.signup_notify_claim(p_email text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u record; n int;
begin
  select id, full_name, email, id_number into u from public.users
   where lower(email) = lower(trim(coalesce(p_email, '')))
     and regexp_replace(coalesce(id_number, ''), '\D', '', 'g') = regexp_replace(coalesce(p_id, ''), '\D', '', 'g')
     and created_at > now() - interval '30 minutes'
   limit 1;
  if u.id is null then return null; end if;
  insert into public.signup_notified(user_id) values (u.id) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return null; end if;
  return jsonb_build_object('full_name', u.full_name, 'email', u.email, 'id_number', u.id_number);
end; $$;
revoke all on function public.signup_notify_claim(text, text) from public;
grant execute on function public.signup_notify_claim(text, text) to anon, authenticated;

-- 7 ───────────────────────────────────────────────────────────────────────────
create or replace function public.protect_user_admin_fields()
returns trigger language plpgsql security definer set search_path = public as $$
declare idn text;
begin
  if auth.uid() is null then return new; end if;
  if exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin') then return new; end if;
  if new.id is distinct from old.id or new.role is distinct from old.role or new.salary_regular is distinct from old.salary_regular
     or new.salary_manager is distinct from old.salary_manager or new.notes is distinct from old.notes
     or new.employee_number is distinct from old.employee_number or new.full_name is distinct from old.full_name
     or new.id_number is distinct from old.id_number or new.email is distinct from old.email then
    raise exception 'forbidden: only admin can change role/salary/notes/employee fields' using errcode = '42501';
  end if;
  -- 08.12: the Form 101 path must be the worker's own file (signup or settings upload)
  if coalesce(new.form101_pdf_path, '') <> '' and new.form101_pdf_path is distinct from old.form101_pdf_path then
    idn := regexp_replace(coalesce(old.id_number, ''), '\D', '', 'g');
    if idn = '' or new.form101_pdf_path !~ ('^(form101/)?[0-9]{4}/' || idn || '_') then
      raise exception 'forbidden: form101 path' using errcode = '42501';
    end if;
  end if;
  return new;
end; $$;

create or replace function public.create_user_profile_if_missing(user_id uuid, user_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or user_id is distinct from auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.users (id, email, full_name, role) values (user_id, user_email, '', 'worker') on conflict (id) do nothing;
end; $$;
revoke all on function public.create_user_profile_if_missing(uuid, text) from public, anon;
grant execute on function public.create_user_profile_if_missing(uuid, text) to authenticated;

commit;
