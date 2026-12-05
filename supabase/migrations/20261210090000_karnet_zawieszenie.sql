-- Ochrona danych klientów, etap 3f (05.12.2026): zawieszenie i odwieszenie karnetu przez funkcje w bazie.
-- Dotąd telefon klubowicza sam sprawdzał zasady zawieszeń i zapisywał w profilu całą listę karnetów i historię
-- zawieszeń. Dodatkowo po końcu zawieszenia telefon (przy otwarciu aplikacji) wydłużał karnet DRUGI raz
-- i dopisywał to samo zawieszenie drugi raz do historii (przy umowie 12M – podwójny bonus na koniec umowy).
--
-- Zasada (właściciel, 05.12.2026): przy zawieszeniu ważność wydłuża się o dni zawieszenia; przy wcześniejszym
-- odwieszeniu – tylko o faktyczne dni (reszta wraca); po terminie zawieszenie się po prostu kończy (bez drugiego
-- wydłużenia). Umowa 12M: ważność bez zmian, dni zawieszenia schodzą z puli i wracają jako bonus po 12. racie.
--
--  * karnet_zawies(karnet, od, do) – swój profil; te same zasady co dotąd na stronie (od jutra, w trakcie ważności,
--    nie przy blokadzie, bez nakładania się, karnet zwykły: do 14 dni w kwartale, 2 zawieszenia w kwartale,
--    lipiec i sierpień – po 1, przełom kwartałów – do 28 dni, po wakacjach nie we wrześniu; umowa: pula dni,
--    nie same weekendy, weekend + 1 dzień roboczy = 1 dzień); wypisuje z zajęć w tym okresie i zwraca wejścia,
--  * karnet_odwies(karnet) – swój profil; liczy faktyczne dni i oddaje resztę (ważność / pula umowy); odwołane
--    przed początkiem – oznaczone „anulowano” (0 dni, nie liczy się do limitów zawieszeń),
--  * karnet_zawieszenia_zakoncz() – tylko serwer, co godzinę: kończy zawieszenia po terminie (bez zmiany dat).

-- umowa – jak na stronie (także „rata N / M” inna niż 1 / 1 i nazwa / typ z „12M”)
create or replace function public.karnet_zawieszenie_umowa(k jsonb)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select coalesce(jsonb_typeof(k) = 'object', false) and (
    public.umowa_karnet(k)
    or (coalesce(k ->> 'rata', '') like '%/%' and regexp_replace(k ->> 'rata', '\s', '', 'g') <> '1/1')
    or lower(coalesce(nullif(k ->> 'nazwa', ''), k ->> 'pass', '')) like '%12m%'
    or lower(coalesce(k ->> 'typKarnetu', k ->> 'typ_karnetu', '')) like '%12m%'
    or lower(coalesce(k ->> 'typKarnetu', k ->> 'typ_karnetu', '')) like '%12 miesięcy%');
$$;
revoke all on function public.karnet_zawieszenie_umowa(jsonb) from public, anon, authenticated;

-- okres limitu zawieszeń: lipiec i sierpień osobno (po 1 zawieszeniu), reszta – kwartały (po 2)
create or replace function public.karnet_zawieszenie_okres(d date)
returns jsonb
language sql
immutable
set search_path to ''
as $$
  select case extract(month from d)::integer
    when 7 then jsonb_build_object('klucz', extract(year from d)::integer || '_M6', 'nazwa', 'Lipiec ' || extract(year from d)::integer,
                                   'wakacje', true, 'maks', 1)
    when 8 then jsonb_build_object('klucz', extract(year from d)::integer || '_M7', 'nazwa', 'Sierpień ' || extract(year from d)::integer,
                                   'wakacje', true, 'maks', 1)
    else jsonb_build_object('klucz', extract(year from d)::integer || '_Q' || ((extract(month from d)::integer - 1) / 3 + 1),
                            'nazwa', 'Kwartał ' || ((extract(month from d)::integer - 1) / 3 + 1) || ' (' || extract(year from d)::integer || ')',
                            'wakacje', false, 'maks', 2)
  end;
