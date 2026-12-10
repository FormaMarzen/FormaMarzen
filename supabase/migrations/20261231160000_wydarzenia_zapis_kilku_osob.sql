-- Wydarzenia: zapis kilku osób naraz („Marta +2”) i dopisanie osoby później, 10.12.2026
--
-- Przed zmianą klubowicz mógł zapisać przez aplikację tylko siebie; inne osoby dopisywał administrator.
--
-- Po zmianie (krok 5c przebudowy Wydarzeń, decyzje właściciela z 10.12.2026):
--  * wydarzenie_zapisz_osoby(wydarzenie, 'zadatek'|'calosc', osoby, 'online'|'gotowka') – klubowicz zapisuje siebie
--    i dodatkowe osoby (imię i nazwisko każdej; najwyżej 10 naraz); zapisany klubowicz może w każdej chwili dopisać
--    kolejną osobę (cena z dnia dopisania); miejsca z bieżącej puli, a gdy w niej zabraknie – z następnych pul po ich
--    cenie (klubowicz dostaje o tym informację); limit = wolne miejsca łącznie; rabat z profilu tylko dla zapisującego,
--  * za wszystkie osoby płaci zapisujący jedną kwotą: zadatek za osoby jeszcze bez wpłaty albo całość (reszta za
--    wszystkich); online (Autopay) albo gotówką w klubie (3 dni, potwierdza administrator – przy każdej osobie),
--  * dodatkowa osoba to osobny wiersz uczestnika (bez konta: klient_id puste, płatnik_id = zapisujący) – ma swoją cenę,
--    status i miejsce w puli; wiadomości na czacie i wpisy w transakcjach trafiają do zapisującego,
--  * rezerwacje dodatkowych osób wygasają jak zwykle (online 30 minut, gotówka 3 dni); anulowanie rezerwacji usuwa
--    wszystkie nieopłacone rezerwacje zapisującego w tym wydarzeniu,
--  * lista uczestników: zapisujący widzi przy osobach, za które płaci, ich ceny i statusy (kolumna platnik_ja).
-- Umowa obozu i linki dla dodatkowych osób – w ostatnim kroku.
-- Cofnięcie: supabase/rollback/20261231160000_wydarzenia_zapis_kilku_osob.sql

-- 1. Kto płaci za dodatkową osobę
alter table public.wydarzenia_uczestnicy add column if not exists platnik_id bigint
  references public.klienci(id) on delete set null;
create index if not exists wydarzenia_uczestnicy_platnik_idx on public.wydarzenia_uczestnicy (wydarzenie_id, platnik_id)
  where platnik_id is not null;

