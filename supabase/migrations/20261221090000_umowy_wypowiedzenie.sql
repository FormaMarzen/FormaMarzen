-- Umowy: wypowiedzenie umowy 12M – 09.12.2026
--
-- Wzór umowy (§ 3–4) i decyzje właściciela (09.12.2026):
--  * „zwykle”        – 3-miesięczny okres wypowiedzenia liczony od 1. dnia miesiąca po miesiącu złożenia
--                      (złożone w grudniu → umowa kończy się 31 marca). Składa klubowicz (zakładka Karnet)
--                      albo administrator (profil klienta).
--  * „wazne_powody”  – jednomiesięczny okres na koniec miesiąca, w którym klubowicz powiadomił klub
--                      (złożone w grudniu → 31 stycznia); tylko za zgodą klubu, więc składa tylko administrator.
--  * „natychmiast”   – rażące naruszenie regulaminu; tylko administrator; karnet znika od razu.
--  * Wcześniejsze rozwiązanie: dni zawieszenia i bonus za zawieszenie przepadają (bonusClaimed = true);
--    w okresie wypowiedzenia nie można zawiesić karnetu (trwające zawieszenie kończy się normalnie).
--  * Gdy umowa i tak kończy się wcześniej niż okres wypowiedzenia (np. ostatni miesiąc, bonus) – wypowiadać
--    nie trzeba: komunikat, że wygaśnie sama (bonus za zawieszenie zostaje).
--  * W karnecie: liczba rat skrócona do końca okresu wypowiedzenia (np. „5 / 12” → „5 / 8”) – raty płaci się
--    jak dotąd; po ostatniej opłaconej racie karnet znika dzień po końcu ważności (umowy_koniec_usun) z utratą
--    ciągłości („Mój bonus” od nowa) i wiadomością na czacie. Pole „wypowiedzenie” w karnecie.
--  * Dowód: tabela umowy_wypowiedzenia (kto, kiedy – czas z serwera, e-mail konta, IP, urządzenie, tryb, powód).
--  * Administrator może cofnąć wypowiedzenie (nie natychmiastowe), dopóki karnet jest w profilu.
--
-- Cofnięcie: supabase/rollback/20261221090000_umowy_wypowiedzenie.sql

-- 1. dowód wypowiedzenia
create table if not exists public.umowy_wypowiedzenia (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  klient_id bigint,
  karnet_id text not null,
  nazwa_karnetu text,
  tryb text not null check (tryb in ('zwykle', 'wazne_powody', 'natychmiast')),
  zlozono date not null,
  koniec date not null,
  rata_przed text,
  rata_po text,
  powod text,
  zlozyl text not null check (zlozyl in ('klubowicz', 'administrator')),
  email text,
  ip text,
  urzadzenie text,
  szczegoly jsonb,
  anulowano_at timestamptz,
  anulowal text
);
create index if not exists umowy_wypowiedzenia_klient on public.umowy_wypowiedzenia (klient_id, created_at desc);
alter table public.umowy_wypowiedzenia enable row level security;
revoke all on table public.umowy_wypowiedzenia from anon, authenticated;
grant select on table public.umowy_wypowiedzenia to authenticated;
drop policy if exists "umowy_wypowiedzenia: swoje albo administrator" on public.umowy_wypowiedzenia;
create policy "umowy_wypowiedzenia: swoje albo administrator" on public.umowy_wypowiedzenia
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));

-- 2. plan wypowiedzenia dla karnetu umowy (wewnętrzna)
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

