-- Cofnięcie migracji 20261231160000_wydarzenia_zapis_kilku_osob.sql
-- Uwaga: dodatkowe osoby zapisane przez klubowiczów zostają na liście jako zwykli uczestnicy (bez konta);
-- kolumna platnik_id znika, więc wiadomości i wpisy w transakcjach za te osoby nie będą już trafiać do zapisującego.

drop function if exists public.wydarzenie_zapisz_osoby(bigint, text, jsonb, text);
drop function if exists public.wydarzenie_grupa_do_zaplaty(bigint, bigint, text);

-- poprzednia wersja: wydarzenie_platnosc_przygotuj (z 20261231120000_wydarzenia_zapis_online.sql)
create or replace function public.wydarzenie_platnosc_przygotuj(p_uczestnik_id bigint, p_rodzaj text, p_kwota numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u record;
  v_kwota numeric;
  v_rodzaj text := lower(trim(coalesce(p_rodzaj, '')));
begin
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id and x.klient_id in (select public.moje_id_klienta());
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono Twojego zapisu');
  end if;
  if u.cena is null then
    return jsonb_build_object('ok', false, 'powod', 'brak ceny – napisz do klubu');
  end if;
  if u.wplacono >= u.cena or u.status_platnosci = 'calosc' then
    return jsonb_build_object('ok', false, 'powod', 'wydarzenie jest już opłacone');
  end if;
  if u.rezerwacja_do is not null and u.rezerwacja_do < now() then
    return jsonb_build_object('ok', false, 'powod', 'rezerwacja miejsca minęła – zapisz się ponownie');
  end if;
  if v_rodzaj = 'zadatek' then
    if u.wplacono > 0 or coalesce(u.zadatek, 0) <= 0 then
      return jsonb_build_object('ok', false, 'powod', 'zadatek nie jest już do zapłaty');
    end if;
    v_kwota := least(u.zadatek, u.cena);
  elsif v_rodzaj = 'calosc' then
    v_kwota := u.cena - u.wplacono;
  else
    return jsonb_build_object('ok', false, 'powod', 'nieznany rodzaj wpłaty');
  end if;
  if round(coalesce(p_kwota, 0), 2) <> round(v_kwota, 2) then
    return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się (do zapłaty ' || to_char(v_kwota, 'FM999990.00') || ' zł)');
  end if;
  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'klient_id', u.klient_id,
                            'rodzaj', v_rodzaj, 'kwota', v_kwota, 'cena', u.cena, 'zadatek', u.zadatek,
                            'pula_id', u.pula_id, 'rabat_jednorazowy', u.rabat_jednorazowy, 'cena_opis', u.cena_opis,
                            'tytul', u.tytul);
end;
$$;
revoke all on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) to authenticated;

