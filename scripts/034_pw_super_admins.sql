-- 034 (21.12.2026): only a super admin can send a temporary password to an ADMIN account.
-- Who is a super admin is set live in the SQL editor (not in this public repo):
--   insert into public.pw_super_admins (user_id) select id from auth.users where email = '<email>' on conflict do nothing;

create table if not exists public.pw_super_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.pw_super_admins enable row level security;   -- no policies: only functions read it

-- 3) Admin only: set a temporary password. Another admin's password: only a super admin (pw_super_admins).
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
  if v_role = 'admin' and not exists (select 1 from pw_super_admins where user_id = auth.uid()) then
    raise exception 'admin target';
  end if;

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

