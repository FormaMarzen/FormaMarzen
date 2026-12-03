-- COFNIĘCIE RLS punkt D, grupa 2 – przywraca stan sprzed zmiany (RLS wyłączony, brak zasad).
-- Funkcja zglos_blad_przepisu zostaje (aplikacja jej używa; bez RLS działa tak samo jak dawny zapis).

drop policy if exists "baza_przepisow: odczyt dla wszystkich" on public.baza_przepisow;
drop policy if exists "baza_przepisow: dodanie jako autor" on public.baza_przepisow;
drop policy if exists "baza_przepisow: zmiana autor lub admin" on public.baza_przepisow;
drop policy if exists "baza_przepisow: usuniecie tylko admin" on public.baza_przepisow;
alter table public.baza_przepisow disable row level security;

drop policy if exists "oceny_przepisow: odczyt dla wszystkich" on public.oceny_przepisow;
drop policy if exists "oceny_przepisow: dodanie swojej" on public.oceny_przepisow;
drop policy if exists "oceny_przepisow: zmiana swojej" on public.oceny_przepisow;
drop policy if exists "oceny_przepisow: usuniecie tylko admin" on public.oceny_przepisow;
alter table public.oceny_przepisow disable row level security;
