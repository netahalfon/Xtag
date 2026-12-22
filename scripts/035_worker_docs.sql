-- 035 · 22.12.2026 (written 08.12 as 023, adapted to 024-034) (Tamuz): worker documents — Form 101 per tax year + ID photo + discharge certificate.
--   Why: people uploaded unrelated files as "101", and every worker must fill a new 101 each January (2027).
--   We may NOT run our own electronic 101 (needs Tax Authority approval, 4 months ahead), so the official form
--   is still downloaded, signed and uploaded — but every file is now REVIEWED by the office (approve / reject + reason).
--   • worker_docs: one row per uploaded file (kind form101/id_card/discharge, tax_year for 101, status).
--   • bucket 'worker-docs' (private): <uid>/id_card|discharge|tax_coord/<ts>.pdf (everything is stored as PDF); the 101 stays in 'forms101' (same path as settings).
--   • users.released_soldier: null = not answered yet.
--   • from 15.12 the next year's 101 opens (renewal); from docs_cfg_().enforce_from (by EVENT date) a worker with missing/rejected docs is
--     blocked (Tamuz 22.12): EVERY assignment to an event dated 1.1.2027 or later needs a 101 for that year, an ID photo,
--     a tax coordination approval if needed and a discharge certificate if needed. Checked in: the worker's own request, the
--     office's approval, a manager adding/replacing crew, and the Academy's staffing (academy_docs_missing). An uploaded file counts
--     while it waits for review; a rejected one does not. People already assigned are not removed. Someone who already
--     scanned in at the event can still be added to the crew (they worked, they must be paid).
--   • signup no longer asks for the 101: files come after the first login. The old anonymous policy is dropped in 036, AFTER the new site is live.
--   • "has a 101" (exceptions, staff list, Academy) now means a 101 for the right YEAR, so a 2026 form stops counting in 2027.
begin;

alter table public.users add column if not exists released_soldier boolean;
alter table public.users add column if not exists tax_coord_need boolean;   -- needs a tax coordination (תיאום מס)? null = not answered
alter table public.users add column if not exists tax_coord_year int;      -- the year that answer is for (asked again every year)

create table if not exists public.worker_docs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('form101', 'id_card', 'discharge', 'tax_coord')),
  tax_year int check (tax_year between 2020 and 2100),
  path text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'replaced', 'legacy', 'unverified')),
  reason text,
  auto_note text,                          -- what the automatic check in the browser saw (shown to the office)
  created_at timestamptz not null default now(),
  reviewed_by uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  constraint worker_docs_year_ck check ((kind in ('form101', 'tax_coord')) = (tax_year is not null))
);
create index if not exists worker_docs_user_idx on public.worker_docs (user_id, kind, tax_year, created_at desc);
create index if not exists worker_docs_pending_idx on public.worker_docs (created_at) where status in ('pending', 'unverified');
alter table public.worker_docs enable row level security;
drop policy if exists worker_docs_select on public.worker_docs;
create policy worker_docs_select on public.worker_docs for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.users a where a.id = auth.uid() and a.role = 'admin'));
-- no insert/update/delete policies: every write goes through the RPCs below
revoke insert, update, delete on public.worker_docs from anon, authenticated;

-- legacy: every 101 already on file counts for its year, marked "legacy" (not reviewed)
insert into public.worker_docs (user_id, kind, tax_year, path, status, reason, created_at)
select u.id, 'form101', substring(u.form101_pdf_path from '^(?:form101/)?([0-9]{4})/')::int, u.form101_pdf_path, 'legacy',
       'קובץ שהועלה לפני 08.12.2026 (לא נבדק)', now()
  from public.users u
 where coalesce(u.form101_pdf_path, '') ~ '^(form101/)?[0-9]{4}/'
   and not exists (select 1 from public.worker_docs d where d.user_id = u.id and d.kind = 'form101');

-- ── storage ──────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('worker-docs', 'worker-docs', false, 10 * 1024 * 1024,
        array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "worker_docs_insert_own" on storage.objects;
create policy "worker_docs_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'worker-docs'
          and name ~ '^[0-9a-f-]{36}/(id_card|discharge|tax_coord)/[0-9]{10,14}\.pdf$'
          and split_part(name, '/', 1) = auth.uid()::text);
drop policy if exists "worker_docs_read_own_or_admin" on storage.objects;
create policy "worker_docs_read_own_or_admin" on storage.objects for select to authenticated
  using (bucket_id = 'worker-docs'
         and (split_part(name, '/', 1) = auth.uid()::text
              or exists (select 1 from public.users a where a.id = auth.uid() and a.role = 'admin')));

