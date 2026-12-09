-- Umowy online, krok 3: przedłużenie umowy 12M online – 09.12.2026
--
-- Zasady właściciela (08–09.12.2026):
--  * W ostatnim miesiącu umowy (rata 12 / 12) i w czasie bonusu za zawieszenie klubowicz widzi dwa wybory:
--      „Przedłuż umowę” – ta sama cena (z karnetu klubowicza) i ten sam rodzaj umowy, ciągłość w „Mój bonus”
--                          zostaje (13., 14. miesiąc…),
--      „Nowa umowa”     – cena z cennika (Ustawienia → Karnety), można zmienić rodzaj; ciągłość przepada.
--  * Dni zawieszenia (liczone tylko od 20.09.2026) = bezpłatny bonus po końcu umowy. Gdy bonus nie kończy się
--    w ostatnim dniu miesiąca – prorata (płatna, od ceny klubowicza) do końca tego miesiąca. Nowa umowa zawsze
--    od 1. dnia kolejnego miesiąca. Bez zawieszeń – bez proraty, nowa umowa od razu od następnego miesiąca.
--  * Nowa umowa: raty od 1 / 12 (płatne jak zwykle do 3. dnia miesiąca), nowa pula zawieszeń 30 dni.
--  * Administrator może przygotować przedłużenie za klubowicza – klubowicz ma 3 dni na podpis.
--  * Umowa „10 / 10” (rozwiązana) i inne nie na 12 miesięcy – bez przedłużenia online.
--
-- Jak to działa:
--  * umowa_przedluzenie_plan(karnet, dzień)   – wewnętrzna: wylicza bonus, proratę, start i cenę.
--  * umowa_przedluzenie_stan(klient)          – co widzi klubowicz / administrator (plan, ceny z cennika,
--                                                umowa czekająca na podpis, podpisane przedłużenie).
--  * umowa_przedluz(karnet, typ, rodzaj, klient) – tworzy umowę do podpisu (klubowicz: dla siebie,
--                                                administrator: za klubowicza, 3 dni na podpis).
--  * umowa_podpisz – po podpisie umowy przedłużenia zapisuje ją w karnecie („przedluzenie”) i od razu
--                    włącza bezpłatny bonus za zawieszenie (jeśli jest i nie był jeszcze włączony).
--  * karnet_przedluz_rdzen (portfel i AutoPay) – gdy karnet ma podpisane przedłużenie, kolejna płatność to:
--      najpierw prorata (jeśli jest), potem rata 1 / 12 nowej umowy (nowa cena, nowa pula zawieszeń,
--      stara historia zawieszeń w „poprzednieUmowy”, staż do „Mój bonus” w „stazPoprzedni”).
--  * umowa_oplac_krok_admin – to samo dla „Opłać ratę” u administratora (gotówka / przelew).
-- Cofnięcie: supabase/rollback/20261219090000_umowy_przedluzenie.sql

