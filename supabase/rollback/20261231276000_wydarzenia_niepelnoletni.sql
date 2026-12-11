-- Cofnięcie: luka 2 (osoba niepełnoletnia nie zapisuje się sama). Funkcje zapisu nie były zmieniane.
-- Tabela oświadczeń zostaje (nic jej nie używa po usunięciu wyzwalaczy); usuń ręcznie, jeśli trzeba.
drop trigger if exists wydarzenia_uczestnicy_pelnoletnosc on public.wydarzenia_uczestnicy;
drop trigger if exists wydarzenia_umowy_pelnoletnosc on public.wydarzenia_umowy;
drop function if exists public.wydarzenia_uczestnicy_pelnoletnosc();
drop function if exists public.wydarzenia_umowy_pelnoletnosc();
drop function if exists public.oswiadcz_pelnoletnosc();
drop function if exists public.wydarzenie_pelnoletnosc(bigint, bigint);
drop function if exists public.klient_data_urodzenia(bigint);
