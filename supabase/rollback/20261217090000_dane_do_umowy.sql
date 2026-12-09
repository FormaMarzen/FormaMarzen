-- Cofnięcie: supabase/migrations/20261217090000_dane_do_umowy.sql
-- UWAGA: usuwa wpisane dane do umowy (PESEL, dowód, adres) wszystkich klubowiczów.
drop function if exists public.dane_do_umowy_usun(bigint);
drop function if exists public.dane_do_umowy_potwierdz(bigint, boolean);
drop function if exists public.dane_do_umowy_zapisz(bigint, text, text, text);
drop table if exists public.dane_do_umowy;
drop function if exists public.dowod_poprawny(text);
drop function if exists public.pesel_poprawny(text);
drop function if exists public.pesel_data_urodzenia(text);
