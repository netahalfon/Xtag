-- 040 (23.12.2026, Tamuz): the Tax Authority gives a coordination approval only for the current year, and opens the new year only in January.
--   So an event before 1 March asks for the ANSWER ("do you need one?") and not yet for the approval itself. The same every year.
--   Every other document blocks exactly as before. To move the date: change 'tax_grace' (MM-DD, the first event day that needs the approval).
--   Changes no row. Safe to run twice. Undo: run the same functions from 035.
begin;

create or replace function public.docs_cfg_()
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'year', extract(year from public.il_now_())::int,
    'renew', to_char(public.il_now_(), 'MM-DD') >= '12-15',          -- next year's 101 opens on 15.12
    'enforce_from', '2027-01-01',                                    -- event dates from here on need the documents
    'tax_grace', '03-01',                                            -- event days before this need no tax approval yet
    'v', 2)
$$;

/** what is missing for an event on this date (docs_missing_ without the tax approval while it cannot be had yet) */
create or replace function public.docs_must_(p_uid uuid, p_date date)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(k order by n) filter (where not (k like 'tax\_coord:%' and to_char(p_date, 'MM-DD') < public.docs_cfg_()->>'tax_grace')), '{}')
    from unnest(public.docs_missing_(p_uid, public.docs_need_year_(p_date))) with ordinality x(k, n)
$$;

create or replace function public.docs_blocked_(p_uid uuid, p_date date)
returns boolean language sql stable security definer set search_path = public as $$
  select p_date >= (public.docs_cfg_()->>'enforce_from')::date and cardinality(public.docs_must_(p_uid, p_date)) > 0
$$;

create or replace function public.academy_docs_missing(p_key text, p_date date)
returns table (id uuid, missing text[])
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_date is null then raise exception 'bad date' using errcode = '22023'; end if;
  return query select u.id, public.docs_must_(u.id, p_date) from public.users u where public.docs_blocked_(u.id, p_date);
end; $$;

/** as in 035, and: tax_due = the last event day without the approval, when that is all that is missing (or null) */
create or replace function public.docs_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); c jsonb := public.docs_cfg_(); y int; ty int; u record; need text[]; miss text[]; must text[]; today date := public.il_now_()::date; nag boolean;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  y := (c->>'year')::int;
  ty := public.docs_need_year_(make_date(y + 1, 1, 1));
  select id_number, released_soldier, tax_coord_need, tax_coord_year into u from public.users where id = uid;
  need := public.docs_missing_(uid, ty);
  must := public.docs_must_(uid, greatest(make_date(ty, 1, 1), today));
  miss := need;
  if y < ty and coalesce(public.docs_latest_(uid, 'form101', y), 'x') not in ('pending', 'approved', 'legacy') then miss := miss || ('form101:' || y); end if;
  -- only the tax approval is missing: no reminder strip before 15 January, it cannot be had yet
  nag := cardinality(miss) > 0 and not (cardinality(must) = 0 and miss = array['tax_coord:' || ty] and today < make_date(ty, 1, 15));
  return jsonb_build_object(
    'year', y,
    'renew_year', case when (c->>'renew')::boolean then y + 1 end,
    'tax_year', ty,
    'tax_coord', case when u.tax_coord_year = ty then u.tax_coord_need end,
    'tax_due', case when ('tax_coord:' || ty) = any(need) and not ('tax_coord:' || ty) = any(must) then (ty || '-' || (c->>'tax_grace'))::date - 1 end,
    'enforce_from', c->>'enforce_from',
    'has_id_number', length(regexp_replace(coalesce(u.id_number, ''), '\D', '', 'g')) = 9,
    'released_soldier', u.released_soldier,
    'missing', to_jsonb(miss),
    'blocked', cardinality(must) > 0,                                -- cannot be assigned to events of tax_year
    'urge', nag,
    'docs', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'tax_year', d.tax_year, 'status', d.status,
                        'reason', d.reason, 'created_at', d.created_at, 'reviewed_at', d.reviewed_at) order by d.created_at desc)
                      from public.worker_docs d where d.user_id = uid and d.status <> 'replaced'), '[]'::jsonb));
end; $$;

revoke all on function public.docs_must_(uuid, date) from public, anon, authenticated;
commit;
