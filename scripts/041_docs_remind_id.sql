-- 041 (23.12.2026, Tamuz):
--   A. an ID card whose number could not be read is never approved by itself: it waits for the office ("unverified").
--      The browser already does it; this also covers a page that was opened before the update.
--      Cards approved that way until today stay approved (nobody is suddenly blocked), and the office sees them until it answers.
--   B. reminders: one personal mail to everyone who still has something to do. Nobody gets two within 3 days.
--   docs_submit / docs_admin_decide / docs_admin_queue are copies of 038 with only these changes. Safe to run twice.
begin;

-- ── A. ID cards ──────────────────────────────────────────────────────────────
create or replace function public.docs_submit(p_kind text, p_year int, p_path text, p_ok boolean, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c jsonb := public.docs_cfg_(); y int := (c->>'year')::int; idn text; rid uuid; bucket text;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_kind = 'id_card' and coalesce(p_note, '') like '%לא נקרא%' then p_ok := false; end if;   -- 041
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
    where d.status in ('pending', 'unverified') or (d.status = 'approved' and d.reviewed_at is null and d.kind = 'id_card' and d.auto_note like '%לא נקרא%')   -- 041
       or (d.status in ('approved', 'rejected') and coalesce(d.reviewed_at, d.created_at) > now() - interval '7 days')), '[]'::jsonb);
end; $$;

create or replace function public.docs_admin_decide(p_id uuid, p_approve boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.worker_docs; nm text;
begin
  perform public.docs_admin_();
  if not coalesce(p_approve, false) and coalesce(trim(p_reason), '') = '' then raise exception 'reason required' using errcode = '22023'; end if;
  select * into d from public.worker_docs where id = p_id for update;
  if d.id is null then raise exception 'not found' using errcode = '22023'; end if;
  if d.status not in ('pending', 'unverified') and not (d.status = 'approved' and d.reviewed_at is null) then raise exception 'not pending' using errcode = '22023'; end if;
  select coalesce(nullif(full_name, ''), email) into nm from public.users where id = auth.uid();
  update public.worker_docs set status = case when p_approve then 'approved' else 'rejected' end,
         reason = nullif(trim(p_reason), ''), reviewed_by = auth.uid(), reviewed_by_name = nm, reviewed_at = now()
   where id = p_id;
  return jsonb_build_object('user_id', d.user_id, 'kind', d.kind, 'tax_year', d.tax_year);
end; $$;

-- ── B. reminders ─────────────────────────────────────────────────────────────
create table if not exists public.docs_reminders (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.users(id) on delete cascade,
  asked        text[] not null,
  sent_at      timestamptz not null default now(),
  sent_by      uuid,
  sent_by_name text
);
create index if not exists docs_reminders_user_idx on public.docs_reminders (user_id, sent_at desc);
alter table public.docs_reminders enable row level security;   -- no policies: only through the functions below
revoke all on public.docs_reminders from anon, authenticated;

/** what this person must still do for the year that is collected now. Not in the list: a file that waits for the office,
    and a tax approval that cannot be had yet (040) */
create or replace function public.docs_ask_(p_uid uuid)
returns text[] language sql stable security definer set search_path = public as $$
  with y as (select public.docs_need_year_(make_date((public.docs_cfg_()->>'year')::int + 1, 1, 1)) as ty)
  select coalesce(array_agg(k order by n), '{}') from y,
    unnest(public.docs_must_(p_uid, greatest(make_date(y.ty, 1, 1), public.il_now_()::date))) with ordinality x(k, n)
   where k in ('tax', 'soldier')
      or coalesce(public.docs_latest_(p_uid, split_part(k, ':', 1), nullif(split_part(k, ':', 2), '')::int), 'x') <> 'unverified'
$$;

/** the first event from the block date on that the portal knows this person is on (requests approved in the portal, and crews already sent here) */
create or replace function public.docs_next_event_(p_uid uuid)
returns date language sql stable security definer set search_path = public as $$
  select min(d) from (
    select s.event_date d from public.booking_requests r join public.booking_slots s on s.id = r.slot_id where r.user_id = p_uid and r.status = 'approved'
    union all
    select e.event_date from public.event_roster_rows w join public.event_rosters e on e.id = w.roster_id
     where w.worker_id = p_uid and w.mgr_change is distinct from 'removed') x
   where d >= greatest((public.docs_cfg_()->>'enforce_from')::date, public.il_now_()::date)
$$;

/** who still has something to do, when they were last reminded, and who is already on an event */
create or replace function public.docs_admin_remind()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.docs_admin_();
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', u.id, 'asked', a.asked, 'has_email', coalesce(u.email, '') like '%@%',
      'next_event', public.docs_next_event_(u.id), 'last_at', l.last_at, 'times', coalesce(l.n, 0),
      'recent', coalesce(l.last_at > now() - interval '3 days', false)))
    from public.users u
    cross join lateral (select public.docs_ask_(u.id) as asked) a
    left join lateral (select max(sent_at) last_at, count(*) n from public.docs_reminders r where r.user_id = u.id) l on true
   where u.role in ('worker', 'manager', 'admin') and cardinality(a.asked) > 0
     and not exists (select 1 from public.staff_blacklist b where b.worker_id = u.id and b.level = 'block')), '[]'::jsonb);
end; $$;

/** takes up to 5 people for sending and writes it down first, so two open pages can never mail the same person twice */
create or replace function public.docs_admin_remind_take(p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text; out jsonb;
begin
  perform public.docs_admin_();
  if coalesce(cardinality(p_ids), 0) not between 1 and 5 then raise exception 'bad list' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('docs_remind'));
  select coalesce(nullif(full_name, ''), email) into nm from public.users where id = auth.uid();
  with who as (
    select u.id, u.email, u.full_name, public.docs_ask_(u.id) as asked from public.users u
     where u.id = any(p_ids) and u.role in ('worker', 'manager', 'admin') and coalesce(u.email, '') like '%@%'
       and not exists (select 1 from public.staff_blacklist b where b.worker_id = u.id and b.level = 'block')
       and not exists (select 1 from public.docs_reminders r where r.user_id = u.id and r.sent_at > now() - interval '3 days')
  ), ins as (
    insert into public.docs_reminders (user_id, asked, sent_by, sent_by_name)
    select w.id, w.asked, auth.uid(), nm from who w where cardinality(w.asked) > 0 returning id, user_id, asked)
  select coalesce(jsonb_agg(jsonb_build_object('reminder', i.id, 'user_id', i.user_id, 'asked', i.asked, 'email', w.email, 'full_name', w.full_name,
           'next_event', public.docs_next_event_(i.user_id))), '[]'::jsonb) into out from ins i join who w on w.id = i.user_id;
  return out;
end; $$;

/** the mail did not leave: forget it, so it can be sent again */
create or replace function public.docs_admin_remind_failed(p_ids bigint[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.docs_admin_();
  delete from public.docs_reminders where id = any(p_ids) and sent_by = auth.uid() and sent_at > now() - interval '10 minutes';
end; $$;

revoke all on function public.docs_ask_(uuid), public.docs_next_event_(uuid) from public, anon, authenticated;
revoke all on function public.docs_admin_remind(), public.docs_admin_remind_take(uuid[]), public.docs_admin_remind_failed(bigint[]) from public, anon;
grant execute on function public.docs_admin_remind(), public.docs_admin_remind_take(uuid[]), public.docs_admin_remind_failed(bigint[]) to authenticated;
commit;
