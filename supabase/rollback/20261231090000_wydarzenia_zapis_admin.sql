-- Cofnięcie migracji 20261231090000_wydarzenia_zapis_admin.sql
-- Przywraca stan sprzed zmiany: wydarzenia zmienia każdy zalogowany, progi – każdy (także niezalogowany).
-- UWAGA: przed cofnięciem przywróć też poprzednią wersję aplikacji (zamówienie koszulki bez funkcji w bazie).

drop function if exists public.wydarzenie_koszulka_przygotuj(bigint, bigint, numeric);
drop function if exists public.wydarzenie_koszulka_zamow(bigint, text, text);

drop policy if exists "wydarzenia: odczyt zalogowani" on public.wydarzenia;
drop policy if exists "wydarzenia: dodawanie admin" on public.wydarzenia;
drop policy if exists "wydarzenia: zmiana admin" on public.wydarzenia;
drop policy if exists "wydarzenia: usuwanie admin" on public.wydarzenia;
create policy "Wydarzenia widoczne dla wszystkich" on public.wydarzenia
  for select to authenticated using (true);
create policy "Zarządzanie wydarzeniami" on public.wydarzenia
  for all to authenticated using (true) with check (true);
grant all on table public.wydarzenia to anon, authenticated;

drop policy if exists "progi wydarzeń: odczyt zalogowani" on public.wydarzenia_progi_cenowe;
drop policy if exists "progi wydarzeń: dodawanie admin" on public.wydarzenia_progi_cenowe;
drop policy if exists "progi wydarzeń: zmiana admin" on public.wydarzenia_progi_cenowe;
drop policy if exists "progi wydarzeń: usuwanie admin" on public.wydarzenia_progi_cenowe;
create policy "Allow all on wydarzenia_progi_cenowe" on public.wydarzenia_progi_cenowe
  for all to public using (true) with check (true);
grant all on table public.wydarzenia_progi_cenowe to anon, authenticated;
