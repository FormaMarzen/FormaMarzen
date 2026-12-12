-- Płatności (12.12.2026): wpisy w tabeli transakcje zmienia i usuwa z aplikacji tylko administrator.
-- Dotąd mógł to zrobić także trener (każdy wpis) i klubowicz (swoje wpisy) – np. usunąć zapis zakupu albo zmienić kwotę.
-- Funkcje w bazie (security definer) i serwer (klucz serwera) działają jak dotąd. Odczyt i dodawanie – bez zmian.

drop policy if exists transakcje_zmiana on public.transakcje;
create policy transakcje_zmiana on public.transakcje
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists transakcje_usuwanie on public.transakcje;
create policy transakcje_usuwanie on public.transakcje
  for delete to authenticated
  using ((select public.is_admin()));
