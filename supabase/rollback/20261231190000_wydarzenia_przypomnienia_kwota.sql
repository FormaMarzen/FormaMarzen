-- Cofnięcie 20261231190000_wydarzenia_przypomnienia_kwota.sql:
-- wydarzenia_przypomnij_reszte jak w 20261231100000_wydarzenia_uczestnicy.sql (bez kwoty, bez dodatkowych osób).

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
  u record;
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

    if dni = 5 then
      v_tresc := '⚠️ Przypomnienie o płatności: za 5 dni (' || to_char(termin, 'DD.MM.YYYY')
              || ') mija termin dopłaty reszty za wydarzenie „' || v_tytul || '”. Prosimy o wpłatę.';
    else
      v_tresc := '🚨 Pilne przypomnienie: za 2 dni (' || to_char(termin, 'DD.MM.YYYY')
              || ') mija ostateczny termin dopłaty reszty za wydarzenie „' || v_tytul || '”.';
    end if;

    for u in
      select x.klient_id, x.email
        from public.wydarzenia_uczestnicy x
       where x.wydarzenie_id = w.id and x.status_platnosci <> 'calosc'
       order by x.kolejnosc, x.id
    loop
      v_klient := null;
      if u.klient_id is not null then
        select k.id into v_klient from public.klienci k where k.id = u.klient_id;
      end if;
      if v_klient is null and nullif(trim(coalesce(u.email, '')), '') is not null then
        select k.id into v_klient from public.klienci k
         where lower(trim(k."E-mail")) = lower(trim(u.email))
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