-- 3. stan wypowiedzenia (klubowicz – swój, administrator – wskazany klubowicz)
create or replace function public.umowa_wypowiedzenie_stan(p_klient_id bigint default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_admin boolean := public.is_admin();
  v_id bigint;
  kl record;
  k jsonb;
  wynik jsonb := '[]'::jsonb;
  historia jsonb;
begin
  if p_klient_id is not null and v_admin then
    v_id := p_klient_id;
  else
    select min(m) into v_id from public.moje_id_klienta() m;
  end if;
  if v_id is null then
    return jsonb_build_object('karnety', '[]'::jsonb, 'historia', '[]'::jsonb);
  end if;
  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = v_id;
  if not found then
    return jsonb_build_object('karnety', '[]'::jsonb, 'historia', '[]'::jsonb);
  end if;
  for k in select e from jsonb_array_elements(public.umowa_karnety_klienta(kl.karnety)) e
            where jsonb_typeof(e) = 'object' and public.umowa_karnet(e) loop
    wynik := wynik || jsonb_build_array(jsonb_build_object(
      'karnet_id', k ->> 'id',
      'nazwa', k ->> 'nazwa',
      'rata', k ->> 'rata',
      'waznyDo', k ->> 'waznyDo',
      'wypowiedzenie', k -> 'wypowiedzenie',
      'plany', case when p_klient_id is not null and v_admin
                    then jsonb_build_object('zwykle', public.umowa_wypowiedzenie_plan(k, 'zwykle', dzis),
                                            'wazne_powody', public.umowa_wypowiedzenie_plan(k, 'wazne_powody', dzis),
                                            'natychmiast', public.umowa_wypowiedzenie_plan(k, 'natychmiast', dzis))
                    else jsonb_build_object('zwykle', public.umowa_wypowiedzenie_plan(k, 'zwykle', dzis)) end));
  end loop;
  select coalesce(jsonb_agg(to_jsonb(w) - 'ip' - 'urzadzenie' order by w.id desc), '[]'::jsonb) into historia
    from public.umowy_wypowiedzenia w where w.klient_id = v_id;
  return jsonb_build_object('dzis', dzis, 'karnety', wynik, 'historia', historia);
end;
$$;
revoke all on function public.umowa_wypowiedzenie_stan(bigint) from public, anon;
grant execute on function public.umowa_wypowiedzenie_stan(bigint) to authenticated;

-- 4. zakończenie umowy: także umowy wypowiedziane (koniec = ważność, inny tekst) i rozwiązanie natychmiastowe
--    (karnet znika od razu – wywołanie dla jednego klubowicza z umowa_wypowiedz)
drop function if exists public.umowy_koniec_usun(boolean, date);
create or replace function public.umowy_koniec_usun(p_wykonaj boolean default true, p_dzis date default null,
                                                    p_klient_id bigint default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := coalesce(p_dzis, (now() at time zone 'Europe/Warsaw')::date);
  c record;
  v jsonb;
  e jsonb;
  nowe jsonb;
  usuniete jsonb;
  v_rata text;
  v_n integer;
  v_max integer;
  v_bonus boolean;
  w date;
  v_koniec date;
  v_plan jsonb;
  v_ciaglosc boolean;
  v_inny_wazny boolean;
  v_cena numeric;
  v_utrata boolean;
  v_bonus_portfel numeric;
  v_wyp integer;
  v_tresc text;
  lista jsonb := '[]'::jsonb;
begin
  for c in
    select kl.id, kl."karnetyKlubowicza" as karnety
      from public.klienci kl
     where kl."karnetyKlubowicza" is not null
       and jsonb_typeof(kl."karnetyKlubowicza") in ('array', 'string')
       and (p_klient_id is null or kl.id = p_klient_id)
     order by kl.id
  loop
    v := public.umowa_karnety_klienta(c.karnety);
    if jsonb_array_length(v) = 0 then
      continue;
    end if;
    nowe := '[]'::jsonb;
    usuniete := '[]'::jsonb;

    for e in select x from jsonb_array_elements(v) with ordinality t(x, o) order by o loop
      v_koniec := null;
      if jsonb_typeof(e) = 'object' and public.umowa_karnet(e)
         and jsonb_typeof(e -> 'przedluzenie') is distinct from 'object'
         and (coalesce(e ->> 'zawieszonyOd', '') = '' or e -> 'wypowiedzenie' ->> 'tryb' = 'natychmiast') then
        v_rata := lower(coalesce(e ->> 'rata', ''));
        v_max := coalesce(nullif(substring(v_rata from '/\s*([0-9]{1,3})'), '')::integer, 12);
        v_n := coalesce(substring(v_rata from '^\s*([0-9]{1,3})\s*/')::integer, 0);
        v_bonus := v_rata like '%bonus%' or coalesce(e ->> 'bonusActivated', '') = 'true';
        w := public.karnet_data(e ->> 'waznyDo');
        if w is not null and (v_bonus or (v_n > 0 and v_n >= v_max)) then
          if jsonb_typeof(e -> 'wypowiedzenie') = 'object' then
            -- umowa wypowiedziana: kończy się z końcem ważności (bonus za zawieszenie przepadł)
            v_koniec := w;
          elsif v_max = 12 then
            v_plan := public.umowa_przedluzenie_plan(e, dzis);
            v_koniec := coalesce(public.karnet_data(v_plan ->> 'pokryte_do'), w);
          else
            v_koniec := w;
          end if;
          if dzis <= v_koniec then
            v_koniec := null;
          elsif exists (select 1 from public.umowy u
                         where u.klient_id = c.id and u.status = 'do_podpisu'
                           and u.szczegoly ->> 'karnet_id' = e ->> 'id'
                           and u.podpisz_do is not null and u.podpisz_do > now()) then
            -- administrator przygotował przedłużenie – czekamy na podpis
            v_koniec := null;
          end if;
        end if;
      end if;

      if v_koniec is null then
        nowe := nowe || jsonb_build_array(e);
      else
        usuniete := usuniete || jsonb_build_array(jsonb_build_object(
          'karnet_id', e ->> 'id', 'nazwa', e ->> 'nazwa', 'rata', e ->> 'rata', 'waznyDo', e ->> 'waznyDo',
          'koniec', v_koniec, 'wypowiedzenie', e -> 'wypowiedzenie'));
      end if;
    end loop;

    if jsonb_array_length(usuniete) = 0 then
      continue;
    end if;

    -- ciągłość zostaje, jeśli w profilu jest inny karnet, który ją podtrzymuje (umowa albo karnet powyżej 150 zł)
    v_ciaglosc := false;
    v_inny_wazny := false;
    for e in select x from jsonb_array_elements(nowe) x where jsonb_typeof(x) = 'object' loop
      select kk.cena into v_cena from public.katalog_karnetow kk
       where lower(trim(kk.nazwa)) = lower(trim(coalesce(nullif(e ->> 'nazwa', ''), e ->> 'pass', '')))
       order by kk.id limit 1;
      v_cena := coalesce(v_cena, public.portfel_liczba(e ->> 'cena'), 0);
      if (public.umowa_karnet(e) or v_cena > 150)
         and coalesce(public.karnet_data(e ->> 'waznyDo'), dzis) >= dzis then
        v_ciaglosc := true;
      end if;
      if coalesce(public.karnet_data(e ->> 'waznyDo'), dzis) >= dzis then
        v_inny_wazny := true;
      end if;
      v_cena := null;
    end loop;
    v_utrata := not v_ciaglosc;
    v_wyp := null;

    if p_wykonaj then
      perform 1 from public.klienci x where x.id = c.id for update;
      update public.klienci x
         set "karnetyKlubowicza" = case when jsonb_typeof(x."karnetyKlubowicza") = 'string' then to_jsonb(nowe::text) else nowe end,
             "Wygasa" = (select max(public.karnet_data(y ->> 'waznyDo'))::text from jsonb_array_elements(nowe) y
                          where jsonb_typeof(y) = 'object')
       where x.id = c.id;
      -- wypisanie z przyszłych zajęć tylko wtedy, gdy nie został żaden inny ważny karnet
      v_wyp := case when v_inny_wazny then 0 else public.zapisy_wypisz_przyszle(c.id) end;

      insert into public.transakcje (klient_id, typ_operacji, opis)
      select c.id, 'umowa_zakonczona',
             'Automatycznie usunięto karnet umowy „' || coalesce(u ->> 'nazwa', 'umowa') || '” (rata ' || coalesce(u ->> 'rata', '–')
             || ') – ' || case when jsonb_typeof(u -> 'wypowiedzenie') = 'object'
                               then 'umowa rozwiązana (wypowiedzenie z '
                                    || to_char((u -> 'wypowiedzenie' ->> 'zlozono')::date, 'DD.MM.YYYY') || ')'
                               else 'umowa zakończona ' || to_char((u ->> 'koniec')::date, 'DD.MM.YYYY') || ' bez przedłużenia' end || '.'
             || case when v_wyp > 0 then ' Wypisano z ' || v_wyp || ' przyszłych zajęć.' else '' end
        from jsonb_array_elements(usuniete) u;

      if v_utrata then
        select coalesce(kl.portfel_bonus, 0) into v_bonus_portfel from public.klienci kl where kl.id = c.id;
        update public.klienci
           set "hasLostContinuity" = true,
               has_lost_continuity = true,
               rabat = 0,
               discount = '',
               "systemDiscountOffset" = 0,
               system_discount_offset = 0,
               -- bonus w portfelu wygasa (wyzwalacz portfela: wydatek zużywa najpierw bonus)
               portfel = case when v_bonus_portfel > 0 then coalesce(portfel, 0) - v_bonus_portfel else portfel end
         where id = c.id;
        insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
        values (c.id, 'utrata_ciaglosci', null,
                case when jsonb_typeof(usuniete -> 0 -> 'wypowiedzenie') = 'object'
                     then 'Rozwiązanie umowy (wypowiedzenie) – utrata ciągłości i rabatu za ciągłość'
                     else 'Zakończenie umowy bez przedłużenia – utrata ciągłości i rabatu za ciągłość' end);
        if v_bonus_portfel > 0 then
          insert into public.transakcje (klient_id, typ_operacji, kwota, opis)
          values (c.id, 'bonus_wygasl', -v_bonus_portfel,
                  'Wygaśnięcie bonusu w portfelu (' || public.portfel_tekst(v_bonus_portfel) || ') – zakończenie umowy bez przedłużenia');
        end if;
      end if;

      v_tresc := 'Twoja umowa „' || coalesce(usuniete -> 0 ->> 'nazwa', 'umowa') || '” '
                 || case when usuniete -> 0 -> 'wypowiedzenie' ->> 'tryb' = 'natychmiast'
                         then 'została rozwiązana przez klub ze skutkiem natychmiastowym'
                         when jsonb_typeof(usuniete -> 0 -> 'wypowiedzenie') = 'object'
                         then 'zakończyła się ' || to_char((usuniete -> 0 ->> 'koniec')::date, 'DD.MM.YYYY')
                              || ' zgodnie z wypowiedzeniem z ' || to_char((usuniete -> 0 -> 'wypowiedzenie' ->> 'zlozono')::date, 'DD.MM.YYYY')
                         else 'zakończyła się ' || to_char((usuniete -> 0 ->> 'koniec')::date, 'DD.MM.YYYY')
                              || ' i nie została przedłużona' end
                 || ', dlatego karnet został usunięty z Twojego profilu.'
                 || case when v_wyp > 0 then ' Wypisaliśmy Cię też z zaplanowanych zajęć (' || v_wyp || ').' else '' end
                 || ' Aby dalej trenować, kup nowy karnet w zakładce Karnet albo skontaktuj się z klubem.';
      insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
      values (5000, 'Forma Marzeń (System)', null, c.id, null, v_tresc, false, false, '{}'::jsonb);

      insert into public.karnety_bufor_dziennik (klient_id, akcja, karnet, szczegoly)
      select c.id, 'umowa_zakonczona', u ->> 'nazwa',
             u || jsonb_build_object('utrata_ciaglosci', v_utrata, 'wypisano', v_wyp)
        from jsonb_array_elements(usuniete) u;
    end if;

    lista := lista || jsonb_build_array(jsonb_build_object(
      'klient_id', c.id, 'usuniete', usuniete, 'utrata_ciaglosci', v_utrata, 'wypisano', v_wyp));
  end loop;

  return jsonb_build_object('dzis', dzis, 'wykonano', p_wykonaj, 'liczba', jsonb_array_length(lista), 'lista', lista);
end;
$$;
revoke all on function public.umowy_koniec_usun(boolean, date, bigint) from public, anon, authenticated;

-- 5. złożenie wypowiedzenia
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

  k := k || jsonb_build_object(
    'rata', v_plan ->> 'rata_po',
    'bonusClaimed', true,
    'wypowiedzenie', jsonb_build_object('id', v_wid, 'tryb', p_tryb, 'zlozono', dzis, 'koniec', v_plan ->> 'koniec',
                                        'rata_przed', k ->> 'rata', 'bonusClaimed_przed', coalesce(k -> 'bonusClaimed', 'false'::jsonb)));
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
          || ') – koniec umowy ' || to_char((v_plan ->> 'koniec')::date, 'DD.MM.YYYY') || ', rata '
          || coalesce(v_plan ->> 'rata_przed', '–') || ' → ' || (v_plan ->> 'rata_po') || '.');

  if p_tryb = 'natychmiast' then
    perform public.umowy_koniec_usun(true, null, v_id);
  else
    v_tresc := 'Potwierdzamy przyjęcie wypowiedzenia umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” (złożone '
               || to_char(dzis, 'DD.MM.YYYY') || '). Umowa kończy się ' || to_char((v_plan ->> 'koniec')::date, 'DD.MM.YYYY') || '. '
               || case when (v_plan ->> 'raty_do_zaplaty')::integer > 0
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

-- 6. cofnięcie wypowiedzenia (administrator; nie dotyczy rozwiązania natychmiastowego)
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
  v_n := coalesce(substring(lower(coalesce(k ->> 'rata', '')) from '^\s*([0-9]{1,3})\s*/')::integer, 0);
  v_max := coalesce(nullif(substring(coalesce(k -> 'wypowiedzenie' ->> 'rata_przed', '') from '/\s*([0-9]{1,3})'), '')::integer, 12);
  v_rata := v_n || ' / ' || v_max;
  k := (k - 'wypowiedzenie') || jsonb_build_object('rata', v_rata,
         'bonusClaimed', coalesce(k -> 'wypowiedzenie' -> 'bonusClaimed_przed', 'false'::jsonb));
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

-- 7. zawieszenie karnetu: w okresie wypowiedzenia umowy – odmowa (reszta bez zmian)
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
  if jsonb_typeof(k -> 'wypowiedzenie') = 'object' then
    return jsonb_build_object('ok', false, 'powod', 'Umowa jest wypowiedziana – w okresie wypowiedzenia nie można zawiesić karnetu.');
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
