-- HYROX: pliki i zrzuty ekranu dodawane przez zawodnika (pogrupowane dniami) + powiadomienia dla administratora
--   hyrox_pliki – pliki zawodnika; dzień = dzień dodania (czas polski), nie da się dodać „wstecz”.
--                 Zawodnik: dodaje i widzi swoje. Administrator: wszystko, w tym usuwanie całych dni.
--   hyrox_zawodnicy.nowe_dane_at / obejrzane_at – czerwona kropka u administratora (menu i lista zawodników),
--                 ustawiana automatycznie, gdy zawodnik doda plik albo DOMS/RPE; znika po otwarciu okna zawodnika.
--   Magazyn plików "hyrox-pliki" (prywatny, do 25 MB na plik); folder = numer klubowicza.
-- Cofnięcie: supabase/rollback/20261202230000_hyrox_pliki.sql

alter table public.hyrox_zawodnicy add column if not exists nowe_dane_at timestamptz;
alter table public.hyrox_zawodnicy add column if not exists obejrzane_at timestamptz;

create table if not exists public.hyrox_pliki (
  id bigint generated always as identity primary key,
  klient_id bigint not null,
  data date not null default ((now() at time zone 'Europe/Warsaw')::date),
  nazwa text,
  sciezka text not null,
  typ_pliku text,
  rozmiar bigint,
  created_at timestamptz not null default now()
);
create index if not exists hyrox_pliki_klient_data_idx on public.hyrox_pliki (klient_id, data desc);

alter table public.hyrox_pliki enable row level security;
create policy "hyrox_pliki: admin" on public.hyrox_pliki
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "hyrox_pliki: zawodnik czyta swoje" on public.hyrox_pliki
  for select to authenticated using (public.czy_moj_hyrox(klient_id));
create policy "hyrox_pliki: zawodnik dodaje dzisiaj" on public.hyrox_pliki
  for insert to authenticated
  with check (public.czy_moj_hyrox(klient_id) and data = ((now() at time zone 'Europe/Warsaw')::date));

-- Powiadomienie dla administratora o nowych danych od zawodnika
create or replace function public.hyrox_oznacz_nowe()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if not public.is_admin() then
      update public.hyrox_zawodnicy set nowe_dane_at = now() where klient_id = new.klient_id;
    end if;
  exception when others then
    raise warning 'hyrox_oznacz_nowe: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.hyrox_oznacz_nowe() from public, anon, authenticated;

drop trigger if exists hyrox_pliki_nowe_trg on public.hyrox_pliki;
create trigger hyrox_pliki_nowe_trg after insert on public.hyrox_pliki
  for each row execute function public.hyrox_oznacz_nowe();
drop trigger if exists hyrox_samopoczucie_nowe_trg on public.hyrox_samopoczucie;
create trigger hyrox_samopoczucie_nowe_trg after insert or update on public.hyrox_samopoczucie
  for each row execute function public.hyrox_oznacz_nowe();

-- Prywatny magazyn plików zawodników
insert into storage.buckets (id, name, public, file_size_limit)
values ('hyrox-pliki', 'hyrox-pliki', false, 26214400)
on conflict (id) do nothing;

create policy "hyrox-pliki: admin" on storage.objects
  for all to authenticated
  using (bucket_id = 'hyrox-pliki' and public.is_admin())
  with check (bucket_id = 'hyrox-pliki' and public.is_admin());
create policy "hyrox-pliki: zawodnik czyta swoje" on storage.objects
  for select to authenticated
  using (bucket_id = 'hyrox-pliki' and public.czy_moj_hyrox_plik(name));
create policy "hyrox-pliki: zawodnik dodaje swoje" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'hyrox-pliki' and public.czy_moj_hyrox_plik(name));
