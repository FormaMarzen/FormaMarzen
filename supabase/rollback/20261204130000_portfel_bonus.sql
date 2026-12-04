-- Wycofanie: portfel własne środki + bonus.
-- UWAGA: usunięcie kolumny portfel_bonus kasuje informację, jaka część portfela była bonusem
-- (sama kwota w "Portfel"/portfel zostaje bez zmian).
drop trigger if exists klienci_portfel_synchronizuj_trg on public.klienci;
drop function if exists public.klienci_portfel_synchronizuj();
drop function if exists public.portfel_zmien_admin(bigint, numeric, text, text);
drop function if exists public.portfel_tekst(numeric);
drop function if exists public.portfel_liczba(text);
alter table public.klienci drop column if exists portfel_bonus;
