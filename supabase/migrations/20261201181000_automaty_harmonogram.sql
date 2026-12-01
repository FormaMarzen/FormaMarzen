-- Harmonogram automatów grafiku: co 5 minut baza wywołuje /api/automaty w aplikacji.
-- Wgrywać DOPIERO po opublikowaniu aplikacji z endpointem /api/automaty.
-- Klucz uruchamiania pobierany jest z sejfu (vault) – patrz 20261201180000_automaty_obserwacja.sql.
-- Cofnięcie: select cron.unschedule('automaty-grafiku');

create extension if not exists pg_net;

select cron.unschedule('automaty-grafiku') where exists (select 1 from cron.job where jobname = 'automaty-grafiku');

select cron.schedule(
  'automaty-grafiku',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://forma-marzen.vercel.app/api/automaty',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-automaty-token', (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
