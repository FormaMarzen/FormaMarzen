-- Cofnięcie 20261231250000_zakup_autopay_przygotuj.sql (strona bez funkcji wraca do startu płatności bez sprawdzenia kwoty).
drop function if exists public.zakup_autopay_przygotuj(text, text, bigint, numeric);
