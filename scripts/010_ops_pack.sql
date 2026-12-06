-- =====================================================================
-- XTAG Workforce — 🧰 חבילת ניהול (06.12.2026, תמוז). תנאי מוקדם: 05, 07.
--  0. תיקון: העדכון השעתי מהאקדמיה לא מוחק יותר סימונים/צ'ק-אין של אירוע פתוח (עדכון לפי משבצת)
--  2. 📱 צ'ק-אין / צ'ק-אאוט עם QR מתוך הפורטל (קוד מתחלף כל 30 שניות)
--  3. 🚨 בקרת חריגים (מסך משרד + סיכום יומי לאקדמיה)
--  4. 🅿️ החזר חנייה למנהלי צוות + צילום קבלה → אישור משרד → קובץ המשכורות
--  5. 🏢 שעות משרד: עובד/ת משרד מזין/ה שעות → משמרת "משרד" לפי שכר שעתי משרד → אישור → משכורות
--  6. 🎖️ מסלול קידום: X דירוגי ⭐5 → מועמד/ת למנהל צוות (X בהגדרות, ברירת מחדל 5)
--  7. 🏆 שובר/ת התורים של החודש (נתונים לאקדמיה)
--  8. 💬 משוב עובדים אנונימי על אירוע
--  +  ⭐ דירוג מנהל צוות ע"י admin אחרי ביקורת הלקוחה (בצירוף הביקורת)
-- אין גישה ישירה לטבלאות החדשות: רק דרך הפונקציות. בטוח להרצה חוזרת.
-- =====================================================================

-- ---------- helpers ----------
create or replace function public.il_now_()
returns timestamp language sql stable as $$ select now() at time zone 'Asia/Jerusalem' $$;

create or replace function public.is_role_(p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users u where u.id = auth.uid() and u.role = any (p_roles))
$$;

create or replace function public.hm_(t text)          -- 'HH:MM' → minutes
returns int language sql immutable as $$
  select case when coalesce(t, '') ~ '^\d{1,2}:\d{2}$' then split_part(t, ':', 1)::int * 60 + split_part(t, ':', 2)::int end
$$;

-- settings (admin) + secrets (never exposed)
create table if not exists public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.app_secrets  (key text primary key, value text not null);
alter table public.app_settings enable row level security;
alter table public.app_secrets  enable row level security;
revoke all on table public.app_settings, public.app_secrets from anon, authenticated;
insert into public.app_settings (key, value) values ('promo_min_fives', '5'::jsonb), ('late_grace_min', '5'::jsonb), ('parking_max', '150'::jsonb)
  on conflict (key) do nothing;
insert into public.app_secrets (key, value) values ('qr', encode(extensions.gen_random_bytes(32), 'hex')) on conflict (key) do nothing;

create or replace function public.setting_(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select value from public.app_settings where key = p_key
$$;

-- =====================================================================
-- 0 + 2. roster rows: check-in columns, walk-ins, client review
-- =====================================================================
alter table public.event_roster_rows add column if not exists checkin_at    timestamptz;
alter table public.event_roster_rows add column if not exists checkout_at   timestamptz;
alter table public.event_roster_rows add column if not exists is_extra      boolean not null default false; -- scanned in without being in the crew
alter table public.event_roster_rows add column if not exists client_review text;                        -- the client's words (manager rating by admin)

-- 0. the hourly push: update by slot, keep the marks (reset them only when the person in the slot changed)
create or replace function public.academy_roster_push(p_key text, p_rosters jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb; x jsonb; rid uuid; st text; n_up int := 0; n_skip int := 0; ph text; wid uuid; nm text; slots int[]; cur record;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rosters, '[]'::jsonb)) loop
    if coalesce(r->>'src_event_id', '') = '' or coalesce(r->>'event_date', '') = '' then n_skip := n_skip + 1; continue; end if;
    if (r->>'event_date')::date < current_date - 14 or (r->>'event_date')::date > current_date + 1 then n_skip := n_skip + 1; continue; end if;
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
      elsif (wid is not null and cur.worker_id is distinct from wid)
         or (wid is null and lower(trim(cur.full_name)) <> lower(nm) and coalesce(cur.phone, '') <> coalesce(ph, '')) then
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

