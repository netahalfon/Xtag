-- =====================================================================
-- 032 · 20.12.2026 · follow-up to 031, from the review of the same day
--  1. Un-approve, delete and edits of an approved shift wait for a payroll download that is running at that
--     moment (shared lock), so a shift can't be un-approved after it was counted in the file.
--  2. An approved shift is stamped with the database time, never a time sent by the caller.
--  3. An approved shift can't be moved into a month that was already paid (it would vanish from every file).
--  4. payroll_lock alone (lock without a file) is no longer callable from the site; payroll_lock_report is.
--  5. An event closed as "entered by hand" (027) can't be sent by the team manager any more.
-- Safe to run twice. Rollback: run 031 (trigger), the grant at the end of 031 (payroll_lock), and 025 (roster_claim).
-- =====================================================================

create or replace function public.shifts_approved_at_()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'approved' then
      perform pg_advisory_xact_lock_shared(public.payroll_key_(new.shift_date));
      perform pg_advisory_xact_lock_shared(public.payroll_key_(public.il_now_()::date));
      new.approved_at := clock_timestamp();                      -- 032: never the caller's time
    else
      new.approved_at := null;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'approved' then
      perform pg_advisory_xact_lock_shared(public.payroll_key_(old.shift_date));   -- 032
      if public.shift_paid_(old.shift_date, old.approved_at) then
        raise exception 'paid month locked' using errcode = '22023';
      end if;
    end if;
    return old;
  end if;
  if new.status = 'approved' and old.status is distinct from 'approved' then
    perform pg_advisory_xact_lock_shared(public.payroll_key_(new.shift_date));
    perform pg_advisory_xact_lock_shared(public.payroll_key_(public.il_now_()::date));
    new.approved_at := clock_timestamp();
  elsif new.status = 'approved' then
    perform pg_advisory_xact_lock_shared(public.payroll_key_(old.shift_date));     -- 032
    new.approved_at := old.approved_at;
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
    -- 032: not paid yet, but moved into a month whose file was already made -> it would be in no file
    if new.shift_date is distinct from old.shift_date then
      perform pg_advisory_xact_lock_shared(public.payroll_key_(new.shift_date));
      if public.shift_paid_(new.shift_date, old.approved_at) then
        raise exception 'paid month locked' using errcode = '22023';
      end if;
    end if;
  else
    if old.status = 'approved' then
      perform pg_advisory_xact_lock_shared(public.payroll_key_(old.shift_date));   -- 032
      if public.shift_paid_(old.shift_date, old.approved_at) then
        raise exception 'paid month locked' using errcode = '22023';
      end if;
    end if;
    new.approved_at := null;
  end if;
  return new;
end; $$;
drop trigger if exists shifts_approved_at on public.shifts;
create trigger shifts_approved_at before insert or update or delete on public.shifts
  for each row execute function public.shifts_approved_at_();

-- 032: locking only happens together with the file
revoke execute on function public.payroll_lock(date) from authenticated;

-- 032: an event closed as "entered by hand" can't be claimed (same as 025, plus manual_closed_at)
create or replace function public.roster_claim(p_roster uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ok uuid;
begin
  perform public.roster_can_(p_roster);
  if exists (select 1 from public.event_rosters where id = p_roster and event_date < public.il_now_()::date - 14) then
    raise exception 'window closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.event_rosters where id = p_roster and manual_closed_at is not null) then
    raise exception 'manual closed' using errcode = '22023';
  end if;
  update public.event_rosters set status = 'submitting', claimed_by = auth.uid(), updated_at = now()
   where id = p_roster and event_date <= public.il_now_()::date and manual_closed_at is null
     and (status = 'open' or (status = 'submitting' and updated_at < now() - interval '10 minutes'))
  returning id into ok;
  if ok is null then raise exception 'already submitted' using errcode = '23505'; end if;
  return public.roster_json_(p_roster);
end; $$;
