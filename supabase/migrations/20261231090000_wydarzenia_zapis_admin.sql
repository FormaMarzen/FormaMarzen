-- Wydarzenia: zmiany tylko przez administratora + zamówienie koszulki z ceną z bazy, 10.12.2026
--
-- Przed zmianą:
--  * wydarzenia – każdy zalogowany mógł dodać, zmienić albo usunąć dowolne wydarzenie (zasada „Zarządzanie wydarzeniami”),
--    np. zmienić listę uczestników, status płatności, cenę, koszulki innych osób,
--  * wydarzenia_progi_cenowe – zasada „Allow all” dla wszystkich, także niezalogowanych (zmiana cen i liczby miejsc),
--  * koszulka – cenę do zapłaty liczyła przeglądarka klubowicza i bez sprawdzenia przekazywała ją do Autopay.
--
-- Po zmianie:
--  * oba zestawy danych czytają zalogowani (jak dotąd), a dodają/zmieniają/usuwają tylko administratorzy (is_admin),
--  * niezalogowani nie mają żadnego dostępu do tych tabel,
--  * klubowicz zamawia koszulkę funkcją wydarzenie_koszulka_zamow (tylko swoje zamówienie, cena z wydarzenia,
--    bez nadpisania zamówienia już opłaconego),
--  * przed bankiem /api/autopay/init sprawdza kwotę funkcją wydarzenie_koszulka_przygotuj (kwota = cena koszulki),
--  * webhook Autopay oznacza koszulkę jako opłaconą tylko, gdy wpłata pokrywa cenę (zmiana w kodzie aplikacji).
-- Zasady (kto może kupić koszulkę – np. tylko przy opłacie całości) zostają bez zmian; dojdą w przebudowie zapisów.
-- Cofnięcie: supabase/rollback/20261231090000_wydarzenia_zapis_admin.sql

-- 1. wydarzenia
alter table public.wydarzenia enable row level security;
drop policy if exists "Zarządzanie wydarzeniami" on public.wydarzenia;
drop policy if exists "Wydarzenia widoczne dla wszystkich" on public.wydarzenia;
drop policy if exists "wydarzenia: odczyt zalogowani" on public.wydarzenia;
drop policy if exists "wydarzenia: dodawanie admin" on public.wydarzenia;
drop policy if exists "wydarzenia: zmiana admin" on public.wydarzenia;
drop policy if exists "wydarzenia: usuwanie admin" on public.wydarzenia;
create policy "wydarzenia: odczyt zalogowani" on public.wydarzenia
  for select to authenticated using (true);
create policy "wydarzenia: dodawanie admin" on public.wydarzenia
  for insert to authenticated with check ((select public.is_admin()));
create policy "wydarzenia: zmiana admin" on public.wydarzenia
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "wydarzenia: usuwanie admin" on public.wydarzenia
  for delete to authenticated using ((select public.is_admin()));
revoke all on table public.wydarzenia from anon;
revoke truncate, references, trigger on table public.wydarzenia from authenticated;

-- 2. wydarzenia_progi_cenowe
alter table public.wydarzenia_progi_cenowe enable row level security;
drop policy if exists "Allow all on wydarzenia_progi_cenowe" on public.wydarzenia_progi_cenowe;
drop policy if exists "progi wydarzeń: odczyt zalogowani" on public.wydarzenia_progi_cenowe;
drop policy if exists "progi wydarzeń: dodawanie admin" on public.wydarzenia_progi_cenowe;
drop policy if exists "progi wydarzeń: zmiana admin" on public.wydarzenia_progi_cenowe;
drop policy if exists "progi wydarzeń: usuwanie admin" on public.wydarzenia_progi_cenowe;
create policy "progi wydarzeń: odczyt zalogowani" on public.wydarzenia_progi_cenowe
  for select to authenticated using (true);
create policy "progi wydarzeń: dodawanie admin" on public.wydarzenia_progi_cenowe
  for insert to authenticated with check ((select public.is_admin()));
create policy "progi wydarzeń: zmiana admin" on public.wydarzenia_progi_cenowe
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "progi wydarzeń: usuwanie admin" on public.wydarzenia_progi_cenowe
  for delete to authenticated using ((select public.is_admin()));
revoke all on table public.wydarzenia_progi_cenowe from anon;
revoke truncate, references, trigger on table public.wydarzenia_progi_cenowe from authenticated;

