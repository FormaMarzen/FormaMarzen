-- W3 (11.12.2026): plakietka statusu wpłaty u administratora (Oczekuje → Zadatek → Całość).
-- Dotąd kliknięcie od razu zmieniało status, a baza sama wpisywała kwotę – bez pytania, bez wiadomości dla klubowicza,
-- bez sprawdzenia umowy, a cofnięcie kasowało nawet wpłatę online.
-- Teraz: kliknięcie „w górę” to wpłata gotówką (wydarzenie_gotowka_wplata – bez zmian), a cofnięcie wpłaty robi
-- funkcja wydarzenie_wplata_cofnij: tylko administrator, tylko gdy osoba nie płaciła online (wpłatę online oddaje
-- się przez „Rezygnację”); klubowicz dostaje wiadomość, a w transakcjach zostaje zapis o cofniętej gotówce.
-- Cofnięcie: supabase/rollback/20261231260000_wydarzenia_wplata_cofnij.sql

-- 1. Ile z wpłaty przyszło online (zmienia ją tylko baza)
alter table public.wydarzenia_uczestnicy add column if not exists wplacono_online numeric not null default 0;

-- dotychczasowe wpłaty online: zapis online albo osoba z udaną płatnością online (część niezapłacona gotówką)
update public.wydarzenia_uczestnicy x
   set wplacono_online = round(x.wplacono - x.wplacono_gotowka, 2)
 where x.wplacono > x.wplacono_gotowka
   and x.wplacono_online = 0
   and (x.zrodlo = 'online'
        or exists (select 1
                     from public.autopay_transakcje a
                     cross join lateral jsonb_array_elements(
                       case when jsonb_typeof(a.gateway_response -> 'metadata' -> 'zapis' -> 'osoby') = 'array'
                            then a.gateway_response -> 'metadata' -> 'zapis' -> 'osoby'
                            else jsonb_build_array(coalesce(a.gateway_response -> 'metadata' -> 'zapis', '{}'::jsonb)) end) o
                    where a.type = 'wydarzenie_zapis' and a.status = 'success'
                      and o ->> 'uczestnik_id' = x.id::text));

-- 2. Księgowanie wpłaty – jak w 20261231256000_wydarzenia_nadplata.sql, plus licznik wpłat online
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
  v_odbiorca bigint;
  v_nadplata numeric;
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
  -- W1: wpłata ponad cenę (np. dwie płatności online naraz) – nadpłata do zwrotu przez klub
  v_nadplata := case when u.cena is not null then round(greatest(v_wplacono - u.cena, 0), 2) else 0 end;
  update public.wydarzenia_uczestnicy x
     set wplacono = v_wplacono, status_platnosci = v_status, rezerwacja_do = null, nadplata = v_nadplata,
         wplacono_gotowka = round(x.wplacono_gotowka + case when p_sposob = 'gotowka' then greatest(coalesce(p_kwota, 0), 0) else 0 end, 2),
         wplacono_online = round(x.wplacono_online + case when p_sposob = 'online' then greatest(coalesce(p_kwota, 0), 0) else 0 end, 2)
   where x.id = u.id;

  -- rabat jednorazowy zużywa się przy pierwszej wpłacie (tylko zapisujący – dodatkowe osoby nie mają rabatu)
  if u.rabat_jednorazowy and u.wplacono = 0 and u.klient_id is not null then
    update public.klienci k
       set camp_discount_type = null, camp_discount_amount = null, camp_discount_unit = null, camp_discount_expiration = null
     where k.id = u.klient_id and coalesce(k.camp_discount_type, '') <> 'staly';
  end if;

  -- wiadomość na czacie: dla uczestnika, a za dodatkową osobę – dla zapisującego
  v_odbiorca := coalesce(u.klient_id, u.platnik_id);
  if v_odbiorca is not null then
    v_reszta := greatest(coalesce(u.cena, v_wplacono) - v_wplacono, 0);
    v_termin := case when w.reszta_do ~ '^\d{4}-\d{2}-\d{2}'
                     then ' do ' || to_char(substring(w.reszta_do from 1 for 10)::date, 'DD.MM.YYYY') else '' end;
    v_tresc := '✅ Zapis '
               || case when u.klient_id is null then '„' || trim(u.imie || ' ' || u.nazwisko) || '” ' else '' end
               || 'na „' || coalesce(nullif(trim(w.tytul), ''), 'wydarzenie') || '” potwierdzony. Wpłacono '
               || to_char(greatest(coalesce(p_kwota, 0), 0), 'FM999990.00') || ' zł'
               || case when p_sposob = 'online' then ' (online)' when p_sposob = 'gotowka' then ' (gotówka)' else '' end
               || '. Cena: ' || to_char(coalesce(u.cena, v_wplacono), 'FM999990.00') || ' zł'
               || case when u.koszulka_cena is not null
                       then ' (w tym koszulka ' || coalesce(u.koszulka_rozmiar, '') || ' – ' || to_char(u.koszulka_cena, 'FM999990.00') || ' zł)'
                       else '' end || '. '
               || case when v_reszta > 0 then 'Do dopłaty: ' || to_char(v_reszta, 'FM999990.00') || ' zł' || v_termin || '.'
                       else 'Całość opłacona – do zobaczenia!' end
               || case when v_nadplata > 0 and v_nadplata > coalesce(u.nadplata, 0)
                       then ' Nadpłata: ' || to_char(v_nadplata, 'FM999990.00') || ' zł – klub ją zwróci.' else '' end;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_odbiorca, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  if u.klient_id is null and u.platnik_id is not null then
    perform public.wydarzenie_umowa_dodatkowej_utworz(u.id);
  end if;

  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'tytul', w.tytul,
                            'status', v_status, 'wplacono', v_wplacono, 'cena', u.cena, 'klient_id', u.klient_id,
                            'nadplata', v_nadplata);
