-- Cofnięcie: przypomnienie o dopłacie reszty za wydarzenie (migracja 20261230090000_wydarzenia_przypomnienia_reszta)
-- Uwaga: po cofnięciu przypomnień nie wysyła nikt, dopóki aplikacja (zakładka Wydarzenia) nie wróci do poprzedniej wersji.
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('wydarzenia-przypomnienia-reszta') where exists (select 1 from cron.job where jobname = 'wydarzenia-przypomnienia-reszta');
  end if;
end;
$cron$;
drop function if exists public.wydarzenia_przypomnij_reszte(boolean, timestamptz);
delete from public.karnety_powiadomienia where rodzaj in ('wydarzenie_reszta_5', 'wydarzenie_reszta_2');
alter table public.karnety_powiadomienia drop constraint if exists karnety_powiadomienia_rodzaj_check;
alter table public.karnety_powiadomienia add constraint karnety_powiadomienia_rodzaj_check
  check (rodzaj in ('przed_koncem', 'ostatnie_wejscie', 'bufor', 'koniec', 'rata_termin', 'rata_ostatni_dzien'));
