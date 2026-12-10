-- Wydarzenia: zapis online przez klubowicza (zadatek albo całość, Autopay), 10.12.2026
--
-- Przed zmianą klubowicz nie mógł sam zapisać się na wydarzenie – listę prowadził tylko administrator.
--
-- Po zmianie (krok 5a przebudowy Wydarzeń, decyzje właściciela z 10.12.2026):
--  * wydarzenie_zapisz_sie(wydarzenie, 'zadatek'|'calosc') – klubowicz zapisuje SIEBIE: cena = cena dnia
--    (wydarzenie_cena_dnia) minus rabat obozowy z profilu (procent albo kwota, do pełnej złotówki; ważny, gdy zapis
--    do dnia wygaśnięcia), zadatek bez rabatu; miejsce zdejmowane z bieżącej puli i trzymane 30 minut na płatność,
--  * płacić można tylko online (Autopay) – nie z portfela; gotówka – w następnym kroku,
--  * wydarzenie_platnosc_przygotuj(uczestnik, rodzaj, kwota) – sprawdzenie przed bankiem (/api/autopay/init):
--    własny zapis, kwota = zadatek albo pozostała kwota do całości,
--  * wydarzenie_zapis_rozlicz(zamówienie) – po potwierdzeniu z banku (webhook, tylko klucz serwera): zapis wpłaty,
--    status (zadatek / całość), koniec rezerwacji, zużycie rabatu jednorazowego, wpis w transakcjach, wiadomość na
--    czacie; gdy rezerwacja zdążyła wygasnąć – zapis wraca (miejsce z puli, a gdy go brak – informacja dla admina),
--  * rezerwacje bez wpłaty wygasają po 30 minutach (wydarzenia_rezerwacje_wygas, co 5 minut) – miejsce wraca do puli;
--    klubowicz może też sam anulować rezerwację (wydarzenie_rezerwacja_anuluj),
--  * kwota wpłacona zapisywana w wydarzenia_uczestnicy.wplacono (przy przeniesionych listach i zmianach statusu przez
--    administratora – ustawiana z ceny i zadatku),
--  * lista uczestników dla klubowiczów nie pokazuje cudzych rezerwacji w toku; własna ma znacznik rezerwacji,
--  * zapis listy przez administratora (formularz) usuwa tylko osoby, które administrator widział i skreślił –
--    zapisy online dodane w tym czasie zostają.
--  * pule cenowe zapisywane przez administratora są zmieniane w miejscu (wydarzenie_progi_zapisz), a nie kasowane
--    i wstawiane od nowa; miejsca zajęte online w czasie edycji nie wracają.
-- Cofnięcie: supabase/rollback/20261231120000_wydarzenia_zapis_online.sql

-- 1. Nowe kolumny uczestnika
alter table public.wydarzenia_uczestnicy add column if not exists pula_id bigint
  references public.wydarzenia_progi_cenowe(id) on delete set null;
alter table public.wydarzenia_uczestnicy add column if not exists rezerwacja_do timestamptz;
alter table public.wydarzenia_uczestnicy add column if not exists wplacono numeric(10, 2) not null default 0;
alter table public.wydarzenia_uczestnicy add column if not exists rabat_jednorazowy boolean not null default false;
alter table public.wydarzenia_uczestnicy drop constraint if exists wydarzenia_uczestnicy_zrodlo_check;
alter table public.wydarzenia_uczestnicy add constraint wydarzenia_uczestnicy_zrodlo_check
  check (zrodlo in ('przeniesione', 'admin', 'online', 'gotowka'));
create index if not exists wydarzenia_uczestnicy_rezerwacja_idx on public.wydarzenia_uczestnicy (rezerwacja_do)
  where rezerwacja_do is not null;

-- dotychczasowe wpisy: wpłacono według statusu (całość = cena, zadatek = zadatek)
update public.wydarzenia_uczestnicy x
   set wplacono = case x.status_platnosci when 'calosc' then coalesce(x.cena, 0)
                                          when 'zadatek' then coalesce(x.zadatek, 0) else 0 end
 where x.wplacono = 0 and x.status_platnosci in ('calosc', 'zadatek');

