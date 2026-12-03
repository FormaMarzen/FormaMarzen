-- Cofnięcie: supabase/migrations/20261204090000_automaty_wykonanie.sql
-- Bez tych funkcji strona wraca do automatów w przeglądarkach (jak dotąd), a serwer – do samej obserwacji.
drop function if exists public.automat_po_wypisie(text, date, boolean);
drop function if exists public.automat_odwolaj(text, date, boolean, text);
drop function if exists public.automat_awansuj(text, date, bigint, boolean, text);
drop function if exists public.automat_zwolnij_krzeselko(text, date, bigint, text);
drop function if exists public.automat_blokada(text, date);
drop function if exists public.automat_uprawniony(text);
drop function if exists public.automat_zajecia(text, date);
drop function if exists public.automat_opis_dnia(date, integer);
drop function if exists public.automat_czas_trwania(text, text);
drop function if exists public.automat_zwroc_wejscie(bigint);
drop function if exists public.automat_karnet_ilosciowy(jsonb);
drop function if exists public.automaty_tryb();
drop table if exists public.automaty_ustawienia;
