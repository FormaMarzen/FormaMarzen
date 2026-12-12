-- Cofnięcie 20261231286000: dziennik zapisów znów czyta każdy zalogowany. Funkcje zostają (strona ich używa;
-- bez nich wraca do czytania dziennika wprost).
drop policy if exists booking_logs_odczyt on public.booking_logs;
create policy "Odczyt logow dla autoryzowanych" on public.booking_logs
  for select to authenticated
  using (true);
