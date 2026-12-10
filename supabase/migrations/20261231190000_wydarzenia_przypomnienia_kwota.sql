-- Wydarzenia: przypomnienie o dopłacie reszty z kwotą (krok 6 przebudowy Wydarzeń), 10.12.2026
--
-- Przed zmianą (20261231100000_wydarzenia_uczestnicy.sql) serwer przypominał 5 i 2 dni przed terminem dopłaty
-- (wydarzenia.reszta_do) bez kwoty, każdemu uczestnikowi z kontem osobno. Dodatkowe osoby (bez konta, krok 5c) były
-- pomijane, więc zapisujący, który za nie płaci, nie dostawał przypomnienia, gdy sam miał już całość.
--
-- Po zmianie (wydarzenia_przypomnij_reszte, harmonogram i pora bez zmian – co godzinę, 9:00–21:59, 5 i 2 dni przed):
--  * jedno przypomnienie dla osoby, która płaci: za siebie i za swoje dodatkowe osoby (płatnik_id),
--  * w treści kwota do dopłaty (cena − wpłacono, razem za wszystkie osoby; cena zawiera koszulkę z bonusu),
--    a przy dodatkowych osobach – kogo dotyczy („Ty, Anna Kowalska”); osoba bez ceny – treść bez kwoty,
--  * pomijane: osoby z całością, rezerwacje w toku (czekające na pierwszą wpłatę – mają własny termin),
--  * podpowiedź: online w zakładce Wydarzenia albo gotówką w klubie,
--  * dziennik karnety_powiadomienia jak dotąd (rodzaj wydarzenie_reszta_5 / _2, klucz: wydarzenie + termin) –
--    kto dostał już przypomnienie w starej wersji, nie dostanie drugiego.
-- Cofnięcie: supabase/rollback/20261231190000_wydarzenia_przypomnienia_kwota.sql

