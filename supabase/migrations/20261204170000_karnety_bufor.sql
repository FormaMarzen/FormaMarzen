-- Bufor karnetów i utrata ciągłości – liczone przez bazę co godzinę (04.12.2026)
--
-- Dotąd te zasady liczyła przeglądarka przy otwarciu strony, więc bufor zaczynał się „od jutra” liczonego od chwili
-- otwarcia strony, a utrata ciągłości następowała dopiero, gdy administrator otworzył Raporty → Klienci.
--
-- Zasady (ustalone z właścicielem):
--  * Koniec karnetu:
--      - karnet na wejścia: wejścia wykorzystane I ostatni trening faktycznie się odbył (godzina końca minęła,
--        zajęcia nie są odwołane; nieobecność też liczy się jako odbyty trening) – koniec = dzień tego treningu;
--      - każdy karnet: minęła data ważności – koniec = data ważności (niewykorzystane wejścia przepadają);
--      - liczy się to, co nastąpi pierwsze.
--  * Karnet powyżej 150 zł (cena z cennika; także kupiony z kodem lub w innej cenie): dzień po końcu = 1 dzień bufora,
--    w którym zakup nowego karnetu zachowuje ciągłość. Następnego dnia bez zakupu: karnet znika z profilu,
--    ciągłość przerwana, rabat za ciągłość = 0, bonus w portfelu wygasa (własne pieniądze zostają).
--  * Karnet do 150 zł: bez bufora – znika dzień po końcu; ciągłości i rabatu nie zmienia.
--  * Umowy 12M, karnety zawieszone i oczekujące (jeszcze nierozpoczęte) – bez zmian.
--
-- Funkcja karnety_bufor_przelicz(p_wykonaj): true – zmienia dane; false – tylko zwraca listę decyzji (podgląd).
-- Harmonogram: co godzinę (minuta 7). Wyłączenie: select cron.unschedule('karnety-bufor');
-- Cofnięcie całości: supabase/rollback/20261204170000_karnety_bufor.sql

-- 1. Dziennik decyzji (czytać może tylko administrator)
create table if not exists public.karnety_bufor_dziennik (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  klient_id bigint not null,
  akcja text not null,
  karnet text,
  szczegoly jsonb
);
create index if not exists karnety_bufor_dziennik_klient on public.karnety_bufor_dziennik (klient_id, created_at desc);
alter table public.karnety_bufor_dziennik enable row level security;
drop policy if exists "karnety_bufor_dziennik: odczyt admin" on public.karnety_bufor_dziennik;
create policy "karnety_bufor_dziennik: odczyt admin" on public.karnety_bufor_dziennik
  for select to authenticated using (public.is_admin());

-- 2. Data zajęć z klucza zapisu („12_07/12”, „j_9_7/12”, „12_2026-12-07”). Rok bez roku w kluczu: najbliższy
--    podanej dacie (np. dacie ważności karnetu). Przy błędzie – null.
create or replace function public.karnet_data_zajec(p_klucz text, p_wzgledem date)
returns date
language plpgsql
immutable
set search_path to ''
as $$
declare
  s text;
  d integer;
  m integer;
  y integer;
  kand date;
begin
  if p_klucz is null or p_wzgledem is null then
    return null;
  end if;
  s := substring(p_klucz from '_([^_]+)$');
  if s is null then
    return null;
  end if;
  if s ~ '^[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}$' then
    return s::date;
  end if;
  if s ~ '^[0-9]{1,2}/[0-9]{1,2}/[0-9]{2,4}$' then
    y := split_part(s, '/', 3)::integer;
    return make_date(case when y < 100 then 2000 + y else y end, split_part(s, '/', 2)::integer, split_part(s, '/', 1)::integer);
  end if;
  if s ~ '^[0-9]{1,2}/[0-9]{1,2}$' then
    d := split_part(s, '/', 1)::integer;
    m := split_part(s, '/', 2)::integer;
    y := extract(year from p_wzgledem)::integer;
    kand := make_date(y, m, d);
    if kand > p_wzgledem + 183 then
      kand := make_date(y - 1, m, d);
    elsif kand < p_wzgledem - 182 then
      kand := make_date(y + 1, m, d);
    end if;
    return kand;
  end if;
  return null;
exception when others then
  return null;
end;
$$;
revoke all on function public.karnet_data_zajec(text, date) from public, anon, authenticated;

