-- Cofnięcie 20261231285000: przywraca poprzednie zasady (admin, trener albo własne wpisy klubowicza).
drop policy if exists transakcje_zmiana on public.transakcje;
create policy transakcje_zmiana on public.transakcje
  for update to authenticated
  using ((select public.is_admin()) or (select public.is_trener()) or (klient_id in (select public.moje_id_klienta())))
  with check (true);

drop policy if exists transakcje_usuwanie on public.transakcje;
create policy transakcje_usuwanie on public.transakcje
  for delete to authenticated
  using ((select public.is_admin()) or (select public.is_trener()) or (klient_id in (select public.moje_id_klienta())));