-- 2. Kwota do zapłaty za osoby zapisującego (wewnętrzna): zadatek – osoby bez wpłaty; całość – reszta za wszystkich
create or replace function public.wydarzenie_grupa_do_zaplaty(p_wydarzenie_id bigint, p_klient_id bigint, p_rodzaj text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with g as (
    select x.*, x.klient_id is distinct from p_klient_id as dodatkowa,
           case when p_rodzaj = 'zadatek'
                then case when coalesce(x.zadatek, 0) > 0 and x.zadatek < x.cena then x.zadatek else x.cena end
                else x.cena - x.wplacono end as udzial
      from public.wydarzenia_uczestnicy x
     where x.wydarzenie_id = p_wydarzenie_id
       and (x.klient_id = p_klient_id or x.platnik_id = p_klient_id)
       and x.cena is not null and x.cena > x.wplacono and x.status_platnosci <> 'calosc'
       and (x.rezerwacja_do is null or x.rezerwacja_do >= now())
       and (p_rodzaj <> 'zadatek' or x.wplacono = 0)
  )
  select jsonb_build_object(
           'kwota', coalesce(round(sum(g.udzial), 2), 0),
           'liczba', count(*),
           'osoby', coalesce(jsonb_agg(jsonb_build_object(
               'uczestnik_id', g.id, 'kwota', round(g.udzial, 2), 'pula_id', g.pula_id, 'cena', g.cena,
               'zadatek', g.zadatek, 'cena_opis', g.cena_opis, 'imie', g.imie, 'nazwisko', g.nazwisko,
               'dodatkowa', g.dodatkowa, 'rabat_jednorazowy', g.rabat_jednorazowy)
             order by g.dodatkowa, g.kolejnosc, g.id), '[]'::jsonb))
    from g;
$$;
revoke all on function public.wydarzenie_grupa_do_zaplaty(bigint, bigint, text) from public, anon, authenticated;

-- 3. Zapis siebie i dodatkowych osób (albo dopisanie osób do istniejącego zapisu)
create or replace function public.wydarzenie_zapisz_osoby(p_wydarzenie_id bigint, p_rodzaj text, p_osoby jsonb, p_sposob text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_rodzaj text := lower(trim(coalesce(p_rodzaj, '')));
  v_sposob text := lower(trim(coalesce(p_sposob, 'online')));
  v_osoby jsonb := case when jsonb_typeof(p_osoby) = 'array' then p_osoby else '[]'::jsonb end;
  v_n integer;
  v_klient bigint;
  w record;
  u record;
  r jsonb;
  c jsonb;
  p record;
  el jsonb;
  v_idx integer := 0;
  v_start boolean := false;
  v_wolne integer := 0;
  v_nowy_zapis boolean;
  v_potrzeba integer;
  v_cena numeric;
  v_zadatek numeric;
  v_do timestamptz;
  v_info text := '';
  v_nowe integer := 0;
  v_zmiana boolean := false;
  g jsonb;
  o jsonb;
  v_min_do timestamptz;
begin
  if v_rodzaj not in ('zadatek', 'calosc') then
    return jsonb_build_object('ok', false, 'powod', 'Wybierz: zadatek albo całość.');
  end if;
  if v_sposob not in ('online', 'gotowka') then
    return jsonb_build_object('ok', false, 'powod', 'Wybierz: online albo gotówka.');
  end if;
  v_n := jsonb_array_length(v_osoby);
  if v_n > 10 then
    return jsonb_build_object('ok', false, 'powod', 'Naraz można zapisać najwyżej 10 dodatkowych osób.');
  end if;
  for el in select e from jsonb_array_elements(v_osoby) e loop
    if jsonb_typeof(el) <> 'object' or coalesce(trim(el ->> 'imie'), '') = '' or coalesce(trim(el ->> 'nazwisko'), '') = '' then
      return jsonb_build_object('ok', false, 'powod', 'Podaj imię i nazwisko każdej dodatkowej osoby.');
    end if;
    if length(trim(el ->> 'imie')) > 60 or length(trim(el ->> 'nazwisko')) > 60 then
      return jsonb_build_object('ok', false, 'powod', 'Imię albo nazwisko jest za długie.');
    end if;
  end loop;
  select min(x) into v_klient from public.moje_id_klienta() x;
  if v_klient is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;

  select e.id, e.tytul, e.cena, e.zadatek, e.zadatek_do, e.data_od, e.data_do into w
    from public.wydarzenia e where e.id = p_wydarzenie_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia.');
  end if;
  if coalesce(w.data_do, w.data_od) < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'To wydarzenie już się odbyło.');
  end if;
  if w.zadatek_do is not null and w.zadatek_do < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'Zapisy na to wydarzenie są zamknięte.');
  end if;
  perform public.wydarzenia_rezerwacje_wygas();

  select * into u from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id and x.klient_id = v_klient;
  v_nowy_zapis := not found;

  -- dodatkowe osoby: najpierw sprawdzenie (zanim cokolwiek zmienimy) – zadatek, etap sprzedaży, wolne miejsca
  if v_n > 0 then
    v_zadatek := public.portfel_liczba(w.zadatek);
    if coalesce(v_zadatek, 0) <= 0 then
      v_zadatek := null;
    end if;
    if v_rodzaj = 'zadatek' and v_zadatek is null then
      return jsonb_build_object('ok', false, 'powod', 'To wydarzenie nie ma zadatku – wybierz opłatę całości.');
    end if;
    c := public.wydarzenie_cena_dnia(p_wydarzenie_id, v_dzis);
    if c ->> 'etap' = 'przed' then
      return jsonb_build_object('ok', false, 'powod', 'Sprzedaż jeszcze nie ruszyła – startuje '
                                || to_char((c ->> 'sprzedaz_start')::date, 'DD.MM.YYYY') || '.');
    elsif c ->> 'etap' = 'koniec' then
      return jsonb_build_object('ok', false, 'powod', 'Brak wolnych miejsc.');
    elsif c ->> 'etap' = 'trwa' then
      -- wolne miejsca od bieżącej puli dalej (także w pulach, których sprzedaż jeszcze nie ruszyła)
      for p in
        select x.id, x.liczba_miejsc
          from public.wydarzenia_progi_cenowe x
         where x.wydarzenie_id = p_wydarzenie_id and x.data_do is not null and x.data_do >= v_dzis
           and public.portfel_liczba(x.cena) is not null
         order by x.data_do, x.data_od nulls first, x.kolejnosc, x.id
      loop
        if p.id = (c ->> 'pula_id')::bigint then
          v_start := true;
        end if;
        if v_start then
          v_wolne := v_wolne + greatest(coalesce(p.liczba_miejsc, 0), 0);
        end if;
      end loop;
      v_potrzeba := v_n + (case when v_nowy_zapis then 1 else 0 end);
      if v_wolne < v_potrzeba then
        return jsonb_build_object('ok', false, 'powod',
          'Za mało wolnych miejsc: zostało ' || v_wolne || ', a chcesz zapisać ' || v_potrzeba || ' os.');
      end if;
    end if;
  end if;

  -- zapisujący: nowy zapis (albo rezerwacja w toku) – przez wydarzenie_zapisz_sie (cena dnia, rabat, miejsce z puli)
  if v_nowy_zapis or (u.status_platnosci = 'nieoplacone' and u.wplacono = 0) then
    r := public.wydarzenie_zapisz_sie(p_wydarzenie_id, v_rodzaj);
    if not coalesce((r ->> 'ok')::boolean, false) then
      return r;
    end if;
    select * into u from public.wydarzenia_uczestnicy x where x.id = (r ->> 'uczestnik_id')::bigint;
  end if;

  -- dodatkowe osoby: miejsca od bieżącej puli dalej (w bieżącej – cena dnia, w następnych – cena puli)
  if v_n > 0 then
    -- bieżąca pula po zapisie zapisującego (mógł zająć jej ostatnie miejsce)
    c := public.wydarzenie_cena_dnia(p_wydarzenie_id, v_dzis);
    v_do := now() + case when v_sposob = 'gotowka' then interval '3 days' else interval '30 minutes' end;

    if c ->> 'etap' = 'brak_pul' then
      v_cena := public.portfel_liczba(w.cena);
      if coalesce(v_cena, 0) <= 0 then
        return jsonb_build_object('ok', false, 'powod', 'Zapisy przez aplikację nie są dostępne dla tego wydarzenia – napisz do klubu.');
      end if;
      for el in select e from jsonb_array_elements(v_osoby) e loop
        insert into public.wydarzenia_uczestnicy
          (wydarzenie_id, klient_id, platnik_id, imie, nazwisko, status_platnosci, cena, zadatek, cena_opis, zrodlo,
           kolejnosc, pula_id, rezerwacja_do, rabat_jednorazowy)
        values (p_wydarzenie_id, null, v_klient, trim(el ->> 'imie'), trim(el ->> 'nazwisko'), 'nieoplacone', v_cena, v_zadatek,
                'cena ' || to_char(v_cena, 'FM999990') || ' zł', v_sposob,
                coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = p_wydarzenie_id), 0) + 1,
                null, v_do, false);
        v_nowe := v_nowe + 1;
      end loop;
    elsif c ->> 'etap' = 'trwa' then
      v_start := false;
      for p in
        select x.id, x.liczba_miejsc, public.portfel_liczba(x.cena) as cena, x.data_od
          from public.wydarzenia_progi_cenowe x
         where x.wydarzenie_id = p_wydarzenie_id and x.data_do is not null and x.data_do >= v_dzis
           and public.portfel_liczba(x.cena) is not null
         order by x.data_do, x.data_od nulls first, x.kolejnosc, x.id
           for update
      loop
        exit when v_idx >= v_n;
        if p.id = (c ->> 'pula_id')::bigint then
          v_start := true;
        end if;
        continue when not v_start or coalesce(p.liczba_miejsc, 0) <= 0;
        v_cena := case when p.id = (c ->> 'pula_id')::bigint then (c ->> 'cena')::numeric else p.cena end;
        while v_idx < v_n loop
          update public.wydarzenia_progi_cenowe x set liczba_miejsc = x.liczba_miejsc - 1
           where x.id = p.id and coalesce(x.liczba_miejsc, 0) > 0;
          exit when not found;
          el := v_osoby -> v_idx;
          insert into public.wydarzenia_uczestnicy
            (wydarzenie_id, klient_id, platnik_id, imie, nazwisko, status_platnosci, cena, zadatek, cena_opis, zrodlo,
             kolejnosc, pula_id, rezerwacja_do, rabat_jednorazowy)
          values (p_wydarzenie_id, null, v_klient, trim(el ->> 'imie'), trim(el ->> 'nazwisko'), 'nieoplacone', round(v_cena),
                  v_zadatek,
                  case when p.id = (c ->> 'pula_id')::bigint
                       then 'cena dnia ' || to_char(v_dzis, 'DD.MM.YYYY') || ': ' || to_char(round(v_cena), 'FM999990') || ' zł'
                       else 'cena następnej puli: ' || to_char(round(v_cena), 'FM999990') || ' zł (w bieżącej puli zabrakło miejsc)' end,
                  v_sposob,
                  coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = p_wydarzenie_id), 0) + 1,
                  p.id, v_do, false);
          v_idx := v_idx + 1;
          v_nowe := v_nowe + 1;
          if p.id <> (c ->> 'pula_id')::bigint then
            v_info := 'W bieżącej puli zabrakło miejsc – część osób zapisano po cenie następnej puli.';
          end if;
        end loop;
      end loop;
      if v_idx < v_n then
        raise exception 'Brak wolnych miejsc dla dodatkowych osób – odśwież stronę.';
      end if;
    else
      raise exception 'Brak wolnych miejsc dla dodatkowych osób – odśwież stronę.';
    end if;
  end if;

  -- gotówka: wszystkie rezerwacje zapisującego w tym wydarzeniu – 3 dni (ponowny wybór nie przedłuża terminu)
  if v_sposob = 'gotowka' then
    with zm as (
      update public.wydarzenia_uczestnicy x
         set rezerwacja_do = case when x.zrodlo = 'gotowka' then x.rezerwacja_do else now() + interval '3 days' end,
             zrodlo = 'gotowka'
       where x.wydarzenie_id = p_wydarzenie_id and (x.klient_id = v_klient or x.platnik_id = v_klient)
         and x.rezerwacja_do is not null and x.rezerwacja_do >= now()
         and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
         and x.zrodlo <> 'gotowka'
      returning 1
    )
    select count(*) > 0 into v_zmiana from zm;
  end if;

  g := public.wydarzenie_grupa_do_zaplaty(p_wydarzenie_id, v_klient, v_rodzaj);
  if coalesce((g ->> 'kwota')::numeric, 0) <= 0 then
    return jsonb_build_object('ok', false, 'powod', case when v_rodzaj = 'zadatek' then 'Zadatek nie jest już do zapłaty – wybierz opłatę całości.'
                                                          else 'Wszystko jest już opłacone.' end);
  end if;

  select min(x.rezerwacja_do) into v_min_do from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id and (x.klient_id = v_klient or x.platnik_id = v_klient)
     and x.rezerwacja_do is not null and x.status_platnosci = 'nieoplacone' and x.wplacono = 0;

  if v_sposob = 'gotowka' then
    -- zadeklarowana kwota gotówki przy każdej osobie
    for o in select e from jsonb_array_elements(g -> 'osoby') e loop
      update public.wydarzenia_uczestnicy x set gotowka_kwota = (o ->> 'kwota')::numeric
       where x.id = (o ->> 'uczestnik_id')::bigint and x.gotowka_kwota is distinct from (o ->> 'kwota')::numeric;
      if found then
        v_zmiana := true;
      end if;
    end loop;
    v_zmiana := v_zmiana or v_nowe > 0;
    if v_zmiana then
      insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
      values (5000, 'Forma Marzeń (System)', null, v_klient, null,
              '💵 Zapis na „' || coalesce(nullif(trim(w.tytul), ''), 'wydarzenie') || '”'
                || case when (g ->> 'liczba')::integer > 1 then ' (' || (g ->> 'liczba') || ' os.)' else '' end
                || ': zapłać gotówką w klubie ' || to_char((g ->> 'kwota')::numeric, 'FM999990.00') || ' zł ('
                || case when v_rodzaj = 'zadatek' then 'zadatek' else 'całość' end || ')'
                || case when v_min_do is not null
                        then ' do ' || to_char(v_min_do at time zone 'Europe/Warsaw', 'DD.MM.YYYY, HH24:MI')
                             || '. Bez wpłaty w tym terminie miejsca wrócą do puli'
                        else '' end
                || '. Możesz też zapłacić online w zakładce Wydarzenia.'
                || case when v_info <> '' then ' ' || v_info else '' end,
              false, false, '{}'::jsonb);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'klient_id', v_klient, 'rodzaj', v_rodzaj,
                            'kwota', (g ->> 'kwota')::numeric, 'liczba', (g ->> 'liczba')::integer, 'osoby', g -> 'osoby',
                            'dopisane', v_nowe, 'info', nullif(v_info, ''), 'rezerwacja_do', v_min_do, 'sposob', v_sposob,
                            'tytul', w.tytul, 'imie', u.imie, 'nazwisko', u.nazwisko, 'nowy', v_zmiana or v_nowe > 0);
