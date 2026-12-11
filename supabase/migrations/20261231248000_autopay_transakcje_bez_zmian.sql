-- Płatności online (autopay_transakcje): klubowicz nie może zmieniać ani usuwać swoich płatności (11.12.2026).
-- Dotąd klubowicz mógł zmienić swój wiersz płatności (rodzaj, kwotę, dane zamówienia) albo go usunąć i dodać na nowo.
-- Serwer płatności (webhook) ufa tym danym, więc wpłata 1 zł mogła np. rozliczyć zapis na obóz.
-- Po zmianie:
--  * odczyt – bez zmian (swoje / administrator),
--  * zmiana i usuwanie – tylko administrator (serwer płatności używa klucza serwera, funkcje w bazie są security definer),
--  * dodawanie – administrator albo klubowicz: tylko płatność na swój profil i tylko ze statusem „pending”
--    (na produkcji wiersz dodaje serwer kluczem serwera; z uprawnieniami klubowicza tylko lokalnie, bez klucza).
-- Wiersza dodanego „na zapas” nie da się opłacić: numer zamówienia jest unikalny, a podpis do banku serwer
-- wystawia dopiero po udanym zapisie wiersza.

drop policy if exists autopay_transakcje_zmiana on public.autopay_transakcje;
drop policy if exists autopay_transakcje_usuwanie on public.autopay_transakcje;
drop policy if exists autopay_transakcje_dodawanie_tymczasowo on public.autopay_transakcje;
drop policy if exists autopay_transakcje_dodawanie on public.autopay_transakcje;

create policy autopay_transakcje_zmiana on public.autopay_transakcje for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy autopay_transakcje_usuwanie on public.autopay_transakcje for delete to authenticated
  using ((select public.is_admin()));

create policy autopay_transakcje_dodawanie on public.autopay_transakcje for insert to authenticated
  with check ((select public.is_admin())
              or (status = 'pending' and user_id in (select public.moje_id_klienta())));
