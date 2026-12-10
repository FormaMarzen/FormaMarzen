-- Cofnięcie: supabase/migrations/20261231110000_wydarzenia_cena_dnia.sql
-- Po cofnięciu strona (nowa wersja) pokaże ceny pul jak przed zmianą (bez ceny dziennej i liczników startu).
drop function if exists public.wydarzenia_ceny_dnia();
drop function if exists public.wydarzenie_cena_dnia(bigint, date);
drop trigger if exists wydarzenia_progi_wyprzedana on public.wydarzenia_progi_cenowe;
drop function if exists public.wydarzenia_progi_wyprzedana();
alter table public.wydarzenia_progi_cenowe drop column if exists wyprzedana_dnia;
