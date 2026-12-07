-- 11 (07.12.2026, overnight review of the ops pack) — NOT RUN YET. Run after 10_תיקון_חצות.sql, with Tamuz's OK.
-- Same signatures → create or replace keeps every grant. One transaction: all or nothing.
--  #3 Academy hourly push: a row whose worker was empty and is now recognised = the SAME person → marks stay
--     (before: the QR check-in / marks were wiped). Dates by Israel time, not UTC.
--  #6 QR: late / early across midnight (23:50 → 00:05 = 15 late). A manager's late minutes are not erased by a scan.
--     Two walk-ins at the same moment no longer clash on the slot; a double tap doesn't make two rows.
--  #7 payroll: parking is paid in the month it was APPROVED (a claim approved after the export goes to next month,
--     instead of being lost in a month that was already paid).
--  ·  exceptions: "hours gap" only for crew rows that have planned hours (walk-ins have none → were false alarms).
--  ·  morning mail: really "from the start of last month", as the mail says.
--  ·  office: one office day per worker per date, enforced by the DB too (two quick clicks can't create two).
--  💰 Tamuz 07.12: early QR scan → paid from the planned start only (the real scan time stays visible).
--  🎖️ Tamuz 07.12: promotion candidate = at least 10 ratings of ⭐5 (was 5).
begin;

create or replace function public.academy_roster_push(p_key text, p_rosters jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb; x jsonb; rid uuid; st text; n_up int := 0; n_skip int := 0; ph text; wid uuid; nm text; slots int[]; cur record;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rosters, '[]'::jsonb)) loop
    if coalesce(r->>'src_event_id', '') = '' or coalesce(r->>'event_date', '') = '' then n_skip := n_skip + 1; continue; end if;
    if (r->>'event_date')::date < public.il_now_()::date - 14 or (r->>'event_date')::date > public.il_now_()::date + 1 then n_skip := n_skip + 1; continue; end if;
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
    for x in select * from jsonb_array_elements(coalesce(r->'rows', '[]'::jsonb)) loop
      ph := public.roster_phone_(x->>'phone');
      nm := trim(coalesce(x->>'name', ''));
      wid := null;
      if ph is not null then select u.id into wid from public.users u where u.phone = ph limit 1; end if;
      if wid is null and nm <> '' then
        select min(u.id::text)::uuid into wid from public.users u where lower(trim(u.full_name)) = lower(nm) having count(*) = 1;
      end if;
      slots := slots || (x->>'slot')::int;
      select * into cur from public.event_roster_rows where roster_id = rid and slot = (x->>'slot')::int and not is_extra;
      if not found then
        insert into public.event_roster_rows (roster_id, slot, role_label, is_manager, is_backup, planned_start, planned_end, full_name, phone, worker_id)
        values (rid, (x->>'slot')::int, left(coalesce(x->>'role', ''), 40), coalesce((x->>'is_manager')::boolean, false),
                coalesce((x->>'is_backup')::boolean, false), nullif(x->>'start', ''), nullif(x->>'end', ''), left(nm, 80), ph, wid)
        on conflict (roster_id, slot) do nothing;
      elsif (wid is not null and cur.worker_id is not null and cur.worker_id <> wid)
         or ((wid is null or cur.worker_id is null)
             and lower(trim(coalesce(cur.full_name, ''))) <> lower(nm) and coalesce(cur.phone, '') <> coalesce(ph, '')) then
        -- another person in this slot: new person, clean marks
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
    -- slots removed from the calendar go; walk-ins stay
    delete from public.event_roster_rows where roster_id = rid and not is_extra and not (slot = any (slots));
    -- a walk-in who is now in the crew: move the check-in to the crew row
    update public.event_roster_rows c set checkin_at = coalesce(c.checkin_at, e.checkin_at), checkout_at = coalesce(c.checkout_at, e.checkout_at),
           actual_start = coalesce(c.actual_start, e.actual_start), actual_end = coalesce(c.actual_end, e.actual_end),
           attendance = coalesce(c.attendance, e.attendance), late_min = coalesce(c.late_min, e.late_min)
      from public.event_roster_rows e
     where c.roster_id = rid and e.roster_id = rid and e.is_extra and not c.is_extra and c.worker_id = e.worker_id;
    delete from public.event_roster_rows e where e.roster_id = rid and e.is_extra
       and exists (select 1 from public.event_roster_rows c where c.roster_id = rid and not c.is_extra and c.worker_id = e.worker_id);
    n_up := n_up + 1;
  end loop;
  return jsonb_build_object('upserted', n_up, 'skipped', n_skip);
