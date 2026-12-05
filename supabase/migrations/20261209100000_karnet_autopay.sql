-- Ochrona danych klientów, etap 3e3 (05.12.2026): kupno i przedłużenie karnetu oraz rata umowy 12M opłacane przez
-- AutoPay (całość albo część, reszta z portfela). Dotąd telefon podawał kwotę do zapłaty, a po płatności serwer
-- zapisywał w profilu CAŁĄ listę karnetów, stan portfela, rabat, cykl, „Cena” itd. przesłane z telefonu przy starcie
-- płatności (nieaktualne i do podmiany). Teraz:
--  * karnet_kup_rdzen / karnet_przedluz_rdzen – te same zasady co zakup i przedłużenie z portfela (etapy 3e, 3e2),
--    dla wskazanego klubowicza, z częścią opłaconą przez AutoPay (numer zamówienia) i trybem „tylko sprawdź”;
--    karnet_kup_portfelem i karnet_przedluz_portfelem działają jak dotąd (swój profil, bez AutoPay),
--  * karnet_autopay_przygotuj – przed przejściem do banku: swój profil (albo serwer), cena i rabaty jak przy portfelu,
--    kwota AutoPay = cena minus część z portfela (nie więcej niż jest w portfelu); nic nie zapisuje,
--  * karnet_autopay_rozlicz – tylko serwer, po potwierdzeniu płatności przez bank: bierze dane zapisane przy starcie
--    płatności i jeszcze raz sprawdza wszystko na aktualnym profilu; część z portfela pobiera z AKTUALNEGO stanu.
--    Raz na zamówienie. Gdy coś się już nie zgadza (np. zmienił się portfel albo minął rabat) – zapłacona kwota
--    AutoPay trafia do portfela klubowicza (wpis w historii), a administrator dostaje powiadomienie.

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
                                       'cena', public.portfel_tekst(baza), 'cykl', 1, 'rata', '0 / 12', 'isContract12M', true);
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

  if umowa then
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
  if jsonb_typeof(p_karnet -> 'statusTekst') = 'string' then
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
      v_opis := 'Opłata raty umowy 12M: ' || (stary ->> 'nazwa') || ' (Rata ' || nast_rata || ', opłacono online Autopay do '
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
    v_opis := 'Opłacenie raty ' || nast_rata || ' umowy 12M: ' || (stary ->> 'nazwa') || ' (Portfel: -'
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

-- zakup z portfela (etap 3e) – bez zmian w działaniu: swój profil, całość z portfela
create or replace function public.karnet_kup_portfelem(
  p_nazwa text, p_cena numeric, p_karnet jsonb, p_profil jsonb default '{}'::jsonb, p_kod_id uuid default null)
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
  if coalesce(trim(p_nazwa), '') = '' or jsonb_typeof(p_karnet) is distinct from 'object' or coalesce(p_cena, -1) < 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  select min(x.id) into v_id from public.klienci x where lower(trim(x."E-mail")) = v_email;
  if v_id is null then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  return public.karnet_kup_rdzen(v_id, p_nazwa, p_cena, p_karnet, p_profil, p_kod_id, 0, null, false);