-- 3. Zamówienie koszulki przez klubowicza (tylko swoje, cena z wydarzenia)
create or replace function public.wydarzenie_koszulka_zamow(p_wydarzenie_id bigint, p_rozmiar text, p_typ text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_klient record;
  v_w record;
  v_cena numeric;
  v_rozmiar text := trim(coalesce(p_rozmiar, ''));
  v_typ text := trim(coalesce(p_typ, ''));
  v_email text;
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_zamowienia jsonb;
  v_nowe jsonb;
begin
  select k.id, k."Imię" as imie, k."Nazwisko" as nazwisko, k."E-mail" as email
    into v_klient
    from public.klienci k
   where k.id in (select public.moje_id_klienta())
   order by k.id
   limit 1;
  if v_klient.id is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  v_email := lower(trim(coalesce(v_klient.email, '')));

  if char_length(v_rozmiar) not between 1 and 10 or char_length(v_typ) not between 1 and 20 then
    return jsonb_build_object('ok', false, 'powod', 'Wybierz rozmiar i rodzaj koszulki.');
  end if;

  select w.id, w.pokaz_koszulki, w.koszulki_cena, w.koszulki_termin, w.koszulki_zamowienia
    into v_w
    from public.wydarzenia w
   where w.id = p_wydarzenie_id
   for update;
  if v_w.id is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia.');
  end if;
  if not coalesce(v_w.pokaz_koszulki, false) then
    return jsonb_build_object('ok', false, 'powod', 'Zamawianie koszulek do tego wydarzenia jest wyłączone.');
  end if;
  if v_w.koszulki_termin is not null and v_w.koszulki_termin < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'Zapisy na koszulki do tego wydarzenia zostały już zakończone.');
  end if;
  v_cena := public.portfel_liczba(v_w.koszulki_cena);
  if v_cena is null or v_cena <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Nie podano prawidłowej ceny koszulki.');
  end if;

  v_zamowienia := case when jsonb_typeof(v_w.koszulki_zamowienia) = 'array' then v_w.koszulki_zamowienia else '[]'::jsonb end;

  -- Opłaconego zamówienia nie nadpisujemy
  if exists (
    select 1 from jsonb_array_elements(v_zamowienia) z
     where ((v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email) or (z ->> 'id') = v_klient.id::text)
       and z ->> 'status_platnosci' = 'calosc'
  ) then
    return jsonb_build_object('ok', false, 'powod', 'Twoja koszulka jest już opłacona. Jeśli chcesz kolejną, napisz do klubu.');
  end if;

  select coalesce(jsonb_agg(z), '[]'::jsonb) into v_nowe
    from jsonb_array_elements(v_zamowienia) z
   where not ((v_email <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email) or (z ->> 'id') = v_klient.id::text);

  v_nowe := v_nowe || jsonb_build_array(jsonb_build_object(
    'id', v_klient.id,
    'imie', coalesce(v_klient.imie, ''),
    'nazwisko', coalesce(v_klient.nazwisko, ''),
    'email', coalesce(v_klient.email, ''),
    'rozmiar', v_rozmiar,
    'typ', v_typ,
    'status_platnosci', 'nieoplacone',
    'data_zamowienia', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ));

  update public.wydarzenia set koszulki_zamowienia = v_nowe where id = v_w.id;

  return jsonb_build_object('ok', true, 'kwota', v_cena, 'klient_id', v_klient.id);
end;
$$;
revoke all on function public.wydarzenie_koszulka_zamow(bigint, text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_zamow(bigint, text, text) to authenticated;

-- 4. Sprawdzenie przed bankiem: kwota = cena koszulki, jest nieopłacone zamówienie tego klubowicza
create or replace function public.wydarzenie_koszulka_przygotuj(p_wydarzenie_id bigint, p_klient_id bigint, p_kwota numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_w record;
  v_cena numeric;
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
begin
  if not (public.is_admin() or p_klient_id in (select public.moje_id_klienta())) then
    return jsonb_build_object('ok', false, 'powod', 'płatność dotyczy innego profilu');
  end if;
  select lower(trim(coalesce(k."E-mail", ''))) into v_email from public.klienci k where k.id = p_klient_id;

  select w.id, w.pokaz_koszulki, w.koszulki_cena, w.koszulki_termin, w.koszulki_zamowienia
    into v_w
    from public.wydarzenia w
   where w.id = p_wydarzenie_id;
  if v_w.id is null then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono wydarzenia');
  end if;
  if not coalesce(v_w.pokaz_koszulki, false) then
    return jsonb_build_object('ok', false, 'powod', 'zamawianie koszulek jest wyłączone');
  end if;
  if v_w.koszulki_termin is not null and v_w.koszulki_termin < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'zapisy na koszulki są zakończone');
  end if;
  v_cena := public.portfel_liczba(v_w.koszulki_cena);
  if v_cena is null or v_cena <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak ceny koszulki');
  end if;
  if p_kwota is null or round(p_kwota, 2) <> v_cena then
    return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się z ceną koszulki (' || v_cena || ' zł)');
  end if;
  if not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(v_w.koszulki_zamowienia) = 'array' then v_w.koszulki_zamowienia else '[]'::jsonb end) z
     where ((coalesce(v_email, '') <> '' and lower(trim(coalesce(z ->> 'email', ''))) = v_email) or (z ->> 'id') = p_klient_id::text)
       and coalesce(z ->> 'status_platnosci', 'nieoplacone') <> 'calosc'
  ) then
    return jsonb_build_object('ok', false, 'powod', 'brak nieopłaconego zamówienia koszulki');
  end if;
  return jsonb_build_object('ok', true, 'kwota', v_cena);
end;
$$;
revoke all on function public.wydarzenie_koszulka_przygotuj(bigint, bigint, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_koszulka_przygotuj(bigint, bigint, numeric) to authenticated;
