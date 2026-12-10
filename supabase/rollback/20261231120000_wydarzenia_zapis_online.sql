-- Cofnięcie migracji 20261231120000_wydarzenia_zapis_online.sql (zapis online na wydarzenia)
-- Uwaga: usuwa rezerwacje w toku (zapisy online bez wpłaty) – miejsca wracają do pul; opłacone zapisy zostają na liście.

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('wydarzenia-rezerwacje-wygas') where exists (select 1 from cron.job where jobname = 'wydarzenia-rezerwacje-wygas');
  end if;
end;
$cron$;

-- rezerwacje bez wpłaty – miejsce wraca do puli, wpis znika
with stare as (
  delete from public.wydarzenia_uczestnicy x
   where x.rezerwacja_do is not null and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
  returning x.pula_id
)
update public.wydarzenia_progi_cenowe p
   set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
  from (select pula_id, count(*)::integer as n from stare where pula_id is not null group by pula_id) s
 where p.id = s.pula_id;

drop function if exists public.wydarzenie_zapis_rozlicz(text);
drop function if exists public.wydarzenie_wplata_zaksieguj(bigint, numeric, text);
drop function if exists public.wydarzenie_platnosc_przygotuj(bigint, text, numeric);
drop function if exists public.wydarzenie_rezerwacja_anuluj(bigint);
drop function if exists public.wydarzenie_zapisz_sie(bigint, text);
drop function if exists public.wydarzenia_rezerwacje_wygas();
drop function if exists public.wydarzenie_progi_zapisz(bigint, jsonb);
drop function if exists public.wydarzenie_uczestnicy_zapisz(bigint, jsonb, jsonb);
drop function if exists public.wydarzenia_lista_uczestnikow();

-- poprzednie wersje funkcji (z migracji 20261231100000_wydarzenia_uczestnicy.sql)
create or replace function public.wydarzenia_uczestnicy_daty()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' and new.zrodlo = 'przeniesione' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status_platnosci is not distinct from old.status_platnosci then
    return new;
  end if;
  if new.status_platnosci = 'nieoplacone' then
    new.zadatek_data := null;
    new.calosc_data := null;
  elsif new.status_platnosci = 'zadatek' then
    new.zadatek_data := coalesce(new.zadatek_data, now());
    new.calosc_data := null;
  else
    new.zadatek_data := coalesce(new.zadatek_data, now());
    new.calosc_data := coalesce(new.calosc_data, now());
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_uczestnicy_daty() from public, anon, authenticated;

create or replace function public.wydarzenia_lista_uczestnikow()
returns table (wydarzenie_id bigint, id bigint, kolejnosc integer, imie text, nazwisko text, to_ja boolean, status_platnosci text)
language sql
stable
security definer
set search_path = ''
as $$
  with ja as (
    select array(select public.moje_id_klienta()) as ids,
           lower(trim(coalesce(auth.jwt() ->> 'email', ''))) as email
  ), u as (
    select x.*,
           coalesce(x.klient_id = any (ja.ids), false)
             or (ja.email <> '' and lower(trim(coalesce(x.email, ''))) = ja.email) as moj
      from public.wydarzenia_uczestnicy x, ja
  ), zapisany as (
    select distinct u.wydarzenie_id from u where u.moj
  )
  select u.wydarzenie_id, u.id, u.kolejnosc, u.imie,
         case when u.wydarzenie_id in (select z.wydarzenie_id from zapisany z) then u.nazwisko
              when u.nazwisko <> '' then left(u.nazwisko, 1) || '.'
              else '' end,
         u.moj,
         case when u.moj then u.status_platnosci end
    from u
   order by u.wydarzenie_id, u.kolejnosc, u.id;
$$;
revoke all on function public.wydarzenia_lista_uczestnikow() from public, anon, authenticated;
grant execute on function public.wydarzenia_lista_uczestnikow() to authenticated;

create or replace function public.wydarzenie_uczestnicy_zapisz(p_wydarzenie_id bigint, p_lista jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lista jsonb := coalesce(p_lista, '[]'::jsonb);
  v_el jsonb;
  v_i integer := 0;
  v_row bigint;
  v_klient bigint;
  v_status text;
begin
  if not public.is_admin() then
    raise exception 'Listę uczestników zmienia tylko administrator.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.wydarzenia w where w.id = p_wydarzenie_id) then
    raise exception 'Nie znaleziono wydarzenia.';
  end if;
  if jsonb_typeof(v_lista) <> 'array' then
    raise exception 'Nieprawidłowa lista uczestników.';
  end if;

  -- najpierw usunięci z listy (żeby ponowne dodanie tej samej osoby nie zderzyło się z jej starym wierszem)
  delete from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id
     and x.id not in (
       select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
        where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$'
     );

  for v_el in select e from jsonb_array_elements(v_lista) e loop
    continue when jsonb_typeof(v_el) <> 'object';
    v_i := v_i + 1;
    v_status := coalesce(nullif(v_el ->> 'status_platnosci', ''), 'nieoplacone');
    if v_status not in ('nieoplacone', 'zadatek', 'calosc') then
      v_status := 'nieoplacone';
    end if;
    v_klient := null;
    if coalesce(v_el ->> 'id', '') ~ '^\d{1,18}$' then
      select k.id into v_klient from public.klienci k where k.id = (v_el ->> 'id')::bigint;
    end if;

    v_row := null;
    if coalesce(v_el ->> 'rowId', '') ~ '^\d{1,18}$' then
      update public.wydarzenia_uczestnicy x
         set status_platnosci = v_status,
             kolejnosc = v_i,
             klient_id = coalesce(v_klient, x.klient_id),
             imie = coalesce(nullif(trim(v_el ->> 'imie'), ''), x.imie),
             nazwisko = coalesce(trim(v_el ->> 'nazwisko'), x.nazwisko),
             email = coalesce(nullif(trim(v_el ->> 'email'), ''), x.email)
       where x.id = (v_el ->> 'rowId')::bigint and x.wydarzenie_id = p_wydarzenie_id
      returning x.id into v_row;
    end if;

    if v_row is null then
      insert into public.wydarzenia_uczestnicy (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, kolejnosc, zrodlo)
      values (p_wydarzenie_id, v_klient, coalesce(trim(v_el ->> 'imie'), ''), coalesce(trim(v_el ->> 'nazwisko'), ''),
              nullif(trim(coalesce(v_el ->> 'email', '')), ''), v_status, v_i, 'admin');
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'liczba', v_i);
end;
$$;
revoke all on function public.wydarzenie_uczestnicy_zapisz(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.wydarzenie_uczestnicy_zapisz(bigint, jsonb) to authenticated;

drop index if exists public.wydarzenia_uczestnicy_rezerwacja_idx;
alter table public.wydarzenia_uczestnicy drop constraint if exists wydarzenia_uczestnicy_zrodlo_check;
update public.wydarzenia_uczestnicy set zrodlo = 'admin' where zrodlo in ('online', 'gotowka');
alter table public.wydarzenia_uczestnicy add constraint wydarzenia_uczestnicy_zrodlo_check
  check (zrodlo in ('przeniesione', 'admin'));
alter table public.wydarzenia_uczestnicy drop column if exists rabat_jednorazowy;
alter table public.wydarzenia_uczestnicy drop column if exists wplacono;
alter table public.wydarzenia_uczestnicy drop column if exists rezerwacja_do;
alter table public.wydarzenia_uczestnicy drop column if exists pula_id;
