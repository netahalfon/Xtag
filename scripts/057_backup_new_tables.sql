-- 057 · 31.12.2026: seven newer tables join the nightly backup (they were added after 043 and were not in the file).
--   academy_backup = the version of 043 + removed_users, bank_changes, docs_exempt, docs_office_log, docs_reminders, event_day_steps, event_day_pilot.
--   Left out on purpose: app_secrets and the password tables. Read only; no table and no permission changes.
--   Stops without changing anything if the live function backs up a table that is missing from this list. Safe to run twice.
begin;

do $$
declare gone text;
begin
  select string_agg(m[1], ', ') into gone
    from regexp_matches(substring(pg_get_functiondef('public.academy_backup(text)'::regprocedure) from 'array\[(.*?)\]'), '''([a-z0-9_]+)''', 'g') m
   where m[1] <> all (array['users', 'shifts', 'inquiries', 'staff_blacklist', 'event_rosters', 'event_roster_rows',
                            'worker_docs', 'expense_claims', 'event_feedback', 'event_feedback_done', 'booking_slots', 'booking_requests',
                            'booking_priority', 'payroll_locks', 'office_staff', 'retro_events', 'user_admin_notes', 'app_settings',
                            'event_debriefs', 'event_debrief_out', 'removed_users', 'bank_changes', 'docs_exempt', 'docs_office_log', 'docs_reminders',
                           'event_day_steps', 'event_day_pilot']);
  if gone is not null then raise exception 'the live backup has more tables: %', gone; end if;
end $$;

create or replace function public.academy_backup(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare t text; part jsonb; out jsonb := jsonb_build_object('at', now());
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  foreach t in array array['users', 'shifts', 'inquiries', 'staff_blacklist', 'event_rosters', 'event_roster_rows',
                           'worker_docs', 'expense_claims', 'event_feedback', 'event_feedback_done', 'booking_slots', 'booking_requests',
                           'booking_priority', 'payroll_locks', 'office_staff', 'retro_events', 'user_admin_notes', 'app_settings',
                           'event_debriefs', 'event_debrief_out', 'removed_users', 'bank_changes', 'docs_exempt', 'docs_office_log', 'docs_reminders',
                           'event_day_steps', 'event_day_pilot'] loop
    if to_regclass('public.' || t) is not null then
      execute format('select coalesce(jsonb_agg(x), ''[]''::jsonb) from public.%I x', t) into part;
      out := out || jsonb_build_object(t, part);
    end if;
  end loop;
  return out;
end; $$;

commit;
-- undo: run 043 again after taking the new names out of its check, or run only its "create or replace function" part