-- 3. Długość karnetu z cennika w dniach („42 dni”, „6 miesięcy”, „1 rok”) – null, gdy nie wiadomo
create or replace function public.karnet_dni_dlugosci(p text)
returns integer
language sql
immutable
set search_path to ''
as $$
  select case
    when p ~* '[0-9]+\s*(rok|lat)' then substring(p from '[0-9]+')::integer * 366
    when p ~* '[0-9]+\s*mies' then substring(p from '[0-9]+')::integer * 31
    when p ~* '[0-9]+\s*(dni|dzie)' then substring(p from '[0-9]+')::integer
    when p ~* '[0-9]+\s*tydz' then substring(p from '[0-9]+')::integer * 7
    else null
  end;
$$;
revoke all on function public.karnet_dni_dlugosci(text) from public, anon, authenticated;

-- 4. Bezpieczne odczytanie daty z pola karnetu
create or replace function public.karnet_data(p text)
returns date
language plpgsql
immutable
set search_path to ''
as $$
begin
  if p is null or p !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then
    return null;
  end if;
  return substring(p from 1 for 10)::date;
exception when others then
  return null;
end;
$$;
revoke all on function public.karnet_data(text) from public, anon, authenticated;

-- 5. Przeliczenie bufora wszystkich klubowiczów
create or replace function public.karnety_bufor_przelicz(p_wykonaj boolean default true)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  teraz timestamp := now() at time zone 'Europe/Warsaw';
  c record;
  z record;
  v jsonb;
  k jsonb;
  nowe jsonb;
  i integer;
  zmiana boolean;
  utrata boolean;
  ciaglosc_zostaje boolean;
  umowa boolean;
  ilosc boolean;
  poz integer;
  wazny_do date;
  wazny_od date;
  okno_od date;
  koniec date;
  bufor date;
  zapisany_bufor date;
  ostatni date;
  zarezerwowany boolean;
  d date;
  zaj jsonb;
  godz text;
  koniec_zajec timestamp;
  def record;
  ma_def boolean;
  powod text;
  cena numeric;
  z_buforem boolean;
  v_nazwa text;
  status text;
  decyzje jsonb := '[]'::jsonb;
  n_bufor integer := 0;
  n_usun integer := 0;
  n_utrata integer := 0;
  v_bonus numeric;
