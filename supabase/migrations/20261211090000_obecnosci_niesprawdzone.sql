-- Obecności: lista zajęć z niesprawdzoną obecnością (05.12.2026)
--
-- Zasady (ustalone z właścicielem):
--  * „sprawdzona” = każda osoba z listy głównej (status 'zapisany') ma zaznaczone „obecny” albo „nieobecny”;
--  * okres: ostatnie 14 dni (domyślnie; 1–60), tylko zajęcia, które już się skończyły (czas Warszawy);
--  * zajęcia bez uczestników, odwołane i usunięte – pomijane;
--  * administrator widzi wszystkie zajęcia, trener – tylko te, które prowadzi (prowadzący z nadpisania zajęć, jeśli jest,
--    inaczej z grafiku / zajęć jednorazowych; porównanie z imieniem i nazwiskiem z tabeli trenerzy dla jego e-maila),
--    klubowicz i niezalogowany – odmowa.
-- Funkcja tylko czyta. Cofnięcie: supabase/rollback/20261211090000_obecnosci_niesprawdzone.sql

create or replace function public.obecnosci_niesprawdzone(p_dni integer default 14)
returns table (
  class_key text,
  zajecia_id text,
  data date,
  tytul text,
  start text,
  koniec text,
  trener text,
  zapisanych integer,
  oznaczonych integer
)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_admin boolean := public.is_admin();
  v_trener text;
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_teraz time := (now() at time zone 'Europe/Warsaw')::time;
  v_dni integer := least(greatest(coalesce(p_dni, 14), 1), 60);
begin
  if not v_admin then
    if not public.is_trener() then
      raise exception 'brak uprawnień' using errcode = '42501';
    end if;
    select lower(regexp_replace(trim(t.imie_nazwisko), '\s+', ' ', 'g')) into v_trener
      from public.trenerzy t
     where coalesce(t.email, '') <> '' and lower(trim(t.email)) = lower(auth.jwt() ->> 'email')
     limit 1;
    if coalesce(v_trener, '') = '' then
      return;
    end if;
  end if;

  return query
  with z as (
    select zz.class_key as k, zz.klient_id, coalesce(zz.obecny, false) or coalesce(zz.nieobecny, false) as oznaczony,
           substring(zz.class_key from '^(.*)_[^_]+$') as zid,
           public.karnet_data_zajec(zz.class_key, v_dzis) as d
      from public.zapisy_zajec zz
     where zz.status = 'zapisany'
  ), grupy as (
    select z.zid, z.d, min(z.k) as k,
           count(distinct z.klient_id)::integer as n,
           count(distinct z.klient_id) filter (where z.oznaczony)::integer as ozn,
           count(distinct z.klient_id) filter (where not z.oznaczony)::integer as nieozn
      from z
     where z.zid is not null and z.d between v_dzis - v_dni and v_dzis
     group by z.zid, z.d
  ), nadp as (
    select substring(n.class_key from '^(.*)_[^_]+$') as zid, public.karnet_data_zajec(n.class_key, v_dzis) as d, n.*
      from public.nadpisania_zajec n
  ), zaj as (
    select g.zid, g.d, g.k, g.n, g.ozn, g.nieozn,
           coalesce(gz.title, j.title) as tyt,
           coalesce(nullif(trim(nn.start), ''), gz.start, j.start_time) as st,
           coalesce(nullif(trim(nn."end"), ''), gz."end", j.end_time) as en,
           coalesce(nullif(trim(nn.trainer), ''), gz.trainer, j.trainer) as tr,
           coalesce(nn.is_odwolane, false) or coalesce(nn.is_usuniete, false)
             or coalesce(gz.is_odwolane, false) or coalesce(gz."is-usuniete", false) as odw,
           (gz.id is not null or j.id is not null) as istnieje
      from grupy g
      -- zamiana na liczbę tylko wewnątrz CASE: baza nie gwarantuje kolejności warunków w „and”, a klucze „j_…” nie są liczbą
      left join public.grafik_zajec gz on gz.id = (case when g.zid ~ '^[0-9]{1,18}$' then g.zid::bigint end)
      left join public.zajecia_jednorazowe j on j.id = (case when g.zid ~ '^j_[0-9]{1,18}$' then substring(g.zid from 3)::bigint end)
      left join lateral (
        select x.start, x."end", x.trainer, x.is_odwolane, x.is_usuniete
          from nadp x where x.zid = g.zid and x.d = g.d
         order by x.created_at desc limit 1
      ) nn on true
  )
  select zaj.k, zaj.zid, zaj.d, zaj.tyt, zaj.st, zaj.en, zaj.tr, zaj.n, zaj.ozn
    from zaj
   where zaj.istnieje and not zaj.odw and zaj.nieozn > 0
     and (zaj.d < v_dzis
          or (zaj.d = v_dzis
              and (case when coalesce(nullif(zaj.en, ''), zaj.st) ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]'
                        then substring(coalesce(nullif(zaj.en, ''), zaj.st) from '^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]')::time end) <= v_teraz))
     and (v_admin or lower(regexp_replace(trim(coalesce(zaj.tr, '')), '\s+', ' ', 'g')) = v_trener)
   order by zaj.d desc, zaj.st desc;
end;
$$;

revoke all on function public.obecnosci_niesprawdzone(integer) from public, anon;
grant execute on function public.obecnosci_niesprawdzone(integer) to authenticated;

comment on function public.obecnosci_niesprawdzone(integer) is
  'Zajęcia (ostatnie p_dni dni, domyślnie 14) z niesprawdzoną obecnością – admin: wszystkie, trener: swoje. Tylko odczyt.';
