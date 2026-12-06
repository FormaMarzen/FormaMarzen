-- Cofnięcie: HYROX – cel „Bieg”, historia biegów, dane cyklu
-- UWAGA: usuwa pobraną historię biegów i dane cyklu (da się je pobrać z Garmina ponownie).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule('hyrox-biegi') where exists (select 1 from cron.job where jobname = 'hyrox-biegi')$q$;
  end if;
end $$;
drop function if exists public.hyrox_biegi_planuj();
drop function if exists public.hyrox_biegi_do_pobrania(timestamptz);
drop function if exists public.hyrox_biegi_status(bigint);
drop function if exists public.hyrox_profil_dopisz(bigint, jsonb);
drop function if exists public.hyrox_cykl_zgoda(bigint, boolean);
drop trigger if exists hyrox_cykl_zgoda_straznik on public.hyrox_zawodnicy;
drop function if exists public.hyrox_cykl_zgoda_straznik();
drop table if exists public.hyrox_cykl;
drop table if exists public.hyrox_biegi;
alter table public.hyrox_garmin
  drop column if exists biegi_offset, drop column if exists biegi_historia_ok, drop column if exists biegi_gotowe,
  drop column if exists biegi_proba_at, drop column if exists biegi_pobrano_at, drop column if exists biegi_blad;
alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_cel_przygotowan_check;
alter table public.hyrox_zawodnicy
  drop column if exists cel_przygotowan, drop column if exists cykl_zgoda, drop column if exists cykl_zgoda_at;