-- 2. Daty wpłat i kwota wpłacona przy zmianie statusu (zmiana przez administratora)
create or replace function public.wydarzenia_uczestnicy_daty()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' and new.zrodlo = 'przeniesione' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status_platnosci is not distinct from old.status_platnosci then
    return new;
  end if;
  if new.status_platnosci = 'nieoplacone' then
    new.zadatek_data := null;
    new.calosc_data := null;
  elsif new.status_platnosci = 'zadatek' then
    new.zadatek_data := coalesce(new.zadatek_data, now());
    new.calosc_data := null;
  else
    new.zadatek_data := coalesce(new.zadatek_data, now());
    new.calosc_data := coalesce(new.calosc_data, now());
  end if;
  -- kwota wpłacona: gdy status zmienia administrator (bez podania kwoty) – według ceny i zadatku
  if (tg_op = 'INSERT' and coalesce(new.wplacono, 0) = 0)
     or (tg_op = 'UPDATE' and new.wplacono is not distinct from old.wplacono) then
    if new.status_platnosci = 'nieoplacone' then
      new.wplacono := 0;
    elsif new.status_platnosci = 'zadatek' and new.zadatek is not null then
      new.wplacono := new.zadatek;
    elsif new.status_platnosci = 'calosc' and new.cena is not null then
      new.wplacono := new.cena;
    end if;
  end if;
  if new.status_platnosci <> 'nieoplacone' then
    new.rezerwacja_do := null;
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_uczestnicy_daty() from public, anon, authenticated;

-- 3. Wygasanie rezerwacji bez wpłaty – miejsce wraca do puli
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

