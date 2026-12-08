-- 021 · 08.12.2026 (Tamuz): ratings, reviews and notes are for the office only.
--   1. After an event is sent, a team manager still saw it for 2 days with the stars/reviews/notes —
--      including the admin's rating of the manager himself. Now: a non-admin gets a sent event WITHOUT
--      rating / review / note / client_review / rated_by_name.
--   2. The admin's notes on a worker card lived in users.notes, inside the row the worker can read about himself.
--      → moved to public.user_admin_notes (admin only); users.notes is emptied.
begin;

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
    and (r = 'admin' or exists (select 1 from public.event_roster_rows x where x.roster_id = e.id and x.is_manager and x.worker_id = auth.uid()));
  return out;
end; $$;

create table if not exists public.user_admin_notes (
  user_id    uuid primary key references public.users(id) on delete cascade,
  notes      text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.user_admin_notes enable row level security;
drop policy if exists "admin notes: admin only" on public.user_admin_notes;
create policy "admin notes: admin only" on public.user_admin_notes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.user_admin_notes from anon;
grant select, insert, update, delete on public.user_admin_notes to authenticated;

insert into public.user_admin_notes (user_id, notes)
  select id, notes from public.users where coalesce(trim(notes), '') <> ''
  on conflict (user_id) do update set notes = excluded.notes, updated_at = now();
update public.users set notes = '' where coalesce(notes, '') <> '';

commit;
