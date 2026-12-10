-- Przedłużenie umowy: wiadomość na czacie z kwotą i terminem pierwszej płatności, 10.12.2026
--
-- Przed zmianą: po podpisaniu przedłużenia (albo nowej umowy przy przedłużeniu) klubowicz widział kwotę i termin
-- zapłaty (3 dni od podpisu) tylko w zakładce Karnet. Bez zapłaty w tym czasie przedłużenie wygasa
-- (umowy_przedluzenie_wygas).
-- Po zmianie: zaraz po podpisie klubowicz dostaje wiadomość na czacie: co zapłacić (prorata albo rata 1 / 12),
-- ile i do kiedy. Gdy pierwsza płatność nie jest potrzebna (prorata już opłacona, przedłużenie z wypowiedzeniem)
-- – bez wiadomości. Na stronie głównej klubowicza pojawia się też czerwony kafelek z kwotą i terminem (aplikacja).
-- Cofnięcie: supabase/rollback/20261231153000_umowy_przedluzenie_info_platnosc.sql

-- 1. Wiadomość o pierwszej płatności (wewnętrzna – wywołuje ją podpis umowy)
create or replace function public.umowa_przedluzenie_info_platnosc(p_umowa_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  k jsonb;
  p jsonb;
  v_prorata numeric;
  v_kwota numeric;
  v_opis text;
  v_nowa boolean;
begin
  select x.id, x.klient_id, x.podpisano_at, x.status, x.szczegoly into u
    from public.umowy x where x.id = p_umowa_id;
  if not found or u.status <> 'podpisana' or u.klient_id is null or u.podpisano_at is null
     or not (u.szczegoly ? 'karnet_id') or coalesce(u.szczegoly ->> 'zakup', '') = 'tak' then
    return false;
  end if;
  select e into k
    from public.klienci kl, jsonb_array_elements(public.umowa_karnety_klienta(kl."karnetyKlubowicza")) e
   where kl.id = u.klient_id and jsonb_typeof(e) = 'object' and e ->> 'id' = u.szczegoly ->> 'karnet_id'
   limit 1;
  p := case when jsonb_typeof(k -> 'przedluzenie') = 'object' then k -> 'przedluzenie' end;
  if p is null or coalesce(p ->> 'umowa_id', '') <> u.id::text
     or (k ? 'wypowiedzenie') or (p ? 'koniec_wypowiedzenia') then
    return false;
  end if;
  v_prorata := coalesce((p ->> 'prorata_kwota')::numeric, 0);
  if v_prorata > 0 and coalesce((p ->> 'prorata_oplacona')::boolean, false) then
    return false;
  end if;
  if v_prorata > 0 then
    v_kwota := v_prorata;
    v_opis := 'prorata za dni ' || to_char((p ->> 'prorata_od')::date, 'DD.MM') || '–'
              || to_char((p ->> 'prorata_do')::date, 'DD.MM.YYYY');
  else
    v_kwota := coalesce((p ->> 'cena')::numeric, 0);
    v_opis := 'rata 1 / 12 nowej umowy (od ' || to_char((p ->> 'start')::date, 'DD.MM.YYYY') || ')';
  end if;
  if v_kwota <= 0 then
    return false;
  end if;
  v_nowa := p ->> 'typ' = 'nowa';
  insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
  values (5000, 'Forma Marzeń (System)', null, u.klient_id, null,
          '✍️ ' || case when v_nowa then 'Nowa umowa „' else 'Przedłużenie umowy „' end
            || coalesce(p ->> 'nazwa', 'umowa 12 miesięcy')
            || case when v_nowa then '” podpisana. ' else '” podpisane. ' end
            || 'Do zapłaty: ' || v_opis || ' – ' || to_char(v_kwota, 'FM999990.00') || ' zł. Zapłać do '
            || to_char((u.podpisano_at + interval '3 days') at time zone 'Europe/Warsaw', 'DD.MM.YYYY, HH24:MI')
            || ' w zakładce Karnet (portfel albo online). Bez tej płatności '
            || case when v_nowa then 'nowa umowa wygaśnie.' else 'przedłużenie wygaśnie.' end,
          false, false, '{}'::jsonb);
  return true;
end;
$$;
revoke all on function public.umowa_przedluzenie_info_platnosc(bigint) from public, anon, authenticated;

-- 2. Podpis umowy – jak w 20261225090000_umowy_wzory_v2.sql, plus wiadomość po zapisaniu przedłużenia w karnecie
create or replace function public.umowa_podpisz(p_umowa_id bigint, p_zgoda_umowa boolean, p_zgoda_start boolean,
                                                p_oswiadczenie boolean, p_urzadzenie text default null)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  u public.umowy;
  v_tresc text;
  v_dane jsonb;
  v_teraz timestamptz := now();
  v_naglowki json;
  v_ip text;
  v_wynik public.umowy;
begin
  select * into u from public.umowy x where x.id = p_umowa_id for update;
  if not found or u.klient_id is null or not exists (select 1 from public.moje_id_klienta() m where m = u.klient_id) then
    raise exception 'Umowę podpisuje tylko sam klubowicz w swojej aplikacji.' using errcode = '42501';
  end if;
  if u.status <> 'do_podpisu' then
    raise exception 'Ta umowa nie czeka na podpis.' using errcode = '22023';
  end if;
  if u.podpisz_do is not null and u.podpisz_do < v_teraz then
    raise exception 'Czas na podpisanie tej umowy minął – skontaktuj się z klubem.' using errcode = '22023';
  end if;
  if not (coalesce(p_zgoda_umowa, false) and coalesce(p_zgoda_start, false) and coalesce(p_oswiadczenie, false)) then
    raise exception 'Zaznacz obie zgody i oświadczenie o prawdziwości danych.' using errcode = '22023';
  end if;
  v_dane := public.umowa_dane_uczestnika(u.klient_id);
  if coalesce(v_dane ->> 'pesel', '') = '' then
    raise exception 'Najpierw uzupełnij dane do umowy (PESEL, dowód osobisty, adres).' using errcode = '22023';
  end if;
  if coalesce(v_dane ->> 'imie', '') = '' or coalesce(v_dane ->> 'nazwisko', '') = '' then
    raise exception 'W profilu brakuje imienia lub nazwiska – skontaktuj się z klubem.' using errcode = '22023';
  end if;

  select w.tresc into v_tresc from public.umowy_wzory w where w.id = u.wzor_id;
  v_tresc := public.umowa_wypelnij_umowa(v_tresc, v_dane, u, v_teraz);

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  update public.umowy x
     set status = 'podpisana',
         dane_uczestnika = v_dane,
         tresc = v_tresc,
         tresc_sha256 = encode(sha256(convert_to(v_tresc, 'UTF8')), 'hex'),
         zgoda_umowa = true,
         zgoda_start_przed_14_dni = true,
         oswiadczenie_dane_prawdziwe = true,
         podpisano_at = v_teraz,
         podpis_email = lower(coalesce(auth.jwt() ->> 'email', '')),
         podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400)
   where x.id = u.id
  returning * into v_wynik;
  -- umowa przedłużenia (krok 3): zapis w karnecie i bonus za zawieszenie – razem z podpisem
  if v_wynik.szczegoly ? 'karnet_id' then
    perform public.umowa_przedluzenie_zastosuj(v_wynik);
    -- wiadomość na czacie: kwota pierwszej płatności i termin (3 dni od podpisu); błąd wiadomości nie cofa podpisu
    begin
      perform public.umowa_przedluzenie_info_platnosc(v_wynik.id);
    exception when others then
      raise warning 'Wiadomość o płatności za przedłużenie nie została wysłana: %', sqlerrm;
    end;
  end if;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) to authenticated;