-- the page allows a 10MB PDF: the bucket must too
update storage.buckets set file_size_limit = greatest(coalesce(file_size_limit, 0), 10 * 1024 * 1024) where id = 'forms101' and file_size_limit is not null;

-- ── helpers ──────────────────────────────────────────────────────────────────
create or replace function public.docs_cfg_()
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'year', extract(year from public.il_now_())::int,
    'renew', to_char(public.il_now_(), 'MM-DD') >= '12-15',          -- next year's 101 opens on 15.12
    'enforce_from', '2027-01-01',                                    -- event dates from here on need the documents
    'v', 1)
$$;

/** latest live status of one document: null = nothing on file */
create or replace function public.docs_latest_(p_uid uuid, p_kind text, p_year int)
returns text language sql stable security definer set search_path = public as $$
  select d.status from public.worker_docs d
   where d.user_id = p_uid and d.kind = p_kind and d.tax_year is not distinct from p_year and d.status <> 'replaced'
   order by d.created_at desc limit 1
$$;

/** which year's papers a date asks for: its own year, but never a year that cannot be uploaded yet (opens 15.12), never before 2027 */
create or replace function public.docs_need_year_(p_date date)
returns int language sql stable security definer set search_path = public as $$
  select greatest(extract(year from (c->>'enforce_from')::date)::int,
                  least(extract(year from p_date)::int, (c->>'year')::int + case when (c->>'renew')::boolean then 1 else 0 end))
    from (select public.docs_cfg_() c) x
$$;

/** what is missing (or rejected) for that year, as keys: form101:YYYY / id_card / tax / tax_coord:YYYY / soldier / discharge */
create or replace function public.docs_missing_(p_uid uuid, p_year int)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare u record; m text[] := '{}';
begin
  select released_soldier, tax_coord_need, tax_coord_year into u from public.users where id = p_uid;
  if coalesce(public.docs_latest_(p_uid, 'form101', p_year), 'x') not in ('pending', 'approved', 'legacy') then m := m || ('form101:' || p_year); end if;
  if coalesce(public.docs_latest_(p_uid, 'id_card', null), 'x') not in ('pending', 'approved') then m := m || 'id_card'::text; end if;
  if u.tax_coord_need is null or u.tax_coord_year is distinct from p_year then m := m || 'tax'::text;
  elsif u.tax_coord_need and coalesce(public.docs_latest_(p_uid, 'tax_coord', p_year), 'x') not in ('pending', 'approved') then m := m || ('tax_coord:' || p_year);
  end if;
  if u.released_soldier is null then m := m || 'soldier'::text;
  elsif u.released_soldier and coalesce(public.docs_latest_(p_uid, 'discharge', null), 'x') not in ('pending', 'approved') then m := m || 'discharge'::text;
  end if;
  return m;
end; $$;

/** may this person be assigned to an event on this date? */
create or replace function public.docs_blocked_(p_uid uuid, p_date date)
returns boolean language sql stable security definer set search_path = public as $$
  select p_date >= (public.docs_cfg_()->>'enforce_from')::date
     and cardinality(public.docs_missing_(p_uid, public.docs_need_year_(p_date))) > 0
$$;

-- ── the worker ───────────────────────────────────────────────────────────────
create or replace function public.docs_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); c jsonb := public.docs_cfg_(); y int; ty int; u record; need text[]; miss text[];
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  y := (c->>'year')::int;
  ty := public.docs_need_year_(make_date(y + 1, 1, 1));
  select id_number, released_soldier, tax_coord_need, tax_coord_year into u from public.users where id = uid;
  need := public.docs_missing_(uid, ty);
  miss := need;
  if y < ty and coalesce(public.docs_latest_(uid, 'form101', y), 'x') not in ('pending', 'approved', 'legacy') then miss := miss || ('form101:' || y); end if;
  return jsonb_build_object(
    'year', y,
    'renew_year', case when (c->>'renew')::boolean then y + 1 end,
    'tax_year', ty,
    'tax_coord', case when u.tax_coord_year = ty then u.tax_coord_need end,
    'enforce_from', c->>'enforce_from',
    'has_id_number', length(regexp_replace(coalesce(u.id_number, ''), '\D', '', 'g')) = 9,
    'released_soldier', u.released_soldier,
    'missing', to_jsonb(miss),
    'blocked', cardinality(need) > 0,                                -- cannot be assigned to events of tax_year
    'urge', cardinality(miss) > 0,
    'docs', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'tax_year', d.tax_year, 'status', d.status,
                        'reason', d.reason, 'created_at', d.created_at, 'reviewed_at', d.reviewed_at) order by d.created_at desc)
                      from public.worker_docs d where d.user_id = uid and d.status <> 'replaced'), '[]'::jsonb));