-- 1. cena umowy z cennika (Ustawienia → Karnety: cena brutto, a gdy jej brak – cena)
create or replace function public.umowa_cennik(p_rodzaj text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('nazwa', k.nazwa,
                            'cena', round(coalesce(nullif(k.cena_brutto, 0), k.cena, 0), 2))
    from public.karnety k
   where coalesce(k.aktywny, true)
     and (lower(coalesce(k.typ_karnetu, '')) like '%umowa%' or lower(coalesce(k.nazwa, '')) like '%umowa%')
     and case p_rodzaj
           when 'open' then lower(k.nazwa) like '%open%'
           when 'ogolnorozwojowe' then lower(k.nazwa) ~ '(ogóln|ogoln|rozciąg|rozciag)'
           else false end
   order by k.id
   limit 1;
$$;
revoke all on function public.umowa_cennik(text) from public, anon, authenticated;

-- 2. plan przedłużenia dla karnetu umowy
create or replace function public.umowa_przedluzenie_plan(p_karnet jsonb, p_dzis date, p_bez_okna boolean default false)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_rata text := lower(coalesce(p_karnet ->> 'rata', ''));
  v_nazwa text := lower(coalesce(p_karnet ->> 'nazwa', ''));
  v_bonus boolean;
  v_max integer;
  v_n integer;
  w date;
  v_dni integer := 0;
  v_koniec date;
  v_pokryte date;
  v_eom date;
  v_cena numeric;
  v_rodzaj text;
  v_prorata_od date;
  v_prorata_do date;
  v_prorata_dni integer := 0;
  v_kwota numeric := 0;
  v_okno_od date;
  v_w_oknie boolean;
  v_powod text;
begin
  if not public.umowa_karnet(p_karnet) then
    return jsonb_build_object('mozna', false, 'powod', 'To nie jest karnet na umowę.');
  end if;
  if jsonb_typeof(p_karnet -> 'przedluzenie') = 'object' then
    return jsonb_build_object('mozna', false, 'podpisane', true, 'powod', 'Przedłużenie tej umowy jest już podpisane.');
  end if;
  v_bonus := v_rata like '%bonus%' or coalesce(p_karnet ->> 'bonusActivated', '') = 'true';
  v_max := coalesce(nullif(substring(v_rata from '/\s*([0-9]{1,3})'), '')::integer, 12);
  v_n := coalesce(substring(v_rata from '^\s*([0-9]{1,3})\s*/')::integer, 0);
  w := public.karnet_data(p_karnet ->> 'waznyDo');
  if w is null then
    return jsonb_build_object('mozna', false, 'powod', 'Karnet nie ma daty ważności – skontaktuj się z klubem.');
  end if;
  if v_max <> 12 then
    return jsonb_build_object('mozna', false, 'powod', 'Tej umowy nie przedłuża się online – skontaktuj się z klubem.');
  end if;
  if not v_bonus and v_n < v_max then
    return jsonb_build_object('mozna', false, 'trwa', true,
      'powod', 'Umowa jeszcze trwa – przedłużenie będzie możliwe w ostatnim miesiącu umowy (po opłaceniu raty 12 / 12).');
  end if;

  v_cena := round(coalesce(public.portfel_liczba(p_karnet ->> 'cena'), 0), 2);
  v_rodzaj := case when v_nazwa ~ '(ogóln|ogoln|rozciąg|rozciag)' then 'ogolnorozwojowe'
                   when v_nazwa like '%open%' then 'open' end;

  if v_bonus then
    -- bonus za zawieszenie już trwa (włączony wcześniej): pokrywa do końca ważności
    v_pokryte := w;
  else
    -- dni zawieszenia od 20.09.2026 (wcześniej zawieszeń umów nie było), jeśli bonusu jeszcze nie wykorzystano
    if coalesce(p_karnet ->> 'bonusClaimed', '') <> 'true' then
      select coalesce(sum(greatest(coalesce(substring(coalesce(h ->> 'dni', h ->> 'planowane_dni', '0')
                                                       from '^-?[0-9]{1,4}')::integer, 0), 0)), 0)
        into v_dni
        from jsonb_array_elements(case when jsonb_typeof(p_karnet -> 'historiaZawieszen') = 'array'
                                       then p_karnet -> 'historiaZawieszen' else '[]'::jsonb end) h
       where public.karnet_data(h ->> 'od') >= date '2026-09-20';
    end if;
    v_koniec := w;
    v_pokryte := w + v_dni;
  end if;

  v_eom := (date_trunc('month', v_pokryte) + interval '1 month - 1 day')::date;
  if v_pokryte < v_eom then
    v_prorata_od := v_pokryte + 1;
    v_prorata_do := v_eom;
    v_prorata_dni := v_eom - v_pokryte;
    v_kwota := round(v_cena * v_prorata_dni / extract(day from v_eom), 2);
  end if;

  -- okno wyboru: cały ostatni miesiąc umowy i okres bonusu
  v_okno_od := date_trunc('month', coalesce(v_koniec, w))::date;
  v_w_oknie := case when v_bonus then p_dzis <= v_pokryte else p_dzis between v_okno_od and v_pokryte end;

  if v_cena <= 0 then
    v_powod := 'Na karnecie brakuje ceny umowy – skontaktuj się z klubem.';
  elsif v_rodzaj is null then
    v_powod := 'Nie rozpoznano rodzaju umowy – skontaktuj się z klubem.';
  elsif not v_w_oknie and p_dzis < v_okno_od then
    v_powod := 'Przedłużenie będzie możliwe od ' || to_char(v_okno_od, 'DD.MM.YYYY') || '.';
  elsif not v_w_oknie then
    v_powod := 'Czas na przedłużenie tej umowy minął – skontaktuj się z klubem.';
  end if;

  return jsonb_build_object(
    'mozna', v_powod is null or (p_bez_okna and v_cena > 0 and v_rodzaj is not null),
    'powod', v_powod,
    'w_oknie', v_w_oknie,
    'rodzaj', v_rodzaj,
    'cena', v_cena,
    'koniec_umowy', v_koniec,
    'bonus_trwa', v_bonus,
    'bonus_dni', v_dni,
    'bonus_od', case when v_dni > 0 then v_koniec + 1 end,
    'bonus_do', case when v_dni > 0 then v_pokryte end,
    'pokryte_do', v_pokryte,
    'prorata_od', v_prorata_od,
    'prorata_do', v_prorata_do,
    'prorata_dni', v_prorata_dni,
    'prorata_kwota', v_kwota,
    'start', v_eom + 1,
    -- dni zawieszenia są, a bonus nie był włączony: klubowicz najpierw aktywuje bonus („AKTYWUJ BONUS” przy karnecie)
    'bonus_do_aktywacji', not v_bonus and v_dni > 0,
    'okno_od', v_okno_od,
    'info_od', coalesce(v_koniec, w) - 14);
end;
$$;
revoke all on function public.umowa_przedluzenie_plan(jsonb, date, boolean) from public, anon, authenticated;

-- karnety klubowicza jako tablica (zapisane też jako tekst JSON)
create or replace function public.umowa_karnety_klienta(p_karnety jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb := p_karnety;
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
revoke all on function public.umowa_karnety_klienta(jsonb) from public, anon, authenticated;

-- 3. stan przedłużenia (klubowicz – swój, administrator – wskazany klubowicz)
create or replace function public.umowa_przedluzenie_stan(p_klient_id bigint default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_id bigint;
  kl record;
  k jsonb;
  wynik jsonb := '[]'::jsonb;
  v_do_podpisu jsonb;
begin
  if p_klient_id is not null and public.is_admin() then
    v_id := p_klient_id;
  else
    select min(m) into v_id from public.moje_id_klienta() m;
  end if;
  if v_id is null then
    return jsonb_build_object('karnety', '[]'::jsonb);
  end if;
  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = v_id;
  if not found then
    return jsonb_build_object('karnety', '[]'::jsonb);
  end if;
  for k in select e from jsonb_array_elements(public.umowa_karnety_klienta(kl.karnety)) e
            where jsonb_typeof(e) = 'object' and public.umowa_karnet(e) loop
    select to_jsonb(u) - 'tresc' - 'dane_uczestnika' into v_do_podpisu
      from public.umowy u
     where u.klient_id = v_id and u.status = 'do_podpisu' and u.szczegoly ->> 'karnet_id' = k ->> 'id'
       and (u.podpisz_do is null or u.podpisz_do > now())
     order by u.id desc limit 1;
    wynik := wynik || jsonb_build_array(jsonb_build_object(
      'karnet_id', k ->> 'id',
      'nazwa', k ->> 'nazwa',
      'rata', k ->> 'rata',
      'waznyDo', k ->> 'waznyDo',
      'plan', public.umowa_przedluzenie_plan(k, dzis),
      'przedluzenie', k -> 'przedluzenie',
      'do_podpisu', v_do_podpisu));
  end loop;
  return jsonb_build_object(
    'dzis', dzis,
    'karnety', wynik,
    'cennik', jsonb_build_object('open', public.umowa_cennik('open'),
                                 'ogolnorozwojowe', public.umowa_cennik('ogolnorozwojowe')));
end;
$$;
revoke all on function public.umowa_przedluzenie_stan(bigint) from public, anon;
grant execute on function public.umowa_przedluzenie_stan(bigint) to authenticated;

-- 4. umowa przedłużenia do podpisu
create or replace function public.umowa_przedluz(p_karnet_id text, p_typ text, p_rodzaj text default null,
                                                 p_klient_id bigint default null)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_admin boolean := public.is_admin();
  v_id bigint;
  kl record;
  k jsonb;
  v_plan jsonb;
  v_rodzaj text;
  v_cena numeric;
  v_nazwa text;
  v_cennik jsonb;
  v_wzor public.umowy_wzory;
  v_start date;
  v_wynik public.umowy;
begin
  if p_klient_id is not null and v_admin then
    v_id := p_klient_id;
  elsif p_klient_id is not null and not exists (select 1 from public.moje_id_klienta() m where m = p_klient_id) then
    raise exception 'Przedłużenie za klubowicza przygotowuje administrator.' using errcode = '42501';
  else
    select coalesce(p_klient_id, min(m)) into v_id from public.moje_id_klienta() m;
  end if;
  if v_id is null then
    raise exception 'Nie znaleziono profilu klubowicza.' using errcode = 'P0002';
  end if;
  if coalesce(p_typ, '') not in ('przedluzenie', 'nowa') then
    raise exception 'Wybierz „Przedłuż umowę” albo „Nowa umowa”.' using errcode = '22023';
  end if;

  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = v_id for update;
  if not found then
    raise exception 'Nie znaleziono klubowicza.' using errcode = 'P0002';
  end if;
  select e into k from jsonb_array_elements(public.umowa_karnety_klienta(kl.karnety)) e
   where jsonb_typeof(e) = 'object' and e ->> 'id' = trim(coalesce(p_karnet_id, '')) limit 1;
  if k is null then
    raise exception 'Nie znaleziono karnetu umowy.' using errcode = 'P0002';
  end if;
  -- administrator może przygotować przedłużenie także poza oknem (np. kilka dni po końcu bonusu)
  v_plan := public.umowa_przedluzenie_plan(k, dzis, v_admin and p_klient_id is not null);
  if not coalesce((v_plan ->> 'mozna')::boolean, false) then
    raise exception '%', coalesce(v_plan ->> 'powod', 'Tej umowy nie można teraz przedłużyć.') using errcode = '22023';
  end if;
  -- klubowicz z niewłączonym bonusem za zawieszenie: najpierw „AKTYWUJ BONUS”, potem przedłużenie (prorata od końca bonusu).
  -- Administrator przygotowujący za klubowicza – bez tego warunku (bonus włączy się przy podpisie).
  if coalesce((v_plan ->> 'bonus_do_aktywacji')::boolean, false) and not (v_admin and p_klient_id is not null) then
    raise exception 'Najpierw aktywuj bonus za zawieszenie (przycisk „AKTYWUJ BONUS” przy karnecie), a potem przedłuż umowę – wtedy system przeliczy proratę.'
      using errcode = '22023';
  end if;
  v_start := (v_plan ->> 'start')::date;

  if p_typ = 'przedluzenie' then
    v_rodzaj := v_plan ->> 'rodzaj';
    v_cena := (v_plan ->> 'cena')::numeric;
    v_nazwa := k ->> 'nazwa';
  else
    v_rodzaj := coalesce(nullif(p_rodzaj, ''), v_plan ->> 'rodzaj');
    if v_rodzaj not in ('open', 'ogolnorozwojowe') then
      raise exception 'Wybierz rodzaj nowej umowy.' using errcode = '22023';
    end if;
    v_cennik := public.umowa_cennik(v_rodzaj);
    v_cena := coalesce((v_cennik ->> 'cena')::numeric, 0);
    v_nazwa := case when v_rodzaj = v_plan ->> 'rodzaj' then k ->> 'nazwa' else coalesce(v_cennik ->> 'nazwa', k ->> 'nazwa') end;
  end if;
  if coalesce(v_cena, 0) <= 0 then
    raise exception 'Cena tej umowy w cenniku wynosi 0 zł – klub musi ją najpierw ustawić.' using errcode = '22023';
  end if;
  select * into v_wzor from public.umowy_wzory w where w.rodzaj = v_rodzaj and w.aktywny order by w.wersja desc limit 1;
  if not found then
    raise exception 'Brak wzoru umowy dla tego rodzaju.' using errcode = 'P0002';
  end if;

  -- wcześniejszy wybór dla tego karnetu (np. najpierw „Przedłuż”, potem „Nowa umowa”) – anulowany
  update public.umowy u
     set status = 'anulowana', anulowano_at = now(), anulowal = 'zmiana wyboru'
   where u.klient_id = v_id and u.status = 'do_podpisu' and u.szczegoly ->> 'karnet_id' = k ->> 'id';
  if exists (select 1 from public.umowy u where u.klient_id = v_id and u.status = 'do_podpisu'
              and (u.podpisz_do is null or u.podpisz_do > now())) then
    raise exception 'Czeka już inna umowa do podpisu – najpierw ją podpisz albo poproś klub o anulowanie.'
      using errcode = '23505';
  end if;

  insert into public.umowy (klient_id, rodzaj, typ, wzor_id, cena_miesieczna, data_od, data_do, szczegoly,
                            podpisz_do, utworzyl)
  values (v_id, v_rodzaj, p_typ, v_wzor.id, round(v_cena, 2), v_start,
          (v_start + interval '12 months' - interval '1 day')::date,
          jsonb_build_object('karnet_id', k ->> 'id', 'nazwa_karnetu', v_nazwa, 'poprzednia_cena', v_plan -> 'cena',
                             'poprzedni_rodzaj', v_plan -> 'rodzaj', 'plan', v_plan,
                             'przygotowal', case when v_admin and p_klient_id is not null then 'administrator' else 'klubowicz' end),
          case when v_admin and p_klient_id is not null then now() + interval '3 days' else now() + interval '1 day' end,
          lower(coalesce(auth.jwt() ->> 'email', '')))
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_przedluz(text, text, text, bigint) from public, anon;
grant execute on function public.umowa_przedluz(text, text, text, bigint) to authenticated;

-- 5. po podpisie: przedłużenie zapisane w karnecie + bonus za zawieszenie
create or replace function public.umowa_przedluzenie_zastosuj(p_umowa public.umowy)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  kl record;
  v jsonb;
  k jsonb;
  nowy jsonb;
  lista jsonb := '[]'::jsonb;
  v_plan jsonb;
  v_dni integer;
  v_bonus_do date;
  v_max date;
begin
  select x.id, x."karnetyKlubowicza" as karnety, x.umowa_oplacona_do into kl
    from public.klienci x where x.id = p_umowa.klient_id for update;
  v := public.umowa_karnety_klienta(kl.karnety);
  select e into k from jsonb_array_elements(v) e
   where jsonb_typeof(e) = 'object' and e ->> 'id' = p_umowa.szczegoly ->> 'karnet_id' limit 1;
  if k is null then
    raise exception 'Nie znaleziono karnetu, którego dotyczy ta umowa – skontaktuj się z klubem.' using errcode = 'P0002';
  end if;
  v_plan := public.umowa_przedluzenie_plan(k, dzis, true);
  if not coalesce((v_plan ->> 'mozna')::boolean, false) then
    raise exception '%', coalesce(v_plan ->> 'powod', 'Tej umowy nie można już przedłużyć.') using errcode = '22023';
  end if;
  if (v_plan ->> 'start')::date <> p_umowa.data_od then
    raise exception 'Warunki przedłużenia się zmieniły – zamknij okno i wybierz przedłużenie jeszcze raz.' using errcode = '22023';
  end if;

  v_dni := coalesce((v_plan ->> 'bonus_dni')::integer, 0);
  nowy := k || jsonb_build_object('przedluzenie', jsonb_build_object(
    'umowa_id', p_umowa.id,
    'typ', p_umowa.typ,
    'rodzaj', p_umowa.rodzaj,
    'nazwa', coalesce(p_umowa.szczegoly ->> 'nazwa_karnetu', k ->> 'nazwa'),
    'cena', p_umowa.cena_miesieczna,
    'start', p_umowa.data_od,
    'koniec', p_umowa.data_do,
    'ciaglosc', p_umowa.typ = 'przedluzenie',
    'bonus_dni', v_dni,
    'prorata_od', v_plan -> 'prorata_od',
    'prorata_do', v_plan -> 'prorata_do',
    'prorata_kwota', coalesce((v_plan ->> 'prorata_kwota')::numeric, 0),
    'prorata_oplacona', coalesce((v_plan ->> 'prorata_kwota')::numeric, 0) <= 0,
    'podpisano', dzis));
  if v_dni > 0 and not coalesce((v_plan ->> 'bonus_trwa')::boolean, false) then
    v_bonus_do := (v_plan ->> 'bonus_do')::date;
    nowy := nowy || jsonb_build_object(
      'rata', 'Bonus / 12', 'waznyDo', v_bonus_do::text, 'bonusActivated', true, 'bonusClaimed', true,
      'statusTekst', 'Bonus z zawieszenia (+' || v_dni || ' dni) • Ważny do: ' || v_bonus_do::text,
      'historiaPrzedluzen', case when jsonb_typeof(k -> 'historiaPrzedluzen') = 'array' then k -> 'historiaPrzedluzen'
                                 else '[]'::jsonb end
                            || jsonb_build_array(jsonb_build_object('data', dzis::text, 'staraWaznosc', k -> 'waznyDo',
                                 'nowaWaznosc', v_bonus_do::text, 'rata', 'Bonus / 12', 'cena', '0.00 PLN',
                                 'rabat', 'Bonus za zawieszenie (przy przedłużeniu umowy)')));
  end if;

  for k in select e from jsonb_array_elements(v) e loop
    if jsonb_typeof(k) = 'object' and k ->> 'id' = p_umowa.szczegoly ->> 'karnet_id' then
      lista := lista || jsonb_build_array(nowy);
    else
      lista := lista || jsonb_build_array(k);
    end if;
  end loop;
  select max(public.karnet_data(x ->> 'waznyDo')) into v_max from jsonb_array_elements(lista) x where jsonb_typeof(x) = 'object';

  update public.klienci x
     set "karnetyKlubowicza" = lista,
         "Wygasa" = coalesce(v_max::text, x."Wygasa"),
         umowa_oplacona_do = case when v_bonus_do is not null then greatest(coalesce(x.umowa_oplacona_do, v_bonus_do), v_bonus_do)
                                  else x.umowa_oplacona_do end
   where x.id = kl.id;

  if v_bonus_do is not null then
    insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel)
    values (kl.id, 'bonus_zawieszenia_12m', 0,
            'Aktywowano bezpłatny okres bonusowy (+' || v_dni || ' dni) z tytułu wykorzystanego zawieszenia dla umowy 12M: '
              || coalesce(nowy ->> 'nazwa', '') || ' (przy przedłużeniu umowy)', 0, 0);
  end if;
end;
$$;
revoke all on function public.umowa_przedluzenie_zastosuj(public.umowy) from public, anon, authenticated;

-- 6. kolejny krok płatności karnetu z podpisanym przedłużeniem: prorata, potem rata 1 / 12 nowej umowy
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
    'etap', 'start', 'rata', '1 / 12', 'wazny', v_wazny::text, 'cena', (p ->> 'cena')::numeric,
    'patch', jsonb_build_object(
      'nazwa', p ->> 'nazwa', 'cena', public.portfel_tekst((p ->> 'cena')::numeric),
      'umowaId', p -> 'umowa_id', 'dataRozpoczecia', v_start::text, 'stazPoprzedni', v_staz,
      'contractSuspensionDaysLeft', 30, 'totalSuspendedDaysUsed', 0, 'historiaZawieszen', '[]'::jsonb,
      'bonusActivated', false, 'bonusClaimed', false, 'poprzednieUmowy', v_poprz,
      'zawieszonyOd', null, 'zawieszonyDo', null,
      'statusTekst', 'Umowa 12M (Rata 1 / 12 • Ważny do: ' || v_wazny::text || ')'));
end;
$$;
revoke all on function public.umowa_przedluzenie_krok(jsonb) from public, anon, authenticated;

-- 7. podpis – tylko sam klubowicz (jak w kroku 2; po podpisie umowy przedłużenia – zapis w karnecie)
create or replace function public.umowa_podpisz(p_umowa_id bigint, p_zgoda_umowa boolean, p_zgoda_start boolean,
                                                p_oswiadczenie boolean, p_urzadzenie text default null)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  u public.umowy;
  v_tresc text;
  v_dane jsonb;
  v_teraz timestamptz := now();
  v_naglowki json;
  v_ip text;
  v_wynik public.umowy;
begin
  select * into u from public.umowy x where x.id = p_umowa_id for update;
  if not found or u.klient_id is null or not exists (select 1 from public.moje_id_klienta() m where m = u.klient_id) then
    raise exception 'Umowę podpisuje tylko sam klubowicz w swojej aplikacji.' using errcode = '42501';
  end if;
  if u.status <> 'do_podpisu' then
    raise exception 'Ta umowa nie czeka na podpis.' using errcode = '22023';
  end if;
  if u.podpisz_do is not null and u.podpisz_do < v_teraz then
    raise exception 'Czas na podpisanie tej umowy minął – skontaktuj się z klubem.' using errcode = '22023';
  end if;
  if not (coalesce(p_zgoda_umowa, false) and coalesce(p_zgoda_start, false) and coalesce(p_oswiadczenie, false)) then
    raise exception 'Zaznacz obie zgody i oświadczenie o prawdziwości danych.' using errcode = '22023';
  end if;
  v_dane := public.umowa_dane_uczestnika(u.klient_id);
  if coalesce(v_dane ->> 'pesel', '') = '' then
    raise exception 'Najpierw uzupełnij dane do umowy (PESEL, dowód osobisty, adres).' using errcode = '22023';
  end if;
  if coalesce(v_dane ->> 'imie', '') = '' or coalesce(v_dane ->> 'nazwisko', '') = '' then
    raise exception 'W profilu brakuje imienia lub nazwiska – skontaktuj się z klubem.' using errcode = '22023';
  end if;

  select w.tresc into v_tresc from public.umowy_wzory w where w.id = u.wzor_id;
  v_tresc := public.umowa_wypelnij(v_tresc, v_dane, u.cena_miesieczna, u.data_od, v_teraz);

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  update public.umowy x
     set status = 'podpisana',
         dane_uczestnika = v_dane,
         tresc = v_tresc,
         tresc_sha256 = encode(sha256(convert_to(v_tresc, 'UTF8')), 'hex'),
         zgoda_umowa = true,
         zgoda_start_przed_14_dni = true,
         oswiadczenie_dane_prawdziwe = true,
         podpisano_at = v_teraz,
         podpis_email = lower(coalesce(auth.jwt() ->> 'email', '')),
         podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400)
   where x.id = u.id
  returning * into v_wynik;
  -- umowa przedłużenia (krok 3): zapis w karnecie i bonus za zawieszenie – razem z podpisem
  if v_wynik.szczegoly ? 'karnet_id' then
    perform public.umowa_przedluzenie_zastosuj(v_wynik);
  end if;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) to authenticated;

