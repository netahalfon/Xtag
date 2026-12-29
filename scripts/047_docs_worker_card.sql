-- 047 (29.12.2026, Tamuz): one card per worker for the office: every file ever sent, open / approve / refuse, upload for the worker
-- (a form that came by WhatsApp or on paper), answer the two questions (tax coordination, released soldier), take a wrong file off.
-- Every office action keeps who did it. Nothing is deleted: a file that was taken off stays in the history. No existing function changes.
-- Safe to run twice.
begin;

alter table public.worker_docs add column if not exists uploaded_by uuid;          -- null = the worker uploaded it
alter table public.worker_docs add column if not exists uploaded_by_name text;

create table if not exists public.docs_office_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  what text not null,                          -- upload / remove / tax / soldier
  detail text,
  by_id uuid, by_name text,
  at timestamptz not null default now()
);
create index if not exists docs_office_log_user_idx on public.docs_office_log (user_id, at desc);
alter table public.docs_office_log enable row level security;   -- no policies: only through the functions below
revoke all on public.docs_office_log from public, anon, authenticated;

-- an admin may put a file in a worker's place. The same strict names as the worker's own upload, and only for a worker who exists
drop policy if exists "worker_docs_insert_admin" on storage.objects;
create policy "worker_docs_insert_admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'worker-docs'
          and name ~ '^[0-9a-f-]{36}/(id_card|discharge|tax_coord)/[0-9]{10,14}\.pdf$'
          and exists (select 1 from public.users a where a.id = auth.uid() and a.role = 'admin')
          and exists (select 1 from public.users w where w.id::text = split_part(objects.name, '/', 1)));
drop policy if exists "forms101_insert_admin" on storage.objects;
create policy "forms101_insert_admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'forms101'
          and name ~ '^[0-9]{4}/[0-9]{9}_[0-9]{2}-[0-9]{2}-[0-9]{4}_[0-9]{10,14}/form101\.pdf$'
          and exists (select 1 from public.users a where a.id = auth.uid() and a.role = 'admin')
          and exists (select 1 from public.users w where regexp_replace(coalesce(w.id_number, ''), '\D', '', 'g') = substring(objects.name from '^[0-9]{4}/([0-9]{9})_')));

create or replace function public.docs_office_note_(p_uid uuid, p_what text, p_detail text)
returns void language sql security definer set search_path = public as $$
  insert into public.docs_office_log (user_id, what, detail, by_id, by_name)
  select p_uid, p_what, left(p_detail, 300), auth.uid(), (select coalesce(nullif(a.full_name, ''), a.email) from public.users a where a.id = auth.uid())
$$;

/** everything about one person's documents */
create or replace function public.docs_admin_card(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u record; c jsonb := public.docs_cfg_(); y int := (c->>'year')::int; ty int; ex boolean;
begin
  perform public.docs_admin_();
  select * into u from public.users where id = p_uid;
  if u.id is null then raise exception 'not found' using errcode = '22023'; end if;
  ty := public.docs_need_year_(make_date(y + 1, 1, 1));
  ex := exists (select 1 from public.docs_exempt e where e.user_id = p_uid);
  return jsonb_build_object(
    'user_id', u.id, 'full_name', u.full_name, 'employee_number', u.employee_number, 'phone', u.phone, 'email', u.email,
    'id_number', regexp_replace(coalesce(u.id_number, ''), '\D', '', 'g'),
    'exempt', ex,
    'year', y, 'tax_year', ty,
    'years', to_jsonb(case when (c->>'renew')::boolean then array[y + 1, y] else array[y, y - 1] end),
    'tax_need', case when u.tax_coord_year = ty then u.tax_coord_need end,
    'released_soldier', u.released_soldier,
    'missing', to_jsonb(public.docs_missing_(p_uid, ty)),
    'blocked', public.docs_blocked_(p_uid, greatest(make_date(ty, 1, 1), public.il_now_()::date)),
    'docs', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'tax_year', d.tax_year, 'status', d.status, 'reason', d.reason,
              'auto_note', d.auto_note, 'created_at', d.created_at, 'reviewed_at', d.reviewed_at, 'reviewed_by_name', d.reviewed_by_name,
              'uploaded_by_name', d.uploaded_by_name) order by d.created_at desc)
            from public.worker_docs d where d.user_id = p_uid), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'what', x.what, 'detail', x.detail, 'by_name', x.by_name, 'at', x.at) order by x.at desc, x.id desc)
            from (select * from public.docs_office_log g where g.user_id = p_uid order by g.at desc, g.id desc limit 30) x), '[]'::jsonb));
end; $$;

/** the office puts a file in for the worker. Whoever uploads has seen it, so it is approved in their name.
    p_note = what the automatic check said. The file it replaces stays in the history. */
