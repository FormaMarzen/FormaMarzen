-- Cofnięcie: powiadomienia o końcu karnetu (migracja 20261223090000_karnety_powiadomienia)
-- Wyłącza harmonogram i usuwa funkcję. Dziennik wysłanych wiadomości (karnety_powiadomienia) zostaje –
-- usunąć go można osobno: drop table if exists public.karnety_powiadomienia;
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('karnety-powiadomienia') where exists (select 1 from cron.job where jobname = 'karnety-powiadomienia');
  end if;
end;
$cron$;
drop function if exists public.karnety_powiadomienia_wyslij(boolean, timestamptz);
