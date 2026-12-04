-- Cofnięcie 20261204190000_dostepy_dodatkowe.sql (dane z kolumny przepadną).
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
                  'powodBlokady', k."powodBlokady"))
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

alter table public.klienci drop constraint if exists klienci_dostepy_dodatkowe_lista;
alter table public.klienci drop column if exists dostepy_dodatkowe;
