-- Cofnięcie: supabase/migrations/20261206090000_wydarzenia_odwolanie_zajec.sql
drop trigger if exists zapisy_straznik_wydarzen_trg on public.zapisy_zajec;
drop function if exists public.zapisy_straznik_wydarzen();
drop function if exists public.wydarzenie_odwolaj_zajecia(bigint);
drop function if exists public.dostep_obejmuje_zajecia(bigint, text, date);
drop function if exists public.wydarzenie_w_dniu(date);
drop function if exists public.zapisy_data_klucza(text, date);
