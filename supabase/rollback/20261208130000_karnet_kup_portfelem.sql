-- Cofnięcie: supabase/migrations/20261208130000_karnet_kup_portfelem.sql
-- Strona, gdy nie znajdzie funkcji, sama wraca do starego sposobu (lista karnetów i portfel zapisywane z telefonu,
-- użycie kodu rabatowego zapisywane osobno funkcją uzyj_kodu_rabatowego).
drop function if exists public.karnet_kup_portfelem(text, numeric, jsonb, jsonb, uuid);
