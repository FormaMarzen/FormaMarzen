-- RLS punkt D, grupa 1: słowniki zmieniane tylko przez administratora + tabele nieużywane.
--   aktualne_promocje (strona /promocje) i cwiczenia_slownik (kafelki ćwiczeń w /moje-wyniki):
--     odczyt – wszyscy, zapis – tylko administrator (w aplikacji przyciski zmian widzi tylko administrator).
--   clothing_campaigns, clothing_orders, clothing_user_views, produkty_spozywcze:
--     stare, puste tabele, których aplikacja nie używa (odzież działa na tabelach odziez_*).
--     RLS bez zasad = dostęp wyłącznie dla serwera (klucz service role); tabel nie usuwamy.
-- Cofnięcie: supabase/rollback/20261203140000_rls_d1_slowniki_i_nieuzywane.sql

-- aktualne_promocje
alter table public.aktualne_promocje enable row level security;
drop policy if exists "aktualne_promocje: odczyt dla wszystkich" on public.aktualne_promocje;
create policy "aktualne_promocje: odczyt dla wszystkich" on public.aktualne_promocje
  for select to anon, authenticated using (true);
drop policy if exists "aktualne_promocje: zapis tylko admin" on public.aktualne_promocje;
create policy "aktualne_promocje: zapis tylko admin" on public.aktualne_promocje
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- cwiczenia_slownik
alter table public.cwiczenia_slownik enable row level security;
drop policy if exists "cwiczenia_slownik: odczyt dla wszystkich" on public.cwiczenia_slownik;
create policy "cwiczenia_slownik: odczyt dla wszystkich" on public.cwiczenia_slownik
  for select to anon, authenticated using (true);
drop policy if exists "cwiczenia_slownik: zapis tylko admin" on public.cwiczenia_slownik;
create policy "cwiczenia_slownik: zapis tylko admin" on public.cwiczenia_slownik
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- tabele nieużywane: tylko serwer
alter table public.clothing_campaigns enable row level security;
alter table public.clothing_orders enable row level security;
alter table public.clothing_user_views enable row level security;
alter table public.produkty_spozywcze enable row level security;
