-- Umowy: termin na cofnięcie wypowiedzenia – 09.12.2026
--
-- Decyzja właściciela (09.12.2026): wypowiedzenie można cofnąć tylko do końca miesiąca, w którym zostało złożone,
-- i tylko w obsłudze klubu (cofa administrator w profilu klubowicza).
-- * umowa_wypowiedz – w wiadomości na czacie: „Zmiana decyzji? Wypowiedzenie możesz cofnąć do DD.MM.YYYY … – tylko w
--   obsłudze klubu.” (reszta bez zmian, kopia z 20261226090000);
-- * umowa_wypowiedzenie_cofnij – po końcu miesiąca złożenia baza odmawia, także administratorowi (reszta bez zmian).
-- Bez zmian uprawnień. Cofnięcie: supabase/rollback/20261227090000_umowy_wypowiedzenie_termin_cofniecia.sql

-- 1. złożenie wypowiedzenia – w wiadomości na czacie termin na cofnięcie
create or replace function public.umowa_wypowiedz(p_karnet_id text, p_tryb text, p_potwierdzam boolean,
                                                  p_powod text default null, p_klient_id bigint default null,
                                                  p_urzadzenie text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_admin boolean := public.is_admin();
  v_za_klienta boolean := p_klient_id is not null;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_id bigint;
  kl record;
  v jsonb;
  k jsonb;
  idx integer;
  i integer;
  v_plan jsonb;
  v_naglowki json;
  v_ip text;
  v_wid bigint;
  v_tresc text;
begin
  if auth.uid() is null then
    raise exception 'Zaloguj się, aby złożyć wypowiedzenie.' using errcode = '42501';
  end if;
  if v_za_klienta then
    if not v_admin then
      raise exception 'Wypowiedzenie za klubowicza składa tylko administrator.' using errcode = '42501';
    end if;
    v_id := p_klient_id;
  else
    select min(m) into v_id from public.moje_id_klienta() m;
  end if;
  if v_id is null then
    raise exception 'Nie znaleziono profilu klubowicza.' using errcode = 'P0002';
  end if;
  if not v_za_klienta and coalesce(p_tryb, '') <> 'zwykle' then
    raise exception 'W aplikacji składasz wypowiedzenie z 3-miesięcznym okresem. W innych sprawach (ważne powody) skontaktuj się z klubem.'
      using errcode = '42501';
  end if;
  if not coalesce(p_potwierdzam, false) then
    raise exception 'Potwierdź, że znasz skutki wypowiedzenia.' using errcode = '22023';
  end if;
  if v_za_klienta and p_tryb in ('wazne_powody', 'natychmiast') and coalesce(trim(p_powod), '') = '' then
    raise exception 'Wpisz powód rozwiązania umowy.' using errcode = '22023';
  end if;

  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = v_id for update;
  if not found then
    raise exception 'Nie znaleziono profilu klubowicza.' using errcode = 'P0002';
  end if;
  v := public.umowa_karnety_klienta(kl.karnety);
  for i in 0 .. jsonb_array_length(v) - 1 loop
    if jsonb_typeof(v -> i) = 'object' and (v -> i ->> 'id') = trim(coalesce(p_karnet_id, '')) then
      idx := i;
      exit;
    end if;
  end loop;
  if idx is null then
    raise exception 'Nie ma takiego karnetu – odśwież aplikację.' using errcode = 'P0002';
  end if;
  k := v -> idx;
  v_plan := public.umowa_wypowiedzenie_plan(k, p_tryb, dzis);
  if not coalesce((v_plan ->> 'mozna')::boolean, false) then
    raise exception '%', coalesce(v_plan ->> 'powod', 'Tej umowy nie można teraz wypowiedzieć.') using errcode = '22023';
  end if;

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  insert into public.umowy_wypowiedzenia (klient_id, karnet_id, nazwa_karnetu, tryb, zlozono, koniec, rata_przed, rata_po,
                                          powod, zlozyl, email, ip, urzadzenie, szczegoly)
  values (v_id, k ->> 'id', k ->> 'nazwa', p_tryb, dzis, (v_plan ->> 'koniec')::date, k ->> 'rata', v_plan ->> 'rata_po',
          nullif(trim(coalesce(p_powod, '')), ''), case when v_za_klienta then 'administrator' else 'klubowicz' end,
          v_email, v_ip, left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400), v_plan)
  returning id into v_wid;

  -- przygotowane przedłużenie tej umowy (czekające na podpis) przestaje obowiązywać
  update public.umowy u
     set status = 'anulowana', anulowano_at = now(), anulowal = 'wypowiedzenie umowy'
   where u.klient_id = v_id and u.status = 'do_podpisu' and u.szczegoly ->> 'karnet_id' = k ->> 'id';

  if coalesce((v_plan ->> 'przedluzenie')::boolean, false) then
    -- podpisane przedłużenie: rata obecnego karnetu bez zmian, nowa umowa skrócona do „nowa_raty” rat
    k := k || jsonb_build_object(
      'bonusClaimed', true,
      'przedluzenie', (k -> 'przedluzenie') || jsonb_build_object('raty', (v_plan ->> 'nowa_raty')::integer,
                                                                  'koniec_wypowiedzenia', v_plan ->> 'koniec'),
      'wypowiedzenie', jsonb_build_object('id', v_wid, 'tryb', p_tryb, 'zlozono', dzis, 'koniec', v_plan ->> 'koniec',
                                          'rata_przed', k ->> 'rata', 'bonusClaimed_przed', coalesce(k -> 'bonusClaimed', 'false'::jsonb),
                                          'nowa_od', v_plan ->> 'nowa_od', 'nowa_raty', (v_plan ->> 'nowa_raty')::integer));
  else
    k := k || jsonb_build_object(
      'rata', v_plan ->> 'rata_po',
      'bonusClaimed', true,
      'wypowiedzenie', jsonb_build_object('id', v_wid, 'tryb', p_tryb, 'zlozono', dzis, 'koniec', v_plan ->> 'koniec',
                                          'rata_przed', k ->> 'rata', 'bonusClaimed_przed', coalesce(k -> 'bonusClaimed', 'false'::jsonb)));
  end if;
  if p_tryb = 'natychmiast' then
    k := (k - 'przedluzenie') || jsonb_build_object('waznyDo', (dzis - 1)::text, 'statusTekst', 'Umowa rozwiązana');
  end if;
  v := jsonb_set(v, array[idx::text], k);
  update public.klienci x
     set "karnetyKlubowicza" = case when jsonb_typeof(x."karnetyKlubowicza") = 'string' then to_jsonb(v::text) else v end
   where x.id = v_id;

  insert into public.transakcje (klient_id, typ_operacji, opis)
  values (v_id, 'umowa_wypowiedzenie',
          'Wypowiedzenie umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” ('
          || case p_tryb when 'zwykle' then '3-miesięczny okres' when 'wazne_powody' then 'ważne powody, 1 miesiąc'
                         else 'ze skutkiem natychmiastowym' end
          || ', złożył: ' || case when v_za_klienta then 'administrator' else 'klubowicz' end
          || ') – koniec umowy ' || to_char((v_plan ->> 'koniec')::date, 'DD.MM.YYYY')
          || case when coalesce((v_plan ->> 'przedluzenie')::boolean, false)
                  then ', nowa umowa od ' || to_char((v_plan ->> 'nowa_od')::date, 'DD.MM.YYYY') || ' skrócona do '
                       || (v_plan ->> 'nowa_raty') || ' rat (ostatnia: ' || (v_plan ->> 'rata_po') || ').'
                  else ', rata ' || coalesce(v_plan ->> 'rata_przed', '–') || ' → ' || (v_plan ->> 'rata_po') || '.' end);

  if p_tryb = 'natychmiast' then
    perform public.umowy_koniec_usun(true, null, v_id);
  else
    v_tresc := 'Potwierdzamy przyjęcie wypowiedzenia umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” (złożone '
               || to_char(dzis, 'DD.MM.YYYY') || '). Umowa kończy się ' || to_char((v_plan ->> 'koniec')::date, 'DD.MM.YYYY') || '. '
               || case when coalesce((v_plan ->> 'przedluzenie')::boolean, false)
                       then case when coalesce((v_plan ->> 'prorata_do_zaplaty')::numeric, 0) > 0
                                 then 'Najpierw prorata (' || public.portfel_tekst((v_plan ->> 'prorata_do_zaplaty')::numeric) || '), potem n'
                                 else 'N' end
                            || 'owa umowa od ' || to_char((v_plan ->> 'nowa_od')::date, 'DD.MM.YYYY') || ' – raty do zapłaty: '
                            || (v_plan ->> 'nowa_raty') || ' (ostatnia: ' || (v_plan ->> 'rata_po') || '), płatne jak dotąd do 3. dnia miesiąca. '
                       when (v_plan ->> 'raty_do_zaplaty')::integer > 0
                       then 'Do zapłaty zostały jeszcze raty: ' || (v_plan ->> 'raty_do_zaplaty') || ' (ostatnia: '
                            || (v_plan ->> 'rata_po') || '), płatne jak dotąd do 3. dnia miesiąca. '
                       else '' end
               || 'Dni zawieszenia i bonus za zawieszenie przepadają, a w okresie wypowiedzenia nie można zawiesić karnetu. '
               || 'Zmiana decyzji? Wypowiedzenie możesz cofnąć do '
               || to_char((date_trunc('month', dzis) + interval '1 month - 1 day')::date, 'DD.MM.YYYY')
               || ' (do końca miesiąca, w którym je złożono) – tylko w obsłudze klubu.';
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_id, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  return v_plan || jsonb_build_object('ok', true, 'id', v_wid, 'klient_id', v_id);
end;
$$;
revoke all on function public.umowa_wypowiedz(text, text, boolean, text, bigint, text) from public, anon;
grant execute on function public.umowa_wypowiedz(text, text, boolean, text, bigint, text) to authenticated;

