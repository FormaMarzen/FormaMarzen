-- Automaty grafiku na serwerze – ETAP 1: OBSERWACJA.
-- Serwer co 5 minut planuje decyzje (zwolnienie krzesełka, awans z rezerwy, auto-odwołanie zajęć)
-- i tylko ZAPISUJE je w dzienniku. Niczego nie zmienia w zapisach, karnetach ani grafiku.
-- Cofnięcie: supabase/rollback/20261201180000_automaty_obserwacja.sql

-- Dziennik decyzji (jedna pozycja na decyzję; powtórzenia tylko zwiększają licznik)
create table if not exists public.automaty_decyzje (
  id bigint generated always as identity primary key,
  typ text not null,
  class_key text not null,
  klient_id bigint,
  szczegoly jsonb not null default '{}'::jsonb,
  tryb text not null default 'obserwacja',
  pierwszy_raz timestamptz not null default now(),
  ostatni_raz timestamptz not null default now(),
  ile_razy integer not null default 1
);
create unique index if not exists automaty_decyzje_unikalne on public.automaty_decyzje (typ, class_key, coalesce(klient_id, 0));

-- Każde uruchomienie (do kontroli, czy serwer działa regularnie)
create table if not exists public.automaty_przebiegi (
  id bigint generated always as identity primary key,
  czas timestamptz not null default now(),
  tryb text not null,
  decyzji integer not null default 0,
  czas_ms integer,
  blad text
);

alter table public.automaty_decyzje enable row level security;
alter table public.automaty_przebiegi enable row level security;
create policy "automaty_decyzje: odczyt admin" on public.automaty_decyzje for select to authenticated using (public.is_admin());
create policy "automaty_przebiegi: odczyt admin" on public.automaty_przebiegi for select to authenticated using (public.is_admin());

-- Tajny klucz uruchamiania (przechowywany w sejfie Supabase – nie trafia do kodu ani do Vercela)
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'automaty_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'automaty_token', 'Klucz uruchamiania automatów grafiku');
  end if;
end $$;

create or replace function public.automaty_token_ok(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_token, '') <> '' and p_token = (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
$$;

-- Dane potrzebne automatom (tylko z poprawnym kluczem)
create or replace function public.automaty_dane(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.automaty_token_ok(p_token) then
    raise exception 'brak uprawnień';
  end if;
  return jsonb_build_object(
    'szablony', coalesce((select jsonb_agg(to_jsonb(g) - 'created_at') from public.grafik_zajec g), '[]'::jsonb),
    'jednorazowe', coalesce((select jsonb_agg(to_jsonb(j) - 'created_at') from public.zajecia_jednorazowe j), '[]'::jsonb),
    'nadpisania', coalesce((select jsonb_agg(to_jsonb(n) - 'created_at') from public.nadpisania_zajec n), '[]'::jsonb),
    'zapisy', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'class_key', z.class_key, 'klient_id', z.klient_id, 'status', z.status,
                         'waitlist_cutoff_minutes', z.waitlist_cutoff_minutes, 'created_at', z.created_at)) from public.zapisy_zajec z), '[]'::jsonb),
    'zasady', (select to_jsonb(r) from public.club_booking_rules r order by r.created_at desc limit 1),
    'logiPrzywrocen', coalesce((select jsonb_agg(jsonb_build_object('rule_applied', b.rule_applied, 'payload', b.payload))
                         from (select rule_applied, payload from public.booking_logs where action_type = 'CLASS_MANUAL_RESTORED' order by created_at desc limit 500) b), '[]'::jsonb),
    'logiStraznika', coalesce((select jsonb_agg(jsonb_build_object('rule_applied', b.rule_applied))
                         from public.booking_logs b
                         where b.action_type in ('CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL', 'CLASS_MANUAL_RESTORED')
                           and b.rule_applied like 'auto_cancel_guard_%'), '[]'::jsonb)
  );
end;
$$;

-- Zapis wyniku przebiegu i decyzji (tylko z poprawnym kluczem)
create or replace function public.automaty_zapisz(p_token text, p_tryb text, p_decyzje jsonb, p_czas_ms integer, p_blad text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  d jsonb;
  n integer := 0;
begin
  if not public.automaty_token_ok(p_token) then
    raise exception 'brak uprawnień';
  end if;
  insert into public.automaty_przebiegi (tryb, decyzji, czas_ms, blad)
  values (p_tryb, coalesce(jsonb_array_length(p_decyzje), 0), p_czas_ms, p_blad);
  for d in select * from jsonb_array_elements(coalesce(p_decyzje, '[]'::jsonb)) loop
    insert into public.automaty_decyzje (typ, class_key, klient_id, szczegoly, tryb)
    values (d->>'typ', d->>'class_key', nullif(d->>'klient_id', '')::bigint, d, p_tryb)
    on conflict (typ, class_key, coalesce(klient_id, 0))
    do update set ostatni_raz = now(), ile_razy = public.automaty_decyzje.ile_razy + 1, szczegoly = excluded.szczegoly;
    n := n + 1;
  end loop;
  -- porządek: przebiegi starsze niż 30 dni
  delete from public.automaty_przebiegi where czas < now() - interval '30 days';
  return n;
end;
$$;
