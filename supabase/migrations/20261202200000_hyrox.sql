-- ZAKŁADKA HYROX (etap 1)
-- Dostęp nadaje tylko administrator (tabela hyrox_zawodnicy). Dane zawodników widzi tylko administrator
-- i sam zawodnik (swoje). Trenerzy nie mają dostępu (decyzja właściciela 02.12).
--   hyrox_zawodnicy     – kto ma dostęp do zakładki
--   hyrox_plany         – pliki/obrazki z planami (makrocykl), pliki w prywatnym folderze "hyrox-plany"
--   hyrox_samopoczucie  – DOMS i RPE wpisywane przez zawodnika (dzień po dniu)
--   hyrox_dane_dzienne  – dane dzienne z zegarka (etap 2: pobierane z Garmina przez serwer)
--   hyrox_profil        – model obciążeń i wydolność (CTL, ATL, TSB, VO2max, LTHR…) – etap 2
--   hyrox_aktywnosci    – treningi z zegarka – etap 2
-- Cofnięcie: supabase/rollback/20261202200000_hyrox.sql

create table if not exists public.hyrox_zawodnicy (
  klient_id bigint primary key,
  aktywny boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.hyrox_plany (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  rodzaj text not null default 'makrocykl',
  nazwa text,
  sciezka text not null,
  typ_pliku text,
  opis text,
  created_at timestamptz not null default now()
);
create index if not exists hyrox_plany_klient_idx on public.hyrox_plany (klient_id, created_at desc);

create table if not exists public.hyrox_samopoczucie (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  data date not null,
  doms smallint check (doms between 1 and 10),
  rpe smallint check (rpe between 1 and 10),
  notatka text,
  updated_at timestamptz not null default now(),
  unique (klient_id, data)
);

create table if not exists public.hyrox_dane_dzienne (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  data date not null,
  dane jsonb not null default '{}'::jsonb,
  pobrano_at timestamptz not null default now(),
  unique (klient_id, data)
);

create table if not exists public.hyrox_profil (
  klient_id bigint primary key,
  dane jsonb not null default '{}'::jsonb,
  pobrano_at timestamptz not null default now()
);

create table if not exists public.hyrox_aktywnosci (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  zrodlo_id text not null,
  start_at timestamptz,
  typ text,
  nazwa text,
  czas_s numeric,
  dystans_m numeric,
  tetno_sr integer,
  tetno_max integer,
  kalorie integer,
  odcinki jsonb,
  dane jsonb,
  unique (klient_id, zrodlo_id)
);
create index if not exists hyrox_aktywnosci_klient_idx on public.hyrox_aktywnosci (klient_id, start_at desc);

-- Czy zalogowana osoba jest zawodnikiem HYROX z dostępem i czy wpis dotyczy jej samej.
create or replace function public.czy_moj_hyrox(p_klient_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_klient_id is not null
    and p_klient_id in (select public.moje_id_klienta())
    and exists (select 1 from public.hyrox_zawodnicy z where z.klient_id = p_klient_id and z.aktywny);
$$;
revoke all on function public.czy_moj_hyrox(bigint) from public, anon;
grant execute on function public.czy_moj_hyrox(bigint) to authenticated;

-- Wersja dla ścieżki pliku "<numer_klubowicza>/<plik>" w magazynie plików
create or replace function public.czy_moj_hyrox_plik(p_sciezka text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  pierwszy text := split_part(coalesce(p_sciezka, ''), '/', 1);
begin
  if pierwszy !~ '^[0-9]{1,18}$' then
    return false;
  end if;
  return public.czy_moj_hyrox(pierwszy::bigint);
end;
$$;
revoke all on function public.czy_moj_hyrox_plik(text) from public, anon;
grant execute on function public.czy_moj_hyrox_plik(text) to authenticated;

-- RLS
alter table public.hyrox_zawodnicy enable row level security;
create policy "hyrox_zawodnicy: admin" on public.hyrox_zawodnicy
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "hyrox_zawodnicy: swój wpis" on public.hyrox_zawodnicy
  for select to authenticated using (klient_id in (select public.moje_id_klienta()));

alter table public.hyrox_plany enable row level security;
create policy "hyrox_plany: admin" on public.hyrox_plany
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "hyrox_plany: zawodnik czyta swoje" on public.hyrox_plany
  for select to authenticated using (public.czy_moj_hyrox(klient_id));

alter table public.hyrox_samopoczucie enable row level security;
create policy "hyrox_samopoczucie: admin" on public.hyrox_samopoczucie
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "hyrox_samopoczucie: zawodnik swoje" on public.hyrox_samopoczucie
  for all to authenticated using (public.czy_moj_hyrox(klient_id)) with check (public.czy_moj_hyrox(klient_id));

alter table public.hyrox_dane_dzienne enable row level security;
create policy "hyrox_dane_dzienne: admin" on public.hyrox_dane_dzienne
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "hyrox_dane_dzienne: zawodnik czyta swoje" on public.hyrox_dane_dzienne
  for select to authenticated using (public.czy_moj_hyrox(klient_id));

alter table public.hyrox_profil enable row level security;
create policy "hyrox_profil: admin" on public.hyrox_profil
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "hyrox_profil: zawodnik czyta swoje" on public.hyrox_profil
  for select to authenticated using (public.czy_moj_hyrox(klient_id));

alter table public.hyrox_aktywnosci enable row level security;
create policy "hyrox_aktywnosci: admin" on public.hyrox_aktywnosci
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "hyrox_aktywnosci: zawodnik czyta swoje" on public.hyrox_aktywnosci
  for select to authenticated using (public.czy_moj_hyrox(klient_id));

-- Prywatny folder na plany (max 20 MB, PDF i obrazy)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hyrox-plany', 'hyrox-plany', false, 20971520,
        array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do nothing;

create policy "hyrox-plany: admin" on storage.objects
  for all to authenticated
  using (bucket_id = 'hyrox-plany' and public.is_admin())
  with check (bucket_id = 'hyrox-plany' and public.is_admin());
create policy "hyrox-plany: zawodnik czyta swoje" on storage.objects
  for select to authenticated
  using (bucket_id = 'hyrox-plany' and public.czy_moj_hyrox_plik(name));
