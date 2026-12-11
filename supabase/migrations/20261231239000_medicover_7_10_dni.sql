-- Karnet Medicover – nowe terminy usuwania (decyzje właściciela z 11.12.2026), zamiast 14 / 21 dni:
--  * 7 dni od zakupu bez żadnego zapisu na zajęcia → karnet usunięty + wiadomość w czacie + powiadomienie push.
--    Liczy się każdy zapis (nie lista rezerwowa) na zajęcia od dnia zakupu – także na termin późniejszy niż te 7 dni.
--  * 10 dni bez obecności (od zakupu albo od ostatniego treningu / końca zawieszenia) → wypisanie ze wszystkich
--    przyszłych zajęć + karnet usunięty + wiadomość + push. Zapis na przyszłe zajęcia NIE chroni przed tą zasadą.
--  * Obecni posiadacze – od razu po nowemu (bez okresu przejściowego).
-- Bez zmian: obecność = zapis na zajęcia, które już się odbyły, chyba że trener zaznaczył „nieobecny”; zawieszony
-- karnet nie jest usuwany; koniec zawieszenia liczy się jak obecność; przedłużenie nie zmienia daty zakupu.
-- Zmieniają się tylko: medicover_do_usuniecia (lista) i medicover_usun (treść wiadomości). Harmonogram bez zmian
-- (pg_cron „medicover” codziennie 6:17 UTC).
-- Cofnięcie: supabase/rollback/20261231239000_medicover_7_10_dni.sql

-- 1. Lista do usunięcia (podgląd)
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
               and public.zapisy_data_klucza(z.class_key, dzis.d) between mk.zakup and dzis.d) as ostatnia,
           exists (select 1
                     from public.zapisy_zajec z
                    where z.klient_id = mk.klient_id
                      and coalesce(z.status, 'zapisany') = 'zapisany'
                      and public.zapisy_data_klucza(z.class_key, dzis.d) >= mk.zakup) as jest_zapis
      from mk, dzis
  )
  select ob.klient_id, ob.karnet_id, ob.zakup, ob.ostatnia, ob.koniec_zawieszenia,
         case when not ob.jest_zapis and dzis.d - ob.zakup > 7 then 'brak zapisu na zajęcia przez 7 dni od zakupu'
              else 'brak obecności przez 10 dni' end
    from ob, dzis
   where (not ob.jest_zapis and dzis.d - ob.zakup > 7)
      or (dzis.d - greatest(ob.zakup, ob.ostatnia, ob.koniec_zawieszenia) > 10);
$$;
revoke all on function public.medicover_do_usuniecia(timestamptz) from public, anon, authenticated;

-- 2. Usunięcie: karnet z profilu, wypisanie z przyszłych zajęć, wpis w historii, wiadomość w czacie, push przez aplikację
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
                 || case when r.powod like 'brak zapisu%'
                         then 'w ciągu 7 dni od zakupu nie było żadnego zapisu na trening.'
                         else 'przez 10 dni nie było Cię na treningu.' end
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
