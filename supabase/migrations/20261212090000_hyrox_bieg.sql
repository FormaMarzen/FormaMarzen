-- HYROX: cel przygotowań „Bieg” – historia biegów z Garmina, dane cyklu za zgodą zawodniczki (05.12.2026)
--
--  * hyrox_zawodnicy.cel_przygotowan – 'hyrox' albo 'bieg' (null = HYROX). Zmienia administrator.
--  * hyrox_zawodnicy.cykl_zgoda      – zgoda zawodniczki na pobieranie danych cyklu z Garmin Connect.
--      Włącza TYLKO sama zawodniczka (funkcja hyrox_cykl_zgoda); wyłączyć może ona albo administrator.
--      Wyłączenie usuwa zapisane dane cyklu.
--  * hyrox_biegi – biegi z Garmina: wszystkie z ostatnich 12 miesięcy + biegi od 20 km z całej historii zegarka;
--      podsumowanie (pełny wpis z Garmina w „dane”), kilometry (tempo, tętno, przewyższenie na każdym km),
--      szacowany moment zwolnienia, pogoda. Zapisuje serwer; administrator – wszystko; zawodnik czyta swoje.
--  * hyrox_cykl  – dane cyklu z Garmin Connect (tylko przy zgodzie). Zapisuje tylko serwer.
--  * hyrox_garmin.biegi_* – stan dociągania historii biegów (tylko serwer).
--  * hyrox_biegi_planuj() – co 5 minut (pg_cron) prosi aplikację o kolejną porcję historii biegów
--      dla zawodników z celem „Bieg” (aż do skończenia historii, potem po każdym zwykłym pobraniu z Garmina).
-- Cofnięcie: supabase/rollback/20261212090000_hyrox_bieg.sql

-- 1. zawodnik: cel przygotowań i zgoda na dane cyklu
alter table public.hyrox_zawodnicy add column if not exists cel_przygotowan text;
alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_cel_przygotowan_check;
alter table public.hyrox_zawodnicy add constraint hyrox_zawodnicy_cel_przygotowan_check
  check (cel_przygotowan is null or cel_przygotowan in ('hyrox', 'bieg'));
alter table public.hyrox_zawodnicy add column if not exists cykl_zgoda boolean not null default false;
alter table public.hyrox_zawodnicy add column if not exists cykl_zgoda_at timestamptz;

-- zgodę na dane cyklu może włączyć tylko sama zawodniczka (administrator – tylko wyłączyć)
create or replace function public.hyrox_cykl_zgoda_straznik()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cykl_zgoda and (tg_op = 'INSERT' or not coalesce(old.cykl_zgoda, false))
     and auth.uid() is not null and not public.czy_moj_hyrox(new.klient_id) then
    raise exception 'Zgodę na dane cyklu włącza tylko sama zawodniczka.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.hyrox_cykl_zgoda_straznik() from public, anon, authenticated;
drop trigger if exists hyrox_cykl_zgoda_straznik on public.hyrox_zawodnicy;
create trigger hyrox_cykl_zgoda_straznik before insert or update of cykl_zgoda on public.hyrox_zawodnicy
  for each row execute function public.hyrox_cykl_zgoda_straznik();

