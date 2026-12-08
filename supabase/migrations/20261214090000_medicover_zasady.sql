-- Karnet Medicover – zasady (decyzje właściciela z 08.12.2026):
--  * ważność po zakupie: zakup 1–19 dnia miesiąca → do końca bieżącego miesiąca, od 20. dnia → do końca kolejnego,
--  * nigdy dłużej niż do końca kolejnego miesiąca; tylko jeden ważny karnet Medicover,
--  * przedłużenie ważnego Medicovera – od 20. dnia miesiąca, do końca kolejnego miesiąca,
--  * brak obecności: 21 dni od ostatnich zajęć (albo 14 dni od zakupu, gdy nie było żadnych) → karnet usunięty,
--    wypisanie ze wszystkich przyszłych zajęć, wiadomość w czacie + powiadomienie push.
--    Obecność = zapis na zajęcia, które już się odbyły (do dziś), chyba że trener zaznaczył „nieobecny”
--    (lista rezerwowa się nie liczy).
--    Koniec zawieszenia liczy się jak obecność (dni zawieszenia nie „zjadają” 21 dni); zawieszony karnet nie jest usuwany.
--
--  * medicover_karnet(k)           – czy karnet to Medicover (po nazwie),
--  * klienci_medicover_zasady()    – strażnik na profilu (każda ścieżka: zakup przez klubowicza, administrator,
--                                     rejestracja, starsza wersja aplikacji): nowy Medicover dostaje ważność wg zasad
--                                     i datę zakupu; przedłużenie przez klubowicza przed 20. dniem – odmowa; ważność
--                                     nigdy dalej niż do końca kolejnego miesiąca; drugi ważny Medicover – odmowa.
--                                     Automaty serwera (bez logowania) nigdy nie dostają odmowy – tylko przycięcie daty.
--  * karnet_kup_portfelem / karnet_przedluz_portfelem – dla Medicovera odsyłają stronie listę karnetów po strażniku,
--  * zapisy_wypisz_przyszle(klient, teraz) – wypisanie ze wszystkich zajęć, które jeszcze się nie zaczęły,
--  * medicover_do_usuniecia(teraz) – lista do usunięcia (podgląd), medicover_usun(wykonaj, teraz) – usunięcie,
--  * pg_cron „medicover” – codziennie ok. 7:17 (zimą; latem 8:17) czasu polskiego.
-- Cofnięcie: supabase/rollback/20261214090000_medicover_zasady.sql

create or replace function public.medicover_karnet(k jsonb)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select coalesce(jsonb_typeof(k) = 'object', false)
     and lower(coalesce(nullif(k ->> 'nazwa', ''), k ->> 'pass', '')) like '%medicover%';
$$;
revoke all on function public.medicover_karnet(jsonb) from public, anon, authenticated;

-- „teraz” dla zasad Medicovera; ustawienie forma.medicover_teraz (tylko w teście bazy, w jednej transakcji)
-- pozwala sprawdzić zasadę 20. dnia w dowolnym dniu – aplikacja nie ma jak go ustawić
create or replace function public.medicover_teraz()
returns timestamptz
language sql
stable
set search_path to ''
as $$
  select coalesce(nullif(current_setting('forma.medicover_teraz', true), '')::timestamptz, now());
$$;
revoke all on function public.medicover_teraz() from public, anon, authenticated;

-- 1. Strażnik na profilu klubowicza
create or replace function public.klienci_medicover_zasady()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  dzis date := (public.medicover_teraz() at time zone 'Europe/Warsaw')::date;
  kon_b date := (date_trunc('month', dzis) + interval '1 month - 1 day')::date;
  kon_n date := (date_trunc('month', dzis) + interval '2 months - 1 day')::date;
  od20 boolean := extract(day from dzis)::integer >= 20;
  zalogowany boolean := auth.uid() is not null;
  klient boolean := auth.uid() is not null and not coalesce(public.is_admin(), false);
  v jsonb;
  stare jsonb := '[]'::jsonb;
  wynik jsonb := '[]'::jsonb;
  k jsonb;
  s jsonb;
  w date;
  w_stare date;
  zmiana boolean := false;
  nowe integer := 0;
  wazne integer := 0;
