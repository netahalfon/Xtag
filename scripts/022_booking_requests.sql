-- 022 · 08.12.2026 (Tamuz): 🙋 shift requests for team managers ("בקשת שיבוץ").
--   • The Academy publishes every FREE calendar slot of the next 60 days (hourly) → booking_slots.
--   • Only the 5 in booking_priority may request (any free slot, also a דייל slot; each day on its own).
--     Tier 1 (לילך, דניאל) sees a new slot at once; tiers 2–3 after 24 h — or at once when the event is < 7 days away.
--   • A request is only a request: an ADMIN approves (Lilach may approve her own) → the Academy writes it to the
--     calendar slot (every 10 min). Nobody is ever placed without approval.
--   • Cancel: a pending request any time; an approved one only > 48 h before the shift, else through the office.
--   • Nothing here is readable directly (RLS, no policies): RPCs only.
begin;

create table if not exists public.booking_priority (
  user_id  uuid primary key references public.users(id) on delete cascade,
  tier     int not null check (tier between 1 and 3),
  added_at timestamptz not null default now()
);
alter table public.booking_priority enable row level security;

create table if not exists public.booking_slots (
  id              uuid primary key default gen_random_uuid(),
  src_event_id    text not null,
  slot            int  not null,
  quote           text,
  event_name      text,
  event_date      date not null,
  location        text,
  role            text,
  is_manager_role boolean not null default false,
  start_hm        text,
  end_hm          text,
  open            boolean not null default true,
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  unique (src_event_id, slot)
);
alter table public.booking_slots enable row level security;
create index if not exists booking_slots_date on public.booking_slots (event_date);

create table if not exists public.booking_requests (
  id              uuid primary key default gen_random_uuid(),
  slot_id         uuid not null references public.booking_slots(id) on delete cascade,
  user_id         uuid not null references public.users(id) on delete cascade,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn', 'cancelled')),
  created_at      timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by      uuid,
  decided_by_name text,
  reason          text,
  academy_sync    text check (academy_sync in ('pending', 'done', 'failed')),
  academy_kind    text check (academy_kind in ('assign', 'unassign')),
  academy_note    text
);
alter table public.booking_requests enable row level security;
create unique index if not exists booking_req_active on public.booking_requests (slot_id, user_id) where status in ('pending', 'approved');
create unique index if not exists booking_req_one_approved on public.booking_requests (slot_id) where status = 'approved';

-- the 5 (Tamuz 08.12): 1 = לילך דיין #5, דניאל דבורקין #50 · 2 = עמית אידלוביץ' #1136 · 3 = ראם בר דע #771, הילה איתן #740
insert into public.booking_priority (user_id, tier)
  select u.id, p.tier from public.users u
  join (values (5, 1), (50, 1), (1136, 2), (771, 3), (740, 3)) as p(no, tier) on u.employee_number::text = p.no::text
on conflict (user_id) do update set tier = excluded.tier;

-- ── helpers ───────────────────────────────────────────────────────────────────
create or replace function public.booking_tier_()
returns int language sql stable security definer set search_path = public as $$
  select tier from public.booking_priority where user_id = auth.uid()
$$;

create or replace function public.booking_visible_(p_first timestamptz, p_date date, p_tier int)
returns boolean language sql stable as $$
  select p_tier = 1 or now() >= p_first + interval '24 hours' or p_date - public.il_now_()::date < 7
$$;

create or replace function public.booking_start_(p_date date, p_hm text)
returns timestamp language sql immutable as $$
  select p_date + coalesce(nullif(p_hm, ''), '00:00')::time
$$;

create or replace function public.booking_mins_(p_s text, p_e text)
returns int language sql immutable as $$
  select case when coalesce(p_s, '') = '' or coalesce(p_e, '') = '' then 0
              else ((public.hm_(p_e) - public.hm_(p_s)) + 1440) % 1440 end
$$;

create or replace function public.booking_slot_json_(s public.booking_slots)
returns jsonb language sql stable as $$
  select jsonb_build_object('slot_id', s.id, 'event_name', s.event_name, 'event_date', s.event_date, 'location', s.location,
    'role', s.role, 'is_manager_role', s.is_manager_role, 'start', s.start_hm, 'end', s.end_hm, 'quote', s.quote,
    'hours', round(public.booking_mins_(s.start_hm, s.end_hm) / 60.0, 2))
