-- Dziennik zapisów (12.12.2026): wpisy z booking_logs czyta tylko administrator i trener.
-- Dotąd czytał je każdy zalogowany (także klubowicz – np. kto się zapisał, wypisał, kto ma blokadę).
-- Klubowicz potrzebuje z dziennika tylko dwóch rzeczy dla grafiku – dają je funkcje (bez treści wpisów):
--   grafik_przywrocone_klucze()          – klucze zajęć ręcznie przywróconych przez administratora,
--   zajecia_odwolanie_zablokowane(klucze) – czy zajęcia były już odwołane automatycznie albo przywrócone (tak / nie).
-- Dopisywanie wpisów – bez zmian (aplikacja zapisuje w dzienniku zdarzenia każdej roli).

create or replace function public.grafik_przywrocone_klucze()
returns setof text
language sql
stable
security definer
set search_path to ''
as $$
  with l as (
    select rule_applied, payload
    from public.booking_logs
    where action_type = 'CLASS_MANUAL_RESTORED'
    order by created_at desc
    limit 500
  )
  select distinct k from (
    select substr(rule_applied, length('auto_cancel_guard_') + 1) as k from l where rule_applied like 'auto\_cancel\_guard\_%'
    union all
    select jsonb_array_elements_text(payload -> 'variant_keys') from l where jsonb_typeof(payload -> 'variant_keys') = 'array'
    union all
    select payload ->> 'class_key' from l where payload ? 'class_key'
  ) x
  where k is not null and k <> '';
$$;

create or replace function public.zajecia_odwolanie_zablokowane(p_klucze text[])
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.booking_logs
    where action_type in ('CLASS_AUTO_CANCELLED', 'CLASS_AUTO_CANCELLED_ON_UNENROLL', 'CLASS_MANUAL_RESTORED')
      and rule_applied in (select 'auto_cancel_guard_' || k from unnest(coalesce(p_klucze, '{}'::text[])) as k)
  );
$$;

revoke all on function public.grafik_przywrocone_klucze() from public, anon;
revoke all on function public.zajecia_odwolanie_zablokowane(text[]) from public, anon;
grant execute on function public.grafik_przywrocone_klucze() to authenticated;
grant execute on function public.zajecia_odwolanie_zablokowane(text[]) to authenticated;

drop policy if exists "Odczyt logow dla autoryzowanych" on public.booking_logs;
drop policy if exists booking_logs_odczyt on public.booking_logs;
create policy booking_logs_odczyt on public.booking_logs
  for select to authenticated
  using ((select public.is_admin()) or (select public.is_trener()));
