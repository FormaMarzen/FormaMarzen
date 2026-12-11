-- W1 (11.12.2026): podwójna płatność za wydarzenie – nadpłata do zwrotu.
-- Dwie płatności online rozpoczęte naraz (np. dwie karty przeglądarki) przechodzą obie i baza księguje obie wpłaty.
-- Teraz: wpłata ponad cenę zapisuje „nadpłatę do zwrotu” (kolumna nadplata), klubowicz dostaje o niej wiadomość na czacie,
-- a administrator po oddaniu pieniędzy klika „Zwrot oddany” (funkcja wydarzenie_nadplata_zwrot_oznacz):
-- wpłata wraca do ceny, nadpłata = 0, zapisane kiedy, kto i ile zwrócono.
-- Cofnięcie: supabase/rollback/20261231256000_wydarzenia_nadplata.sql

-- 1. Kolumny nadpłaty (zmienia je tylko baza i administrator – zasady tabeli bez zmian)
alter table public.wydarzenia_uczestnicy add column if not exists nadplata numeric not null default 0;
alter table public.wydarzenia_uczestnicy add column if not exists nadplata_zwrocono numeric not null default 0;
alter table public.wydarzenia_uczestnicy add column if not exists nadplata_zwrot_at timestamptz;
alter table public.wydarzenia_uczestnicy add column if not exists nadplata_zwrot_przez text;

-- 2. Księgowanie wpłaty – jak w 20261231230000_wydarzenia_linki_dodatkowych.sql, plus nadpłata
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
         wplacono_gotowka = round(x.wplacono_gotowka + case when p_sposob = 'gotowka' then greatest(coalesce(p_kwota, 0), 0) else 0 end, 2)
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


-- 3. Administrator: zwrot nadpłaty oddany
create or replace function public.wydarzenie_nadplata_zwrot_oznacz(p_uczestnik_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  v_tytul text;
  v_odbiorca bigint;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Zwrot oznacza tylko administrator.');
  end if;
  select * into u from public.wydarzenia_uczestnicy x where x.id = p_uczestnik_id for update;
  if not found or coalesce(u.nadplata, 0) <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Przy tym uczestniku nie ma nadpłaty do zwrotu.');
  end if;
  update public.wydarzenia_uczestnicy x
     set wplacono = round(x.wplacono - u.nadplata, 2),
         wplacono_gotowka = least(x.wplacono_gotowka, round(x.wplacono - u.nadplata, 2)),
         nadplata = 0,
         nadplata_zwrocono = round(x.nadplata_zwrocono + u.nadplata, 2),
         nadplata_zwrot_at = now(),
         nadplata_zwrot_przez = nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
   where x.id = u.id;
  select e.tytul into v_tytul from public.wydarzenia e where e.id = u.wydarzenie_id;
  v_odbiorca := coalesce(u.klient_id, u.platnik_id);
  if v_odbiorca is not null then
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_odbiorca, null,
            '💸 Zwrot nadpłaty ' || to_char(u.nadplata, 'FM999990.00') || ' zł'
            || case when u.klient_id is null then ' za „' || trim(u.imie || ' ' || u.nazwisko) || '”' else '' end
            || ' („' || coalesce(nullif(trim(v_tytul), ''), 'wydarzenie') || '”) został oddany.',
            false, false, '{}'::jsonb);
  end if;
  return jsonb_build_object('ok', true, 'zwrocono', u.nadplata);
end;
$$;
revoke all on function public.wydarzenie_nadplata_zwrot_oznacz(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_nadplata_zwrot_oznacz(bigint) to authenticated;
