-- RLS etap A: tabele ustawień klubu, które zmienia wyłącznie administrator.
-- Odczyt bez zmian (wszyscy, także strony bez logowania), zapis tylko konta administratora.
-- Cofnięcie: supabase/rollback/20261201160000_rls_etap_a_ustawienia_klubu.sql
-- Poza zakresem (na później): nadpisania_zajec – zapisują je automaty uruchamiane w przeglądarkach wszystkich użytkowników.

-- Czy zalogowane konto jest administratorem (lista także w src/lib/admin.ts)
create or replace function public.is_admin()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(lower(auth.jwt() ->> 'email'), '') = any (array['maciejklaput@gmail.com', 'maciejklaput@icloud.com']);
$$;

-- Ogłoszenia (RLS już włączone, ale polityka pozwalała wszystkim na wszystko)
drop policy if exists "Dostęp dla wszystkich - ogloszenia" on public.ogloszenia;
create policy "ogloszenia: odczyt dla wszystkich" on public.ogloszenia
  for select to anon, authenticated using (true);
create policy "ogloszenia: zapis tylko admin" on public.ogloszenia
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Grafik stały
alter table public.grafik_zajec enable row level security;
create policy "grafik_zajec: odczyt dla wszystkich" on public.grafik_zajec
  for select to anon, authenticated using (true);
create policy "grafik_zajec: zapis tylko admin" on public.grafik_zajec
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Zajęcia jednorazowe
alter table public.zajecia_jednorazowe enable row level security;
create policy "zajecia_jednorazowe: odczyt dla wszystkich" on public.zajecia_jednorazowe
  for select to anon, authenticated using (true);
create policy "zajecia_jednorazowe: zapis tylko admin" on public.zajecia_jednorazowe
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Rodzaje zajęć
alter table public.rodzaje_zajec enable row level security;
create policy "rodzaje_zajec: odczyt dla wszystkich" on public.rodzaje_zajec
  for select to anon, authenticated using (true);
create policy "rodzaje_zajec: zapis tylko admin" on public.rodzaje_zajec
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Wydarzenia kilkudniowe (w grafiku)
alter table public.wydarzenia_kilkudniowe enable row level security;
create policy "wydarzenia_kilkudniowe: odczyt dla wszystkich" on public.wydarzenia_kilkudniowe
  for select to anon, authenticated using (true);
create policy "wydarzenia_kilkudniowe: zapis tylko admin" on public.wydarzenia_kilkudniowe
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Zasady zapisów (RLS już włączone; odczyt dla zalogowanych bez zmian, zapis dotąd dla każdego zalogowanego)
drop policy if exists "Admini moga edytowac zasady" on public.club_booking_rules;
create policy "club_booking_rules: zapis tylko admin" on public.club_booking_rules
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
