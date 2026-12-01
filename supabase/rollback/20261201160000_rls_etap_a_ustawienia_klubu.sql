-- COFNIĘCIE RLS etap A – przywraca dokładnie stan sprzed zmiany.

drop policy if exists "ogloszenia: odczyt dla wszystkich" on public.ogloszenia;
drop policy if exists "ogloszenia: zapis tylko admin" on public.ogloszenia;
create policy "Dostęp dla wszystkich - ogloszenia" on public.ogloszenia
  for all to public using (true) with check (true);

drop policy if exists "grafik_zajec: odczyt dla wszystkich" on public.grafik_zajec;
drop policy if exists "grafik_zajec: zapis tylko admin" on public.grafik_zajec;
alter table public.grafik_zajec disable row level security;

drop policy if exists "zajecia_jednorazowe: odczyt dla wszystkich" on public.zajecia_jednorazowe;
drop policy if exists "zajecia_jednorazowe: zapis tylko admin" on public.zajecia_jednorazowe;
alter table public.zajecia_jednorazowe disable row level security;

drop policy if exists "rodzaje_zajec: odczyt dla wszystkich" on public.rodzaje_zajec;
drop policy if exists "rodzaje_zajec: zapis tylko admin" on public.rodzaje_zajec;
alter table public.rodzaje_zajec disable row level security;

drop policy if exists "wydarzenia_kilkudniowe: odczyt dla wszystkich" on public.wydarzenia_kilkudniowe;
drop policy if exists "wydarzenia_kilkudniowe: zapis tylko admin" on public.wydarzenia_kilkudniowe;
alter table public.wydarzenia_kilkudniowe disable row level security;

drop policy if exists "club_booking_rules: zapis tylko admin" on public.club_booking_rules;
create policy "Admini moga edytowac zasady" on public.club_booking_rules
  for all to authenticated using (true) with check (true);

-- Funkcja is_admin() może zostać (nie wpływa na działanie); usunięcie: drop function if exists public.is_admin();
