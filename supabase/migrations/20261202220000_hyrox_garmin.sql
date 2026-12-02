-- HYROX etap 2: połączenie z Garmin Connect i harmonogram pobierania
--   hyrox_garmin      – połączenie zawodnika z Garminem: zaszyfrowana „przepustka” (tokeny), bez hasła.
--                       RLS bez żadnych zasad = dostęp WYŁĄCZNIE dla serwera (klucz serwera).
--   hyrox_garmin_mfa  – chwilowy stan logowania z kodem MFA (zaszyfrowany, ważny 10 minut) – tylko serwer.
--   hyrox_zawodnicy.harmonogram – 'sobota_20' (domyślnie) albo 'codziennie_0730_2100'.
--   hyrox_garmin_status(klient)  – stan połączenia dla administratora i samego zawodnika (bez tokenów).
--   hyrox_garmin_planuj()        – co 15 minut (pg_cron) wysyła do aplikacji prośby o pobranie
--                                  dla zawodników, którym wypada termin (czas polski) albo którzy
--                                  mają niedokończone pierwsze pobranie 30 dni.
-- Cofnięcie: supabase/rollback/20261202220000_hyrox_garmin.sql

alter table public.hyrox_zawodnicy
  add column if not exists harmonogram text not null default 'sobota_20';
alter table public.hyrox_zawodnicy
  drop constraint if exists hyrox_zawodnicy_harmonogram_check;
alter table public.hyrox_zawodnicy
  add constraint hyrox_zawodnicy_harmonogram_check check (harmonogram in ('sobota_20', 'codziennie_0730_2100'));

create table if not exists public.hyrox_garmin (
  klient_id bigint primary key,
  garmin_email text not null,
  tokeny text not null,                 -- zaszyfrowane AES-256-GCM po stronie serwera
  display_name text,
  polaczono_at timestamptz not null default now(),
  ostatnie_pobranie_at timestamptz,
  ostatnia_proba_at timestamptz,
  ostatni_blad text,
  zaladowano_od date                   -- najstarszy dzień już pobrany (pierwsze pobranie idzie wstecz do 30 dni)
);
alter table public.hyrox_garmin enable row level security;

create table if not exists public.hyrox_garmin_mfa (
  klient_id bigint primary key,
  stan text not null,                   -- zaszyfrowany stan logowania
  wygasa_at timestamptz not null
);
alter table public.hyrox_garmin_mfa enable row level security;

-- Stan połączenia (bez tokenów) – administrator albo sam zawodnik
create or replace function public.hyrox_garmin_status(p_klient_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g record;
  h text;
begin
  if not (public.is_admin() or public.czy_moj_hyrox(p_klient_id)) then
    return null;
  end if;
  select z.harmonogram into h from public.hyrox_zawodnicy z where z.klient_id = p_klient_id;
  select * into g from public.hyrox_garmin where klient_id = p_klient_id;
  if not found then
    return jsonb_build_object('polaczono', false, 'harmonogram', coalesce(h, 'sobota_20'));
  end if;
  return jsonb_build_object(
    'polaczono', true,
    'garmin_email', g.garmin_email,
    'polaczono_at', g.polaczono_at,
    'ostatnie_pobranie_at', g.ostatnie_pobranie_at,
    'ostatnia_proba_at', g.ostatnia_proba_at,
    'ostatni_blad', g.ostatni_blad,
    'zaladowano_od', g.zaladowano_od,
    'harmonogram', coalesce(h, 'sobota_20')
  );
end;
$$;
revoke all on function public.hyrox_garmin_status(bigint) from public, anon;
grant execute on function public.hyrox_garmin_status(bigint) to authenticated;

-- Harmonogram: kto ma teraz pobranie (czas Europe/Warsaw)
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

create or replace function public.hyrox_garmin_planuj()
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
  for r in select * from public.hyrox_garmin_do_pobrania(now()) loop
    perform net.http_post(
      url := 'https://forma-marzen.vercel.app/api/hyrox/garmin/pobierz',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', tok),
      body := jsonb_build_object('klient_id', r.klient_id, 'powod', r.powod),
      timeout_milliseconds := 60000
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.hyrox_garmin_planuj() from public, anon, authenticated;

select cron.unschedule('hyrox-garmin') where exists (select 1 from cron.job where jobname = 'hyrox-garmin');
select cron.schedule('hyrox-garmin', '*/15 * * * *', $$ select public.hyrox_garmin_planuj(); $$);
