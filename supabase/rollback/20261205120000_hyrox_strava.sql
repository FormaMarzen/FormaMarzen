-- Cofnięcie: supabase/migrations/20261205120000_hyrox_strava.sql
-- Pobrane treningi ze Stravy (hyrox_aktywnosci, zrodlo_id 'strava_%') zostają; usuwa je osobno:
--   delete from public.hyrox_aktywnosci where zrodlo_id like 'strava\_%';
select cron.unschedule('hyrox-strava') where exists (select 1 from cron.job where jobname = 'hyrox-strava');
drop function if exists public.hyrox_strava_planuj();
drop function if exists public.hyrox_strava_do_pobrania(timestamptz);
drop function if exists public.hyrox_strava_status(bigint);
drop table if exists public.hyrox_strava;
