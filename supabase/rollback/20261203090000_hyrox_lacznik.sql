-- Cofnięcie łącznika dla trenera AI (wszystkie łączniki przestają działać).
drop function if exists public.hyrox_lacznik_status(bigint);
drop table if exists public.hyrox_lacznik;
