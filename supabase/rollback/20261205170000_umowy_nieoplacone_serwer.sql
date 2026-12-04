-- Cofnięcie: supabase/migrations/20261205170000_umowy_nieoplacone_serwer.sql
-- Uwaga: po cofnięciu blokady i wypisania za nieopłacone umowy nie wykona nikt (aplikacja po tej zmianie
-- nie robi tego już w przeglądarce administratora) – cofać razem z poprzednią wersją aplikacji.
drop function if exists public.umowy_nieoplacone(text, timestamptz, bigint);
drop function if exists public.umowa_karnet(jsonb);
