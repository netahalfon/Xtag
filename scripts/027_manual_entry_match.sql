-- 027 · 19.12.2026 (Tamuz): an event that was never sent from "📋 הזנה מאירוע" but whose crew was entered by hand
-- (other name, same people, same day) keeps showing as "אירוע שלא נשלח למשכורות" (e.g. עיריית הרצליה).
-- Now: the system looks for those hand-entered shifts and suggests closing the event. It never closes by itself:
-- the office presses "הוזן, לסגור" (or "להשאיר"), and can undo. Safe to run twice.
begin;

alter table public.event_rosters add column if not exists manual_closed_at timestamptz;
alter table public.event_rosters add column if not exists manual_closed_by uuid references public.users(id) on delete set null;
alter table public.event_rosters add column if not exists manual_closed_by_name text;
alter table public.event_rosters add column if not exists manual_keep_at timestamptz;

-- How many of the event's crew already have a (non-office, not rejected) shift on the event day, under any name.
-- likely = at least one, and at least half of the crew. names = the event names those shifts were entered under.
create or replace function public.roster_manual_match_(p_roster uuid)
returns table (crew int, matched int, likely boolean, names text)
language sql stable security definer set search_path = public as $$
  with e as (select r.event_date from public.event_rosters r where r.id = p_roster),
  c as (select distinct x.worker_id from public.event_roster_rows x
        where x.roster_id = p_roster and x.worker_id is not null
          and coalesce(x.mgr_change, '') <> 'removed' and coalesce(x.attendance, '') not in ('no_show', 'not_needed')),
  s as (select s.worker_id, s.event_name from public.shifts s join e on s.shift_date = e.event_date
        where s.worker_id in (select c.worker_id from c) and coalesce(s.role, '') <> 'office' and s.status <> 'rejected'),
  n as (select (select count(*) from c)::int crew, (select count(distinct s.worker_id) from s)::int matched)
  select n.crew, n.matched, n.matched >= 1 and n.matched * 2 >= n.crew,
         (select string_agg(distinct nullif(trim(s.event_name), ''), ' / ') from s)
  from n
$$;
revoke all on function public.roster_manual_match_(uuid) from public, anon, authenticated;

-- Office list: open past events where hand entry was found (and not marked "להשאיר"), plus the last closed ones (for undo).
create or replace function public.admin_manual_matches()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'open', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'event_name', e.event_name, 'event_date', e.event_date,
              'location', e.location, 'crew', m.crew, 'matched', m.matched, 'names', m.names) order by e.event_date)
            from public.event_rosters e cross join lateral public.roster_manual_match_(e.id) m
            where e.status <> 'submitted' and e.event_date < public.il_now_()::date and e.manual_closed_at is null
              and e.manual_keep_at is null and m.likely), '[]'::jsonb),
    'closed', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'event_name', e.event_name, 'event_date', e.event_date,
              'by', e.manual_closed_by_name, 'at', e.manual_closed_at) order by e.manual_closed_at desc)
            from (select * from public.event_rosters where manual_closed_at > now() - interval '30 days'
                  order by manual_closed_at desc limit 20) e), '[]'::jsonb));
end; $$;
revoke all on function public.admin_manual_matches() from public, anon;
grant execute on function public.admin_manual_matches() to authenticated;