-- rows → json (+ check-in, walk-in, client review)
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
        'has_shift', exists (select 1 from public.shifts s where s.worker_id = x.worker_id and s.shift_date = e.event_date)
      ) order by x.is_extra, x.slot) from public.event_roster_rows x left join public.users u on u.id = x.worker_id where x.roster_id = e.id), '[]'::jsonb))
  from public.event_rosters e where e.id = p_roster
$$;

-- =====================================================================
-- 2. 📱 QR
-- =====================================================================
create or replace function public.qr_token_(p_roster uuid, p_win bigint)
returns text language sql stable security definer set search_path = public, extensions as $$
  select substr(encode(extensions.hmac(p_roster::text || ':' || p_win::text, (select value from public.app_secrets where key = 'qr'), 'sha256'), 'hex'), 1, 20)
$$;

-- manager / admin of the event: the current code (the page asks again every ~25 s)
create or replace function public.roster_qr(p_roster uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w bigint := floor(extract(epoch from now()) / 30);
begin
  perform public.roster_can_(p_roster);
  if not exists (select 1 from public.event_rosters e where e.id = p_roster and e.status = 'open'
                 and e.event_date between public.il_now_()::date - 1 and public.il_now_()::date) then
    raise exception 'not today' using errcode = '22023';
  end if;
  return jsonb_build_object('t', public.qr_token_(p_roster, w), 'ttl', 30 - (extract(epoch from now())::bigint % 30));
end; $$;

-- any logged-in worker: "I'm here" / "I'm done". The worker comes from the login.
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
    late := public.hm_(t) - public.hm_(x.planned_start);
    update public.event_roster_rows set checkin_at = now(), actual_start = t,
           attendance = case when attendance in ('no_show', 'not_needed') or attendance is null
                             then case when late > grace then 'late' else 'arrived' end else attendance end,
           late_min = case when late > grace then late else null end
     where id = x.id;
    return jsonb_build_object('ok', true, 'kind', 'in', 'time', t, 'event', e.event_name, 'late', case when late > grace then late else 0 end);
  else
    update public.event_roster_rows set checkout_at = now(), actual_end = t,
           attendance = coalesce(attendance, 'arrived')
     where id = x.id;
    return jsonb_build_object('ok', true, 'kind', 'out', 'time', t, 'event', e.event_name,
      'early', case when public.hm_(x.planned_end) - public.hm_(t) > 15 then true else false end);
  end if;
end; $$;

-- =====================================================================
-- ⭐ admin rates a row after the event (team managers, after the client's review)
-- =====================================================================
create or replace function public.admin_rate_row(p_row uuid, p_rating int, p_review text, p_client_review text)
returns void language plpgsql security definer set search_path = public as $$
declare me text;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_rating not between 1 and 5 then raise exception 'bad rating' using errcode = '22023'; end if;
  if p_rating in (1, 2, 5) and coalesce(trim(p_review), '') = '' then raise exception 'review required' using errcode = '22023'; end if;
  select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
  update public.event_roster_rows x set rating = p_rating, review = nullif(left(trim(coalesce(p_review, '')), 400), ''),
         client_review = nullif(left(trim(coalesce(p_client_review, '')), 1000), ''), rated_by = auth.uid(), rated_by_name = me
   where x.id = p_row and x.attendance in ('arrived', 'late', 'early')
     and exists (select 1 from public.event_rosters e where e.id = x.roster_id and e.status = 'submitted');
  if not found then raise exception 'row not found' using errcode = '22023'; end if;
end; $$;

-- worker card (admin): + row id, manager flag, client review, promotion
create or replace function public.worker_history(p_worker uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb; fives int; need int := coalesce((public.setting_('promo_min_fives'))::int, 5);
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  select count(*) into fives from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id
   where x.worker_id = p_worker and e.status = 'submitted' and x.rating = 5;
  select jsonb_build_object(
    'score', (select to_jsonb(s) from public.worker_scores_() s where s.worker_id = p_worker),
    'fives', fives, 'promo_need', need,
    'promo', fives >= need and exists (select 1 from public.users u where u.id = p_worker and u.role = 'worker'),
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'row_id', x.id, 'event_name', e.event_name, 'event_date', e.event_date, 'role_label', x.role_label, 'is_manager', x.is_manager,
        'attendance', x.attendance, 'late_min', x.late_min, 'rating', x.rating, 'review', x.review, 'client_review', x.client_review,
        'actual_start', x.actual_start, 'actual_end', x.actual_end, 'note', x.note, 'rated_by_name', x.rated_by_name,
        'submitted_by_name', e.submitted_by_name
      ) order by e.event_date desc)
      from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id
      where x.worker_id = p_worker and e.status = 'submitted'), '[]'::jsonb)
  ) into out;
  return out;
