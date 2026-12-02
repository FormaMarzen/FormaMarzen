-- Cofnięcie funkcji rejestracji. UWAGA: najpierw przywróć poprzednią wersję stron rejestracji (bez wywołań rpc),
-- inaczej sprawdzenie e-maila i kod polecający przestaną działać.
drop function if exists public.czy_konto_istnieje(text);
drop function if exists public.znajdz_ambasadora(text);
drop function if exists public.nagrodz_ambasadora(bigint);
