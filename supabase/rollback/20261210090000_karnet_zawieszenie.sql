-- Wycofanie etapu 3f (zawieszenie / odwieszenie karnetu przez bazę).
-- Strona sama wraca wtedy do starego zawieszania (brak funkcji w bazie). UWAGA: koniec zawieszeń po terminie robi
-- tylko serwer (strona już tego nie robi) – wycofując bazę, wycofaj też stronę (PR etapu 3f), inaczej zawieszenia
-- po terminie nie będą się kończyć.
do $c$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule('karnety-zawieszenia') where exists (select 1 from cron.job where jobname = 'karnety-zawieszenia')$q$;
  end if;
end
$c$;

drop function if exists public.karnet_zawieszenia_zakoncz(boolean);
drop function if exists public.karnet_odwies(text);
drop function if exists public.karnet_odwies_rdzen(bigint, text, boolean);
drop function if exists public.karnet_zawies(text, date, date);
drop function if exists public.karnet_lista_json(jsonb);
drop function if exists public.karnet_zawieszenie_dni_umowy(date, date);
drop function if exists public.karnet_zawieszenie_okres(date);
drop function if exists public.karnet_zawieszenie_umowa(jsonb);
