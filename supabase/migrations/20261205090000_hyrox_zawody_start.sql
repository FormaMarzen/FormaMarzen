-- HYROX – automatyczna godzina startu z listy startowej (startlist.hyrox.com).
-- Lista pojawia się zwykle w poniedziałek w tygodniu zawodów. Harmonogram (pg_cron, co godzinę) wybiera zawody
-- z hyroxpoland.com od 8 dni przed startem do ostatniego dnia, każde najwyżej co 3 godziny, i prosi aplikację
-- o sprawdzenie listy (/api/hyrox/zawody/start, klucz harmonogramu z sejfu – jak automaty grafiku i Garmin).
-- Godziny wpisanej ręcznie automat nie zmienia (start_lista = null przy wpisanej godzinie).
--   start_lista         – start znaleziony na liście (grupa, dywizja, fala, godzina, dzień, numer, zawodnicy)
--   start_kandydaci     – kilka pasujących startów do wyboru przez admina
--   start_sprawdzono_at – kiedy ostatnio sprawdzono listę;  start_komunikat – wynik sprawdzenia
-- Cofnięcie: supabase/rollback/20261205090000_hyrox_zawody_start.sql

alter table public.hyrox_zawody
  add column if not exists start_lista jsonb,
  add column if not exists start_kandydaci jsonb,
  add column if not exists start_sprawdzono_at timestamptz,
  add column if not exists start_komunikat text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'hyrox_zawody_start_lista_obiekt') then
    alter table public.hyrox_zawody add constraint hyrox_zawody_start_lista_obiekt
      check (start_lista is null or jsonb_typeof(start_lista) = 'object');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'hyrox_zawody_start_kandydaci_lista') then
    alter table public.hyrox_zawody add constraint hyrox_zawody_start_kandydaci_lista
      check (start_kandydaci is null or jsonb_typeof(start_kandydaci) = 'array');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'hyrox_zawody_start_komunikat_dlugosc') then
    alter table public.hyrox_zawody add constraint hyrox_zawody_start_komunikat_dlugosc
      check (start_komunikat is null or length(start_komunikat) <= 500);
  end if;
end $$;

-- Zawody do sprawdzenia teraz (zawodnik z aktywnym dostępem HYROX).
create or replace function public.hyrox_zawody_start_do_sprawdzenia(p_teraz timestamptz default now())
returns table (id bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select z.id
    from public.hyrox_zawody z
    join public.hyrox_zawodnicy h on h.klient_id = z.klient_id and h.aktywny
   where z.zrodlo = 'hyroxpoland'
     and (z.godzina_startu is null or z.start_lista is not null)
     and (p_teraz at time zone 'Europe/Warsaw')::date between z.data_od - 8 and coalesce(z.data_do, z.data_od)
     and (z.start_sprawdzono_at is null or z.start_sprawdzono_at < p_teraz - interval '3 hours')
   order by z.data_od, z.id
   limit 20;
$$;
revoke all on function public.hyrox_zawody_start_do_sprawdzenia(timestamptz) from public, anon, authenticated;

create or replace function public.hyrox_zawody_start_planuj()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n integer := 0;
  tok text := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
begin
  if tok is null then
    return 0;
  end if;
  for r in select * from public.hyrox_zawody_start_do_sprawdzenia(now()) loop
    perform net.http_post(
      url := 'https://forma-marzen.vercel.app/api/hyrox/zawody/start',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', tok),
      body := jsonb_build_object('zawody_id', r.id),
      timeout_milliseconds := 60000
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.hyrox_zawody_start_planuj() from public, anon, authenticated;

select cron.unschedule('hyrox-zawody-start') where exists (select 1 from cron.job where jobname = 'hyrox-zawody-start');
select cron.schedule('hyrox-zawody-start', '41 * * * *', $$ select public.hyrox_zawody_start_planuj(); $$);
