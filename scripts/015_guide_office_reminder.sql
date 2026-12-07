-- 13 (07.12.2026): manager guide + office monthly reminder — run with Tamuz's OK.
begin;

-- 📖 the guide shows the live numbers (grace minutes, parking cap) to managers
create or replace function public.guide_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_role_(array['manager', 'admin']) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object('late_grace_min', public.setting_('late_grace_min'), 'parking_max', public.setting_('parking_max'));
end; $$;
revoke all on function public.guide_settings() from public, anon;
grant execute on function public.guide_settings() to authenticated;

-- 🏢 Academy (key): office staff who have NOT yet submitted last month → the reminder mail on the 1st / 3rd
create or replace function public.academy_office_due(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare m date := (date_trunc('month', public.il_now_()::date) - interval '1 month')::date;
begin
  if not public.academy_key_ok_(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('full_name', u.full_name, 'email', u.email, 'month', to_char(m, 'MM/YYYY')) order by u.full_name)
    from public.office_staff o join public.users u on u.id = o.worker_id
    where o.active and coalesce(u.email, '') <> ''
      and not exists (select 1 from public.shifts s where s.worker_id = o.worker_id and s.role = 'office' and s.shift_date = m and s.status <> 'rejected')), '[]'::jsonb);
end; $$;
revoke all on function public.academy_office_due(text) from public, anon;
grant execute on function public.academy_office_due(text) to anon, authenticated;

commit;
