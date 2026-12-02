-- Cofnięcie: przywraca warunek „od ostatniego pobrania minęła godzina”.
create or replace function public.hyrox_garmin_do_pobrania(p_teraz timestamptz default now())
returns table (klient_id bigint, powod text)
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
    -- nie częściej niż co 10 minut
    (g.ostatnia_proba_at is null or g.ostatnia_proba_at < p_teraz - interval '10 minutes')
    and (
      -- niedokończone pierwsze pobranie 30 dni – dociągane w kolejnych kwadransach
      (g.zaladowano_od is null or g.zaladowano_od > ((select lok from t)::date - 29))
      or (
        z.harmonogram = 'sobota_20'
        and extract(isodow from (select lok from t)) = 6
        and (select lok from t)::time >= time '20:00' and (select lok from t)::time < time '20:15'
        and (g.ostatnie_pobranie_at is null or g.ostatnie_pobranie_at < p_teraz - interval '1 hour')
      )
      or (
        z.harmonogram = 'codziennie_0730_2100'
        and (
          ((select lok from t)::time >= time '07:30' and (select lok from t)::time < time '07:45')
          or ((select lok from t)::time >= time '21:00' and (select lok from t)::time < time '21:15')
        )
        and (g.ostatnie_pobranie_at is null or g.ostatnie_pobranie_at < p_teraz - interval '1 hour')
      )
    );
$$;
revoke all on function public.hyrox_garmin_do_pobrania(timestamptz) from public, anon, authenticated;