end;
$$;
revoke all on function public.wydarzenie_wplata_zaksieguj(bigint, numeric, text) from public, anon, authenticated;

-- 3. Administrator: cofnięcie wpłaty (pomyłka przy gotówce albo przy ręcznym statusie)
create or replace function public.wydarzenie_wplata_cofnij(p_uczestnik_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  v_online numeric;
  v_gotowka numeric;
  v_odbiorca bigint;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Wpłatę cofa tylko administrator.');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     for update of x;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono zapisu – odśwież stronę.');
  end if;
  v_online := round(least(greatest(u.wplacono_online, 0), greatest(u.wplacono, 0)), 2);
  if v_online > 0 then
    return jsonb_build_object('ok', false, 'online', v_online, 'powod',
      'Ta osoba zapłaciła online ' || to_char(v_online, 'FM999990.00') || ' zł – takiej wpłaty nie da się cofnąć. '
      || 'Jeśli trzeba oddać pieniądze, użyj przycisku „Rezygnacja”.');
  end if;
  if u.wplacono <= 0 and u.status_platnosci = 'nieoplacone' then
    return jsonb_build_object('ok', false, 'powod', 'Ten zapis nie ma wpłaty do cofnięcia.');
  end if;
  v_gotowka := round(least(greatest(u.wplacono_gotowka, 0), greatest(u.wplacono, 0)), 2);

  update public.wydarzenia_uczestnicy x
     set status_platnosci = 'nieoplacone', wplacono = 0, wplacono_gotowka = 0, wplacono_online = 0, nadplata = 0
   where x.id = u.id;

  v_odbiorca := coalesce(u.klient_id, u.platnik_id);
  if v_odbiorca is not null then
    if v_gotowka > 0 then
      insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_portfel)
      values (v_odbiorca, 'wydarzenie_gotowka', -v_gotowka,
              'Cofnięcie wpłaty za wydarzenie: ' || coalesce(u.tytul, '')
                || case when u.klient_id is null then ' za ' || trim(u.imie || ' ' || u.nazwisko) else '' end
                || ' (' || to_char(v_gotowka, 'FM999999990.00') || ' PLN) - Gotówka',
              0);
    end if;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_odbiorca, null,
            '↩️ Klub cofnął wpłatę'
              || case when u.wplacono > 0 then ' ' || to_char(u.wplacono, 'FM999990.00') || ' zł' else '' end
              || ' za „' || coalesce(nullif(trim(u.tytul), ''), 'wydarzenie') || '”'
              || case when u.klient_id is null then ' (osoba „' || trim(u.imie || ' ' || u.nazwisko) || '”)' else '' end
              || '. Zapis czeka na płatność – w razie pytań napisz do klubu.',
            false, false, '{}'::jsonb);
  end if;

  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'cofnieto', greatest(u.wplacono, 0), 'gotowka', v_gotowka);
end;
$$;
revoke all on function public.wydarzenie_wplata_cofnij(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_wplata_cofnij(bigint) to authenticated;
