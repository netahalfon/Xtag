-- 038 · 22.12.2026 (Tamuz): a recognised document is approved at once; nobody goes over files one by one.
--   • docs_submit: recognised by the check in the browser → 'approved' with no reviewer (reviewed_at is null = automatic).
--     Not recognised → 'unverified' as before. An unrecognised file cannot replace an approved one.
--   • docs_admin_decide: the office can still refuse an automatically approved file.
--   • docs_admin_queue: the last 7 days also show the automatic approvals.
--   • files that were already recognised and only waited for a click are approved now.
--   docs_submit / docs_admin_queue / docs_admin_decide are copies of 035 with only these changes. Safe to run twice.
begin;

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
  -- a file that was not recognised never pushes out one that is already approved
  if not coalesce(p_ok, false) and public.docs_latest_(uid, p_kind, p_year) = 'approved' then
    raise exception 'already approved' using errcode = '22023';
  end if;
  update public.worker_docs set status = 'replaced'
   where user_id = uid and kind = p_kind and tax_year is not distinct from p_year and (status in ('pending', 'rejected', 'unverified') or (status = 'approved' and reviewed_at is null));
  insert into public.worker_docs (user_id, kind, tax_year, path, status, auto_note)
  values (uid, p_kind, p_year, p_path, case when coalesce(p_ok, false) then 'approved' else 'unverified' end, left(nullif(trim(p_note), ''), 300)) returning id into rid;
  -- the existing screens (101 list, exceptions, Academy) keep reading users.form101_pdf_path: point it at the newest 101
  if p_kind = 'form101' and p_year >= y then
    update public.users set form101_pdf_path = p_path where id = uid;
  end if;
  return rid;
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
    where d.status in ('pending', 'unverified') or (d.status in ('approved', 'rejected') and coalesce(d.reviewed_at, d.created_at) > now() - interval '7 days')), '[]'::jsonb);
end; $$;

create or replace function public.docs_admin_decide(p_id uuid, p_approve boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.worker_docs; nm text;
begin
  perform public.docs_admin_();
  if not coalesce(p_approve, false) and coalesce(trim(p_reason), '') = '' then raise exception 'reason required' using errcode = '22023'; end if;
  select * into d from public.worker_docs where id = p_id for update;
  if d.id is null then raise exception 'not found' using errcode = '22023'; end if;
  if d.status not in ('pending', 'unverified') and not (d.status = 'approved' and d.reviewed_at is null and not coalesce(p_approve, false)) then raise exception 'not pending' using errcode = '22023'; end if;
  select coalesce(nullif(full_name, ''), email) into nm from public.users where id = auth.uid();
  update public.worker_docs set status = case when p_approve then 'approved' else 'rejected' end,
         reason = nullif(trim(p_reason), ''), reviewed_by = auth.uid(), reviewed_by_name = nm, reviewed_at = now()
   where id = p_id;
  return jsonb_build_object('user_id', d.user_id, 'kind', d.kind, 'tax_year', d.tax_year);
end; $$;

update public.worker_docs set status = 'approved' where status = 'pending' and auto_note like 'זוהה אוטומטית%';

commit;
