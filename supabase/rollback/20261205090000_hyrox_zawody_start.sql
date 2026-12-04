-- Cofnięcie migracji 20261205090000_hyrox_zawody_start
select cron.unschedule('hyrox-zawody-start') where exists (select 1 from cron.job where jobname = 'hyrox-zawody-start');
drop function if exists public.hyrox_zawody_start_planuj();
drop function if exists public.hyrox_zawody_start_do_sprawdzenia(timestamptz);
alter table public.hyrox_zawody drop constraint if exists hyrox_zawody_start_komunikat_dlugosc;
alter table public.hyrox_zawody drop constraint if exists hyrox_zawody_start_kandydaci_lista;
alter table public.hyrox_zawody drop constraint if exists hyrox_zawody_start_lista_obiekt;
alter table public.hyrox_zawody drop column if exists start_komunikat;
alter table public.hyrox_zawody drop column if exists start_sprawdzono_at;
alter table public.hyrox_zawody drop column if exists start_kandydaci;
alter table public.hyrox_zawody drop column if exists start_lista;
