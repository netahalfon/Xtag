-- 044 (27.12.2026, Tamuz). Two independent parts, each can be run alone.
-- A. A person the office exempts from uploading documents: never blocked, never asked, never reminded.
-- B. A 101 or an ID card that was recognised but whose handwriting/number was not read counts at once ("pending") and the office checks it after.
--    A file that was NOT recognised still waits ("unverified").
-- Patches the live functions by an exact anchor; stops without changing anything if an anchor is not there. Safe to run twice.

-- ── A ────────────────────────────────────────────────────────────────────────
begin;
create table if not exists public.docs_exempt (
  user_id uuid primary key references public.users(id) on delete cascade,
  note text not null, created_at timestamptz not null default now());
alter table public.docs_exempt enable row level security;      -- no policies: only the functions read it
revoke all on public.docs_exempt from public, anon, authenticated;
do $do$
declare f text; a text;
begin
  f := pg_get_functiondef('public.docs_missing_(uuid,int)'::regprocedure);
  if position('docs_exempt' in f) = 0 then
    a := 'select released_soldier, tax_coord_need, tax_coord_year into u from public.users where id = p_uid;';
    if position(a in f) = 0 then raise exception 'anchor missing: docs_missing_'; end if;
    execute replace(f, a, 'if exists (select 1 from public.docs_exempt e where e.user_id = p_uid) then return m; end if;   -- 044' || chr(10) || '  ' || a);
  end if;
  f := pg_get_functiondef('public.docs_status()'::regprocedure);
  if position('docs_exempt' in f) = 0 then
    a := 'if y < ty and coalesce(';
    if position(a in f) = 0 then raise exception 'anchor missing: docs_status'; end if;
    execute replace(f, a, 'if y < ty and not exists (select 1 from public.docs_exempt e where e.user_id = uid) and coalesce(');
  end if;
end $do$;
-- the exempt people themselves are added by hand in the SQL editor, never in this public repository
-- must show: blocked = false, missing = {}
select u.full_name, public.docs_blocked_(u.id, '2027-01-05') as blocked, public.docs_must_(u.id, '2027-01-05') as missing
  from public.docs_exempt e join public.users u on u.id = e.user_id;
commit;

-- ── B ────────────────────────────────────────────────────────────────────────
begin;
do $do$
declare f text; a text;
begin
  f := pg_get_functiondef('public.docs_submit(text,int,text,boolean,text)'::regprocedure);
  if position('044' in f) = 0 then
    a := 'then ''approved'' else ''unverified'' end';
    if position(a in f) = 0 then raise exception 'anchor missing: docs_submit'; end if;
    execute replace(f, a, 'then ''approved'' when p_kind in (''form101'', ''id_card'') and coalesce(p_note, '''') ~ ''^(זוהה טופס 101|זוהתה תעודת זהות)'' then ''pending'' /* 044 */ else ''unverified'' end');
  end if;
end $do$;
commit;