-- poprzednia wersja: wydarzenie_wplata_zaksieguj (z 20261231120000_wydarzenia_zapis_online.sql)
create or replace function public.wydarzenie_wplata_zaksieguj(p_uczestnik_id bigint, p_kwota numeric, p_sposob text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  w record;
  v_wplacono numeric;
  v_status text;
  v_reszta numeric;
  v_tresc text;
  v_termin text;
begin
  select * into u from public.wydarzenia_uczestnicy x where x.id = p_uczestnik_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono zapisu');
  end if;
  select e.id, e.tytul, e.reszta_do into w from public.wydarzenia e where e.id = u.wydarzenie_id;
  v_wplacono := round(u.wplacono + greatest(coalesce(p_kwota, 0), 0), 2);
  v_status := case when u.cena is not null and v_wplacono >= u.cena then 'calosc'
                   when v_wplacono > 0 and (u.zadatek is null or v_wplacono >= least(u.zadatek, coalesce(u.cena, u.zadatek))) then 'zadatek'
                   else u.status_platnosci end;
  update public.wydarzenia_uczestnicy x
     set wplacono = v_wplacono, status_platnosci = v_status, rezerwacja_do = null
   where x.id = u.id;

  -- rabat jednorazowy zużywa się przy pierwszej wpłacie
  if u.rabat_jednorazowy and u.wplacono = 0 and u.klient_id is not null then
    update public.klienci k
       set camp_discount_type = null, camp_discount_amount = null, camp_discount_unit = null, camp_discount_expiration = null
     where k.id = u.klient_id and coalesce(k.camp_discount_type, '') <> 'staly';
  end if;

  -- wiadomość na czacie dla klubowicza
  if u.klient_id is not null then
    v_reszta := greatest(coalesce(u.cena, v_wplacono) - v_wplacono, 0);
    v_termin := case when w.reszta_do ~ '^\d{4}-\d{2}-\d{2}'
                     then ' do ' || to_char(substring(w.reszta_do from 1 for 10)::date, 'DD.MM.YYYY') else '' end;
    v_tresc := '✅ Zapis na „' || coalesce(nullif(trim(w.tytul), ''), 'wydarzenie') || '” potwierdzony. Wpłacono '
               || to_char(greatest(coalesce(p_kwota, 0), 0), 'FM999990.00') || ' zł'
               || case when p_sposob = 'online' then ' (online)' when p_sposob = 'gotowka' then ' (gotówka)' else '' end
               || '. Cena: ' || to_char(coalesce(u.cena, v_wplacono), 'FM999990.00') || ' zł. '
               || case when v_reszta > 0 then 'Do dopłaty: ' || to_char(v_reszta, 'FM999990.00') || ' zł' || v_termin || '.'
                       else 'Całość opłacona – do zobaczenia!' end;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, u.klient_id, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'tytul', w.tytul,
                            'status', v_status, 'wplacono', v_wplacono, 'cena', u.cena, 'klient_id', u.klient_id);
end;
$$;
revoke all on function public.wydarzenie_wplata_zaksieguj(bigint, numeric, text) from public, anon, authenticated;