-- close = "already entered by hand" (leaves the exceptions list and the managers' event list)
-- keep  = "not the same, keep it open" (stays as a normal open event, no more suggestion)
-- undo  = back to how it was
create or replace function public.roster_manual_mark(p_roster uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me record; st text;
begin
  select u.id, u.full_name into me from public.users u where u.id = auth.uid() and u.role = 'admin';
  if me.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select r.status into st from public.event_rosters r where r.id = p_roster for update;
  if st is null then raise exception 'not found'; end if;
  if st = 'submitted' and p_action <> 'undo' then raise exception 'already submitted'; end if;
  if p_action = 'close' then
    update public.event_rosters set manual_closed_at = now(), manual_closed_by = me.id, manual_closed_by_name = me.full_name, updated_at = now() where id = p_roster;
  elsif p_action = 'keep' then
    update public.event_rosters set manual_keep_at = now(), updated_at = now() where id = p_roster;
  elsif p_action = 'undo' then
    update public.event_rosters set manual_closed_at = null, manual_closed_by = null, manual_closed_by_name = null, manual_keep_at = null, updated_at = now() where id = p_roster;
  else raise exception 'bad action'; end if;
  return jsonb_build_object('ok', true);
end; $$;
revoke all on function public.roster_manual_mark(uuid, text) from public, anon;
grant execute on function public.roster_manual_mark(uuid, text) to authenticated;

-- the exceptions list (copy of 018) — only the roster_open part changed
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
  select case when m.likely then 'roster_manual' else 'roster_open' end,
         case when m.likely then 2 else 3 end,
         case when m.likely then 'אירוע שנראה שכבר הוזן ידנית (לאשר סגירה)' else 'אירוע שלא נשלח למשכורות' end,
         e.event_name || ' · ' || to_char(e.event_date, 'DD.MM')
           || case when m.likely then ' · ' || m.matched || ' מתוך ' || m.crew || ' עובדים כבר עם משמרת באותו יום' || coalesce(' («' || m.names || '»)', '') else '' end,
         null::uuid, e.event_date
  from public.event_rosters e
  left join lateral public.roster_manual_match_(e.id) m on e.manual_keep_at is null
  where e.status <> 'submitted' and e.event_date < public.il_now_()::date and e.manual_closed_at is null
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
  select 'crew_change', 1, 'שינוי צוות באירוע',
         coalesce(u.full_name, x.full_name) || ' · ' || case x.mgr_change when 'added' then '➕ נוסף/ה' when 'replaced' then '🔄 נכנס/ה' else '➖ הוסר/ה' end
           || coalesce(' (' || x.mgr_change_note || ')', '') || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM') || ' · ע״י ' || coalesce(x.mgr_change_by_name, ''),
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.mgr_change is not null and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
  union all
  select 'crew_sync', 2, 'שינוי צוות שלא עודכן ביומן',
         coalesce(u.full_name, x.full_name) || ' · ' || e.event_name || ' · ' || to_char(e.event_date, 'DD.MM') || ' · ' || coalesce(x.academy_sync_note, ''),
         x.worker_id, e.event_date
  from public.event_roster_rows x join public.event_rosters e on e.id = x.roster_id left join public.users u on u.id = x.worker_id
  where x.academy_sync = 'failed' and e.event_date >= greatest(p_from, public.il_now_()::date - 14) and e.event_date < p_to
  union all
  select 'parking', 1, 'החזר חנייה מחכה לאישור', u.full_name || ' · ' || c.event_name || ' · ₪' || c.amount, c.worker_id, c.claim_date
  from public.expense_claims c join public.users u on u.id = c.worker_id where c.status = 'pending'
  union all
  select 'promo', 1, '🎖️ מועמד/ת למנהל צוות', p.full_name || ' · ' || p.fives || ' דירוגי ⭐5', p.worker_id, null::date
  from public.promo_candidates_() p
$$;

-- the managers' event list (copy of 021) — hides events closed as entered by hand
create or replace function public.roster_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r text; out jsonb;
begin
  select u.role into r from public.users u where u.id = auth.uid();
  if r is null or r not in ('manager', 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(
           case when r = 'admin' or e.status <> 'submitted' then j
                else jsonb_set(j, '{rows}', coalesce((select jsonb_agg(x - array['rating', 'review', 'note', 'client_review', 'rated_by_name'])
                                                        from jsonb_array_elements(j->'rows') x), '[]'::jsonb)) end
           order by e.event_date desc, e.event_name), '[]'::jsonb) into out
  from public.event_rosters e
  cross join lateral (select public.roster_json_(e.id) as j) jj
  where e.event_date between public.il_now_()::date - 14 and public.il_now_()::date
    and (e.status <> 'submitted' or e.submitted_at > now() - interval '2 days')
    and e.manual_closed_at is null  -- 027: closed by the office as "already entered by hand"
    and (r = 'admin' or exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.is_manager and x.worker_id = auth.uid()));
  return out;
end; $$;

commit;
