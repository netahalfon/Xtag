-- 058 · 02.01.2027 (Tamuz): nobody sees a rating, a remark or a list mark about THEMSELVES, team managers included. Safe to run twice.
--   1. roster_json_: a team manager of an event that was not sent yet got his own row with the stars, review, note and list mark
--      that another manager of the same event (or the office) wrote. Now his own row comes without them. Everything stays stored.
--   2. roster_apply_rows_: because the note is hidden, saving the screen never erases it.
--   3. blacklist_marks / blacklist_add: a team manager does not get his own mark, and cannot find it out by adding himself.
--   4. booking_board: a team manager no longer gets his own place in the priority order (no screen used it).
--   5. admin_shift_notes(): the notes on shifts, for admins only (the portal code reads them here; then 059 closes the column).
-- BEFORE RUNNING: compare the live functions with the base in this repository (pg_get_functiondef). blacklist_marks differed from file 007 on 02.01.
begin;

create or replace function public.roster_json_(p_roster uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'quote', e.quote, 'event_name', e.event_name, 'event_date', e.event_date, 'location', e.location,
    'status', e.status, 'submitted_by_name', e.submitted_by_name, 'submitted_at', e.submitted_at,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'slot', x.slot, 'role_label', x.role_label, 'is_manager', x.is_manager, 'is_backup', x.is_backup,
        'planned_start', x.planned_start, 'planned_end', x.planned_end, 'full_name', coalesce(u.full_name, x.full_name),
        'phone', coalesce(u.phone, x.phone), 'worker_id', x.worker_id, 'employee_number', u.employee_number,
        'attendance', x.attendance, 'late_min', x.late_min, 'actual_start', x.actual_start, 'actual_end', x.actual_end, 'note', case when (v.hide and x.worker_id = auth.uid()) then null else x.note end,
        'rating', case when (v.hide and x.worker_id = auth.uid()) then null else x.rating end, 'review', case when (v.hide and x.worker_id = auth.uid()) then null else x.review end, 'is_extra', x.is_extra,
        'mgr_change', x.mgr_change, 'mgr_change_by_name', x.mgr_change_by_name, 'mgr_change_note', case when (v.hide and x.worker_id = auth.uid()) and x.mgr_change = 'removed' then null
                                when v.hide and v.me <> '' and x.mgr_change_note like 'במקום ' || v.me || ': %' then 'במקום ' || v.me
                                else x.mgr_change_note end,
        'mgr_change_at', to_char(x.mgr_change_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'academy_sync', x.academy_sync, 'academy_sync_note', x.academy_sync_note,
        'checkin_at', to_char(x.checkin_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'checkout_at', to_char(x.checkout_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'bl_level', case when (v.hide and x.worker_id = auth.uid()) then null else (select b.level from public.staff_blacklist b where b.worker_id = x.worker_id limit 1) end,
        'has_shift', exists (select 1 from public.shifts s where s.worker_id = x.worker_id and s.shift_date = e.event_date
                             and coalesce(s.role, '') <> 'office' and s.status <> 'rejected'
                             and (lower(trim(coalesce(s.event_name, ''))) = lower(trim(coalesce(e.event_name, '')))
                                  or (coalesce(e.location, '') <> '' and lower(trim(coalesce(s.location, ''))) = lower(trim(e.location)))))
      ) order by coalesce(x.mgr_change, '') = 'removed', x.is_extra, x.slot) from public.event_roster_rows x left join public.users u on u.id = x.worker_id where x.roster_id = e.id), '[]'::jsonb))
  from public.event_rosters e
  cross join (select not public.is_role_(array['admin']) as hide, coalesce((select trim(u.full_name) from public.users u where u.id = auth.uid()), '') as me) v
  where e.id = p_roster
$$;

