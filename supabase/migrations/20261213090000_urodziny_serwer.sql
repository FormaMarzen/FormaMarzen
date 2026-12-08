-- Urodziny: życzenia z rabatem wysyła serwer w dniu urodzin (od 5:00 czasu polskiego), nie przeglądarka klubowicza.
-- Wcześniej wiadomość pojawiała się dopiero, gdy klubowicz sam otworzył Karnet (nawet kilka dni później),
-- a mechanizm w czacie nie działał wcale (czytał nieistniejącą kolumnę daty urodzin).
--   * urodziny_do_wyslania(p_teraz) – klubowicze, którzy dziś mają urodziny (kolumna "Urodziny" RRRR-MM-DD)
--     i w tym roku nie dostali życzeń (ostatnie_zyczenia_rok); urodzeni 29 lutego – 28 lutego w latach nieprzestępnych.
--     Pusto przed 5:00 czasu polskiego.
--   * urodziny_wyslij(p_teraz) – w jednym kroku zaznacza rok (ostatnie_zyczenia_rok) i wstawia wiadomość w czacie
--     (nadawca „Forma Marzeń (System)”, ten sam tekst co dotąd), potem prosi aplikację o powiadomienie push
--     (/api/urodziny, klucz harmonogramu z sejfu – jak automaty grafiku). Drugie wywołanie tego samego dnia nic nie robi.
--   * pg_cron co godzinę (minuta 3) – pierwsza wysyłka ok. 5:03; kto dopisze datę urodzin później tego dnia,
--     dostanie życzenia w następnej godzinie.
-- Rabat 20% przez 5 dni działa jak dotąd (liczy go strona Karnet z daty urodzin) – ta migracja go nie zmienia.
-- Cofnięcie: supabase/rollback/20261213090000_urodziny_serwer.sql

create or replace function public.urodziny_do_wyslania(p_teraz timestamptz default now())
returns table (id bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with dzis as (
    select (p_teraz at time zone 'Europe/Warsaw')::date as d,
           extract(hour from (p_teraz at time zone 'Europe/Warsaw'))::int as godz
  ), kl as (
    select k.id::bigint as id, k.ostatnie_zyczenia_rok,
           split_part(trim(k."Urodziny"), '-', 2)::int as m,
           split_part(trim(k."Urodziny"), '-', 3)::int as dz
      from public.klienci k
     where trim(coalesce(k."Urodziny", '')) ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
       and k.id not in (5000, 999999999)
  )
  select kl.id
    from kl, dzis
   where dzis.godz >= 5
     and coalesce(kl.ostatnie_zyczenia_rok, 0) <> extract(year from dzis.d)::int
     and (
       (kl.m = extract(month from dzis.d)::int and kl.dz = extract(day from dzis.d)::int)
       or (kl.m = 2 and kl.dz = 29 and extract(month from dzis.d)::int = 2 and extract(day from dzis.d)::int = 28
           and extract(day from (date_trunc('year', dzis.d) + interval '2 months' - interval '1 day'))::int = 28)
     );
$$;
revoke all on function public.urodziny_do_wyslania(timestamptz) from public, anon, authenticated;

create or replace function public.urodziny_wyslij(p_teraz timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rok integer := extract(year from (p_teraz at time zone 'Europe/Warsaw'))::int;
  v_ids bigint[];
  v_tok text;
  v_tresc constant text := '🎂 Wszystkiego najlepszego z okazji urodzin od całego zespołu FORMA MARZEŃ! 🎉 Z tej okazji przygotowaliśmy dla Ciebie specjalny prezent: 20% rabatu na zakup lub przedłużenie karnetu (do jednorazowego wykorzystania w ciągu 5 dni). Rabat nalicza się automatycznie w Twoim panelu!';
begin
  -- zaznaczenie roku i wiadomość w jednym poleceniu: warunek roku sprawdzany jeszcze raz przy blokadzie wiersza,
  -- więc dwa równoległe wywołania nie wyślą życzeń podwójnie
  with oznaczeni as (
    update public.klienci k
       set ostatnie_zyczenia_rok = v_rok
     where k.id in (select w.id from public.urodziny_do_wyslania(p_teraz) w)
       and coalesce(k.ostatnie_zyczenia_rok, 0) <> v_rok
    returning k.id
  ), wstawione as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, o.id, null, v_tresc, false, false, '{}'::jsonb
      from oznaczeni o
    returning odbiorca_id
  )
  select array_agg(odbiorca_id) into v_ids from wstawione;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    return 0;
  end if;

  -- powiadomienie push przez aplikację (tylko tam, gdzie baza może wysyłać zapytania – na produkcji)
  if exists (select 1 from pg_extension where extname = 'pg_net') then
    v_tok := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
    if v_tok is not null then
      perform net.http_post(
        url := 'https://forma-marzen.vercel.app/api/urodziny',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', v_tok),
        body := jsonb_build_object('klienci', to_jsonb(v_ids), 'rok', v_rok),
        timeout_milliseconds := 60000
      );
    end if;
  end if;
  return array_length(v_ids, 1);
end;
$$;
revoke all on function public.urodziny_wyslij(timestamptz) from public, anon, authenticated;

-- harmonogram co godzinę (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('urodziny') where exists (select 1 from cron.job where jobname = 'urodziny');
    perform cron.schedule('urodziny', '3 * * * *', 'select public.urodziny_wyslij();');
  end if;
end $$;