end; $$;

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
    insert into public.event_roster_rows (roster_id, slot, role_label, full_name, phone, worker_id, is_extra, attendance, actual_start, checkin_at)
    values (p_roster, nslot, 'לא בשיבוץ', coalesce(me.full_name, ''), me.phone, auth.uid(), true, 'arrived', t, now());
    return jsonb_build_object('ok', true, 'kind', 'in', 'time', t, 'event', e.event_name, 'extra', true);
  end if;
  if p_kind = 'in' then
    if x.checkin_at is not null then
      return jsonb_build_object('ok', true, 'kind', 'in', 'time', to_char(x.checkin_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'event', e.event_name, 'again', true);
    end if;
    grace := coalesce((public.setting_('late_grace_min'))::int, 5);
    -- minutes on a 24h clock, normalised to -720..+719 (a 23:50 start scanned at 00:05 = 15 late, not -1425)
    late := ((public.hm_(t) - public.hm_(x.planned_start) + 720) % 1440 + 1440) % 1440 - 720;
    -- 💰 Tamuz 07.12: pay starts at the planned start. An early scan is recorded (checkin_at) but pays from the planned hour
    update public.event_roster_rows set checkin_at = now(),
           actual_start = case when x.planned_start is not null and late < 0 then x.planned_start else t end,
           attendance = case when attendance in ('no_show', 'not_needed') or attendance is null
                             then case when late > grace then 'late' else 'arrived' end else attendance end,
           late_min = case when late > grace then late else late_min end
     where id = x.id;
    return jsonb_build_object('ok', true, 'kind', 'in', 'time', t, 'event', e.event_name, 'late', case when late > grace then late else 0 end);
  else
    update public.event_roster_rows set checkout_at = now(), actual_end = t,
           attendance = coalesce(attendance, 'arrived')
     where id = x.id;
    return jsonb_build_object('ok', true, 'kind', 'out', 'time', t, 'event', e.event_name,
      'early', coalesce(((public.hm_(x.planned_end) - public.hm_(t) + 720) % 1440 + 1440) % 1440 - 720 > 15, false));
  end if;
end; $$;

create or replace function public.payroll_report_v4(from_date date, to_date date)
returns table (full_name text, phone text, email text, id_number text, employee_number bigint, bank_account_number text, bank_name text,
               bank_branch_number text, amount_to_pay numeric, travel_sum numeric, parking_sum numeric, total_sum numeric, total_hours numeric, total_shifts bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden'; end if;
  return query
  with s as (
    select x.worker_id, sum(x.shift_pay_total) pay, sum(x.travel_amount) trav, sum(x.total_hours) hrs, count(*) n
    from public.shifts x where x.shift_date >= from_date and x.shift_date < to_date and x.status = 'approved' group by x.worker_id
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

create or replace function public.exceptions_(p_from date, p_to date)
returns table (kind text, sev int, title text, detail text, worker_id uuid, ref_date date)
language sql stable security definer set search_path = public as $$
  -- overlapping / double shifts
  select 'double', 3, 'משמרות חופפות', u.full_name || ' · ' || to_char(a.shift_date, 'DD.MM') || ' · ' || a.start_time::text || '-' || a.end_time::text || ' / ' || b.start_time::text || '-' || b.end_time::text,
         a.worker_id, a.shift_date
  from public.shifts a join public.shifts b on b.worker_id = a.worker_id and b.shift_date = a.shift_date and b.id > a.id
  join public.users u on u.id = a.worker_id
  where a.shift_date >= p_from and a.shift_date < p_to and a.status <> 'rejected' and b.status <> 'rejected' and (a.status = 'pending' or b.status = 'pending')
    and a.start_time < case when b.end_time <= b.start_time then '24:00'::time else b.end_time end
    and b.start_time < case when a.end_time <= a.start_time then '24:00'::time else a.end_time end
  union all
  select 'long', 2, 'משמרת ארוכה מ-12 שעות', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM') || ' · ' || s.total_hours || ' שעות', s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status = 'pending' and s.total_hours > 12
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
  select 'hours_gap', 1, 'שעות בפועל רחוקות מהמתוכנן', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || x.planned_start || '-' || x.planned_end || ' → ' || x.actual_start || '-' || x.actual_end,
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to and x.attendance in ('arrived', 'late', 'early')
    and x.planned_start is not null and x.planned_end is not null and not x.is_extra
    and (abs(coalesce(public.hm_(x.actual_start), 0) - coalesce(public.hm_(x.planned_start), 0)) > 60
      or abs(coalesce(public.hm_(x.actual_end), 0) - coalesce(public.hm_(x.planned_end), 0)) > 60)
  union all
  select 'walkin', 2, 'הגיע/ה בלי להיות בשיבוץ', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.is_extra and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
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

create or replace function public.academy_exceptions(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare f date := (date_trunc('month', public.il_now_()::date) - interval '1 month')::date; t date := public.il_now_()::date + 1;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('title', z.title, 'n', z.n, 'sev', z.sev) order by z.sev desc, z.n desc)
    from (select x.title, max(x.sev) sev, count(*)::int n from public.exceptions_(f, t) x group by x.title) z), '[]'::jsonb);
end; $$;

-- one office day per worker per date (the RPC already checks; this closes the double-click race)
create unique index if not exists shifts_office_one_per_day on public.shifts (worker_id, shift_date)
  where role = 'office' and status <> 'rejected';

-- 🎖️ promotion threshold: 10 × ⭐5 (Tamuz 07.12)
update public.app_settings set value = '10'::jsonb, updated_at = now() where key = 'promo_min_fives';

commit;