end; $$;

-- =====================================================================
-- 5. 🏢 office staff
-- =====================================================================
create table if not exists public.office_staff (
  worker_id   uuid primary key references public.users(id) on delete cascade,
  hourly_rate numeric not null check (hourly_rate >= 0),
  active      boolean not null default true,
  updated_at  timestamptz not null default now()
);
alter table public.office_staff enable row level security;
revoke all on table public.office_staff from anon, authenticated;

alter table public.shifts drop constraint if exists shifts_role_check;
alter table public.shifts add constraint shifts_role_check check (role in ('worker', 'manager', 'office'));

-- same pay rules as event shifts (8h ×1, 9–10 ×1.25, 11+ ×1.5)
create or replace function public.shift_pay_(p_hours numeric, p_rate numeric)
returns numeric language sql immutable as $$
  select round(case when p_hours <= 8 then p_hours * p_rate
                    when p_hours <= 10 then p_hours * p_rate + (p_hours - 8) * p_rate * 0.25
                    else p_hours * p_rate + 2 * p_rate * 0.25 + (p_hours - 10) * p_rate * 0.5 end, 2)
$$;

create or replace function public.office_set(p_worker uuid, p_rate numeric)   -- p_rate null = not office staff
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_rate is null then delete from public.office_staff where worker_id = p_worker; return; end if;
  if p_rate < 0 or p_rate > 500 then raise exception 'bad rate' using errcode = '22023'; end if;
  insert into public.office_staff (worker_id, hourly_rate) values (p_worker, p_rate)
  on conflict (worker_id) do update set hourly_rate = excluded.hourly_rate, active = true, updated_at = now();
end; $$;

create or replace function public.office_get(p_worker uuid)   -- admin: the card; anyone: their own
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_worker is distinct from auth.uid() and not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select jsonb_build_object('rate', o.hourly_rate, 'active', o.active) from public.office_staff o where o.worker_id = p_worker and o.active);
end; $$;