end;
$$;
revoke all on function public.wydarzenie_zapisz_osoby(bigint, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapisz_osoby(bigint, text, jsonb, text) to authenticated;

-- 4. Sprawdzenie przed bankiem (/api/autopay/init): kwota = zadatek albo całość za wszystkie osoby zapisującego
create or replace function public.wydarzenie_platnosc_przygotuj(p_uczestnik_id bigint, p_rodzaj text, p_kwota numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u record;
  v_klient bigint;
  v_rodzaj text := lower(trim(coalesce(p_rodzaj, '')));
  g jsonb;
  v_kwota numeric;
begin
  if v_rodzaj not in ('zadatek', 'calosc') then
    return jsonb_build_object('ok', false, 'powod', 'nieznany rodzaj wpłaty');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     and (x.klient_id in (select public.moje_id_klienta()) or x.platnik_id in (select public.moje_id_klienta()));
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono Twojego zapisu');
  end if;
  v_klient := case when u.klient_id in (select public.moje_id_klienta()) then u.klient_id else u.platnik_id end;
  if exists (select 1 from public.wydarzenia_uczestnicy x
              where x.wydarzenie_id = u.wydarzenie_id and (x.klient_id = v_klient or x.platnik_id = v_klient)
                and x.rezerwacja_do is not null and x.rezerwacja_do < now()
                and x.status_platnosci = 'nieoplacone' and x.wplacono = 0) then
    return jsonb_build_object('ok', false, 'powod', 'rezerwacja miejsca minęła – zapisz się ponownie');
  end if;
  g := public.wydarzenie_grupa_do_zaplaty(u.wydarzenie_id, v_klient, v_rodzaj);
  v_kwota := coalesce((g ->> 'kwota')::numeric, 0);
  if v_kwota <= 0 then
    return jsonb_build_object('ok', false, 'powod', case when v_rodzaj = 'zadatek' then 'zadatek nie jest już do zapłaty'
                                                          else 'wydarzenie jest już opłacone' end);
  end if;
  if round(coalesce(p_kwota, 0), 2) <> round(v_kwota, 2) then
    return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się (do zapłaty ' || to_char(v_kwota, 'FM999990.00') || ' zł)');
  end if;
  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'klient_id', v_klient,
                            'rodzaj', v_rodzaj, 'kwota', v_kwota, 'liczba', (g ->> 'liczba')::integer, 'osoby', g -> 'osoby',
                            'cena', u.cena, 'zadatek', u.zadatek, 'pula_id', u.pula_id,
                            'rabat_jednorazowy', u.rabat_jednorazowy, 'cena_opis', u.cena_opis, 'tytul', u.tytul);
end;
$$;
revoke all on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) to authenticated;

