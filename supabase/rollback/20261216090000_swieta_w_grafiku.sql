-- Cofnięcie: Święta w grafiku (20261216090000_swieta_w_grafiku.sql)
-- Przywraca wydarzenie_w_dniu i strażnika zapisów z 20261206090000 (tylko wydarzenia klubu), usuwa funkcje świąt i tabelę.

create or replace function public.wydarzenie_w_dniu(p_data date)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select trim(w.title)
    from public.wydarzenia_kilkudniowe w
   where coalesce(w.date_from, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     and p_data >= w.date_from::date
     and p_data <= case when coalesce(w.date_to, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                        then greatest(w.date_to::date, w.date_from::date) else w.date_from::date end
   order by w.id desc
   limit 1;
$$;
revoke all on function public.wydarzenie_w_dniu(date) from public, anon, authenticated;

create or replace function public.zapisy_straznik_wydarzen()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_d date;
  v_nazwa text;
begin
  v_d := public.zapisy_data_klucza(new.class_key, (now() at time zone 'Europe/Warsaw')::date);
  if v_d is null then
    return new;
  end if;
  v_nazwa := public.wydarzenie_w_dniu(v_d);
  if v_nazwa is null then
    return new;
  end if;
  raise exception 'W dniu % jest wydarzenie klubu „%” – zajęcia się nie odbywają.', to_char(v_d, 'DD.MM.YYYY'), v_nazwa
    using errcode = 'P0001';
end;
$$;
revoke all on function public.zapisy_straznik_wydarzen() from public, anon, authenticated;

drop function if exists public.swieto_dodaj(date, text);
drop function if exists public.swieto_ustaw(date, boolean);
drop function if exists public.dzien_swiateczny_odwolaj_zajecia(date, text);
drop function if exists public.swieta_w_zakresie(date, date);
drop function if exists public.swieto_w_dniu(date);
drop function if exists public.swieta_ustawowe(integer);
drop table if exists public.dni_swiateczne;
