-- Cofnięcie: supabase/migrations/20261208090000_klienci_obserwacja_zmian.sql
-- (wyłącza zapisywanie w dzienniku; sam dziennik zostaje do przejrzenia – usuń go ostatnią linią, jeśli niepotrzebny)
drop trigger if exists klienci_obserwacja_trg on public.klienci;
drop function if exists public.klienci_obserwacja_trg();
drop function if exists public.klienci_obserwacja_zapisz(bigint, text, text, text[], jsonb, jsonb);
-- drop table if exists public.klienci_zmiany_obserwacja;