-- the office worker enters a day; it becomes a pending shift ("משרד") the admin approves like any shift
create or replace function public.office_hours_add(p_date date, p_start text, p_end text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; s int := public.hm_(p_start); e int := public.hm_(p_end); h numeric; me text; sid uuid;
begin
  select * into o from public.office_staff where worker_id = auth.uid() and active;
  if not found then raise exception 'not office staff' using errcode = '42501'; end if;
  if p_date is null or p_date > public.il_now_()::date or p_date < public.il_now_()::date - 35 then raise exception 'bad date' using errcode = '22023'; end if;
  if s is null or e is null then raise exception 'bad hours' using errcode = '22023'; end if;
  if e <= s then e := e + 1440; end if;
  h := round((e - s) / 60.0, 2);
  if h > 16 then raise exception 'too long' using errcode = '22023'; end if;
  if exists (select 1 from public.shifts x where x.worker_id = auth.uid() and x.shift_date = p_date and x.role = 'office' and x.status <> 'rejected') then
    raise exception 'already entered' using errcode = '23505';
  end if;
  select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
  insert into public.shifts (shift_date, location, event_name, manager, worker_id, role, start_time, end_time, total_hours, hourly_rate,
                             wage_bonus, travel_amount, shift_pay_total, notes, status)
  values (p_date, 'משרד', 'שעות משרד', me, auth.uid(), 'office', p_start::time, p_end::time, h, o.hourly_rate,
          0, 0, public.shift_pay_(h, o.hourly_rate), nullif(left(trim(coalesce(p_note, '')), 300), ''), 'pending')
  returning id into sid;
  return jsonb_build_object('id', sid, 'hours', h, 'pay', public.shift_pay_(h, o.hourly_rate));
end; $$;

-- =====================================================================
-- 4. 🅿️ parking (team managers)
-- =====================================================================
create table if not exists public.expense_claims (
  id            uuid primary key default gen_random_uuid(),
  worker_id     uuid not null references public.users(id) on delete cascade,
  roster_id     uuid references public.event_rosters(id) on delete set null,
  event_name    text not null default '',
  claim_date    date not null,
  kind          text not null default 'parking' check (kind in ('parking')),
  amount        numeric not null check (amount > 0),
  receipt_path  text,
  note          text,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note    text,
  decided_by_name text,
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (worker_id, roster_id, kind)
);
alter table public.expense_claims enable row level security;
revoke all on table public.expense_claims from anon, authenticated;

-- receipts: private bucket, a manager uploads only into their own folder, admin reads
insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false) on conflict (id) do nothing;
drop policy if exists "receipts_insert_own" on storage.objects;
create policy "receipts_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text and public.is_role_(array['manager', 'admin']));
drop policy if exists "receipts_read" on storage.objects;
create policy "receipts_read" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_role_(array['admin'])));

-- the manager's events of the last 30 days that can get a parking claim
create or replace function public.parking_events()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['manager', 'admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('roster_id', e.id, 'event_name', e.event_name, 'event_date', e.event_date,
      'claim', (select jsonb_build_object('amount', c.amount, 'status', c.status, 'admin_note', c.admin_note)
                from public.expense_claims c where c.roster_id = e.id and c.worker_id = auth.uid() and c.kind = 'parking'))
      order by e.event_date desc)
    from public.event_rosters e
    where e.event_date between public.il_now_()::date - 30 and public.il_now_()::date
      and exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.worker_id = auth.uid() and x.is_manager)), '[]'::jsonb);
end; $$;

create or replace function public.parking_add(p_roster uuid, p_amount numeric, p_path text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare e record; mx numeric := coalesce((public.setting_('parking_max'))::numeric, 150);
begin
  if not public.is_role_(array['manager', 'admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into e from public.event_rosters where id = p_roster;
  if not found or not exists (select 1 from public.event_roster_rows x where x.roster_id = p_roster and x.worker_id = auth.uid() and x.is_manager) then
    raise exception 'not your event' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > mx then raise exception 'bad amount' using errcode = '22023'; end if;
  if coalesce(p_path, '') = '' or split_part(p_path, '/', 1) <> auth.uid()::text then raise exception 'receipt required' using errcode = '22023'; end if;
  insert into public.expense_claims (worker_id, roster_id, event_name, claim_date, amount, receipt_path, note)
  values (auth.uid(), p_roster, e.event_name, e.event_date, round(p_amount, 2), p_path, nullif(left(trim(coalesce(p_note, '')), 300), ''));
exception when unique_violation then raise exception 'already claimed' using errcode = '23505';
end; $$;

create or replace function public.admin_expenses(p_status text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'worker', u.full_name, 'employee_number', u.employee_number,
      'event_name', c.event_name, 'claim_date', c.claim_date, 'amount', c.amount, 'receipt_path', c.receipt_path, 'note', c.note,
      'status', c.status, 'admin_note', c.admin_note, 'decided_by_name', c.decided_by_name) order by c.claim_date desc)
    from public.expense_claims c join public.users u on u.id = c.worker_id
    where p_status is null or c.status = p_status), '[]'::jsonb);
end; $$;