-- 8a. rdzeń przedłużenia karnetu (portfel i AutoPay) – jak dotąd, plus podpisane przedłużenie umowy
create or replace function public.karnet_przedluz_rdzen(
  p_klient_id bigint, p_karnet_id text, p_cena numeric, p_karnet jsonb, p_profil jsonb, p_kod_id uuid,
  p_autopay numeric, p_zamowienie text, p_proba boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  rok integer := extract(year from (now() at time zone 'Europe/Warsaw'))::integer;
  kl record;
  ka record;
  kod record;
  tier record;
  v jsonb;
  lista jsonb := '[]'::jsonb;
  k jsonb;
  stary jsonb;
  nowy jsonb;
  umowa boolean;
  bonus boolean := false;
  znaleziony boolean := false;
  baza numeric;
  proc numeric := 0;
  proc_ur numeric := 0;
  proc_amb numeric := 0;
  v_ciagl numeric := 0;
  stal numeric;
  dno numeric;
  v_cena numeric := round(coalesce(p_cena, -1), 2);
  v_portfel numeric;
  dlug text;
  dni integer;
  start date;
  stara_data date;
  wazny date;
  max_wazny date;
  rata_n integer := 0;
  rata_max integer := 12;
  nast_rata text;
  dni_zaw integer := 0;
  v_cykl_k integer;
  v_cykl_n integer;
  v_rabat integer;
  v_cykl integer;
  v_tier bigint;
  v_amb_tier bigint;
  v_liczba integer;
  v_cel text;
  v_urodz date;
  etykieta text := left(coalesce(p_profil ->> 'etykieta', ''), 120);
  v_typ text;
  v_opis text;
  v_kod text;
  trans_id bigint;
  zm jsonb := '{}'::jsonb;
  wpis jsonb;
  v_autopay numeric := round(coalesce(p_autopay, 0), 2);
  v_z_portfela numeric;
  v_szczegoly text;
  krok jsonb;
begin
  if coalesce(trim(p_karnet_id), '') = '' or v_cena < 0 or jsonb_typeof(coalesce(p_karnet, '{}'::jsonb)) <> 'object' then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;

  -- swój profil (zablokowany do końca operacji)
  select k2.* into kl from public.klienci k2
   where k2.id = p_klient_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;

  -- podwójne kliknięcie: druga operacja czeka na blokadę profilu i widzi pierwszą
  -- (nie dotyczy sprawdzenia przed AutoPay ani rozliczenia AutoPay – to chroni numer zamówienia)
  if p_zamowienie is null and not p_proba and exists (select 1 from public.transakcje t
              where t.klient_id = kl.id and t.created_at > now() - interval '10 seconds'
                and t.typ_operacji in ('oplata_raty_12m', 'zakup_karnetu', 'bonus_zawieszenia_12m')) then
    return jsonb_build_object('ok', false, 'powod', 'operacja już wykonana');
  end if;

  -- aktualna lista karnetów z bazy (zapisana też jako tekst JSON) i karnet do przedłużenia
  v := kl."karnetyKlubowicza";
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      v := null;
    end;
  end if;
  if jsonb_typeof(v) <> 'array' then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiego karnetu');
  end if;
  select x into stary from jsonb_array_elements(v) x
   where jsonb_typeof(x) = 'object' and x ->> 'id' = trim(p_karnet_id) limit 1;
  if stary is null then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiego karnetu');
  end if;
  umowa := public.umowa_karnet(stary);
  if not umowa and public.automat_karnet_ilosciowy(stary) then
    return jsonb_build_object('ok', false, 'powod', 'karnetu na wejścia nie przedłuża się – kup nowy');
  end if;

  select * into ka from public.karnety where nazwa = stary ->> 'nazwa' order by coalesce(aktywny, true) desc, id limit 1;
  stara_data := public.karnet_data(stary ->> 'waznyDo');

  if umowa and jsonb_typeof(stary -> 'przedluzenie') = 'object' then
    -- podpisane przedłużenie umowy (krok 3 umów): najpierw prorata, potem rata 1 / 12 nowej umowy
    krok := public.umowa_przedluzenie_krok(stary);
    baza := round(coalesce((krok ->> 'cena')::numeric, 0), 2);
    nast_rata := krok ->> 'rata';
    wazny := (krok ->> 'wazny')::date;
    if baza <= 0 or wazny is null then
      return jsonb_build_object('ok', false, 'powod', 'brak danych przedłużenia umowy – skontaktuj się z klubem');
    end if;
  elsif umowa then
    baza := round(coalesce(public.portfel_liczba(stary ->> 'cena'), 0), 2);
    rata_max := coalesce(nullif(substring(coalesce(stary ->> 'rata', '') from '/\s*([0-9]{1,3})'), '')::integer, 12);
    if lower(coalesce(stary ->> 'rata', '')) like '%bonus%' or coalesce(stary ->> 'bonusActivated', '') = 'true'
       or coalesce(stary ->> 'statusTekst', '') like '%Bonus z zawieszenia%' then
      return jsonb_build_object('ok', false, 'powod', 'umowa jest w całości opłacona');
    end if;
    rata_n := coalesce(substring(coalesce(stary ->> 'rata', '') from '^\s*([0-9]{1,3})\s*/')::integer, 0);
    if rata_n >= rata_max then
      -- bonus za zawieszenie: dni z historii zawieszeń (albo zapisana suma), raz
      select coalesce(sum(coalesce(substring(coalesce(h ->> 'dni', h ->> 'planowane_dni', '0') from '^-?[0-9]{1,4}')::integer, 0)), 0)
        into dni_zaw
        from jsonb_array_elements(case when jsonb_typeof(stary -> 'historiaZawieszen') = 'array'
                                       then stary -> 'historiaZawieszen' else '[]'::jsonb end) h;
      if dni_zaw <= 0 then
        dni_zaw := coalesce(substring(coalesce(stary ->> 'totalSuspendedDaysUsed', '0') from '^[0-9]{1,4}')::integer, 0);
      end if;
      if dni_zaw <= 0 or coalesce(stary ->> 'bonusClaimed', '') = 'true' then
        return jsonb_build_object('ok', false, 'powod', 'umowa jest w całości opłacona');
      end if;
      bonus := true;
      baza := 0;
      wazny := greatest(dzis, coalesce(stara_data, dzis)) + dni_zaw;
      nast_rata := 'Bonus / ' || rata_max;
    else
      nast_rata := (rata_n + 1) || ' / ' || rata_max;
      -- koniec następnego miesiąca po obecnej ważności (gdy już minęła – koniec bieżącego), jak na stronie
      wazny := case when stara_data is not null and stara_data >= dzis
                    then (date_trunc('month', stara_data) + interval '2 month - 1 day')::date
                    else (date_trunc('month', dzis) + interval '1 month - 1 day')::date end;
    end if;
  else
    baza := round(coalesce(ka.cena_brutto, ka.cena, public.portfel_liczba(stary ->> 'cena'), 0), 2);
    dlug := lower(coalesce(ka.dlugosc, stary ->> 'dlugosc', stary ->> 'limitCzasowy', '1 miesiąc'));
    if dlug ~ '(rok|12 m)' then dni := 366;
    elsif dlug ~ '([0-9]+)\s*dni' then dni := (regexp_match(dlug, '([0-9]+)\s*dni'))[1]::integer;
    elsif dlug ~ '([0-9]+)\s*m' then dni := (regexp_match(dlug, '([0-9]+)\s*m'))[1]::integer * 31;
    else dni := 31;
    end if;
    start := greatest(dzis, coalesce(stara_data, dzis));
    wazny := public.karnet_data(p_karnet ->> 'waznyDo');
    if wazny is null or wazny <= start or wazny > start + dni + 1 then
      return jsonb_build_object('ok', false, 'powod', 'nieprawidłowa data ważności');
    end if;
  end if;

  -- rabat za ciągłość (jak na stronie): zapisany rabat albo poziom z cyklu karnetów, najwyżej 25%
  if not umowa and baza > 150 and not coalesce(kl."hasLostContinuity", false)
     and not coalesce(kl.has_lost_continuity, false) then
    select coalesce(max(coalesce(substring(x ->> 'cykl' from '^[0-9]{1,4}')::integer, 1)), 0) into v_liczba
      from jsonb_array_elements(v) x
     where jsonb_typeof(x) = 'object' and not public.umowa_karnet(x)
       and coalesce(public.portfel_liczba(x ->> 'cena'), 0) > 150;
    if v_liczba > 0 then
      v_ciagl := least(25, greatest(
        coalesce(kl.rabat, 0),
        case when v_liczba = 1 then 2 when v_liczba = 2 then 4 else least(25, 4 + (v_liczba - 2)) end
          + coalesce(kl.system_discount_offset, 0),
        0));
    end if;
  end if;

  -- najniższa dozwolona cena
  if bonus then
    dno := 0;
  elsif p_kod_id is not null then
    select * into kod from public.kody_rabatowe where id = p_kod_id for update;
    if not found or not coalesce(kod.aktywny, false)
       or (kod.data_zakonczenia is not null and kod.data_zakonczenia < dzis)
       or not (coalesce(kod.wszystkie_karnety, false)
               or (stary ->> 'nazwa') = any (coalesce(kod.wybrane_karnety::text[], '{}'::text[]))
               or (ka.id is not null and ka.id::text = any (coalesce(kod.wybrane_karnety::text[], '{}'::text[]))))
       or (coalesce(kod.limit_ogolny, 0) > 0 and coalesce(kod.wykorzystano_ogolnie, 0) >= kod.limit_ogolny)
       or (coalesce(kod.limit_na_osobe, 0) > 0 and (select count(*) from public.kody_rabatowe_uzycia u
                                                     where u.kod_id = kod.id and u.klient_id = kl.id) >= kod.limit_na_osobe) then
      return jsonb_build_object('ok', false, 'powod', 'kod rabatowy jest nieważny');
    end if;
    v_kod := kod.kod;
    dno := case when kod.typ_znizki = 'procentowa' then baza * (1 - coalesce(kod.wartosc_znizki, 0) / 100)
                else baza - coalesce(kod.wartosc_znizki, 0) end;
  else
    -- urodziny: 5 dni od dnia urodzin (z zapasem 1 dnia na strefę czasu), raz w roku
    if coalesce(kl.urodziny_rabat_rok, 0) <> rok then
      v_cel := trim(coalesce(kl."Urodziny", ''));
      v_urodz := null;
      begin
        if v_cel ~ '^[0-9]{4}[-./][0-9]{1,2}[-./][0-9]{1,2}' then
          v_urodz := make_date(rok, split_part(translate(v_cel, './', '--'), '-', 2)::integer,
                                    split_part(split_part(translate(v_cel, './', '--'), '-', 3), ' ', 1)::integer);
        elsif v_cel ~ '^[0-9]{1,2}[-./][0-9]{1,2}[-./][0-9]{2,4}' then
          v_urodz := make_date(rok, split_part(translate(v_cel, './', '--'), '-', 2)::integer,
                                    split_part(translate(v_cel, './', '--'), '-', 1)::integer);
        end if;
      exception when others then
        v_urodz := make_date(rok, 3, 1); -- 29 lutego w roku nieprzestępnym
      end;
      if v_urodz is not null and dzis - v_urodz between -1 and 5 then
        proc_ur := 20;
      end if;
    end if;
    stal := coalesce(nullif(regexp_replace(coalesce(kl.discount, ''), '[^0-9.]', '', 'g'), '')::numeric, 0);
    if stal > 0 then
      proc := proc + stal;
    else
      proc := proc + v_ciagl;
    end if;
    -- program ambasadora: najwyższy osiągnięty próg własnych zaliczonych poleceń, jednorazowo, tylko karnet z progu
    select count(*) into v_liczba from public.referrals r where r.referrer_id = kl.id and r.is_qualified;
    if v_liczba > 0 then
      select t.id, t.ambassador_discount_percent, t.target_pass_name into tier
        from public.ambassador_tiers t
       where coalesce(t.is_active, true) and t.required_referrals <= v_liczba
       order by t.required_referrals desc, t.ambassador_discount_percent desc limit 1;
      if found and tier.id is distinct from kl.ambassador_claimed_tier_id then
        v_cel := lower(trim(coalesce(tier.target_pass_name, 'all')));
        if v_cel in ('all', '') or strpos(lower(stary ->> 'nazwa'), v_cel) > 0 then
          proc_amb := coalesce(tier.ambassador_discount_percent, 0);
          v_amb_tier := tier.id;
        end if;
      end if;
    end if;
    -- rabat powitalny osoby z polecenia: próg polecającego, tylko przed pierwszym płatnym karnetem
    if kl.referred_by is not null and not exists (
         select 1 from jsonb_array_elements(v) x
          where coalesce(nullif(regexp_replace(coalesce(x ->> 'cena', '0'), '[^0-9.]', '', 'g'), '')::numeric, 0) > 0) then
      select count(*) into v_liczba from public.referrals r where r.referrer_id = kl.referred_by and r.is_qualified;
      select t.id, t.referee_discount_percent, t.target_pass_name into tier
        from public.ambassador_tiers t
       where coalesce(t.is_active, true)
       order by (t.required_referrals <= v_liczba) desc,
                case when t.required_referrals <= v_liczba then t.required_referrals end desc nulls last,
                t.required_referrals asc, t.referee_discount_percent desc
       limit 1;
      if found then
        v_cel := lower(trim(coalesce(tier.target_pass_name, 'all')));
        if v_cel in ('all', '') or strpos(lower(stary ->> 'nazwa'), v_cel) > 0 then
          proc := proc + coalesce(tier.referee_discount_percent, 0);
        end if;
      end if;
    end if;
    dno := baza * (1 - least(proc + proc_ur + proc_amb, 100) / 100);
  end if;
  dno := greatest(round(dno, 2), 0);
  if v_cena < dno - 0.01 or v_cena > baza + 0.01 then
    return jsonb_build_object('ok', false, 'powod', 'nieprawidłowa cena', 'cena_oferta', baza, 'cena_min', dno);
  end if;

  -- część przez AutoPay (tylko przy płatności z numerem zamówienia), reszta z portfela (stan ujemny = brak środków)
  if v_autopay < 0 or v_autopay > v_cena + 0.005 or (p_zamowienie is null and v_autopay > 0) then
    return jsonb_build_object('ok', false, 'powod', 'nieprawidłowa kwota płatności', 'cena', v_cena, 'kwota', v_autopay);
  end if;
  v_z_portfela := greatest(round(v_cena - v_autopay, 2), 0);
  v_portfel := coalesce(public.portfel_liczba(kl."Portfel"), kl.portfel, 0);
  if v_z_portfela > 0 and v_portfel < v_z_portfela then
    return jsonb_build_object('ok', false, 'powod', 'brak środków w portfelu', 'portfel', v_portfel, 'kwota', v_z_portfela);
  end if;

  -- sprawdzenie przed płatnością AutoPay: wszystko się zgadza, nic nie zapisujemy
  if p_proba then
    return jsonb_build_object('ok', true, 'proba', true, 'nazwa', stary ->> 'nazwa', 'umowa', umowa, 'cena', v_cena,
      'kwota_autopay', v_autopay, 'z_portfela', v_z_portfela, 'waznyDo', wazny::text, 'rata', nast_rata);
  end if;

  -- przedłużony karnet: kluczowe pola ustala baza, opis statusu i etykieta rabatu od strony
  v_cykl_k := coalesce(substring(stary ->> 'cykl' from '^[0-9]{1,4}')::integer, 1);
  v_cykl_n := coalesce(substring(p_karnet ->> 'cykl' from '^[0-9]{1,4}')::integer, v_cykl_k + 1);
  wpis := jsonb_build_object('data', dzis::text, 'staraWaznosc', stary -> 'waznyDo', 'nowaWaznosc', wazny::text,
            'cena', public.portfel_tekst(v_cena), 'rabat', etykieta,
            'portfelUzyto', case when v_z_portfela > 0 then to_jsonb(public.portfel_tekst(v_z_portfela)) else 'null'::jsonb end,
            'usedCode', case when v_kod is not null then to_jsonb(v_kod) else 'null'::jsonb end);
  if umowa then
    wpis := wpis || jsonb_build_object('rata', nast_rata);
  end if;
  if v_autopay > 0 then
    wpis := wpis || jsonb_build_object('metodaPlatnosci', 'AutoPay', 'autopayUzyto', public.portfel_tekst(v_autopay));
  end if;
  nowy := stary || jsonb_build_object(
            'waznyDo', wazny::text,
            'historiaPrzedluzen', case when jsonb_typeof(stary -> 'historiaPrzedluzen') = 'array'
                                       then stary -> 'historiaPrzedluzen' else '[]'::jsonb end || jsonb_build_array(wpis));
  if jsonb_typeof(p_karnet -> 'statusTekst') = 'string' and krok is null then
    nowy := nowy || jsonb_build_object('statusTekst', left(p_karnet ->> 'statusTekst', 300));
  elsif umowa and not bonus then
    nowy := nowy || jsonb_build_object('statusTekst', 'Umowa 12M (Rata ' || nast_rata || ' • Ważny do: ' || wazny::text || ')');
  end if;
  if umowa then
    nowy := nowy || jsonb_build_object('rata', nast_rata, 'cykl', 1, 'isContract12M', true, 'znizkaProcentowa', '',
                                       'blokadaDo', null, 'powodBlokady', null);
    if bonus then
      nowy := nowy || jsonb_build_object('bonusActivated', true, 'bonusClaimed', true, 'totalSuspendedDaysUsed', dni_zaw);
    end if;
    if krok is not null then
      nowy := nowy || (krok -> 'patch');
      if krok ->> 'etap' = 'start' then
        nowy := nowy - 'przedluzenie';
      end if;
    end if;
  else
    nowy := nowy || jsonb_build_object('cena', public.portfel_tekst(v_cena),
                                       'cykl', least(greatest(v_cykl_n, 1), v_cykl_k + 1),
                                       'rata', coalesce(stary ->> 'rata', '1 / 1'),
                                       'znizkaProcentowa', etykieta);
  end if;

  for k in select * from jsonb_array_elements(v) loop
    if not znaleziony and jsonb_typeof(k) = 'object' and k ->> 'id' = trim(p_karnet_id) then
      lista := lista || jsonb_build_array(nowy);
      znaleziony := true;
    else
      lista := lista || jsonb_build_array(k);
    end if;
  end loop;
  select max(public.karnet_data(x ->> 'waznyDo')) into max_wazny
    from jsonb_array_elements(lista) x where jsonb_typeof(x) = 'object';

  -- pola profilu: tylko w granicach jednego kroku
  zm := jsonb_build_object('karnetyKlubowicza', lista, 'Wygasa', coalesce(max_wazny::text, wazny::text));
  if not bonus then
    zm := zm || jsonb_build_object('Cena', public.portfel_tekst(v_cena));
  end if;
  if (p_profil ? 'rabat') and p_kod_id is null and not umowa and baza > 150 then
    v_rabat := substring(p_profil ->> 'rabat' from '^[0-9]{1,3}$')::integer;
    if v_rabat between 0 and least(25, greatest(coalesce(kl.rabat, 0), v_ciagl, 0) + 2) then
      zm := zm || jsonb_build_object('rabat', v_rabat);
    end if;
  end if;
  if (p_profil ? 'cyklCiaglosci') and p_kod_id is null and not umowa and baza > 150 then
    v_cykl := substring(p_profil ->> 'cyklCiaglosci' from '^[0-9]{1,4}$')::integer;
    if v_cykl between 1 and coalesce(kl."cyklCiaglosci", 1) + 1 then
      zm := zm || jsonb_build_object('cyklCiaglosci', v_cykl);
    end if;
    zm := zm || jsonb_build_object('hasLostContinuity', false, 'has_lost_continuity', false);
  end if;
  -- rabat urodzinowy i próg ambasadora są jednorazowe: zapisane, gdy strona je wykorzystała
  -- albo gdy bez nich cena byłaby za niska
  if proc_ur > 0 and ((p_profil ->> 'urodziny_rabat_rok') = rok::text
       or v_cena < baza * (1 - least(proc + proc_amb, 100) / 100) - 0.01) then
    zm := zm || jsonb_build_object('urodziny_rabat_rok', rok);
  end if;
  if v_amb_tier is not null and (p_profil ->> 'ambassador_claimed_tier_id' = v_amb_tier::text
       or v_cena < baza * (1 - least(proc + proc_ur, 100) / 100) - 0.01) then
    v_tier := v_amb_tier;
    zm := zm || jsonb_build_object('ambassador_claimed_tier_id', v_tier);
  end if;
  if umowa then
    zm := zm || jsonb_build_object('umowa_oplacona_do', wazny::text);
    if lower(coalesce(kl."powodBlokady", '')) ~ '(umow|wpłaty)' then
      zm := zm || jsonb_build_object('blokadaDo', null, 'powodBlokady', null);
    end if;
  end if;

  update public.klienci k3
     set "karnetyKlubowicza" = zm -> 'karnetyKlubowicza',
         "Wygasa" = zm ->> 'Wygasa',
         "Cena" = case when zm ? 'Cena' then zm ->> 'Cena' else k3."Cena" end,
         rabat = case when zm ? 'rabat' then (zm ->> 'rabat')::integer else k3.rabat end,
         "cyklCiaglosci" = case when zm ? 'cyklCiaglosci' then (zm ->> 'cyklCiaglosci')::integer else k3."cyklCiaglosci" end,
         "hasLostContinuity" = case when zm ? 'hasLostContinuity' then false else k3."hasLostContinuity" end,
         has_lost_continuity = case when zm ? 'has_lost_continuity' then false else k3.has_lost_continuity end,
         urodziny_rabat_rok = case when zm ? 'urodziny_rabat_rok' then rok else k3.urodziny_rabat_rok end,
         ambassador_claimed_tier_id = case when zm ? 'ambassador_claimed_tier_id' then v_tier else k3.ambassador_claimed_tier_id end,
         umowa_oplacona_do = case when zm ? 'umowa_oplacona_do' then wazny else k3.umowa_oplacona_do end,
         "blokadaDo" = case when zm ? 'blokadaDo' then null else k3."blokadaDo" end,
         "powodBlokady" = case when zm ? 'powodBlokady' then null else k3."powodBlokady" end,
         portfel = case when v_z_portfela > 0 then round(v_portfel - v_z_portfela, 2) else k3.portfel end,
         "Portfel" = case when v_z_portfela > 0 then public.portfel_tekst(v_portfel - v_z_portfela) else k3."Portfel" end
   where k3.id = kl.id;

  -- historia operacji (opisy jak dotąd na stronie i w obsłudze płatności AutoPay)
  if p_zamowienie is not null then
    v_szczegoly := 'AutoPay: ' || to_char(v_autopay, 'FM999999990.00') || ' PLN'
      || case when v_z_portfela > 0 then ' + Portfel: ' || to_char(v_z_portfela, 'FM999999990.00') || ' PLN' else '' end
      || case when v_kod is not null then ' | Kod: ' || v_kod
              || case when baza - v_cena > 0 then ' (-' || to_char(baza - v_cena, 'FM999999990.00') || ' PLN)' else '' end
         else '' end;
    if umowa then
      v_typ := 'oplata_raty_12m_autopay';
      v_opis := case when krok ->> 'etap' = 'prorata' then 'Opłata proraty przed nową umową 12M: '
                     when krok ->> 'etap' = 'start' then 'Opłata pierwszej raty nowej umowy 12M: '
                     else 'Opłata raty umowy 12M: ' end
                || coalesce(nowy ->> 'nazwa', stary ->> 'nazwa') || ' (Rata ' || nast_rata || ', opłacono online Autopay do '
                || wazny::text || ', ' || v_szczegoly || ', Zamówienie: ' || p_zamowienie || ')';
    else
      v_typ := 'przedluzenie_karnetu_autopay';
      v_opis := 'Przedłużenie karnetu: ' || (stary ->> 'nazwa') || case when etykieta <> '' then ' ' || etykieta else '' end
                || ' (' || v_szczegoly || ', Zamówienie: ' || p_zamowienie || ')';
    end if;
  elsif bonus then
    v_typ := 'bonus_zawieszenia_12m';
    v_opis := 'Aktywowano bezpłatny okres bonusowy (+' || dni_zaw || ' dni) z tytułu wykorzystanego zawieszenia dla umowy 12M: '
              || (stary ->> 'nazwa');
  elsif umowa then
    v_typ := 'oplata_raty_12m';
    v_opis := case when krok ->> 'etap' = 'prorata'
                     then 'Opłacenie proraty (' || to_char((stary -> 'przedluzenie' ->> 'prorata_od')::date, 'DD.MM')
                          || '–' || to_char(wazny, 'DD.MM.YYYY') || ') przed nową umową 12M: '
                     when krok ->> 'etap' = 'start' then 'Opłacenie raty 1 / 12 nowej umowy 12M: '
                     else 'Opłacenie raty ' || nast_rata || ' umowy 12M: ' end
              || coalesce(nowy ->> 'nazwa', stary ->> 'nazwa') || ' (Portfel: -'
              || to_char(v_cena, 'FM999999990.00') || ' PLN)' || case when etykieta <> '' then ' ' || etykieta else '' end;
  elsif v_cena > 0 then
    v_typ := 'zakup_karnetu';
    v_opis := 'Przedłużenie: ' || (stary ->> 'nazwa') || ' (Portfel: -' || to_char(v_cena, 'FM999999990.00') || ' PLN)'
              || case when etykieta <> '' then ' ' || etykieta else '' end;
  else
    v_typ := 'zakup_karnetu';
    v_opis := 'Przedłużenie bezpłatnego karnetu: ' || (stary ->> 'nazwa') || case when etykieta <> '' then ' ' || etykieta else '' end;
  end if;
  insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
  values (kl.id, v_typ, case when p_zamowienie is null then -v_cena else v_cena end, v_opis, v_autopay,
          case when p_zamowienie is null then v_cena else v_z_portfela end, v_kod, greatest(baza - v_cena, 0))
  returning id into trans_id;

  -- użycie kodu rabatowego zapisane razem z operacją (limit ogólny i na osobę)
  if v_kod is not null then
    update public.kody_rabatowe k5 set wykorzystano_ogolnie = coalesce(k5.wykorzystano_ogolnie, 0) + 1 where k5.id = p_kod_id;
    insert into public.kody_rabatowe_uzycia (kod_id, klient_id, karnet_id, transakcja_id)
    values (p_kod_id, kl.id, ka.id, trans_id);
  end if;

  return jsonb_build_object('ok', true, 'karnet', nowy, 'karnety', lista, 'wygasa', zm ->> 'Wygasa',
    'nazwa', stary ->> 'nazwa', 'umowa', umowa, 'cena', v_cena, 'kwota_autopay', v_autopay, 'z_portfela', v_z_portfela,
    'waznyDo', wazny::text, 'rata', nast_rata, 'bonus', bonus, 'transakcja_id', trans_id, 'kod_zapisany', v_kod is not null,
    'portfel', (select k4.portfel from public.klienci k4 where k4.id = kl.id), 'zmiany', zm - 'karnetyKlubowicza');
end;
$$;
revoke all on function public.karnet_przedluz_rdzen(bigint, text, numeric, jsonb, jsonb, uuid, numeric, text, boolean) from public, anon, authenticated;

-- 8b. „Opłać ratę” u administratora (gotówka / przelew) dla karnetu z podpisanym przedłużeniem
create or replace function public.umowa_oplac_krok_admin(p_klient_id bigint, p_karnet_id text, p_metoda text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  kl record;
  v jsonb;
  stary jsonb;
  nowy jsonb;
  krok jsonb;
  lista jsonb := '[]'::jsonb;
  k jsonb;
  v_cena numeric;
  v_wazny date;
  v_rata text;
  v_max date;
  v_metoda text;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;
  if coalesce(p_metoda, '') not in ('gotowka', 'przelew') then
    return jsonb_build_object('ok', false, 'powod', 'wybierz gotówkę albo przelew');
  end if;
  v_metoda := case when p_metoda = 'przelew' then 'Przelew na konto' else 'Gotówka' end;
  select x.id, x."karnetyKlubowicza" as karnety, x."powodBlokady" into kl
    from public.klienci x where x.id = p_klient_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono klubowicza');
  end if;
  v := public.umowa_karnety_klienta(kl.karnety);
  select e into stary from jsonb_array_elements(v) e
   where jsonb_typeof(e) = 'object' and e ->> 'id' = trim(coalesce(p_karnet_id, '')) limit 1;
  if stary is null then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiego karnetu');
  end if;
  krok := public.umowa_przedluzenie_krok(stary);
  if krok is null then
    return jsonb_build_object('ok', false, 'powod', 'ten karnet nie ma podpisanego przedłużenia umowy');
  end if;
  if exists (select 1 from public.transakcje t
              where t.klient_id = kl.id and t.created_at > now() - interval '10 seconds'
                and t.typ_operacji = 'oplata_raty_12m') then
    return jsonb_build_object('ok', false, 'powod', 'operacja już wykonana');
  end if;
  v_cena := round((krok ->> 'cena')::numeric, 2);
  v_wazny := (krok ->> 'wazny')::date;
  v_rata := krok ->> 'rata';

  nowy := stary || jsonb_build_object(
    'waznyDo', v_wazny::text, 'rata', v_rata, 'cykl', 1, 'isContract12M', true, 'znizkaProcentowa', '',
    'blokadaDo', null, 'powodBlokady', null, 'zeroEntriesGraceUntil', null,
    'historiaPrzedluzen', case when jsonb_typeof(stary -> 'historiaPrzedluzen') = 'array' then stary -> 'historiaPrzedluzen'
                               else '[]'::jsonb end
                          || jsonb_build_array(jsonb_build_object('data', dzis::text, 'staraWaznosc', stary -> 'waznyDo',
                               'nowaWaznosc', v_wazny::text, 'rata', v_rata, 'cena', public.portfel_tekst(v_cena),
                               'rabat', null, 'metodaPlatnosci', v_metoda)))
    || (krok -> 'patch');
  if krok ->> 'etap' = 'start' then
    nowy := nowy - 'przedluzenie';
  end if;

  for k in select e from jsonb_array_elements(v) e loop
    if jsonb_typeof(k) = 'object' and k ->> 'id' = stary ->> 'id' then
      lista := lista || jsonb_build_array(nowy);
    else
      lista := lista || jsonb_build_array(k);
    end if;
  end loop;
  select max(public.karnet_data(x ->> 'waznyDo')) into v_max from jsonb_array_elements(lista) x where jsonb_typeof(x) = 'object';

  update public.klienci x
     set "karnetyKlubowicza" = lista,
         "Wygasa" = coalesce(v_max::text, v_wazny::text),
         "Cena" = public.portfel_tekst(v_cena),
         umowa_oplacona_do = v_wazny,
         "blokadaDo" = case when lower(coalesce(kl."powodBlokady", '')) ~ '(umow|wpłat|wplat)' then null else x."blokadaDo" end,
         "powodBlokady" = case when lower(coalesce(kl."powodBlokady", '')) ~ '(umow|wpłat|wplat)' then null else x."powodBlokady" end
   where x.id = kl.id;

  insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_portfel)
  values (kl.id, 'oplata_raty_12m', v_cena,
          case when krok ->> 'etap' = 'prorata'
               then 'Opłata proraty (' || to_char((stary -> 'przedluzenie' ->> 'prorata_od')::date, 'DD.MM') || '–'
                    || to_char(v_wazny, 'DD.MM.YYYY') || ') przed nową umową 12M: '
               else 'Opłata raty 1 / 12 nowej umowy 12M: ' end
          || coalesce(nowy ->> 'nazwa', '') || ' (opłacono do ' || v_wazny::text || ') - ' || v_metoda, 0);

  return jsonb_build_object('ok', true, 'rata', v_rata, 'waznyDo', v_wazny::text, 'cena', v_cena,
                            'karnety', lista, 'wygasa', coalesce(v_max::text, v_wazny::text), 'etap', krok ->> 'etap');
end;
$$;
revoke all on function public.umowa_oplac_krok_admin(bigint, text, text) from public, anon;
grant execute on function public.umowa_oplac_krok_admin(bigint, text, text) to authenticated;
