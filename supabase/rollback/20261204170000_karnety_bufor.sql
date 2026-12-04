-- Cofnięcie migracji 20261204170000_karnety_bufor (dane karnetów zmienione przez funkcję zostają – patrz karnety_bufor_dziennik)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule('karnety-bufor') where exists (select 1 from cron.job where jobname = 'karnety-bufor')$q$;
  end if;
end $$;
drop function if exists public.karnety_bufor_przelicz(boolean);
drop function if exists public.karnet_data(text);
drop function if exists public.karnet_dni_dlugosci(text);
drop function if exists public.karnet_data_zajec(text, date);
drop table if exists public.karnety_bufor_dziennik;
