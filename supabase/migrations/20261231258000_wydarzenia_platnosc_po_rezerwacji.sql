-- W2 (11.12.2026): rezerwacja wygasa w trakcie płatności, spóźniona płatność po rezygnacji.
-- 1. wydarzenia_rezerwacje_wygas: zapis z płatnością online rozpoczętą i jeszcze nierozliczoną nie wygasa –
--    rezerwacja trwa do 30 minut od startu płatności (podpisana umowa i miejsce zostają, bank zdąży potwierdzić).
-- 2. wydarzenie_zapis_rozlicz (wpłata z banku):
--    a) gdy administrator przyjął rezygnację tej osoby po starcie płatności – osoba NIE wraca na listę; wpłata trafia
--       do listy rezygnacji jako kwota do zwrotu, płacący dostaje wiadomość, administrator – powiadomienie;
--    b) gdy zapis i tak wygasł (płatność dłuższa niż 30 minut) – odtworzony zapis odzyskuje podpisaną umowę.
-- Cofnięcie: supabase/rollback/20261231258000_wydarzenia_platnosc_po_rezerwacji.sql

-- 1. Wygasanie rezerwacji – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus płatność w toku
create or replace function public.wydarzenia_rezerwacje_wygas()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_liczba integer;
begin
  -- W2 (11.12.2026): zapis z płatnością online rozpoczętą i jeszcze nierozliczoną – rezerwacja trwa do 30 minut
  -- od startu płatności (bank zdąży potwierdzić wpłatę, umowa i miejsce zostają)
  update public.wydarzenia_uczestnicy x
     set rezerwacja_do = p.do_kiedy
    from (select (o ->> 'uczestnik_id')::bigint as uczestnik_id, max(a.created_at) + interval '30 minutes' as do_kiedy
            from public.autopay_transakcje a
           cross join lateral jsonb_array_elements(
                   case when jsonb_typeof(a.gateway_response -> 'metadata' -> 'zapis' -> 'osoby') = 'array'
                        then a.gateway_response -> 'metadata' -> 'zapis' -> 'osoby'
                        else jsonb_build_array(coalesce(a.gateway_response -> 'metadata' -> 'zapis', '{}'::jsonb)) end) o
           where a.type = 'wydarzenie_zapis' and a.status = 'pending'
             and a.created_at > now() - interval '30 minutes'
             and (o ->> 'uczestnik_id') ~ '^[0-9]+$'
           group by 1) p
   where x.id = p.uczestnik_id
     and x.rezerwacja_do is not null and x.rezerwacja_do < p.do_kiedy
     and x.status_platnosci = 'nieoplacone' and x.wplacono = 0 and x.zrodlo = 'online';

  with stare as (
    delete from public.wydarzenia_uczestnicy x
     where x.rezerwacja_do is not null and x.rezerwacja_do < now()
       and x.status_platnosci = 'nieoplacone' and x.wplacono = 0
    returning x.pula_id, coalesce(x.klient_id, x.platnik_id) as odbiorca, x.zrodlo, x.wydarzenie_id
  ), zwrot as (
    update public.wydarzenia_progi_cenowe p
       set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
      from (select pula_id, count(*)::integer as n from stare where pula_id is not null group by pula_id) s
     where p.id = s.pula_id
    returning p.id
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, s.odbiorca, null,
           '⌛ Minął termin wpłaty gotówką za „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenie')
             || '” – zapis wygasł' || case when s.n > 1 then ' (' || s.n || ' os.), a miejsca wróciły do puli.'
                                         else ', a miejsce wróciło do puli.' end
             || ' Możesz zapisać się ponownie (obowiązuje cena z dnia nowego zapisu).',
           false, false, '{}'::jsonb
      from (select st.wydarzenie_id, st.odbiorca, count(*)::integer as n from stare st
             where st.zrodlo = 'gotowka' and st.odbiorca is not null group by st.wydarzenie_id, st.odbiorca) s
      join public.wydarzenia e on e.id = s.wydarzenie_id
    returning 1
  )
  select count(*)::integer into v_liczba from stare;
  -- niesprzedane miejsca pul po terminie (także te, które właśnie wróciły) – do następnej puli
  perform public.wydarzenia_pule_przenies();
  return v_liczba;
end;
$$;
revoke all on function public.wydarzenia_rezerwacje_wygas() from public, anon, authenticated;

