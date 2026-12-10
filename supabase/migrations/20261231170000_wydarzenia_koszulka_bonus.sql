-- Wydarzenia: koszulka w niższej cenie przy opłacie całości (bonus za całość), 10.12.2026
--
-- Przed zmianą okienko „bonus za całość” było tylko kafelkiem z opisem – nic nie doliczało i nie zapisywało.
-- Po zmianie (krok 5d przebudowy Wydarzeń, decyzje właściciela z 10.12.2026):
--  * administrator ustawia w wydarzeniu cenę koszulki w bonusie (wydarzenia.koszulka_bonus_cena); bonus działa, gdy
--    jest włączony (pokaz_bonus_calosc) i dziś mieści się w jego datach od–do,
--  * klubowicz płacący całość (online albo gotówką) może zaznaczyć koszulkę – dla siebie i dla każdej swojej
--    dodatkowej osoby osobno – i od razu wybiera rozmiar i krój; cena koszulki doliczana jest do ceny osoby
--    (kwota do zapłaty i przyszła umowa obejmują koszulkę), przy osobie zapisane są rozmiar, krój i cena koszulki,
--  * koszulka w bonusie tylko przy opłacie całości: przy wyborze zadatku niezapłacony wybór koszulki znika,
--  * wiadomość po wpłacie podaje, ile z ceny to koszulka; lista uczestników pokazuje koszulkę swoich osób,
--  * rozliczenie płatności odtwarza wybór koszulki, gdy rezerwacja zdążyła wygasnąć.
-- Cofnięcie: supabase/rollback/20261231170000_wydarzenia_koszulka_bonus.sql

-- 1. Cena koszulki w bonusie (wydarzenie) i wybrana koszulka (uczestnik)
alter table public.wydarzenia add column if not exists koszulka_bonus_cena numeric
  check (koszulka_bonus_cena is null or koszulka_bonus_cena >= 0);
alter table public.wydarzenia_uczestnicy add column if not exists koszulka_rozmiar text;
alter table public.wydarzenia_uczestnicy add column if not exists koszulka_typ text;
alter table public.wydarzenia_uczestnicy add column if not exists koszulka_cena numeric
  check (koszulka_cena is null or koszulka_cena >= 0);

-- 2. Cena koszulki w bonusie na dziś (wewnętrzna): null, gdy bonus wyłączony, bez ceny albo poza datami
create or replace function public.wydarzenie_koszulka_bonus_cena(p_wydarzenie_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce(w.pokaz_bonus_calosc, false) and coalesce(w.koszulka_bonus_cena, 0) > 0
               and (w.bonus_calosc_od is null or w.bonus_calosc_od <= (now() at time zone 'Europe/Warsaw')::date)
               and (w.bonus_calosc_do is null or w.bonus_calosc_do >= (now() at time zone 'Europe/Warsaw')::date)
              then w.koszulka_bonus_cena end
    from public.wydarzenia w
   where w.id = p_wydarzenie_id;
$$;
revoke all on function public.wydarzenie_koszulka_bonus_cena(bigint) from public, anon, authenticated;

-- 3. Kwota za osoby zapisującego – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus koszulka przy osobie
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
               'dodatkowa', g.dodatkowa, 'rabat_jednorazowy', g.rabat_jednorazowy,
               'koszulka_rozmiar', g.koszulka_rozmiar, 'koszulka_typ', g.koszulka_typ, 'koszulka_cena', g.koszulka_cena)
             order by g.dodatkowa, g.kolejnosc, g.id), '[]'::jsonb))
    from g;
$$;
revoke all on function public.wydarzenie_grupa_do_zaplaty(bigint, bigint, text) from public, anon, authenticated;