-- 5. Zaksięgowanie wpłaty na zapisie – wiadomość do uczestnika albo (dodatkowa osoba) do zapisującego
create or replace function public.wydarzenie_wplata_zaksieguj(p_uczestnik_id bigint, p_kwota numeric, p_sposob text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  w record;
  v_wplacono numeric;
  v_status text;
  v_reszta numeric;
  v_tresc text;
  v_termin text;
  v_odbiorca bigint;
begin
  select * into u from public.wydarzenia_uczestnicy x where x.id = p_uczestnik_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono zapisu');
  end if;
  select e.id, e.tytul, e.reszta_do into w from public.wydarzenia e where e.id = u.wydarzenie_id;
  v_wplacono := round(u.wplacono + greatest(coalesce(p_kwota, 0), 0), 2);
  v_status := case when u.cena is not null and v_wplacono >= u.cena then 'calosc'
                   when v_wplacono > 0 and (u.zadatek is null or v_wplacono >= least(u.zadatek, coalesce(u.cena, u.zadatek))) then 'zadatek'
                   else u.status_platnosci end;
  update public.wydarzenia_uczestnicy x
     set wplacono = v_wplacono, status_platnosci = v_status, rezerwacja_do = null
   where x.id = u.id;

  -- rabat jednorazowy zużywa się przy pierwszej wpłacie (tylko zapisujący – dodatkowe osoby nie mają rabatu)
  if u.rabat_jednorazowy and u.wplacono = 0 and u.klient_id is not null then
    update public.klienci k
       set camp_discount_type = null, camp_discount_amount = null, camp_discount_unit = null, camp_discount_expiration = null
     where k.id = u.klient_id and coalesce(k.camp_discount_type, '') <> 'staly';
  end if;

  -- wiadomość na czacie: dla uczestnika, a za dodatkową osobę – dla zapisującego
  v_odbiorca := coalesce(u.klient_id, u.platnik_id);
  if v_odbiorca is not null then
    v_reszta := greatest(coalesce(u.cena, v_wplacono) - v_wplacono, 0);
    v_termin := case when w.reszta_do ~ '^\d{4}-\d{2}-\d{2}'
                     then ' do ' || to_char(substring(w.reszta_do from 1 for 10)::date, 'DD.MM.YYYY') else '' end;
    v_tresc := '✅ Zapis '
               || case when u.klient_id is null then '„' || trim(u.imie || ' ' || u.nazwisko) || '” ' else '' end
               || 'na „' || coalesce(nullif(trim(w.tytul), ''), 'wydarzenie') || '” potwierdzony. Wpłacono '
               || to_char(greatest(coalesce(p_kwota, 0), 0), 'FM999990.00') || ' zł'
               || case when p_sposob = 'online' then ' (online)' when p_sposob = 'gotowka' then ' (gotówka)' else '' end
               || '. Cena: ' || to_char(coalesce(u.cena, v_wplacono), 'FM999990.00') || ' zł. '
               || case when v_reszta > 0 then 'Do dopłaty: ' || to_char(v_reszta, 'FM999990.00') || ' zł' || v_termin || '.'
                       else 'Całość opłacona – do zobaczenia!' end;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_odbiorca, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'tytul', w.tytul,
                            'status', v_status, 'wplacono', v_wplacono, 'cena', u.cena, 'klient_id', u.klient_id);