-- 4. Zapis klubowicza na wydarzenie (siebie): rezerwacja miejsca na 30 minut i kwota do zapłaty
create or replace function public.wydarzenie_zapisz_sie(p_wydarzenie_id bigint, p_rodzaj text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_rodzaj text := lower(trim(coalesce(p_rodzaj, '')));
  v_klient bigint;
  k record;
  w record;
  u record;
  c jsonb;
  v_cena_dnia numeric;
  v_cena numeric;
  v_zadatek numeric;
  v_rabat numeric := 0;
  v_rabat_opis text := '';
  v_rabat_jedn boolean := false;
  v_wygasa date;
  v_pula bigint;
  v_kwota numeric;
  v_id bigint;
  v_do timestamptz;
begin
  if v_rodzaj not in ('zadatek', 'calosc') then
    return jsonb_build_object('ok', false, 'powod', 'Wybierz: zadatek albo całość.');
  end if;
  select min(x) into v_klient from public.moje_id_klienta() x;
  if v_klient is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  -- jedno wydarzenie naraz (kolejność zapisów = kolejność wpłat)
  select e.id, e.tytul, e.cena, e.zadatek, e.zadatek_do, e.data_od, e.data_do into w
    from public.wydarzenia e where e.id = p_wydarzenie_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia.');
  end if;
  if coalesce(w.data_do, w.data_od) < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'To wydarzenie już się odbyło.');
  end if;
  if w.zadatek_do is not null and w.zadatek_do < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'Zapisy na to wydarzenie są zamknięte.');
  end if;

  perform public.wydarzenia_rezerwacje_wygas();

  -- już zapisany (albo dopisany przez administratora, jeszcze bez wpłaty)
  select * into u from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id and x.klient_id = v_klient for update;
  if found then
    if u.status_platnosci <> 'nieoplacone' or u.wplacono > 0 then
      return jsonb_build_object('ok', false, 'powod', 'Jesteś już zapisany(-a) na to wydarzenie.');
    end if;
    if u.cena is not null then
      v_zadatek := u.zadatek;
      v_kwota := case when v_rodzaj = 'zadatek' and coalesce(v_zadatek, 0) > 0 and v_zadatek < u.cena then v_zadatek else u.cena end;
      return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'klient_id', v_klient,
                                'rodzaj', case when v_kwota = u.cena then 'calosc' else 'zadatek' end,
                                'kwota', v_kwota, 'cena', u.cena, 'zadatek', u.zadatek, 'rezerwacja_do', u.rezerwacja_do);
    end if;
  end if;

  -- cena dnia
  c := public.wydarzenie_cena_dnia(p_wydarzenie_id, v_dzis);
  if c ->> 'etap' = 'trwa' then
    v_cena_dnia := (c ->> 'cena')::numeric;
    v_pula := (c ->> 'pula_id')::bigint;
  elsif c ->> 'etap' = 'przed' then
    return jsonb_build_object('ok', false, 'powod', 'Sprzedaż jeszcze nie ruszyła – startuje '
                              || to_char((c ->> 'sprzedaz_start')::date, 'DD.MM.YYYY') || '.');
  elsif c ->> 'etap' = 'koniec' then
    return jsonb_build_object('ok', false, 'powod', 'Brak wolnych miejsc.');
  else
    v_cena_dnia := public.portfel_liczba(w.cena);
  end if;
  if coalesce(v_cena_dnia, 0) <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Zapisy przez aplikację nie są dostępne dla tego wydarzenia – napisz do klubu.');
  end if;

  -- rabat obozowy z profilu (tylko dla samego klubowicza)
  select kk.id, kk."Imię" as imie, kk."Nazwisko" as nazwisko, kk."E-mail" as email, kk.camp_discount_type,
         kk.camp_discount_amount, kk.camp_discount_unit, kk.camp_discount_expiration
    into k from public.klienci kk where kk.id = v_klient;
  v_wygasa := (k.camp_discount_expiration at time zone 'Europe/Warsaw')::date;
  if coalesce(k.camp_discount_amount, 0) > 0 and (v_wygasa is null or v_wygasa >= v_dzis) then
    if k.camp_discount_unit = '%' then
      v_rabat := round(v_cena_dnia * least(k.camp_discount_amount, 100) / 100);
      v_rabat_opis := ' − rabat ' || replace(trim_scale(k.camp_discount_amount)::text, '.', ',') || '%';
    else
      v_rabat := round(k.camp_discount_amount);
      v_rabat_opis := ' − rabat ' || to_char(v_rabat, 'FM999990') || ' zł';
    end if;
    v_rabat_jedn := coalesce(k.camp_discount_type, '') <> 'staly';
  end if;
  v_cena := greatest(0, round(v_cena_dnia - v_rabat));
  v_zadatek := public.portfel_liczba(w.zadatek);
  if coalesce(v_zadatek, 0) <= 0 then
    v_zadatek := null;
  end if;
  if v_cena <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Kwota do zapłaty wynosi 0 zł – napisz do klubu.');
  end if;
  if v_rodzaj = 'zadatek' and v_zadatek is null then
    return jsonb_build_object('ok', false, 'powod', 'To wydarzenie nie ma zadatku – wybierz opłatę całości.');
  end if;
  v_kwota := case when v_rodzaj = 'zadatek' and v_zadatek < v_cena then v_zadatek else v_cena end;

  -- dopisany przez administratora bez ceny – uzupełnienie ceny, bez zdejmowania miejsca z puli
  if u.id is not null then
    update public.wydarzenia_uczestnicy x
       set cena = v_cena, zadatek = v_zadatek, rabat_jednorazowy = v_rabat_jedn,
           cena_opis = 'cena dnia ' || to_char(v_dzis, 'DD.MM.YYYY') || ': ' || to_char(v_cena_dnia, 'FM999990') || ' zł'
                       || case when v_rabat > 0 then v_rabat_opis || ' = ' || to_char(v_cena, 'FM999990') || ' zł' else '' end
     where x.id = u.id;
    return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'klient_id', v_klient,
                              'rodzaj', case when v_kwota = v_cena then 'calosc' else 'zadatek' end,
                              'kwota', v_kwota, 'cena', v_cena, 'zadatek', v_zadatek, 'rezerwacja_do', null);
  end if;

  -- miejsce z bieżącej puli
  if v_pula is not null then
    update public.wydarzenia_progi_cenowe p set liczba_miejsc = p.liczba_miejsc - 1
     where p.id = v_pula and coalesce(p.liczba_miejsc, 0) > 0;
    if not found then
      return jsonb_build_object('ok', false, 'powod', 'Brak wolnych miejsc w tej puli – odśwież stronę.');
    end if;
  end if;

  v_do := now() + interval '30 minutes';
  insert into public.wydarzenia_uczestnicy
    (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, cena, zadatek, cena_opis, zrodlo,
     kolejnosc, pula_id, rezerwacja_do, rabat_jednorazowy)
  values (p_wydarzenie_id, v_klient, coalesce(trim(k.imie), ''), coalesce(trim(k.nazwisko), ''),
          nullif(trim(coalesce(k.email, '')), ''), 'nieoplacone', v_cena, v_zadatek,
          'cena dnia ' || to_char(v_dzis, 'DD.MM.YYYY') || ': ' || to_char(v_cena_dnia, 'FM999990') || ' zł'
            || case when v_rabat > 0 then v_rabat_opis || ' = ' || to_char(v_cena, 'FM999990') || ' zł' else '' end,
          'online',
          coalesce((select max(y.kolejnosc) from public.wydarzenia_uczestnicy y where y.wydarzenie_id = p_wydarzenie_id), 0) + 1,
          v_pula, v_do, v_rabat_jedn)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'uczestnik_id', v_id, 'klient_id', v_klient,
                            'rodzaj', case when v_kwota = v_cena then 'calosc' else 'zadatek' end,
                            'kwota', v_kwota, 'cena', v_cena, 'zadatek', v_zadatek, 'rezerwacja_do', v_do);