end; $$;

create or replace function public.docs_set_soldier(p_value boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_value is null then raise exception 'answer required' using errcode = '22023'; end if;
  update public.users set released_soldier = p_value where id = auth.uid();
end; $$;

create or replace function public.docs_set_tax_coord(p_value boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_value is null then raise exception 'answer required' using errcode = '22023'; end if;
  update public.users set tax_coord_need = p_value,
         tax_coord_year = public.docs_need_year_(make_date((public.docs_cfg_()->>'year')::int + 1, 1, 1)) where id = auth.uid();
end; $$;

/** p_ok = the automatic check in the browser recognised the document. Not recognised → 'unverified': it does not count
    (docs_missing_, docs_has101_) until the office opens it and approves. p_note = what the check saw, for the office. */
create or replace function public.docs_submit(p_kind text, p_year int, p_path text, p_ok boolean, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c jsonb := public.docs_cfg_(); y int := (c->>'year')::int; idn text; rid uuid; bucket text;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_kind not in ('form101', 'id_card', 'discharge', 'tax_coord') then raise exception 'bad kind' using errcode = '22023'; end if;
  if (select count(*) from public.worker_docs where user_id = uid and created_at > now() - interval '1 day') >= 15 then
    raise exception 'too many uploads' using errcode = '22023';
  end if;
  if p_kind in ('form101', 'tax_coord') then
    if p_year is null or not (p_year = y or (p_year = y + 1 and (c->>'renew')::boolean)) then
      raise exception 'bad year' using errcode = '22023';
    end if;
  else
    p_year := null;
  end if;
  if p_kind = 'form101' then
    select regexp_replace(coalesce(id_number, ''), '\D', '', 'g') into idn from public.users where id = uid;
    if length(idn) <> 9 then raise exception 'id number missing' using errcode = '22023'; end if;
    if p_path !~ ('^' || p_year || '/' || idn || '_[0-9]{2}-[0-9]{2}-[0-9]{4}_[0-9]{10,14}/form101\.pdf$') then
      raise exception 'forbidden: path' using errcode = '42501';
    end if;
    bucket := 'forms101';
  else
    if p_path !~ ('^' || uid || '/' || p_kind || '/[0-9]{10,14}\.pdf$') then
      raise exception 'forbidden: path' using errcode = '42501';
    end if;
    bucket := 'worker-docs';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = bucket and o.name = p_path) then
    raise exception 'file not uploaded' using errcode = '22023';
  end if;
  update public.worker_docs set status = 'replaced'
   where user_id = uid and kind = p_kind and tax_year is not distinct from p_year and status in ('pending', 'rejected', 'unverified');
  insert into public.worker_docs (user_id, kind, tax_year, path, status, auto_note)
  values (uid, p_kind, p_year, p_path, case when coalesce(p_ok, false) then 'pending' else 'unverified' end, left(nullif(trim(p_note), ''), 300)) returning id into rid;
  -- the existing screens (101 list, exceptions, Academy) keep reading users.form101_pdf_path: point it at the newest 101
  if p_kind = 'form101' and p_year >= y then
    update public.users set form101_pdf_path = p_path where id = uid;
  end if;
  return rid;
end; $$;

-- ── the office (admin) ───────────────────────────────────────────────────────
create or replace function public.docs_admin_()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.users a where a.id = auth.uid() and a.role = 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end; $$;

create or replace function public.docs_admin_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.docs_admin_();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'kind', d.kind, 'tax_year', d.tax_year, 'path', d.path, 'status', d.status, 'reason', d.reason, 'auto_note', d.auto_note,
      'created_at', d.created_at, 'reviewed_at', d.reviewed_at, 'reviewed_by_name', d.reviewed_by_name,
      'user_id', u.id, 'full_name', u.full_name, 'employee_number', u.employee_number, 'phone', u.phone,
      'id_number', u.id_number, 'released_soldier', u.released_soldier)
      order by (d.status in ('pending', 'unverified')) desc, d.created_at)
    from public.worker_docs d join public.users u on u.id = d.user_id
    where d.status in ('pending', 'unverified') or (d.status in ('approved', 'rejected') and d.reviewed_at > now() - interval '7 days')), '[]'::jsonb);
