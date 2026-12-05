-- Ochrona danych klientów, etap 2 (05.12.2026): klubowicz widzi tylko SWÓJ profil, swoje transakcje i swoje płatności.
-- Dotąd każdy zalogowany mógł odczytać (i zmienić) dane wszystkich: profile (telefon, e-mail, portfel, karnety),
-- historię transakcji i płatności online.
-- Po zmianie (tabele klienci, transakcje, autopay_transakcje):
--  * administrator – wszystko (jak dotąd),
--  * trener – profile i transakcje wszystkich (obsługa zajęć: zapisy, nieobecności, historia zajęć); płatności online – nie,
--  * klubowicz – tylko swoje wiersze (odczyt, zmiana, usuwanie),
--  * dodawanie nowych wierszy – bez zmian (etap 3: zmiany karnetu, portfela, rabatu i blokady tylko przez funkcje w bazie),
--  * serwer (klucz serwera) i funkcje w bazie (security definer) – bez zmian.
-- Imiona, nazwiska i zdjęcia innych osób strona bierze z funkcji klienci_lista (bez zmian).

-- 1. Kto jest trenerem (e-mail konta w tabeli trenerzy)
create or replace function public.is_trener()
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(auth.jwt() ->> 'email', '') <> ''
     and exists (select 1 from public.trenerzy t
                  where coalesce(t.email, '') <> ''
                    and lower(trim(t.email)) = lower(auth.jwt() ->> 'email'));
$$;
revoke all on function public.is_trener() from public, anon;
grant execute on function public.is_trener() to authenticated;

-- 2. Kod polecający nowego klubowicza: sprawdzenie, czy kod jest wolny, musi widzieć wszystkie profile
create or replace function public.generate_client_referral_code()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
DECLARE
    new_code TEXT;
    code_exists BOOLEAN;
BEGIN
    IF NEW.referral_code IS NULL OR NEW.referral_code = '' THEN
        LOOP
            new_code := upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 6));
            SELECT EXISTS (SELECT 1 FROM public.klienci WHERE referral_code = new_code) INTO code_exists;
            EXIT WHEN NOT code_exists;
        END LOOP;
        NEW.referral_code := new_code;
    END IF;
    RETURN NEW;
END;
$$;

-- 3. Zasady dostępu (zastępują „<tabela>_zalogowani_tymczasowo” z etapu 1)
drop policy if exists klienci_zalogowani_tymczasowo on public.klienci;
drop policy if exists transakcje_zalogowani_tymczasowo on public.transakcje;
drop policy if exists autopay_transakcje_zalogowani_tymczasowo on public.autopay_transakcje;

-- klienci: swój profil (e-mail w wierszu = e-mail konta, jak moje_id_klienta – działa też dla właśnie dodanego
-- profilu) / trener / administrator
create policy klienci_odczyt on public.klienci for select to authenticated
  using ((select public.is_admin()) or (select public.is_trener())
         or (coalesce((select auth.jwt() ->> 'email'), '') <> ''
             and lower(trim("E-mail")) = lower((select auth.jwt() ->> 'email'))));
create policy klienci_zmiana on public.klienci for update to authenticated
  using ((select public.is_admin()) or (select public.is_trener())
         or (coalesce((select auth.jwt() ->> 'email'), '') <> ''
             and lower(trim("E-mail")) = lower((select auth.jwt() ->> 'email'))))
  with check (true);
create policy klienci_usuwanie on public.klienci for delete to authenticated
  using ((select public.is_admin()) or (select public.is_trener())
         or (coalesce((select auth.jwt() ->> 'email'), '') <> ''
             and lower(trim("E-mail")) = lower((select auth.jwt() ->> 'email'))));
create policy klienci_dodawanie_tymczasowo on public.klienci for insert to authenticated
  with check (true);

-- transakcje: swoje / trener / administrator
create policy transakcje_odczyt on public.transakcje for select to authenticated
  using ((select public.is_admin()) or (select public.is_trener()) or klient_id in (select public.moje_id_klienta()));
create policy transakcje_zmiana on public.transakcje for update to authenticated
  using ((select public.is_admin()) or (select public.is_trener()) or klient_id in (select public.moje_id_klienta()))
  with check (true);
create policy transakcje_usuwanie on public.transakcje for delete to authenticated
  using ((select public.is_admin()) or (select public.is_trener()) or klient_id in (select public.moje_id_klienta()));
create policy transakcje_dodawanie_tymczasowo on public.transakcje for insert to authenticated
  with check (true);

-- autopay_transakcje (płatności online): swoje / administrator
create policy autopay_transakcje_odczyt on public.autopay_transakcje for select to authenticated
  using ((select public.is_admin()) or user_id in (select public.moje_id_klienta()));
create policy autopay_transakcje_zmiana on public.autopay_transakcje for update to authenticated
  using ((select public.is_admin()) or user_id in (select public.moje_id_klienta()))
  with check (true);
create policy autopay_transakcje_usuwanie on public.autopay_transakcje for delete to authenticated
  using ((select public.is_admin()) or user_id in (select public.moje_id_klienta()));
create policy autopay_transakcje_dodawanie_tymczasowo on public.autopay_transakcje for insert to authenticated
  with check (true);
