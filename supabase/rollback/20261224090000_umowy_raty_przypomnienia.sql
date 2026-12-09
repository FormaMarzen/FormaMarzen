-- Cofnięcie: przypomnienie o racie umowy (migracja 20261224090000_umowy_raty_przypomnienia)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-raty-przypomnienia') where exists (select 1 from cron.job where jobname = 'umowy-raty-przypomnienia');
  end if;
end;
$cron$;
drop function if exists public.umowy_raty_przypomnij(boolean, timestamptz);
-- wpisy o ratach z dziennika (bez nich wraca poprzednia lista rodzajów)
delete from public.karnety_powiadomienia where rodzaj in ('rata_termin', 'rata_ostatni_dzien');
alter table public.karnety_powiadomienia drop constraint if exists karnety_powiadomienia_rodzaj_check;
alter table public.karnety_powiadomienia add constraint karnety_powiadomienia_rodzaj_check
  check (rodzaj in ('przed_koncem', 'ostatnie_wejscie', 'bufor', 'koniec'));
