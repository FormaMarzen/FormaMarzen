-- RLS punkt D, grupa 5: odzież klubowa (/odziez) i sklep (/sklep).
-- odziez_kampanie: odczyt wszyscy; zapis administrator. Automaty kampanii (osiągnięte minimum → 7 dni na zamówienia,
--   po terminie → „w realizacji”) przez funkcję odziez_automaty(kampania), która zwraca też liczbę opłaconych
--   zamówień (pasek „Stan zbiórki” dla klubowicza). Odwołanie kampanii ze zwrotem do portfela robi tylko administrator.
-- odziez_zamowienia: odczyt swoje albo administrator; dodanie tylko swojego (wyzwalacz: „opłacone” tylko przy portfelu);
--   zmiana i usunięcie administrator.
-- odziez_wyswietlenia: odczyt i dodanie swoje (znaczek „nowość”), administrator wszystko.
-- orders / order_items: odczyt swoje (e-mail konta) albo administrator; dodanie swoich (wyzwalacz: „opłacone” tylko przy
--   portfelu); zmiana i usunięcie administrator.
-- products: odczyt aktywnych wszyscy, wszystkich administrator; zapis administrator. Zdjęcie ze stanu po zakupie
--   portfelem – funkcja sklep_zdejmij_ze_stanu(zamówienie, rozmiary), raz na zamówienie.
-- Cofnięcie: supabase/rollback/20261203190000_rls_d5_odziez_sklep.sql

-- 1. Kampanie odzieży: automaty i licznik opłaconych.
create or replace function public.odziez_automaty(p_kampania_id uuid)
returns table (oplacone integer, status text, min_osiagniete_at timestamptz, koniec_zamowien_at timestamptz)
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_column
declare
  v_k public.odziez_kampanie%rowtype;
  v_oplacone integer;
begin
  if auth.uid() is null then
    return;
  end if;
  select * into v_k from public.odziez_kampanie k where k.id = p_kampania_id;
  if not found then
    return;
  end if;
  select count(*)::integer into v_oplacone from public.odziez_zamowienia z
   where z.kampania_id = p_kampania_id and z.status_platnosci = 'oplacone';

  if v_k.status = 'aktywny' and v_k.min_osiagniete_at is null and v_oplacone >= coalesce(nullif(v_k.min_osob, 0), 5) then
    update public.odziez_kampanie k
       set min_osiagniete_at = now(), koniec_zamowien_at = now() + interval '7 days'
     where k.id = p_kampania_id
    returning * into v_k;
  end if;

  if v_k.status = 'aktywny' and v_k.koniec_zamowien_at is not null and now() > v_k.koniec_zamowien_at then
    update public.odziez_kampanie k set status = 'w_realizacji' where k.id = p_kampania_id
    returning * into v_k;
  end if;

  return query select v_oplacone, v_k.status, v_k.min_osiagniete_at, v_k.koniec_zamowien_at;
end;
$$;
revoke all on function public.odziez_automaty(uuid) from public, anon;
grant execute on function public.odziez_automaty(uuid) to authenticated;

-- 2. Ochrona pól zamówień, których klubowicz nie ustawia sam (portfel pobiera dziś strona –
--    przeniesienie płatności portfelem na serwer w grupie „klienci”).
create or replace function public.odziez_zamowienia_ochrona()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  new.admin_odczytane := false;
  if coalesce(new.metoda_platnosci, '') <> 'wallet' then
    new.status_platnosci := 'oczekuje';
    new.oplacone_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_odziez_zamowienia_ochrona on public.odziez_zamowienia;
create trigger trg_odziez_zamowienia_ochrona
  before insert on public.odziez_zamowienia
  for each row execute function public.odziez_zamowienia_ochrona();

create or replace function public.orders_ochrona()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  new.admin_odczytane := false;
  if coalesce(new.payment_method, '') <> 'Portfel' then
    new.status := 'pending';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_orders_ochrona on public.orders;
create trigger trg_orders_ochrona
  before insert on public.orders
  for each row execute function public.orders_ochrona();

-- 3. Sklep: zdjęcie ze stanu po zakupie portfelem (raz na zamówienie).
alter table public.orders add column if not exists stan_zdjety_at timestamptz;

