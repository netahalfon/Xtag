-- 019 · 08.12.2026 (Tamuz): storage lockdown (security item #6).
--   Before: "Enable insert for authenticated users only" (ALL, check true) let ANY logged-in user upload
--   any file to ANY bucket (receipts has no size/type limit), and 3 more anon/public insert policies were loose.
--   After: each upload path has exactly one narrow policy:
--     • signup (no account yet)      → forms101: form101/YYYY/<id>_<ddmmyyyy>_<ts>.pdf only
--     • worker re-upload (settings)  → forms101: YYYY/<OWN id_number>_dd-mm-yyyy_<ts>/form101.pdf only
--     • parking receipt (manager)    → receipts: <own uid>/… (existing receipts_insert_own) + 8MB, image/PDF only
--   Reads are unchanged (forms101 admin only / own folder; receipts own + admin). Nothing is deleted.
begin;

drop policy if exists "Enable insert for authenticated users only" on storage.objects;
drop policy if exists "public insert forms101" on storage.objects;
drop policy if exists "form101 uploads (anon)" on storage.objects;          -- bucket 'form101' does not exist
drop policy if exists "anon upload temp form101 only" on storage.objects;   -- bucket 'temp' is unused by the portal
drop policy if exists "anon upload temp forms101 only" on storage.objects;

create policy "forms101_signup_insert" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'forms101'
          and name ~ '^form101/[0-9]{4}/[0-9]{1,12}_[0-9]{8}_[0-9]{10,14}\.pdf$');

create policy "forms101_settings_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'forms101'
          and name ~ '^[0-9]{4}/[0-9]{9}_[0-9]{2}-[0-9]{2}-[0-9]{4}_[0-9]{10,14}/form101\.pdf$'
          and substring(name from '^[0-9]{4}/([0-9]{9})_') =
              (select regexp_replace(coalesce(u.id_number, ''), '\D', '', 'g') from public.users u where u.id = auth.uid()));

update storage.buckets
   set file_size_limit = 8 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf']
 where id = 'receipts';

commit;