end;
$$;
revoke all on function public.karnet_kup_portfelem(text, numeric, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.karnet_kup_portfelem(text, numeric, jsonb, jsonb, uuid) to authenticated;

-- przedłużenie / rata z portfela (etap 3e2) – bez zmian w działaniu
create or replace function public.karnet_przedluz_portfelem(
  p_karnet_id text, p_cena numeric, p_karnet jsonb default '{}'::jsonb, p_profil jsonb default '{}'::jsonb,
  p_kod_id uuid default null)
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
  if coalesce(trim(p_karnet_id), '') = '' or coalesce(p_cena, -1) < 0
     or jsonb_typeof(coalesce(p_karnet, '{}'::jsonb)) <> 'object' then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  select min(x.id) into v_id from public.klienci x where lower(trim(x."E-mail")) = v_email;
  if v_id is null then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  return public.karnet_przedluz_rdzen(v_id, p_karnet_id, p_cena, coalesce(p_karnet, '{}'::jsonb), p_profil, p_kod_id,
                                      0, null, false);
end;
$$;
revoke all on function public.karnet_przedluz_portfelem(text, numeric, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.karnet_przedluz_portfelem(text, numeric, jsonb, jsonb, uuid) to authenticated;

-- wspólne wywołanie rdzenia dla płatności AutoPay (rodzaj z typu płatności, dane zapisane przy starcie)
create or replace function public.karnet_autopay_wykonaj(
  p_klient_id bigint, p_typ text, p_dane jsonb, p_kwota numeric, p_zamowienie text, p_proba boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_cena numeric;
  v_kod uuid;
begin
  if jsonb_typeof(p_dane) is distinct from 'object' then
    return jsonb_build_object('ok', false, 'powod', 'brak danych płatności – odśwież aplikację');
  end if;
  v_cena := public.portfel_liczba(p_dane ->> 'cena');
  if v_cena is null or v_cena <= 0 or coalesce(p_kwota, 0) <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'nieprawidłowa kwota płatności');
  end if;
  begin
    v_kod := nullif(trim(coalesce(p_dane ->> 'kodId', '')), '')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'powod', 'kod rabatowy jest nieważny');
  end;
  if p_typ = 'pass_purchase' and p_dane ->> 'rodzaj' = 'kup' then
    if coalesce(trim(p_dane ->> 'nazwa'), '') = '' or jsonb_typeof(p_dane -> 'karnet') is distinct from 'object' then
      return jsonb_build_object('ok', false, 'powod', 'brak danych');
    end if;
    return public.karnet_kup_rdzen(p_klient_id, p_dane ->> 'nazwa', v_cena, p_dane -> 'karnet',
      case when jsonb_typeof(p_dane -> 'profil') = 'object' then p_dane -> 'profil' else '{}'::jsonb end,
      v_kod, p_kwota, p_zamowienie, p_proba);
  elsif p_typ in ('pass_extend', 'contract_installment') and p_dane ->> 'rodzaj' = 'przedluz' then
    if coalesce(trim(p_dane ->> 'karnetId'), '') = '' then
      return jsonb_build_object('ok', false, 'powod', 'brak danych');
    end if;
    return public.karnet_przedluz_rdzen(p_klient_id, trim(p_dane ->> 'karnetId'), v_cena,
      case when jsonb_typeof(p_dane -> 'karnet') = 'object' then p_dane -> 'karnet' else '{}'::jsonb end,
      case when jsonb_typeof(p_dane -> 'profil') = 'object' then p_dane -> 'profil' else '{}'::jsonb end,
      v_kod, p_kwota, p_zamowienie, p_proba);
  end if;
  return jsonb_build_object('ok', false, 'powod', 'nieprawidłowy rodzaj płatności');
end;
$$;
revoke all on function public.karnet_autopay_wykonaj(bigint, text, jsonb, numeric, text, boolean) from public, anon, authenticated;

-- przed przejściem do banku: tylko sprawdzenie (swój profil; serwer – wskazany klubowicz)
create or replace function public.karnet_autopay_przygotuj(
  p_klient_id bigint, p_typ text, p_dane jsonb, p_kwota numeric)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_id bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null or v_email = '' then
      return jsonb_build_object('ok', false, 'powod', 'brak logowania');
    end if;
    select min(x.id) into v_id from public.klienci x where lower(trim(x."E-mail")) = v_email;
    if v_id is null or v_id is distinct from p_klient_id then
      return jsonb_build_object('ok', false, 'powod', 'płatność dotyczy innego profilu');
    end if;
  end if;
  return public.karnet_autopay_wykonaj(p_klient_id, p_typ, p_dane, round(coalesce(p_kwota, 0), 2), 'SPRAWDZENIE', true);
end;
$$;
revoke all on function public.karnet_autopay_przygotuj(bigint, text, jsonb, numeric) from public, anon;
grant execute on function public.karnet_autopay_przygotuj(bigint, text, jsonb, numeric) to authenticated, service_role;

-- po potwierdzeniu płatności przez bank (tylko serwer): karnet albo zwrot do portfela; raz na zamówienie
create or replace function public.karnet_autopay_rozlicz(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  ap record;
  wynik jsonb;
  v_portfel numeric;
  v_kwota numeric;
  v_opis text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'powod', 'tylko serwer');
  end if;
  select * into ap from public.autopay_transakcje a where a.order_id = p_order_id order by a.id limit 1 for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiej płatności');
  end if;
  if ap.type not in ('pass_purchase', 'pass_extend', 'contract_installment') then
    return jsonb_build_object('ok', false, 'powod', 'inny rodzaj płatności');
  end if;
  -- już rozliczona (powtórzony komunikat banku)
  if ap.status = 'success' or exists (select 1 from public.transakcje t where t.klient_id = ap.user_id
                                         and t.opis like '%Zamówienie: ' || p_order_id || ')%') then
    return jsonb_build_object('ok', true, 'juz_rozliczona', true);
  end if;
  v_kwota := round(abs(coalesce(ap.amount, 0)), 2);

  begin
    wynik := public.karnet_autopay_wykonaj(ap.user_id, ap.type, ap.gateway_response -> 'metadata' -> 'rozliczenie',
                                           v_kwota, p_order_id, false);
  exception when others then
    wynik := jsonb_build_object('ok', false, 'powod', 'błąd: ' || left(sqlerrm, 200));
  end;

  if not coalesce((wynik ->> 'ok')::boolean, false) then
    -- zapłacone, ale nie da się rozliczyć karnetu: kwota AutoPay do portfela klubowicza
    select coalesce(public.portfel_liczba(k."Portfel"), k.portfel, 0) into v_portfel
      from public.klienci k where k.id = ap.user_id for update;
    if found and v_kwota > 0 then
      update public.klienci k set portfel = round(v_portfel + v_kwota, 2), "Portfel" = public.portfel_tekst(v_portfel + v_kwota)
       where k.id = ap.user_id;
      v_opis := 'Zwrot do portfela: płatność AutoPay za karnet nie została rozliczona – ' || coalesce(wynik ->> 'powod', 'błąd')
                || ' (Opłacono online Autopay: ' || to_char(v_kwota, 'FM999999990.00') || ' PLN, Zamówienie: ' || p_order_id || ')';
      insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
      values (ap.user_id, 'doladowanie_portfela_autopay', v_kwota, v_opis, v_kwota, 0, null, 0);
      wynik := wynik || jsonb_build_object('zwrot_do_portfela', v_kwota);
    end if;
  end if;

  update public.autopay_transakcje a set status = 'success' where a.id = ap.id;
  return wynik - 'karnety' - 'karnet';
end;
$$;
revoke all on function public.karnet_autopay_rozlicz(text) from public, anon, authenticated;
grant execute on function public.karnet_autopay_rozlicz(text) to service_role;