end;
$$;
revoke all on function public.wydarzenie_zapisz_sie(bigint, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_zapisz_sie(bigint, text) to authenticated;

-- 5. Anulowanie własnej rezerwacji (przed wpłatą) – miejsce wraca do puli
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

-- 6. Sprawdzenie przed bankiem (/api/autopay/init): własny zapis, kwota = zadatek albo pozostała kwota do całości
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

-- 7. Zaksięgowanie wpłaty na zapisie (wewnętrzna: rozliczenie Autopay; w następnym kroku także gotówka)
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

-- 8. Rozliczenie płatności Autopay za zapis (webhook – tylko klucz serwera)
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

-- 9. Lista do wyświetlenia: cudze rezerwacje w toku ukryte; własny wpis ze znacznikiem rezerwacji oraz ceną, zadatkiem
--    i kwotą wpłaconą (do zapłaty i dopłaty reszty); u innych tych danych brak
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

-- 10. Zapis listy przez administratora: usuwa tylko osoby, które administrator widział w formularzu i skreślił
drop function if exists public.wydarzenie_uczestnicy_zapisz(bigint, jsonb);
create or replace function public.wydarzenie_uczestnicy_zapisz(p_wydarzenie_id bigint, p_lista jsonb, p_znane jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lista jsonb := coalesce(p_lista, '[]'::jsonb);
  v_znane jsonb := case when jsonb_typeof(p_znane) = 'array' then p_znane else '[]'::jsonb end;
  v_el jsonb;
  v_i integer := 0;
  v_row bigint;
  v_klient bigint;
  v_status text;
  v_nowe bigint[] := '{}';
begin
  if not public.is_admin() then
    raise exception 'Listę uczestników zmienia tylko administrator.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.wydarzenia w where w.id = p_wydarzenie_id) then
    raise exception 'Nie znaleziono wydarzenia.';
  end if;
  if jsonb_typeof(v_lista) <> 'array' then
    raise exception 'Nieprawidłowa lista uczestników.';
  end if;

  -- usunięci: byli w formularzu (p_znane), a nie ma ich na zapisywanej liście; miejsce z puli wraca
  with usunieci as (
    delete from public.wydarzenia_uczestnicy x
     where x.wydarzenie_id = p_wydarzenie_id
       and x.id in (select (e #>> '{}')::bigint from jsonb_array_elements(v_znane) e
                     where (e #>> '{}') ~ '^\d{1,18}$')
       and x.id not in (select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
                         where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$')
    returning x.pula_id
  )
  update public.wydarzenia_progi_cenowe p
     set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + s.n
    from (select pula_id, count(*)::integer as n from usunieci
           where pula_id is not null group by pula_id) s
   where p.id = s.pula_id;

  for v_el in select e from jsonb_array_elements(v_lista) e loop
    continue when jsonb_typeof(v_el) <> 'object';
    v_i := v_i + 1;
    v_status := coalesce(nullif(v_el ->> 'status_platnosci', ''), 'nieoplacone');
    if v_status not in ('nieoplacone', 'zadatek', 'calosc') then
      v_status := 'nieoplacone';
    end if;
    v_klient := null;
    if coalesce(v_el ->> 'id', '') ~ '^\d{1,18}$' then
      select k.id into v_klient from public.klienci k where k.id = (v_el ->> 'id')::bigint;
    end if;

    v_row := null;
    if coalesce(v_el ->> 'rowId', '') ~ '^\d{1,18}$' then
      update public.wydarzenia_uczestnicy x
         set status_platnosci = v_status,
             kolejnosc = v_i,
             klient_id = coalesce(v_klient, x.klient_id),
             imie = coalesce(nullif(trim(v_el ->> 'imie'), ''), x.imie),
             nazwisko = coalesce(trim(v_el ->> 'nazwisko'), x.nazwisko),
             email = coalesce(nullif(trim(v_el ->> 'email'), ''), x.email)
       where x.id = (v_el ->> 'rowId')::bigint and x.wydarzenie_id = p_wydarzenie_id
      returning x.id into v_row;
    end if;

    if v_row is null then
      insert into public.wydarzenia_uczestnicy (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, kolejnosc, zrodlo)
      values (p_wydarzenie_id, v_klient, coalesce(trim(v_el ->> 'imie'), ''), coalesce(trim(v_el ->> 'nazwisko'), ''),
              nullif(trim(coalesce(v_el ->> 'email', '')), ''), v_status, v_i, 'admin')
      returning id into v_row;
      v_nowe := v_nowe || v_row;
    end if;
  end loop;

  -- osoby zapisane w tym czasie online (nie było ich w formularzu) – na końcu listy
  update public.wydarzenia_uczestnicy x
     set kolejnosc = v_i + r.nr
    from (select y.id, row_number() over (order by y.kolejnosc, y.id)::integer as nr
            from public.wydarzenia_uczestnicy y
           where y.wydarzenie_id = p_wydarzenie_id
             and y.id not in (select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
                               where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$')
             and y.id not in (select (e #>> '{}')::bigint from jsonb_array_elements(v_znane) e
                               where (e #>> '{}') ~ '^\d{1,18}$')
             and y.id <> all (v_nowe)) r
   where x.id = r.id;

  return jsonb_build_object('ok', true, 'liczba', v_i);
end;
$$;
revoke all on function public.wydarzenie_uczestnicy_zapisz(bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.wydarzenie_uczestnicy_zapisz(bigint, jsonb, jsonb) to authenticated;

-- 11. Zapis pul cenowych przez administratora (formularz) w jednej operacji: istniejące pule zmieniane w miejscu
--     (zapisy online wiedzą, z której puli mają miejsce), usunięte – kasowane, nowe – dodawane. Liczba miejsc:
--     zmiana zrobiona w formularzu (wpisana − wczytana) dodawana do stanu w bazie, więc miejsca zajęte online
--     w czasie edycji nie wracają.
create or replace function public.wydarzenie_progi_zapisz(p_wydarzenie_id bigint, p_progi jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_progi jsonb := case when jsonb_typeof(p_progi) = 'array' then p_progi else '[]'::jsonb end;
  v_el jsonb;
  v_i integer := 0;
  v_id bigint;
  v_liczba integer;
  v_wczytana integer;
  v_pocz integer;
  v_do date;
  v_od date;
begin
  if not public.is_admin() then
    raise exception 'Pule cenowe zmienia tylko administrator.' using errcode = '42501';
  end if;
  perform 1 from public.wydarzenia w where w.id = p_wydarzenie_id for update;
  if not found then
    raise exception 'Nie znaleziono wydarzenia.';
  end if;

  delete from public.wydarzenia_progi_cenowe p
   where p.wydarzenie_id = p_wydarzenie_id
     and p.id not in (select (e ->> 'id')::bigint from jsonb_array_elements(v_progi) e
                       where jsonb_typeof(e) = 'object' and coalesce(e ->> 'id', '') ~ '^\d{1,18}$');

  for v_el in select e from jsonb_array_elements(v_progi) e loop
    continue when jsonb_typeof(v_el) <> 'object';
    continue when coalesce(trim(v_el ->> 'cena'), '') = '' or coalesce(v_el ->> 'data_do', '') !~ '^\d{4}-\d{2}-\d{2}$';
    v_i := v_i + 1;
    v_do := (v_el ->> 'data_do')::date;
    v_od := case when coalesce(v_el ->> 'data_od', '') ~ '^\d{4}-\d{2}-\d{2}$' then (v_el ->> 'data_od')::date end;
    v_liczba := greatest(0, coalesce(case when coalesce(v_el ->> 'liczba_miejsc', '') ~ '^-?\d{1,9}$'
                                          then (v_el ->> 'liczba_miejsc')::integer end, 0));
    v_wczytana := case when coalesce(v_el ->> 'liczba_wczytana', '') ~ '^-?\d{1,9}$' then (v_el ->> 'liczba_wczytana')::integer end;
    v_pocz := greatest(v_liczba, coalesce(case when coalesce(v_el ->> 'miejsca_poczatkowe', '') ~ '^\d{1,9}$'
                                               then (v_el ->> 'miejsca_poczatkowe')::integer end, 0));
    v_id := null;
    if coalesce(v_el ->> 'id', '') ~ '^\d{1,18}$' then
      update public.wydarzenia_progi_cenowe p
         set cena = trim(v_el ->> 'cena'), data_od = v_od, data_do = v_do, kolejnosc = v_i,
             liczba_miejsc = case when v_wczytana is null then v_liczba
                                  else greatest(0, coalesce(p.liczba_miejsc, 0) + v_liczba - v_wczytana) end,
             miejsca_poczatkowe = v_pocz
       where p.id = (v_el ->> 'id')::bigint and p.wydarzenie_id = p_wydarzenie_id
      returning p.id into v_id;
    end if;
    if v_id is null then
      insert into public.wydarzenia_progi_cenowe
        (wydarzenie_id, cena, data_od, data_do, liczba_miejsc, miejsca_poczatkowe, kolejnosc, wyprzedana_dnia)
      values (p_wydarzenie_id, trim(v_el ->> 'cena'), v_od, v_do, v_liczba, v_pocz, v_i,
              case when v_liczba <= 0 and coalesce(v_el ->> 'wyprzedana_dnia', '') ~ '^\d{4}-\d{2}-\d{2}$'
                   then (v_el ->> 'wyprzedana_dnia')::date end);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'liczba', v_i);
end;
$$;
revoke all on function public.wydarzenie_progi_zapisz(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.wydarzenie_progi_zapisz(bigint, jsonb) to authenticated;

-- 12. Harmonogram: wygasanie rezerwacji co 5 minut (tylko tam, gdzie jest pg_cron – na produkcji)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('wydarzenia-rezerwacje-wygas') where exists (select 1 from cron.job where jobname = 'wydarzenia-rezerwacje-wygas');
    perform cron.schedule('wydarzenia-rezerwacje-wygas', '*/5 * * * *', 'select public.wydarzenia_rezerwacje_wygas();');
  end if;
end;
$cron$;
