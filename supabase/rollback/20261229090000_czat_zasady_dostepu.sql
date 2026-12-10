-- Wycofanie: supabase/migrations/20261229090000_czat_zasady_dostepu.sql
-- Przywraca poprzedni (otwarty) dostęp do czatu. Używać tylko awaryjnie – czat znów będzie dostępny dla wszystkich.
-- Dawne, węższe zasady („Dostęp do wiadomości”, „Wstawianie wiadomości”, „Aktualizacja wiadomości”) nie są
-- odtwarzane: i tak nie działały (porównywały numer klienta z identyfikatorem konta), a otwierała wszystko
-- zasada „Dostęp do wiadomości czatu”.

drop trigger if exists czat_wiadomosci_straznik on public.czat_wiadomosci;
drop trigger if exists czat_grupy_straznik on public.czat_grupy;
drop function if exists public.czat_wiadomosci_straznik();
drop function if exists public.czat_grupy_straznik();

drop policy if exists "czat: odczyt swoich i grup" on public.czat_wiadomosci;
drop policy if exists "czat: wysyłanie jako siebie" on public.czat_wiadomosci;
drop policy if exists "czat: zmiana widocznych" on public.czat_wiadomosci;
drop policy if exists "czat: usuwanie swoich" on public.czat_wiadomosci;
create policy "Dostęp do wiadomości czatu" on public.czat_wiadomosci
  for all to public using (true) with check (true);

drop policy if exists "czat grupy: odczyt zalogowani" on public.czat_grupy;
drop policy if exists "czat grupy: tworzenie jako założyciel" on public.czat_grupy;
drop policy if exists "czat grupy: zmiana" on public.czat_grupy;
drop policy if exists "czat grupy: usuwanie" on public.czat_grupy;
create policy "Odczyt grup" on public.czat_grupy for select to anon, authenticated using (true);
create policy "Tworzenie grup" on public.czat_grupy for insert to anon, authenticated with check (true);
create policy "Aktualizacja grup" on public.czat_grupy for update to anon, authenticated using (true);
create policy "Usuwanie grup" on public.czat_grupy for delete to anon, authenticated using (true);

grant all on table public.czat_wiadomosci to anon, authenticated;
grant all on table public.czat_grupy to anon, authenticated;

drop function if exists public.czat_czy_w_grupie(uuid);
drop function if exists public.czat_lista_id(jsonb);
