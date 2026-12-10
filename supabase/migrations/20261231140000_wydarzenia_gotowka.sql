-- Wydarzenia: zapis z płatnością gotówką (3 dni na wpłatę, potwierdza administrator), 10.12.2026
--
-- Przed zmianą klubowicz mógł zapisać się sam tylko z płatnością online (Autopay); wpłaty gotówką administrator
-- zaznaczał ręcznie zmianą statusu (bez wpisu w transakcjach i bez wiadomości dla klubowicza).
--
-- Po zmianie (krok 5b przebudowy Wydarzeń, decyzja właściciela z 10.12.2026):
--  * wydarzenie_zapisz_sie_gotowka(wydarzenie, 'zadatek'|'calosc') – zapis jak online (cena dnia, rabat, miejsce
--    z puli), ale miejsce trzymane 3 dni na wpłatę gotówką w klubie; klubowicz dostaje na czacie kwotę i termin;
--    rezerwację online można zamienić na gotówkę (termin liczony od tej chwili), a ponowny wybór gotówki nie
--    przedłuża terminu; w czasie rezerwacji klubowicz może nadal zapłacić online,
--  * wydarzenie_gotowka_wplata(uczestnik, kwota) – administrator potwierdza wpłatę gotówką (zadatek albo pozostała
--    kwota do całości): kwota wpłacona i status, koniec rezerwacji, zużycie rabatu jednorazowego, wpis w transakcjach
--    („… - Gotówka”), wiadomość na czacie,
--  * bez wpłaty w 3 dni zapis przepada (wydarzenia_rezerwacje_wygas, co 5 minut): miejsce wraca do puli,
--    a klubowicz dostaje wiadomość na czacie,
--  * zadeklarowana kwota gotówki zapisywana w wydarzenia_uczestnicy.gotowka_kwota (widzi ją administrator),
--  * lista uczestników dla klubowicza: przy własnym wpisie także źródło zapisu i zadeklarowana kwota gotówki.
-- Cofnięcie: supabase/rollback/20261231140000_wydarzenia_gotowka.sql

-- 1. Zadeklarowana kwota gotówki
alter table public.wydarzenia_uczestnicy add column if not exists gotowka_kwota numeric(10, 2);

-- 2. Wygasanie rezerwacji bez wpłaty – miejsce wraca do puli; przy gotówce wiadomość dla klubowicza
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
    returning x.pula_id, x.klient_id, x.zrodlo, x.wydarzenie_id
  ), zwrot as (
    update public.wydarzenia_progi_cenowe p
       set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
      from (select pula_id, count(*)::integer as n from stare where pula_id is not null group by pula_id) s
     where p.id = s.pula_id
    returning p.id
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, s.klient_id, null,
           '⌛ Minął termin wpłaty gotówką za „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenie')
             || '” – zapis wygasł, a miejsce wróciło do puli. Możesz zapisać się ponownie (obowiązuje cena z dnia nowego zapisu).',
           false, false, '{}'::jsonb
      from stare s join public.wydarzenia e on e.id = s.wydarzenie_id
     where s.zrodlo = 'gotowka' and s.klient_id is not null
    returning 1
  )
  select count(*)::integer into v_liczba from stare;
  return v_liczba;
end;
$$;
revoke all on function public.wydarzenia_rezerwacje_wygas() from public, anon, authenticated;

-- 3. Zapis klubowicza z płatnością gotówką: miejsce trzymane 3 dni
create or replace function public.wydarzenie_zapisz_sie_gotowka(p_wydarzenie_id bigint, p_rodzaj text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  u record;
  v_kwota numeric;
  v_do timestamptz;
  v_zmiana boolean;
begin
  -- zapis jak online (cena dnia, rabat z profilu, miejsce z bieżącej puli, kontrola zapisów i miejsc)
  r := public.wydarzenie_zapisz_sie(p_wydarzenie_id, p_rodzaj);
  if not coalesce((r ->> 'ok')::boolean, false) then
    return r;
  end if;
  v_kwota := (r ->> 'kwota')::numeric;

  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = (r ->> 'uczestnik_id')::bigint
     for update of x;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie udało się zapisać – odśwież stronę.');
  end if;

  v_zmiana := u.zrodlo is distinct from 'gotowka' or u.gotowka_kwota is distinct from v_kwota;
  if u.rezerwacja_do is not null then
    -- rezerwacja: online → gotówka (3 dni od teraz); ponowny wybór gotówki nie przedłuża terminu
    v_do := case when u.zrodlo = 'gotowka' then u.rezerwacja_do else now() + interval '3 days' end;
    update public.wydarzenia_uczestnicy x
       set rezerwacja_do = v_do, zrodlo = 'gotowka', gotowka_kwota = v_kwota
     where x.id = u.id;
  else
    -- dopisany przez administratora (bez rezerwacji) – bez terminu, tylko zadeklarowana kwota
    v_do := null;
    update public.wydarzenia_uczestnicy x set gotowka_kwota = v_kwota where x.id = u.id;
  end if;

  if v_zmiana and u.klient_id is not null then
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, u.klient_id, null,
            '💵 Zapis na „' || coalesce(nullif(trim(u.tytul), ''), 'wydarzenie') || '”: zapłać gotówką w klubie '
              || to_char(v_kwota, 'FM999990.00') || ' zł ('
              || case when r ->> 'rodzaj' = 'zadatek' then 'zadatek' else 'całość' end || ')'
              || case when v_do is not null
                      then ' do ' || to_char(v_do at time zone 'Europe/Warsaw', 'DD.MM.YYYY, HH24:MI')
                           || '. Bez wpłaty w tym terminie miejsce wróci do puli'
                      else '' end
              || '. Możesz też zapłacić online w zakładce Wydarzenia.',
            false, false, '{}'::jsonb);
  end if;

  return r || jsonb_build_object('rezerwacja_do', v_do, 'sposob', 'gotowka', 'tytul', u.tytul,
                                 'imie', u.imie, 'nazwisko', u.nazwisko, 'nowy', v_zmiana);