-- nowe stany rozmiarów nie mogą być większe od dotychczasowych (te same klucze, liczby ≤ stare)
create or replace function public.sklep_rozmiary_nie_wieksze(p_nowe jsonb, p_stare jsonb)
returns boolean
language plpgsql
immutable
set search_path to ''
as $$
declare
  r record;
begin
  if jsonb_typeof(p_nowe) = 'object' and jsonb_typeof(p_stare) = 'object' then
    for r in select key, value from jsonb_each(p_nowe) loop
      if not (p_stare ? r.key) or not public.sklep_rozmiary_nie_wieksze(r.value, p_stare -> r.key) then
        return false;
      end if;
    end loop;
    return true;
  elsif jsonb_typeof(p_nowe) = 'number' and jsonb_typeof(p_stare) = 'number' then
    return (p_nowe #>> '{}')::numeric <= (p_stare #>> '{}')::numeric and (p_nowe #>> '{}')::numeric >= 0;
  end if;
  return false;
end;
$$;

create or replace function public.sklep_zdejmij_ze_stanu(p_order_id uuid, p_rozmiary jsonb default null)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_o public.orders%rowtype;
  r record;
  v_nowe jsonb;
  v_stare jsonb;
begin
  select * into v_o from public.orders o where o.id = p_order_id for update;
  if not found
     or v_o.stan_zdjety_at is not null
     or v_o.payment_method <> 'Portfel'
     or v_o.status <> 'opłacone'
     or v_o.created_at < now() - interval '1 hour'
     or not (public.is_admin() or lower(trim(v_o.customer_email)) = lower(coalesce(auth.jwt() ->> 'email', '-'))) then
    return false;
  end if;

  for r in
    select i.product_id, sum(i.quantity)::integer as ilosc
      from public.order_items i
     where i.order_id = p_order_id and i.product_id is not null and i.quantity > 0
     group by i.product_id
  loop
    update public.products p
       set stock = greatest(0, coalesce(p.stock, 0) - r.ilosc), updated_at = now()
     where p.id = r.product_id;

    -- rozmiary wyliczone przez stronę – tylko gdy niczego nie zwiększają
    v_nowe := case when p_rozmiary is not null then p_rozmiary -> (r.product_id::text) end;
    if v_nowe is not null then
      begin
        select p.available_sizes::jsonb into v_stare from public.products p where p.id = r.product_id;
        if jsonb_typeof(v_nowe) = 'string' then
          v_nowe := (v_nowe #>> '{}')::jsonb;
        end if;
        if public.sklep_rozmiary_nie_wieksze(v_nowe, v_stare) then
          update public.products p set available_sizes = v_nowe::text where p.id = r.product_id;
        end if;
      exception when others then
        null; -- nieczytelne rozmiary – zostają bez zmian
      end;
    end if;
  end loop;

  update public.orders o set stan_zdjety_at = now() where o.id = p_order_id;
  return true;
end;
$$;
revoke all on function public.sklep_zdejmij_ze_stanu(uuid, jsonb) from public, anon;
grant execute on function public.sklep_zdejmij_ze_stanu(uuid, jsonb) to authenticated;

-- 4. odziez_kampanie
alter table public.odziez_kampanie enable row level security;
drop policy if exists "odziez_kampanie: odczyt dla wszystkich" on public.odziez_kampanie;
create policy "odziez_kampanie: odczyt dla wszystkich" on public.odziez_kampanie
  for select to anon, authenticated using (true);
drop policy if exists "odziez_kampanie: zapis tylko admin" on public.odziez_kampanie;
create policy "odziez_kampanie: zapis tylko admin" on public.odziez_kampanie
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 5. odziez_zamowienia
alter table public.odziez_zamowienia enable row level security;
drop policy if exists "odziez_zamowienia: odczyt swoich" on public.odziez_zamowienia;
create policy "odziez_zamowienia: odczyt swoich" on public.odziez_zamowienia
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));
drop policy if exists "odziez_zamowienia: dodanie swojego" on public.odziez_zamowienia;
create policy "odziez_zamowienia: dodanie swojego" on public.odziez_zamowienia
  for insert to authenticated
  with check (public.is_admin() or klient_id in (select public.moje_id_klienta()));
