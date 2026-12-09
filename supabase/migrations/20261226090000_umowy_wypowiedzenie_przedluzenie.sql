-- Umowy: wypowiedzenie umowy z podpisanym przedłużeniem – 09.12.2026
--
-- Dotąd: gdy klubowicz miał już podpisane przedłużenie (bonus za zawieszenie / prorata, nowa umowa od 1. dnia
-- kolejnego miesiąca), wypowiedzenie patrzyło tylko na starą umowę i pokazywało „nie trzeba wypowiadać”.
-- Decyzja właściciela (09.12.2026): okres wypowiedzenia liczony jak zwykle (3 miesiące od 1. dnia miesiąca po złożeniu);
-- prorata to pierwszy miesiąc okresu, reszta to raty nowej umowy. Przykład: złożone 09.12.2026, prorata 13–31.01.2027,
-- nowa umowa od 01.02.2027 → umowa kończy się 31.03.2027, nowa umowa ma 2 raty (1 / 2, 2 / 2).
--
-- * umowa_wypowiedzenie_plan – nowy przypadek „przedłużenie”: koniec, liczba rat nowej umowy, prorata do zapłaty;
--   gdy okres kończy się przed startem nowej umowy (tylko „ważne powody”) – odmowa z podpowiedzią.
-- * umowa_wypowiedz – w karnecie: rata bez zmian, w przedłużeniu pole „raty” (skrócona nowa umowa), w wypowiedzeniu
--   nowa_od / nowa_raty; wpis w transakcjach i wiadomość na czacie z ratami nowej umowy.
-- * umowa_przedluzenie_krok – start nowej umowy: rata „1 / raty” (domyślnie 12); wypowiedziana – bez bonusu za zawieszenie.
--   Karnet zachowuje pole „wypowiedzenie”, więc po ostatniej racie znika dzień po końcu ważności (umowy_koniec_usun).
-- * umowa_wypowiedzenie_cofnij – przed startem nowej umowy: przedłużenie wraca do 12 rat; po starcie: „n / 12” i bonus wraca.
-- * umowy_raty_przypomnij – w treści przypomnienia rata nowej umowy z bazy („raty 1 / 2”, a nie zawsze „1 / 12”).
-- Bez zmian uprawnień. Cofnięcie: supabase/rollback/20261226090000_umowy_wypowiedzenie_przedluzenie.sql

