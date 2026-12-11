-- Cofnięcie: Konto rodzinne – część 1 (zaproszenia). Usuwa funkcje; tabele zostają (powiązania i rejestr decyzji),
-- żeby nie stracić historii – usuń je ręcznie tylko, jeśli na pewno nie są potrzebne:
--   drop table public.konta_rodzinne; drop table public.konta_rodzinne_rejestr;
drop function if exists public.konto_rodzinne_admin_usun(bigint);
drop function if exists public.konto_rodzinne_admin(bigint);
drop function if exists public.konto_rodzinne_rejestr(bigint, bigint);
drop function if exists public.konto_rodzinne_moje();
drop function if exists public.konto_rodzinne_opis(public.konta_rodzinne, bigint);
drop function if exists public.konto_rodzinne_zakoncz(bigint);
drop function if exists public.konto_rodzinne_odpowiedz(bigint, boolean, boolean);
drop function if exists public.konto_rodzinne_popros(bigint);
drop function if exists public.konto_rodzinne_szukaj(text);
drop function if exists public.konto_rodzinne_wygas();
drop function if exists public.konto_rodzinne_zapisz_rejestr(public.konta_rodzinne, bigint, text, text, text, jsonb);
drop function if exists public.konto_rodzinne_sluzbowe(bigint);
drop function if exists public.konto_rodzinne_nazwa(bigint);
