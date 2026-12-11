-- Wydarzenia: po terminie zadatku zapisani dopłacają resztę (11.12.2026, K3).
-- Dotąd po dacie „zadatek do” wydarzenie_zapisz_osoby odmawiało każdemu („Zapisy na to wydarzenie są zamknięte”),
-- a strona chowała cały panel zapisu – osoba z opłaconym zadatkiem nie mogła dopłacić reszty online ani podpisać aneksu.
-- Teraz po terminie zadatku:
--  * nowy zapis, rezerwacja bez wpłaty, dopisanie osób, zadatek → odmowa (jak dotąd),
--  * osoba już zapisana z wpłatą (zadatek albo część gotówką) → dopłata całości (za siebie i swoje osoby) online
--    albo gotówką, jak przed terminem.
-- Reszta funkcji bez zmian.

create or replace function public.wydarzenie_zapisz_osoby(p_wydarzenie_id bigint, p_rodzaj text, p_osoby jsonb, p_sposob text,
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
  v_zamkniete boolean := false;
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
  -- po terminie zadatku (K3, 11.12.2026): bez nowych zapisów, dopisywania osób i zadatku; osoby już zapisane
  -- (z wpłatą) nadal dopłacają resztę – online albo gotówką
  v_zamkniete := w.zadatek_do is not null and w.zadatek_do < v_dzis;
  if v_zamkniete and (v_n > 0 or v_rodzaj = 'zadatek') then
    return jsonb_build_object('ok', false, 'powod', 'Zapisy na to wydarzenie są zamknięte (minął termin zadatku). Zapisani dopłacają całość.');
  end if;
  perform public.wydarzenia_rezerwacje_wygas();

  select * into u from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id and x.klient_id = v_klient;
  v_nowy_zapis := not found;
  if v_zamkniete and (v_nowy_zapis or (u.status_platnosci = 'nieoplacone' and u.wplacono = 0)) then
    return jsonb_build_object('ok', false, 'powod', 'Zapisy na to wydarzenie są zamknięte (minął termin zadatku).');
  end if;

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
