-- Cofnięcie migracji 20261213090000_urodziny_serwer
-- (wysłane wiadomości i wpisany rok ostatnie_zyczenia_rok zostają – to zwykłe dane)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('urodziny') where exists (select 1 from cron.job where jobname = 'urodziny');
  end if;
end $$;
drop function if exists public.urodziny_wyslij(timestamptz);
drop function if exists public.urodziny_do_wyslania(timestamptz);
