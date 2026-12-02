-- Cofnięcie HYROX etap 2 (Garmin): wyłącza harmonogram i usuwa połączenia (zawodnicy będą musieli połączyć się ponownie).
select cron.unschedule('hyrox-garmin') where exists (select 1 from cron.job where jobname = 'hyrox-garmin');
drop function if exists public.hyrox_garmin_planuj();
drop function if exists public.hyrox_garmin_do_pobrania(timestamptz);
drop function if exists public.hyrox_garmin_status(bigint);
drop table if exists public.hyrox_garmin_mfa;
drop table if exists public.hyrox_garmin;
alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_harmonogram_check;
alter table public.hyrox_zawodnicy drop column if exists harmonogram;
