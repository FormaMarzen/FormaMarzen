-- Cofnięcie: supabase/migrations/20261203190000_rls_d5_odziez_sklep.sql
-- Przywraca stan sprzed zmiany. Funkcje odziez_automaty i sklep_zdejmij_ze_stanu oraz kolumna orders.stan_zdjety_at
-- zostają – strona radzi sobie z nimi i bez nich.

drop policy if exists "odziez_kampanie: odczyt dla wszystkich" on public.odziez_kampanie;
drop policy if exists "odziez_kampanie: zapis tylko admin" on public.odziez_kampanie;
alter table public.odziez_kampanie disable row level security;

drop policy if exists "odziez_zamowienia: odczyt swoich" on public.odziez_zamowienia;
drop policy if exists "odziez_zamowienia: dodanie swojego" on public.odziez_zamowienia;
drop policy if exists "odziez_zamowienia: zmiana tylko admin" on public.odziez_zamowienia;
drop policy if exists "odziez_zamowienia: usuniecie tylko admin" on public.odziez_zamowienia;
alter table public.odziez_zamowienia disable row level security;
drop trigger if exists trg_odziez_zamowienia_ochrona on public.odziez_zamowienia;
drop function if exists public.odziez_zamowienia_ochrona();

drop policy if exists "odziez_wyswietlenia: odczyt swoich" on public.odziez_wyswietlenia;
drop policy if exists "odziez_wyswietlenia: dodanie swojego" on public.odziez_wyswietlenia;
drop policy if exists "odziez_wyswietlenia: zmiana tylko admin" on public.odziez_wyswietlenia;
drop policy if exists "odziez_wyswietlenia: usuniecie tylko admin" on public.odziez_wyswietlenia;
alter table public.odziez_wyswietlenia disable row level security;

drop policy if exists "orders: odczyt swoich" on public.orders;
drop policy if exists "orders: dodanie swojego" on public.orders;
drop policy if exists "orders: zmiana tylko admin" on public.orders;
drop policy if exists "orders: usuniecie tylko admin" on public.orders;
alter table public.orders disable row level security;
create policy "Tworzenie zamówień" on public.orders for insert to public with check (true);
drop trigger if exists trg_orders_ochrona on public.orders;
drop function if exists public.orders_ochrona();

drop policy if exists "order_items: odczyt swoich" on public.order_items;
drop policy if exists "order_items: dodanie do swojego" on public.order_items;
drop policy if exists "order_items: zmiana tylko admin" on public.order_items;
drop policy if exists "order_items: usuniecie tylko admin" on public.order_items;
alter table public.order_items disable row level security;
create policy "Dodawanie pozycji zamówienia" on public.order_items for insert to public with check (true);

drop policy if exists "products: odczyt aktywnych" on public.products;
drop policy if exists "products: zapis tylko admin" on public.products;
create policy "Publiczne przeglądanie aktywnych produktów" on public.products for select to public using (is_active = true);
create policy "Zarządzanie produktami" on public.products for all to public using (true) with check (true);