drop policy if exists "odziez_zamowienia: zmiana tylko admin" on public.odziez_zamowienia;
create policy "odziez_zamowienia: zmiana tylko admin" on public.odziez_zamowienia
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "odziez_zamowienia: usuniecie tylko admin" on public.odziez_zamowienia;
create policy "odziez_zamowienia: usuniecie tylko admin" on public.odziez_zamowienia
  for delete to authenticated using (public.is_admin());

-- 6. odziez_wyswietlenia
alter table public.odziez_wyswietlenia enable row level security;
drop policy if exists "odziez_wyswietlenia: odczyt swoich" on public.odziez_wyswietlenia;
create policy "odziez_wyswietlenia: odczyt swoich" on public.odziez_wyswietlenia
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));
drop policy if exists "odziez_wyswietlenia: dodanie swojego" on public.odziez_wyswietlenia;
create policy "odziez_wyswietlenia: dodanie swojego" on public.odziez_wyswietlenia
  for insert to authenticated
  with check (public.is_admin() or klient_id in (select public.moje_id_klienta()));
drop policy if exists "odziez_wyswietlenia: zmiana tylko admin" on public.odziez_wyswietlenia;
create policy "odziez_wyswietlenia: zmiana tylko admin" on public.odziez_wyswietlenia
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "odziez_wyswietlenia: usuniecie tylko admin" on public.odziez_wyswietlenia;
create policy "odziez_wyswietlenia: usuniecie tylko admin" on public.odziez_wyswietlenia
  for delete to authenticated using (public.is_admin());

-- 7. orders
alter table public.orders enable row level security;
drop policy if exists "Tworzenie zamówień" on public.orders;
drop policy if exists "orders: odczyt swoich" on public.orders;
create policy "orders: odczyt swoich" on public.orders
  for select to authenticated
  using (public.is_admin() or lower(trim(customer_email)) = lower(auth.jwt() ->> 'email'));
drop policy if exists "orders: dodanie swojego" on public.orders;
create policy "orders: dodanie swojego" on public.orders
  for insert to authenticated
  with check (public.is_admin() or lower(trim(customer_email)) = lower(auth.jwt() ->> 'email'));
drop policy if exists "orders: zmiana tylko admin" on public.orders;
create policy "orders: zmiana tylko admin" on public.orders
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "orders: usuniecie tylko admin" on public.orders;
create policy "orders: usuniecie tylko admin" on public.orders
  for delete to authenticated using (public.is_admin());

-- 8. order_items
alter table public.order_items enable row level security;
drop policy if exists "Dodawanie pozycji zamówienia" on public.order_items;
drop policy if exists "order_items: odczyt swoich" on public.order_items;
create policy "order_items: odczyt swoich" on public.order_items
  for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.orders o
     where o.id = order_items.order_id
       and lower(trim(o.customer_email)) = lower(auth.jwt() ->> 'email')));
drop policy if exists "order_items: dodanie do swojego" on public.order_items;
create policy "order_items: dodanie do swojego" on public.order_items
  for insert to authenticated
  with check (public.is_admin() or exists (
    select 1 from public.orders o
     where o.id = order_items.order_id
       and lower(trim(o.customer_email)) = lower(auth.jwt() ->> 'email')));
drop policy if exists "order_items: zmiana tylko admin" on public.order_items;
create policy "order_items: zmiana tylko admin" on public.order_items
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "order_items: usuniecie tylko admin" on public.order_items;
create policy "order_items: usuniecie tylko admin" on public.order_items
  for delete to authenticated using (public.is_admin());

-- 9. products (RLS już włączone, ale zasada „Zarządzanie produktami” pozwalała każdemu na wszystko)
alter table public.products enable row level security;
drop policy if exists "Publiczne przeglądanie aktywnych produktów" on public.products;
drop policy if exists "Zarządzanie produktami" on public.products;
drop policy if exists "products: odczyt aktywnych" on public.products;
create policy "products: odczyt aktywnych" on public.products
  for select to anon, authenticated using (is_active = true or public.is_admin());
drop policy if exists "products: zapis tylko admin" on public.products;
create policy "products: zapis tylko admin" on public.products
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
