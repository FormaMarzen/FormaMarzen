-- COFNIĘCIE automatów (etap 1 – obserwacja). Nie wpływa na działanie aplikacji.
select cron.unschedule('automaty-grafiku') where exists (select 1 from cron.job where jobname = 'automaty-grafiku');
drop function if exists public.automaty_zapisz(text, text, jsonb, integer, text);
drop function if exists public.automaty_dane(text);
drop function if exists public.automaty_token_ok(text);
drop table if exists public.automaty_decyzje;
drop table if exists public.automaty_przebiegi;
delete from vault.secrets where name = 'automaty_token';
