-- Umowy: zakup nowej umowy 12M w zakładce Karnet – 09.12.2026
--
-- Decyzje właściciela (09.12.2026):
--  * najpierw podpis online (dane do umowy, treść, 3 zgody), potem płatność (portfel albo AutoPay); karnet po zapłacie,
--  * umowa od dnia zakupu: prorata do końca miesiąca („0 / 12”), rata 1 / 12 od 1. dnia następnego miesiąca
--    (jak dotąd) – umowa trwa do końca 12. pełnego miesiąca,
--  * podpisana, a niezapłacona umowa przepada po 3 dniach (bez karnetu i bez długu),
--  * jedna umowa naraz – z ważną umową 12M nie kupi się drugiej (kolejna: „Przedłuż umowę” / „Nowa umowa”).
--
-- Jak to działa:
--  * umowa_zakup_przygotuj(nazwa) – klubowicz: umowa do podpisu dla karnetu umowy z cennika (cena z cennika,
--    od dziś); poprzednia niezapłacona umowa zakupu jest anulowana („zmiana wyboru”),
--  * umowa_podpisz – bez zmian (podpis jak przy każdej umowie),
--  * karnet_kup_rdzen (portfel i AutoPay) – karnet umowy tylko z podpisaną umową zakupu sprzed < 3 dni, z tą samą
--    ceną; po zapłacie umowa dostaje numer karnetu (szczegoly.karnet_nowy_id), a karnet – numer umowy (umowaId),
--  * umowy_zakup_wygas() – serwer co godzinę (minuta 19): podpisane i niezapłacone przez 3 dni → anulowane
--    („brak zapłaty”) z wiadomością na czacie; niepodpisane po czasie na podpis → anulowane bez wiadomości.
-- Cofnięcie: supabase/rollback/20261222090000_umowy_zakup.sql

-- 1. umowa do podpisu przy zakupie (klubowicz, swój profil)
create or replace function public.umowa_zakup_przygotuj(p_nazwa text)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_id bigint;
  kl record;
  ka record;
  v_rodzaj text;
  v_cena numeric;
  v_wzor public.umowy_wzory;
  v_dni_mies integer;
  v_zostalo integer;
  v_wynik public.umowy;
