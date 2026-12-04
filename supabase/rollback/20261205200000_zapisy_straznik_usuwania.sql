-- Cofnięcie 20261205200000_zapisy_straznik_usuwania.sql
drop trigger if exists zapisy_straznik_usuwania_trg on public.zapisy_zajec;
drop function if exists public.zapisy_straznik_usuwania();
drop function if exists public.zapisy_usuniecie_dozwolone(text, bigint, text);
