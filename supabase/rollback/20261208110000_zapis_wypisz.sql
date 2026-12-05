-- Cofnięcie: supabase/migrations/20261208110000_zapis_wypisz.sql
-- Strona, gdy nie znajdzie funkcji, sama wraca do starego sposobu (usunięcie zapisu i zapis całej listy karnetów z telefonu).
drop function if exists public.zapis_wypisz(bigint, text[], bigint, boolean, integer, text, text);
