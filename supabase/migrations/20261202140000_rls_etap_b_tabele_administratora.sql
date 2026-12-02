-- RLS etap B: tabele zmieniane wyłącznie przez administratora.
--   karnety (cennik / definicje karnetów), katalog_karnetow (oferta), ambassador_settings, ambassador_tiers
--   (program ambasadorski), klub_redukcja_nagrody (nagrody w wyzwaniu redukcji), trenerzy (zespół).
-- Odczyt: wszyscy (także niezalogowani – rejestracja, grafik publiczny, obsługa płatności Autopay).
-- Zapis: tylko administrator. Wyjątek: trener może zmienić SWÓJ wiersz w "trenerzy" (telefon w profilu).
-- Uwaga: panel /karnet dla trenera pokazuje przycisk dodawania karnetów – po tej zmianie trener nie może
-- zmieniać cennika (zgodnie z decyzją właściciela: trener nie ma dostępu do karnetów i płatności).
-- Celowo POMINIĘTE (zapisuje je obsługa płatności Autopay albo automaty w przeglądarkach):
--   odziez_kampanie, products, wydarzenia, czat_wiadomosci, klub_redukcja_edycje.
-- Cofnięcie: supabase/rollback/20261202140000_rls_etap_b_tabele_administratora.sql

-- karnety
alter table public.karnety enable row level security;
drop policy if exists "karnety: odczyt dla wszystkich" on public.karnety;
create policy "karnety: odczyt dla wszystkich" on public.karnety
  for select to anon, authenticated using (true);
drop policy if exists "karnety: zapis tylko admin" on public.karnety;
create policy "karnety: zapis tylko admin" on public.karnety
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- katalog_karnetow (miał zasady „pełna modyfikacja dla zalogowanych”, ale RLS był wyłączony)
drop policy if exists "Zezwól na odczyt katalogu karnetów" on public.katalog_karnetow;
drop policy if exists "Zezwól na pełną modyfikację dla zalogowanych" on public.katalog_karnetow;
alter table public.katalog_karnetow enable row level security;
drop policy if exists "katalog_karnetow: odczyt dla wszystkich" on public.katalog_karnetow;
create policy "katalog_karnetow: odczyt dla wszystkich" on public.katalog_karnetow
  for select to anon, authenticated using (true);
drop policy if exists "katalog_karnetow: zapis tylko admin" on public.katalog_karnetow;
create policy "katalog_karnetow: zapis tylko admin" on public.katalog_karnetow
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ambassador_settings
alter table public.ambassador_settings enable row level security;
drop policy if exists "ambassador_settings: odczyt dla wszystkich" on public.ambassador_settings;
create policy "ambassador_settings: odczyt dla wszystkich" on public.ambassador_settings
  for select to anon, authenticated using (true);
drop policy if exists "ambassador_settings: zapis tylko admin" on public.ambassador_settings;
create policy "ambassador_settings: zapis tylko admin" on public.ambassador_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ambassador_tiers
alter table public.ambassador_tiers enable row level security;
drop policy if exists "ambassador_tiers: odczyt dla wszystkich" on public.ambassador_tiers;
create policy "ambassador_tiers: odczyt dla wszystkich" on public.ambassador_tiers
  for select to anon, authenticated using (true);
drop policy if exists "ambassador_tiers: zapis tylko admin" on public.ambassador_tiers;
create policy "ambassador_tiers: zapis tylko admin" on public.ambassador_tiers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- klub_redukcja_nagrody
alter table public.klub_redukcja_nagrody enable row level security;
drop policy if exists "klub_redukcja_nagrody: odczyt dla wszystkich" on public.klub_redukcja_nagrody;
create policy "klub_redukcja_nagrody: odczyt dla wszystkich" on public.klub_redukcja_nagrody
  for select to anon, authenticated using (true);
drop policy if exists "klub_redukcja_nagrody: zapis tylko admin" on public.klub_redukcja_nagrody;
create policy "klub_redukcja_nagrody: zapis tylko admin" on public.klub_redukcja_nagrody
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- trenerzy
alter table public.trenerzy enable row level security;
drop policy if exists "trenerzy: odczyt dla wszystkich" on public.trenerzy;
create policy "trenerzy: odczyt dla wszystkich" on public.trenerzy
  for select to anon, authenticated using (true);
drop policy if exists "trenerzy: zapis tylko admin" on public.trenerzy;
create policy "trenerzy: zapis tylko admin" on public.trenerzy
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "trenerzy: trener zmienia swój wiersz" on public.trenerzy;
create policy "trenerzy: trener zmienia swój wiersz" on public.trenerzy
  for update to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  with check (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