begin
  if new."karnetyKlubowicza" is null or new."karnetyKlubowicza"::text !~* 'medicover' then
    return new;
  end if;
  v := public.karnet_lista_json(new."karnetyKlubowicza");
  if jsonb_typeof(v) is distinct from 'array' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    stare := public.karnet_lista_json(old."karnetyKlubowicza");
    if jsonb_typeof(stare) is distinct from 'array' then
      stare := '[]'::jsonb;
    end if;
  end if;

  for k in select x from jsonb_array_elements(v) x loop
    if public.medicover_karnet(k) then
      s := null;
      select x into s from jsonb_array_elements(stare) x
       where jsonb_typeof(x) = 'object' and coalesce(x ->> 'id', '') <> '' and x ->> 'id' = k ->> 'id' limit 1;
      if s is null then
        -- nowy karnet Medicover: ważność wg dnia zakupu, data zakupu do liczenia obecności
        w := case when od20 then kon_n else kon_b end;
        k := k || jsonb_build_object('waznyDo', w::text, 'statusTekst', 'Ważny do: ' || w::text,
                                     'dataZakupu', coalesce(nullif(k ->> 'dataZakupu', ''), dzis::text));
        nowe := nowe + 1;
        zmiana := true;
      else
        w := public.karnet_data(k ->> 'waznyDo');
        w_stare := public.karnet_data(s ->> 'waznyDo');
        -- dłuższa ważność bez zmiany zawieszenia = przedłużenie (zawieszenie ma własne zasady)
        if w is not null and (w_stare is null or w > w_stare)
           and coalesce(k ->> 'zawieszonyOd', '') = coalesce(s ->> 'zawieszonyOd', '') then
          if klient and coalesce(w_stare, dzis) >= kon_n then
            raise exception 'Karnet Medicover jest już ważny do końca kolejnego miesiąca (%).', w_stare;
          end if;
          if klient and not od20 and coalesce(w_stare, dzis) >= dzis then
            raise exception 'Karnet Medicover można przedłużyć od 20. dnia miesiąca (do końca kolejnego miesiąca).';
          end if;
          if klient then
            w := case when od20 then kon_n else kon_b end;
          else
            w := least(w, kon_n);
          end if;
          if w is distinct from public.karnet_data(k ->> 'waznyDo') or klient then
            -- historia przedłużeń: ostatni wpis z datą od strony dostaje datę po zasadach
            if jsonb_typeof(k -> 'historiaPrzedluzen') = 'array' and jsonb_array_length(k -> 'historiaPrzedluzen') > 0
               and (k -> 'historiaPrzedluzen' -> -1 ->> 'nowaWaznosc') = (k ->> 'waznyDo') then
              k := jsonb_set(k, array['historiaPrzedluzen', (jsonb_array_length(k -> 'historiaPrzedluzen') - 1)::text, 'nowaWaznosc'],
                             to_jsonb(w::text));
            end if;
            k := k || jsonb_build_object('waznyDo', w::text, 'statusTekst', 'Ważny do: ' || w::text);
            zmiana := true;
          end if;
        end if;
      end if;
      if coalesce(public.karnet_data(k ->> 'waznyDo'), dzis) >= dzis then
        wazne := wazne + 1;
      end if;
    end if;
    wynik := wynik || jsonb_build_array(k);
  end loop;

  if nowe > 0 and wazne > 1 and zalogowany then
    raise exception '%', case when klient
      then 'Masz już ważny karnet Medicover – można mieć tylko jeden. Od 20. dnia miesiąca możesz go przedłużyć.'
      else 'Klubowicz ma już ważny karnet Medicover – można mieć tylko jeden.' end;
  end if;

  if zmiana then
    new."karnetyKlubowicza" := case when jsonb_typeof(new."karnetyKlubowicza") = 'string' then to_jsonb(wynik::text) else wynik end;
    new."Wygasa" := coalesce((select max(public.karnet_data(x ->> 'waznyDo'))::text from jsonb_array_elements(wynik) x
                               where jsonb_typeof(x) = 'object'), new."Wygasa");
  end if;
  return new;
end;
$$;
revoke all on function public.klienci_medicover_zasady() from public, anon, authenticated;

