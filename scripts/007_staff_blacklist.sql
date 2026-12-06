-- =====================================================================
-- XTAG Workforce (xtagShifts) — ⛔ רשימה שחורה - צוות (06.12.2026, תמוז)
-- מקור אמת אחד לרשימה השחורה: הפורטל. האקדמיה קוראת ממנו (כמו רשימת העובדים).
-- הרשאות (החלטת תמוז):
--   • מנהל צוות: רואה מי ברשימה (בלי סיבה), יכול להוסיף רק ⚠️ "לבדוק" עם סיבה.
--   • admin: רואה הכל, מוסיף ⛔/⚠️, משנה רמה, ורק הוא מסיר.
--   • עובד: לא רואה כלום.
-- אין גישה ישירה לטבלה: רק דרך הפונקציות למטה (SECURITY DEFINER).
-- תנאי מוקדם: 01_תיקון_אבטחה_דחוף.sql (אחרת עובד יכול להפוך עצמו ל-admin).
-- בטוח להרצה חוזרת.
-- =====================================================================

create table if not exists public.staff_blacklist (
  id            uuid primary key default gen_random_uuid(),
  worker_id     uuid references public.users(id) on delete set null,
  full_name     text not null,
  phone         text,
  level         text not null default 'block' check (level in ('block', 'check')),
  reason        text not null default '',
  added_by      uuid references public.users(id) on delete set null,
  added_by_name text,
  added_at      timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists staff_blacklist_worker_uq on public.staff_blacklist (worker_id) where worker_id is not null;

alter table public.staff_blacklist enable row level security;   -- no policies = no direct access
revoke all on table public.staff_blacklist from anon, authenticated;

-- ---------- portal: who is on the list (manager / admin) ----------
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
    order by b.added_at;
end; $$;

-- ---------- portal: add / change (manager → 'check' only, new entries only; admin → anything) ----------
create or replace function public.blacklist_add(p_worker uuid, p_level text, p_reason text)
returns text
language plpgsql security definer set search_path = public as $$
declare r text; me text; lvl text; w_id uuid; w_name text; w_phone text; cur_id uuid;
begin
  select u.role, coalesce(nullif(trim(u.full_name), ''), u.email) into r, me from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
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

-- ---------- portal: remove (admin only) ----------
create or replace function public.blacklist_remove(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.staff_blacklist where id = p_id;
end; $$;

-- ---------- Academy (same key as academy_workers) ----------
create or replace function public.academy_key_ok_(p_key text)
returns boolean language sql immutable security definer set search_path = public, extensions as $$
  select p_key is not null and encode(extensions.digest(p_key, 'sha256'), 'hex') = '3f349a800e9730026544a3e1d62c004060f2f4d96aae00a467908bf90118f6ae'
$$;

create or replace function public.academy_blacklist(p_key text)
returns table (id uuid, worker_id uuid, full_name text, phone text, level text, reason text, employee_number text, added_by_name text, added_at timestamptz)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select b.id, b.worker_id, coalesce(u.full_name, b.full_name), coalesce(u.phone, b.phone), b.level, b.reason,
           u.employee_number::text, b.added_by_name, b.added_at
    from public.staff_blacklist b left join public.users u on u.id = b.worker_id
    order by b.added_at;
end; $$;

create or replace function public.academy_blacklist_add(p_key text, p_name text, p_phone text, p_level text, p_reason text, p_by text)
returns text
language plpgsql security definer set search_path = public, extensions as $$
declare ph text := nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), ''); w_id uuid; w_name text; w_phone text; cur_id uuid;
        lvl text := case when p_level in ('block', 'check') then p_level else 'block' end;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if ph like '972%' then ph := '0' || substr(ph, 4); end if;
  if ph is not null then select u.id, u.full_name, u.phone into w_id, w_name, w_phone from public.users u where u.phone = ph limit 1; end if;
  if ph is null and coalesce(trim(p_name), '') = '' then raise exception 'name or phone required' using errcode = '22023'; end if;
  select b.id into cur_id from public.staff_blacklist b
   where (w_id is not null and b.worker_id = w_id) or (ph is not null and b.phone = ph)
      or (ph is null and lower(trim(b.full_name)) = lower(trim(p_name))) limit 1;
  if cur_id is not null then raise exception 'already listed' using errcode = '23505'; end if;
  insert into public.staff_blacklist (worker_id, full_name, phone, level, reason, added_by_name)
  values (w_id, coalesce(w_name, trim(p_name)), coalesce(w_phone, ph), lvl, left(trim(coalesce(p_reason, '')), 300), left(coalesce(p_by, 'אקדמיה'), 80));
  return 'added';
end; $$;

create or replace function public.academy_blacklist_remove(p_key text, p_id uuid)
returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.staff_blacklist where id = p_id;
end; $$;

revoke all on function public.blacklist_marks(), public.blacklist_add(uuid, text, text), public.blacklist_remove(uuid),
  public.academy_key_ok_(text), public.academy_blacklist(text), public.academy_blacklist_add(text, text, text, text, text, text),
  public.academy_blacklist_remove(text, uuid) from public;
grant execute on function public.blacklist_marks(), public.blacklist_add(uuid, text, text), public.blacklist_remove(uuid) to authenticated;
grant execute on function public.academy_blacklist(text), public.academy_blacklist_add(text, text, text, text, text, text),
  public.academy_blacklist_remove(text, uuid) to anon, authenticated;

-- ---------- the 11 from Tamuz's PDF (06.12), all ⛔ ----------
insert into public.staff_blacklist (worker_id, full_name, phone, level, reason, added_by_name)
select u.id, coalesce(u.full_name, v.n), coalesce(u.phone, nullif(v.p, '')), 'block', v.r, 'תמוז (PDF 06.12)'
from (values
  ('תהילה היינריך', '0584147327', ''),
  ('רוני פוארטה',   '0543130132', ''),
  ('ענבר צפניה',    '0548080514', ''),
  ('לינוי יהודה',   '0524105878', ''),
  ('שון סנדרוביץ',  '0524599525', 'ב-PDF: "שון סנרוביץ" (אומת ע"י תמוז)'),
  ('אביה מילס',     '0534301028', 'ב-PDF: "אביה מיילס" (אומת ע"י תמוז)'),
  ('אלמוג לטיוי',   '', 'לא רשום/ה בפורטל'),
  ('שלומי בוכריס',  '', 'לא רשום בפורטל'),
  ('סופיה קיגל',    '', 'לא רשומה בפורטל'),
  ('שרון שחר',      '', 'לא רשום/ה בפורטל'),
  ('אפרת רינמן',    '', 'לא רשומה בפורטל')
) v(n, p, r)
left join public.users u on v.p <> '' and u.phone = v.p
where not exists (select 1 from public.staff_blacklist b where b.full_name = coalesce(u.full_name, v.n) or (v.p <> '' and b.phone = v.p));

-- בדיקה: אמור להחזיר 11
-- select count(*) from public.staff_blacklist;
-- ביטול מלא:
-- drop function if exists public.blacklist_marks(), public.blacklist_add(uuid,text,text), public.blacklist_remove(uuid),
--   public.academy_blacklist(text), public.academy_blacklist_add(text,text,text,text,text,text), public.academy_blacklist_remove(text,uuid), public.academy_key_ok_(text);
-- drop table if exists public.staff_blacklist;
