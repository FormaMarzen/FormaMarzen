-- Cofnięcie W5 (20261231266000_wydarzenia_koszulka_wplata_nie_ginie.sql): usunięcie funkcji. Strona i serwer same wracają
-- do zapisu całej listy (gdy funkcji nie ma – kod PGRST202).
drop function if exists public.wydarzenie_koszulki_zapisz(bigint, jsonb, jsonb);
drop function if exists public.wydarzenie_koszulka_oplacona_online(bigint, bigint, text);
