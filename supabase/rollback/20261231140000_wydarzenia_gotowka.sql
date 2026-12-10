-- Cofnięcie migracji 20261231140000_wydarzenia_gotowka.sql (zapis z płatnością gotówką)
-- Uwaga: rezerwacje gotówkowe w toku zostają jako zwykłe rezerwacje i wygasną po terminie (bez wiadomości na czacie).

drop function if exists public.wydarzenie_zapisz_sie_gotowka(bigint, text);
drop function if exists public.wydarzenie_gotowka_wplata(bigint, numeric);

-- poprzednia wersja wygasania (z 20261231120000_wydarzenia_zapis_online.sql)
create or replace function public.wydarzenia_rezerwacje_wygas()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_liczba integer;
begin
  with stare as (
    delete from public.wydarzenia_uczestnicy x
     where x.rezerwacja_do is not null and x.rezerwacja_do < now()
       and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
    returning x.pula_id
  ), zwrot as (
    update public.wydarzenia_progi_cenowe p
       set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
      from (select pula_id, count(*)::integer as n from stare where pula_id is not null group by pula_id) s
     where p.id = s.pula_id
    returning p.id
  )
  select count(*)::integer into v_liczba from stare;
  return v_liczba;
end;
$$;
revoke all on function public.wydarzenia_rezerwacje_wygas() from public, anon, authenticated;

-- poprzednia wersja listy (z 20261231120000_wydarzenia_zapis_online.sql)
drop function if exists public.wydarzenia_lista_uczestnikow();
create function public.wydarzenia_lista_uczestnikow()
returns table (wydarzenie_id bigint, id bigint, kolejnosc integer, imie text, nazwisko text, to_ja boolean,
               status_platnosci text, rezerwacja_do timestamptz, cena numeric, zadatek numeric, wplacono numeric)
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
  ), widoczni as (
    select * from u where u.moj or u.rezerwacja_do is null or u.status_platnosci <> 'nieoplacone'
  ), zapisany as (
    select distinct v.wydarzenie_id from widoczni v where v.moj and v.rezerwacja_do is null
  )
  select v.wydarzenie_id, v.id, v.kolejnosc, v.imie,
         case when v.wydarzenie_id in (select z.wydarzenie_id from zapisany z) then v.nazwisko
              when v.nazwisko <> '' then left(v.nazwisko, 1) || '.'
              else '' end,
         v.moj,
         case when v.moj then v.status_platnosci end,
         case when v.moj then v.rezerwacja_do end,
         case when v.moj then v.cena end,
         case when v.moj then v.zadatek end,
         case when v.moj then v.wplacono end
    from widoczni v
   order by v.wydarzenie_id, v.kolejnosc, v.id;
$$;
revoke all on function public.wydarzenia_lista_uczestnikow() from public, anon, authenticated;
grant execute on function public.wydarzenia_lista_uczestnikow() to authenticated;

alter table public.wydarzenia_uczestnicy drop column if exists gotowka_kwota;
