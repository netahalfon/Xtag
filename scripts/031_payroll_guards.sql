-- =====================================================================
-- 031 · 20.12.2026 · payroll guards (worker-portal notes 2 + 3)
--  2. A shift inside a paid (downloaded) month can't change its pay: worker, date, times, hours, rate, bonus,
--     travel or total. Name, place, notes and role still change. A fix goes in as a new shift next month.
--  3. Locking a month and building its payroll file happen in ONE call (payroll_lock_report). An approval that
--     runs at the same moment waits for it, then gets a time after the lock, so it goes to next month's file
--     and is never "paid" without being in a file.
-- Safe to run twice. Rollback: run the 016 versions of shifts_approved_at_ and payroll_lock again, and
-- drop function public.payroll_lock_report(date).
-- =====================================================================

create or replace function public.payroll_key_(p_month date)
returns bigint language sql immutable as $$
  select hashtextextended('xtag-payroll:' || to_char(date_trunc('month', p_month), 'YYYY-MM'), 0)
$$;
revoke all on function public.payroll_key_(date) from public, anon, authenticated;

create or replace function public.shifts_approved_at_()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'approved' then
      perform pg_advisory_xact_lock_shared(public.payroll_key_(new.shift_date));
      perform pg_advisory_xact_lock_shared(public.payroll_key_(public.il_now_()::date));
      new.approved_at := coalesce(new.approved_at, clock_timestamp());
    else
      new.approved_at := null;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'approved' and public.shift_paid_(old.shift_date, old.approved_at) then
      raise exception 'paid month locked' using errcode = '22023';
    end if;
    return old;
  end if;
  if new.status = 'approved' and old.status is distinct from 'approved' then
    perform pg_advisory_xact_lock_shared(public.payroll_key_(new.shift_date));
    perform pg_advisory_xact_lock_shared(public.payroll_key_(public.il_now_()::date));
    new.approved_at := clock_timestamp();
  elsif new.status = 'approved' then
    new.approved_at := old.approved_at;
    -- 031: a paid shift keeps its pay
    if public.shift_paid_(old.shift_date, old.approved_at) and (
         new.worker_id      is distinct from old.worker_id
      or new.shift_date     is distinct from old.shift_date
      or new.start_time     is distinct from old.start_time
      or new.end_time       is distinct from old.end_time
      or new.total_hours    is distinct from old.total_hours
      or new.hourly_rate    is distinct from old.hourly_rate
      or new.wage_bonus     is distinct from old.wage_bonus
      or new.travel_amount  is distinct from old.travel_amount
      or new.shift_pay_total is distinct from old.shift_pay_total) then
      raise exception 'paid month locked' using errcode = '22023';
    end if;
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

create or replace function public.payroll_lock(p_month date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me text; l record;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  if (m + interval '1 month')::date <= public.il_now_()::date then
    perform pg_advisory_xact_lock(public.payroll_key_(m));   -- 031: waits for approvals already running
    select coalesce(nullif(trim(full_name), ''), email) into me from public.users where id = auth.uid();
    insert into public.payroll_locks (month, locked_at, locked_by, locked_by_name)
      values (m, clock_timestamp(), auth.uid(), me) on conflict (month) do nothing;
  end if;
  select * into l from public.payroll_locks where month = m;
  return case when l.month is null then null
              else jsonb_build_object('locked_at', to_char(l.locked_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY HH24:MI'), 'by', l.locked_by_name) end;
end; $$;
revoke all on function public.payroll_lock(date) from public, anon;
grant execute on function public.payroll_lock(date) to authenticated;

-- 031: lock (if the month ended) and build the file in the same call
create or replace function public.payroll_lock_report(p_month date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; lk jsonb; rws jsonb;
begin
  if not public.is_role_(array['admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  lk := public.payroll_lock(m);
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into rws
    from public.payroll_report_v4(m, (m + interval '1 month')::date) r;
  return jsonb_build_object('lock', lk, 'rows', rws);
end; $$;
revoke all on function public.payroll_lock_report(date) from public, anon;
grant execute on function public.payroll_lock_report(date) to authenticated;
