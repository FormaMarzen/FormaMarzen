-- Cofnięcie zakładki HYROX (UWAGA: usuwa dane HYROX; pliki planów w magazynie trzeba usunąć osobno w panelu Supabase).
drop policy if exists "hyrox-plany: admin" on storage.objects;
drop policy if exists "hyrox-plany: zawodnik czyta swoje" on storage.objects;
drop table if exists public.hyrox_aktywnosci;
drop table if exists public.hyrox_profil;
drop table if exists public.hyrox_dane_dzienne;
drop table if exists public.hyrox_samopoczucie;
drop table if exists public.hyrox_plany;
drop table if exists public.hyrox_zawodnicy;
drop function if exists public.czy_moj_hyrox_plik(text);
drop function if exists public.czy_moj_hyrox(bigint);
