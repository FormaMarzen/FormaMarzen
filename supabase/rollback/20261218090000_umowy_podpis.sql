-- Cofnięcie: supabase/migrations/20261218090000_umowy_podpis.sql
-- UWAGA: usuwa umowy podpisane w aplikacji (z treścią i dowodem podpisu) – najpierw pobierz je (PDF / kopia tabeli).
drop function if exists public.umowa_anuluj(bigint);
drop function if exists public.umowa_podpisz(bigint, boolean, boolean, boolean, text);
drop function if exists public.umowa_podglad(bigint);
drop function if exists public.umowa_przygotuj(bigint, text, numeric, date, text, integer);
drop function if exists public.umowa_dane_uczestnika(bigint);
drop function if exists public.umowa_wypelnij(text, jsonb, numeric, date, timestamptz);
drop trigger if exists umowy_korekta_danych on public.dane_do_umowy;
drop function if exists public.umowy_korekta_danych();
drop table if exists public.umowy_korekty;
drop table if exists public.umowy;
drop table if exists public.umowy_wzory;
