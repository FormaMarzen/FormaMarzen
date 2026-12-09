-- Cofnięcie migracji 20261222090000_umowy_zakup (zakup nowej umowy 12M w zakładce Karnet)
--
-- 1. harmonogram i nowe funkcje
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-zakup-wygas') where exists (select 1 from cron.job where jobname = 'umowy-zakup-wygas');
  end if;
end;
$cron$;
drop function if exists public.umowy_zakup_wygas(boolean);
drop function if exists public.umowa_zakup_przygotuj(text);

-- 2. karnet_kup_rdzen – poprzednia wersja (zakup umowy bez podpisu): wkleić CAŁĄ funkcję
--    public.karnet_kup_rdzen(...) razem z jej „revoke” z pliku
--    supabase/migrations/20261209100000_karnet_autopay.sql (linie 15–375).
--
-- 3. Umowy zakupu w tabeli umowy (szczegoly ->> 'zakup' = 'tak') zostają jako dowód podpisu;
--    karnety kupione z umową zostają (pole „umowaId” w karnecie niczego nie zmienia w starej wersji).
