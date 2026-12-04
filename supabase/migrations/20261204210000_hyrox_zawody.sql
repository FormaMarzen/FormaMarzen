-- HYROX – zawody (wydarzenia), na które przygotowuje się zawodnik. Kilka na osobę; najbliższe = główne (odliczanie),
-- minione zostają w historii. Zmienia tylko administrator; zawodnik widzi swoje (okno HYROX i strona główna).
--   zrodlo = 'hyroxpoland' – wybrane z listy zawodów w Polsce (hyroxpoland.com), zrodlo_id = adres strony zawodów
--   zrodlo = 'reczne'      – wpisane ręcznie (np. bieg)
--   harmonogram – planowy harmonogram kategorii ze strony zawodów: [{"dzien":"2027-05-07","kategoria":"HYROX MEN","od":"08:00","do":"10:10"}]
-- Cofnięcie: supabase/rollback/20261204210000_hyrox_zawody.sql

create table if not exists public.hyrox_zawody (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  rodzaj text not null default 'hyrox' check (rodzaj in ('hyrox', 'bieg', 'inne')),
  zrodlo text not null default 'reczne' check (zrodlo in ('hyroxpoland', 'reczne')),
  zrodlo_id text,
  nazwa text not null check (length(btrim(nazwa)) between 1 and 200),
  data_od date not null,
  data_do date,
  miejsce text check (miejsce is null or length(miejsce) <= 300),
  link text check (link is null or (link ~ '^https?://' and length(link) <= 500)),
  kategoria text check (kategoria is null or length(kategoria) <= 100),
  dzien_startu date,
  godzina_startu time,
  harmonogram jsonb not null default '[]'::jsonb check (jsonb_typeof(harmonogram) = 'array'),
  notatka text check (notatka is null or length(notatka) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hyrox_zawody_daty check (data_do is null or data_do >= data_od),
  constraint hyrox_zawody_dzien_startu check (dzien_startu is null or (dzien_startu >= data_od and dzien_startu <= coalesce(data_do, data_od)))
);
create index if not exists hyrox_zawody_klient_idx on public.hyrox_zawody (klient_id, data_od);

alter table public.hyrox_zawody enable row level security;
drop policy if exists "hyrox_zawody: admin" on public.hyrox_zawody;
create policy "hyrox_zawody: admin" on public.hyrox_zawody
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "hyrox_zawody: zawodnik czyta swoje" on public.hyrox_zawody;
create policy "hyrox_zawody: zawodnik czyta swoje" on public.hyrox_zawody
  for select to authenticated using (public.czy_moj_hyrox(klient_id));