-- 4. Zapis siebie i dodatkowych osób – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus wybór koszulki
--    przy opłacie całości (p_koszulki: [{kto: 'ja' | uczestnik_id | nowa: numer nowej osoby od 0, rozmiar, typ}])
drop function if exists public.wydarzenie_zapisz_osoby(bigint, text, jsonb, text);
create function public.wydarzenie_zapisz_osoby(p_wydarzenie_id bigint, p_rodzaj text, p_osoby jsonb, p_sposob text,
                                               p_koszulki jsonb default null)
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
  v_nowe_ids bigint[] := '{}';
  v_id_nowy bigint;
  v_kosz_cena numeric;
  kz jsonb;
  ko record;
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
  -- koszulka w bonusie za całość: rozmiar i krój każdej wybranej osoby
  if v_rodzaj = 'calosc' and jsonb_typeof(p_koszulki) = 'array' then
    if jsonb_array_length(p_koszulki) > 11 then
      return jsonb_build_object('ok', false, 'powod', 'Za dużo koszulek naraz.');
    end if;
    for el in select e from jsonb_array_elements(p_koszulki) e loop
      if jsonb_typeof(el) <> 'object'
         or coalesce(el ->> 'rozmiar', '') not in ('XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL')
         or coalesce(el ->> 'typ', '') not in ('męska', 'damska', 'dziecięca', 'inna') then
        return jsonb_build_object('ok', false, 'powod', 'Wybierz rozmiar i krój koszulki.');
      end if;
    end loop;
  end if;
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
                null, v_do, false)
        returning id into v_id_nowy;
        v_nowe_ids := v_nowe_ids || v_id_nowy;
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
                  p.id, v_do, false)
          returning id into v_id_nowy;
          v_nowe_ids := v_nowe_ids || v_id_nowy;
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

  -- koszulka w bonusie za całość (krok 5d): tylko przy opłacie całości – cena koszulki doliczana do ceny osoby;
  -- przy zadatku wybór koszulki bez wpłaty znika
  if v_rodzaj = 'zadatek' then
    update public.wydarzenia_uczestnicy y
       set cena = y.cena - y.koszulka_cena, koszulka_rozmiar = null, koszulka_typ = null, koszulka_cena = null
     where y.wydarzenie_id = p_wydarzenie_id and (y.klient_id = v_klient or y.platnik_id = v_klient)
       and y.koszulka_cena is not null and y.wplacono = 0 and y.status_platnosci = 'nieoplacone';
  elsif jsonb_typeof(p_koszulki) = 'array' then
    v_kosz_cena := public.wydarzenie_koszulka_bonus_cena(p_wydarzenie_id);
    for ko in
      select y.id, y.klient_id, y.koszulka_cena
        from public.wydarzenia_uczestnicy y
       where y.wydarzenie_id = p_wydarzenie_id and (y.klient_id = v_klient or y.platnik_id = v_klient)
         and y.cena is not null and y.status_platnosci <> 'calosc' and y.cena > y.wplacono
         and (y.rezerwacja_do is null or y.rezerwacja_do >= now())
       order by y.id
         for update
    loop
      kz := null;
      select e into kz from jsonb_array_elements(p_koszulki) e
       where (e ->> 'kto' = 'ja' and ko.klient_id = v_klient)
          or (coalesce(e ->> 'uczestnik_id', '') ~ '^\d{1,18}$' and (e ->> 'uczestnik_id')::bigint = ko.id)
          or (coalesce(e ->> 'nowa', '') ~ '^\d{1,2}$' and (e ->> 'nowa')::integer < coalesce(array_length(v_nowe_ids, 1), 0)
              and v_nowe_ids[(e ->> 'nowa')::integer + 1] = ko.id)
       limit 1;
      if kz is not null and ko.koszulka_cena is null then
        if v_kosz_cena is null then
          raise exception 'Bonus „koszulka przy opłacie całości” nie jest już dostępny – odśwież stronę.' using errcode = '22023';
        end if;
        update public.wydarzenia_uczestnicy y
           set koszulka_rozmiar = kz ->> 'rozmiar', koszulka_typ = kz ->> 'typ', koszulka_cena = v_kosz_cena,
               cena = y.cena + v_kosz_cena
         where y.id = ko.id;
      elsif kz is not null then
        update public.wydarzenia_uczestnicy y
           set koszulka_rozmiar = kz ->> 'rozmiar', koszulka_typ = kz ->> 'typ'
         where y.id = ko.id;
      elsif ko.koszulka_cena is not null then
        update public.wydarzenia_uczestnicy y
           set cena = y.cena - y.koszulka_cena, koszulka_rozmiar = null, koszulka_typ = null, koszulka_cena = null
         where y.id = ko.id;
      end if;
    end loop;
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
revoke all on function public.wydarzenie_zapisz_osoby(bigint, text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapisz_osoby(bigint, text, jsonb, text, jsonb) to authenticated;

-- 5. Zaksięgowanie wpłaty – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus koszulka w wiadomości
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
               || '. Cena: ' || to_char(coalesce(u.cena, v_wplacono), 'FM999990.00') || ' zł'
               || case when u.koszulka_cena is not null
                       then ' (w tym koszulka ' || coalesce(u.koszulka_rozmiar, '') || ' – ' || to_char(u.koszulka_cena, 'FM999990.00') || ' zł)'
                       else '' end || '. '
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

-- 6. Rozliczenie płatności Autopay – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus koszulka przy
--    odtworzonym zapisie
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
         kolejnosc, pula_id, rezerwacja_do, rabat_jednorazowy, koszulka_rozmiar, koszulka_typ, koszulka_cena)
      values (v_wyd, case when v_dodatkowa then null else v_klient end, case when v_dodatkowa then v_klient end,
              coalesce(k.imie, ''), coalesce(k.nazwisko, ''), k.email,
              'nieoplacone', nullif(o ->> 'cena', '')::numeric, nullif(o ->> 'zadatek', '')::numeric, o ->> 'cena_opis', 'online',
              coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = v_wyd), 0) + 1,
              case when v_nadmiar then null else v_pula end, null,
              not v_dodatkowa and coalesce((o ->> 'rabat_jednorazowy')::boolean, false),
              nullif(o ->> 'koszulka_rozmiar', ''), nullif(o ->> 'koszulka_typ', ''), nullif(o ->> 'koszulka_cena', '')::numeric)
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

-- 7. Lista do wyświetlenia – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus koszulka swoich osób
drop function if exists public.wydarzenia_lista_uczestnikow();
create function public.wydarzenia_lista_uczestnikow()
returns table (wydarzenie_id bigint, id bigint, kolejnosc integer, imie text, nazwisko text, to_ja boolean,
               status_platnosci text, rezerwacja_do timestamptz, cena numeric, zadatek numeric, wplacono numeric,
               zrodlo text, gotowka_kwota numeric, platnik_ja boolean,
               koszulka_rozmiar text, koszulka_typ text, koszulka_cena numeric)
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
         v.placi and not v.moj,
         case when v.moj or v.placi then v.koszulka_rozmiar end,
         case when v.moj or v.placi then v.koszulka_typ end,
         case when v.moj or v.placi then v.koszulka_cena end
    from widoczni v
   order by v.wydarzenie_id, v.kolejnosc, v.id;
$$;
revoke all on function public.wydarzenia_lista_uczestnikow() from public, anon, authenticated;
grant execute on function public.wydarzenia_lista_uczestnikow() to authenticated;
