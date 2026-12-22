-- 037 · 22.12.2026 (Tamuz): stewards who uploaded a 2027 Form 101 before 22.12 are stuck.
--   Why: the old upload filed every 101 under the year it was uploaded in, so a 2027 form sent in December was filed as 2026.
--   • docs_admin_form_year: the office opens the form, says which year it is for, and that approves it for that year.
--   • worker_doc_tries: a file the browser check refused left no trace. Now the reason is kept (never the file, never an ID number).
--   • docs_admin_extra: both lists for the office page: old forms from December + who got stuck and why.
--   Changes no existing function and no existing row. Safe to run twice.
begin;

create table if not exists public.worker_doc_tries (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('form101', 'id_card', 'discharge', 'tax_coord')),
  tax_year int,
  reason text not null,
  created_at timestamptz not null default now()
);
create index if not exists worker_doc_tries_user_idx on public.worker_doc_tries (user_id, created_at desc);
alter table public.worker_doc_tries enable row level security;           -- no policies: only through the functions below
revoke all on public.worker_doc_tries from public, anon, authenticated;

/** the worker's browser reports a refused file. Long digit runs are removed, at most 30 a day are kept. */
create or replace function public.docs_log_try(p_kind text, p_year int, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_kind not in ('form101', 'id_card', 'discharge', 'tax_coord') then raise exception 'bad kind' using errcode = '22023'; end if;
  if (select count(*) from public.worker_doc_tries where user_id = uid and created_at > now() - interval '1 day') >= 30 then return; end if;
  insert into public.worker_doc_tries (user_id, kind, tax_year, reason)
  values (uid, p_kind, case when p_kind in ('form101', 'tax_coord') then p_year end,
          coalesce(nullif(left(regexp_replace(trim(coalesce(p_reason, '')), '\d{5,}', '…', 'g'), 300), ''), 'לא ידוע'));
end; $$;

/** the office read the form: it belongs to p_year → approved for that year. Also corrects a year that was approved by mistake. */
create or replace function public.docs_admin_form_year(p_id uuid, p_year int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.worker_docs; nm text; c jsonb := public.docs_cfg_(); y int := (c->>'year')::int;
begin
  perform public.docs_admin_();
  select * into d from public.worker_docs where id = p_id for update;
  if d.id is null then raise exception 'not found' using errcode = '22023'; end if;
  if d.kind <> 'form101' then raise exception 'bad kind' using errcode = '22023'; end if;
  if p_year is null or p_year < y - 1 or p_year > y + (case when (c->>'renew')::boolean then 1 else 0 end) then
    raise exception 'bad year' using errcode = '22023';
  end if;
  if d.status not in ('pending', 'unverified', 'legacy') and not (d.status = 'approved' and d.tax_year <> p_year) then
    raise exception 'not pending' using errcode = '22023';
  end if;
  if p_year <> d.tax_year then
    if coalesce(public.docs_latest_(d.user_id, 'form101', p_year), 'x') in ('pending', 'approved', 'legacy') then
      raise exception 'year taken' using errcode = '22023';
    end if;
    update public.worker_docs set status = 'replaced'
     where user_id = d.user_id and kind = 'form101' and tax_year = p_year and status in ('rejected', 'unverified');
  end if;
  select coalesce(nullif(full_name, ''), email) into nm from public.users where id = auth.uid();
  update public.worker_docs set tax_year = p_year, status = 'approved', reviewed_by = auth.uid(), reviewed_by_name = nm, reviewed_at = now(),
         reason = case when p_year <> d.tax_year then 'נרשם קודם לשנת ' || d.tax_year || ', והמשרד קבע ' || p_year end
   where id = p_id;
  return jsonb_build_object('user_id', d.user_id, 'from', d.tax_year, 'to', p_year);
end; $$;

/** old = forms uploaded from 1.12.2026 the old way, not reviewed yet, with nothing on file for the following year.
    tries = the last refused file per person and document (30 days), while nothing newer was sent. */
create or replace function public.docs_admin_extra()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.docs_admin_();
  return jsonb_build_object(
    'old', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'tax_year', d.tax_year, 'path', d.path, 'status', d.status,
        'reason', null, 'auto_note', null, 'created_at', o.created_at, 'reviewed_at', null, 'reviewed_by_name', null,
        'user_id', u.id, 'full_name', u.full_name, 'employee_number', u.employee_number, 'phone', u.phone, 'id_number', u.id_number,
        'released_soldier', u.released_soldier) order by u.full_name)
      from public.worker_docs d
      join public.users u on u.id = d.user_id
      join storage.objects o on o.bucket_id = 'forms101' and o.name = d.path
     where d.kind = 'form101' and d.status = 'legacy' and o.created_at >= timestamptz '2026-12-01 00:00+02'
       and coalesce(public.docs_latest_(d.user_id, 'form101', d.tax_year + 1), 'x') not in ('pending', 'approved', 'legacy')), '[]'::jsonb),
    'tries', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (
        select distinct on (x.user_id, x.kind, x.tax_year) x.id, x.kind, x.tax_year, x.reason, x.created_at, u.full_name, u.phone,
               (select count(*) from public.worker_doc_tries z where z.user_id = x.user_id and z.kind = x.kind and z.tax_year is not distinct from x.tax_year
                   and z.created_at > now() - interval '30 days') as times
          from public.worker_doc_tries x join public.users u on u.id = x.user_id
         where x.created_at > now() - interval '30 days'
           and not exists (select 1 from public.worker_docs d where d.user_id = x.user_id and d.kind = x.kind and d.tax_year is not distinct from x.tax_year
                              and (d.status in ('pending', 'approved') or (d.status <> 'replaced' and d.created_at > x.created_at)))
         order by x.user_id, x.kind, x.tax_year, x.created_at desc, x.id desc) t), '[]'::jsonb));
end; $$;

revoke all on function public.docs_log_try(text, int, text), public.docs_admin_form_year(uuid, int), public.docs_admin_extra() from public, anon;
grant execute on function public.docs_log_try(text, int, text), public.docs_admin_form_year(uuid, int), public.docs_admin_extra() to authenticated;

commit;