begin
  if auth.uid() is null then
    raise exception 'Zaloguj się, aby kupić umowę.' using errcode = '42501';
  end if;
  select min(m) into v_id from public.moje_id_klienta() m;
  if v_id is null then
    raise exception 'Nie znaleziono profilu klubowicza.' using errcode = 'P0002';
  end if;
  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = v_id for update;

  select * into ka from public.karnety
   where nazwa = p_nazwa and coalesce(aktywny, true) order by id limit 1;
  if not found or not (coalesce(ka.typ_karnetu, '') = 'Umowa 12 miesięcy' or lower(coalesce(ka.typ_karnetu, '')) like '%umowa%'
                       or coalesce(ka.inne_ustawienia, '') like '%"isContract12M":true%') then
    raise exception 'Nie ma takiej umowy w ofercie.' using errcode = 'P0002';
  end if;
  v_rodzaj := case when lower(ka.nazwa) like '%open%' then 'open'
                   when lower(ka.nazwa) ~ '(ogóln|ogoln|rozciąg|rozciag)' then 'ogolnorozwojowe' end;
  if v_rodzaj is null then
    raise exception 'Brak wzoru umowy dla tego karnetu – skontaktuj się z klubem.' using errcode = 'P0002';
  end if;
  v_cena := round(coalesce(ka.cena_brutto, ka.cena, 0), 2);
  if v_cena <= 0 then
    raise exception 'Ta umowa nie ma jeszcze ceny w cenniku – skontaktuj się z klubem.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(public.umowa_karnety_klienta(kl.karnety)) x
              where jsonb_typeof(x) = 'object' and public.umowa_karnet(x)) then
    raise exception 'Masz już umowę 12M – kolejną zawrzesz pod koniec obecnej („Przedłuż umowę” albo „Nowa umowa”).'
      using errcode = '23505';
  end if;
  if exists (select 1 from public.umowy u where u.klient_id = v_id and u.status = 'do_podpisu'
              and coalesce(u.szczegoly ->> 'zakup', '') <> 'tak'
              and (u.podpisz_do is null or u.podpisz_do > now())) then
    raise exception 'Masz umowę przygotowaną przez klub, która czeka na podpis – podpisz ją albo skontaktuj się z klubem.'
      using errcode = '23505';
  end if;
  select * into v_wzor from public.umowy_wzory w where w.rodzaj = v_rodzaj and w.aktywny order by w.wersja desc limit 1;
  if not found then
    raise exception 'Brak wzoru umowy dla tego rodzaju.' using errcode = 'P0002';
  end if;

  -- poprzedni, niedokończony zakup (niepodpisany albo podpisany i niezapłacony) – zastępuje go nowy wybór
  update public.umowy u
     set status = 'anulowana', anulowano_at = now(), anulowal = 'zmiana wyboru'
   where u.klient_id = v_id and u.szczegoly ->> 'zakup' = 'tak' and not (u.szczegoly ? 'karnet_nowy_id')
     and u.status in ('do_podpisu', 'podpisana');

  v_dni_mies := extract(day from (date_trunc('month', dzis) + interval '1 month - 1 day'))::integer;
  v_zostalo := v_dni_mies - extract(day from dzis)::integer + 1;
  insert into public.umowy (klient_id, rodzaj, typ, wzor_id, cena_miesieczna, data_od, data_do, podpisz_do, utworzyl, szczegoly)
  values (v_id, v_rodzaj, 'nowa', v_wzor.id, v_cena, dzis,
          (date_trunc('month', dzis) + interval '13 months' - interval '1 day')::date,
          now() + interval '3 days', lower(coalesce(auth.jwt() ->> 'email', '')),
          jsonb_build_object('zakup', 'tak', 'nazwa_karnetu', ka.nazwa, 'przygotowal', 'klubowicz',
                             'prorata_do', (date_trunc('month', dzis) + interval '1 month - 1 day')::date,
                             'prorata_kwota', round(v_cena / v_dni_mies * v_zostalo, 2)))
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_zakup_przygotuj(text) from public, anon;
grant execute on function public.umowa_zakup_przygotuj(text) to authenticated;

