-- HYROX: automatyczne pobieranie z Garmina – warunek „czy już pobrano w tym terminie”.
-- Było: pobieramy, jeśli od ostatniego pobrania minęła godzina (ręczne odświeżenie tuż przed 21:00 blokowało pobranie o 21:00).
-- Jest: pobieramy, jeśli od początku bieżącego terminu (7:30 / 21:00 / sobota 20:00, czas polski) nie było jeszcze pobrania;
--      termin trwa 30 minut (dwa uruchomienia co 15 min), więc ręczne odświeżenie tuż przed terminem nie blokuje pobrania.
-- Cofnięcie: supabase/rollback/20261203100000_hyrox_harmonogram_okno.sql

create or replace function public.hyrox_garmin_do_pobrania(p_teraz timestamptz default now())
returns table(klient_id bigint, powod text)
language sql
stable
security definer
set search_path = ''
as $$
  with t as (
    select (p_teraz at time zone 'Europe/Warsaw') as lok
  )
  select g.klient_id,
         case
           when g.zaladowano_od is null or g.zaladowano_od > ((select lok from t)::date - 29) then 'pierwsze_pobranie'
           else 'harmonogram'
         end as powod
  from public.hyrox_garmin g
  join public.hyrox_zawodnicy z on z.klient_id = g.klient_id and z.aktywny
  where
    (g.ostatnia_proba_at is null or g.ostatnia_proba_at < p_teraz - interval '10 minutes')
    and (
      (g.zaladowano_od is null or g.zaladowano_od > ((select lok from t)::date - 29))
      or (
        z.harmonogram = 'sobota_20'
        and extract(isodow from (select lok from t)) = 6
        and (select lok from t)::time >= time '20:00' and (select lok from t)::time < time '20:30'
        and (g.ostatnie_pobranie_at is null
             or g.ostatnie_pobranie_at < (((select lok from t)::date + time '20:00') at time zone 'Europe/Warsaw'))
      )
      or (
        z.harmonogram = 'codziennie_0730_2100'
        and (
          ((select lok from t)::time >= time '07:30' and (select lok from t)::time < time '08:00'
            and (g.ostatnie_pobranie_at is null
                 or g.ostatnie_pobranie_at < (((select lok from t)::date + time '07:30') at time zone 'Europe/Warsaw')))
          or ((select lok from t)::time >= time '21:00' and (select lok from t)::time < time '21:30'
            and (g.ostatnie_pobranie_at is null
                 or g.ostatnie_pobranie_at < (((select lok from t)::date + time '21:00') at time zone 'Europe/Warsaw')))
        )
      )
    );
$$;
revoke all on function public.hyrox_garmin_do_pobrania(timestamptz) from public, anon, authenticated;
