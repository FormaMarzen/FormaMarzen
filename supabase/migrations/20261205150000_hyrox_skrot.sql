-- HYROX: Skrót na iPhonie (aplikacja Skróty) wysyła dane z aplikacji Zdrowie (Apple Watch) – bezpłatnie, bez Stravy.
--   hyrox_skrot      – klucz zawodnika do Skrótu; zapisujemy WYŁĄCZNIE odcisk SHA-256 klucza (klucz widać raz, przy tworzeniu).
--                      Tabela tylko dla serwera (RLS bez zasad).
--   hyrox_skrot_log  – ostatnie przesłania (do sprawdzania, co faktycznie wysyła telefon; 10 ostatnich na zawodnika).
--   hyrox_skrot_status(klient)  – stan dla administratora i samego zawodnika (przesłania tylko dla administratora).
--   hyrox_skrot_utworz(klient)  – nowy klucz (administrator albo sam zawodnik); stary przestaje działać.
--   hyrox_skrot_wylacz(klient)  – wyłączenie (usunięcie klucza i zapisanych przesłań; dane dzienne zostają).
--   hyrox_skrot_zapisz(klucz, …) – zapis danych dziennych przez trasę /api/hyrox/skrot/dane (klucz sprawdzany w bazie).
-- Dane trafiają do hyrox_dane_dzienne (te same pola co z Garmina, gdzie się da) i hyrox_profil (VO2max z Apple).
-- Cofnięcie: supabase/rollback/20261205150000_hyrox_skrot.sql

create table if not exists public.hyrox_skrot (
  klient_id bigint primary key,
  klucz_hash text not null unique,
  utworzono_at timestamptz not null default now(),
  ostatnie_dane_at timestamptz,
  ostatnie_podsumowanie jsonb
);
alter table public.hyrox_skrot enable row level security;

create table if not exists public.hyrox_skrot_log (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  at timestamptz not null default now(),
  podsumowanie jsonb,
  surowe text
);
create index if not exists hyrox_skrot_log_klient_idx on public.hyrox_skrot_log (klient_id, at desc);
alter table public.hyrox_skrot_log enable row level security;

create or replace function public.hyrox_skrot_status(p_klient_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s record;
  v_admin boolean := public.is_admin();
begin
  if not (v_admin or public.czy_moj_hyrox(p_klient_id)) then
    return null;
  end if;
  select * into s from public.hyrox_skrot where klient_id = p_klient_id;
  if not found then
    return jsonb_build_object('aktywny', false);
  end if;
  return jsonb_build_object(
    'aktywny', true,
    'utworzono_at', s.utworzono_at,
    'ostatnie_dane_at', s.ostatnie_dane_at,
    'ostatnie_podsumowanie', s.ostatnie_podsumowanie,
    'przeslania', case when v_admin then (
      select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'podsumowanie', l.podsumowanie, 'surowe', left(l.surowe, 3000)) order by l.at desc), '[]'::jsonb)
      from (select * from public.hyrox_skrot_log where klient_id = p_klient_id order by at desc limit 5) l
    ) end
  );
end;
$$;
revoke all on function public.hyrox_skrot_status(bigint) from public, anon;
grant execute on function public.hyrox_skrot_status(bigint) to authenticated;

create or replace function public.hyrox_skrot_utworz(p_klient_id bigint)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_klucz text;
begin
  if not (public.is_admin() or public.czy_moj_hyrox(p_klient_id)) then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.hyrox_zawodnicy where klient_id = p_klient_id and aktywny) then
    raise exception 'To nie jest aktywny zawodnik HYROX.';
  end if;
  v_klucz := 'fm_sk_' || translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  insert into public.hyrox_skrot (klient_id, klucz_hash, utworzono_at)
  values (p_klient_id, encode(extensions.digest(v_klucz, 'sha256'), 'hex'), now())
  on conflict (klient_id) do update set klucz_hash = excluded.klucz_hash, utworzono_at = excluded.utworzono_at;
  return v_klucz;
