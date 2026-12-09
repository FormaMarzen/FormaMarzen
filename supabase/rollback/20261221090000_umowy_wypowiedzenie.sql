-- Cofnięcie: supabase/migrations/20261221090000_umowy_wypowiedzenie.sql
-- 1) usuń nowe funkcje; 2) przywróć poprzednie wersje umowy_koniec_usun i karnet_zawies – wgraj ponownie
--    CAŁE pliki: supabase/migrations/20261220090000_umowy_koniec_bez_przedluzenia.sql
--    (po wcześniejszym: drop function if exists public.umowy_koniec_usun(boolean, date, bigint);)
--    oraz z supabase/migrations/20261210090000_karnet_zawieszenie.sql samą funkcję karnet_zawies (z uprawnieniami).
-- Uwaga: karnety z polem „wypowiedzenie” mają skróconą liczbę rat i bonusClaimed = true – po cofnięciu trzeba je
-- poprawić ręcznie (tabela umowy_wypowiedzenia: rata_przed, szczegoly). Tabela zostaje jako dowód
-- (usunięcie: drop table public.umowy_wypowiedzenia;).

drop function if exists public.umowa_wypowiedzenie_cofnij(bigint);
drop function if exists public.umowa_wypowiedz(text, text, boolean, text, bigint, text);
drop function if exists public.umowa_wypowiedzenie_stan(bigint);
drop function if exists public.umowa_wypowiedzenie_plan(jsonb, text, date);
