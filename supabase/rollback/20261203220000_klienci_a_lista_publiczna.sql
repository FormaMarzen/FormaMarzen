-- Cofnięcie: supabase/migrations/20261203220000_klienci_a_lista_publiczna.sql
-- Strony bez tej funkcji wracają do dawnego pobierania listy klubowiczów (pełne profile).
drop function if exists public.klienci_lista(bigint[]);
drop function if exists public.klienci_urodziny_bez_roku(text);
drop function if exists public.klienci_autorzy_przepisow();
