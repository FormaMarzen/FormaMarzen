-- Przypomnienie o racie umowy 12M – wysyła serwer (push + wiadomość na czacie), 09.12.2026
--
-- Decyzja właściciela (09.12.2026):
--  * 1. dnia miesiąca od 9:00: „dziś termin płatności raty N / 12 (kwota) – zapłać do 3. dnia, żeby uniknąć blokady”,
--  * 3. dnia miesiąca od 9:00 (tylko gdy nadal nie zapłacono): „dziś ostatni dzień – od jutra blokada zapisów”,
--  * do tych samych osób, które 4. dnia dostałyby blokadę (umowy_nieoplacone: karnet umowy i „opłacona do”
--    pusta albo wcześniejsza niż 1. dzień miesiąca); kto zapłaci wcześniej – nie dostaje,
--  * pomijane: umowy w całości opłacone (12 / 12, bonus za zawieszenie) – nie ma czego płacić,
--  * każde przypomnienie raz w miesiącu, w treści prawdziwa kwota i numer raty (albo prorata przy przedłużeniu),
--  * push i wiadomość na czacie, kliknięcie otwiera zakładkę Karnet.
--
-- Jak to działa (tak samo jak powiadomienia o końcu karnetu, migracja 20261223090000):
--  * dziennik karnety_powiadomienia – nowe rodzaje 'rata_termin' i 'rata_ostatni_dzien' (klucz: miesiąc RRRR-MM),
--  * umowy_raty_przypomnij(p_wykonaj, p_teraz) – serwer co godzinę (minuta 29), działa tylko 1. i 3. dnia 9:00–21:59;
--    p_wykonaj = false – tylko lista (podgląd); true – dziennik, czat i prośba o push (/api/karnety-koniec).
-- Cofnięcie: supabase/rollback/20261224090000_umowy_raty_przypomnienia.sql

-- 1. Nowe rodzaje wpisów w dzienniku
alter table public.karnety_powiadomienia drop constraint if exists karnety_powiadomienia_rodzaj_check;
alter table public.karnety_powiadomienia add constraint karnety_powiadomienia_rodzaj_check
  check (rodzaj in ('przed_koncem', 'ostatnie_wejscie', 'bufor', 'koniec', 'rata_termin', 'rata_ostatni_dzien'));

-- 2. Wyszukanie i wysyłka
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
      v_co := case when krok ->> 'etap' = 'prorata' then 'proraty' else 'raty 1 / 12' end;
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

-- 3. Harmonogram: co godzinę, minuta 29 (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-raty-przypomnienia') where exists (select 1 from cron.job where jobname = 'umowy-raty-przypomnienia');
    perform cron.schedule('umowy-raty-przypomnienia', '29 * * * *', 'select public.umowy_raty_przypomnij(true);');
  end if;
end;
$cron$;
