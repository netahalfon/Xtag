-- 14 (07.12.2026, deep review before the first real event) — run with Tamuz's OK ("תתחיל עם כל ההמלצות").
-- One transaction: all or nothing. Same signatures → create or replace keeps every grant.
--
--  📋 event day
--   · a save writes ONLY the fields the page sends (a QR scan that came in meanwhile is never wiped)
--   · a team manager can't change their own hours (scans / planned hours; the office can fix)        [admins exempt]
--   · QR walk-in = waiting for the manager's decision (not "arrived" automatically)
--   · "סיימתי" only after "הגעתי", and not within 30 minutes of it (a wrong tap)
--   · lateness from the real date+time (a scan 12h+ late is late, not "early")
--   · Academy push: a person replaced/removed from the calendar AFTER a scan or a mark keeps their row
--     (it becomes "הוסר מהשיבוץ") instead of losing it; two unknown people without a phone are not "the same"
--   · the submit belongs to whoever started it (a second manager can't release it in the middle)
--  💰 money
--   · "already has a shift" = a shift of THIS event (two events on the same day → two shifts)
--   · shifts.approved_at + payroll month lock: a shift approved after its month's payroll was downloaded
--     goes to the month it was approved in (never lost); a paid shift can't be un-approved/deleted
--   · parking: re-saving an approved claim doesn't move it to another month (no double pay)
--  🏢 office: a worker added this month isn't reminded about last month
--  🚨 exceptions: "hours gap" without false alarms (no scan = planned; across midnight)
begin;

-- =====================================================================
-- 1. 📋 the marks: only the fields sent; own hours locked for a non-admin manager
-- =====================================================================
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
      note          = case when x ? 'note' then nullif(left(trim(coalesce(x->>'note', '')), 400), '') else r.note end,
      shift_created = case when x ? 'shift_created' then coalesce((x->>'shift_created')::boolean, false) else r.shift_created end
    where r.id = (x->>'id')::uuid and r.roster_id = p_roster;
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
    where r.id = (x->>'id')::uuid and r.roster_id = p_roster and r.worker_id is distinct from auth.uid();
  end loop;
end; $$;

-- =====================================================================
-- 2. 📤 the submit belongs to whoever started it
-- =====================================================================
alter table public.event_rosters add column if not exists claimed_by uuid;

create or replace function public.roster_claim(p_roster uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok uuid;
begin
  perform public.roster_can_(p_roster);
  update public.event_rosters set status = 'submitting', claimed_by = auth.uid(), updated_at = now()
   where id = p_roster and event_date <= public.il_now_()::date
     and (status = 'open' or (status = 'submitting' and updated_at < now() - interval '10 minutes'))
  returning id into ok;
  if ok is null then raise exception 'already submitted' using errcode = '23505'; end if;
  return public.roster_json_(p_roster);
end; $$;

create or replace function public.roster_release(p_roster uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.roster_can_(p_roster);
  update public.event_rosters set status = 'open', claimed_by = null, updated_at = now()
   where id = p_roster and status = 'submitting' and (claimed_by is null or claimed_by = auth.uid() or updated_at < now() - interval '10 minutes');
end; $$;

create or replace function public.roster_finish(p_roster uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text; ev text; d date; flagged int := 0; w record; why text;
begin
  perform public.roster_can_(p_roster);
  if not exists (select 1 from public.event_rosters where id = p_roster and status = 'submitting' and (claimed_by is null or claimed_by = auth.uid())) then
    raise exception 'not claimed' using errcode = '22023';
  end if;
  select coalesce(nullif(trim(u.full_name), ''), u.email) into me from public.users u where u.id = auth.uid();
  select e.event_name, e.event_date into ev, d from public.event_rosters e where e.id = p_roster;
  perform public.roster_apply_rows_(p_roster, p_rows);
  -- the rating is required for whoever came (except yourself); 1, 2 and 5 stars need a sentence
  if exists (select 1 from public.event_roster_rows x where x.roster_id = p_roster and x.attendance in ('arrived', 'late', 'early')
             and x.worker_id is distinct from auth.uid() and x.rating is null) then
    raise exception 'rating required' using errcode = '22023';
  end if;
  if exists (select 1 from public.event_roster_rows x where x.roster_id = p_roster and x.rating in (1, 2, 5) and coalesce(x.review, '') = '') then
    raise exception 'review required' using errcode = '22023';
  end if;
  for w in select x.worker_id, u.full_name, u.phone, x.attendance, x.review from public.event_roster_rows x join public.users u on u.id = x.worker_id
           where x.roster_id = p_roster and (x.attendance = 'no_show' or x.rating = 1) loop
    if not exists (select 1 from public.staff_blacklist b where b.worker_id = w.worker_id or (w.phone is not null and b.phone = w.phone)) then
      why := case when w.attendance = 'no_show'
        then 'לא הגיע/ה לאירוע ' || coalesce(ev, '') || ' ' || to_char(d, 'DD.MM.YY') || ': ' || coalesce(w.review, '') || ' (סומן אוטומטית)'
        else '⭐ נפל מהעמדה באירוע ' || coalesce(ev, '') || ' ' || to_char(d, 'DD.MM.YY') || ': ' || coalesce(w.review, '') end;
      insert into public.staff_blacklist (worker_id, full_name, phone, level, reason, added_by, added_by_name)
      values (w.worker_id, w.full_name, w.phone, 'check', left(why, 300), auth.uid(), 'אוטומטי: ' || coalesce(me, ''));
      flagged := flagged + 1;
    end if;
  end loop;
  update public.event_rosters set status = 'submitted', submitted_by = auth.uid(), submitted_by_name = me, submitted_at = now(), updated_at = now()
   where id = p_roster;
  return jsonb_build_object('flagged', flagged);
end; $$;

-- =====================================================================
-- 3. 💰 "already has a shift" = a shift of THIS event (name or location), not any shift that day
-- =====================================================================
create or replace function public.roster_json_(p_roster uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'quote', e.quote, 'event_name', e.event_name, 'event_date', e.event_date, 'location', e.location,
    'status', e.status, 'submitted_by_name', e.submitted_by_name, 'submitted_at', e.submitted_at,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'slot', x.slot, 'role_label', x.role_label, 'is_manager', x.is_manager, 'is_backup', x.is_backup,
        'planned_start', x.planned_start, 'planned_end', x.planned_end, 'full_name', coalesce(u.full_name, x.full_name),
        'phone', coalesce(u.phone, x.phone), 'worker_id', x.worker_id, 'employee_number', u.employee_number,
        'attendance', x.attendance, 'late_min', x.late_min, 'actual_start', x.actual_start, 'actual_end', x.actual_end, 'note', x.note,
        'rating', x.rating, 'review', x.review, 'is_extra', x.is_extra,
        'checkin_at', to_char(x.checkin_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'checkout_at', to_char(x.checkout_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
        'bl_level', (select b.level from public.staff_blacklist b where b.worker_id = x.worker_id limit 1),
        'has_shift', exists (select 1 from public.shifts s where s.worker_id = x.worker_id and s.shift_date = e.event_date
                             and coalesce(s.role, '') <> 'office' and s.status <> 'rejected'
                             and (lower(trim(coalesce(s.event_name, ''))) = lower(trim(coalesce(e.event_name, '')))
                                  or (coalesce(e.location, '') <> '' and lower(trim(coalesce(s.location, ''))) = lower(trim(e.location)))))
      ) order by x.is_extra, x.slot) from public.event_roster_rows x left join public.users u on u.id = x.worker_id where x.roster_id = e.id), '[]'::jsonb))
  from public.event_rosters e where e.id = p_roster
$$;

-- =====================================================================
-- 4. 📱 QR: walk-in waits for the manager · "סיימתי" only after "הגעתי" (30 min+) · lateness by the real date
-- =====================================================================
create or replace function public.roster_checkin(p_roster uuid, p_token text, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w bigint := floor(extract(epoch from now()) / 30); ok boolean := false; e record; x record; t text; grace int; me record; nslot int; late int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_kind not in ('in', 'out') then raise exception 'bad kind' using errcode = '22023'; end if;
  for i in 0..3 loop  -- up to ~2 minutes old
    if coalesce(p_token, '') = public.qr_token_(p_roster, w - i) then ok := true; end if;
  end loop;
  if not ok then raise exception 'qr expired' using errcode = '22023'; end if;
  select * into e from public.event_rosters where id = p_roster;
  if not found or e.status <> 'open' or e.event_date not between public.il_now_()::date - 1 and public.il_now_()::date then
    raise exception 'event closed' using errcode = '22023';
  end if;
  select id, full_name, phone into me from public.users where id = auth.uid();
  t := to_char(public.il_now_(), 'HH24:MI');
  select * into x from public.event_roster_rows where roster_id = p_roster and worker_id = auth.uid() order by is_extra limit 1;
  if not found then
    if p_kind = 'out' then raise exception 'no checkin' using errcode = '22023'; end if;
    -- two walk-ins at the same second: the slot is taken by a lock on the event row (no unique-slot clash)
    perform 1 from public.event_rosters where id = p_roster for update;
    if exists (select 1 from public.event_roster_rows where roster_id = p_roster and worker_id = auth.uid()) then
      return jsonb_build_object('ok', true, 'kind', 'in', 'time', t, 'event', e.event_name, 'again', true);
    end if;
    select greatest(coalesce(max(slot), 0), 999) + 1 into nslot from public.event_roster_rows where roster_id = p_roster;
    -- 07.12 review: not on the crew → the manager decides (came / not needed); a forwarded QR photo earns nothing by itself
    insert into public.event_roster_rows (roster_id, slot, role_label, full_name, phone, worker_id, is_extra, attendance, actual_start, checkin_at)
    values (p_roster, nslot, 'לא בשיבוץ', coalesce(me.full_name, ''), me.phone, auth.uid(), true, null, t, now());
    return jsonb_build_object('ok', true, 'kind', 'in', 'time', t, 'event', e.event_name, 'extra', true);
  end if;
  if p_kind = 'in' then
    if x.checkin_at is not null then
      return jsonb_build_object('ok', true, 'kind', 'in', 'time', to_char(x.checkin_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'event', e.event_name, 'again', true);
    end if;
    grace := coalesce((public.setting_('late_grace_min'))::int, 5);
    -- minutes from the planned start on the EVENT DATE (a scan 12h+ late is late; a start after midnight = the next day)
    late := 0;
    if public.hm_(x.planned_start) is not null then
      late := floor(extract(epoch from (public.il_now_() - (e.event_date + make_interval(mins => public.hm_(x.planned_start))))) / 60)::int;
      if late < -720 then late := late + 1440; end if;
    end if;
    -- 💰 Tamuz 07.12: pay starts at the planned start. An early scan is recorded (checkin_at) but pays from the planned hour
    update public.event_roster_rows set checkin_at = now(),
           actual_start = case when x.planned_start is not null and late < 0 then x.planned_start else t end,
           attendance = case when attendance in ('no_show', 'not_needed') or attendance is null
                             then case when late > grace then 'late' else 'arrived' end else attendance end,
           late_min = case when late > grace then late else late_min end
     where id = x.id;
    return jsonb_build_object('ok', true, 'kind', 'in', 'time', t, 'event', e.event_name, 'late', case when late > grace then late else 0 end);
  else
    -- 07.12 review: "סיימתי" only after a scanned "הגעתי", and not right after it (a wrong tap)
    if x.checkin_at is null then raise exception 'no checkin' using errcode = '22023'; end if;
    if now() - x.checkin_at < interval '30 minutes' then raise exception 'too soon' using errcode = '22023'; end if;
    update public.event_roster_rows set checkout_at = now(), actual_end = t,
           attendance = case when x.is_extra then attendance else coalesce(attendance, 'arrived') end  -- a walk-in stays the manager's call
     where id = x.id;
    return jsonb_build_object('ok', true, 'kind', 'out', 'time', t, 'event', e.event_name,
      'early', coalesce(((public.hm_(x.planned_end) - public.hm_(t) + 720) % 1440 + 1440) % 1440 - 720 > 15, false));
  end if;
end; $$;

-- =====================================================================
-- 5. 📋 Academy push: never lose a row that has a scan / a mark
-- =====================================================================
create or replace function public.academy_roster_push(p_key text, p_rosters jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb; x jsonb; rid uuid; st text; n_up int := 0; n_skip int := 0; ph text; wid uuid; nm text; slots int[]; cur record; same boolean; have boolean; nslot int; k record;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rosters, '[]'::jsonb)) loop
    if coalesce(r->>'src_event_id', '') = '' or coalesce(r->>'event_date', '') = '' then n_skip := n_skip + 1; continue; end if;
    if (r->>'event_date')::date < public.il_now_()::date - 14 or (r->>'event_date')::date > public.il_now_()::date + 1 then n_skip := n_skip + 1; continue; end if;
    -- an empty crew (a calendar read glitch) never empties an event
    if (case when jsonb_typeof(r->'rows') = 'array' then jsonb_array_length(r->'rows') = 0 else true end) then n_skip := n_skip + 1; continue; end if;
    select id, status into rid, st from public.event_rosters where src_event_id = r->>'src_event_id';
    if rid is not null and st <> 'open' then n_skip := n_skip + 1; continue; end if;
    if rid is null then
      insert into public.event_rosters (src_event_id, quote, event_name, event_date, location)
      values (r->>'src_event_id', nullif(r->>'quote', ''), left(coalesce(r->>'event_name', ''), 200), (r->>'event_date')::date, nullif(left(coalesce(r->>'location', ''), 200), ''))
      returning id into rid;
    else
      update public.event_rosters set quote = nullif(r->>'quote', ''), event_name = left(coalesce(r->>'event_name', ''), 200),
             event_date = (r->>'event_date')::date, location = nullif(left(coalesce(r->>'location', ''), 200), ''),
             pushed_at = now(), updated_at = now()
       where id = rid;
    end if;
    slots := '{}';
    for x in select * from jsonb_array_elements(r->'rows') loop
      ph := public.roster_phone_(x->>'phone');
      nm := trim(coalesce(x->>'name', ''));
      wid := null;
      if ph is not null then select u.id into wid from public.users u where u.phone = ph limit 1; end if;
      if wid is null and nm <> '' then
        select min(u.id::text)::uuid into wid from public.users u where lower(trim(u.full_name)) = lower(nm) having count(*) = 1;
      end if;
      slots := slots || (x->>'slot')::int;
      select * into cur from public.event_roster_rows where roster_id = rid and slot = (x->>'slot')::int and not is_extra;
      have := found;
      if have then
        same := case when wid is not null and cur.worker_id is not null then cur.worker_id = wid
                     else lower(trim(coalesce(cur.full_name, ''))) = lower(nm)
                          or (coalesce(cur.phone, '') <> '' and cur.phone = coalesce(ph, '')) end;
        if not same and (cur.checkin_at is not null or cur.attendance is not null or cur.rating is not null) then
          -- another person in this slot, but the previous one already scanned / was marked: their row stays (as "הוסר מהשיבוץ")
          select greatest(coalesce(max(slot), 0), 999) + 1 into nslot from public.event_roster_rows where roster_id = rid;
          update public.event_roster_rows set is_extra = true, slot = nslot, role_label = left('הוסר מהשיבוץ · ' || coalesce(role_label, ''), 40)
           where id = cur.id;
          have := false;
        end if;
      end if;
      if not have then
        insert into public.event_roster_rows (roster_id, slot, role_label, is_manager, is_backup, planned_start, planned_end, full_name, phone, worker_id)
        values (rid, (x->>'slot')::int, left(coalesce(x->>'role', ''), 40), coalesce((x->>'is_manager')::boolean, false),
                coalesce((x->>'is_backup')::boolean, false), nullif(x->>'start', ''), nullif(x->>'end', ''), left(nm, 80), ph, wid)
        on conflict (roster_id, slot) do nothing;
      elsif not same then
        -- another person in this slot, nothing marked yet: the row is the new person's
        update public.event_roster_rows set role_label = left(coalesce(x->>'role', ''), 40), is_manager = coalesce((x->>'is_manager')::boolean, false),
               is_backup = coalesce((x->>'is_backup')::boolean, false), planned_start = nullif(x->>'start', ''), planned_end = nullif(x->>'end', ''),
               full_name = left(nm, 80), phone = ph, worker_id = wid,
               attendance = null, late_min = null, actual_start = null, actual_end = null, note = null, rating = null, review = null,
               rated_by = null, rated_by_name = null, checkin_at = null, checkout_at = null
         where id = cur.id;
      else
        -- same person: only the plan; the marks stay
        update public.event_roster_rows set role_label = left(coalesce(x->>'role', ''), 40), is_manager = coalesce((x->>'is_manager')::boolean, false),
               is_backup = coalesce((x->>'is_backup')::boolean, false), planned_start = nullif(x->>'start', ''), planned_end = nullif(x->>'end', ''),
               full_name = left(nm, 80), phone = coalesce(ph, phone), worker_id = coalesce(worker_id, wid)
         where id = cur.id;
      end if;
    end loop;
    -- slots removed from the calendar: a row with a scan / a mark stays (as "הוסר מהשיבוץ"), the rest go; walk-ins stay
    for k in select id from public.event_roster_rows where roster_id = rid and not is_extra and not (slot = any (slots))
               and (checkin_at is not null or attendance is not null or rating is not null) loop
      select greatest(coalesce(max(slot), 0), 999) + 1 into nslot from public.event_roster_rows where roster_id = rid;
      update public.event_roster_rows set is_extra = true, slot = nslot, role_label = left('הוסר מהשיבוץ · ' || coalesce(role_label, ''), 40) where id = k.id;
    end loop;
    delete from public.event_roster_rows where roster_id = rid and not is_extra and not (slot = any (slots));
    -- a walk-in (or a moved person) who is now in the crew: everything goes to the crew row
    update public.event_roster_rows c set checkin_at = coalesce(c.checkin_at, e.checkin_at), checkout_at = coalesce(c.checkout_at, e.checkout_at),
           actual_start = coalesce(c.actual_start, e.actual_start), actual_end = coalesce(c.actual_end, e.actual_end),
           attendance = coalesce(c.attendance, e.attendance), late_min = coalesce(c.late_min, e.late_min),
           note = coalesce(c.note, e.note), rating = coalesce(c.rating, e.rating), review = coalesce(c.review, e.review),
           rated_by = coalesce(c.rated_by, e.rated_by), rated_by_name = coalesce(c.rated_by_name, e.rated_by_name)
      from public.event_roster_rows e
     where c.roster_id = rid and e.roster_id = rid and e.is_extra and not c.is_extra and c.worker_id = e.worker_id;
    delete from public.event_roster_rows e where e.roster_id = rid and e.is_extra
       and exists (select 1 from public.event_roster_rows c where c.roster_id = rid and not c.is_extra and c.worker_id = e.worker_id);
    n_up := n_up + 1;
  end loop;
  return jsonb_build_object('upserted', n_up, 'skipped', n_skip);
end; $$;

-- =====================================================================
-- 6. 💰 payroll: approved_at + month lock (a late approval is never lost, a paid shift is never paid twice)
-- =====================================================================
alter table public.shifts add column if not exists approved_at timestamptz;

create table if not exists public.payroll_locks (
  month          date primary key,          -- the 1st of the month
  locked_at      timestamptz not null default now(),
  locked_by      uuid,
  locked_by_name text
);
alter table public.payroll_locks enable row level security;
revoke all on table public.payroll_locks from anon, authenticated;

-- the payroll date of a shift: its own date, unless it was approved after that month's payroll was downloaded
create or replace function public.shift_eff_date_(p_date date, p_approved timestamptz)
returns date language sql stable security definer set search_path = public as $$
  select case when p_approved is not null and exists (select 1 from public.payroll_locks l
                    where l.month = date_trunc('month', p_date)::date and l.locked_at < p_approved)
              then (p_approved at time zone 'Asia/Jerusalem')::date else p_date end
$$;
revoke all on function public.shift_eff_date_(date, timestamptz) from public, anon, authenticated;

-- already inside a downloaded payroll?
create or replace function public.shift_paid_(p_date date, p_approved timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payroll_locks l
                 where l.month = date_trunc('month', public.shift_eff_date_(p_date, p_approved))::date
                   and (p_approved is null or l.locked_at >= p_approved))
$$;
revoke all on function public.shift_paid_(date, timestamptz) from public, anon, authenticated;

create or replace function public.shifts_approved_at_()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.approved_at := case when new.status = 'approved' then coalesce(new.approved_at, now()) else null end;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'approved' and public.shift_paid_(old.shift_date, old.approved_at) then
      raise exception 'paid month locked' using errcode = '22023';
    end if;
    return old;
  end if;
  if new.status = 'approved' and old.status is distinct from 'approved' then
    new.approved_at := now();
  elsif new.status = 'approved' then
    new.approved_at := old.approved_at;
  else
    if old.status = 'approved' and public.shift_paid_(old.shift_date, old.approved_at) then
      raise exception 'paid month locked' using errcode = '22023';
    end if;
    new.approved_at := null;
  end if;
  return new;
end; $$;
drop trigger if exists shifts_approved_at on public.shifts;
create trigger shifts_approved_at before insert or update or delete on public.shifts
  for each row execute function public.shifts_approved_at_();

-- admin: "download payroll" of a month that has ended = lock it (first download only)
create or replace function public.payroll_lock(p_month date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me text; l record;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if (m + interval '1 month')::date <= public.il_now_()::date then
    select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
    insert into public.payroll_locks (month, locked_by, locked_by_name) values (m, auth.uid(), me) on conflict (month) do nothing;
  end if;
  select * into l from public.payroll_locks where month = m;
  return case when l.month is null then null
              else jsonb_build_object('locked_at', to_char(l.locked_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY HH24:MI'), 'by', l.locked_by_name) end;
end; $$;
revoke all on function public.payroll_lock(date) from public, anon;
grant execute on function public.payroll_lock(date) to authenticated;

create or replace function public.payroll_lock_info(p_month date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l record;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into l from public.payroll_locks where month = date_trunc('month', p_month)::date;
  return case when l.month is null then null
              else jsonb_build_object('locked_at', to_char(l.locked_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY HH24:MI'), 'by', l.locked_by_name) end;
end; $$;
revoke all on function public.payroll_lock_info(date) from public, anon;
grant execute on function public.payroll_lock_info(date) to authenticated;

create or replace function public.payroll_report_v4(from_date date, to_date date)
returns table (full_name text, phone text, email text, id_number text, employee_number bigint, bank_account_number text, bank_name text,
               bank_branch_number text, amount_to_pay numeric, travel_sum numeric, parking_sum numeric, total_sum numeric, total_hours numeric, total_shifts bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden'; end if;
  return query
  with s as (
    select x.worker_id, sum(x.shift_pay_total) pay, sum(x.travel_amount) trav, sum(x.total_hours) hrs, count(*) n
    from public.shifts x
    where x.status = 'approved'
      and x.shift_date < to_date   -- a shift is never paid before its own date
      and public.shift_eff_date_(x.shift_date, x.approved_at) >= from_date and public.shift_eff_date_(x.shift_date, x.approved_at) < to_date
    group by x.worker_id
  ), p as (
    select c.worker_id, sum(c.amount) park
    from public.expense_claims c
    where (c.decided_at at time zone 'Asia/Jerusalem')::date >= from_date and (c.decided_at at time zone 'Asia/Jerusalem')::date < to_date
      and c.status = 'approved' group by c.worker_id
  )
  select u.full_name, u.phone, u.email, u.id_number, u.employee_number, u.bank_account_number, u.bank_name, u.bank_branch_number,
         coalesce(s.pay, 0) - coalesce(s.trav, 0),
         coalesce(s.trav, 0),
         coalesce(p.park, 0),
         coalesce(s.pay, 0) + coalesce(p.park, 0),
         coalesce(s.hrs, 0),
         coalesce(s.n, 0)
  from public.users u left join s on s.worker_id = u.id left join p on p.worker_id = u.id
  where s.worker_id is not null or p.worker_id is not null
  order by u.full_name;
end; $$;

-- 🅿️ re-saving doesn't move an approved claim to another month; a paid one can't be un-approved
create or replace function public.admin_expense_decide(p_id uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me text; c record;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status not in ('approved', 'rejected', 'pending') then raise exception 'bad status' using errcode = '22023'; end if;
  select * into c from public.expense_claims where id = p_id for update;
  if not found then return; end if;
  if c.status = 'approved' and p_status <> 'approved' and exists (select 1 from public.payroll_locks l
       where l.month = date_trunc('month', (c.decided_at at time zone 'Asia/Jerusalem')::date)::date and l.locked_at >= c.decided_at) then
    raise exception 'paid month locked' using errcode = '22023';
  end if;
  select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
  update public.expense_claims set status = p_status, admin_note = nullif(left(trim(coalesce(p_note, '')), 300), ''),
         decided_by_name = case when c.status is distinct from p_status then me else decided_by_name end,
         decided_at = case when c.status is distinct from p_status then now() else decided_at end
   where id = p_id;
end; $$;

-- =====================================================================
-- 7. 🏢 office: a worker added this month isn't reminded about last month
-- =====================================================================
alter table public.office_staff add column if not exists created_at timestamptz not null default now();

create or replace function public.academy_office_due(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare m date := (date_trunc('month', public.il_now_()::date) - interval '1 month')::date;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('full_name', u.full_name, 'email', u.email, 'month', to_char(m, 'MM/YYYY')) order by u.full_name)
    from public.office_staff o join public.users u on u.id = o.worker_id
    where o.active and coalesce(u.email, '') <> ''
      and (o.created_at at time zone 'Asia/Jerusalem')::date < date_trunc('month', public.il_now_()::date)::date
      and not exists (select 1 from public.shifts s where s.worker_id = o.worker_id and s.role = 'office' and s.shift_date = m and s.status <> 'rejected')), '[]'::jsonb);
end; $$;

-- =====================================================================
-- 8. 🚨 exceptions: "hours gap" — no scan = the planned hour; across midnight; + a team manager who changed their own hours
-- =====================================================================
create or replace function public.exceptions_(p_from date, p_to date)
returns table (kind text, sev int, title text, detail text, worker_id uuid, ref_date date)
language sql stable security definer set search_path = public as $$
  -- overlapping / double shifts
  select 'double', 3, 'משמרות חופפות', u.full_name || ' · ' || to_char(a.shift_date, 'DD.MM') || ' · ' || a.start_time::text || '-' || a.end_time::text || ' / ' || b.start_time::text || '-' || b.end_time::text,
         a.worker_id, a.shift_date
  from public.shifts a join public.shifts b on b.worker_id = a.worker_id and b.shift_date = a.shift_date and b.id > a.id
  join public.users u on u.id = a.worker_id
  where a.shift_date >= p_from and a.shift_date < p_to and a.role <> 'office' and b.role <> 'office' and a.status <> 'rejected' and b.status <> 'rejected' and (a.status = 'pending' or b.status = 'pending')
    and a.start_time < case when b.end_time <= b.start_time then '24:00'::time else b.end_time end
    and b.start_time < case when a.end_time <= a.start_time then '24:00'::time else a.end_time end
  union all
  select 'long', 2, 'משמרת ארוכה מ-12 שעות', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM') || ' · ' || s.total_hours || ' שעות', s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and s.role <> 'office' and s.total_hours > 12
  union all
  select 'no_rate', 3, 'משמרת בלי תעריף', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM'), s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and coalesce(s.hourly_rate, 0) = 0
  union all
  select 'no_101', 2, 'עובד/ת בלי טופס 101', u.full_name || ' · ' || count(*) || ' משמרות ממתינות', u.id, max(s.shift_date)
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and coalesce(u.form101_pdf_path, '') = ''
  group by u.id, u.full_name
  union all
  select 'pending', 1, 'משמרות שממתינות לאישור', count(*) || ' משמרות', null::uuid, min(s.shift_date)
  from public.shifts s where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending'
  having count(*) > 0
  union all
  select 'roster_open', 3, 'אירוע שלא נשלח למשכורות', e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), null::uuid, e.event_date
  from public.event_rosters e where e.status <> 'submitted' and e.event_date < public.il_now_()::date
  union all
  select 'hours_gap', 1, 'שעות בפועל רחוקות מהמתוכנן', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || x.planned_start || '-' || x.planned_end || ' → ' || coalesce(x.actual_start, x.planned_start) || '-' || coalesce(x.actual_end, x.planned_end),
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to and x.attendance in ('arrived', 'late', 'early')
    and public.hm_(x.planned_start) is not null and public.hm_(x.planned_end) is not null and not x.is_extra
    and (abs(((coalesce(public.hm_(x.actual_start), public.hm_(x.planned_start)) - public.hm_(x.planned_start) + 720) % 1440 + 1440) % 1440 - 720) > 60
      or abs(((coalesce(public.hm_(x.actual_end), public.hm_(x.planned_end)) - public.hm_(x.planned_end) + 720) % 1440 + 1440) % 1440 - 720) > 60)
  union all
  select 'walkin', 2, 'הגיע/ה בלי להיות בשיבוץ', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.is_extra and x.attendance in ('arrived', 'late', 'early') and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
  union all
  select 'mgr_unrated', 1, 'מנהל/ת צוות מחכה לדירוג שלך', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and x.is_manager and x.rating is null and x.attendance in ('arrived', 'late', 'early') and e.event_date >= public.il_now_()::date - 45
  union all
  select 'parking', 1, 'החזר חנייה מחכה לאישור', u.full_name || ' · ' || c.event_name || ' · ₪' || c.amount, c.worker_id, c.claim_date
  from public.expense_claims c join public.users u on u.id = c.worker_id where c.status = 'pending'
  union all
  select 'promo', 1, '🎖️ מועמד/ת למנהל צוות', p.full_name || ' · ' || p.fives || ' דירוגי ⭐5', p.worker_id, null::date
  from public.promo_candidates_() p
$$;

commit;