-- 2. biegi
create table if not exists public.hyrox_biegi (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  zrodlo_id text not null,
  start_at timestamptz,
  data date,
  typ text,
  nazwa text,
  dystans_m numeric,
  czas_s numeric,
  czas_ruchu_s numeric,
  tetno_sr integer,
  tetno_max integer,
  przewyzszenie_plus numeric,
  przewyzszenie_minus numeric,
  kilometry jsonb,
  zwolnienie jsonb,
  pogoda jsonb,
  dane jsonb not null default '{}'::jsonb,
  szczegoly_v smallint not null default 0,
  pobrano_at timestamptz not null default now(),
  unique (klient_id, zrodlo_id)
);
create index if not exists hyrox_biegi_klient_idx on public.hyrox_biegi (klient_id, start_at desc);
create index if not exists hyrox_biegi_dystans_idx on public.hyrox_biegi (klient_id, dystans_m desc);
alter table public.hyrox_biegi enable row level security;
-- administrator – wszystko (jak w pozostałych tabelach HYROX), zawodnik – czyta swoje
drop policy if exists "hyrox_biegi: admin" on public.hyrox_biegi;
create policy "hyrox_biegi: admin" on public.hyrox_biegi
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "hyrox_biegi: zawodnik czyta swoje" on public.hyrox_biegi;
create policy "hyrox_biegi: zawodnik czyta swoje" on public.hyrox_biegi
  for select to authenticated using (public.czy_moj_hyrox(klient_id));

-- 3. dane cyklu (tylko przy zgodzie)
create table if not exists public.hyrox_cykl (
  klient_id bigint primary key,
  dane jsonb not null default '{}'::jsonb,
  pobrano_at timestamptz not null default now()
);
alter table public.hyrox_cykl enable row level security;
drop policy if exists "hyrox_cykl: admin czyta" on public.hyrox_cykl;
create policy "hyrox_cykl: admin czyta" on public.hyrox_cykl
  for select to authenticated using (public.is_admin());
drop policy if exists "hyrox_cykl: zawodniczka czyta swoje" on public.hyrox_cykl;
create policy "hyrox_cykl: zawodniczka czyta swoje" on public.hyrox_cykl
  for select to authenticated using (public.czy_moj_hyrox(klient_id));