$$;
revoke all on function public.karnet_zawieszenie_okres(date) from public, anon, authenticated;

-- dni zawieszenia liczone do puli umowy: same weekendy – 0, weekend + 1 dzień roboczy – 1, inaczej – dni kalendarzowe
create or replace function public.karnet_zawieszenie_dni_umowy(p_od date, p_do date)
returns integer
language sql
immutable
set search_path to ''
as $$
  with d as (
    select count(*) filter (where extract(isodow from x) < 6) as rob,
           count(*) filter (where extract(isodow from x) >= 6) as wk,
           count(*) as kal
      from generate_series(p_od, p_do, interval '1 day') x
  )
  select case when p_od is null or p_do is null or p_do < p_od then 0
              when rob = 0 then 0
              when wk >= 1 and rob = 1 then 1
              else kal::integer end
    from d;
$$;
revoke all on function public.karnet_zawieszenie_dni_umowy(date, date) from public, anon, authenticated;

-- lista z profilu (zapisana też jako tekst JSON)
create or replace function public.karnet_lista_json(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path to ''
as $$
declare
  v jsonb := p;
begin
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      v := null;
    end;
  end if;
  return case when jsonb_typeof(v) = 'array' then v else '[]'::jsonb end;
end;
$$;
revoke all on function public.karnet_lista_json(jsonb) from public, anon, authenticated;

create or replace function public.karnet_zawies(p_karnet_id text, p_od date, p_do date)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_id bigint;
  kl record;
  v jsonb;
  glob jsonb;
  k jsonb;
  g jsonb;
  hist jsonb;
  rekord jsonb;
  idx integer;
  i integer;
  umowa boolean;
  d date;
  s_od date;
  s_do date;
  dni_rob integer := 0;
  dni_wk integer := 0;
  dni_kal integer;
  dni_ef integer;
  pula numeric;
  suma numeric;
  z_hist integer;
  wazny date;
  nowy_wazny date;
  okr jsonb;
  okresy jsonb := '{}'::jsonb;
  hist_dni jsonb := '{}'::jsonb;
  hist_ile jsonb := '{}'::jsonb;
  klucz text;
  ma_wrzesien boolean := false;
  wakacje_w_roku boolean := false;
  maks integer;
  uzyte integer;
  dodaje integer;
  v_wygasa text;
  nadch jsonb;
  n_wypis integer := 0;
  n_zwrot integer := 0;
  j integer;
  poz integer;
  pocz integer;
  teraz_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if auth.uid() is null or v_email = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if coalesce(trim(p_karnet_id), '') = '' or p_od is null or p_do is null then
    return jsonb_build_object('ok', false, 'powod', 'Wypełnij wszystkie pola.');
  end if;
  select min(x.id) into v_id from public.klienci x where lower(trim(x."E-mail")) = v_email;
  if v_id is null then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  select k2.* into kl from public.klienci k2 where k2.id = v_id for update;

  v := public.karnet_lista_json(kl."karnetyKlubowicza");
  for i in 0 .. jsonb_array_length(v) - 1 loop
    if jsonb_typeof(v -> i) = 'object' and (v -> i ->> 'id') = trim(p_karnet_id) then
      idx := i;
      exit;
    end if;
  end loop;
  if idx is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie ma takiego karnetu – odśwież aplikację.');
  end if;
  k := v -> idx;

  if coalesce(k ->> 'zawieszonyOd', '') <> '' then
    return jsonb_build_object('ok', false, 'powod', 'Ten karnet jest już zawieszony.');
  end if;
  if coalesce(public.karnet_data(k ->> 'blokadaDo') >= dzis, false) or coalesce(public.karnet_data(kl."blokadaDo") >= dzis, false) then
    return jsonb_build_object('ok', false, 'powod', 'Nie możesz zawiesić zablokowanego karnetu. Najpierw ureguluj zaległości i zdejmij blokadę konta.');
  end if;
  if p_od <= dzis then
    return jsonb_build_object('ok', false, 'powod', 'Zawieszenie karnetu nie może rozpocząć się dzisiaj ani w przeszłości. Najwcześniejszy możliwy termin to jutro.');
  end if;
  if p_do < p_od then
    return jsonb_build_object('ok', false, 'powod', 'Data zakończenia nie może być wcześniejsza niż data rozpoczęcia.');
  end if;
  if p_do - p_od > 366 then
    return jsonb_build_object('ok', false, 'powod', 'Za długi okres zawieszenia.');
  end if;

  umowa := public.karnet_zawieszenie_umowa(k);
  select count(*) filter (where extract(isodow from x) < 6), count(*) filter (where extract(isodow from x) >= 6)
    into dni_rob, dni_wk
    from generate_series(p_od, p_do, interval '1 day') x;
  dni_kal := dni_rob + dni_wk;

  if umowa and dni_rob = 0 then
    return jsonb_build_object('ok', false, 'powod', 'Zawieszenie karnetu na umowę nie może obejmować wyłącznie dni weekendowych (sobota / niedziela). Wybierz również dzień roboczy.');
  end if;
  wazny := public.karnet_data(k ->> 'waznyDo');
  if wazny is not null and p_od > wazny then
    return jsonb_build_object('ok', false, 'powod', 'Zawieszenie musi rozpocząć się w trakcie ważności karnetu (najpóźniej ' || wazny::text || ').');
  end if;

  -- wcześniejsze zawieszenia (historia w profilu): bez nakładania się terminów
  glob := public.karnet_lista_json(kl."historiaZawieszenGlobalna");
  for g in select * from jsonb_array_elements(glob) loop
    continue when jsonb_typeof(g) <> 'object' or coalesce(g ->> 'anulowano', '') = 'true';
    s_od := public.karnet_data(g ->> 'od');
    s_do := case when g ->> 'status' = 'aktywne' then public.karnet_data(g ->> 'planowane_do')
                 else coalesce(public.karnet_data(nullif(g ->> 'do', '-')), public.karnet_data(g ->> 'planowane_do')) end;
    if s_od is not null and s_do is not null and p_od <= s_do and p_do >= s_od then
      return jsonb_build_object('ok', false, 'powod', 'Wybrany termin (' || p_od || ' do ' || p_do
        || ') koliduje z wcześniej zarejestrowanym zawieszeniem (od ' || s_od || ' do ' || s_do || ').');
    end if;
  end loop;

  hist := case when jsonb_typeof(k -> 'historiaZawieszen') = 'array' then k -> 'historiaZawieszen' else '[]'::jsonb end;
  select coalesce(sum(coalesce(substring(coalesce(h ->> 'dni', h ->> 'planowane_dni', '0') from '^-?[0-9]{1,4}')::integer, 0)), 0)
    into z_hist from jsonb_array_elements(hist) h;

  if umowa then
    pula := coalesce(public.portfel_liczba(k ->> 'contractSuspensionDaysLeft'), 30);
    suma := coalesce(public.portfel_liczba(k ->> 'totalSuspendedDaysUsed'), z_hist);
    dni_ef := case when dni_wk >= 1 and dni_rob = 1 then 1 else dni_kal end;
    if dni_ef > pula then
      return jsonb_build_object('ok', false, 'powod', 'Przekroczono limit zawieszenia dla Umowy 12M. Pozostało Ci ' || pula
        || ' dni z puli zawieszenia (próbujesz wykorzystać ' || dni_ef || ' dni).');
    end if;
    pula := greatest(0, pula - dni_ef);
    suma := suma + dni_ef;
  else
    dni_ef := dni_kal;
    d := p_od;
    while d <= p_do loop
      okr := public.karnet_zawieszenie_okres(d);
      klucz := okr ->> 'klucz';
      if extract(month from d) = 9 then
        ma_wrzesien := true;
      end if;
      okresy := jsonb_set(okresy, array[klucz],
        okr || jsonb_build_object('dni', coalesce((okresy -> klucz ->> 'dni')::integer, 0) + 1));
      d := d + 1;
    end loop;
    maks := case when (select count(*) from jsonb_object_keys(okresy)) > 1 then 28 else 14 end;
    if dni_kal > maks then
      return jsonb_build_object('ok', false, 'powod', case when maks = 28
        then 'Zawieszenie na przełomie kwartałów nie może być dłuższe niż 28 dni łącznie (maksymalnie po 14 dni na kwartał). Twoje: ' || dni_kal || ' dni.'
        else 'Jednorazowe zawieszenie nie może być dłuższe niż 14 dni (Twoje: ' || dni_kal || ' dni).' end);
    end if;

    for g in select * from jsonb_array_elements(glob) loop
      continue when jsonb_typeof(g) <> 'object' or coalesce(g ->> 'anulowano', '') = 'true';
      s_od := public.karnet_data(g ->> 'od');
      continue when s_od is null;
      s_do := coalesce(case when g ->> 'status' = 'aktywne' then public.karnet_data(g ->> 'planowane_do')
                            else coalesce(public.karnet_data(nullif(g ->> 'do', '-')), public.karnet_data(g ->> 'planowane_do')) end, s_od);
      if s_do > s_od + 400 then
        s_do := s_od + 400;
      end if;
      klucz := public.karnet_zawieszenie_okres(s_od) ->> 'klucz';
      hist_ile := jsonb_set(hist_ile, array[klucz], to_jsonb(coalesce((hist_ile ->> klucz)::integer, 0) + 1));
      d := s_od;
      while d <= s_do loop
        okr := public.karnet_zawieszenie_okres(d);
        hist_dni := jsonb_set(hist_dni, array[okr ->> 'klucz'], to_jsonb(coalesce((hist_dni ->> (okr ->> 'klucz'))::integer, 0) + 1));
        if (okr ->> 'wakacje')::boolean and extract(year from d) = extract(year from p_od) then
          wakacje_w_roku := true;
        end if;
        d := d + 1;
      end loop;
    end loop;

    if ma_wrzesien and wakacje_w_roku then
      return jsonb_build_object('ok', false, 'powod', 'Zgodnie z regulaminem, jeśli karnet był zawieszany w wakacje (lipiec/sierpień), nie możesz zawiesić go we wrześniu.');
    end if;
    for klucz in select x from jsonb_object_keys(okresy) x loop
      uzyte := coalesce((hist_dni ->> klucz)::integer, 0);
      dodaje := (okresy -> klucz ->> 'dni')::integer;
      if dodaje > 14 then
        return jsonb_build_object('ok', false, 'powod', 'W okresie "' || (okresy -> klucz ->> 'nazwa') || '" przekroczono limit 14 dni (próbujesz wykorzystać ' || dodaje || ' dni).');
      end if;
      if uzyte + dodaje > 14 then
        return jsonb_build_object('ok', false, 'powod', 'W okresie "' || (okresy -> klucz ->> 'nazwa') || '" przekroczono łączny limit 14 dni. Wykorzystano dotąd '
          || uzyte || ' dni (pozostało ' || greatest(0, 14 - uzyte) || ' dni), a próbujesz wykorzystać ' || dodaje || ' dni.');
      end if;
      if coalesce((hist_ile ->> klucz)::integer, 0) >= (okresy -> klucz ->> 'maks')::integer then
        return jsonb_build_object('ok', false, 'powod', 'Wykorzystano już limit ilościowy zawieszeń (' || (okresy -> klucz ->> 'maks')
          || ') w okresie: ' || (okresy -> klucz ->> 'nazwa') || '.');
      end if;
    end loop;
  end if;

  -- zapis zawieszenia: karnet zwykły – ważność dłuższa o dni zawieszenia; umowa – ważność bez zmian, pula w dół
  nowy_wazny := case when not umowa and wazny is not null then wazny + dni_kal else wazny end;
  rekord := jsonb_build_object('id', teraz_ms, 'od', p_od::text, 'do', p_do::text, 'dni', dni_ef, 'dni_kalendarzowe', dni_kal,
                               'kto', '📱 Klubowicz (Aplikacja)', 'status', 'aktywne');
  k := k || jsonb_build_object('zawieszonyOd', p_od::text, 'zawieszonyDo', p_do::text,
         'historiaZawieszen', jsonb_build_array(rekord) || hist,
         'statusTekst', case when umowa then 'Umowa 12M (' || coalesce(k ->> 'rata', '0 / 12') || ') - Zawieszony (od ' || p_od || ' do ' || p_do || ')'
                             else 'Zawieszony (od ' || p_od || ' do ' || p_do || ')' end);
  if nowy_wazny is not null then
    k := k || jsonb_build_object('waznyDo', nowy_wazny::text);
  end if;
  if umowa then
    k := k || jsonb_build_object('contractSuspensionDaysLeft', round(pula)::integer, 'totalSuspendedDaysUsed', round(suma)::integer);
  else
    k := k - 'contractSuspensionDaysLeft' - 'totalSuspendedDaysUsed';
  end if;
  v := jsonb_set(v, array[idx::text], k);
  glob := glob || jsonb_build_array(jsonb_build_object(
    'id', teraz_ms, 'karnetId', k -> 'id', 'karnetNazwa', k -> 'nazwa', 'od', p_od::text, 'planowane_do', p_do::text,
    'do', p_do::text, 'planowane_dni', dni_ef, 'dni', dni_ef, 'dni_kalendarzowe', dni_kal, 'status', 'aktywne',
    'utworzono', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'isContract', umowa));

  -- wypis z zajęć w okresie zawieszenia (od jutra) i zwrot wejść na karnet na wejścia
  with usuniete as (
    delete from public.zapisy_zajec z
     where z.klient_id = kl.id
       and public.karnet_data_zajec(z.class_key, p_od) between greatest(p_od, dzis) and p_do
    returning z.id
  )
  select count(*) into n_wypis from usuniete;
  if n_wypis > 0 then
    -- najpierw zawieszany karnet (gdy na wejścia), potem pierwszy karnet na wejścia
    for j in select x from (select idx as x, 0 as o union all select gs, 1 from generate_series(0, jsonb_array_length(v) - 1) gs) t order by o, x loop
      exit when n_zwrot >= n_wypis;
      k := v -> j;
      continue when not public.automat_karnet_ilosciowy(k) or coalesce(jsonb_typeof(k -> 'pozostaloWejsc'), 'null') = 'null';
      poz := coalesce(substring(trim(k ->> 'pozostaloWejsc') from '^[+-]?[0-9]{1,9}')::integer, 0);
      pocz := substring(trim(coalesce(k ->> 'poczatkoweWejsc', '')) from '^[0-9]{1,9}')::integer;
      dodaje := n_wypis - n_zwrot;
      if pocz is not null and pocz > 0 then
        dodaje := least(dodaje, greatest(pocz - poz, 0));
      end if;
      continue when dodaje <= 0;
      v := jsonb_set(v, array[j::text], k || jsonb_build_object('pozostaloWejsc', poz + dodaje, 'zeroEntriesGraceUntil', null));
      n_zwrot := n_zwrot + dodaje;
    end loop;
    insert into public.transakcje (klient_id, typ_operacji, opis)
    values (kl.id, 'zajecia_wypis', 'Automatycznie wypisano z ' || n_wypis || ' przyszłych zajęć z powodu zawieszenia/aktualizacji karnetu. Zwrócono '
                                    || n_zwrot || ' wejść do puli.');
  end if;
  nadch := kl."zapisyNadchodzace";
  if jsonb_typeof(nadch) = 'array' then
    select coalesce(jsonb_agg(z), '[]'::jsonb) into nadch from jsonb_array_elements(nadch) z
     where not (coalesce(z ->> 'data', '') <> '' and left(z ->> 'data', 10) >= p_od::text and left(z ->> 'data', 10) <= p_do::text);
  end if;

  select max(public.karnet_data(x ->> 'waznyDo'))::text into v_wygasa from jsonb_array_elements(v) x where jsonb_typeof(x) = 'object';
  update public.klienci k3
     set "karnetyKlubowicza" = v,
         "historiaZawieszenGlobalna" = glob,
         "Wygasa" = coalesce(v_wygasa, k3."Wygasa"),
         "zapisyNadchodzace" = case when jsonb_typeof(nadch) = 'array' then nadch else k3."zapisyNadchodzace" end
   where k3.id = kl.id;

  return jsonb_build_object('ok', true, 'karnet', v -> idx, 'karnety', v, 'historiaZawieszenGlobalna', glob,
    'wygasa', coalesce(v_wygasa, kl."Wygasa"), 'umowa', umowa, 'dni', dni_ef, 'dni_kalendarzowe', dni_kal,
    'waznyDo', v -> idx ->> 'waznyDo', 'wypisano', n_wypis, 'zwrocono', n_zwrot);
end;
$$;
revoke all on function public.karnet_zawies(text, date, date) from public, anon;
grant execute on function public.karnet_zawies(text, date, date) to authenticated;

-- wspólne zakończenie zawieszenia w karnecie i historii (odwieszenie i koniec terminu)
create or replace function public.karnet_odwies_rdzen(p_klient_id bigint, p_karnet_id text, p_reczne boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  kl record;
  v jsonb;
  glob jsonb;
  k jsonb;
  idx integer;
  i integer;
  umowa boolean;
  s_od date;
  s_do date;
  koniec date;
  plan integer;
  fakt integer;
  zwrot integer;
  wazny date;
  pula numeric;
  suma numeric;
  bonus boolean;
  v_wygasa text;
  zmiana jsonb;
begin
  select k2.* into kl from public.klienci k2 where k2.id = p_klient_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  v := public.karnet_lista_json(kl."karnetyKlubowicza");
  for i in 0 .. jsonb_array_length(v) - 1 loop
    if jsonb_typeof(v -> i) = 'object' and (v -> i ->> 'id') = trim(p_karnet_id) then
      idx := i;
      exit;
    end if;
  end loop;
  if idx is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie ma takiego karnetu – odśwież aplikację.');
  end if;
  k := v -> idx;
  s_od := public.karnet_data(k ->> 'zawieszonyOd');
  if s_od is null then
    return jsonb_build_object('ok', false, 'powod', 'Ten karnet nie jest zawieszony.');
  end if;
  s_do := public.karnet_data(k ->> 'zawieszonyDo');
  umowa := public.karnet_zawieszenie_umowa(k);
  wazny := public.karnet_data(k ->> 'waznyDo');

  -- faktyczny koniec: dziś (wcześniejsze odwieszenie, dzień odwieszenia liczy się jako zawieszony),
  -- nie wcześniej niż początek i nie później niż planowany koniec
  koniec := case when dzis < s_od then s_od when s_do is not null and dzis > s_do then s_do else dzis end;
  if not p_reczne then
    koniec := coalesce(s_do, koniec);
  end if;
  if s_do is null then
    plan := 0;
    fakt := 0;
  elsif umowa then
    plan := case when public.karnet_zawieszenie_dni_umowy(s_od, s_do) = 0 then (s_do - s_od + 1)
                 else public.karnet_zawieszenie_dni_umowy(s_od, s_do) end;
    -- jak na stronie: zaplanowane same weekendy liczone kalendarzowo, ale zawieszenia umowy bez dnia roboczego nie ma
    fakt := case when dzis >= s_od or not p_reczne then public.karnet_zawieszenie_dni_umowy(s_od, koniec) else 0 end;
  else
    plan := s_do - s_od + 1;
    fakt := case when dzis >= s_od or not p_reczne then koniec - s_od + 1 else 0 end;
  end if;
  zwrot := greatest(0, plan - fakt);
  if not p_reczne then
    zwrot := 0;
  end if;

  if not umowa and zwrot > 0 and wazny is not null then
    wazny := wazny - zwrot;
    k := k || jsonb_build_object('waznyDo', wazny::text);
  end if;
  if umowa and zwrot > 0 then
    pula := least(30, coalesce(public.portfel_liczba(k ->> 'contractSuspensionDaysLeft'), 30) + zwrot);
    suma := greatest(0, coalesce(public.portfel_liczba(k ->> 'totalSuspendedDaysUsed'), 0) - zwrot);
    k := k || jsonb_build_object('contractSuspensionDaysLeft', round(pula)::integer, 'totalSuspendedDaysUsed', round(suma)::integer);
  end if;

  -- historia: tylko wpis tego zawieszenia (ten sam dzień początku); odwołane przed początkiem – „anulowano”
  -- (0 dni, nie liczy się do limitów zawieszeń)
  zmiana := case when p_reczne then jsonb_build_object('do', koniec::text, 'dni', fakt) else '{}'::jsonb end
            || case when p_reczne and dzis < s_od then jsonb_build_object('anulowano', true) else '{}'::jsonb end
            || jsonb_build_object('status', 'zakończone');
  k := k || jsonb_build_object('historiaZawieszen', (
         select coalesce(jsonb_agg(case when jsonb_typeof(h) = 'object' and h ->> 'status' = 'aktywne' and h ->> 'od' = s_od::text
                                        then h || zmiana
                                        else h end order by o), '[]'::jsonb)
           from jsonb_array_elements(case when jsonb_typeof(k -> 'historiaZawieszen') = 'array' then k -> 'historiaZawieszen' else '[]'::jsonb end)
                with ordinality t(h, o)));
  bonus := lower(coalesce(k ->> 'rata', '')) like '%bonus%' or coalesce(k ->> 'statusTekst', '') like '%Bonus z zawieszenia%'
           or coalesce(k ->> 'bonusActivated', '') = 'true';
  k := k || jsonb_build_object('zawieszonyOd', null, 'zawieszonyDo', null,
         'statusTekst', case when umowa and bonus then 'Umowa 12M (Bonus z zawieszenia • Ważny do: ' || coalesce(wazny::text, '') || ')'
                             when umowa then 'Umowa 12M (Rata ' || coalesce(k ->> 'rata', '0 / 12') || ' • Ważny do: ' || coalesce(wazny::text, '') || ')'
                             when wazny is not null then 'Ważny do: ' || wazny::text
                             else coalesce(k ->> 'statusTekst', 'Aktywny') end);
  v := jsonb_set(v, array[idx::text], k);

  glob := public.karnet_lista_json(kl."historiaZawieszenGlobalna");
  select coalesce(jsonb_agg(case when jsonb_typeof(g) = 'object' and g ->> 'status' = 'aktywne' and g ->> 'od' = s_od::text
                                      and coalesce(g ->> 'karnetId', '') = trim(p_karnet_id)
                                 then g || zmiana
                                 else g end order by o), '[]'::jsonb)
    into glob from jsonb_array_elements(glob) with ordinality t(g, o);

  select max(public.karnet_data(x ->> 'waznyDo'))::text into v_wygasa from jsonb_array_elements(v) x where jsonb_typeof(x) = 'object';
  update public.klienci k3
     set "karnetyKlubowicza" = v,
         "historiaZawieszenGlobalna" = case when jsonb_typeof(kl."historiaZawieszenGlobalna") is null and jsonb_array_length(glob) = 0
                                            then k3."historiaZawieszenGlobalna" else glob end,
         "Wygasa" = coalesce(v_wygasa, k3."Wygasa")
   where k3.id = kl.id;

  return jsonb_build_object('ok', true, 'karnet', k, 'karnety', v, 'historiaZawieszenGlobalna', glob,
    'wygasa', coalesce(v_wygasa, kl."Wygasa"), 'umowa', umowa, 'dni', fakt, 'zwrot_dni', zwrot,
    'waznyDo', wazny::text, 'koniec', koniec::text);
end;
$$;
revoke all on function public.karnet_odwies_rdzen(bigint, text, boolean) from public, anon, authenticated;

-- odwieszenie przed czasem (swój profil)
create or replace function public.karnet_odwies(p_karnet_id text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_id bigint;
begin
  if auth.uid() is null or v_email = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if coalesce(trim(p_karnet_id), '') = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  select min(x.id) into v_id from public.klienci x where lower(trim(x."E-mail")) = v_email;
  if v_id is null then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  return public.karnet_odwies_rdzen(v_id, p_karnet_id, true);
end;
$$;
revoke all on function public.karnet_odwies(text) from public, anon;
grant execute on function public.karnet_odwies(text) to authenticated;

-- koniec zawieszeń po terminie (serwer, co godzinę): bez zmiany dat – dni doliczono przy zawieszeniu
create or replace function public.karnet_zawieszenia_zakoncz(p_wykonaj boolean default true)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  r record;
  wynik jsonb;
  lista jsonb := '[]'::jsonb;
begin
  for r in
    select c.id, x ->> 'id' as karnet_id, x ->> 'nazwa' as nazwa, x ->> 'zawieszonyOd' as z_od, x ->> 'zawieszonyDo' as z_do
      from public.klienci c, jsonb_array_elements(public.karnet_lista_json(c."karnetyKlubowicza")) x
     where jsonb_typeof(x) = 'object' and coalesce(x ->> 'zawieszonyOd', '') <> ''
       and public.karnet_data(x ->> 'zawieszonyDo') < dzis
       and coalesce(x ->> 'id', '') <> ''
     order by c.id
  loop
    if p_wykonaj then
      wynik := public.karnet_odwies_rdzen(r.id, r.karnet_id, false);
      insert into public.karnety_bufor_dziennik (klient_id, akcja, karnet, szczegoly)
      values (r.id, 'koniec_zawieszenia', r.nazwa,
              jsonb_build_object('od', r.z_od, 'do', r.z_do, 'ok', wynik -> 'ok', 'waznyDo', wynik -> 'waznyDo', 'powod', wynik -> 'powod'));
    end if;
    lista := lista || jsonb_build_array(jsonb_build_object('klient_id', r.id, 'karnet', r.nazwa, 'od', r.z_od, 'do', r.z_do));
  end loop;
  return jsonb_build_object('ok', true, 'zakonczono', jsonb_array_length(lista), 'lista', lista);
end;
$$;
revoke all on function public.karnet_zawieszenia_zakoncz(boolean) from public, anon, authenticated;

-- harmonogram: co godzinę (minuta 5, przed buforem karnetów w minucie 7) – tylko tam, gdzie jest pg_cron
do $c$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule('karnety-zawieszenia') where exists (select 1 from cron.job where jobname = 'karnety-zawieszenia')$q$;
    execute $q$select cron.schedule('karnety-zawieszenia', '5 * * * *', 'select public.karnet_zawieszenia_zakoncz(true);')$q$;
  end if;
end
$c$;
