-- Cofnięcie: karta rozliczenia obozu (UWAGA: usuwa wpisane koszty, raporty kasy, paragony i księgę wpłat)
drop trigger if exists wydarzenia_ksiega_uczestnicy_trg on public.wydarzenia_uczestnicy;
drop trigger if exists wydarzenia_ksiega_rezygnacje_trg on public.wydarzenia_rezygnacje;
drop trigger if exists wydarzenia_ksiega_umowy_trg on public.wydarzenia_umowy;
drop function if exists public.wydarzenia_ksiega_uczestnicy();
drop function if exists public.wydarzenia_ksiega_rezygnacje();
drop function if exists public.wydarzenia_ksiega_umowy();
drop table if exists public.wydarzenia_rozliczenia;
drop table if exists public.wydarzenia_raporty_kasy;
drop table if exists public.wydarzenia_koszty;
drop table if exists public.wydarzenia_ksiega;
drop function if exists public.wydarzenia_ksiega_straznik();