-- 2. zakup karnetu (portfel i AutoPay): umowa tylko z podpisaną umową zakupu (reszta bez zmian)
create or replace function public.karnet_kup_rdzen(
  p_klient_id bigint, p_nazwa text, p_cena numeric, p_karnet jsonb, p_profil jsonb, p_kod_id uuid,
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
  v jsonb;
  lista jsonb := '[]'::jsonb;
  k jsonb;
  nowy jsonb;
  umowa boolean;
  ilosciowy boolean;
  baza numeric;
  pierwsza numeric;
  dni_mies integer;
  zostalo_dni integer;
  koniec_mies date;
  proc numeric := 0;
  stal numeric;
  dno numeric;
  v_cena numeric := round(coalesce(p_cena, -1), 2);
  v_portfel numeric;
  dlug text;
  dni integer;
  start date;
  wazny date;
  max_wazny date;
  limit_wejsc integer;
  przeniesione integer := 0;
  przeniesiony_juz boolean := false;
  max_cykl integer := 0;
  v_cykl_n integer;
  v_rabat integer;
  v_cykl integer;
  v_tier bigint;
  etykieta text := left(coalesce(p_profil ->> 'etykieta', ''), 120);
  v_opis text;
  v_kod text;
  trans_id bigint;
  zm jsonb := '{}'::jsonb;
  tier record;
  v_liczba integer;
  v_cel text;
  v_urodz date;
  proc_ur numeric := 0;
  proc_amb numeric := 0;
  v_amb_tier bigint;
  v_ciagl numeric := 0;
  v_autopay numeric := round(coalesce(p_autopay, 0), 2);
  v_z_portfela numeric;
  v_szczegoly text;
  v_umowa public.umowy;
begin
  if coalesce(trim(p_nazwa), '') = '' or jsonb_typeof(p_karnet) is distinct from 'object' or v_cena < 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;

  -- swój profil (zablokowany do końca operacji)
  select k2.* into kl from public.klienci k2
   where k2.id = p_klient_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;

  -- karnet z oferty
  select * into ka from public.karnety where nazwa = p_nazwa and coalesce(aktywny, true) order by id limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiego karnetu w ofercie');
  end if;
  baza := round(coalesce(ka.cena_brutto, ka.cena, 0), 2);
  dlug := lower(coalesce(ka.dlugosc, ''));
  umowa := coalesce(ka.typ_karnetu, '') = 'Umowa 12 miesięcy' or lower(coalesce(ka.typ_karnetu, '')) like '%umowa%'
           or coalesce(ka.inne_ustawienia, '') like '%"isContract12M":true%';
  ilosciowy := not umowa and (lower(coalesce(ka.typ_karnetu, '')) like '%ilość%' or lower(coalesce(ka.typ_karnetu, '')) like '%trening%'
                              or ka.ilosc_wejsc is not null);

  -- umowa 12M (09.12.2026): zakup tylko z podpisaną online umową (3 dni na zapłatę) i tylko jedna umowa naraz
  if umowa then
    if exists (select 1 from jsonb_array_elements(public.umowa_karnety_klienta(kl."karnetyKlubowicza")) x
                where jsonb_typeof(x) = 'object' and public.umowa_karnet(x)) then
      return jsonb_build_object('ok', false, 'powod', 'Masz już umowę 12M – kolejną zawrzesz pod koniec obecnej („Przedłuż umowę” albo „Nowa umowa”).');
    end if;
    select * into v_umowa from public.umowy u
     where u.klient_id = kl.id and u.status = 'podpisana' and u.typ = 'nowa'
       and u.szczegoly ->> 'zakup' = 'tak' and not (u.szczegoly ? 'karnet_nowy_id')
       and u.szczegoly ->> 'nazwa_karnetu' = ka.nazwa
       and u.podpisano_at > now() - interval '3 days'
     order by u.id desc limit 1;
    if not found then
      return jsonb_build_object('ok', false, 'powod', 'Najpierw podpisz umowę online – potem zapłacisz za pierwszy miesiąc.');
    end if;
    if round(v_umowa.cena_miesieczna, 2) <> round(coalesce(ka.cena_brutto, ka.cena, 0), 2) then
      return jsonb_build_object('ok', false, 'powod', 'Cena umowy w cenniku się zmieniła – zacznij zakup umowy od nowa.');
    end if;
  end if;

  -- pierwsza płatność: umowa – proporcjonalnie do końca miesiąca (jak na stronie)
  koniec_mies := (date_trunc('month', dzis) + interval '1 month - 1 day')::date;
  dni_mies := extract(day from koniec_mies)::integer;
  zostalo_dni := dni_mies - extract(day from dzis)::integer + 1;
  pierwsza := case when umowa then round(baza / dni_mies * zostalo_dni, 2) else baza end;

  -- aktualna lista karnetów z bazy (zapisana też jako tekst JSON)
  v := kl."karnetyKlubowicza";
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      v := null;
    end;
  end if;

  -- rabat za ciągłość (jak na stronie): zapisany rabat albo poziom z cyklu karnetów (2, 4, potem +1), najwyżej 25%
  if not umowa and pierwsza > 150 and not coalesce(kl."hasLostContinuity", false)
     and not coalesce(kl.has_lost_continuity, false) then
    select coalesce(max(coalesce(substring(x ->> 'cykl' from '^[0-9]{1,4}')::integer, 1)), 0) into v_liczba
      from jsonb_array_elements(case when jsonb_typeof(v) = 'array' then v else '[]'::jsonb end) x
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
  if p_kod_id is not null then
    select * into kod from public.kody_rabatowe where id = p_kod_id for update;
    if not found or not coalesce(kod.aktywny, false)
       or (kod.data_zakonczenia is not null and kod.data_zakonczenia < dzis)
       or not (coalesce(kod.wszystkie_karnety, false) or p_nazwa = any (coalesce(kod.wybrane_karnety::text[], '{}'::text[]))
               or ka.id::text = any (coalesce(kod.wybrane_karnety::text[], '{}'::text[])))
       or (coalesce(kod.limit_ogolny, 0) > 0 and coalesce(kod.wykorzystano_ogolnie, 0) >= kod.limit_ogolny)
       or (coalesce(kod.limit_na_osobe, 0) > 0 and (select count(*) from public.kody_rabatowe_uzycia u
                                                     where u.kod_id = kod.id and u.klient_id = kl.id) >= kod.limit_na_osobe) then
      return jsonb_build_object('ok', false, 'powod', 'kod rabatowy jest nieważny');
    end if;
    v_kod := kod.kod;
    dno := case when kod.typ_znizki = 'procentowa' then pierwsza * (1 - coalesce(kod.wartosc_znizki, 0) / 100)
                else pierwsza - coalesce(kod.wartosc_znizki, 0) end;
  else
    -- urodziny: 5 dni od dnia urodzin (jak na stronie, z zapasem 1 dnia na strefę czasu), raz w roku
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
    -- program ambasadora (jak na stronie): najwyższy osiągnięty próg własnych zaliczonych poleceń,
    -- jednorazowo (nie, gdy ten próg już wykorzystany), tylko na karnet z progu
    select count(*) into v_liczba from public.referrals r where r.referrer_id = kl.id and r.is_qualified;
    if v_liczba > 0 then
      select t.id, t.ambassador_discount_percent, t.target_pass_name into tier
        from public.ambassador_tiers t
       where coalesce(t.is_active, true) and t.required_referrals <= v_liczba
       order by t.required_referrals desc, t.ambassador_discount_percent desc limit 1;
      if found and tier.id is distinct from kl.ambassador_claimed_tier_id then
        v_cel := lower(trim(coalesce(tier.target_pass_name, 'all')));
        if v_cel in ('all', '') or strpos(lower(p_nazwa), v_cel) > 0 then
          proc_amb := coalesce(tier.ambassador_discount_percent, 0);
          v_amb_tier := tier.id;
        end if;
      end if;
    end if;
    -- rabat powitalny osoby z polecenia: próg polecającego, tylko przed pierwszym płatnym karnetem
    if kl.referred_by is not null and not exists (
         select 1 from jsonb_array_elements(case when jsonb_typeof(v) = 'array' then v else '[]'::jsonb end) x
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
        if v_cel in ('all', '') or strpos(lower(p_nazwa), v_cel) > 0 then
          proc := proc + coalesce(tier.referee_discount_percent, 0);
        end if;
      end if;
    end if;
    dno := pierwsza * (1 - least(proc + proc_ur + proc_amb, 100) / 100);
  end if;
  dno := greatest(round(dno, 2), 0);
  if v_cena < dno - 0.01 or v_cena > baza + 0.01 then
    return jsonb_build_object('ok', false, 'powod', 'nieprawidłowa cena', 'cena_oferta', pierwsza, 'cena_min', dno);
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

  -- aktualna lista karnetów z bazy: zużyte i przeterminowane odpadają (umowy zostają)
  if jsonb_typeof(v) = 'array' then
    for k in select * from jsonb_array_elements(v) loop
      continue when jsonb_typeof(k) <> 'object';
      if not public.umowa_karnet(k) and coalesce(public.portfel_liczba(k ->> 'cena'), 0) > 150 then
        max_cykl := greatest(max_cykl, coalesce(substring(k ->> 'cykl' from '^[0-9]{1,4}')::integer, 1));
      end if;
      if not public.umowa_karnet(k) then
        continue when public.karnet_data(k ->> 'waznyDo') < dzis;
        continue when jsonb_typeof(k -> 'pozostaloWejsc') = 'number' and (k ->> 'pozostaloWejsc')::numeric <= 0;
        -- nowy karnet na wejścia przejmuje pozostałe wejścia poprzedniego (jeden, jak na stronie)
        if ilosciowy and not przeniesiony_juz and public.automat_karnet_ilosciowy(k) then
          przeniesione := greatest(coalesce(substring(trim(k ->> 'pozostaloWejsc') from '^[0-9]{1,6}')::integer, 0), 0);
          przeniesiony_juz := true;
          continue;
        end if;
      end if;
      max_wazny := greatest(max_wazny, public.karnet_data(k ->> 'waznyDo'));
      lista := lista || jsonb_build_array(k);
    end loop;
  end if;

  -- nowy karnet: pola od strony, kluczowe ustala baza
  nowy := p_karnet;
  if not (nowy ? 'id') or jsonb_typeof(nowy -> 'id') not in ('number', 'string') then
    nowy := nowy || jsonb_build_object('id', (extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  v_cykl_n := coalesce(substring(nowy ->> 'cykl' from '^[0-9]{1,4}')::integer, 1);
  nowy := nowy || jsonb_build_object('nazwa', ka.nazwa, 'cykl', least(greatest(v_cykl_n, 1), max_cykl + 1),
                                     'blokadaDo', null, 'powodBlokady', null, 'zawieszonyOd', null, 'zawieszonyDo', null);

  if umowa then
    wazny := koniec_mies;
    nowy := nowy || jsonb_build_object('waznyDo', wazny::text, 'pozostaloWejsc', null, 'poczatkoweWejsc', null,
                                       'cena', public.portfel_tekst(baza), 'cykl', 1, 'rata', '0 / 12', 'isContract12M', true,
                                       'umowaId', v_umowa.id);
  else
    -- długość z oferty (jak na stronie: miesiące kalendarzowe albo dni)
    if dlug ~ '(rok|12 m)' then dni := 366;
    elsif dlug ~ '([0-9]+)\s*dni' then dni := (regexp_match(dlug, '([0-9]+)\s*dni'))[1]::integer;
    elsif dlug ~ '([0-9]+)\s*m' then dni := (regexp_match(dlug, '([0-9]+)\s*m'))[1]::integer * 31;
    else dni := 31;
    end if;
    start := case when ilosciowy then dzis else greatest(dzis, coalesce(max_wazny, dzis)) end;
    wazny := public.karnet_data(nowy ->> 'waznyDo');
    if wazny is null or wazny < dzis or wazny > start + dni + 1 then
      return jsonb_build_object('ok', false, 'powod', 'nieprawidłowa data ważności');
    end if;
    nowy := nowy || jsonb_build_object('cena', public.portfel_tekst(v_cena), 'rata', '1 / 1');
    if ilosciowy then
      limit_wejsc := coalesce(ka.ilosc_wejsc, 10);
      nowy := nowy || jsonb_build_object('poczatkoweWejsc', limit_wejsc, 'pozostaloWejsc', limit_wejsc + przeniesione,
                                         'transferredEntries', przeniesione);
    else
      nowy := nowy || jsonb_build_object('pozostaloWejsc', null, 'poczatkoweWejsc', null);
    end if;
  end if;
  lista := lista || jsonb_build_array(nowy);
  select max(public.karnet_data(x ->> 'waznyDo')) into max_wazny from jsonb_array_elements(lista) x;

  -- pola profilu: tylko w granicach jednego kroku
  zm := jsonb_build_object('karnetyKlubowicza', lista, 'Wygasa', coalesce(max_wazny::text, wazny::text),
                           'Cena', public.portfel_tekst(v_cena));
  if (p_profil ? 'rabat') and p_kod_id is null and not umowa and pierwsza > 150 then
    v_rabat := substring(p_profil ->> 'rabat' from '^[0-9]{1,3}$')::integer;
    if v_rabat between 0 and least(25, greatest(coalesce(kl.rabat, 0), v_ciagl, 0) + 2) then
      zm := zm || jsonb_build_object('rabat', v_rabat);
    end if;
  end if;
  if (p_profil ? 'cyklCiaglosci') and p_kod_id is null and not umowa and pierwsza > 150 then
    v_cykl := substring(p_profil ->> 'cyklCiaglosci' from '^[0-9]{1,4}$')::integer;
    if v_cykl between 1 and coalesce(kl."cyklCiaglosci", 1) + 1 then
      zm := zm || jsonb_build_object('cyklCiaglosci', v_cykl);
    end if;
    zm := zm || jsonb_build_object('hasLostContinuity', false, 'has_lost_continuity', false);
  end if;
  -- rabat urodzinowy i próg ambasadora są jednorazowe: zapisane, gdy strona je wykorzystała
  -- albo gdy bez nich cena byłaby za niska
  if proc_ur > 0 and ((p_profil ->> 'urodziny_rabat_rok') = rok::text
       or v_cena < pierwsza * (1 - least(proc + proc_amb, 100) / 100) - 0.01) then
    zm := zm || jsonb_build_object('urodziny_rabat_rok', rok);
  end if;
  if v_amb_tier is not null and (p_profil ->> 'ambassador_claimed_tier_id' = v_amb_tier::text
       or v_cena < pierwsza * (1 - least(proc + proc_ur, 100) / 100) - 0.01) then
    v_tier := v_amb_tier;
    zm := zm || jsonb_build_object('ambassador_claimed_tier_id', v_tier);
  end if;
  if umowa then
    zm := zm || jsonb_build_object('umowa_oplacona_do', koniec_mies::text);
    if lower(coalesce(kl."powodBlokady", '')) ~ '(umow|wpłaty)' then
      zm := zm || jsonb_build_object('blokadaDo', null, 'powodBlokady', null);
    end if;
  end if;

  -- sprawdzenie przed płatnością AutoPay: wszystko się zgadza, nic nie zapisujemy
  if p_proba then
    return jsonb_build_object('ok', true, 'proba', true, 'nazwa', ka.nazwa, 'umowa', umowa, 'cena', v_cena,
      'kwota_autopay', v_autopay, 'z_portfela', v_z_portfela, 'waznyDo', wazny::text);
  end if;

  update public.klienci k3
     set "karnetyKlubowicza" = zm -> 'karnetyKlubowicza',
         "Wygasa" = zm ->> 'Wygasa',
         "Cena" = zm ->> 'Cena',
         rabat = case when zm ? 'rabat' then (zm ->> 'rabat')::integer else k3.rabat end,
         "cyklCiaglosci" = case when zm ? 'cyklCiaglosci' then (zm ->> 'cyklCiaglosci')::integer else k3."cyklCiaglosci" end,
         "hasLostContinuity" = case when zm ? 'hasLostContinuity' then false else k3."hasLostContinuity" end,
         has_lost_continuity = case when zm ? 'has_lost_continuity' then false else k3.has_lost_continuity end,
         urodziny_rabat_rok = case when zm ? 'urodziny_rabat_rok' then rok else k3.urodziny_rabat_rok end,
         ambassador_claimed_tier_id = case when zm ? 'ambassador_claimed_tier_id' then v_tier else k3.ambassador_claimed_tier_id end,
         umowa_oplacona_do = case when zm ? 'umowa_oplacona_do' then koniec_mies else k3.umowa_oplacona_do end,
         "blokadaDo" = case when zm ? 'blokadaDo' then null else k3."blokadaDo" end,
         "powodBlokady" = case when zm ? 'powodBlokady' then null else k3."powodBlokady" end,
         portfel = case when v_z_portfela > 0 then round(v_portfel - v_z_portfela, 2) else k3.portfel end,
         "Portfel" = case when v_z_portfela > 0 then public.portfel_tekst(v_portfel - v_z_portfela) else k3."Portfel" end
   where k3.id = kl.id;

  -- podpisana umowa zakupu opłacona: powiązanie z karnetem (nie wygaśnie po 3 dniach)
  if umowa then
    update public.umowy u
       set szczegoly = u.szczegoly || jsonb_build_object('karnet_nowy_id', nowy -> 'id', 'oplacono_at', now(),
                                                         'zamowienie', p_zamowienie)
     where u.id = v_umowa.id;
  end if;

  if p_zamowienie is null then
    v_opis := case when v_cena > 0 then 'Zakup z portfela: ' else 'Aktywacja bezpłatnego karnetu: ' end
            || ka.nazwa || case when etykieta <> '' then ' ' || etykieta else '' end;
    insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
    values (kl.id, 'zakup_karnetu', -v_cena, v_opis, 0, v_cena, v_kod,
            greatest(pierwsza - v_cena, 0))
    returning id into trans_id;
  else
    -- płatność AutoPay (opis i typ jak dotąd w obsłudze płatności; numer zamówienia chroni przed podwójnym zapisem)
    v_szczegoly := 'AutoPay: ' || to_char(v_autopay, 'FM999999990.00') || ' PLN'
      || case when v_z_portfela > 0 then ' + Portfel: ' || to_char(v_z_portfela, 'FM999999990.00') || ' PLN' else '' end
      || case when v_kod is not null then ' | Kod: ' || v_kod
              || case when pierwsza - v_cena > 0 then ' (-' || to_char(pierwsza - v_cena, 'FM999999990.00') || ' PLN)' else '' end
         else '' end;
    v_opis := 'Zakup karnetu: ' || ka.nazwa || case when etykieta <> '' then ' ' || etykieta else '' end
      || case when przeniesione > 0 then ' (Przeniesiono +' || przeniesione || ' niewykorzystanych wejść)' else '' end
      || ' (' || v_szczegoly || ', Zamówienie: ' || p_zamowienie || ')';
    insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
    values (kl.id, case when umowa then 'zakup_umowy_autopay' else 'zakup_karnetu_autopay' end, v_cena, v_opis,
            v_autopay, v_z_portfela, v_kod, greatest(pierwsza - v_cena, 0))
    returning id into trans_id;
  end if;

  -- użycie kodu rabatowego zapisane razem z zakupem (limit ogólny i na osobę)
  if v_kod is not null then
    update public.kody_rabatowe k5 set wykorzystano_ogolnie = coalesce(k5.wykorzystano_ogolnie, 0) + 1 where k5.id = p_kod_id;
    insert into public.kody_rabatowe_uzycia (kod_id, klient_id, karnet_id, transakcja_id)
    values (p_kod_id, kl.id, ka.id, trans_id);
  end if;

  return jsonb_build_object('ok', true, 'karnet', nowy, 'karnety', lista, 'wygasa', zm ->> 'Wygasa',
    'nazwa', ka.nazwa, 'umowa', umowa, 'cena', v_cena, 'kwota_autopay', v_autopay, 'z_portfela', v_z_portfela,
    'waznyDo', wazny::text, 'transakcja_id', trans_id, 'kod_zapisany', v_kod is not null, 'portfel', (select k4.portfel from public.klienci k4 where k4.id = kl.id), 'zmiany', zm - 'karnetyKlubowicza');
end;
$$;
revoke all on function public.karnet_kup_rdzen(bigint, text, numeric, jsonb, jsonb, uuid, numeric, text, boolean) from public, anon, authenticated;

-- 3. niezapłacone umowy zakupu przepadają po 3 dniach (serwer)
create or replace function public.umowy_zakup_wygas(p_wykonaj boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  lista jsonb := '[]'::jsonb;
  n_niepodpisane integer := 0;
begin
  for u in
    select x.id, x.klient_id, x.szczegoly ->> 'nazwa_karnetu' as nazwa, x.podpisano_at
      from public.umowy x
     where x.status = 'podpisana' and x.szczegoly ->> 'zakup' = 'tak' and not (x.szczegoly ? 'karnet_nowy_id')
       and x.podpisano_at <= now() - interval '3 days'
     order by x.id
     for update
  loop
    lista := lista || jsonb_build_array(jsonb_build_object('umowa_id', u.id, 'klient_id', u.klient_id, 'nazwa', u.nazwa));
    if p_wykonaj then
      update public.umowy x set status = 'anulowana', anulowano_at = now(), anulowal = 'brak zapłaty w 3 dni' where x.id = u.id;
      if u.klient_id is not null then
        insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
        values (5000, 'Forma Marzeń (System)', null, u.klient_id, null,
                'Umowa „' || coalesce(u.nazwa, 'umowa 12 miesięcy') || '” podpisana '
                || to_char(u.podpisano_at at time zone 'Europe/Warsaw', 'DD.MM.YYYY')
                || ' nie została opłacona w ciągu 3 dni, dlatego wygasła. Jeśli chcesz ją zawrzeć, kup ją ponownie w zakładce Karnet.',
                false, false, '{}'::jsonb);
      end if;
    end if;
  end loop;
  if p_wykonaj then
    update public.umowy x set status = 'anulowana', anulowano_at = now(), anulowal = 'minął czas na podpis'
     where x.status = 'do_podpisu' and x.szczegoly ->> 'zakup' = 'tak' and x.podpisz_do < now();
    get diagnostics n_niepodpisane = row_count;
  end if;
  return jsonb_build_object('wykonano', p_wykonaj, 'liczba', jsonb_array_length(lista), 'lista', lista,
                            'niepodpisane', n_niepodpisane);
end;
$$;
revoke all on function public.umowy_zakup_wygas(boolean) from public, anon, authenticated;

-- Harmonogram: co godzinę, minuta 19 (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-zakup-wygas') where exists (select 1 from cron.job where jobname = 'umowy-zakup-wygas');
    perform cron.schedule('umowy-zakup-wygas', '19 * * * *', 'select public.umowy_zakup_wygas(true);');
  end if;
end;
$cron$;