end;
$$;
revoke all on function public.hyrox_skrot_utworz(bigint) from public, anon;
grant execute on function public.hyrox_skrot_utworz(bigint) to authenticated;

create or replace function public.hyrox_skrot_wylacz(p_klient_id bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not (public.is_admin() or public.czy_moj_hyrox(p_klient_id)) then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  delete from public.hyrox_skrot where klient_id = p_klient_id;
  delete from public.hyrox_skrot_log where klient_id = p_klient_id;
  return true;
end;
$$;
revoke all on function public.hyrox_skrot_wylacz(bigint) from public, anon;
grant execute on function public.hyrox_skrot_wylacz(bigint) to authenticated;

-- Zapis ze Skrótu. Dostęp ma każdy (także bez logowania – telefon wysyła tylko klucz), ale bez poprawnego klucza
-- funkcja nic nie robi. p_dni: { "RRRR-MM-DD": { pole: wartość, … }, … } – dopisywane do istniejących danych dnia.
create or replace function public.hyrox_skrot_zapisz(p_klucz text, p_dni jsonb, p_profil jsonb, p_podsumowanie jsonb, p_surowe text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_klient bigint;
  v_dni int := 0;
  r record;
begin
  if p_klucz is null or length(p_klucz) < 20 or length(p_klucz) > 100 then
    return jsonb_build_object('ok', false);
  end if;
  select s.klient_id into v_klient
  from public.hyrox_skrot s
  join public.hyrox_zawodnicy z on z.klient_id = s.klient_id and z.aktywny
  where s.klucz_hash = encode(extensions.digest(p_klucz, 'sha256'), 'hex');
  if v_klient is null then
    return jsonb_build_object('ok', false);
  end if;

  if jsonb_typeof(p_dni) = 'object' then
    for r in
      select k::date as data, v as dane
      from jsonb_each(p_dni) as e(k, v)
      where k ~ '^\d{4}-\d{2}-\d{2}$' and jsonb_typeof(v) = 'object'
        and k::date between date '2020-01-01' and (now() at time zone 'Europe/Warsaw')::date + 1
      order by k desc
      limit 62
    loop
      insert into public.hyrox_dane_dzienne (klient_id, data, dane, pobrano_at)
      values (v_klient, r.data, r.dane, now())
      on conflict (klient_id, data) do update
        set dane = coalesce(public.hyrox_dane_dzienne.dane, '{}'::jsonb) || excluded.dane, pobrano_at = now();
      v_dni := v_dni + 1;
    end loop;
  end if;

  -- VO2max z Apple: tylko gdy nowszy niż zapisany
  if jsonb_typeof(p_profil) = 'object' and p_profil ? 'vo2max_apple' then
    insert into public.hyrox_profil (klient_id, dane, pobrano_at)
    values (v_klient, p_profil, now())
    on conflict (klient_id) do update
      set dane = coalesce(public.hyrox_profil.dane, '{}'::jsonb) || excluded.dane
      where coalesce(public.hyrox_profil.dane ->> 'vo2max_apple_data', '') <= coalesce(excluded.dane ->> 'vo2max_apple_data', '');
  end if;

  update public.hyrox_skrot set ostatnie_dane_at = now(), ostatnie_podsumowanie = p_podsumowanie where klient_id = v_klient;
  insert into public.hyrox_skrot_log (klient_id, podsumowanie, surowe) values (v_klient, p_podsumowanie, left(p_surowe, 20000));
  delete from public.hyrox_skrot_log
  where klient_id = v_klient
    and id not in (select id from public.hyrox_skrot_log where klient_id = v_klient order by at desc, id desc limit 10);

  return jsonb_build_object('ok', true, 'dni', v_dni);
end;
$$;
revoke all on function public.hyrox_skrot_zapisz(text, jsonb, jsonb, jsonb, text) from public;
grant execute on function public.hyrox_skrot_zapisz(text, jsonb, jsonb, jsonb, text) to anon, authenticated;