drop trigger if exists klienci_medicover_zasady_trg on public.klienci;
create trigger klienci_medicover_zasady_trg
  before insert or update of "karnetyKlubowicza" on public.klienci
  for each row execute function public.klienci_medicover_zasady();

-- 2. Zakup / przedłużenie przez klubowicza: dla Medicovera strona dostaje listę karnetów po strażniku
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
  w jsonb;
  v_lista jsonb;
  v_wyg text;
  v_k jsonb;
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
  w := public.karnet_kup_rdzen(v_id, p_nazwa, p_cena, p_karnet, p_profil, p_kod_id, 0, null, false);
  if coalesce((w ->> 'ok')::boolean, false) and lower(p_nazwa) like '%medicover%' then
    select public.karnet_lista_json(c."karnetyKlubowicza"), c."Wygasa" into v_lista, v_wyg from public.klienci c where c.id = v_id;
    select x into v_k from jsonb_array_elements(v_lista) x
     where jsonb_typeof(x) = 'object' and x ->> 'id' = w -> 'karnet' ->> 'id' limit 1;
    w := w || jsonb_build_object('karnety', v_lista, 'wygasa', v_wyg, 'karnet', coalesce(v_k, w -> 'karnet'),
                                 'waznyDo', coalesce(v_k ->> 'waznyDo', w ->> 'waznyDo'));
  end if;
  return w;