begin
  for c in
    select kl.id, kl."karnetyKlubowicza" as karnety, kl.portfel_bonus
      from public.klienci kl
     where kl."karnetyKlubowicza" is not null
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
    if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) = 0 then
      continue;
    end if;

    nowe := '[]'::jsonb;
    zmiana := false;
    utrata := false;
    ciaglosc_zostaje := false;

    for i in 0 .. jsonb_array_length(v) - 1 loop
      k := v -> i;
      if jsonb_typeof(k) <> 'object' then
        nowe := nowe || jsonb_build_array(k);
        continue;
      end if;
      v_nazwa := coalesce(nullif(k ->> 'nazwa', ''), nullif(k ->> 'pass', ''), '');
      umowa := coalesce(k -> 'isContract12M' = 'true'::jsonb, false)
               or lower(coalesce(k ->> 'typKarnetu', k ->> 'typ_karnetu', '')) like '%umowa%'
               or lower(v_nazwa) like '%umowa%';
      wazny_do := public.karnet_data(k ->> 'waznyDo');
      wazny_od := coalesce(public.karnet_data(k ->> 'waznyOd'),
                           public.karnet_data(substring(coalesce(k ->> 'statusTekst', '') from '(?i)wa[żz]ny\s+od:\s*([0-9]{4}-[0-9]{2}-[0-9]{2})')));

      select kk.cena, kk.dlugosc into def
        from public.katalog_karnetow kk
       where lower(trim(kk.nazwa)) = lower(trim(v_nazwa))
       order by kk.id
       limit 1;
      ma_def := found;
      cena := coalesce(case when ma_def then def.cena end, public.portfel_liczba(k ->> 'cena'), 0);
      z_buforem := cena > 150;

      -- bez zmian: umowa, brak daty ważności, karnet zawieszony, karnet oczekujący
      if umowa or wazny_do is null
         or coalesce(k ->> 'zawieszonyOd', '') <> ''
         or (wazny_od is not null and wazny_od > dzis)
         or coalesce(k ->> 'statusTekst', '') ilike '%oczekuj%' then
        nowe := nowe || jsonb_build_array(k);
        ciaglosc_zostaje := ciaglosc_zostaje or umowa or z_buforem;
        continue;
      end if;

      ilosc := public.automat_karnet_ilosciowy(k) and coalesce(k ->> 'pozostaloWejsc', '') ~ '^\s*[+-]?[0-9]{1,9}';
      poz := case when ilosc then substring(trim(k ->> 'pozostaloWejsc') from '^[+-]?[0-9]{1,9}')::integer end;
      koniec := null;
      powod := null;
      zarezerwowany := false;

      if ilosc and poz <= 0 then
        -- ostatni trening: zapisy klubowicza w okresie karnetu (bez zajęć odwołanych)
        okno_od := coalesce(wazny_od, wazny_do - coalesce(public.karnet_dni_dlugosci(case when ma_def then def.dlugosc end), 42));
        ostatni := null;
        for z in select zz.class_key from public.zapisy_zajec zz where zz.klient_id = c.id loop
          d := public.karnet_data_zajec(z.class_key, wazny_do);
          if d is null or d < okno_od or d > wazny_do then
            continue;
          end if;
          zaj := public.automat_zajecia(substring(z.class_key from '^(.*)_[^_]+$'), d);
          if zaj is not null and coalesce((zaj ->> 'odwolane')::boolean, false) then
            continue;
          end if;
          godz := coalesce(substring(coalesce(zaj ->> 'end', '') from '^[0-9]{1,2}:[0-9]{2}'),
                           substring(coalesce(zaj ->> 'start', '') from '^[0-9]{1,2}:[0-9]{2}'), '23:59');
          koniec_zajec := d + godz::time;
          if koniec_zajec > teraz then
            zarezerwowany := true;
          elsif ostatni is null or d > ostatni then
            ostatni := d;
          end if;
        end loop;

        if not zarezerwowany then
          zapisany_bufor := public.karnet_data(k ->> 'zeroEntriesGraceUntil');
          koniec := coalesce(ostatni, public.karnet_data(k ->> 'koniecKarnetu'), zapisany_bufor - 1, dzis);
          -- bufor już ogłoszony wcześniej (np. przez stronę) nie jest skracany
          if zapisany_bufor is not null and zapisany_bufor - 1 > koniec then
            koniec := zapisany_bufor - 1;
          end if;
          powod := 'wejscia';
        end if;
      end if;

      -- data ważności minęła wcześniej (albo wejścia zostały)
      if wazny_do < dzis and (koniec is null or wazny_do < koniec) and not zarezerwowany then
        koniec := wazny_do;
        powod := 'data';
      end if;

      if koniec is null then
        -- karnet aktywny: usuń stare oznaczenia bufora, jeśli zostały (np. zwrot wejścia, przedłużenie)
        if k ? 'buforDo' or k ? 'koniecKarnetu' then
          k := (k - 'buforDo' - 'koniecKarnetu') || jsonb_build_object('statusTekst', 'Ważny do: ' || wazny_do);
          if ilosc and poz > 0 then
            k := k || jsonb_build_object('zeroEntriesGraceUntil', null);
          end if;
          zmiana := true;
        end if;
        nowe := nowe || jsonb_build_array(k);
        ciaglosc_zostaje := ciaglosc_zostaje or z_buforem;
        continue;
      end if;

      bufor := koniec + 1;

      if not z_buforem then
        if dzis > koniec then
          zmiana := true;
          n_usun := n_usun + 1;
          decyzje := decyzje || jsonb_build_object('klient_id', c.id, 'akcja', 'usuniety_bez_bufora', 'karnet', v_nazwa,
                                                   'koniec', koniec, 'cena', cena);
        else
          -- dzień końca: zapamiętaj go (koniecKarnetu; strona czyści zeroEntriesGraceUntil karnetów do 150 zł),
          -- żeby jutro karnet zniknął
          if ilosc and powod = 'wejscia' and coalesce(k ->> 'koniecKarnetu', '') <> koniec::text then
            k := k || jsonb_build_object('koniecKarnetu', koniec);
            zmiana := true;
          end if;
          nowe := nowe || jsonb_build_array(k);
        end if;
        continue;
      end if;

      if dzis <= bufor then
        -- dzień końca albo dzień bufora: karnet zostaje z oznaczeniem bufora
        status := case when powod = 'wejscia' then 'Wykorzystano wejścia – bufor ciągłości do ' || bufor
                       else 'Karnet wygasł – bufor ciągłości do ' || bufor end;
        if coalesce(k ->> 'buforDo', '') <> bufor::text then
          n_bufor := n_bufor + 1;
          decyzje := decyzje || jsonb_build_object('klient_id', c.id, 'akcja', 'bufor', 'karnet', v_nazwa,
                                                   'koniec', koniec, 'bufor_do', bufor, 'cena', cena);
        end if;
        if coalesce(k ->> 'buforDo', '') <> bufor::text
           or coalesce(k ->> 'statusTekst', '') <> status
           or (ilosc and (coalesce(k ->> 'zeroEntriesGraceUntil', '') <> bufor::text or poz > 0)) then
          k := k || jsonb_build_object('buforDo', bufor, 'statusTekst', status);
          if ilosc then
            k := k || jsonb_build_object('zeroEntriesGraceUntil', bufor, 'pozostaloWejsc', least(poz, 0));
          end if;
          zmiana := true;
        end if;
        nowe := nowe || jsonb_build_array(k);
        ciaglosc_zostaje := true;
        continue;
      end if;

      -- po buforze bez zakupu: karnet znika
      zmiana := true;
      utrata := true;
      n_usun := n_usun + 1;
      decyzje := decyzje || jsonb_build_object('klient_id', c.id, 'akcja', 'usuniety_po_buforze', 'karnet', v_nazwa,
                                               'koniec', koniec, 'bufor_do', bufor, 'cena', cena);
    end loop;

    -- utrata ciągłości: usunięto karnet po buforze i nie został żaden karnet, który ją podtrzymuje
    utrata := utrata and not ciaglosc_zostaje;
    if utrata then
      n_utrata := n_utrata + 1;
      decyzje := decyzje || jsonb_build_object('klient_id', c.id, 'akcja', 'utrata_ciaglosci', 'bonus', coalesce(c.portfel_bonus, 0));
    end if;

    if p_wykonaj and zmiana then
      update public.klienci set "karnetyKlubowicza" = nowe where id = c.id;
      if utrata then
        select coalesce(kl.portfel_bonus, 0) into v_bonus from public.klienci kl where kl.id = c.id for update;
        update public.klienci
           set "hasLostContinuity" = true,
               has_lost_continuity = true,
               rabat = 0,
               discount = '',
               "systemDiscountOffset" = 0,
               system_discount_offset = 0,
               -- bonus w portfelu wygasa (wyzwalacz portfela: wydatek zużywa najpierw bonus)
               portfel = case when v_bonus > 0 then coalesce(portfel, 0) - v_bonus else portfel end
         where id = c.id;
        insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
        values (c.id, 'utrata_ciaglosci', null,
                'Automatyczne usunięcie karnetu po dniu bufora – utrata ciągłości i rabatu za ciągłość');
        if v_bonus > 0 then
          insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
          values (c.id, 'bonus_wygasl', -v_bonus,
                  'Wygaśnięcie bonusu w portfelu (' || public.portfel_tekst(v_bonus) || ') – utrata ciągłości karnetu');
        end if;
      end if;
    end if;
  end loop;

  if p_wykonaj and jsonb_array_length(decyzje) > 0 then
    insert into public.karnety_bufor_dziennik (klient_id, akcja, karnet, szczegoly)
    select (x ->> 'klient_id')::bigint, x ->> 'akcja', x ->> 'karnet', x
      from jsonb_array_elements(decyzje) x;
  end if;

  return jsonb_build_object('dzis', dzis, 'wykonano', p_wykonaj, 'bufor', n_bufor, 'usuniete', n_usun,
                            'utrata_ciaglosci', n_utrata, 'decyzje', decyzje);
end;
$$;
revoke all on function public.karnety_bufor_przelicz(boolean) from public, anon, authenticated;

-- 6. Harmonogram: co godzinę (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule('karnety-bufor') where exists (select 1 from cron.job where jobname = 'karnety-bufor')$q$;
    execute $q$select cron.schedule('karnety-bufor', '7 * * * *', 'select public.karnety_bufor_przelicz(true);')$q$;
  end if;
end $$;
