-- Cofnięcie migracji 20261231100000_wydarzenia_uczestnicy.sql
-- UWAGA: przed cofnięciem przywróć poprzednią wersję aplikacji (lista uczestników z pola wydarzenia.uczestnicy).
-- Stare pole wydarzenia.uczestnicy nie było zmieniane – wraca jako jedyna lista. Zmiany listy zrobione po wdrożeniu
-- (nowi uczestnicy, statusy) są tylko w tabeli wydarzenia_uczestnicy – przed jej usunięciem przepisz je do pola, np.:
--   update public.wydarzenia w set uczestnicy = coalesce((
--     select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', u.klient_id, 'imie', u.imie, 'nazwisko', u.nazwisko,
--            'email', u.email, 'status_platnosci', u.status_platnosci)) order by u.kolejnosc, u.id)
--       from public.wydarzenia_uczestnicy u where u.wydarzenie_id = w.id), '[]'::jsonb);
-- Funkcję wydarzenia_przypomnij_reszte przywróć z migracji 20261230090000_wydarzenia_przypomnienia_reszta.sql (punkt 2).

drop function if exists public.wydarzenie_uczestnicy_zapisz(bigint, jsonb);
drop function if exists public.wydarzenia_lista_uczestnikow();
drop table if exists public.wydarzenia_uczestnicy;
drop function if exists public.wydarzenia_uczestnicy_daty();
comment on column public.wydarzenia.uczestnicy is null;
