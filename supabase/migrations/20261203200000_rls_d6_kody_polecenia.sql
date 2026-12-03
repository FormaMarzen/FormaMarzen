-- RLS punkt D, grupa 6: kody rabatowe i polecenia (program Ambasador).
-- kody_rabatowe: odczyt i zapis tylko administrator (dotąd każdy, nawet niezalogowany, mógł pobrać listę wszystkich
--   kodów i zmienić ich wartość). Klubowicz sprawdza kod, który wpisał, funkcją sprawdz_kod_rabatowy(kod) – dostaje
--   tylko ten jeden kod, a użycie zapisuje funkcja uzyj_kodu_rabatowego(...).
-- kody_rabatowe_uzycia: odczyt swoje albo administrator; zapis administrator i funkcja uzyj_kodu_rabatowego.
-- referrals: odczyt swoje (jako polecający albo polecony) albo administrator; dodanie – nowy klubowicz zapisuje
--   polecenie samego siebie (jedno – pilnuje ograniczenie unique_referred_client); zmiana i usunięcie – administrator. Zaliczenie polecenia po pierwszym karnecie
--   – funkcja zalicz_polecenie(nazwa, cena), próg ceny z ambassador_settings liczy baza. Liczba zaliczonych poleceń
--   ambasadora (rabat dla poleconego) – funkcja liczba_polecen_ambasadora(id).
-- Cofnięcie: supabase/rollback/20261203200000_rls_d6_kody_polecenia.sql

-- 1. Kody rabatowe: sprawdzenie jednego kodu i zapis użycia.
create or replace function public.sprawdz_kod_rabatowy(p_kod text)
returns setof public.kody_rabatowe
language sql
stable
security definer
set search_path to ''
as $$
  select k.*
    from public.kody_rabatowe k
   where auth.uid() is not null
     and coalesce(trim(p_kod), '') <> ''
     and lower(trim(k.kod)) = lower(trim(p_kod))
   limit 1;
$$;
revoke all on function public.sprawdz_kod_rabatowy(text) from public, anon;
grant execute on function public.sprawdz_kod_rabatowy(text) to authenticated;

create or replace function public.uzyj_kodu_rabatowego(p_kod_id uuid, p_klient_id bigint, p_karnet_id bigint, p_transakcja_id bigint)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not (public.is_admin() or p_klient_id in (select public.moje_id_klienta())) then
    return false;
  end if;
  if not exists (select 1 from public.kody_rabatowe k where k.id = p_kod_id) then
    return false;
  end if;
  update public.kody_rabatowe k
     set wykorzystano_ogolnie = coalesce(k.wykorzystano_ogolnie, 0) + 1
   where k.id = p_kod_id;
  insert into public.kody_rabatowe_uzycia (kod_id, klient_id, karnet_id, transakcja_id)
  values (p_kod_id, p_klient_id, p_karnet_id, p_transakcja_id);
  return true;
end;
$$;
revoke all on function public.uzyj_kodu_rabatowego(uuid, bigint, bigint, bigint) from public, anon;
grant execute on function public.uzyj_kodu_rabatowego(uuid, bigint, bigint, bigint) to authenticated;

-- 2. Polecenia: zaliczenie po pierwszym karnecie i liczba poleceń ambasadora.
create or replace function public.zalicz_polecenie(p_pass_name text, p_pass_price numeric)
returns table (referrer_id bigint, is_qualified boolean)
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_column
declare
  v_ref record;
  v_min numeric := 200;
  v_q boolean;
begin
  select r.id, r.referrer_id into v_ref
    from public.referrals r
   where r.referred_client_id in (select public.moje_id_klienta())
     and r.status = 'oczekuje_na_pierwszy_karnet'
   order by r.created_at
   limit 1
   for update;
  if not found then
    return;
  end if;
  select coalesce(s.min_pass_price, 200) into v_min from public.ambassador_settings s where s.id = 1;
  v_q := coalesce(p_pass_price, 0) >= coalesce(v_min, 200);
  update public.referrals r
     set pass_name = p_pass_name,
         pass_price = coalesce(p_pass_price, 0),
         is_qualified = v_q,
         status = case when v_q then 'confirmed' else 'disqualified' end
   where r.id = v_ref.id;
  return query select v_ref.referrer_id, v_q;
end;
$$;
revoke all on function public.zalicz_polecenie(text, numeric) from public, anon;
grant execute on function public.zalicz_polecenie(text, numeric) to authenticated;

create or replace function public.liczba_polecen_ambasadora(p_klient_id bigint)
returns integer
language sql
stable
security definer
set search_path to ''
as $$
  select case when auth.uid() is null then 0 else
    (select count(*)::integer from public.referrals r where r.referrer_id = p_klient_id and r.is_qualified = true)
  end;
$$;
revoke all on function public.liczba_polecen_ambasadora(bigint) from public, anon;
grant execute on function public.liczba_polecen_ambasadora(bigint) to authenticated;

-- 3. kody_rabatowe
alter table public.kody_rabatowe enable row level security;
drop policy if exists "kody_rabatowe: tylko admin" on public.kody_rabatowe;
create policy "kody_rabatowe: tylko admin" on public.kody_rabatowe
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 4. kody_rabatowe_uzycia
alter table public.kody_rabatowe_uzycia enable row level security;
drop policy if exists "kody_rabatowe_uzycia: odczyt swoich" on public.kody_rabatowe_uzycia;
create policy "kody_rabatowe_uzycia: odczyt swoich" on public.kody_rabatowe_uzycia
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));
drop policy if exists "kody_rabatowe_uzycia: zapis tylko admin" on public.kody_rabatowe_uzycia;
create policy "kody_rabatowe_uzycia: zapis tylko admin" on public.kody_rabatowe_uzycia
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 5. referrals
alter table public.referrals enable row level security;
drop policy if exists "referrals: odczyt swoich" on public.referrals;
create policy "referrals: odczyt swoich" on public.referrals
  for select to authenticated
  using (
    public.is_admin()
    or referrer_id in (select public.moje_id_klienta())
    or referred_client_id in (select public.moje_id_klienta())
  );
drop policy if exists "referrals: dodanie polecenia siebie" on public.referrals;
create policy "referrals: dodanie polecenia siebie" on public.referrals
  for insert to authenticated
  with check (
    public.is_admin()
    or (
      referred_client_id in (select public.moje_id_klienta())
      and referrer_id not in (select public.moje_id_klienta())
    )
  );
drop policy if exists "referrals: zmiana tylko admin" on public.referrals;
create policy "referrals: zmiana tylko admin" on public.referrals
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "referrals: usuniecie tylko admin" on public.referrals;
create policy "referrals: usuniecie tylko admin" on public.referrals
  for delete to authenticated using (public.is_admin());