end;
$$;
revoke all on function public.wydarzenie_wplata_zaksieguj(bigint, numeric, text) from public, anon, authenticated;

-- 6. Rozliczenie płatności Autopay za zapis – kwota rozdzielana na osoby z chwili startu płatności
create or replace function public.wydarzenie_zapis_rozlicz(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ap record;
  z jsonb;
  v_osoby jsonb;
  o jsonb;
  u record;
  v_id bigint;
  v_kwota numeric;
  v_wyd bigint;
  v_klient bigint;
  v_pula bigint;
  v_dodatkowa boolean;
  v_nadmiar boolean;
  v_nadmiar_jakis boolean := false;
  v_odtworzono boolean := false;
  v_liczba integer := 0;
  k record;
  wynik jsonb;
  w1 jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'powod', 'tylko serwer');
  end if;
  select * into ap from public.autopay_transakcje a where a.order_id = p_order_id order by a.id limit 1 for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiej płatności');
  end if;
  if ap.type <> 'wydarzenie_zapis' then
    return jsonb_build_object('ok', false, 'powod', 'inny rodzaj płatności');
  end if;
  if ap.status = 'success' or exists (select 1 from public.transakcje t where t.klient_id = ap.user_id
                                         and t.opis like '%Zamówienie: ' || p_order_id || ')%') then
    return jsonb_build_object('ok', true, 'juz_rozliczona', true);
  end if;
  z := ap.gateway_response -> 'metadata' -> 'zapis';
  v_kwota := round(abs(coalesce(ap.amount, 0)), 2);
  v_wyd := nullif(z ->> 'wydarzenie_id', '')::bigint;
  v_klient := coalesce(nullif(z ->> 'klient_id', '')::bigint, ap.user_id);
  if z is null or v_wyd is null then
    return jsonb_build_object('ok', false, 'powod', 'brak danych zapisu w płatności');
  end if;
  -- płatności rozpoczęte przed zapisem kilku osób – jedna osoba (zapisujący), cała kwota
  v_osoby := case when jsonb_typeof(z -> 'osoby') = 'array' and jsonb_array_length(z -> 'osoby') > 0 then z -> 'osoby'
                  else jsonb_build_array(z || jsonb_build_object('kwota', v_kwota, 'dodatkowa', false)) end;

  -- jedno wydarzenie naraz (jak przy zapisie)
  perform 1 from public.wydarzenia e where e.id = v_wyd for update;
  for o in select e from jsonb_array_elements(v_osoby) e loop
    v_dodatkowa := coalesce((o ->> 'dodatkowa')::boolean, false);
    v_id := null;
    if v_dodatkowa then
      select x.id into v_id from public.wydarzenia_uczestnicy x
       where x.id = nullif(o ->> 'uczestnik_id', '')::bigint and x.wydarzenie_id = v_wyd and x.platnik_id = v_klient
         for update;
      if v_id is null then
        select x.id into v_id from public.wydarzenia_uczestnicy x
         where x.wydarzenie_id = v_wyd and x.platnik_id = v_klient and x.klient_id is null and x.wplacono = 0
           and lower(trim(x.imie)) = lower(trim(coalesce(o ->> 'imie', '')))
           and lower(trim(x.nazwisko)) = lower(trim(coalesce(o ->> 'nazwisko', '')))
         order by x.id limit 1
           for update;
      end if;
    else
      select x.id into v_id from public.wydarzenia_uczestnicy x
       where x.wydarzenie_id = v_wyd and x.klient_id = v_klient for update;
    end if;

    if v_id is null then
      -- rezerwacja zdążyła wygasnąć: zapis wraca z ceną z chwili zapisu; miejsce z puli, a gdy go brak – z bieżącej
      -- puli, a gdy i tam brak – nadmiar (informacja dla admina)
      v_nadmiar := false;
      v_pula := nullif(o ->> 'pula_id', '')::bigint;
      if v_pula is not null then
        update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
         where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
        v_nadmiar := not found;
        if v_nadmiar and public.wydarzenie_cena_dnia(v_wyd) ->> 'etap' = 'trwa' then
          v_pula := nullif(public.wydarzenie_cena_dnia(v_wyd) ->> 'pula_id', '')::bigint;
          update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
           where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
          v_nadmiar := not found;
        end if;
      end if;
      v_nadmiar_jakis := v_nadmiar_jakis or v_nadmiar;
      if v_dodatkowa then
        select trim(coalesce(o ->> 'imie', '')) as imie, trim(coalesce(o ->> 'nazwisko', '')) as nazwisko, null::text as email into k;
      else
        select coalesce(trim(kk."Imię"), '') as imie, coalesce(trim(kk."Nazwisko"), '') as nazwisko,
               nullif(trim(coalesce(kk."E-mail", '')), '') as email into k
          from public.klienci kk where kk.id = v_klient;
      end if;
      insert into public.wydarzenia_uczestnicy
        (wydarzenie_id, klient_id, platnik_id, imie, nazwisko, email, status_platnosci, cena, zadatek, cena_opis, zrodlo,
         kolejnosc, pula_id, rezerwacja_do, rabat_jednorazowy)
      values (v_wyd, case when v_dodatkowa then null else v_klient end, case when v_dodatkowa then v_klient end,
              coalesce(k.imie, ''), coalesce(k.nazwisko, ''), k.email,
              'nieoplacone', nullif(o ->> 'cena', '')::numeric, nullif(o ->> 'zadatek', '')::numeric, o ->> 'cena_opis', 'online',
              coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = v_wyd), 0) + 1,
              case when v_nadmiar then null else v_pula end, null,
              not v_dodatkowa and coalesce((o ->> 'rabat_jednorazowy')::boolean, false))
      returning id into v_id;
      v_odtworzono := true;
    end if;

    w1 := public.wydarzenie_wplata_zaksieguj(v_id, coalesce(nullif(o ->> 'kwota', '')::numeric, 0), 'online');
    if wynik is null or not v_dodatkowa then
      wynik := w1;
    end if;
    v_liczba := v_liczba + 1;
  end loop;

  insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
  values (ap.user_id, 'wydarzenie_autopay', v_kwota,
          'Wpłata za wydarzenie: ' || coalesce(wynik ->> 'tytul', '') || ' – '
            || case when (z ->> 'rodzaj') = 'zadatek' then 'zadatek' else 'całość' end
            || case when v_liczba > 1 then ' za ' || v_liczba || ' os.' else '' end
            || ' (Opłacono online Autopay: ' || to_char(v_kwota, 'FM999999990.00') || ' PLN, Zamówienie: ' || p_order_id || ')',
          v_kwota, 0, null, 0);

  update public.autopay_transakcje a set status = 'success' where a.id = ap.id;
  return coalesce(wynik, '{}'::jsonb) || jsonb_build_object('odtworzono', v_odtworzono, 'nadmiar', v_nadmiar_jakis,
                                                             'kwota', v_kwota, 'liczba', v_liczba);
