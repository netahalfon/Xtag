-- 029 · 19.12.2026 (Tamuz): "כל המשמרות" shows where each shift came from — "📋 הזנה מאירוע" (who sent it, when) or by hand.
-- event_rosters is closed to the browser (RLS, no grants), so the admin page reads the sent events through this one function.
create or replace function public.admin_shift_sources(p_from date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('d', e.event_date, 'n', e.event_name, 'by', e.submitted_by_name, 'at', e.submitted_at))
      from public.event_rosters e
     where e.status = 'submitted' and (p_from is null or e.event_date >= p_from)), '[]'::jsonb);
end; $$;
revoke all on function public.admin_shift_sources(date) from public, anon;
grant execute on function public.admin_shift_sources(date) to authenticated;
