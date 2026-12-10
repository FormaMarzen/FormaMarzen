-- Przypomnienie o dopłacie reszty za wydarzenie – wysyła serwer (wiadomość na czacie + push), 10.12.2026
--
-- Decyzja właściciela (10.12.2026):
--  * przypomnienia wysyła system o określonej porze, a nie przeglądarka administratora po otwarciu zakładki Wydarzenia,
--  * 5 dni i 2 dni przed terminem dopłaty reszty („reszta_do”), od 9:00 czasu polskiego,
--  * do uczestników bez statusu „całość” (nieopłacone albo tylko zadatek),
--  * na razie bez kwoty – aplikacja nie zapisuje, po jakiej cenie (progu) i z jakim rabatem ktoś się zapisał;
--    kwotę dodamy, gdy każdy uczestnik będzie miał zapisaną swoją cenę (przebudowa płatności wydarzeń).
--
-- Jak to działa (tak samo jak przypomnienia o racie umowy, migracja 20261224090000):
--  * dziennik karnety_powiadomienia – nowe rodzaje 'wydarzenie_reszta_5' i 'wydarzenie_reszta_2'
--    (klucz: numer wydarzenia + termin dopłaty; zmiana terminu = nowe przypomnienie),
--  * wydarzenia_przypomnij_reszte(p_wykonaj, p_teraz) – serwer co godzinę (minuta 2), działa 9:00–21:59;
--    p_wykonaj = false – tylko lista (podgląd); true – dziennik, czat i prośba o push (/api/karnety-koniec).
--  * odbiorca: numer klienta zapisany przy uczestniku, a gdy go brak – klubowicz o tym samym adresie e-mail.
-- Cofnięcie: supabase/rollback/20261230090000_wydarzenia_przypomnienia_reszta.sql

-- 1. Nowe rodzaje wpisów w dzienniku
alter table public.karnety_powiadomienia drop constraint if exists karnety_powiadomienia_rodzaj_check;
alter table public.karnety_powiadomienia add constraint karnety_powiadomienia_rodzaj_check
  check (rodzaj in ('przed_koncem', 'ostatnie_wejscie', 'bufor', 'koniec', 'rata_termin', 'rata_ostatni_dzien',
                    'wydarzenie_reszta_5', 'wydarzenie_reszta_2'));

-- 2. Wyszukanie i wysyłka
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
  u jsonb;
  termin date;
  dni integer;
  v_rodzaj text;
  v_klucz text;
  v_tresc text;
  v_klient bigint;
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
    select e.id, e.tytul, e.reszta_do, e.uczestnicy
      from public.wydarzenia e
     where e.reszta_do ~ '^\d{4}-\d{2}-\d{2}'
       and jsonb_typeof(e.uczestnicy) = 'array'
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

    if dni = 5 then
      v_tresc := '⚠️ Przypomnienie o płatności: za 5 dni (' || to_char(termin, 'DD.MM.YYYY')
              || ') mija termin dopłaty reszty za wydarzenie „' || v_tytul || '”. Prosimy o wpłatę.';
    else
      v_tresc := '🚨 Pilne przypomnienie: za 2 dni (' || to_char(termin, 'DD.MM.YYYY')
              || ') mija ostateczny termin dopłaty reszty za wydarzenie „' || v_tytul || '”.';
    end if;

    for u in select x from jsonb_array_elements(w.uczestnicy) x loop
      continue when jsonb_typeof(u) <> 'object' or coalesce(u ->> 'status_platnosci', 'nieoplacone') = 'calosc';
      v_klient := null;
      if coalesce(u ->> 'id', '') ~ '^\d{1,18}$' then
        select k.id into v_klient from public.klienci k where k.id = (u ->> 'id')::bigint;
      end if;
      if v_klient is null and nullif(trim(coalesce(u ->> 'email', '')), '') is not null then
        select k.id into v_klient from public.klienci k
         where lower(trim(k."E-mail")) = lower(trim(u ->> 'email'))
         order by k.id limit 1;
      end if;
      continue when v_klient is null or v_klient in (5000, 999999999);
      continue when exists (select 1 from public.karnety_powiadomienia p
                             where p.klient_id = v_klient and p.rodzaj = v_rodzaj and p.klucz = v_klucz);
      continue when lista @> jsonb_build_array(jsonb_build_object('klient_id', v_klient, 'klucz', v_klucz));

      lista := lista || jsonb_build_array(jsonb_build_object('klient_id', v_klient, 'rodzaj', v_rodzaj, 'klucz', v_klucz,
                                                             'karnet', v_tytul, 'tresc', v_tresc));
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

-- 3. Harmonogram: co godzinę, minuta 2 (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('wydarzenia-przypomnienia-reszta') where exists (select 1 from cron.job where jobname = 'wydarzenia-przypomnienia-reszta');
    perform cron.schedule('wydarzenia-przypomnienia-reszta', '2 * * * *', 'select public.wydarzenia_przypomnij_reszte(true);');
  end if;
end;
$cron$;
