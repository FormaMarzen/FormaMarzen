-- Cofnięcie: 20261231242000_wydarzenia_rezygnacja.sql
-- Usuwa funkcje rezygnacji; tabela wydarzenia_rezygnacje (historia i kwoty do zwrotu) zostaje.
-- Usuniętych uczestników nie przywraca.
drop function if exists public.wydarzenie_rezygnacja_zwrot_oznacz(bigint);
drop function if exists public.wydarzenie_rezygnacja(bigint, numeric);
