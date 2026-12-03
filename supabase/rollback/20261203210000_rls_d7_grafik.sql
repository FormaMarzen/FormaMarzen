-- Cofnięcie: supabase/migrations/20261203210000_rls_d7_grafik.sql
-- Przywraca stan sprzed zmiany (tabele bez RLS). Nowe funkcje zostają – strona radzi sobie z nimi i bez nich.

drop policy if exists "nadpisania_zajec: odczyt dla wszystkich" on public.nadpisania_zajec;
drop policy if exists "nadpisania_zajec: zapis tylko admin" on public.nadpisania_zajec;
alter table public.nadpisania_zajec disable row level security;

drop policy if exists "automatyczne_zapisy: tylko admin" on public.automatyczne_zapisy;
alter table public.automatyczne_zapisy disable row level security;
