-- COFNIĘCIE RLS danych zdrowotnych – przywraca stan sprzed zmiany.
drop policy if exists "analiza_formy: admin lub swoje" on public.analiza_formy;
alter table public.analiza_formy disable row level security;

drop policy if exists "klub_badania_krwi: admin lub swoje" on public.klub_badania_krwi;
alter table public.klub_badania_krwi disable row level security;

drop policy if exists "klub_wlasne_badania: admin lub swoje" on public.klub_wlasne_badania;
create policy "Allow all operations for anon" on public.klub_wlasne_badania
  for all to anon using (true) with check (true);
create policy "Allow all operations for authenticated users" on public.klub_wlasne_badania
  for all to authenticated using (true) with check (true);

drop function if exists public.czy_moj_wpis(text, text);
drop function if exists public.moje_id_klienta();
