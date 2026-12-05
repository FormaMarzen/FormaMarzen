-- Wycofanie etapu 3e2: usuwa funkcję przedłużenia karnetu / opłacenia raty z portfela.
-- Strona wtedy sama wraca do starej drogi (brak funkcji = PGRST202).
drop function if exists public.karnet_przedluz_portfelem(text, numeric, jsonb, jsonb, uuid);