end;
$$;
revoke all on function public.wydarzenie_zapis_rozlicz(text) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapis_rozlicz(text) to service_role;

-- 7. Potwierdzenie wpłaty gotówką przez administratora – wpis w transakcjach zapisującego przy dodatkowej osobie
create or replace function public.wydarzenie_gotowka_wplata(p_uczestnik_id bigint, p_kwota numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  v_reszta numeric;
  v_kwota numeric := round(coalesce(p_kwota, 0), 2);
  v_zadatek boolean;
  wynik jsonb;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Wpłatę gotówką potwierdza tylko administrator.');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     for update of x;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono zapisu – odśwież stronę.');
  end if;
  if u.cena is null then
    return jsonb_build_object('ok', false, 'powod', 'Ta osoba nie ma ceny – zmień status ręcznie.');
  end if;
  v_reszta := round(u.cena - u.wplacono, 2);
  if v_reszta <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Ten zapis jest już opłacony.');
  end if;
  v_zadatek := u.wplacono = 0 and coalesce(u.zadatek, 0) > 0 and u.zadatek < u.cena and v_kwota = round(u.zadatek, 2);
  if not v_zadatek and v_kwota <> v_reszta then
    return jsonb_build_object('ok', false, 'powod', 'Kwota nie zgadza się (do zapłaty ' || to_char(v_reszta, 'FM999990.00') || ' zł'
                              || case when u.wplacono = 0 and coalesce(u.zadatek, 0) > 0 and u.zadatek < u.cena
                                      then ' albo zadatek ' || to_char(u.zadatek, 'FM999990.00') || ' zł' else '' end || ').');
  end if;

  wynik := public.wydarzenie_wplata_zaksieguj(u.id, v_kwota, 'gotowka');

  if coalesce(u.klient_id, u.platnik_id) is not null then
    insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_portfel)
    values (coalesce(u.klient_id, u.platnik_id), 'wydarzenie_gotowka', v_kwota,
            'Wpłata za wydarzenie: ' || coalesce(u.tytul, '') || ' – '
              || case when v_zadatek then 'zadatek' when u.wplacono > 0 then 'reszta' else 'całość' end
              || case when u.klient_id is null then ' za ' || trim(u.imie || ' ' || u.nazwisko) else '' end
              || ' (' || to_char(v_kwota, 'FM999999990.00') || ' PLN) - Gotówka',
            0);
  end if;
  return wynik;
