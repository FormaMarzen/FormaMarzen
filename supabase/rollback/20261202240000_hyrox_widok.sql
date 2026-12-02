-- Cofnięcie zapamiętanego okresu HYROX (najpierw przywróć poprzednią wersję zakładki).
drop function if exists public.hyrox_ustaw_widok(bigint, text, text);
alter table public.hyrox_zawodnicy drop constraint if exists hyrox_zawodnicy_widok_check;
alter table public.hyrox_zawodnicy drop column if exists widok_admin;
alter table public.hyrox_zawodnicy drop column if exists widok_zawodnik;
