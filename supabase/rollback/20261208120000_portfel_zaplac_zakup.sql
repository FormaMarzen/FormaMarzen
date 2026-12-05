-- Cofnięcie: supabase/migrations/20261208120000_portfel_zaplac_zakup.sql
-- Strona, gdy nie znajdzie funkcji, sama wraca do starego sposobu (stan portfela zapisywany z telefonu).
-- Kolumny portfel_pobrano_at zostają (puste nie przeszkadzają); usunięcie tylko w razie potrzeby:
--   alter table public.orders drop column if exists portfel_pobrano_at;
--   alter table public.odziez_zamowienia drop column if exists portfel_pobrano_at;
drop function if exists public.portfel_zaplac_zakup(text, text, bigint);
