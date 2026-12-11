-- Cofnięcie 20261231248000_autopay_transakcje_bez_zmian.sql: zasady jak dawniej
-- (klubowicz znów może zmieniać i usuwać swoje płatności, każdy zalogowany może dodać dowolny wiersz).
drop policy if exists autopay_transakcje_zmiana on public.autopay_transakcje;
drop policy if exists autopay_transakcje_usuwanie on public.autopay_transakcje;
drop policy if exists autopay_transakcje_dodawanie on public.autopay_transakcje;

create policy autopay_transakcje_zmiana on public.autopay_transakcje for update to authenticated
  using ((select public.is_admin()) or user_id in (select public.moje_id_klienta()))
  with check (true);
create policy autopay_transakcje_usuwanie on public.autopay_transakcje for delete to authenticated
  using ((select public.is_admin()) or user_id in (select public.moje_id_klienta()));
create policy autopay_transakcje_dodawanie_tymczasowo on public.autopay_transakcje for insert to authenticated
  with check (true);
