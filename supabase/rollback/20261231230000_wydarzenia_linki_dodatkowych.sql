-- Cofnięcie: supabase/migrations/20261231230000_wydarzenia_linki_dodatkowych.sql (krok C – linki dla dodatkowych osób).
-- Znika tworzenie umów i linków dla dodatkowych osób, strona z linkiem, wygasanie po 2 dniach i oznaczanie zwrotów;
-- treść umowy i księgowanie wpłat wracają do wersji sprzed kroku C.
-- Kolumny i tabela linków ZOSTAJĄ (podpisane umowy i rozliczenia to dokumenty – nie kasujemy ich).

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('wydarzenia-linki-wygas') where exists (select 1 from cron.job where jobname = 'wydarzenia-linki-wygas');
  end if;
end;
$cron$;

drop trigger if exists wydarzenia_uczestnicy_umowa_dodatkowej on public.wydarzenia_uczestnicy;
drop function if exists public.wydarzenia_uczestnicy_umowa_dodatkowej();
drop function if exists public.wydarzenie_umowa_dodatkowej_utworz(bigint);
drop function if exists public.wydarzenie_umowa_link(text, jsonb);
drop function if exists public.wydarzenie_umowa_link_podpisz(text, text, text, text, text, text, text, text, boolean, boolean, boolean, boolean, text);
drop function if exists public.wydarzenie_linki_moje(bigint);
drop function if exists public.wydarzenie_zwrot_oznacz(bigint);
drop function if exists public.wydarzenia_linki_wygas(bigint);

-- treść umowy – jak w 20261231220000_wydarzenia_umowa_obozu.sql
create or replace function public.wydarzenie_umowa_wypelnij(p_tresc text, p_dane jsonb, p_cena numeric, p_zadatek numeric,
                                                            p_bonus text, p_zawarta timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(p_tresc,
    '{{DATA_ZAWARCIA}}', coalesce(to_char(p_zawarta at time zone 'Europe/Warsaw', 'DD.MM.YYYY'), '……………')),
    '{{UCZESTNIK}}', coalesce(nullif(trim(concat_ws(' ', p_dane ->> 'imie', p_dane ->> 'nazwisko')), ''), '……………')),
    '{{ADRES}}', coalesce(nullif(p_dane ->> 'adres', ''), '……………')),
    '{{PESEL}}', coalesce(nullif(p_dane ->> 'pesel', ''), '……………')),
    '{{DOWOD}}', coalesce(nullif(p_dane ->> 'nr_dowodu', ''), '……………')),
    '{{CENA_SLOWNIE}}', public.kwota_slownie(p_cena)),
    '{{CENA}}', replace(to_char(p_cena, 'FM999999990.00'), '.', ',')),
    '{{ZADATEK_SLOWNIE}}', public.kwota_slownie(coalesce(p_zadatek, 0))),
    '{{ZADATEK}}', replace(to_char(coalesce(p_zadatek, 0), 'FM999999990.00'), '.', ',')),
    '{{RESZTA}}', replace(to_char(greatest(p_cena - coalesce(p_zadatek, 0), 0), 'FM999999990.00'), '.', ',')),
    '{{BONUS}}', coalesce(p_bonus, ''));
$$;
revoke all on function public.wydarzenie_umowa_wypelnij(text, jsonb, numeric, numeric, text, timestamptz) from public, anon, authenticated;

-- księgowanie wpłaty – jak w 20261231170000_wydarzenia_koszulka_bonus.sql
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
                       else 'Całość opłacona – do zobaczenia!' end;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_odbiorca, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'tytul', w.tytul,
                            'status', v_status, 'wplacono', v_wplacono, 'cena', u.cena, 'klient_id', u.klient_id);
end;
$$;
revoke all on function public.wydarzenie_wplata_zaksieguj(bigint, numeric, text) from public, anon, authenticated;