end;
$$;
revoke all on function public.wydarzenie_gotowka_wplata(bigint, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_gotowka_wplata(bigint, numeric) to authenticated;

-- 8. Wygasanie rezerwacji – przy gotówce jedna wiadomość dla zapisującego (także za dodatkowe osoby)
create or replace function public.wydarzenia_rezerwacje_wygas()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_liczba integer;
begin
  with stare as (
    delete from public.wydarzenia_uczestnicy x
     where x.rezerwacja_do is not null and x.rezerwacja_do < now()
       and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
    returning x.pula_id, coalesce(x.klient_id, x.platnik_id) as odbiorca, x.zrodlo, x.wydarzenie_id
  ), zwrot as (
    update public.wydarzenia_progi_cenowe p
       set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
      from (select pula_id, count(*)::integer as n from stare where pula_id is not null group by pula_id) s
     where p.id = s.pula_id
    returning p.id
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, s.odbiorca, null,
           '⌛ Minął termin wpłaty gotówką za „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenie')
             || '” – zapis wygasł' || case when s.n > 1 then ' (' || s.n || ' os.), a miejsca wróciły do puli.'
                                         else ', a miejsce wróciło do puli.' end
             || ' Możesz zapisać się ponownie (obowiązuje cena z dnia nowego zapisu).',
           false, false, '{}'::jsonb
      from (select st.wydarzenie_id, st.odbiorca, count(*)::integer as n from stare st
             where st.zrodlo = 'gotowka' and st.odbiorca is not null group by st.wydarzenie_id, st.odbiorca) s
      join public.wydarzenia e on e.id = s.wydarzenie_id
    returning 1
  )
  select count(*)::integer into v_liczba from stare;
  -- niesprzedane miejsca pul po terminie (także te, które właśnie wróciły) – do następnej puli
  perform public.wydarzenia_pule_przenies();
  return v_liczba;
