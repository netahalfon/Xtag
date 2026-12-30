-- 055 · 31.12.2026 (s67): "היום באירועים", every event of the day and who has arrived. Admins only, reads only. Safe to run twice.
create or replace function public.admin_today(p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare n timestamp := public.il_now_(); d date := coalesce(p_date, public.il_now_()::date);
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if d not between n::date - 1 and n::date + 2 then raise exception 'bad date' using errcode = '22023'; end if;
  return jsonb_build_object('date', d, 'at', to_char(n, 'HH24:MI'), 'events', coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.event_name, 'location', e.location, 'status', e.status, 'by', e.submitted_by_name, 'crew', c.crew) order by c.first nulls last, e.event_name)
    from public.event_rosters e cross join lateral (
      select min(public.hm_(x.planned_start)) as first, coalesce(jsonb_agg(jsonb_build_object(
               'name', coalesce(nullif(trim(u.full_name), ''), x.full_name), 'phone', coalesce(nullif(x.phone, ''), u.phone), 'role', x.role_label, 'manager', x.is_manager, 'extra', x.is_extra,
               'start', x.planned_start, 'end', x.planned_end, 'in', to_char(x.checkin_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'out', to_char(x.checkout_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
               'late', x.late_min, 'linked', x.worker_id is not null,
               'state', case when x.attendance = 'no_show' then 'no_show' when x.attendance = 'not_needed' then 'not_needed'
                             when x.checkin_at is not null or x.attendance in ('arrived', 'late', 'early') then case when x.attendance = 'late' then 'late' else 'came' end
                             when e.status <> 'open' or e.manual_closed_at is not null or public.hm_(x.planned_start) is null then 'unknown'
                             when n > d + make_interval(mins => public.hm_(x.planned_start) + 10) then 'missing' else 'waiting' end)
             order by x.is_extra, x.is_manager desc, public.hm_(x.planned_start), x.slot), '[]'::jsonb) as crew
      from public.event_roster_rows x left join public.users u on u.id = x.worker_id
      where x.roster_id = e.id and coalesce(x.mgr_change, '') <> 'removed') c
    where e.event_date = d), '[]'::jsonb));
end; $$;
revoke all on function public.admin_today(date) from public, anon;
grant execute on function public.admin_today(date) to authenticated;
-- Rollback: drop function if exists public.admin_today(date);