-- 2. Rozliczenie płatności – jak w 20261231170000_wydarzenia_koszulka_bonus.sql, plus rezygnacja i umowa
create or replace function public.wydarzenie_zapis_rozlicz(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ap record;
  z jsonb;
  v_osoby jsonb;
  o jsonb;
  u record;
  v_id bigint;
  v_kwota numeric;
  v_wyd bigint;
  v_klient bigint;
  v_pula bigint;
  v_dodatkowa boolean;
  v_nadmiar boolean;
  v_nadmiar_jakis boolean := false;
  v_odtworzono boolean := false;
  v_liczba integer := 0;
  k record;
  wynik jsonb;
  w1 jsonb;
  v_tytul text;
  rz record;
  v_kwota_os numeric;
  v_po_rezygnacji boolean := false;
  v_do_zwrotu numeric := 0;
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
  -- płatności rozpoczęte przed zapisem kilku osób – jedna osoba (zapisujący), cała kwota
  v_osoby := case when jsonb_typeof(z -> 'osoby') = 'array' and jsonb_array_length(z -> 'osoby') > 0 then z -> 'osoby'
                  else jsonb_build_array(z || jsonb_build_object('kwota', v_kwota, 'dodatkowa', false)) end;

  -- jedno wydarzenie naraz (jak przy zapisie)
  select e.tytul into v_tytul from public.wydarzenia e where e.id = v_wyd for update;
  for o in select e from jsonb_array_elements(v_osoby) e loop
    v_dodatkowa := coalesce((o ->> 'dodatkowa')::boolean, false);
    v_id := null;
    if v_dodatkowa then
      select x.id into v_id from public.wydarzenia_uczestnicy x
       where x.id = nullif(o ->> 'uczestnik_id', '')::bigint and x.wydarzenie_id = v_wyd and x.platnik_id = v_klient
         for update;
      if v_id is null then
        select x.id into v_id from public.wydarzenia_uczestnicy x
         where x.wydarzenie_id = v_wyd and x.platnik_id = v_klient and x.klient_id is null and x.wplacono = 0
           and lower(trim(x.imie)) = lower(trim(coalesce(o ->> 'imie', '')))
           and lower(trim(x.nazwisko)) = lower(trim(coalesce(o ->> 'nazwisko', '')))
         order by x.id limit 1
           for update;
      end if;
    else
      select x.id into v_id from public.wydarzenia_uczestnicy x
       where x.wydarzenie_id = v_wyd and x.klient_id = v_klient for update;
    end if;

    if v_id is null then
      -- W2: administrator przyjął rezygnację tej osoby po starcie płatności – osoba nie wraca na listę,
      -- wpłata trafia do rezygnacji jako kwota do zwrotu (administrator widzi „do zwrotu” i „Zwrócone”)
      select r.* into rz from public.wydarzenia_rezygnacje r
       where r.wydarzenie_id = v_wyd and r.utworzono_at >= ap.created_at
         and case when v_dodatkowa
                  then r.platnik_id = v_klient and r.klient_id is null
                       and lower(trim(coalesce(r.imie, ''))) = lower(trim(coalesce(o ->> 'imie', '')))
                       and lower(trim(coalesce(r.nazwisko, ''))) = lower(trim(coalesce(o ->> 'nazwisko', '')))
                  else r.klient_id = v_klient end
       order by r.id desc limit 1;
      if found then
        v_kwota_os := round(greatest(coalesce(nullif(o ->> 'kwota', '')::numeric, 0), 0), 2);
        insert into public.wydarzenia_rezygnacje (wydarzenie_id, tytul, uczestnik_id, klient_id, platnik_id, imie, nazwisko,
                                                  status_platnosci, cena, wplacono, koszulka, zwrot, przez)
        values (rz.wydarzenie_id, rz.tytul, rz.uczestnik_id, rz.klient_id, rz.platnik_id, rz.imie, rz.nazwisko,
                rz.status_platnosci, rz.cena, v_kwota_os, null, v_kwota_os, 'płatność online po rezygnacji');
        insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
        values (5000, 'Forma Marzeń (System)', null, v_klient, null,
                '💸 Płatność online ' || to_char(v_kwota_os, 'FM999990.00') || ' zł za „'
                || coalesce(nullif(trim(v_tytul), ''), 'wydarzenie') || '”'
                || case when v_dodatkowa then ' (osoba „' || trim(coalesce(rz.imie, '') || ' ' || coalesce(rz.nazwisko, '')) || '”)' else '' end
                || ' przyszła po rezygnacji – zapis nie wraca, a klub zwróci tę kwotę.',
                false, false, '{}'::jsonb);
        v_po_rezygnacji := true;
        v_do_zwrotu := v_do_zwrotu + v_kwota_os;
        v_liczba := v_liczba + 1;
        continue;
      end if;

      -- rezerwacja zdążyła wygasnąć: zapis wraca z ceną z chwili zapisu; miejsce z puli, a gdy go brak – z bieżącej
      -- puli, a gdy i tam brak – nadmiar (informacja dla admina)
      v_nadmiar := false;
      v_pula := nullif(o ->> 'pula_id', '')::bigint;
      if v_pula is not null then
        update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
         where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
        v_nadmiar := not found;
        if v_nadmiar and public.wydarzenie_cena_dnia(v_wyd) ->> 'etap' = 'trwa' then
          v_pula := nullif(public.wydarzenie_cena_dnia(v_wyd) ->> 'pula_id', '')::bigint;
          update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
           where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
          v_nadmiar := not found;
        end if;
      end if;
      v_nadmiar_jakis := v_nadmiar_jakis or v_nadmiar;
      if v_dodatkowa then
        select trim(coalesce(o ->> 'imie', '')) as imie, trim(coalesce(o ->> 'nazwisko', '')) as nazwisko, null::text as email into k;
      else
        select coalesce(trim(kk."Imię"), '') as imie, coalesce(trim(kk."Nazwisko"), '') as nazwisko,
               nullif(trim(coalesce(kk."E-mail", '')), '') as email into k
          from public.klienci kk where kk.id = v_klient;
      end if;
      insert into public.wydarzenia_uczestnicy
        (wydarzenie_id, klient_id, platnik_id, imie, nazwisko, email, status_platnosci, cena, zadatek, cena_opis, zrodlo,
         kolejnosc, pula_id, rezerwacja_do, rabat_jednorazowy, koszulka_rozmiar, koszulka_typ, koszulka_cena)
      values (v_wyd, case when v_dodatkowa then null else v_klient end, case when v_dodatkowa then v_klient end,
              coalesce(k.imie, ''), coalesce(k.nazwisko, ''), k.email,
              'nieoplacone', nullif(o ->> 'cena', '')::numeric, nullif(o ->> 'zadatek', '')::numeric, o ->> 'cena_opis', 'online',
              coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = v_wyd), 0) + 1,
              case when v_nadmiar then null else v_pula end, null,
              not v_dodatkowa and coalesce((o ->> 'rabat_jednorazowy')::boolean, false),
              nullif(o ->> 'koszulka_rozmiar', ''), nullif(o ->> 'koszulka_typ', ''), nullif(o ->> 'koszulka_cena', '')::numeric)
      returning id into v_id;
      v_odtworzono := true;
      -- W2: podpisana umowa wygasła razem z rezerwacją po starcie płatności – wraca do odtworzonego zapisu
      if not v_dodatkowa then
        update public.wydarzenia_umowy m
           set uczestnik_id = v_id, status = 'podpisana', status_zmiana_at = now()
         where m.id = (select m2.id from public.wydarzenia_umowy m2
                        where m2.wydarzenie_id = v_wyd and m2.klient_id = v_klient and m2.platnik_id is null
                          and m2.uczestnik_id is null and m2.status = 'wygasla' and m2.podpisano_at is not null
                          and m2.status_zmiana_at >= ap.created_at
                        order by m2.id desc limit 1);
      end if;
    end if;

    w1 := public.wydarzenie_wplata_zaksieguj(v_id, coalesce(nullif(o ->> 'kwota', '')::numeric, 0), 'online');
    if wynik is null or not v_dodatkowa then
      wynik := w1;
    end if;
    v_liczba := v_liczba + 1;
  end loop;

  insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_autopay, kwota_portfel, kod_rabatowy, rabat_kwota)
  values (ap.user_id, 'wydarzenie_autopay', v_kwota,
          'Wpłata za wydarzenie: ' || coalesce(wynik ->> 'tytul', v_tytul, '') || ' – '
            || case when (z ->> 'rodzaj') = 'zadatek' then 'zadatek' else 'całość' end
            || case when v_liczba > 1 then ' za ' || v_liczba || ' os.' else '' end
            || ' (Opłacono online Autopay: ' || to_char(v_kwota, 'FM999999990.00') || ' PLN, Zamówienie: ' || p_order_id || ')',
          v_kwota, 0, null, 0);

  update public.autopay_transakcje a set status = 'success' where a.id = ap.id;
  return coalesce(wynik, jsonb_build_object('ok', true, 'tytul', v_tytul, 'wydarzenie_id', v_wyd))
         || jsonb_build_object('odtworzono', v_odtworzono, 'nadmiar', v_nadmiar_jakis, 'kwota', v_kwota, 'liczba', v_liczba,
                               'po_rezygnacji', v_po_rezygnacji, 'do_zwrotu', v_do_zwrotu);
end;
$$;
revoke all on function public.wydarzenie_zapis_rozlicz(text) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapis_rozlicz(text) to service_role;