create or replace function public.wydarzenia_przypomnij_reszte(p_wykonaj boolean default true, p_teraz timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (p_teraz at time zone 'Europe/Warsaw')::date;
  godz integer := extract(hour from (p_teraz at time zone 'Europe/Warsaw'))::integer;
  w record;
  g record;
  termin date;
  dni integer;
  v_rodzaj text;
  v_klucz text;
  v_tresc text;
  v_kwota text;
  v_tytul text;
  lista jsonb := '[]'::jsonb;
  v_ids bigint[];
  v_tok text;
begin
  -- tylko 9:00–21:59 (podgląd o innej porze jest pusty)
  if godz < 9 or godz > 21 then
    return jsonb_build_object('wykonano', p_wykonaj, 'godzina', godz, 'liczba', 0, 'lista', '[]'::jsonb, 'poza_terminem', true);
  end if;

  for w in
    select e.id, e.tytul, e.reszta_do
      from public.wydarzenia e
     where e.reszta_do ~ '^\d{4}-\d{2}-\d{2}'
     order by e.id
  loop
    begin
      termin := substring(w.reszta_do from 1 for 10)::date;
    exception when others then
      continue;
    end;
    dni := termin - dzis;
    continue when dni not in (5, 2);
    v_rodzaj := 'wydarzenie_reszta_' || dni;
    v_klucz := w.id || '_' || to_char(termin, 'YYYY-MM-DD');
    v_tytul := coalesce(nullif(trim(w.tytul), ''), 'wydarzenie');

    -- osoby do dopłaty, zebrane po tym, kto płaci: uczestnik z kontem, zapisujący (dodatkowa osoba) albo klubowicz
    -- o tym samym adresie e-mail (wpis ręczny bez konta)
    for g in
      select o.odbiorca,
             bool_or(x.cena is null) as bez_ceny,
             coalesce(sum(greatest(coalesce(x.cena, 0) - coalesce(x.wplacono, 0), 0)), 0) as kwota,
             bool_or(x.klient_id is null and x.platnik_id is not null) as sa_dodatkowe,
             string_agg(case when x.klient_id is null and x.platnik_id is not null
                             then nullif(trim(coalesce(x.imie, '') || ' ' || coalesce(x.nazwisko, '')), '')
                             else 'Ty' end, ', '
                        order by (x.klient_id is null and x.platnik_id is not null), x.kolejnosc, x.id) as osoby
        from public.wydarzenia_uczestnicy x
        cross join lateral (
          select coalesce(x.klient_id, x.platnik_id,
                          (select k.id from public.klienci k
                            where nullif(trim(coalesce(x.email, '')), '') is not null
                              and lower(trim(k."E-mail")) = lower(trim(x.email))
                            order by k.id limit 1)) as odbiorca
        ) o
       where x.wydarzenie_id = w.id
         and x.status_platnosci <> 'calosc'
         and (x.cena is null or x.cena > coalesce(x.wplacono, 0))
         and not (x.rezerwacja_do is not null and x.status_platnosci = 'nieoplacone' and coalesce(x.wplacono, 0) = 0)
         and o.odbiorca is not null and o.odbiorca not in (5000, 999999999)
       group by o.odbiorca
       order by o.odbiorca
    loop
      continue when exists (select 1 from public.karnety_powiadomienia p
                             where p.klient_id = g.odbiorca and p.rodzaj = v_rodzaj and p.klucz = v_klucz);

      v_kwota := case when not g.bez_ceny and g.kwota > 0
                      then ' Do dopłaty: ' || to_char(g.kwota, 'FM999990.00') || ' zł'
                           || case when g.sa_dodatkowe and g.osoby is not null then ' (' || g.osoby || ')' else '' end || '.'
                      when g.sa_dodatkowe and g.osoby is not null
                      then ' Dotyczy: ' || g.osoby || '.'
                      else '' end;
      if dni = 5 then
        v_tresc := '⚠️ Przypomnienie o płatności: za 5 dni (' || to_char(termin, 'DD.MM.YYYY')
                || ') mija termin dopłaty reszty za wydarzenie „' || v_tytul || '”.';
      else
        v_tresc := '🚨 Pilne przypomnienie: za 2 dni (' || to_char(termin, 'DD.MM.YYYY')
                || ') mija ostateczny termin dopłaty reszty za wydarzenie „' || v_tytul || '”.';
      end if;
      v_tresc := v_tresc || v_kwota || ' Zapłacisz online w zakładce Wydarzenia albo gotówką w klubie.';

      lista := lista || jsonb_build_array(jsonb_build_object('klient_id', g.odbiorca, 'rodzaj', v_rodzaj, 'klucz', v_klucz,
                                                             'karnet', v_tytul, 'tresc', v_tresc,
                                                             'kwota', case when g.bez_ceny then null else g.kwota end));
    end loop;
  end loop;

  if not p_wykonaj or jsonb_array_length(lista) = 0 then
    return jsonb_build_object('wykonano', p_wykonaj, 'godzina', godz, 'liczba', jsonb_array_length(lista), 'lista', lista);
  end if;

  -- zapis w dzienniku (drugi raz ten sam klucz – pomijany) i wiadomość na czacie tylko dla nowych wpisów
  with nowe as (
    insert into public.karnety_powiadomienia (klient_id, rodzaj, klucz, karnet, tresc)
    select (y ->> 'klient_id')::bigint, y ->> 'rodzaj', y ->> 'klucz', y ->> 'karnet', y ->> 'tresc'
      from jsonb_array_elements(lista) y
    on conflict do nothing
    returning id, klient_id, tresc
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, n.klient_id, null, n.tresc, false, false, '{}'::jsonb
      from nowe n
    returning 1
  )
  select array_agg(n.id) into v_ids from nowe n;

  -- powiadomienie push przez aplikację (tylko tam, gdzie baza może wysyłać zapytania – na produkcji)
  if coalesce(array_length(v_ids, 1), 0) > 0 and exists (select 1 from pg_extension where extname = 'pg_net') then
    v_tok := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
    if v_tok is not null then
      perform net.http_post(
        url := 'https://forma-marzen.vercel.app/api/karnety-koniec',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', v_tok),
        body := jsonb_build_object('wpisy', to_jsonb(v_ids)),
        timeout_milliseconds := 60000
      );
    end if;
  end if;

  return jsonb_build_object('wykonano', true, 'godzina', godz, 'liczba', coalesce(array_length(v_ids, 1), 0), 'lista', lista);
end;
$$;
revoke all on function public.wydarzenia_przypomnij_reszte(boolean, timestamptz) from public, anon, authenticated;
