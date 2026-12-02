-- COFNIĘCIE RLS etap B – przywraca stan sprzed zmiany (RLS wyłączony, dawne zasady katalogu).

drop policy if exists "karnety: odczyt dla wszystkich" on public.karnety;
drop policy if exists "karnety: zapis tylko admin" on public.karnety;
alter table public.karnety disable row level security;

drop policy if exists "katalog_karnetow: odczyt dla wszystkich" on public.katalog_karnetow;
drop policy if exists "katalog_karnetow: zapis tylko admin" on public.katalog_karnetow;
alter table public.katalog_karnetow disable row level security;
create policy "Zezwól na odczyt katalogu karnetów" on public.katalog_karnetow
  for select to authenticated using (true);
create policy "Zezwól na pełną modyfikację dla zalogowanych" on public.katalog_karnetow
  for all to authenticated using (true) with check (true);

drop policy if exists "ambassador_settings: odczyt dla wszystkich" on public.ambassador_settings;
drop policy if exists "ambassador_settings: zapis tylko admin" on public.ambassador_settings;
alter table public.ambassador_settings disable row level security;

drop policy if exists "ambassador_tiers: odczyt dla wszystkich" on public.ambassador_tiers;
drop policy if exists "ambassador_tiers: zapis tylko admin" on public.ambassador_tiers;
alter table public.ambassador_tiers disable row level security;

drop policy if exists "klub_redukcja_nagrody: odczyt dla wszystkich" on public.klub_redukcja_nagrody;
drop policy if exists "klub_redukcja_nagrody: zapis tylko admin" on public.klub_redukcja_nagrody;
alter table public.klub_redukcja_nagrody disable row level security;

drop policy if exists "trenerzy: odczyt dla wszystkich" on public.trenerzy;
drop policy if exists "trenerzy: zapis tylko admin" on public.trenerzy;
drop policy if exists "trenerzy: trener zmienia swój wiersz" on public.trenerzy;
alter table public.trenerzy disable row level security;
