-- RLS: DANE ZDROWOTNE – analiza_formy (pomiary), klub_badania_krwi (badania krwi), klub_wlasne_badania.
-- Zasada (decyzja właściciela 01.12 i 02.12):
--   * administrator – wszystko,
--   * klubowicz i trener – tylko SWOJE wpisy (rozpoznane po numerze klubowicza albo adresie e-mail),
--   * osoba niezalogowana – nic.
-- Wcześniej: analiza_formy i klub_badania_krwi bez RLS (każdy mógł czytać i zmieniać wszystko),
-- klub_wlasne_badania z zasadą „wszyscy mogą wszystko”.
-- Cofnięcie: supabase/rollback/20261202180000_rls_dane_zdrowotne.sql

-- Numery klubowicza zalogowanej osoby (po adresie e-mail z logowania).
-- Funkcja bezpieczna: zwraca tylko numery, i tylko dla zalogowanego.
create or replace function public.moje_id_klienta()
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select k.id
  from public.klienci k
  where coalesce(auth.jwt() ->> 'email', '') <> ''
    and lower(trim(k."E-mail")) = lower(auth.jwt() ->> 'email');
$$;
revoke all on function public.moje_id_klienta() from public, anon;
grant execute on function public.moje_id_klienta() to authenticated;

-- Czy wpis należy do zalogowanej osoby
create or replace function public.czy_moj_wpis(p_klient_id text, p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'email', '') <> ''
    and (
      (p_email is not null and lower(trim(p_email)) = lower(auth.jwt() ->> 'email'))
      or (p_klient_id is not null and trim(p_klient_id) in (select id::text from public.moje_id_klienta() id))
    );
$$;
revoke all on function public.czy_moj_wpis(text, text) from public, anon;
grant execute on function public.czy_moj_wpis(text, text) to authenticated;

-- analiza_formy
alter table public.analiza_formy enable row level security;
drop policy if exists "analiza_formy: admin lub swoje" on public.analiza_formy;
create policy "analiza_formy: admin lub swoje" on public.analiza_formy
  for all to authenticated
  using (public.is_admin() or public.czy_moj_wpis(klient_id::text, email_klienta))
  with check (public.is_admin() or public.czy_moj_wpis(klient_id::text, email_klienta));

-- klub_badania_krwi
alter table public.klub_badania_krwi enable row level security;
drop policy if exists "klub_badania_krwi: admin lub swoje" on public.klub_badania_krwi;
create policy "klub_badania_krwi: admin lub swoje" on public.klub_badania_krwi
  for all to authenticated
  using (public.is_admin() or public.czy_moj_wpis(klient_id, email_klienta))
  with check (public.is_admin() or public.czy_moj_wpis(klient_id, email_klienta));

-- klub_wlasne_badania
drop policy if exists "Allow all operations for anon" on public.klub_wlasne_badania;
drop policy if exists "Allow all operations for authenticated users" on public.klub_wlasne_badania;
alter table public.klub_wlasne_badania enable row level security;
drop policy if exists "klub_wlasne_badania: admin lub swoje" on public.klub_wlasne_badania;
create policy "klub_wlasne_badania: admin lub swoje" on public.klub_wlasne_badania
  for all to authenticated
  using (public.is_admin() or public.czy_moj_wpis(klient_id, email_klienta))
  with check (public.is_admin() or public.czy_moj_wpis(klient_id, email_klienta));
