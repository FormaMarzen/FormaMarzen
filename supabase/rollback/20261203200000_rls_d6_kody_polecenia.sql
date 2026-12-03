-- Cofnięcie: supabase/migrations/20261203200000_rls_d6_kody_polecenia.sql
-- Przywraca stan sprzed zmiany (tabele bez RLS). Nowe funkcje zostają – strona radzi sobie z nimi i bez nich.

drop policy if exists "kody_rabatowe: tylko admin" on public.kody_rabatowe;
alter table public.kody_rabatowe disable row level security;

drop policy if exists "kody_rabatowe_uzycia: odczyt swoich" on public.kody_rabatowe_uzycia;
drop policy if exists "kody_rabatowe_uzycia: zapis tylko admin" on public.kody_rabatowe_uzycia;
alter table public.kody_rabatowe_uzycia disable row level security;

drop policy if exists "referrals: odczyt swoich" on public.referrals;
drop policy if exists "referrals: dodanie polecenia siebie" on public.referrals;
drop policy if exists "referrals: zmiana tylko admin" on public.referrals;
drop policy if exists "referrals: usuniecie tylko admin" on public.referrals;
alter table public.referrals disable row level security;