-- Zgoda na dane cyklu: zawodniczka – włącz/wyłącz swoją; administrator – tylko wyłącz. Wyłączenie usuwa dane cyklu.
create or replace function public.hyrox_cykl_zgoda(p_klient_id bigint, p_zgoda boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_klient_id is null or p_zgoda is null then
    raise exception 'Brak danych.' using errcode = '22023';
  end if;
  if not (public.czy_moj_hyrox(p_klient_id) or (public.is_admin() and not p_zgoda)) then
    raise exception 'brak uprawnień' using errcode = '42501';
  end if;
  update public.hyrox_zawodnicy
     set cykl_zgoda = p_zgoda,
         cykl_zgoda_at = case when p_zgoda then now() else null end,
         updated_at = now()
   where klient_id = p_klient_id;
  if not found then
    raise exception 'Brak zawodnika.' using errcode = 'P0002';
  end if;
  if not p_zgoda then
    delete from public.hyrox_cykl where klient_id = p_klient_id;
  end if;
  return p_zgoda;
end;
$$;
revoke all on function public.hyrox_cykl_zgoda(bigint, boolean) from public, anon;
grant execute on function public.hyrox_cykl_zgoda(bigint, boolean) to authenticated;

-- Dopisanie pól do profilu (model obciążeń) bez nadpisywania reszty – tylko serwer (klucz serwera)
create or replace function public.hyrox_profil_dopisz(p_klient_id bigint, p_pola jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.hyrox_profil (klient_id, dane, pobrano_at)
  values (p_klient_id, coalesce(p_pola, '{}'::jsonb), now())
  on conflict (klient_id) do update set dane = public.hyrox_profil.dane || coalesce(excluded.dane, '{}'::jsonb);
$$;
revoke all on function public.hyrox_profil_dopisz(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.hyrox_profil_dopisz(bigint, jsonb) to service_role;

-- 4. stan dociągania historii biegów (tylko serwer – tabela hyrox_garmin nie ma zasad RLS)
alter table public.hyrox_garmin add column if not exists biegi_offset integer not null default 0;
alter table public.hyrox_garmin add column if not exists biegi_historia_ok boolean not null default false;
alter table public.hyrox_garmin add column if not exists biegi_gotowe boolean not null default false;
alter table public.hyrox_garmin add column if not exists biegi_proba_at timestamptz;
alter table public.hyrox_garmin add column if not exists biegi_pobrano_at timestamptz;
alter table public.hyrox_garmin add column if not exists biegi_blad text;

-- Stan historii biegów dla administratora i samego zawodnika
create or replace function public.hyrox_biegi_status(p_klient_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g record;
  w jsonb;
  v_pol boolean;
begin
  if not (public.is_admin() or public.czy_moj_hyrox(p_klient_id)) then
    return null;
  end if;
  select g2.biegi_historia_ok, g2.biegi_gotowe, g2.biegi_pobrano_at, g2.biegi_blad into g
    from public.hyrox_garmin g2 where g2.klient_id = p_klient_id;
  v_pol := found;
  select jsonb_build_object(
           'liczba', count(*),
           'dlugich', count(*) filter (where b.dystans_m >= 20000),
           'z_kilometrami', count(*) filter (where jsonb_typeof(b.kilometry) = 'array' and jsonb_array_length(b.kilometry) > 0),
           'najstarszy', min(b.data),
           'najnowszy', max(b.data))
    into w
    from public.hyrox_biegi b where b.klient_id = p_klient_id;
  return coalesce(w, '{}'::jsonb) || jsonb_build_object(
    'polaczono', v_pol,
    'historia_ok', coalesce(g.biegi_historia_ok, false),
    'gotowe', coalesce(g.biegi_gotowe, false),
    'pobrano_at', g.biegi_pobrano_at,
    'blad', g.biegi_blad);
end;
$$;
revoke all on function public.hyrox_biegi_status(bigint) from public, anon;
grant execute on function public.hyrox_biegi_status(bigint) to authenticated;

-- 5. harmonogram: kto czeka na porcję historii biegów
create or replace function public.hyrox_biegi_do_pobrania(p_teraz timestamptz default now())
returns table(klient_id bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select g.klient_id
  from public.hyrox_garmin g
  join public.hyrox_zawodnicy z on z.klient_id = g.klient_id and z.aktywny and z.cel_przygotowan = 'bieg'
  where (g.biegi_proba_at is null or g.biegi_proba_at < p_teraz - interval '4 minutes')
    and (g.ostatnia_proba_at is null or g.ostatnia_proba_at < p_teraz - interval '2 minutes')
    and (
      not g.biegi_gotowe
      or g.biegi_pobrano_at is null
      or (g.ostatnie_pobranie_at is not null and g.biegi_pobrano_at < g.ostatnie_pobranie_at)
      or (z.cykl_zgoda and g.biegi_pobrano_at < p_teraz - interval '1 day')
    );
$$;
revoke all on function public.hyrox_biegi_do_pobrania(timestamptz) from public, anon, authenticated;

create or replace function public.hyrox_biegi_planuj()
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
  for r in select * from public.hyrox_biegi_do_pobrania(now()) limit 3 loop
    perform net.http_post(
      url := 'https://forma-marzen.vercel.app/api/hyrox/garmin/biegi',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', tok),
      body := jsonb_build_object('klient_id', r.klient_id),
      timeout_milliseconds := 60000
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.hyrox_biegi_planuj() from public, anon, authenticated;

-- harmonogram co 5 minut (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$select cron.unschedule('hyrox-biegi') where exists (select 1 from cron.job where jobname = 'hyrox-biegi')$q$;
    execute $q$select cron.schedule('hyrox-biegi', '2-59/5 * * * *', 'select public.hyrox_biegi_planuj();')$q$;
  end if;
end $$;

comment on table public.hyrox_biegi is 'Biegi z Garmina: 12 miesięcy + biegi od 20 km z całej historii (kilometry, przewyższenia, pogoda). Zapis: serwer.';
comment on table public.hyrox_cykl is 'Dane cyklu z Garmin Connect – tylko za zgodą zawodniczki (hyrox_zawodnicy.cykl_zgoda). Zapis: serwer.';
