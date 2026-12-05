-- Cofnięcie: supabase/migrations/20261208100000_karnet_zuzyj_wejscie.sql
-- Strona, gdy nie znajdzie funkcji, sama wraca do starego sposobu (zapis całej listy karnetów z telefonu).
drop function if exists public.karnet_zuzyj_wejscie(bigint, text, integer, text, text);