-- poprzednia wersja: wydarzenie_zapis_rozlicz (z 20261231150000_wydarzenia_pule_przenoszenie.sql)
create or replace function public.wydarzenie_zapis_rozlicz(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ap record;
  z jsonb;
  u record;
  v_id bigint;
  v_kwota numeric;
  v_wyd bigint;
  v_klient bigint;
  v_pula bigint;
  v_nadmiar boolean := false;
  v_odtworzono boolean := false;
  k record;
  wynik jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'powod', 'tylko serwer');
  end if;
  select * into ap from public.autopay_transakcje a where a.order_id = p_order_id order by a.id limit 1 for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie ma takiej płatności');
  end if;
  if ap.type <> 'wydarzenie_zapis' then
    return jsonb_build_object('ok', false, 'powod', 'inny rodzaj płatności');
  end if;
  if ap.status = 'success' or exists (select 1 from public.transakcje t where t.klient_id = ap.user_id
                                         and t.opis like '%Zamówienie: ' || p_order_id || ')%') then
    return jsonb_build_object('ok', true, 'juz_rozliczona', true);
  end if;
  z := ap.gateway_response -> 'metadata' -> 'zapis';
  v_kwota := round(abs(coalesce(ap.amount, 0)), 2);
  v_wyd := nullif(z ->> 'wydarzenie_id', '')::bigint;
  v_klient := coalesce(nullif(z ->> 'klient_id', '')::bigint, ap.user_id);
  if z is null or v_wyd is null then
    return jsonb_build_object('ok', false, 'powod', 'brak danych zapisu w płatności');
  end if;

  -- jedno wydarzenie naraz (jak przy zapisie)
  perform 1 from public.wydarzenia e where e.id = v_wyd for update;
  select * into u from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = v_wyd and x.klient_id = v_klient for update;
  if found then
    v_id := u.id;
  else
    -- rezerwacja zdążyła wygasnąć: zapis wraca z ceną z chwili zapisu; miejsce z puli, a gdy go brak – nadmiar
    v_pula := nullif(z ->> 'pula_id', '')::bigint;
    if v_pula is not null then
      update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
       where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
      v_nadmiar := not found;
      if v_nadmiar and public.wydarzenie_cena_dnia(v_wyd) ->> 'etap' = 'trwa' then
        -- pula z rezerwacji minęła, a jej miejsca przeszły dalej – miejsce z bieżącej puli
        v_pula := nullif(public.wydarzenie_cena_dnia(v_wyd) ->> 'pula_id', '')::bigint;
        update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
         where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
        v_nadmiar := not found;
      end if;
    end if;
    select kk."Imię" as imie, kk."Nazwisko" as nazwisko, kk."E-mail" as email into k from public.klienci kk where kk.id = v_klient;
    insert into public.wydarzenia_uczestnicy
      (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, cena, zadatek, cena_opis, zrodlo, kolejnosc,
       pula_id, rezerwacja_do, rabat_jednorazowy)
    values (v_wyd, v_klient, coalesce(trim(k.imie), ''), coalesce(trim(k.nazwisko), ''), nullif(trim(coalesce(k.email, '')), ''),
            'nieoplacone', nullif(z ->> 'cena', '')::numeric, nullif(z ->> 'zadatek', '')::numeric, z ->> 'cena_opis', 'online',
            coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = v_wyd), 0) + 1,
            case when v_nadmiar then null else v_pula end, null, coalesce((z ->> 'rabat_jednorazowy')::boolean, false))
    returning id into v_id;
    v_odtworzono := true;
  end if;

  wynik := public.wydarzenie_wplata_zaksieguj(v_id, v_kwota, 'online');

  insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
  values (ap.user_id, 'wydarzenie_autopay', v_kwota,
          'Wpłata za wydarzenie: ' || coalesce(wynik ->> 'tytul', '') || ' – '
            || case when (z ->> 'rodzaj') = 'zadatek' then 'zadatek' else 'całość' end
            || ' (Opłacono online Autopay: ' || to_char(v_kwota, 'FM999999990.00') || ' PLN, Zamówienie: ' || p_order_id || ')',
          v_kwota, 0, null, 0);

  update public.autopay_transakcje a set status = 'success' where a.id = ap.id;
  return wynik || jsonb_build_object('odtworzono', v_odtworzono, 'nadmiar', v_nadmiar, 'kwota', v_kwota);
end;
$$;
revoke all on function public.wydarzenie_zapis_rozlicz(text) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapis_rozlicz(text) to service_role;

-- poprzednia wersja: wydarzenie_gotowka_wplata (z 20261231140000_wydarzenia_gotowka.sql)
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

-- poprzednia wersja: wydarzenia_rezerwacje_wygas (z 20261231150000_wydarzenia_pule_przenoszenie.sql)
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
  -- niesprzedane miejsca pul po terminie (także te, które właśnie wróciły) – do następnej puli
  perform public.wydarzenia_pule_przenies();
  return v_liczba;
end;
$$;
revoke all on function public.wydarzenia_rezerwacje_wygas() from public, anon, authenticated;

-- poprzednia wersja: wydarzenie_rezerwacja_anuluj (z 20261231120000_wydarzenia_zapis_online.sql)
create or replace function public.wydarzenie_rezerwacja_anuluj(p_wydarzenie_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pula bigint;
  v_id bigint;
begin
  delete from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id
     and x.klient_id in (select public.moje_id_klienta())
     and x.rezerwacja_do is not null and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
  returning x.id, x.pula_id into v_id, v_pula;
  if v_id is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie masz rezerwacji do anulowania.');
  end if;
  if v_pula is not null then
    update public.wydarzenia_progi_cenowe p set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + 1 where p.id = v_pula;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.wydarzenie_rezerwacja_anuluj(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_rezerwacja_anuluj(bigint) to authenticated;

-- poprzednia wersja: wydarzenia_lista_uczestnikow (z 20261231140000_wydarzenia_gotowka.sql)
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

drop index if exists public.wydarzenia_uczestnicy_platnik_idx;
alter table public.wydarzenia_uczestnicy drop column if exists platnik_id;
