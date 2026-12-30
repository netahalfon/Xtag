-- =====================================================================
-- 049 · 30.12.2026 · the monthly office hours are entered automatically from the shift calendar (Tamuz)
-- The operations site reads the calendar on the last day of the month and calls these two functions with its key.
--  1. academy_office_month      reads: rate, what was already entered, and that month's shifts (to find overlaps)
--  2. academy_office_month_add  writes: ONE pending row per worker per month, dated the 1st, hours × rate, travel 0
-- Same row as office_month_add makes, so the worker cannot submit the month again and gets no reminder.
-- Nothing existing is changed. Safe to run twice. Rollback: drop both functions.
-- =====================================================================
begin;

create or replace function public.academy_office_month(p_key text, p_month date, p_nos text[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'no', u.employee_number::text, 'name', trim(u.full_name),
      'rate', (select o.hourly_rate from public.office_staff o where o.worker_id = u.id and o.active),
      'entered', (select sum(s.total_hours) from public.shifts s where s.worker_id = u.id and s.role = 'office' and s.status <> 'rejected'
                   and s.shift_date >= m and s.shift_date < (m + interval '1 month')::date),
      'shifts', coalesce((select jsonb_agg(jsonb_build_object('d', s.shift_date, 'a', left(s.start_time::text, 5), 'b', left(s.end_time::text, 5), 'e', left(s.event_name, 80))
                   order by s.shift_date, s.start_time)
                 from public.shifts s where s.worker_id = u.id and s.role <> 'office' and s.status <> 'rejected'
                   and s.shift_date >= m - 1 and s.shift_date <= (m + interval '1 month')::date), '[]'::jsonb)))
    from public.users u where u.employee_number::text = any(p_nos)), '[]'::jsonb);
end; $$;
revoke all on function public.academy_office_month(text, date, text[]) from public;
grant execute on function public.academy_office_month(text, date, text[]) to anon, authenticated;

-- p_items: [{no, first, hours, rate}]. rate is used only for someone without an office rate in the portal; without both = 50.
create or replace function public.academy_office_month_add(p_key text, p_month date, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; u record; m date := date_trunc('month', p_month)::date; cur date := date_trunc('month', public.il_now_()::date)::date;
        h numeric; r numeric; pay numeric; n int; st text; res jsonb := '[]'::jsonb;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_month is null or m not in (cur, (cur - interval '1 month')::date) then raise exception 'bad month' using errcode = '22023'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    h := round((x->>'hours')::numeric, 2); r := null; pay := null;
    select count(*) into n from public.users where employee_number::text = x->>'no';
    select id, trim(full_name) as full_name into u from public.users where employee_number::text = x->>'no' limit 1;
    if n <> 1 or split_part(u.full_name, ' ', 1) <> coalesce(x->>'first', '') then st := 'no_worker';
    elsif h is null or h <= 0 or h > 300 then st := 'bad_hours';
    else
      perform pg_advisory_xact_lock(hashtext('office_month' || u.id::text));
      r := coalesce((select o.hourly_rate from public.office_staff o where o.worker_id = u.id and o.active), (x->>'rate')::numeric, 50);
      pay := round(h * r, 2);
      if r <= 0 or r > 200 then st := 'bad_rate';
      elsif exists (select 1 from public.shifts s where s.worker_id = u.id and s.role = 'office' and s.status <> 'rejected'
                 and s.shift_date >= m and s.shift_date < (m + interval '1 month')::date) then st := 'exists';
      else
        begin
          insert into public.shifts (shift_date, location, event_name, manager, worker_id, role, start_time, end_time, total_hours, hourly_rate,
                                     wage_bonus, travel_amount, shift_pay_total, notes, status)
          values (m, 'משרד', 'שעות משרד · ' || to_char(m, 'MM/YYYY'), u.full_name, u.id, 'office', '00:00'::time, '00:00'::time, h, r, 0, 0, pay,
                  '🏢 סיכום חודשי ' || to_char(m, 'MM/YYYY') || ' · ' || trim_scale(h) || ' שעות × ' || trim_scale(r) || ' ₪ = ' || trim_scale(pay) || ' ₪ · הוזן אוטומטית מיומן המשמרות', 'pending');
          st := 'added';
        exception when unique_violation then st := 'exists';
        end;
      end if;
    end if;
    res := res || jsonb_build_object('no', x->>'no', 'status', st, 'hours', h, 'rate', r, 'pay', pay);
  end loop;
  return res;
end; $$;
revoke all on function public.academy_office_month_add(text, date, jsonb) from public;
grant execute on function public.academy_office_month_add(text, date, jsonb) to anon, authenticated;

commit;
