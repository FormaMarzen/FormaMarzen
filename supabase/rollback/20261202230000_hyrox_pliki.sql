-- Cofnięcie plików zawodników HYROX i powiadomień (UWAGA: usuwa listę plików; same pliki usuń w panelu Supabase, folder hyrox-pliki).
drop policy if exists "hyrox-pliki: admin" on storage.objects;
drop policy if exists "hyrox-pliki: zawodnik czyta swoje" on storage.objects;
drop policy if exists "hyrox-pliki: zawodnik dodaje swoje" on storage.objects;
drop trigger if exists hyrox_pliki_nowe_trg on public.hyrox_pliki;
drop trigger if exists hyrox_samopoczucie_nowe_trg on public.hyrox_samopoczucie;
drop function if exists public.hyrox_oznacz_nowe();
drop table if exists public.hyrox_pliki;
alter table public.hyrox_zawodnicy drop column if exists nowe_dane_at;
alter table public.hyrox_zawodnicy drop column if exists obejrzane_at;
