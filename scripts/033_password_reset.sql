-- 033 (21.12.2026): password reset that does not depend on Supabase auth emails.
-- Why: the project has no custom SMTP, so Supabase's built-in mailer only sends to the project team;
-- workers never got the reset link. Changing auth settings needs the project owner.
-- New flow: worker asks from "שכחתי סיסמה" -> the office gets a mail -> an admin presses
-- "🔑 סיסמה זמנית" in the worker's card -> the portal mails the worker a temporary password
-- -> at the next login the worker must choose a new password.
-- Safe to run more than once.

create table if not exists public.pw_reset_requests (
  id           bigserial primary key,
  email        text not null,
  user_id      uuid references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  handled_at   timestamptz,
  handled_by   uuid
);
create index if not exists pw_reset_requests_email_idx on public.pw_reset_requests (lower(email), requested_at desc);
alter table public.pw_reset_requests enable row level security;   -- no policies: only the functions below touch it

create table if not exists public.pw_must_change (
  user_id uuid primary key references auth.users(id) on delete cascade,
  set_at  timestamptz not null default now(),
  set_by  uuid
);
alter table public.pw_must_change enable row level security;      -- no policies: only the functions below touch it

-- 1) Anyone (also not signed in) can ask. Never tells whether the email is a worker.
--    Returns 'notify' (send the office a mail) or 'limited' (too many requests; send nothing).
create or replace function public.pw_reset_request(p_email text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_user  uuid;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200 then
    return 'limited';
  end if;
  -- limits: 3 per address a day, 20 for the whole portal an hour
  if (select count(*) from pw_reset_requests where lower(email) = v_email and requested_at > now() - interval '24 hours') >= 3
     or (select count(*) from pw_reset_requests where requested_at > now() - interval '1 hour') >= 20 then
    return 'limited';
  end if;
  select id into v_user from public.users where lower(email) = v_email limit 1;
  insert into pw_reset_requests (email, user_id) values (v_email, v_user);
  return 'notify';
end $$;
revoke all on function public.pw_reset_request(text) from public;
grant execute on function public.pw_reset_request(text) to anon, authenticated;

-- 2) Admin only: open requests from the last 7 days, matched to workers.
create or replace function public.pw_reset_open()
returns table (email text, requested_at timestamptz, user_id uuid, full_name text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select distinct on (lower(r.email)) r.email, r.requested_at, r.user_id, u.full_name
    from pw_reset_requests r left join public.users u on u.id = r.user_id
    where r.handled_at is null and r.requested_at > now() - interval '7 days'
    order by lower(r.email), r.requested_at desc;
end $$;
revoke all on function public.pw_reset_open() from public;
grant execute on function public.pw_reset_open() to authenticated;

-- 3) Admin only: set a temporary password for a worker or manager (not for another admin).
--    Returns the password once so the portal can mail it; it is never stored in plain text.
create or replace function public.admin_temp_password(p_user uuid)
returns table (email text, full_name text, password text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role  text;
  v_email text;
  v_name  text;
  v_chars text := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_pw    text := '';
  i       int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select u.role, u.email, u.full_name into v_role, v_email, v_name from public.users u where u.id = p_user;
  if not found then raise exception 'worker not found'; end if;
  if v_role = 'admin' then raise exception 'admin target'; end if;

  for i in 0..7 loop
    v_pw := v_pw || substr(v_chars, (get_byte(v_bytes, i) % length(v_chars)) + 1, 1);
  end loop;

  update auth.users a
     set encrypted_password = extensions.crypt(v_pw, extensions.gen_salt('bf')),
         email_confirmed_at = coalesce(a.email_confirmed_at, now()),
         updated_at = now()
   where a.id = p_user
   returning a.email into v_email;
  if not found then raise exception 'worker not found'; end if;

  insert into pw_must_change (user_id, set_at, set_by) values (p_user, now(), auth.uid())
    on conflict (user_id) do update set set_at = excluded.set_at, set_by = excluded.set_by;
  update pw_reset_requests r set handled_at = now(), handled_by = auth.uid()
   where r.handled_at is null and (r.user_id = p_user or lower(r.email) = lower(v_email));

  return query select v_email, v_name, v_pw;
end $$;
revoke all on function public.admin_temp_password(uuid) from public;
grant execute on function public.admin_temp_password(uuid) to authenticated;

-- 4) The signed-in user: must I choose a new password? / I chose one.
create or replace function public.pw_must_change_status()
returns boolean
language sql
security definer
set search_path = public
stable
as $$ select exists (select 1 from pw_must_change where user_id = auth.uid()) $$;
revoke all on function public.pw_must_change_status() from public;
grant execute on function public.pw_must_change_status() to authenticated;

create or replace function public.pw_must_change_clear()
returns void
language sql
security definer
set search_path = public
as $$ delete from pw_must_change where user_id = auth.uid() $$;
revoke all on function public.pw_must_change_clear() from public;
grant execute on function public.pw_must_change_clear() to authenticated;
