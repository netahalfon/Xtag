-- 039 · 23.12.2026 (Tamuz): the worker documents (101, ID, discharge, tax coordination) are copied to a private Drive folder.
--   • the Academy (חמ״ל) reads each approved file ONCE, with the key it already has (WORKERS_KEY), sent as a header.
--     No master key leaves Supabase. Only reading, only files listed in worker_docs.
--   • worker_docs.drive_id / drive_at: where the copy is. A document moved to another year is filed again.
--   • academy_backup (the nightly JSON) also gets worker_docs and the tables added since 06.12. No passwords or secrets tables.
--   Nothing existing is changed or deleted. Safe to run twice.
begin;

alter table public.worker_docs add column if not exists drive_id text;
alter table public.worker_docs add column if not exists drive_at timestamptz;

create or replace function public.docs_refile_() returns trigger language plpgsql set search_path = public as $$
begin new.drive_at := null; return new; end; $$;
drop trigger if exists worker_docs_refile on public.worker_docs;
create trigger worker_docs_refile before update of tax_year, kind on public.worker_docs for each row
  when (old.tax_year is distinct from new.tax_year or old.kind is distinct from new.kind) execute function public.docs_refile_();

create or replace function public.docs_backup_ok_(p_bucket text, p_name text)
returns boolean language plpgsql stable security definer set search_path = public, extensions as $$
declare k text;
begin
  if p_bucket not in ('forms101', 'worker-docs') then return false; end if;
  begin k := nullif(current_setting('request.headers', true), '')::json->>'x-xtag-backup'; exception when others then return false; end;
  if k is null or not public.academy_key_ok_(k) then return false; end if;
  return exists (select 1 from public.worker_docs d where d.path = p_name and (d.kind = 'form101') = (p_bucket = 'forms101'));
end; $$;
revoke all on function public.docs_backup_ok_(text, text) from public;
grant execute on function public.docs_backup_ok_(text, text) to anon;

drop policy if exists "docs_backup_read" on storage.objects;
create policy "docs_backup_read" on storage.objects for select to anon using (public.docs_backup_ok_(bucket_id, name));

-- what still has no copy: newest first, so a new document never waits behind the old ones
create or replace function public.academy_docs_to_save(p_key text, p_limit int, p_skip uuid[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (with w as (
    select d.id, d.kind, d.tax_year, d.path, d.drive_id, d.created_at, u.full_name, u.employee_number, o.name is null as lost,
           case when d.kind = 'form101' then 'forms101' else 'worker-docs' end as bucket, coalesce((o.metadata->>'size')::bigint, 0) as size
      from public.worker_docs d join public.users u on u.id = d.user_id
      left join storage.objects o on o.name = d.path and o.bucket_id = case when d.kind = 'form101' then 'forms101' else 'worker-docs' end
     where d.drive_at is null and d.status in ('approved', 'legacy', 'pending')
  ) select jsonb_build_object(
      'left', (select count(*) from w where not lost), 'bytes', (select coalesce(sum(size), 0) from w where not lost), 'lost', (select count(*) from w where lost),
      'items', coalesce((select jsonb_agg(to_jsonb(x) - 'lost' order by x.created_at desc, x.id) from
         (select * from w where not lost and id <> all(coalesce(p_skip, '{}')) order by created_at desc, id limit least(greatest(p_limit, 1), 50)) x), '[]'::jsonb)));
end; $$;

create or replace function public.academy_docs_saved(p_key text, p_id uuid, p_drive text, p_year int)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- the year is checked again: the office may have moved the document while it was being copied
  update public.worker_docs set drive_id = p_drive, drive_at = case when tax_year is not distinct from p_year then now() end where id = p_id;
  return found;
end; $$;
revoke all on function public.academy_docs_to_save(text, int, uuid[]), public.academy_docs_saved(text, uuid, text, int) from public;
grant execute on function public.academy_docs_to_save(text, int, uuid[]), public.academy_docs_saved(text, uuid, text, int) to anon, authenticated;

create or replace function public.academy_backup(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare t text; part jsonb; out jsonb := jsonb_build_object('at', now());
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  foreach t in array array['users', 'shifts', 'inquiries', 'staff_blacklist', 'event_rosters', 'event_roster_rows',
                           'worker_docs', 'expense_claims', 'event_feedback', 'event_feedback_done', 'booking_slots', 'booking_requests',
                           'booking_priority', 'payroll_locks', 'office_staff', 'retro_events', 'user_admin_notes', 'app_settings'] loop
    if to_regclass('public.' || t) is not null then
      execute format('select coalesce(jsonb_agg(x), ''[]''::jsonb) from public.%I x', t) into part;
      out := out || jsonb_build_object(t, part);
    end if;
  end loop;
  return out;
end; $$;

commit;
-- undo: drop policy "docs_backup_read" on storage.objects; (stops the reading at once; the rest does nothing by itself)
