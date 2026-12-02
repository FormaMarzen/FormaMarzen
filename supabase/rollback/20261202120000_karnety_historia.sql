-- Cofnięcie dziennika historii karnetów (wyłącza zapisywanie; dane dziennika zostają, chyba że odkomentujesz ostatnią linię).
drop trigger if exists karnety_historia_zmiany_trg on public.klienci;
drop function if exists public.karnety_historia_zapisz();
-- drop table if exists public.karnety_historia_zmiany;