create or replace function public.docs_admin_submit(p_uid uuid, p_kind text, p_year int, p_path text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare c jsonb := public.docs_cfg_(); y int := (c->>'year')::int; idn text; rid uuid; bucket text; nm text;
begin
  perform public.docs_admin_();
  if p_kind is null or p_kind not in ('form101', 'id_card', 'discharge', 'tax_coord') then raise exception 'bad kind' using errcode = '22023'; end if;
  select regexp_replace(coalesce(id_number, ''), '\D', '', 'g') into idn from public.users where id = p_uid for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if p_kind in ('form101', 'tax_coord') then
    if p_year is null or p_year < y - 1 or p_year > y + (case when (c->>'renew')::boolean then 1 else 0 end) then
      raise exception 'bad year' using errcode = '22023';
    end if;
  else
    p_year := null;
  end if;
  if p_kind = 'form101' then
    if length(idn) <> 9 then raise exception 'id number missing' using errcode = '22023'; end if;
    if p_path is null or p_path !~ ('^' || p_year || '/' || idn || '_[0-9]{2}-[0-9]{2}-[0-9]{4}_[0-9]{10,14}/form101\.pdf$') then
      raise exception 'forbidden: path' using errcode = '42501';
    end if;
    bucket := 'forms101';
  else
    if p_path is null or p_path !~ ('^' || p_uid || '/' || p_kind || '/[0-9]{10,14}\.pdf$') then raise exception 'forbidden: path' using errcode = '42501'; end if;
    bucket := 'worker-docs';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = bucket and o.name = p_path) then
    raise exception 'file not uploaded' using errcode = '22023';
  end if;
  if exists (select 1 from public.worker_docs d where d.path = p_path) then raise exception 'not pending' using errcode = '22023'; end if;
  select coalesce(nullif(full_name, ''), email) into nm from public.users where id = auth.uid();
  update public.worker_docs set status = 'replaced'
   where user_id = p_uid and kind = p_kind and tax_year is not distinct from p_year and status <> 'replaced';
  insert into public.worker_docs (user_id, kind, tax_year, path, status, auto_note, uploaded_by, uploaded_by_name, reviewed_by, reviewed_by_name, reviewed_at)
  values (p_uid, p_kind, p_year, p_path, 'approved', left(nullif(trim(p_note), ''), 300), auth.uid(), nm, auth.uid(), nm, now()) returning id into rid;
  if p_kind = 'form101' and p_year >= y and not exists (select 1 from public.worker_docs d where d.user_id = p_uid and d.kind = 'form101'
       and d.tax_year > p_year and d.status in ('approved', 'pending', 'legacy')) then
    update public.users set form101_pdf_path = p_path where id = p_uid;
  end if;
  perform public.docs_office_note_(p_uid, 'upload', p_kind || coalesce(':' || p_year, ''));
  return rid;
end; $$;

/** the worker told the office the answer. p_what: tax (for the year that is collected now) / soldier */
create or replace function public.docs_admin_answer(p_uid uuid, p_what text, p_value boolean)
returns void language plpgsql security definer set search_path = public as $$
declare ty int := public.docs_need_year_(make_date((public.docs_cfg_()->>'year')::int + 1, 1, 1));
begin
  perform public.docs_admin_();
  if p_value is null then raise exception 'answer required' using errcode = '22023'; end if;
  if p_what = 'tax' then update public.users set tax_coord_need = p_value, tax_coord_year = ty where id = p_uid;
  elsif p_what = 'soldier' then update public.users set released_soldier = p_value where id = p_uid;
  else raise exception 'bad kind' using errcode = '22023'; end if;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  perform public.docs_office_note_(p_uid, p_what, case when p_what = 'tax' then ty || ':' else '' end || case when p_value then 'yes' else 'no' end);
end; $$;

/** a file that should not be there (another person's, the wrong kind): it stops counting and stays in the history. No mail. */
create or replace function public.docs_admin_remove(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.worker_docs;
begin
  perform public.docs_admin_();
  if coalesce(trim(p_reason), '') = '' then raise exception 'reason required' using errcode = '22023'; end if;
  select * into d from public.worker_docs where id = p_id for update;
  if d.id is null then raise exception 'not found' using errcode = '22023'; end if;
  if d.status = 'replaced' then raise exception 'not pending' using errcode = '22023'; end if;
  update public.worker_docs set status = 'replaced', reason = left('הוסר: ' || trim(p_reason), 300) where id = p_id;
  if d.kind = 'form101' then   -- the old 101 screen and the 2026 rule look at this path
    update public.users set form101_pdf_path = (select x.path from public.worker_docs x where x.user_id = d.user_id and x.kind = 'form101'
        and x.status in ('approved', 'pending', 'legacy') order by x.tax_year desc, x.created_at desc limit 1)
     where id = d.user_id and form101_pdf_path = d.path;
  end if;
  perform public.docs_office_note_(d.user_id, 'remove', d.kind || coalesce(':' || d.tax_year, '') || ' · ' || trim(p_reason));
end; $$;

revoke all on function public.docs_office_note_(uuid, text, text) from public, anon, authenticated;
revoke all on function public.docs_admin_card(uuid), public.docs_admin_submit(uuid, text, int, text, text), public.docs_admin_answer(uuid, text, boolean),
  public.docs_admin_remove(uuid, text) from public, anon;
grant execute on function public.docs_admin_card(uuid), public.docs_admin_submit(uuid, text, int, text, text), public.docs_admin_answer(uuid, text, boolean),
  public.docs_admin_remove(uuid, text) to authenticated;

commit;
