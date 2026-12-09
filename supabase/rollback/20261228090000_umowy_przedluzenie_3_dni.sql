-- Cofnięcie migracji 20261228090000_umowy_przedluzenie_3_dni: usuwa zadanie co godzinę i funkcję umowy_przedluzenie_wygas.
-- (przedłużenia wygaszone wcześniej nie wracają same – w razie potrzeby klub przygotowuje je ponownie)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-przedluzenie-wygas') where exists (select 1 from cron.job where jobname = 'umowy-przedluzenie-wygas');
  end if;
end;
$cron$;
drop function if exists public.umowy_przedluzenie_wygas(boolean, timestamptz);
