-- Grafik: powód odwołania zajęć na kafelku („Odwołane – za mało chętnych 3/4” zamiast „Odwołane przez klub”).
-- Odwołania z powodu małej liczby osób zapisują wpis w booking_logs (CLASS_AUTO_CANCELLED / CLASS_AUTO_CANCELLED_ON_UNENROLL)
-- z liczbą zapisanych i wymaganym minimum. Ta funkcja zwraca tylko te liczby (bez nazwisk ani innych danych),
-- więc grafik może je pokazać każdemu, także gościom.
--   grafik_odwolania_powody() -> [{ "k": klucz zajęć, "z": zapisanych, "m": minimum }, …] z ostatnich 62 dni
-- Odwołanie ręczne przez administratora nie ma takiego wpisu – na kafelku zostaje „Odwołane przez klub”.
-- Cofnięcie: supabase/rollback/20261205190000_odwolania_powody.sql

create or replace function public.grafik_odwolania_powody()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('k', x.k, 'z', x.z, 'm', x.m)), '[]'::jsonb)
  from (
    select distinct on (b.payload ->> 'class_key')
           b.payload ->> 'class_key' as k,
           (b.payload ->> 'participants_count')::integer as z,
           (b.payload ->> 'min_required')::integer as m
      from public.booking_logs b
     where b.action_type in ('CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL')
       and b.created_at >= now() - interval '62 days'
       and jsonb_typeof(b.payload) = 'object'
       and coalesce(b.payload ->> 'class_key', '') ~ '^(j_)?[0-9]+_[0-9/-]+$'
       and coalesce(b.payload ->> 'participants_count', '') ~ '^[0-9]{1,4}$'
       and coalesce(b.payload ->> 'min_required', '') ~ '^[0-9]{1,4}$'
     order by b.payload ->> 'class_key', b.created_at desc
  ) x;
$$;
revoke all on function public.grafik_odwolania_powody() from public;
grant execute on function public.grafik_odwolania_powody() to anon, authenticated;
