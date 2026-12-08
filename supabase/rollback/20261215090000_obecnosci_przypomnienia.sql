-- Cofnięcie migracji 20261215090000_obecnosci_przypomnienia
-- (wysłane wiadomości w czacie zostają – to zwykłe dane)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('obecnosci-przypomnienia') where exists (select 1 from cron.job where jobname = 'obecnosci-przypomnienia');
  end if;
end $$;
drop function if exists public.obecnosci_przypomnienia_wyslij(timestamptz);
drop function if exists public.obecnosci_przypomnienia_do_wyslania(timestamptz);
drop table if exists public.obecnosci_przypomnienia;
