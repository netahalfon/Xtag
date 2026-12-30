-- 050 · 31.12.2026 (night check): close what the security check of the live database found.
--   1. A sign-in account with no row in public.users (for example a worker who was deleted) could insert its own row with ANY role,
--      also 'admin' (policy users_insert_own checks only the id). Rows are made only by the sign-up trigger and the RPC, so the policy goes.
--   2. A deleted worker came back as a new, empty worker at the next login. Now a deleted account stays deleted.
--   3. Deleting a worker also deleted all of their shifts, parking claims and documents (on delete cascade). Now a worker who has shifts
--      can't be deleted.
--   4. A worker could write an "answer from the office" into their own inquiry through the API.
--   5. Unused rights: two old storage policies, a policy on storage.buckets, tables and functions open to someone who is not signed in.
--   6. A change of bank details is recorded (last 4 digits only), so the office can call before paying.
--   Deletes no row. Safe to run twice. Rollback at the end.
begin;

-- 1 ───────────────────────────────────────────────────────────────────────────
drop policy if exists users_insert_own on public.users;
drop policy if exists "Enable insert for authenticated users only" on storage.buckets;

-- 2 ───────────────────────────────────────────────────────────────────────────
create table if not exists public.removed_users (
  user_id uuid primary key, removed_at timestamptz not null default now(), removed_by uuid
);
alter table public.removed_users enable row level security;     -- no policies: only the functions below
revoke all on public.removed_users from public, anon, authenticated;

create or replace function public.users_removed_()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.removed_users (user_id, removed_by) values (old.id, auth.uid()) on conflict (user_id) do nothing;
  return old;
end; $$;
revoke all on function public.users_removed_() from public, anon, authenticated;
drop trigger if exists users_removed on public.users;
create trigger users_removed after delete on public.users for each row execute function public.users_removed_();

create or replace function public.create_user_profile_if_missing(user_id uuid, user_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or user_id is distinct from auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if exists (select 1 from public.removed_users r where r.user_id = auth.uid()) then
    raise exception 'account removed' using errcode = '42501';
  end if;
  insert into public.users (id, email, full_name, role) values (user_id, user_email, '', 'worker') on conflict (id) do nothing;
end; $$;
revoke all on function public.create_user_profile_if_missing(uuid, text) from public, anon;
grant execute on function public.create_user_profile_if_missing(uuid, text) to authenticated;

-- 3 ───────────────────────────────────────────────────────────────────────────
create or replace function public.users_keep_paid_()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.shifts s where s.worker_id = old.id) then
    raise exception 'worker has shifts' using errcode = '23503';
  end if;
  return old;
end; $$;
revoke all on function public.users_keep_paid_() from public, anon, authenticated;
drop trigger if exists users_keep_paid on public.users;
create trigger users_keep_paid before delete on public.users for each row execute function public.users_keep_paid_();

-- 4 ───────────────────────────────────────────────────────────────────────────
drop policy if exists inquiries_insert_own on public.inquiries;
create policy inquiries_insert_own on public.inquiries for insert to authenticated
  with check (auth.uid() = worker_id and status = 'open' and admin_response is null and responded_at is null);

-- 5 ───────────────────────────────────────────────────────────────────────────
drop policy if exists forms101_user_insert on storage.objects;   -- <year>/<user id>/…: no screen writes there
drop policy if exists forms101_user_update on storage.objects;

do $$
declare t text; f regprocedure;
begin
  foreach t in array array['users','shifts','inquiries','worker_docs','pw_must_change','pw_super_admins','pw_reset_requests',
                           'signup_notified','booking_priority','booking_slots','booking_requests'] loop
    if to_regclass('public.' || t) is not null then execute format('revoke all on public.%I from anon', t); end if;
  end loop;
  -- every one of these also checks the caller itself; now someone who is not signed in can't even call it
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('admin_temp_password','blacklist_add','blacklist_marks','blacklist_remove',
                  'pw_must_change_clear','pw_must_change_status','pw_reset_open','is_admin','is_manager_or_admin') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  -- old payroll reports, replaced by payroll_report_v4: nobody calls them
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('payroll_report','payroll_report_v2','payroll_report_v3') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
alter function public.is_admin() set search_path = public;

-- 6 ───────────────────────────────────────────────────────────────────────────
create table if not exists public.bank_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  by_id uuid, old_end text, new_end text, at timestamptz not null default now()
);
create index if not exists bank_changes_at_idx on public.bank_changes (at desc);
alter table public.bank_changes enable row level security;      -- no policies: only through admin_data_checks (051)
revoke all on public.bank_changes from public, anon, authenticated;

create or replace function public.users_bank_changed_()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(old.bank_account_number, '') <> ''
     and (coalesce(new.bank_account_number, ''), coalesce(new.bank_branch_number, ''), coalesce(new.bank_name, ''))
         is distinct from (coalesce(old.bank_account_number, ''), coalesce(old.bank_branch_number, ''), coalesce(old.bank_name, '')) then
    insert into public.bank_changes (user_id, by_id, old_end, new_end)
    values (new.id, auth.uid(), right(old.bank_account_number, 4), right(coalesce(new.bank_account_number, ''), 4));
  end if;
  return new;
end; $$;
revoke all on function public.users_bank_changed_() from public, anon, authenticated;
drop trigger if exists users_bank_changed on public.users;
create trigger users_bank_changed after update on public.users for each row execute function public.users_bank_changed_();

commit;

-- Rollback (gives back exactly what was there):
-- begin;
-- drop trigger if exists users_removed on public.users; drop trigger if exists users_keep_paid on public.users; drop trigger if exists users_bank_changed on public.users;
-- drop function if exists public.users_removed_(), public.users_keep_paid_(), public.users_bank_changed_();
-- (run the create_user_profile_if_missing part of 020 again)
-- drop policy if exists inquiries_insert_own on public.inquiries;
-- create policy inquiries_insert_own on public.inquiries for insert with check (auth.uid() = worker_id);
-- grant select, insert, update, delete on public.users, public.shifts, public.inquiries to anon;
-- commit;
-- The tables removed_users and bank_changes may stay. Do not bring back users_insert_own.
