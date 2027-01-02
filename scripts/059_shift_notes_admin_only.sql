-- 059 · 02.01.2027 (Tamuz): a worker can read his own shifts, and the notes on them (remarks about his work) came with the row.
-- No screen showed them, but they could be read directly. Now the column is closed; admins read it through admin_shift_notes() (058).
-- RUN ONLY AFTER 058 AND AFTER THE NEW PORTAL CODE IS LIVE: the old "all shifts" page reads every column and would come up empty.
-- A column added to shifts later needs its own: grant select (new_column) on public.shifts to authenticated;
begin;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns where table_schema = 'public' and table_name = 'shifts' and column_name <> 'notes';
  revoke select on public.shifts from public, anon, authenticated;
  execute format('grant select (%s) on public.shifts to authenticated', cols);
end $$;
commit;
-- undo: grant select on public.shifts to authenticated;
