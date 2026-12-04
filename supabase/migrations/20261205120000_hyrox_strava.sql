-- HYROX: połączenie ze Stravą (oficjalne łączenie kont OAuth) – treningi z każdego zegarka (Apple, Polar, Coros, Suunto…).
--   hyrox_strava – zaszyfrowana „przepustka” (tokeny) zawodnika, bez hasła. Jedno konto Strava = jeden zawodnik.
--                  RLS bez żadnych zasad = dostęp WYŁĄCZNIE dla serwera (klucz serwera).
--   hyrox_strava_status(klient) – stan połączenia dla administratora i samego zawodnika (bez tokenów).
--   hyrox_strava_planuj()        – co 15 minut (pg_cron, minuty 7/22/37/52) prosi aplikację o pobranie dla zawodników,
--                                  którym wypada termin (te same godziny co Garmin) albo którzy mają niedokończone
--                                  pierwsze pobranie 30 dni. Najwyżej 5 zawodników naraz (limit zapytań Stravy).
-- Treningi trafiają do hyrox_aktywnosci (zrodlo_id = 'strava_<id>').
-- Cofnięcie: supabase/rollback/20261205120000_hyrox_strava.sql

create table if not exists public.hyrox_strava (
  klient_id bigint primary key,
  athlete_id bigint not null,
  athlete_nazwa text,
  tokeny text not null,                 -- zaszyfrowane AES-256-GCM po stronie serwera
  zakres text,
  polaczono_at timestamptz not null default now(),
  ostatnie_pobranie_at timestamptz,
  ostatnia_proba_at timestamptz,
  ostatni_blad text,
  uzupelniono boolean not null default false  -- pierwsze pobranie 30 dni zakończone
);
create unique index if not exists hyrox_strava_athlete_uidx on public.hyrox_strava (athlete_id);
alter table public.hyrox_strava enable row level security;

create or replace function public.hyrox_strava_status(p_klient_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s record;
begin
  if not (public.is_admin() or public.czy_moj_hyrox(p_klient_id)) then
    return null;
  end if;
  select * into s from public.hyrox_strava where klient_id = p_klient_id;
  if not found then
    return jsonb_build_object('polaczono', false);
  end if;
  return jsonb_build_object(
    'polaczono', true,
    'athlete_nazwa', s.athlete_nazwa,
    'polaczono_at', s.polaczono_at,
    'ostatnie_pobranie_at', s.ostatnie_pobranie_at,
    'ostatnia_proba_at', s.ostatnia_proba_at,
    'ostatni_blad', s.ostatni_blad,
    'uzupelniono', s.uzupelniono
  );
end;
$$;
revoke all on function public.hyrox_strava_status(bigint) from public, anon;
grant execute on function public.hyrox_strava_status(bigint) to authenticated;

-- Kto ma teraz pobranie (czas Europe/Warsaw; okna jak przy Garminie)
create or replace function public.hyrox_strava_do_pobrania(p_teraz timestamptz default now())
returns table (klient_id bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with t as (
    select (p_teraz at time zone 'Europe/Warsaw') as lok
  )
  select s.klient_id
  from public.hyrox_strava s
  join public.hyrox_zawodnicy z on z.klient_id = s.klient_id and z.aktywny
  where
    (s.ostatnia_proba_at is null or s.ostatnia_proba_at < p_teraz - interval '10 minutes')
    and (
      not s.uzupelniono
      or (
        z.harmonogram = 'sobota_20'
        and extract(isodow from (select lok from t)) = 6
        and (select lok from t)::time >= time '20:00' and (select lok from t)::time < time '20:15'
        and (s.ostatnie_pobranie_at is null or s.ostatnie_pobranie_at < p_teraz - interval '1 hour')
      )
      or (
        z.harmonogram = 'codziennie_0730_2100'
        and (
          ((select lok from t)::time >= time '07:30' and (select lok from t)::time < time '07:45')
          or ((select lok from t)::time >= time '21:00' and (select lok from t)::time < time '21:15')
        )
        and (s.ostatnie_pobranie_at is null or s.ostatnie_pobranie_at < p_teraz - interval '1 hour')
      )
    )
  order by s.ostatnia_proba_at nulls first
  limit 5;
$$;
revoke all on function public.hyrox_strava_do_pobrania(timestamptz) from public, anon, authenticated;

create or replace function public.hyrox_strava_planuj()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n integer := 0;
  tok text := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
begin
  if tok is null then
    return 0;
  end if;
  for r in select * from public.hyrox_strava_do_pobrania(now()) loop
    perform net.http_post(
      url := 'https://forma-marzen.vercel.app/api/hyrox/strava/pobierz',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', tok),
      body := jsonb_build_object('klient_id', r.klient_id),
      timeout_milliseconds := 60000
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.hyrox_strava_planuj() from public, anon, authenticated;

select cron.unschedule('hyrox-strava') where exists (select 1 from cron.job where jobname = 'hyrox-strava');
select cron.schedule('hyrox-strava', '7,22,37,52 * * * *', $$ select public.hyrox_strava_planuj(); $$);
