-- 024 · 08.12.2026 (Tamuz): 🙋 a shift request HOLDS its slot in the Academy until it is decided.
--   • academy_booking_holds: every slot with a pending request (or an approval not yet written to the calendar),
--     with the requesters by tier → the Academy staffing tab shows "🙋 ממתין לאישור" and refuses another assignment there.
--   • academy_booking_slot_filled: the office assigned a free slot in the Academy → close it in the portal at once
--     (before: up to an hour, until the next publish). Never touches a slot that has an active request.
--   The calendar is not touched by a hold: only an approval is written there (as before).
begin;

create or replace function public.academy_booking_holds(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(h) from (
    select jsonb_build_object(
      'src_event_id', s.src_event_id, 'slot', s.slot,
      'approved', bool_or(r.status = 'approved'),
      'names', jsonb_agg(jsonb_build_object('name', u.full_name, 'phone', u.phone, 'tier', p.tier, 'status', r.status, 'at', r.created_at)
                         order by (r.status = 'approved') desc, p.tier nulls last, r.created_at)) h
    from public.booking_requests r
    join public.booking_slots s on s.id = r.slot_id
    join public.users u on u.id = r.user_id
    left join public.booking_priority p on p.user_id = r.user_id
    where s.event_date >= public.il_now_()::date - 1
      and (r.status = 'pending' or (r.status = 'approved' and r.academy_sync = 'pending'))
    group by s.src_event_id, s.slot) x), '[]'::jsonb);
end; $$;

create or replace function public.academy_booking_slot_filled(p_key text, p_event text, p_slot int)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.booking_slots s set open = false
   where s.src_event_id = p_event and s.slot = p_slot and s.open
     and not exists (select 1 from public.booking_requests r where r.slot_id = s.id and r.status in ('pending', 'approved'));
  get diagnostics n = row_count;
  return n;
end; $$;

revoke all on function public.academy_booking_holds(text), public.academy_booking_slot_filled(text, text, int) from public;
grant execute on function public.academy_booking_holds(text), public.academy_booking_slot_filled(text, text, int) to anon, authenticated;

commit;
