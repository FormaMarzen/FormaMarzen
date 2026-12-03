-- Cofnięcie: supabase/migrations/20261203180000_rls_d4_redukcja.sql
-- Przywraca stan sprzed zmiany (tabele bez RLS, funkcja przeliczania dostępna jak wcześniej).
-- Nowe funkcje redukcja_aktualizuj_statusy i redukcja_wyniki zostają – strona radzi sobie z nimi i bez nich.

drop policy if exists "klub_redukcja_edycje: odczyt dla wszystkich" on public.klub_redukcja_edycje;
drop policy if exists "klub_redukcja_edycje: zapis tylko admin" on public.klub_redukcja_edycje;
alter table public.klub_redukcja_edycje disable row level security;

drop policy if exists "klub_redukcja_uczestnicy: odczyt dla zalogowanych" on public.klub_redukcja_uczestnicy;
drop policy if exists "klub_redukcja_uczestnicy: zapis siebie" on public.klub_redukcja_uczestnicy;
drop policy if exists "klub_redukcja_uczestnicy: zmiana swojego" on public.klub_redukcja_uczestnicy;
drop policy if exists "klub_redukcja_uczestnicy: usuniecie tylko admin" on public.klub_redukcja_uczestnicy;
alter table public.klub_redukcja_uczestnicy disable row level security;

drop policy if exists "klub_redukcja_pomiary: odczyt swoich i udostepnionych" on public.klub_redukcja_pomiary;
drop policy if exists "klub_redukcja_pomiary: zapis tylko admin" on public.klub_redukcja_pomiary;
alter table public.klub_redukcja_pomiary disable row level security;

drop trigger if exists trg_redukcja_uczestnicy_ochrona on public.klub_redukcja_uczestnicy;
drop function if exists public.redukcja_uczestnicy_ochrona();

alter function public.fn_przelicz_wynik_redukcji(bigint, bigint) reset search_path;
grant execute on function public.fn_przelicz_wynik_redukcji(bigint, bigint) to public, anon;
