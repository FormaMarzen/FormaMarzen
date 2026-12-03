-- RLS punkt D, grupa 3: powiadomienia.
--   push_subscriptions – urządzenia (telefony) administratora do powiadomień push: tylko administrator
--     (rejestracja urządzenia w Komunikacja → Historia powiadomień) i serwer. Przeglądarki klubowiczów nie czytają
--     już tej tabeli – urządzenia administratorów wyszukuje serwer (/api/push/send, sendToAdmins).
--   historia_powiadomien – dziennik wysłanych powiadomień: odczyt / zmiany tylko administrator; zapisuje serwer.
--   powiadomienia – stare powiadomienia w aplikacji (nikt ich nie wyświetla): zalogowany może dodać
--     (przypomnienia w Analizie formy / Bazie wiedzy), czytać i zmieniać – tylko administrator.
-- Serwer (klucz service role) ma dostęp do wszystkich tabel niezależnie od tych zasad.
-- Cofnięcie: supabase/rollback/20261203170000_rls_d3_powiadomienia.sql

-- push_subscriptions
alter table public.push_subscriptions enable row level security;
drop policy if exists "push_subscriptions: tylko admin" on public.push_subscriptions;
create policy "push_subscriptions: tylko admin" on public.push_subscriptions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- historia_powiadomien
alter table public.historia_powiadomien enable row level security;
drop policy if exists "historia_powiadomien: tylko admin" on public.historia_powiadomien;
create policy "historia_powiadomien: tylko admin" on public.historia_powiadomien
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- powiadomienia
alter table public.powiadomienia enable row level security;
drop policy if exists "powiadomienia: dodanie przez zalogowanych" on public.powiadomienia;
create policy "powiadomienia: dodanie przez zalogowanych" on public.powiadomienia
  for insert to authenticated with check (auth.uid() is not null);
drop policy if exists "powiadomienia: admin" on public.powiadomienia;
create policy "powiadomienia: admin" on public.powiadomienia
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