create or replace function public.admin_expense_decide(p_id uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me text;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status not in ('approved', 'rejected', 'pending') then raise exception 'bad status' using errcode = '22023'; end if;
  select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
  update public.expense_claims set status = p_status, admin_note = nullif(left(trim(coalesce(p_note, '')), 300), ''),
         decided_by_name = me, decided_at = now() where id = p_id;
end; $$;

-- payroll v4 = v3 + approved parking (by the event date) inside the travel column, and on its own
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
    from public.expense_claims c where c.claim_date >= from_date and c.claim_date < to_date and c.status = 'approved' group by c.worker_id
  )
  select u.full_name, u.phone, u.email, u.id_number, u.employee_number, u.bank_account_number, u.bank_name, u.bank_branch_number,
         coalesce(s.pay, 0) - coalesce(s.trav, 0),
         coalesce(s.trav, 0) + coalesce(p.park, 0),
         coalesce(p.park, 0),
         coalesce(s.pay, 0) + coalesce(p.park, 0),
         coalesce(s.hrs, 0),
         coalesce(s.n, 0)
  from public.users u left join s on s.worker_id = u.id left join p on p.worker_id = u.id
  where s.worker_id is not null or p.worker_id is not null
  order by u.full_name;
end; $$;

-- =====================================================================
-- 6. 🎖️ promotion  +  7. 🏆 monthly star  (+ admin settings)
-- =====================================================================
create or replace function public.promo_candidates_()
returns table (worker_id uuid, full_name text, phone text, fives int)
language sql stable security definer set search_path = public as $$
  select u.id, u.full_name, u.phone, count(*)::int
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id join public.users u on u.id = x.worker_id
  where e.status = 'submitted' and x.rating = 5 and u.role = 'worker'
  group by u.id, u.full_name, u.phone
  having count(*) >= coalesce((public.setting_('promo_min_fives'))::int, 5)
$$;

create or replace function public.admin_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select jsonb_object_agg(key, value) from public.app_settings);
end; $$;

create or replace function public.admin_setting_set(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key not in ('promo_min_fives', 'late_grace_min', 'parking_max') or jsonb_typeof(p_value) <> 'number' then raise exception 'bad setting' using errcode = '22023'; end if;
  update public.app_settings set value = p_value, updated_at = now() where key = p_key;
end; $$;

create or replace function public.admin_promo_candidates()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(p) order by p.fives desc) from public.promo_candidates_() p), '[]'::jsonb);
end; $$;

-- Academy (key): new candidates for the alert + the monthly star
create or replace function public.academy_promo(p_key text)
returns table (worker_id uuid, full_name text, phone text, fives int)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select * from public.promo_candidates_();
end; $$;

create or replace function public.academy_month_star(p_key text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(z order by z.fives desc, z.avg desc, z.events desc) from (
    select u.full_name, u.phone, count(*) filter (where x.rating = 5)::int fives, round(avg(x.rating)::numeric, 2) avg, count(*)::int events,
           (select jsonb_agg(r.review) from (select y.review from public.event_roster_rows y join public.event_rosters f on f.id = y.roster_id
              where y.worker_id = u.id and f.status = 'submitted' and f.event_date >= p_from and f.event_date < p_to and y.rating = 5 and coalesce(y.review, '') <> ''
              order by f.event_date desc limit 3) r) quotes
    from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id join public.users u on u.id = x.worker_id
    where e.status = 'submitted' and e.event_date >= p_from and e.event_date < p_to and x.rating is not null and x.attendance <> 'no_show'
    group by u.id, u.full_name, u.phone
    having count(*) >= 3 and count(*) filter (where x.rating = 5) >= 1
    order by 3 desc, 4 desc, 5 desc limit 3) z), '[]'::jsonb);
end; $$;

-- =====================================================================
-- 8. 💬 worker feedback (anonymous: the answer is stored without the worker; "done" is stored apart)
-- =====================================================================
create table if not exists public.event_feedback (
  id         uuid primary key default gen_random_uuid(),
  roster_id  uuid not null references public.event_rosters(id) on delete cascade,
  score      smallint not null check (score between 1 and 5),
  note       text,
  created_on date not null default current_date
);
create table if not exists public.event_feedback_done (
  roster_id uuid not null references public.event_rosters(id) on delete cascade,
  worker_id uuid not null references public.users(id) on delete cascade,
  primary key (roster_id, worker_id)
);
alter table public.event_feedback enable row level security;
alter table public.event_feedback_done enable row level security;
revoke all on table public.event_feedback, public.event_feedback_done from anon, authenticated;