-- 2. cofnięcie wypowiedzenia – tylko do końca miesiąca złożenia
create or replace function public.umowa_wypowiedzenie_cofnij(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.umowy_wypowiedzenia;
  kl record;
  v jsonb;
  k jsonb;
  idx integer;
  i integer;
  v_n integer;
  v_max integer;
  v_rata text;
begin
  if not public.is_admin() then
    raise exception 'Wypowiedzenie cofa tylko administrator.' using errcode = '42501';
  end if;
  select * into w from public.umowy_wypowiedzenia x where x.id = p_id for update;
  if not found or w.anulowano_at is not null then
    raise exception 'Nie ma takiego wypowiedzenia albo zostało już cofnięte.' using errcode = 'P0002';
  end if;
  if w.tryb = 'natychmiast' then
    raise exception 'Rozwiązania ze skutkiem natychmiastowym nie da się cofnąć – karnet został już usunięty.' using errcode = '22023';
  end if;
  -- cofnąć można tylko do końca miesiąca, w którym wypowiedzenie złożono (decyzja właściciela 09.12.2026)
  if (now() at time zone 'Europe/Warsaw')::date > (date_trunc('month', w.zlozono) + interval '1 month - 1 day')::date then
    raise exception 'Wypowiedzenie można cofnąć tylko do % (do końca miesiąca, w którym zostało złożone).',
      to_char((date_trunc('month', w.zlozono) + interval '1 month - 1 day')::date, 'DD.MM.YYYY') using errcode = '22023';
  end if;
  select x.id, x."karnetyKlubowicza" as karnety into kl from public.klienci x where x.id = w.klient_id for update;
  v := public.umowa_karnety_klienta(kl.karnety);
  for i in 0 .. jsonb_array_length(v) - 1 loop
    if jsonb_typeof(v -> i) = 'object' and (v -> i -> 'wypowiedzenie' ->> 'id') = p_id::text then
      idx := i;
      exit;
    end if;
  end loop;
  if idx is null then
    raise exception 'Karnet tej umowy nie jest już w profilu – wypowiedzenia nie da się cofnąć.' using errcode = '22023';
  end if;
  k := v -> idx;
  if jsonb_typeof(k -> 'przedluzenie') = 'object' and (k -> 'wypowiedzenie') ? 'nowa_raty' then
    -- nowa umowa jeszcze się nie zaczęła: wraca pełne 12 rat, rata obecnego karnetu bez zmian
    v_rata := coalesce(k ->> 'rata', '–');
    k := (k - 'wypowiedzenie') || jsonb_build_object(
           'przedluzenie', (k -> 'przedluzenie') - 'raty' - 'koniec_wypowiedzenia',
           'bonusClaimed', coalesce(k -> 'wypowiedzenie' -> 'bonusClaimed_przed', 'false'::jsonb));
  else
    v_n := coalesce(substring(lower(coalesce(k ->> 'rata', '')) from '^\s*([0-9]{1,3})\s*/')::integer, 0);
    v_max := coalesce(nullif(substring(coalesce(k -> 'wypowiedzenie' ->> 'rata_przed', '') from '/\s*([0-9]{1,3})'), '')::integer, 12);
    v_rata := v_n || ' / ' || v_max;
    -- nowa umowa z przedłużenia już trwa: jej bonus za zawieszenie wraca (wypowiedzenie dotyczyło nowej umowy)
    k := (k - 'wypowiedzenie') || jsonb_build_object('rata', v_rata,
           'bonusClaimed', case when (k -> 'wypowiedzenie') ? 'nowa_raty' then 'false'::jsonb
                                else coalesce(k -> 'wypowiedzenie' -> 'bonusClaimed_przed', 'false'::jsonb) end);
  end if;
  v := jsonb_set(v, array[idx::text], k);
  update public.klienci x
     set "karnetyKlubowicza" = case when jsonb_typeof(x."karnetyKlubowicza") = 'string' then to_jsonb(v::text) else v end
   where x.id = w.klient_id;
  update public.umowy_wypowiedzenia x
     set anulowano_at = now(), anulowal = lower(coalesce(auth.jwt() ->> 'email', ''))
   where x.id = p_id;
  insert into public.transakcje (klient_id, typ_operacji, opis)
  values (w.klient_id, 'umowa_wypowiedzenie',
          'Cofnięto wypowiedzenie umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” z ' || to_char(w.zlozono, 'DD.MM.YYYY')
          || ' – umowa trwa dalej, rata ' || v_rata || '.');
  insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
  values (5000, 'Forma Marzeń (System)', null, w.klient_id, null,
          'Klub anulował wypowiedzenie Twojej umowy „' || coalesce(k ->> 'nazwa', 'umowa') || '” z '
          || to_char(w.zlozono, 'DD.MM.YYYY') || '. Umowa trwa dalej na dotychczasowych zasadach (rata ' || v_rata || ').',
          false, false, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'rata', v_rata);
end;
$$;
revoke all on function public.umowa_wypowiedzenie_cofnij(bigint) from public, anon;
grant execute on function public.umowa_wypowiedzenie_cofnij(bigint) to authenticated;