end; $$;

create or replace function public.docs_admin_decide(p_id uuid, p_approve boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.worker_docs; nm text;
begin
  perform public.docs_admin_();
  if not coalesce(p_approve, false) and coalesce(trim(p_reason), '') = '' then raise exception 'reason required' using errcode = '22023'; end if;
  select * into d from public.worker_docs where id = p_id for update;
  if d.id is null then raise exception 'not found' using errcode = '22023'; end if;
  if d.status not in ('pending', 'unverified') then raise exception 'not pending' using errcode = '22023'; end if;
  select coalesce(nullif(full_name, ''), email) into nm from public.users where id = auth.uid();
  update public.worker_docs set status = case when p_approve then 'approved' else 'rejected' end,
         reason = nullif(trim(p_reason), ''), reviewed_by = auth.uid(), reviewed_by_name = nm, reviewed_at = now()
   where id = p_id;
  return jsonb_build_object('user_id', d.user_id, 'kind', d.kind, 'tax_year', d.tax_year);
end; $$;

/** the yearly picture: every worker/manager, their 101 for the year + ID + soldier/discharge + last shift */
create or replace function public.docs_admin_year(p_year int)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.docs_admin_();
  return coalesce((select jsonb_agg(r order by r->>'full_name') from (
    select jsonb_build_object(
      'user_id', u.id, 'full_name', u.full_name, 'employee_number', u.employee_number, 'phone', u.phone, 'role', u.role,
      'email', u.email, 'released_soldier', u.released_soldier,
      'last_shift', (select max(s.shift_date) from public.shifts s where s.worker_id = u.id),
      'form101', public.docs_latest_(u.id, 'form101', p_year),
      'id_card', public.docs_latest_(u.id, 'id_card', null),
      'discharge', public.docs_latest_(u.id, 'discharge', null),
      'tax_need', case when u.tax_coord_year = p_year then u.tax_coord_need end,
      'tax_coord', public.docs_latest_(u.id, 'tax_coord', p_year)) r
    from public.users u where u.role in ('worker', 'manager', 'admin')) x), '[]'::jsonb);
end; $$;

/** a signed-URL needs the path: admin only, any document */
create or replace function public.docs_admin_path(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d public.worker_docs;
begin
  perform public.docs_admin_();
  select * into d from public.worker_docs where id = p_id;
  if d.id is null then raise exception 'not found' using errcode = '22023'; end if;
  return jsonb_build_object('bucket', case when d.kind = 'form101' then 'forms101' else 'worker-docs' end, 'path', d.path);
end; $$;

revoke all on function public.docs_latest_(uuid, text, int), public.docs_missing_(uuid, int), public.docs_blocked_(uuid, date), public.docs_need_year_(date) from public, anon, authenticated;
revoke all on function public.docs_status(), public.docs_set_soldier(boolean), public.docs_set_tax_coord(boolean), public.docs_submit(text, int, text, boolean, text),
  public.docs_admin_(), public.docs_admin_queue(), public.docs_admin_decide(uuid, boolean, text), public.docs_admin_year(int),
  public.docs_admin_path(uuid) from public, anon;
grant execute on function public.docs_status(), public.docs_set_soldier(boolean), public.docs_set_tax_coord(boolean), public.docs_submit(text, int, text, boolean, text),
  public.docs_admin_queue(), public.docs_admin_decide(uuid, boolean, text), public.docs_admin_year(int),
  public.docs_admin_path(uuid) to authenticated;

/** the Academy's staffing: who may not be assigned to an event on this date, and what is missing (no file, no ID number leaves here) */
create or replace function public.academy_docs_missing(p_key text, p_date date)
returns table (id uuid, missing text[]) language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_date is null then raise exception 'bad date' using errcode = '22023'; end if;
  return query select u.id, public.docs_missing_(u.id, public.docs_need_year_(p_date)) from public.users u where public.docs_blocked_(u.id, p_date);
end; $$;
revoke all on function public.academy_docs_missing(text, date) from public;
grant execute on function public.academy_docs_missing(text, date) to anon, authenticated;

-- ── "has a 101" = a 101 for that year ─────────────────────────────────────────
/** a live file for the year; an old path without a year (cannot be dated) counts until the end of 2026 only */
create or replace function public.docs_has101_(p_uid uuid, p_year int)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.docs_latest_(p_uid, 'form101', p_year), 'x') in ('pending', 'approved', 'legacy')
      or (p_year <= 2026 and exists (select 1 from public.users u where u.id = p_uid and coalesce(u.form101_pdf_path, '') <> ''))
$$;
revoke all on function public.docs_has101_(uuid, int) from public, anon, authenticated;

-- the staff list for managers (copy of 020, only has_form101 changed). The subquery reads as the view's owner.
create or replace view public.staff_directory with (security_invoker = false) as
  select u.id, u.full_name, u.phone, u.email, u.employee_number, u.role, u.city,
         (exists (select 1 from public.worker_docs d where d.user_id = u.id and d.kind = 'form101' and d.status in ('pending', 'approved', 'legacy')
                    and d.tax_year = extract(year from public.il_now_())::int)
          or (extract(year from public.il_now_()) <= 2026 and coalesce(u.form101_pdf_path, '') <> '')) as has_form101
    from public.users u
   where public.is_manager_or_admin();
revoke all on public.staff_directory from anon, public;
grant select on public.staff_directory to authenticated;

-- ── existing functions: one line changes in each, the rest stays exactly as it is in the database ───
do $do$
declare r record; def text;
begin
  for r in select * from (values
    -- the Academy's worker feed + the exceptions screen: a 101 for the right year
    ('academy_workers', '(coalesce(u.form101_pdf_path, '''') <> '''')', 'public.docs_has101_(u.id, extract(year from public.il_now_())::int)', 'docs_has101_'),
    ('exceptions_', 'coalesce(u.form101_pdf_path, '''') = ''''', 'not public.docs_has101_(u.id, extract(year from s.shift_date)::int)', 'docs_has101_'),
    -- the worker asks for a shift
    ('booking_request', '  if exists (select 1 from public.booking_requests r where r.slot_id = s.id and r.user_id = auth.uid()',
     '  if public.docs_blocked_(auth.uid(), s.event_date) then raise exception ''docs missing'' using errcode = ''22023''; end if;' || chr(10) ||
     '  if exists (select 1 from public.booking_requests r where r.slot_id = s.id and r.user_id = auth.uid()', 'docs_blocked_'),
    -- the office approves it
    ('booking_decide', '  if not s.open then raise exception ''slot closed''',
     '  if public.docs_blocked_(r.user_id, s.event_date) then raise exception ''docs missing'' using errcode = ''22023''; end if;' || chr(10) ||
     '  if not s.open then raise exception ''slot closed''', 'docs_blocked_'),
    -- a team manager adds / replaces crew (unless that person already scanned in at the event)
    ('roster_crew_add', '  select greatest(coalesce(max(slot), 0), 1999) + 1 into nslot',
     '  if public.docs_blocked_(p_worker, (select e.event_date from public.event_rosters e where e.id = p_roster))' || chr(10) ||
     '     and not exists (select 1 from public.event_roster_rows y where y.roster_id = p_roster and y.worker_id = p_worker and y.is_extra and y.checkin_at is not null) then' || chr(10) ||
     '    raise exception ''docs missing'' using errcode = ''22023''; end if;' || chr(10) ||
     '  select greatest(coalesce(max(slot), 0), 1999) + 1 into nslot', 'docs_blocked_'),
    ('roster_crew_replace', '  who := coalesce(nullif(trim(x.full_name)',
     '  if public.docs_blocked_(p_worker, (select e.event_date from public.event_rosters e where e.id = x.roster_id))' || chr(10) ||
     '     and not exists (select 1 from public.event_roster_rows y where y.roster_id = x.roster_id and y.worker_id = p_worker and y.is_extra and y.checkin_at is not null) then' || chr(10) ||
     '    raise exception ''docs missing'' using errcode = ''22023''; end if;' || chr(10) ||
     '  who := coalesce(nullif(trim(x.full_name)', 'docs_blocked_')
  ) v(fn, old, new, mark) loop
    select pg_get_functiondef(p.oid) into strict def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = r.fn;
    if position(r.mark in def) > 0 then continue; end if;            -- already changed (run twice)
    if (length(def) - length(replace(def, r.old, ''))) / length(r.old) <> 1 then raise exception '%: anchor not found once', r.fn; end if;
    execute replace(def, r.old, r.new);
  end loop;
end $do$;

commit;
