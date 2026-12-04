-- Dostępy dodatkowe (np. „HYROX Kraków”): prawo zapisu na wybrane zajęcia do podanej daty,
-- oddzielone od karnetów – bez ceny, rabatu, ciągłości i bufora; zapis na takie zajęcia nie zabiera wejścia.
-- Element listy: {"id": "...", "nazwa": "HYROX Kraków", "zajecia": ["HYROX Kraków"], "waznyDo": "2027-05-09"}
-- Zapis nadal wymaga aktywnego karnetu (sprawdza aplikacja).

alter table public.klienci
  add column if not exists dostepy_dodatkowe jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'klienci_dostepy_dodatkowe_lista') then
    alter table public.klienci
      add constraint klienci_dostepy_dodatkowe_lista check (jsonb_typeof(dostepy_dodatkowe) = 'array');
  end if;
end $$;

-- Trener (lista uczestników, dopisywanie na zajęcia) widzi też dostępy dodatkowe – żeby nie zabrać wejścia.
create or replace function public.klienci_lista(p_ids bigint[] default null)
returns setof jsonb
language sql
stable
security definer
set search_path to ''
as $$
  with ja as (
    select public.is_admin() as admin,
           exists (select 1 from public.trenerzy t
                    where coalesce(t.email, '') <> ''
                      and lower(trim(t.email)) = lower(coalesce(auth.jwt() ->> 'email', ''))) as trener,
           array(select public.moje_id_klienta()) as moje
  ),
  sluzbowe as (
    select lower(trim(t.email)) as e from public.trenerzy t where coalesce(t.email, '') <> ''
    union select unnest(array['maciejklaput@gmail.com', 'maciejklaput@icloud.com'])
  )
  select case
           when ja.admin or k.id = any (ja.moje) then to_jsonb(k)
           else jsonb_strip_nulls(jsonb_build_object(
                  'id', k.id,
                  'Imię', k."Imię",
                  'Nazwisko', k."Nazwisko",
                  'avatarUrl', k."avatarUrl",
                  'last_seen', k.last_seen,
                  'Urodziny', public.klienci_urodziny_bez_roku(k."Urodziny"),
                  'E-mail', case when lower(trim(coalesce(k."E-mail", ''))) in (select e from sluzbowe) then k."E-mail" end))
                || case when ja.trener then jsonb_strip_nulls(jsonb_build_object(
                  'karnetyKlubowicza', k."karnetyKlubowicza",
                  'Portfel', k."Portfel",
                  'portfel', k.portfel,
                  'blokadaDo', k."blokadaDo",
                  'powodBlokady', k."powodBlokady",
                  'dostepy_dodatkowe', k.dostepy_dodatkowe))
                   else '{}'::jsonb end
         end
    from public.klienci k
   cross join ja
   where auth.uid() is not null
     and (p_ids is null or k.id = any (p_ids))
   order by k.id;
$$;
revoke all on function public.klienci_lista(bigint[]) from public, anon;
grant execute on function public.klienci_lista(bigint[]) to authenticated;
