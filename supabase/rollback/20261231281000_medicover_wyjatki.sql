-- Cofnięcie: 20261231281000_medicover_wyjatki.sql – przywraca medicover_do_usuniecia z 20261231239000_medicover_7_10_dni.sql
-- (bez sprawdzania wyjątków). Tabela public.medicover_wyjatki zostaje (usunięcie: drop table public.medicover_wyjatki;).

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
