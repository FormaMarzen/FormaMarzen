-- Grupa „klienci”, krok A: lista klubowiczów bez pełnych profili innych osób.
-- Strony (grafik, Moje zapisy, karnet, czat, Analiza formy) pobierały dotąd pełne profile wszystkich klubowiczów
-- (telefon, e-mail, portfel, karnety, historia zapisów…), choć na ekranie pokazują tylko imię, nazwisko i zdjęcie.
-- Funkcja klienci_lista(numery) zwraca:
--   administrator – pełne profile (jak dotąd);
--   własny profil – pełny;
--   inni – numer, imię, nazwisko, zdjęcie, „ostatnio online”, dzień i miesiąc urodzin (🎂 na liście zajęć, bez roku);
--          e-mail tylko kont administratora i trenerów (potrzebny do czatu z obsługą i przypomnień dla trenera);
--   trener dodatkowo widzi to, co pokazuje lista uczestników zajęć: karnety, portfel, blokada zapisów.
-- Tabela klienci zostaje na razie bez zmian (ochrona profili – krok D).
-- Baza wiedzy: podpisy autorów przepisów – funkcja klienci_autorzy_przepisow().
-- Cofnięcie: supabase/rollback/20261203220000_klienci_a_lista_publiczna.sql

create or replace function public.klienci_urodziny_bez_roku(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case
    when p ~ '^\s*[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}' then '0000-' || split_part(split_part(trim(p), ' ', 1), '-', 2) || '-' || split_part(split_part(trim(p), ' ', 1), '-', 3)
    when p ~ '^\s*[0-9]{1,2}[./][0-9]{1,2}' then substring(trim(p) from '^[0-9]{1,2}[./][0-9]{1,2}')
    else null
  end;
$$;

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

-- Baza wiedzy: imię i nazwisko autorów przepisów (przepis ma e-mail autora) – bez e-maili pozostałych klubowiczów.
create or replace function public.klienci_autorzy_przepisow()
returns table (mail text, id bigint, imie text, nazwisko text)
language sql
stable
security definer
set search_path to ''
as $$
  select lower(trim(k."E-mail")), k.id, k."Imię", k."Nazwisko"
    from public.klienci k
   where auth.uid() is not null
     and lower(trim(coalesce(k."E-mail", ''))) in (
           select lower(trim(p.autor_email)) from public.baza_przepisow p where coalesce(p.autor_email, '') <> '');
$$;
revoke all on function public.klienci_autorzy_przepisow() from public, anon;
grant execute on function public.klienci_autorzy_przepisow() to authenticated;