end;
$$;
revoke all on function public.karnet_kup_portfelem(text, numeric, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.karnet_kup_portfelem(text, numeric, jsonb, jsonb, uuid) to authenticated;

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
  w jsonb;
  v_lista jsonb;
  v_wyg text;
  v_k jsonb;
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
  w := public.karnet_przedluz_rdzen(v_id, p_karnet_id, p_cena, coalesce(p_karnet, '{}'::jsonb), p_profil, p_kod_id,
                                    0, null, false);
  if coalesce((w ->> 'ok')::boolean, false) and lower(coalesce(w ->> 'nazwa', '')) like '%medicover%' then
    select public.karnet_lista_json(c."karnetyKlubowicza"), c."Wygasa" into v_lista, v_wyg from public.klienci c where c.id = v_id;
    select x into v_k from jsonb_array_elements(v_lista) x where jsonb_typeof(x) = 'object' and x ->> 'id' = trim(p_karnet_id) limit 1;
    w := w || jsonb_build_object('karnety', v_lista, 'wygasa', v_wyg, 'karnet', coalesce(v_k, w -> 'karnet'),
                                 'waznyDo', coalesce(v_k ->> 'waznyDo', w ->> 'waznyDo'));
  end if;
  return w;
end;
$$;
revoke all on function public.karnet_przedluz_portfelem(text, numeric, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.karnet_przedluz_portfelem(text, numeric, jsonb, jsonb, uuid) to authenticated;

-- 3. Wypisanie klubowicza ze wszystkich zajęć, które jeszcze się nie zaczęły (jak przy nieopłaconej umowie)
create or replace function public.zapisy_wypisz_przyszle(p_klient_id bigint, p_teraz timestamptz default now())
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_dzis date := (p_teraz at time zone 'Europe/Warsaw')::date;
  zp record;
  v_id text;
  v_data date;
  v_start text;
  v_klucze text[];
  v_zrobione text[] := '{}';
  v_wypisano integer := 0;
begin
  for zp in
    select zz.class_key from public.zapisy_zajec zz
     where zz.klient_id = p_klient_id and zz.class_key like '%\_%'
     group by zz.class_key
  loop
    v_id := substring(zp.class_key from '^(.*)_[^_]+$');
    if v_id is null or v_id !~ '^(j_)?[0-9]+$' then
      continue;
    end if;
    v_data := public.zapisy_data_klucza(zp.class_key, v_dzis);
    if v_data is null or v_data < v_dzis - 1 or (v_id || '|' || v_data) = any (v_zrobione) then
      continue;
    end if;
    v_klucze := array[v_id || '_' || to_char(v_data, 'DD/MM'),
                      v_id || '_' || extract(day from v_data)::integer || '/' || extract(month from v_data)::integer,
                      v_id || '_' || to_char(v_data, 'YYYY-MM-DD'),
                      v_id || '_' || to_char(v_data, 'DD.MM'),
                      v_id || '_' || extract(day from v_data)::integer || '.' || extract(month from v_data)::integer];
    v_start := null;
    select n.start into v_start from public.nadpisania_zajec n
     where n.class_key = any (v_klucze) and coalesce(n.start, '') <> '' order by n.id desc limit 1;
    if v_start is null then
      if v_id like 'j\_%' then
        select j.start_time into v_start from public.zajecia_jednorazowe j where j.id::text = substring(v_id from 3);
      else
        select g.start into v_start from public.grafik_zajec g where g.id::text = v_id;
      end if;
    end if;
    v_start := coalesce(substring(coalesce(v_start, '') from '^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]'), '00:00');
    if (v_data + v_start::time) <= (p_teraz at time zone 'Europe/Warsaw') then
      continue;
    end if;
    v_zrobione := v_zrobione || (v_id || '|' || v_data);
    perform public.automat_blokada(v_id, v_data);
    delete from public.zapisy_zajec zz where zz.klient_id = p_klient_id and zz.class_key = any (v_klucze);
    if found then
      v_wypisano := v_wypisano + 1;
    end if;
  end loop;
  return v_wypisano;
end;
$$;
revoke all on function public.zapisy_wypisz_przyszle(bigint, timestamptz) from public, anon, authenticated;

-- 4. Medicover bez obecności – lista (podgląd)
create or replace function public.medicover_do_usuniecia(p_teraz timestamptz default now())
returns table (klient_id bigint, karnet_id text, zakup date, ostatnia_obecnosc date, koniec_zawieszenia date, powod text)
language sql
stable
security definer
set search_path to ''
as $$
  with dzis as (
    select (p_teraz at time zone 'Europe/Warsaw')::date as d
  ), mk as (
    select c.id::bigint as klient_id, x ->> 'id' as karnet_id,
           coalesce(public.karnet_data(x ->> 'dataZakupu'),
                    case when (x ->> 'id') ~ '^1[0-9]{12}$'
                         then (to_timestamp((x ->> 'id')::bigint / 1000.0) at time zone 'Europe/Warsaw')::date end,
                    dzis.d) as zakup,
           (select max(public.karnet_data(h ->> 'do'))
              from jsonb_array_elements(case when jsonb_typeof(x -> 'historiaZawieszen') = 'array'
                                             then x -> 'historiaZawieszen' else '[]'::jsonb end) h
             where jsonb_typeof(h) = 'object' and coalesce(h ->> 'anulowano', '') <> 'true'
               and public.karnet_data(h ->> 'do') <= dzis.d) as koniec_zawieszenia
      from public.klienci c, dzis,
           jsonb_array_elements(case when jsonb_typeof(public.karnet_lista_json(c."karnetyKlubowicza")) = 'array'
                                     then public.karnet_lista_json(c."karnetyKlubowicza") else '[]'::jsonb end) x
     where public.medicover_karnet(x)
       and coalesce(x ->> 'id', '') <> ''
       and coalesce(public.karnet_data(x ->> 'waznyDo'), dzis.d) >= dzis.d
       and coalesce(x ->> 'zawieszonyOd', '') = ''
  ), ob as (
    select mk.*,
           (select max(public.zapisy_data_klucza(z.class_key, dzis.d))
              from public.zapisy_zajec z
             where z.klient_id = mk.klient_id and z.nieobecny is not true
               and coalesce(z.status, 'zapisany') = 'zapisany'
               and public.zapisy_data_klucza(z.class_key, dzis.d) between mk.zakup and dzis.d) as ostatnia
      from mk, dzis
  )
  select ob.klient_id, ob.karnet_id, ob.zakup, ob.ostatnia, ob.koniec_zawieszenia,
         case when greatest(ob.ostatnia, ob.koniec_zawieszenia) is null then 'brak obecności przez 14 dni od zakupu'
              else 'brak obecności przez 21 dni' end
    from ob, dzis
   where (greatest(ob.ostatnia, ob.koniec_zawieszenia) is null and dzis.d - ob.zakup > 14)
      or (greatest(ob.ostatnia, ob.koniec_zawieszenia) is not null and dzis.d - greatest(ob.ostatnia, ob.koniec_zawieszenia) > 21);
$$;
revoke all on function public.medicover_do_usuniecia(timestamptz) from public, anon, authenticated;

-- 5. Usunięcie: karnet z profilu, wypisanie z przyszłych zajęć, wpis w historii, wiadomość w czacie, push przez aplikację
create or replace function public.medicover_usun(p_wykonaj boolean default true, p_teraz timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
  kl record;
  v jsonb;
  nowa jsonb;
  v_wyp integer;
  v_ids bigint[] := '{}';
  v_tok text;
  lista jsonb := '[]'::jsonb;
  v_tresc text;
begin
  for r in select * from public.medicover_do_usuniecia(p_teraz) order by klient_id loop
    v_wyp := null;
    if p_wykonaj then
      select c.id, c."karnetyKlubowicza" into kl from public.klienci c where c.id = r.klient_id for update;
      v := public.karnet_lista_json(kl."karnetyKlubowicza");
      select coalesce(jsonb_agg(x order by o), '[]'::jsonb) into nowa
        from jsonb_array_elements(v) with ordinality t(x, o)
       where not (jsonb_typeof(x) = 'object' and x ->> 'id' = r.karnet_id and public.medicover_karnet(x));
      if jsonb_array_length(nowa) = jsonb_array_length(v) then
        continue;
      end if;
      update public.klienci c
         set "karnetyKlubowicza" = case when jsonb_typeof(c."karnetyKlubowicza") = 'string' then to_jsonb(nowa::text) else nowa end,
             "Wygasa" = (select max(public.karnet_data(x ->> 'waznyDo'))::text from jsonb_array_elements(nowa) x where jsonb_typeof(x) = 'object')
       where c.id = r.klient_id;
      v_wyp := public.zapisy_wypisz_przyszle(r.klient_id, p_teraz);
      insert into public.transakcje (klient_id, typ_operacji, opis)
      values (r.klient_id, 'medicover_usuniety',
              'Automatycznie usunięto karnet Medicover (' || r.powod || '; ostatnia obecność: '
              || coalesce(r.ostatnia_obecnosc::text, 'brak') || ', zakup: ' || r.zakup || '). Wypisano z '
              || v_wyp || ' przyszłych zajęć.');
      v_tresc := 'Twój karnet Medicover został usunięty, ponieważ '
                 || case when greatest(r.ostatnia_obecnosc, r.koniec_zawieszenia) is null
                         then 'od zakupu przez 14 dni nie było Cię na żadnym treningu.'
                         else 'przez 21 dni nie było Cię na treningu.' end
                 || case when v_wyp > 0 then ' Wypisaliśmy Cię też z zaplanowanych zajęć (' || v_wyp || ').' else '' end
                 || ' Możesz kupić karnet Medicover ponownie w zakładce Karnet.';
      insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
      values (5000, 'Forma Marzeń (System)', null, r.klient_id, null, v_tresc, false, false, '{}'::jsonb);
      v_ids := v_ids || r.klient_id;
    end if;
    lista := lista || jsonb_build_array(jsonb_build_object('klient_id', r.klient_id, 'karnet_id', r.karnet_id, 'zakup', r.zakup,
      'ostatnia_obecnosc', r.ostatnia_obecnosc, 'koniec_zawieszenia', r.koniec_zawieszenia, 'powod', r.powod, 'wypisano', v_wyp));
  end loop;

  if coalesce(array_length(v_ids, 1), 0) > 0 and exists (select 1 from pg_extension where extname = 'pg_net') then
    v_tok := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
    if v_tok is not null then
      perform net.http_post(
        url := 'https://forma-marzen.vercel.app/api/medicover',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', v_tok),
        body := jsonb_build_object('klienci', to_jsonb(v_ids)),
        timeout_milliseconds := 60000
      );
    end if;
  end if;
  return jsonb_build_object('ok', true, 'wykonano', p_wykonaj, 'liczba', jsonb_array_length(lista), 'lista', lista);
end;
$$;
revoke all on function public.medicover_usun(boolean, timestamptz) from public, anon, authenticated;

-- 6. Harmonogram: codziennie 6:17 UTC (7:17 zimą, 8:17 latem) – tylko tam, gdzie jest pg_cron
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('medicover') where exists (select 1 from cron.job where jobname = 'medicover');
    perform cron.schedule('medicover', '17 6 * * *', 'select public.medicover_usun(true);');
  end if;
end $$;