-- 1. plan wypowiedzenia
create or replace function public.umowa_wypowiedzenie_plan(p_karnet jsonb, p_tryb text, p_dzis date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_rata text := lower(coalesce(p_karnet ->> 'rata', ''));
  v_n integer;
  v_max integer;
  w date;
  v_koniec_umowy date;
  v_koniec date;
  v_m integer := 0;
  v_nowy_max integer;
  v_cena numeric;
  v_konczy_sie boolean;
  v_bonus_dni integer := 0;
  v_p jsonb;
  v_start date;
  v_prorata numeric := 0;
begin
  if not public.umowa_karnet(p_karnet) then
    return jsonb_build_object('mozna', false, 'powod', 'To nie jest karnet na umowę.');
  end if;
  if coalesce(p_tryb, '') not in ('zwykle', 'wazne_powody', 'natychmiast') then
    return jsonb_build_object('mozna', false, 'powod', 'Nieznany rodzaj wypowiedzenia.');
  end if;
  if jsonb_typeof(p_karnet -> 'wypowiedzenie') = 'object' then
    return jsonb_build_object('mozna', false, 'wypowiedziana', true,
      'koniec', p_karnet -> 'wypowiedzenie' ->> 'koniec',
      'powod', 'Ta umowa jest już wypowiedziana – kończy się '
               || coalesce(to_char(public.karnet_data(p_karnet -> 'wypowiedzenie' ->> 'koniec'), 'DD.MM.YYYY'), '–') || '.');
  end if;
  w := public.karnet_data(p_karnet ->> 'waznyDo');
  if w is null then
    return jsonb_build_object('mozna', false, 'powod', 'Karnet nie ma daty ważności – skontaktuj się z klubem.');
  end if;
  v_max := coalesce(nullif(substring(v_rata from '/\s*([0-9]{1,3})'), '')::integer, 12);
  v_n := coalesce(substring(v_rata from '^\s*([0-9]{1,3})\s*/')::integer, 0);
  v_cena := round(coalesce(public.portfel_liczba(p_karnet ->> 'cena'), 0), 2);

  -- podpisane przedłużenie (nowa umowa jeszcze się nie zaczęła): okres wypowiedzenia liczony jak zwykle,
  -- prorata to pierwszy miesiąc okresu, reszta to raty nowej umowy (np. złożone w grudniu, prorata w styczniu,
  -- nowa umowa od lutego → koniec 31 marca, 2 raty nowej umowy) – decyzja właściciela 09.12.2026
  if jsonb_typeof(p_karnet -> 'przedluzenie') = 'object' and p_tryb <> 'natychmiast' then
    v_p := p_karnet -> 'przedluzenie';
    v_start := public.karnet_data(v_p ->> 'start');
    v_koniec_umowy := public.karnet_data(v_p ->> 'koniec');
    if v_start is null or v_koniec_umowy is null then
      return jsonb_build_object('mozna', false, 'powod', 'Brak danych nowej umowy – skontaktuj się z klubem.');
    end if;
    v_koniec := case p_tryb
                  when 'zwykle' then (date_trunc('month', p_dzis) + interval '4 months' - interval '1 day')::date
                  else (date_trunc('month', p_dzis) + interval '2 months' - interval '1 day')::date end;
    if v_koniec >= v_koniec_umowy then
      return jsonb_build_object('mozna', false, 'nie_trzeba', true, 'koniec_umowy', v_koniec_umowy,
        'powod', 'Twoja umowa kończy się ' || to_char(v_koniec_umowy, 'DD.MM.YYYY')
                 || ', czyli zanim minąłby okres wypowiedzenia – nie trzeba jej wypowiadać.');
    end if;
    if v_koniec < v_start then
      return jsonb_build_object('mozna', false,
        'powod', 'Okres wypowiedzenia kończy się ' || to_char(v_koniec, 'DD.MM.YYYY') || ', zanim zacznie się nowa umowa ('
                 || to_char(v_start, 'DD.MM.YYYY') || '). W tej sytuacji wybierz rozwiązanie ze skutkiem natychmiastowym.');
    end if;
    v_m := (extract(year from v_koniec)::integer * 12 + extract(month from v_koniec)::integer)
           - (extract(year from v_start)::integer * 12 + extract(month from v_start)::integer) + 1;
    v_cena := round(coalesce(public.portfel_liczba(v_p ->> 'cena'), v_cena, 0), 2);
    if coalesce((v_p ->> 'prorata_kwota')::numeric, 0) > 0 and coalesce(v_p ->> 'prorata_oplacona', '') <> 'true' then
      v_prorata := round((v_p ->> 'prorata_kwota')::numeric, 2);
    end if;
    return jsonb_build_object('mozna', true, 'tryb', p_tryb, 'zlozono', p_dzis,
      'okres_od', (date_trunc('month', p_dzis) + interval '1 month')::date,
      'koniec', v_koniec, 'koniec_umowy', v_koniec_umowy,
      'rata_przed', p_karnet ->> 'rata', 'rata_po', v_m || ' / ' || v_m,
      'raty_do_zaplaty', v_m, 'cena', v_cena, 'prorata_do_zaplaty', v_prorata,
      'kwota_do_zaplaty', round(v_cena * v_m + v_prorata, 2), 'bonus_dni_przepada', 0,
      'przedluzenie', true, 'nowa_od', v_start, 'nowa_raty', v_m);
  end if;

  -- umowa i tak się kończy: ostatnia rata opłacona, bonus, prorata albo podpisane przedłużenie
  v_konczy_sie := v_n >= v_max or v_rata like '%bonus%' or v_rata like '%prorata%'
                  or coalesce(p_karnet ->> 'bonusActivated', '') = 'true'
                  or jsonb_typeof(p_karnet -> 'przedluzenie') = 'object';

  if p_tryb = 'natychmiast' then
    return jsonb_build_object('mozna', true, 'tryb', p_tryb, 'zlozono', p_dzis, 'koniec', p_dzis,
      'rata_przed', p_karnet ->> 'rata', 'rata_po', greatest(v_n, 1) || ' / ' || greatest(v_n, 1),
      'raty_do_zaplaty', 0, 'cena', v_cena, 'kwota_do_zaplaty', 0);
  end if;

  if v_konczy_sie then
    return jsonb_build_object('mozna', false, 'nie_trzeba', true, 'koniec_umowy', w,
      'powod', 'Twoja umowa kończy się ' || to_char(w, 'DD.MM.YYYY')
               || ' – nie trzeba jej wypowiadać. Jeśli jej nie przedłużysz, wygaśnie sama.');
  end if;

  v_koniec_umowy := (date_trunc('month', w) + make_interval(months => v_max - v_n + 1) - interval '1 day')::date;
  v_koniec := case p_tryb
                when 'zwykle' then (date_trunc('month', p_dzis) + interval '4 months' - interval '1 day')::date
                else (date_trunc('month', p_dzis) + interval '2 months' - interval '1 day')::date end;

  if v_koniec >= v_koniec_umowy then
    return jsonb_build_object('mozna', false, 'nie_trzeba', true, 'koniec_umowy', v_koniec_umowy,
      'powod', 'Twoja umowa kończy się ' || to_char(v_koniec_umowy, 'DD.MM.YYYY')
               || ', czyli zanim minąłby okres wypowiedzenia – nie trzeba jej wypowiadać. Jeśli jej nie przedłużysz, wygaśnie sama.');
  end if;

  if w >= v_koniec then
    -- opłacona z góry dłużej niż okres wypowiedzenia: kończy się z końcem opłaconego okresu
    v_koniec := w;
  else
    v_m := (extract(year from v_koniec)::integer * 12 + extract(month from v_koniec)::integer)
           - (extract(year from w)::integer * 12 + extract(month from w)::integer);
  end if;
  v_nowy_max := v_n + v_m;

  -- dni zawieszenia (od 20.09.2026), które przepadają razem z bonusem
  if coalesce(p_karnet ->> 'bonusClaimed', '') <> 'true' then
    select coalesce(sum(greatest(coalesce(substring(coalesce(h ->> 'dni', h ->> 'planowane_dni', '0')
                                                     from '^-?[0-9]{1,4}')::integer, 0), 0)), 0)
      into v_bonus_dni
      from jsonb_array_elements(case when jsonb_typeof(p_karnet -> 'historiaZawieszen') = 'array'
                                     then p_karnet -> 'historiaZawieszen' else '[]'::jsonb end) h
     where public.karnet_data(h ->> 'od') >= date '2026-09-20';
  end if;

  return jsonb_build_object('mozna', true, 'tryb', p_tryb, 'zlozono', p_dzis,
    'okres_od', (date_trunc('month', p_dzis) + interval '1 month')::date,
    'koniec', v_koniec, 'koniec_umowy', v_koniec_umowy,
    'rata_przed', p_karnet ->> 'rata', 'rata_po', v_n || ' / ' || v_nowy_max,
    'raty_do_zaplaty', v_m, 'cena', v_cena, 'kwota_do_zaplaty', round(v_cena * v_m, 2),
    'bonus_dni_przepada', v_bonus_dni);
end;
$$;
revoke all on function public.umowa_wypowiedzenie_plan(jsonb, text, date) from public, anon, authenticated;

-- 2. złożenie wypowiedzenia
create or replace function public.umowa_wypowiedz(p_karnet_id text, p_tryb text, p_potwierdzam boolean,
                                                  p_powod text default null, p_klient_id bigint default null,
                                                  p_urzadzenie text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_admin boolean := public.is_admin();
  v_za_klienta boolean := p_klient_id is not null;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_id bigint;
  kl record;
  v jsonb;
  k jsonb;
  idx integer;
  i integer;
  v_plan jsonb;
  v_naglowki json;
  v_ip text;
  v_wid bigint;
  v_tresc text;
begin
  if auth.uid() is null then
    raise exception 'Zaloguj się, aby złożyć wypowiedzenie.' using errcode = '42501';
  end if;
  if v_za_klienta then
    if not v_admin then
      raise exception 'Wypowiedzenie za klubowicza składa tylko administrator.' using errcode = '42501';
    end if;
    v_id := p_klient_id;
  else
    select min(m) into v_id from public.moje_id_klienta() m;
  end if;
  if v_id is null then
    raise exception 'Nie znaleziono profilu klubowicza.' using errcode = 'P0002';
  end if;
  if not v_za_klienta and coalesce(p_tryb, '') <> 'zwykle' then
    raise exception 'W aplikacji składasz wypowiedzenie z 3-miesięcznym okresem. W innych sprawach (ważne powody) skontaktuj się z klubem.'
      using errcode = '42501';
  end if;
  if not coalesce(p_potwierdzam, false) then
    raise exception 'Potwierdź, że znasz skutki wypowiedzenia.' using errcode = '22023';
  end if;
  if v_za_klienta and p_tryb in ('wazne_powody', 'natychmiast') and coalesce(trim(p_powod), '') = '' then
    raise exception 'Wpisz powód rozwiązania umowy.' using errcode = '22023';
  end if;

  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = v_id for update;
  if not found then
    raise exception 'Nie znaleziono profilu klubowicza.' using errcode = 'P0002';
  end if;
  v := public.umowa_karnety_klienta(kl.karnety);
  for i in 0 .. jsonb_array_length(v) - 1 loop
    if jsonb_typeof(v -> i) = 'object' and (v -> i ->> 'id') = trim(coalesce(p_karnet_id, '')) then
      idx := i;
      exit;
    end if;
  end loop;
  if idx is null then
    raise exception 'Nie ma takiego karnetu – odśwież aplikację.' using errcode = 'P0002';
  end if;
  k := v -> idx;
  v_plan := public.umowa_wypowiedzenie_plan(k, p_tryb, dzis);
  if not coalesce((v_plan ->> 'mozna')::boolean, false) then
    raise exception '%', coalesce(v_plan ->> 'powod', 'Tej umowy nie można teraz wypowiedzieć.') using errcode = '22023';
  end if;

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  insert into public.umowy_wypowiedzenia (klient_id, karnet_id, nazwa_karnetu, tryb, zlozono, koniec, rata_przed, rata_po,
                                          powod, zlozyl, email, ip, urzadzenie, szczegoly)
  values (v_id, k ->> 'id', k ->> 'nazwa', p_tryb, dzis, (v_plan ->> 'koniec')::date, k ->> 'rata', v_plan ->> 'rata_po',
          nullif(trim(coalesce(p_powod, '')), ''), case when v_za_klienta then 'administrator' else 'klubowicz' end,
          v_email, v_ip, left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400), v_plan)
  returning id into v_wid;

  -- przygotowane przedłużenie tej umowy (czekające na podpis) przestaje obowiązywać
  update public.umowy u
     set status = 'anulowana', anulowano_at = now(), anulowal = 'wypowiedzenie umowy'
   where u.klient_id = v_id and u.status = 'do_podpisu' and u.szczegoly ->> 'karnet_id' = k ->> 'id';

  if coalesce((v_plan ->> 'przedluzenie')::boolean, false) then
    -- podpisane przedłużenie: rata obecnego karnetu bez zmian, nowa umowa skrócona do „nowa_raty” rat
    k := k || jsonb_build_object(
      'bonusClaimed', true,
      'przedluzenie', (k -> 'przedluzenie') || jsonb_build_object('raty', (v_plan ->> 'nowa_raty')::integer,
                                                                  'koniec_wypowiedzenia', v_plan ->> 'koniec'),
      'wypowiedzenie', jsonb_build_object('id', v_wid, 'tryb', p_tryb, 'zlozono', dzis, 'koniec', v_plan ->> 'koniec',
                                          'rata_przed', k ->> 'rata', 'bonusClaimed_przed', coalesce(k -> 'bonusClaimed', 'false'::jsonb),
                                          'nowa_od', v_plan ->> 'nowa_od', 'nowa_raty', (v_plan ->> 'nowa_raty')::integer));
  else
    k := k || jsonb_build_object(
      'rata', v_plan ->> 'rata_po',
      'bonusClaimed', true,
      'wypowiedzenie', jsonb_build_object('id', v_wid, 'tryb', p_tryb, 'zlozono', dzis, 'koniec', v_plan ->> 'koniec',
                                          'rata_przed', k ->> 'rata', 'bonusClaimed_przed', coalesce(k -> 'bonusClaimed', 'false'::jsonb)));
  end if;
  if p_tryb = 'natychmiast' then
    k := (k - 'przedluzenie') || jsonb_build_object('waznyDo', (dzis - 1)::text, 'statusTekst', 'Umowa rozwiązana');
  end if;
  v := jsonb_set(v, array[idx::text], k);
  update public.klienci x
     set "karnetyKlubowicza" = case when jsonb_typeof(x."karnetyKlubowicza") = 'string' then to_jsonb(v::text) else v end
   where x.id = v_id;

  insert into public.transakcje (klient_id, typ_operacji, opis)
  values (v_id, 'umowa_wypowiedzenie',
          'Wypowiedzenie umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” ('
          || case p_tryb when 'zwykle' then '3-miesięczny okres' when 'wazne_powody' then 'ważne powody, 1 miesiąc'
                         else 'ze skutkiem natychmiastowym' end
          || ', złożył: ' || case when v_za_klienta then 'administrator' else 'klubowicz' end
          || ') – koniec umowy ' || to_char((v_plan ->> 'koniec')::date, 'DD.MM.YYYY')
          || case when coalesce((v_plan ->> 'przedluzenie')::boolean, false)
                  then ', nowa umowa od ' || to_char((v_plan ->> 'nowa_od')::date, 'DD.MM.YYYY') || ' skrócona do '
                       || (v_plan ->> 'nowa_raty') || ' rat (ostatnia: ' || (v_plan ->> 'rata_po') || ').'
                  else ', rata ' || coalesce(v_plan ->> 'rata_przed', '–') || ' → ' || (v_plan ->> 'rata_po') || '.' end);

  if p_tryb = 'natychmiast' then
    perform public.umowy_koniec_usun(true, null, v_id);
  else
    v_tresc := 'Potwierdzamy przyjęcie wypowiedzenia umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” (złożone '
               || to_char(dzis, 'DD.MM.YYYY') || '). Umowa kończy się ' || to_char((v_plan ->> 'koniec')::date, 'DD.MM.YYYY') || '. '
               || case when coalesce((v_plan ->> 'przedluzenie')::boolean, false)
                       then case when coalesce((v_plan ->> 'prorata_do_zaplaty')::numeric, 0) > 0
                                 then 'Najpierw prorata (' || public.portfel_tekst((v_plan ->> 'prorata_do_zaplaty')::numeric) || '), potem n'
                                 else 'N' end
                            || 'owa umowa od ' || to_char((v_plan ->> 'nowa_od')::date, 'DD.MM.YYYY') || ' – raty do zapłaty: '
                            || (v_plan ->> 'nowa_raty') || ' (ostatnia: ' || (v_plan ->> 'rata_po') || '), płatne jak dotąd do 3. dnia miesiąca. '
                       when (v_plan ->> 'raty_do_zaplaty')::integer > 0
                       then 'Do zapłaty zostały jeszcze raty: ' || (v_plan ->> 'raty_do_zaplaty') || ' (ostatnia: '
                            || (v_plan ->> 'rata_po') || '), płatne jak dotąd do 3. dnia miesiąca. '
                       else '' end
               || 'Dni zawieszenia i bonus za zawieszenie przepadają, a w okresie wypowiedzenia nie można zawiesić karnetu.';
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_id, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  return v_plan || jsonb_build_object('ok', true, 'id', v_wid, 'klient_id', v_id);
end;
$$;
revoke all on function public.umowa_wypowiedz(text, text, boolean, text, bigint, text) from public, anon;
grant execute on function public.umowa_wypowiedz(text, text, boolean, text, bigint, text) to authenticated;

-- 3. cofnięcie wypowiedzenia
create or replace function public.umowa_wypowiedzenie_cofnij(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.umowy_wypowiedzenia;
  kl record;
  v jsonb;
  k jsonb;
  idx integer;
  i integer;
  v_n integer;
  v_max integer;
  v_rata text;
begin
  if not public.is_admin() then
    raise exception 'Wypowiedzenie cofa tylko administrator.' using errcode = '42501';
  end if;
  select * into w from public.umowy_wypowiedzenia x where x.id = p_id for update;
  if not found or w.anulowano_at is not null then
    raise exception 'Nie ma takiego wypowiedzenia albo zostało już cofnięte.' using errcode = 'P0002';
  end if;
  if w.tryb = 'natychmiast' then
    raise exception 'Rozwiązania ze skutkiem natychmiastowym nie da się cofnąć – karnet został już usunięty.' using errcode = '22023';
  end if;
  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = w.klient_id for update;
  v := public.umowa_karnety_klienta(kl.karnety);
  for i in 0 .. jsonb_array_length(v) - 1 loop
    if jsonb_typeof(v -> i) = 'object' and (v -> i -> 'wypowiedzenie' ->> 'id') = p_id::text then
      idx := i;
      exit;
    end if;
  end loop;
  if idx is null then
    raise exception 'Karnet tej umowy nie jest już w profilu – wypowiedzenia nie da się cofnąć.' using errcode = '22023';
  end if;
  k := v -> idx;
  if jsonb_typeof(k -> 'przedluzenie') = 'object' and (k -> 'wypowiedzenie') ? 'nowa_raty' then
    -- nowa umowa jeszcze się nie zaczęła: wraca pełne 12 rat, rata obecnego karnetu bez zmian
    v_rata := coalesce(k ->> 'rata', '–');
    k := (k - 'wypowiedzenie') || jsonb_build_object(
           'przedluzenie', (k -> 'przedluzenie') - 'raty' - 'koniec_wypowiedzenia',
           'bonusClaimed', coalesce(k -> 'wypowiedzenie' -> 'bonusClaimed_przed', 'false'::jsonb));
  else
    v_n := coalesce(substring(lower(coalesce(k ->> 'rata', '')) from '^\s*([0-9]{1,3})\s*/')::integer, 0);
    v_max := coalesce(nullif(substring(coalesce(k -> 'wypowiedzenie' ->> 'rata_przed', '') from '/\s*([0-9]{1,3})'), '')::integer, 12);
    v_rata := v_n || ' / ' || v_max;
    -- nowa umowa z przedłużenia już trwa: jej bonus za zawieszenie wraca (wypowiedzenie dotyczyło nowej umowy)
    k := (k - 'wypowiedzenie') || jsonb_build_object('rata', v_rata,
           'bonusClaimed', case when (k -> 'wypowiedzenie') ? 'nowa_raty' then 'false'::jsonb
                                else coalesce(k -> 'wypowiedzenie' -> 'bonusClaimed_przed', 'false'::jsonb) end);
  end if;
  v := jsonb_set(v, array[idx::text], k);
  update public.klienci x
     set "karnetyKlubowicza" = case when jsonb_typeof(x."karnetyKlubowicza") = 'string' then to_jsonb(v::text) else v end
   where x.id = w.klient_id;
  update public.umowy_wypowiedzenia x
     set anulowano_at = now(), anulowal = lower(coalesce(auth.jwt() ->> 'email', ''))
   where x.id = p_id;
  insert into public.transakcje (klient_id, typ_operacji, opis)
  values (w.klient_id, 'umowa_wypowiedzenie',
          'Cofnięto wypowiedzenie umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” z ' || to_char(w.zlozono, 'DD.MM.YYYY')
          || ' – umowa trwa dalej, rata ' || v_rata || '.');
  insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
  values (5000, 'Forma Marzeń (System)', null, w.klient_id, null,
          'Klub anulował wypowiedzenie Twojej umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” z '
          || to_char(w.zlozono, 'DD.MM.YYYY') || '. Umowa trwa dalej na dotychczasowych zasadach (rata ' || v_rata || ').',
          false, false, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'rata', v_rata);
end;
$$;
revoke all on function public.umowa_wypowiedzenie_cofnij(bigint) from public, anon;
grant execute on function public.umowa_wypowiedzenie_cofnij(bigint) to authenticated;

-- 4. kolejny krok podpisanego przedłużenia (prorata, potem rata 1 / raty)
create or replace function public.umowa_przedluzenie_krok(p_karnet jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  p jsonb := p_karnet -> 'przedluzenie';
  v_start date;
  v_wazny date;
  v_staz integer;
  v_poprz jsonb;
  v_raty integer;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    return null;
  end if;
  if coalesce((p ->> 'prorata_kwota')::numeric, 0) > 0 and coalesce(p ->> 'prorata_oplacona', '') <> 'true' then
    return jsonb_build_object(
      'etap', 'prorata', 'rata', 'Prorata', 'wazny', p ->> 'prorata_do', 'cena', (p ->> 'prorata_kwota')::numeric,
      'patch', jsonb_build_object('przedluzenie', p || jsonb_build_object('prorata_oplacona', true),
                                  'statusTekst', 'Umowa 12M (Prorata do ' || (p ->> 'prorata_do') || ' • nowa umowa od '
                                                 || (p ->> 'start') || ')'));
  end if;
  v_start := (p ->> 'start')::date;
  -- nowa umowa wypowiedziana przed startem: mniej rat (pole „raty”), bonus za zawieszenie nie przysługuje
  v_raty := coalesce(substring(coalesce(p ->> 'raty', '') from '^[0-9]{1,3}')::integer, 12);
  v_wazny := (date_trunc('month', v_start) + interval '1 month - 1 day')::date;
  v_staz := case when coalesce(p ->> 'ciaglosc', '') = 'true'
                 then coalesce(substring(coalesce(p_karnet ->> 'stazPoprzedni', '0') from '^[0-9]{1,4}')::integer, 0) + 12
                 else 0 end;
  v_poprz := case when jsonb_typeof(p_karnet -> 'poprzednieUmowy') = 'array' then p_karnet -> 'poprzednieUmowy'
                  else '[]'::jsonb end
             || jsonb_build_array(jsonb_build_object(
                  'nazwa', p_karnet -> 'nazwa', 'cena', p_karnet -> 'cena', 'umowaId', p_karnet -> 'umowaId',
                  'dataRozpoczecia', p_karnet -> 'dataRozpoczecia', 'koniec', p_karnet -> 'waznyDo',
                  'historiaZawieszen', p_karnet -> 'historiaZawieszen',
                  'totalSuspendedDaysUsed', p_karnet -> 'totalSuspendedDaysUsed',
                  'contractSuspensionDaysLeft', p_karnet -> 'contractSuspensionDaysLeft',
                  'bonusActivated', p_karnet -> 'bonusActivated', 'przedluzenie', p));
  return jsonb_build_object(
    'etap', 'start', 'rata', '1 / ' || v_raty, 'wazny', v_wazny::text, 'cena', (p ->> 'cena')::numeric,
    'patch', jsonb_build_object(
      'nazwa', p ->> 'nazwa', 'cena', public.portfel_tekst((p ->> 'cena')::numeric),
      'umowaId', p -> 'umowa_id', 'dataRozpoczecia', v_start::text, 'stazPoprzedni', v_staz,
      'contractSuspensionDaysLeft', 30, 'totalSuspendedDaysUsed', 0, 'historiaZawieszen', '[]'::jsonb,
      'bonusActivated', false, 'bonusClaimed', p ? 'raty', 'poprzednieUmowy', v_poprz,
      'zawieszonyOd', null, 'zawieszonyDo', null,
      'statusTekst', 'Umowa 12M (Rata 1 / ' || v_raty || ' • Ważny do: ' || v_wazny::text || ')'));
end;
$$;
revoke all on function public.umowa_przedluzenie_krok(jsonb) from public, anon, authenticated;

-- 5. przypomnienie o racie – rata nowej umowy z bazy
create or replace function public.umowy_raty_przypomnij(p_wykonaj boolean default true, p_teraz timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (p_teraz at time zone 'Europe/Warsaw')::date;
  godz integer := extract(hour from (p_teraz at time zone 'Europe/Warsaw'))::integer;
  dzien integer := extract(day from (p_teraz at time zone 'Europe/Warsaw'))::integer;
  pierwszy date := date_trunc('month', (p_teraz at time zone 'Europe/Warsaw'))::date;
  c record;
  v jsonb;
  k jsonb;
  krok jsonb;
  v_nazwa text;
  v_rata text;
  obecna integer;
  maks integer;
  kwota numeric;
  v_co text;
  v_kwota text;
  v_rodzaj text;
  v_klucz text;
  v_tresc text;
  lista jsonb := '[]'::jsonb;
  v_ids bigint[];
  v_tok text;
begin
  -- tylko 1. i 3. dnia miesiąca, 9:00–21:59 (podgląd w inne dni i godziny jest pusty)
  if dzien not in (1, 3) or godz < 9 or godz > 21 then
    return jsonb_build_object('wykonano', p_wykonaj, 'dzien', dzien, 'godzina', godz, 'liczba', 0, 'lista', '[]'::jsonb,
                              'poza_terminem', true);
  end if;
  v_rodzaj := case when dzien = 1 then 'rata_termin' else 'rata_ostatni_dzien' end;
  v_klucz := to_char(pierwszy, 'YYYY-MM');

  for c in
    select kl.id, kl."karnetyKlubowicza" as karnety
      from public.klienci kl
     where kl.id not in (5000, 999999999)
       and (kl.umowa_oplacona_do is null or kl.umowa_oplacona_do < pierwszy)
       and kl."karnetyKlubowicza" is not null
       and jsonb_typeof(kl."karnetyKlubowicza") in ('array', 'string')
     order by kl.id
  loop
    v := c.karnety;
    if jsonb_typeof(v) = 'string' then
      begin
        v := (v #>> '{}')::jsonb;
      exception when others then
        continue;
      end;
    end if;
    continue when v is null or jsonb_typeof(v) <> 'array';

    select e into k from jsonb_array_elements(v) e where public.umowa_karnet(e) limit 1;
    continue when k is null;
    continue when exists (select 1 from public.karnety_powiadomienia p
                           where p.klient_id = c.id and p.rodzaj = v_rodzaj and p.klucz = v_klucz);

    v_nazwa := coalesce(nullif(k ->> 'nazwa', ''), nullif(k ->> 'pass', ''), 'umowa');
    -- co jest do zapłaty: jak w aplikacji (rataUmowy) – podpisane przedłużenie (prorata / rata 1 / 12) albo kolejna rata
    krok := public.umowa_przedluzenie_krok(k);
    if krok is not null then
      kwota := coalesce((krok ->> 'cena')::numeric, 0);
      v_co := case when krok ->> 'etap' = 'prorata' then 'proraty' else 'raty ' || (krok ->> 'rata') end;
    else
      v_rata := coalesce(k ->> 'rata', '');
      obecna := coalesce(substring(v_rata from '([0-9]{1,3})\s*/\s*[0-9]{1,3}')::integer, 0);
      maks := coalesce(substring(v_rata from '[0-9]{1,3}\s*/\s*([0-9]{1,3})')::integer, 12);
      -- umowa w całości opłacona (albo w bonusie za zawieszenie) – nie ma czego płacić
      continue when v_rata ilike '%bonus%' or coalesce(k ->> 'bonusActivated', '') = 'true' or obecna >= maks;
      kwota := public.portfel_liczba(k ->> 'cena');
      if coalesce(kwota, 0) <= 0 then
        select kk.cena into kwota from public.katalog_karnetow kk
         where lower(trim(kk.nazwa)) = lower(trim(v_nazwa)) order by kk.id limit 1;
      end if;
      v_co := 'raty ' || (obecna + 1) || ' / ' || maks;
    end if;
    v_kwota := case when coalesce(kwota, 0) > 0 then ' (' || public.portfel_tekst(kwota) || ')' else '' end;

    if v_rodzaj = 'rata_termin' then
      v_tresc := '💳 Dziś termin płatności ' || v_co || ' za karnet „' || v_nazwa || '”' || v_kwota
              || '. Zapłać do 3. dnia miesiąca w zakładce Karnet, żeby uniknąć blokady zapisów.';
    else
      v_tresc := '⚠️ Dziś ostatni dzień na zapłatę ' || v_co || ' za karnet „' || v_nazwa || '”' || v_kwota
              || '. Od jutra zapisy na zajęcia zostaną zablokowane. Zapłacisz w zakładce Karnet.';
    end if;

    lista := lista || jsonb_build_array(jsonb_build_object('klient_id', c.id, 'rodzaj', v_rodzaj, 'klucz', v_klucz,
                                                           'karnet', v_nazwa, 'tresc', v_tresc));
  end loop;

  if not p_wykonaj or jsonb_array_length(lista) = 0 then
    return jsonb_build_object('wykonano', p_wykonaj, 'dzien', dzien, 'godzina', godz, 'liczba', jsonb_array_length(lista),
                              'lista', lista);
  end if;

  -- zapis w dzienniku (drugi raz ten sam klucz – pomijany) i wiadomość na czacie tylko dla nowych wpisów
  with nowe as (
    insert into public.karnety_powiadomienia (klient_id, rodzaj, klucz, karnet, tresc)
    select (y ->> 'klient_id')::bigint, y ->> 'rodzaj', y ->> 'klucz', y ->> 'karnet', y ->> 'tresc'
      from jsonb_array_elements(lista) y
    on conflict do nothing
    returning id, klient_id, tresc
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, n.klient_id, null, n.tresc, false, false, '{}'::jsonb
      from nowe n
    returning 1
  )
  select array_agg(n.id) into v_ids from nowe n;

  -- powiadomienie push przez aplikację (tylko tam, gdzie baza może wysyłać zapytania – na produkcji)
  if coalesce(array_length(v_ids, 1), 0) > 0 and exists (select 1 from pg_extension where extname = 'pg_net') then
    v_tok := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
    if v_tok is not null then
      perform net.http_post(
        url := 'https://forma-marzen.vercel.app/api/karnety-koniec',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', v_tok),
        body := jsonb_build_object('wpisy', to_jsonb(v_ids)),
        timeout_milliseconds := 60000
      );
    end if;
  end if;

  return jsonb_build_object('wykonano', true, 'dzien', dzien, 'godzina', godz, 'liczba', coalesce(array_length(v_ids, 1), 0),
                            'lista', lista);
end;
$$;
revoke all on function public.umowy_raty_przypomnij(boolean, timestamptz) from public, anon, authenticated;
