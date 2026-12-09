-- Cofnięcie: supabase/migrations/20261220090000_umowy_koniec_bez_przedluzenia.sql
-- Wyłącza harmonogram i usuwa funkcję. Karnety już usunięte nie wracają same – historia zmian karnetów
-- (zakładka w profilu klienta) i wpisy „umowa_zakonczona” w transakcjach pokazują, co przywrócić ręcznie.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('umowy-koniec') where exists (select 1 from cron.job where jobname = 'umowy-koniec');
  end if;
end $$;

drop function if exists public.umowy_koniec_usun(boolean, date);