create or replace function public.feedback_pending()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('roster_id', e.id, 'event_name', e.event_name, 'event_date', e.event_date) order by e.event_date desc), '[]'::jsonb)
  from public.event_rosters e
  where e.status = 'submitted' and e.event_date >= public.il_now_()::date - 7
    and exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.worker_id = auth.uid() and x.attendance in ('arrived', 'late', 'early'))
    and not exists (select 1 from public.event_feedback_done d where d.roster_id = e.id and d.worker_id = auth.uid())
$$;

create or replace function public.feedback_give(p_roster uuid, p_score int, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_score not between 1 and 5 then raise exception 'bad score' using errcode = '22023'; end if;
  if not exists (select 1 from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id
                 where x.roster_id = p_roster and x.worker_id = auth.uid() and e.status = 'submitted' and x.attendance in ('arrived', 'late', 'early')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.event_feedback_done (roster_id, worker_id) values (p_roster, auth.uid());
  insert into public.event_feedback (roster_id, score, note) values (p_roster, p_score, nullif(left(trim(coalesce(p_note, '')), 400), ''));
exception when unique_violation then raise exception 'already answered' using errcode = '23505';
end; $$;

-- admin: only groups of 3+ answers per event and 5+ per team manager (anonymity)
create or replace function public.admin_feedback()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'events', coalesce((select jsonb_agg(z order by z.event_date desc) from (
        select e.event_name, e.event_date, count(*)::int n, round(avg(f.score)::numeric, 1) avg,
               (select jsonb_agg(g.note) from public.event_feedback g where g.roster_id = e.id and g.note is not null) notes,
               (select string_agg(distinct x.full_name, ', ') from public.event_roster_rows x where x.roster_id = e.id and x.is_manager) managers
        from public.event_feedback f join public.event_rosters e on e.id = f.roster_id
        group by e.id, e.event_name, e.event_date having count(*) >= 3) z), '[]'::jsonb),
    'managers', coalesce((select jsonb_agg(z order by z.avg) from (
        select coalesce(u.full_name, m.full_name) manager, count(*)::int n, round(avg(f.score)::numeric, 1) avg
        from public.event_feedback f join public.event_roster_rows m on m.roster_id = f.roster_id and m.is_manager left join public.users u on u.id = m.worker_id
        group by coalesce(u.full_name, m.full_name) having count(*) >= 5) z), '[]'::jsonb));
end; $$;

-- =====================================================================
-- 3. 🚨 exceptions
-- =====================================================================
create or replace function public.exceptions_(p_from date, p_to date)
returns table (kind text, sev int, title text, detail text, worker_id uuid, ref_date date)
language sql stable security definer set search_path = public as $$
  -- overlapping / double shifts
  select 'double', 3, 'משמרות חופפות', u.full_name || ' · ' || to_char(a.shift_date, 'DD.MM') || ' · ' || a.start_time::text || '-' || a.end_time::text || ' / ' || b.start_time::text || '-' || b.end_time::text,
         a.worker_id, a.shift_date
  from public.shifts a join public.shifts b on b.worker_id = a.worker_id and b.shift_date = a.shift_date and b.id > a.id
  join public.users u on u.id = a.worker_id
  where a.shift_date >= p_from and a.shift_date < p_to and a.status <> 'rejected' and b.status <> 'rejected'
    and a.start_time < case when b.end_time <= b.start_time then '24:00'::time else b.end_time end
    and b.start_time < case when a.end_time <= a.start_time then '24:00'::time else a.end_time end
  union all
  select 'long', 2, 'משמרת ארוכה מ-12 שעות', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM') || ' · ' || s.total_hours || ' שעות', s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status <> 'rejected' and s.total_hours > 12
  union all
  select 'no_rate', 3, 'משמרת בלי תעריף', u.full_name || ' · ' || to_char(s.shift_date, 'DD.MM'), s.worker_id, s.shift_date
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status <> 'rejected' and coalesce(s.hourly_rate, 0) = 0
  union all
  select 'no_101', 2, 'עובד/ת בלי טופס 101', u.full_name || ' · ' || count(*) || ' משמרות בחודש', u.id, max(s.shift_date)
  from public.shifts s join public.users u on u.id = s.worker_id
  where s.shift_date >= p_from and s.shift_date < p_to and s.status <> 'rejected' and coalesce(u.form101_pdf_path, '') = ''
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
  where e.status = 'submitted' and e.event_date >= p_from and e.event_date < p_to and x.attendance in ('arrived', 'late', 'early')
    and (abs(coalesce(public.hm_(x.actual_start), 0) - coalesce(public.hm_(x.planned_start), 0)) > 60
      or abs(coalesce(public.hm_(x.actual_end), 0) - coalesce(public.hm_(x.planned_end), 0)) > 60)
  union all
  select 'walkin', 2, 'הגיע/ה בלי להיות בשיבוץ', coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM'), x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.is_extra and e.event_date >= p_from and e.event_date < p_to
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

create or replace function public.admin_exceptions(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.sev desc, x.kind, x.ref_date) from public.exceptions_(p_from, p_to) x), '[]'::jsonb);
end; $$;