end;
$$;
revoke all on function public.wydarzenie_zapisz_sie_gotowka(bigint, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapisz_sie_gotowka(bigint, text) to authenticated;

-- 4. Potwierdzenie wpłaty gotówką przez administratora (zadatek albo pozostała kwota do całości)
create or replace function public.wydarzenie_gotowka_wplata(p_uczestnik_id bigint, p_kwota numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  v_reszta numeric;
  v_kwota numeric := round(coalesce(p_kwota, 0), 2);
  v_zadatek boolean;
  wynik jsonb;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Wpłatę gotówką potwierdza tylko administrator.');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     for update of x;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono zapisu – odśwież stronę.');
  end if;
  if u.cena is null then
    return jsonb_build_object('ok', false, 'powod', 'Ta osoba nie ma ceny – zmień status ręcznie.');
  end if;
  v_reszta := round(u.cena - u.wplacono, 2);
  if v_reszta <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Ten zapis jest już opłacony.');
  end if;
  v_zadatek := u.wplacono = 0 and coalesce(u.zadatek, 0) > 0 and u.zadatek < u.cena and v_kwota = round(u.zadatek, 2);
  if not v_zadatek and v_kwota <> v_reszta then
    return jsonb_build_object('ok', false, 'powod', 'Kwota nie zgadza się (do zapłaty ' || to_char(v_reszta, 'FM999990.00') || ' zł'
                              || case when u.wplacono = 0 and coalesce(u.zadatek, 0) > 0 and u.zadatek < u.cena
                                      then ' albo zadatek ' || to_char(u.zadatek, 'FM999990.00') || ' zł' else '' end || ').');
  end if;

  wynik := public.wydarzenie_wplata_zaksieguj(u.id, v_kwota, 'gotowka');

  if u.klient_id is not null then
    insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_portfel)
    values (u.klient_id, 'wydarzenie_gotowka', v_kwota,
            'Wpłata za wydarzenie: ' || coalesce(u.tytul, '') || ' – '
              || case when v_zadatek then 'zadatek' when u.wplacono > 0 then 'reszta' else 'całość' end
              || ' (' || to_char(v_kwota, 'FM999999990.00') || ' PLN) - Gotówka',
            0);
  end if;
  return wynik;
end;
$$;
revoke all on function public.wydarzenie_gotowka_wplata(bigint, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_gotowka_wplata(bigint, numeric) to authenticated;

-- 5. Lista do wyświetlenia: jak dotąd, a przy własnym wpisie także źródło zapisu i zadeklarowana kwota gotówki
drop function if exists public.wydarzenia_lista_uczestnikow();
create function public.wydarzenia_lista_uczestnikow()
returns table (wydarzenie_id bigint, id bigint, kolejnosc integer, imie text, nazwisko text, to_ja boolean,
               status_platnosci text, rezerwacja_do timestamptz, cena numeric, zadatek numeric, wplacono numeric,
               zrodlo text, gotowka_kwota numeric)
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
         case when v.moj then v.wplacono end,
         case when v.moj then v.zrodlo end,
         case when v.moj then v.gotowka_kwota end
    from widoczni v
   order by v.wydarzenie_id, v.kolejnosc, v.id;
$$;
revoke all on function public.wydarzenia_lista_uczestnikow() from public, anon, authenticated;
grant execute on function public.wydarzenia_lista_uczestnikow() to authenticated;
