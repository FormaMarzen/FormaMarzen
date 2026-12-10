-- Cofnięcie: supabase/migrations/20261231220000_wydarzenia_umowa_obozu.sql (umowa obozu przy zapisie, krok B).
-- Płatność online i gotówka wracają do wersji bez umowy (jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql),
-- znika wybór wzoru w wydarzeniu i funkcje umowy obozu.
-- Tabele wydarzenia_umowy i wydarzenia_umowy_wzory ZOSTAJĄ (podpisane umowy to dokumenty – nie kasujemy ich).

drop trigger if exists wydarzenia_umowy_po_usunieciu_zapisu on public.wydarzenia_uczestnicy;
drop function if exists public.wydarzenia_umowy_po_usunieciu_zapisu();
drop function if exists public.wydarzenie_umowa_przygotuj(bigint);
drop function if exists public.wydarzenie_umowa_podpisz(bigint, boolean, boolean, boolean, text);

create or replace function public.wydarzenie_platnosc_przygotuj(p_uczestnik_id bigint, p_rodzaj text, p_kwota numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u record;
  v_klient bigint;
  v_rodzaj text := lower(trim(coalesce(p_rodzaj, '')));
  g jsonb;
  v_kwota numeric;
begin
  if v_rodzaj not in ('zadatek', 'calosc') then
    return jsonb_build_object('ok', false, 'powod', 'nieznany rodzaj wpłaty');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     and (x.klient_id in (select public.moje_id_klienta()) or x.platnik_id in (select public.moje_id_klienta()));
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono Twojego zapisu');
  end if;
  v_klient := case when u.klient_id in (select public.moje_id_klienta()) then u.klient_id else u.platnik_id end;
  if exists (select 1 from public.wydarzenia_uczestnicy x
              where x.wydarzenie_id = u.wydarzenie_id and (x.klient_id = v_klient or x.platnik_id = v_klient)
                and x.rezerwacja_do is not null and x.rezerwacja_do < now()
                and x.status_platnosci = 'nieoplacone' and x.wplacono = 0) then
    return jsonb_build_object('ok', false, 'powod', 'rezerwacja miejsca minęła – zapisz się ponownie');
  end if;
  g := public.wydarzenie_grupa_do_zaplaty(u.wydarzenie_id, v_klient, v_rodzaj);
  v_kwota := coalesce((g ->> 'kwota')::numeric, 0);
  if v_kwota <= 0 then
    return jsonb_build_object('ok', false, 'powod', case when v_rodzaj = 'zadatek' then 'zadatek nie jest już do zapłaty'
                                                          else 'wydarzenie jest już opłacone' end);
  end if;
  if round(coalesce(p_kwota, 0), 2) <> round(v_kwota, 2) then
    return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się (do zapłaty ' || to_char(v_kwota, 'FM999990.00') || ' zł)');
  end if;
  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'klient_id', v_klient,
                            'rodzaj', v_rodzaj, 'kwota', v_kwota, 'liczba', (g ->> 'liczba')::integer, 'osoby', g -> 'osoby',
                            'cena', u.cena, 'zadatek', u.zadatek, 'pula_id', u.pula_id,
                            'rabat_jednorazowy', u.rabat_jednorazowy, 'cena_opis', u.cena_opis, 'tytul', u.tytul);
end;
$$;
revoke all on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) to authenticated;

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

  if coalesce(u.klient_id, u.platnik_id) is not null then
    insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_portfel)
    values (coalesce(u.klient_id, u.platnik_id), 'wydarzenie_gotowka', v_kwota,
            'Wpłata za wydarzenie: ' || coalesce(u.tytul, '') || ' – '
              || case when v_zadatek then 'zadatek' when u.wplacono > 0 then 'reszta' else 'całość' end
              || case when u.klient_id is null then ' za ' || trim(u.imie || ' ' || u.nazwisko) else '' end
              || ' (' || to_char(v_kwota, 'FM999999990.00') || ' PLN) - Gotówka',
            0);
  end if;
  return wynik;
end;
$$;
revoke all on function public.wydarzenie_gotowka_wplata(bigint, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_gotowka_wplata(bigint, numeric) to authenticated;

drop function if exists public.wydarzenie_umowa_podpisana(bigint);
drop function if exists public.wydarzenie_umowa_wymagana(bigint);
drop function if exists public.wydarzenie_umowa_wypelnij(text, jsonb, numeric, numeric, text, timestamptz);
drop function if exists public.kwota_slownie(numeric);
drop function if exists public.kwota_slownie_3(integer);

alter table public.wydarzenia drop column if exists umowa_wzor_id;
