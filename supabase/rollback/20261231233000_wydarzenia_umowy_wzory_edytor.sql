-- Cofnięcie: edytor wzorów umów obozów (20261231233000_wydarzenia_umowy_wzory_edytor.sql).
-- Usuwa funkcje edytora. Wzory dodane w aplikacji i kolumny zmieniono_at / zmienil zostają (dane, nie kod).
drop function if exists public.wydarzenie_umowa_wzor_usun(bigint);
drop function if exists public.wydarzenie_umowa_wzor_zapisz(bigint, text, text);
drop function if exists public.wydarzenie_umowa_wzor_podglad(text);
drop function if exists public.wydarzenie_umowy_wzory_lista();
drop function if exists public.wydarzenie_umowa_wzor_blad(text, text);
