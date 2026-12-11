-- Cofnięcie 20261231246000_wydarzenia_strefa_prywatnosc.sql: odczyt wszystkich kolumn wydarzeń jak dawniej
-- (po cofnięciu poufne kolumny znów może odczytać każdy zalogowany).
revoke select on table public.wydarzenia from authenticated;
grant select on table public.wydarzenia to authenticated;
drop function if exists public.wydarzenie_koszulka_status(bigint, text, text, text);
drop function if exists public.wydarzenia_strefa();