create or replace function public.roster_apply_rows_(p_roster uuid, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb; me text; rt int; adm boolean := public.is_role_(array['admin']);
begin
  select coalesce(nullif(trim(u.full_name), ''), u.email) into me from public.users u where u.id = auth.uid();
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    rt := case when coalesce(x->>'rating', '') ~ '^[1-5]$' then (x->>'rating')::int else null end;
    update public.event_roster_rows r set
      worker_id     = coalesce(r.worker_id, (select u.id from public.users u where u.id = nullif(x->>'worker_id', '')::uuid)),
      attendance    = case when x ? 'attendance'
                           then case when x->>'attendance' in ('arrived', 'late', 'early', 'no_show', 'not_needed') then x->>'attendance' else null end
                           else r.attendance end,
      late_min      = case when x ? 'late_min' and (adm or r.worker_id is distinct from auth.uid())
                           then case when coalesce(x->>'late_min', '') ~ '^\d{1,4}$' then (x->>'late_min')::int else null end
                           else r.late_min end,
      actual_start  = case when x ? 'actual_start' and (adm or r.worker_id is distinct from auth.uid())
                           then case when coalesce(x->>'actual_start', '') ~ '^\d{1,2}:\d{2}$' then x->>'actual_start' else null end
                           else r.actual_start end,
      actual_end    = case when x ? 'actual_end' and (adm or r.worker_id is distinct from auth.uid())
                           then case when coalesce(x->>'actual_end', '') ~ '^\d{1,2}:\d{2}$' then x->>'actual_end' else null end
                           else r.actual_end end,
      note          = case when not (x ? 'note') then r.note
                           when adm or r.worker_id is distinct from auth.uid() then nullif(left(trim(coalesce(x->>'note', '')), 400), '')
                           -- 058: your own row: the page does not show you the note, so an empty field never erases it and a new text is added to it
                           when trim(coalesce(x->>'note', '')) = '' or position(trim(x->>'note') in coalesce(r.note, '')) > 0 then r.note
                           else left(concat_ws(' · ', nullif(trim(coalesce(r.note, '')), ''), left(trim(x->>'note'), 400)), 1200) end,
      shift_created = case when x ? 'shift_created' then coalesce((x->>'shift_created')::boolean, false) else r.shift_created end
    where r.id = (x->>'id')::uuid and r.roster_id = p_roster and r.mgr_change is distinct from 'removed';
    -- the rating: someone who came (the stars given), a no-show = 1 automatically; never by themself
    update public.event_roster_rows r set
      rating        = case when r.attendance = 'no_show' then 1
                           when r.attendance in ('arrived', 'late', 'early') then case when x ? 'rating' then rt else r.rating end
                           else null end,
      review        = case when r.attendance in ('arrived', 'late', 'early', 'no_show')
                           then case when x ? 'review' then nullif(left(trim(coalesce(x->>'review', '')), 400), '') else r.review end
                           else null end,
      rated_by      = case when r.attendance = 'no_show' or (r.attendance in ('arrived', 'late', 'early') and (case when x ? 'rating' then rt else r.rating end) is not null)
                           then case when x ? 'rating' or x ? 'review' or x ? 'attendance' then auth.uid() else r.rated_by end
                           else null end,
      rated_by_name = case when r.attendance = 'no_show' or (r.attendance in ('arrived', 'late', 'early') and (case when x ? 'rating' then rt else r.rating end) is not null)
                           then case when x ? 'rating' or x ? 'review' or x ? 'attendance' then me else r.rated_by_name end
                           else null end
    where r.id = (x->>'id')::uuid and r.roster_id = p_roster and r.mgr_change is distinct from 'removed' and r.worker_id is distinct from auth.uid();
  end loop;
end; $$;

create or replace function public.blacklist_marks()
returns table (id uuid, worker_id uuid, full_name text, phone text, level text, reason text, added_by_name text, added_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select b.id, b.worker_id, coalesce(u.full_name, b.full_name), coalesce(u.phone, b.phone), b.level,
           case when r = 'admin' then b.reason else null end,
           case when r = 'admin' then b.added_by_name else null end, b.added_at
    from public.staff_blacklist b left join public.users u on u.id = b.worker_id
    where r = 'admin' or not coalesce(b.worker_id = auth.uid()
          or (b.worker_id is null and b.phone is not null and b.phone = (select z.phone from public.users z where z.id = auth.uid())), false)
    order by b.added_at;
end; $$;

create or replace function public.blacklist_add(p_worker uuid, p_level text, p_reason text)
returns text
language plpgsql security definer set search_path = public as $$
declare r text; me text; lvl text; w_id uuid; w_name text; w_phone text; cur_id uuid;
begin
  select u.role, coalesce(nullif(trim(u.full_name), ''), u.email) into r, me from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if r <> 'admin' and p_worker = auth.uid() then raise exception 'not yourself' using errcode = '42501'; end if;  -- 058: no way to find out about yourself
  if length(trim(coalesce(p_reason, ''))) < 2 then raise exception 'reason required' using errcode = '22023'; end if;
  lvl := case when r = 'admin' and p_level in ('block', 'check') then p_level else 'check' end;
  select u.id, u.full_name, u.phone into w_id, w_name, w_phone from public.users u where u.id = p_worker;
  if w_id is null then raise exception 'worker not found' using errcode = '22023'; end if;

  select b.id into cur_id from public.staff_blacklist b
   where b.worker_id = w_id or (b.worker_id is null and w_phone is not null and b.phone = w_phone) limit 1;
  if cur_id is not null then
    if r <> 'admin' then raise exception 'already listed' using errcode = '23505'; end if;
    update public.staff_blacklist set worker_id = w_id, full_name = w_name, phone = w_phone, level = lvl,
           reason = left(trim(p_reason), 300), updated_at = now() where id = cur_id;
    return 'updated';
  end if;
  insert into public.staff_blacklist (worker_id, full_name, phone, level, reason, added_by, added_by_name)
  values (w_id, w_name, w_phone, lvl, left(trim(p_reason), 300), auth.uid(), me);
  return 'added';
end; $$;

create or replace function public.booking_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t int := public.booking_tier_(); sr numeric; sm numeric; today date := public.il_now_()::date;
begin
  if t is null then raise exception 'not eligible' using errcode = '42501'; end if;
  select coalesce(salary_regular, 0), coalesce(salary_manager, 0) into sr, sm from public.users where id = auth.uid();
  return jsonb_build_object(
    'tier', 0,  -- 058: the place in the priority order is for the office only
   
    'slots', coalesce((select jsonb_agg(public.booking_slot_json_(s) || jsonb_build_object(
          'expected_pay', public.shift_pay_(round(public.booking_mins_(s.start_hm, s.end_hm) / 60.0, 2), case when s.is_manager_role then sm else sr end) + 25,
          'my_request', (select jsonb_build_object('id', r.id, 'status', r.status) from public.booking_requests r
                          where r.slot_id = s.id and r.user_id = auth.uid() and r.status in ('pending', 'approved')))
        order by s.event_date, s.start_hm, s.event_name, s.slot)
      from public.booking_slots s
      where (s.open or exists (select 1 from public.booking_requests r where r.slot_id = s.id and r.user_id = auth.uid() and r.status = 'pending'))
        and s.event_date >= today
        and (s.event_date > today or coalesce(s.start_hm, '') = '' or s.start_hm > to_char(public.il_now_(), 'HH24:MI'))
        and public.booking_visible_(s.first_seen_at, s.event_date, t)), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(public.booking_slot_json_(s) || jsonb_build_object(
          'request_id', r.id, 'status', r.status, 'reason', r.reason, 'decided_by_name', r.decided_by_name,
          'created_at', r.created_at, 'calendar', r.academy_sync,
          'can_cancel', r.status = 'pending' or (r.status = 'approved' and public.booking_start_(s.event_date, s.start_hm) > public.il_now_() + interval '48 hours'))
        order by s.event_date, s.start_hm)
      from public.booking_requests r join public.booking_slots s on s.id = r.slot_id
      where r.user_id = auth.uid() and s.event_date >= today - 1
        and (r.status in ('pending', 'approved') or r.decided_at > now() - interval '7 days' or r.created_at > now() - interval '7 days')), '[]'::jsonb));
end; $$;

create or replace function public.admin_shift_notes()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(s.id, s.notes) from public.shifts s where coalesce(trim(s.notes), '') <> ''), '{}'::jsonb);
end; $$;
revoke execute on function public.booking_tier_() from public, anon, authenticated;  -- used only inside booking functions, which run as their owner
revoke all on function public.admin_shift_notes() from public, anon;
grant execute on function public.admin_shift_notes() to authenticated;

commit;