end;
$$;
revoke all on function public.wydarzenia_rezerwacje_wygas() from public, anon, authenticated;

-- 9. Anulowanie rezerwacji (przed wpłatą) – wszystkie rezerwacje zapisującego w tym wydarzeniu; miejsca wracają
create or replace function public.wydarzenie_rezerwacja_anuluj(p_wydarzenie_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  with usunieci as (
    delete from public.wydarzenia_uczestnicy x
     where x.wydarzenie_id = p_wydarzenie_id
       and (x.klient_id in (select public.moje_id_klienta()) or x.platnik_id in (select public.moje_id_klienta()))
       and x.rezerwacja_do is not null and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
    returning x.pula_id
  ), zwrot as (
    update public.wydarzenia_progi_cenowe p
       set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
      from (select pula_id, count(*)::integer as n from usunieci where pula_id is not null group by pula_id) s
     where p.id = s.pula_id
    returning p.id
  )
  select count(*)::integer into v_n from usunieci;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'powod', 'Nie masz rezerwacji do anulowania.');
  end if;
  return jsonb_build_object('ok', true, 'liczba', v_n);
end;
$$;
revoke all on function public.wydarzenie_rezerwacja_anuluj(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_rezerwacja_anuluj(bigint) to authenticated;

-- 10. Lista do wyświetlenia: zapisujący widzi szczegóły osób, za które płaci (platnik_ja)
drop function if exists public.wydarzenia_lista_uczestnikow();
create function public.wydarzenia_lista_uczestnikow()
returns table (wydarzenie_id bigint, id bigint, kolejnosc integer, imie text, nazwisko text, to_ja boolean,
               status_platnosci text, rezerwacja_do timestamptz, cena numeric, zadatek numeric, wplacono numeric,
               zrodlo text, gotowka_kwota numeric, platnik_ja boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with ja as (
    select array(select public.moje_id_klienta()) as ids,
           lower(trim(coalesce(auth.jwt() ->> 'email', ''))) as email
  ), u as (
    select x.*,
           coalesce(x.klient_id = any (ja.ids), false)
             or (ja.email <> '' and lower(trim(coalesce(x.email, ''))) = ja.email) as moj,
           coalesce(x.platnik_id = any (ja.ids), false) and x.klient_id is null as placi
      from public.wydarzenia_uczestnicy x, ja
  ), widoczni as (
    select * from u where u.moj or u.placi or u.rezerwacja_do is null or u.status_platnosci <> 'nieoplacone'
  ), zapisany as (
    select distinct v.wydarzenie_id from widoczni v where v.moj and v.rezerwacja_do is null
  )
  select v.wydarzenie_id, v.id, v.kolejnosc, v.imie,
         case when v.placi or v.wydarzenie_id in (select z.wydarzenie_id from zapisany z) then v.nazwisko
              when v.nazwisko <> '' then left(v.nazwisko, 1) || '.'
              else '' end,
         v.moj,
         case when v.moj or v.placi then v.status_platnosci end,
         case when v.moj or v.placi then v.rezerwacja_do end,
         case when v.moj or v.placi then v.cena end,
         case when v.moj or v.placi then v.zadatek end,
         case when v.moj or v.placi then v.wplacono end,
         case when v.moj or v.placi then v.zrodlo end,
         case when v.moj or v.placi then v.gotowka_kwota end,
         v.placi and not v.moj
    from widoczni v
   order by v.wydarzenie_id, v.kolejnosc, v.id;
$$;
revoke all on function public.wydarzenia_lista_uczestnikow() from public, anon, authenticated;
grant execute on function public.wydarzenia_lista_uczestnikow() to authenticated;