$$;

-- ── the team manager ──────────────────────────────────────────────────────────
create or replace function public.booking_eligible()
returns boolean language sql stable security definer set search_path = public as $$
  select public.booking_tier_() is not null
$$;

create or replace function public.booking_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t int := public.booking_tier_(); sr numeric; sm numeric; today date := public.il_now_()::date;
begin
  if t is null then raise exception 'not eligible' using errcode = '42501'; end if;
  select coalesce(salary_regular, 0), coalesce(salary_manager, 0) into sr, sm from public.users where id = auth.uid();
  return jsonb_build_object(
    'tier', t,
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

create or replace function public.booking_request(p_slot uuid, p_ack boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare t int := public.booking_tier_(); s public.booking_slots; rid uuid;
begin
  if t is null then raise exception 'not eligible' using errcode = '42501'; end if;
  if not coalesce(p_ack, false) then raise exception 'ack required' using errcode = '22023'; end if;
  select * into s from public.booking_slots where id = p_slot for update;
  if s.id is null or not s.open or s.event_date < public.il_now_()::date
     or not public.booking_visible_(s.first_seen_at, s.event_date, t) then
    raise exception 'slot not open' using errcode = '22023';
  end if;
  if exists (select 1 from public.booking_requests r where r.slot_id = s.id and r.user_id = auth.uid() and r.status in ('pending', 'approved')) then
    raise exception 'already requested' using errcode = '23505';
  end if;
  -- one person, one place at a time: no overlapping request/approval on the same day
  if exists (select 1 from public.booking_requests r join public.booking_slots o on o.id = r.slot_id
              where r.user_id = auth.uid() and r.status in ('pending', 'approved') and o.event_date = s.event_date
                and (coalesce(o.start_hm, '') = '' or coalesce(s.start_hm, '') = ''
                     or (public.hm_(o.start_hm) < public.hm_(s.start_hm) + public.booking_mins_(s.start_hm, s.end_hm)
                         and public.hm_(s.start_hm) < public.hm_(o.start_hm) + public.booking_mins_(o.start_hm, o.end_hm)))) then
    raise exception 'overlap' using errcode = '22023';
  end if;
  insert into public.booking_requests (slot_id, user_id) values (s.id, auth.uid()) returning id into rid;
  return rid;
end; $$;

create or replace function public.booking_cancel(p_req uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; s public.booking_slots;
begin
  select * into r from public.booking_requests where id = p_req and user_id = auth.uid() for update;
  if r.id is null then raise exception 'not found' using errcode = '22023'; end if;
  if r.status = 'pending' then
    update public.booking_requests set status = 'withdrawn', decided_at = now() where id = r.id;
    return 'withdrawn';
  end if;
  if r.status <> 'approved' then raise exception 'not active' using errcode = '22023'; end if;
  select * into s from public.booking_slots where id = r.slot_id;
  if public.booking_start_(s.event_date, s.start_hm) <= public.il_now_() + interval '48 hours' then
    raise exception 'late cancel' using errcode = '22023';
  end if;
  update public.booking_requests set status = 'cancelled', decided_at = now(), reason = 'בוטל ע״י מנהל/ת הצוות',
         academy_sync = 'pending', academy_kind = 'unassign', academy_note = null where id = r.id;
  return 'cancelled';
end; $$;

-- ── the office (admin) ────────────────────────────────────────────────────────
create or replace function public.booking_admin_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare today date := public.il_now_()::date;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(public.booking_slot_json_(s) || jsonb_build_object(
        'request_id', r.id, 'status', r.status, 'created_at', r.created_at, 'decided_at', r.decided_at,
        'decided_by_name', r.decided_by_name, 'reason', r.reason, 'calendar', r.academy_sync, 'calendar_kind', r.academy_kind,
        'calendar_note', r.academy_note, 'slot_open', s.open,
        'user_id', u.id, 'full_name', u.full_name, 'phone', u.phone, 'employee_number', u.employee_number,
        'tier', (select p.tier from public.booking_priority p where p.user_id = u.id),
        'rivals', (select count(*) from public.booking_requests x where x.slot_id = s.id and x.status = 'pending' and x.id <> r.id),
        'same_day', (select count(*) from public.booking_requests x join public.booking_slots o on o.id = x.slot_id
                      where x.user_id = u.id and x.status = 'approved' and o.event_date = s.event_date and x.id <> r.id))
      order by case r.status when 'pending' then 0 when 'approved' then 1 else 2 end, s.event_date, s.start_hm, s.slot,
               (select p.tier from public.booking_priority p where p.user_id = u.id), r.created_at)
    from public.booking_requests r join public.booking_slots s on s.id = r.slot_id join public.users u on u.id = r.user_id
    where (r.status = 'pending' and s.event_date >= today)
       or (r.status = 'approved' and s.event_date >= today - 1)
       or r.academy_sync = 'failed'
       or coalesce(r.decided_at, r.created_at) > now() - interval '7 days'), '[]'::jsonb);
end; $$;

-- approve / reject. → { status, requester, auto_rejected: [...] } (the portal mails them)
create or replace function public.booking_decide(p_req uuid, p_approve boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; s public.booking_slots; me text; auto jsonb := '[]'::jsonb;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
  select * into r from public.booking_requests where id = p_req for update;
  if r.id is null then raise exception 'not found' using errcode = '22023'; end if;
  if r.status <> 'pending' then raise exception 'not pending' using errcode = '22023'; end if;
  select * into s from public.booking_slots where id = r.slot_id for update;
  if not p_approve then
    update public.booking_requests set status = 'rejected', decided_at = now(), decided_by = auth.uid(), decided_by_name = me,
           reason = nullif(left(trim(coalesce(p_reason, '')), 300), '') where id = r.id;
    return jsonb_build_object('status', 'rejected', 'user_id', r.user_id, 'auto_rejected', auto);
  end if;
  if exists (select 1 from public.booking_requests x where x.slot_id = s.id and x.status = 'approved') then
    raise exception 'slot taken' using errcode = '22023';
  end if;
  if not s.open then raise exception 'slot closed' using errcode = '22023'; end if;
  update public.booking_requests set status = 'approved', decided_at = now(), decided_by = auth.uid(), decided_by_name = me,
         reason = nullif(left(trim(coalesce(p_reason, '')), 300), ''), academy_sync = 'pending', academy_kind = 'assign', academy_note = null
   where id = r.id;
  update public.booking_slots set open = false where id = s.id;
  with x as (
    update public.booking_requests set status = 'rejected', decided_at = now(), decided_by = auth.uid(), decided_by_name = me,
           reason = 'המשבצת אושרה למישהו/י אחר/ת'
     where slot_id = s.id and status = 'pending' and id <> r.id returning user_id)
  select coalesce(jsonb_agg(user_id), '[]'::jsonb) into auto from x;
  return jsonb_build_object('status', 'approved', 'user_id', r.user_id, 'auto_rejected', auto);
end; $$;

-- the office cancels an approved shift (any time); the Academy then clears the calendar slot
create or replace function public.booking_admin_cancel(p_req uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; me text;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 2 then raise exception 'reason required' using errcode = '22023'; end if;
  select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
  select * into r from public.booking_requests where id = p_req for update;
  if r.id is null or r.status <> 'approved' then raise exception 'not active' using errcode = '22023'; end if;
  update public.booking_requests set status = 'cancelled', decided_at = now(), decided_by = auth.uid(), decided_by_name = me,
         reason = left(trim(p_reason), 300), academy_sync = 'pending', academy_kind = 'unassign', academy_note = null where id = r.id;
  return r.user_id;
end; $$;

-- ── the Academy (WORKERS_KEY) ─────────────────────────────────────────────────
-- every hour: all FREE calendar slots of the window. Slots not in the list are no longer free → closed,
-- and a pending request on a slot the office filled itself is answered automatically.
create or replace function public.academy_booking_publish(p_key text, p_slots jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare run timestamptz := clock_timestamp(); i jsonb; n int := 0; closed int; auto int;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  for i in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
    continue when coalesce(i->>'src_event_id', '') = '' or coalesce(i->>'slot', '') !~ '^\d{1,4}$' or coalesce(i->>'event_date', '') !~ '^\d{4}-\d{2}-\d{2}$';
    insert into public.booking_slots as b (src_event_id, slot, quote, event_name, event_date, location, role, is_manager_role, start_hm, end_hm, open, last_seen_at)
    values (i->>'src_event_id', (i->>'slot')::int, left(i->>'quote', 40), left(i->>'event_name', 200), (i->>'event_date')::date,
            left(i->>'location', 200), left(i->>'role', 60), coalesce((i->>'is_manager')::boolean, false),
            nullif(i->>'start', ''), nullif(i->>'end', ''), true, run)
    on conflict (src_event_id, slot) do update set
      quote = excluded.quote, event_name = excluded.event_name, event_date = excluded.event_date, location = excluded.location,
      role = excluded.role, is_manager_role = excluded.is_manager_role, start_hm = excluded.start_hm, end_hm = excluded.end_hm,
      last_seen_at = run,
      open = not exists (select 1 from public.booking_requests r where r.slot_id = b.id and r.status = 'approved');
    n := n + 1;
  end loop;
  update public.booking_slots set open = false where open and last_seen_at < run;
  get diagnostics closed = row_count;
  update public.booking_requests r set status = 'rejected', decided_at = now(), decided_by_name = 'אקדמיה',
         reason = 'המשבצת אוישה ע״י המשרד'
   from public.booking_slots s
   where s.id = r.slot_id and r.status = 'pending' and not s.open and s.last_seen_at < run;
  get diagnostics auto = row_count;
  delete from public.booking_slots where event_date < public.il_now_()::date - 30;
  return jsonb_build_object('slots', n, 'closed', closed, 'auto_rejected', auto);
end; $$;

create or replace function public.academy_booking_pending(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'kind', r.academy_kind, 'src_event_id', s.src_event_id, 'quote', s.quote, 'event_name', s.event_name,
      'event_date', to_char(s.event_date, 'FMDD.FMMM.YYYY'), 'slot', s.slot, 'role', s.role,
      'name', u.full_name, 'phone', u.phone, 'by', r.decided_by_name) order by r.decided_at)
    from public.booking_requests r join public.booking_slots s on s.id = r.slot_id join public.users u on u.id = r.user_id
    where r.academy_sync = 'pending' and s.event_date >= public.il_now_()::date - 1), '[]'::jsonb);
end; $$;

create or replace function public.academy_booking_ack(p_key text, p_items jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.booking_requests r set
         academy_sync = case when coalesce((i->>'ok')::boolean, false) then 'done' else 'failed' end,
         academy_note = left(coalesce(i->>'note', ''), 200)
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
   where r.id = (i->>'id')::uuid and r.academy_sync = 'pending';
  get diagnostics n = row_count;
  return n;
end; $$;

-- the office removed an EMPTY slot in the Academy: the calendar renumbers the slots after it, so do the same here
-- (requests follow their line). Refused while the removed slot itself has an active request.
create or replace function public.academy_booking_slot_removed(p_key text, p_event text, p_slot int)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from public.booking_requests r join public.booking_slots s on s.id = r.slot_id
              where s.src_event_id = p_event and s.slot = p_slot and r.status in ('pending', 'approved')) then
    raise exception 'slot has requests' using errcode = '22023';
  end if;
  -- the removed slot keeps its (closed) history under a retired id
  update public.booking_slots set src_event_id = left(src_event_id, 180) || '#removed' || extract(epoch from now())::bigint, open = false
   where src_event_id = p_event and slot = p_slot;
  update public.booking_slots set slot = -(slot - 1) where src_event_id = p_event and slot > p_slot;
  update public.booking_slots set slot = -slot where src_event_id = p_event and slot < 0;
  get diagnostics n = row_count;
  return n;
end; $$;

-- portal-only functions: never for anon
revoke all on function public.booking_board() from public, anon;
revoke all on function public.booking_eligible() from public, anon;
revoke all on function public.booking_request(uuid, boolean) from public, anon;
revoke all on function public.booking_cancel(uuid) from public, anon;
revoke all on function public.booking_admin_list() from public, anon;
revoke all on function public.booking_decide(uuid, boolean, text) from public, anon;
revoke all on function public.booking_admin_cancel(uuid, text) from public, anon;
revoke all on function public.booking_tier_() from public, anon;
grant execute on function public.booking_board(), public.booking_eligible(), public.booking_request(uuid, boolean),
  public.booking_cancel(uuid), public.booking_admin_list(), public.booking_decide(uuid, boolean, text),
  public.booking_admin_cancel(uuid, text), public.booking_tier_() to authenticated;

commit;