-- Academy (key): the daily digest (this month + last month)
create or replace function public.academy_exceptions(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare f date := date_trunc('month', public.il_now_()::date - 10)::date; t date := public.il_now_()::date + 1;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('title', z.title, 'n', z.n, 'sev', z.sev) order by z.sev desc, z.n desc)
    from (select x.title, max(x.sev) sev, count(*)::int n from public.exceptions_(f, t) x group by x.title) z), '[]'::jsonb);
end; $$;

-- =====================================================================
-- grants
-- =====================================================================
revoke all on function public.il_now_(), public.is_role_(text[]), public.hm_(text), public.setting_(text), public.qr_token_(uuid, bigint),
  public.shift_pay_(numeric, numeric), public.promo_candidates_(), public.exceptions_(date, date) from public, anon, authenticated;
grant execute on function public.il_now_(), public.is_role_(text[]), public.hm_(text), public.shift_pay_(numeric, numeric) to authenticated; -- used inside policies / pure
revoke all on function public.roster_qr(uuid), public.roster_checkin(uuid, text, text), public.admin_rate_row(uuid, int, text, text),
  public.office_set(uuid, numeric), public.office_get(uuid), public.office_hours_add(date, text, text, text),
  public.parking_events(), public.parking_add(uuid, numeric, text, text), public.admin_expenses(text), public.admin_expense_decide(uuid, text, text),
  public.payroll_report_v4(date, date), public.admin_settings(), public.admin_setting_set(text, jsonb), public.admin_promo_candidates(),
  public.feedback_pending(), public.feedback_give(uuid, int, text), public.admin_feedback(), public.admin_exceptions(date, date),
  public.academy_promo(text), public.academy_month_star(text, date, date), public.academy_exceptions(text) from public, anon;
grant execute on function public.roster_qr(uuid), public.roster_checkin(uuid, text, text), public.admin_rate_row(uuid, int, text, text),
  public.office_set(uuid, numeric), public.office_get(uuid), public.office_hours_add(date, text, text, text),
  public.parking_events(), public.parking_add(uuid, numeric, text, text), public.admin_expenses(text), public.admin_expense_decide(uuid, text, text),
  public.payroll_report_v4(date, date), public.admin_settings(), public.admin_setting_set(text, jsonb), public.admin_promo_candidates(),
  public.feedback_pending(), public.feedback_give(uuid, int, text), public.admin_feedback(), public.admin_exceptions(date, date) to authenticated;
grant execute on function public.academy_promo(text), public.academy_month_star(text, date, date), public.academy_exceptions(text) to anon, authenticated;
-- (academy_roster_push / roster_json_ / worker_history keep their grants from 05/07)
