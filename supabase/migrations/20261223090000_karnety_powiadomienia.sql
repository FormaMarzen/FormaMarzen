-- Powiadomienia o końcu karnetu – wysyła serwer (push + wiadomość na czacie), 09.12.2026
--
-- Decyzje właściciela (09.12.2026):
--  * 3 dni przed końcem ważności (karnety czasowe i na wejścia z datą): „kończy się DD.MM, kup kolejny…”,
--  * zostało ostatnie wejście (karnety na wejścia): „zostało ostatnie wejście…”,
--  * dzień bufora (karnety powyżej 150 zł, dzień po końcu): „masz czas do końca dnia, żeby nie stracić ciągłości,
--    rabatu X% i bonusu w portfelu”,
--  * karnety do 150 zł (bez bufora): w dniu końca – „kończy się dziś” / „wykorzystano wszystkie wejścia”,
--  * wysyłka od 9:00 do 21:59 czasu polskiego, każda wiadomość tylko raz dla danego karnetu,
--  * bez wiadomości, gdy klubowicz ma już inny ważny albo kupiony następny karnet,
--  * pomijane: umowy 12M (własne zasady rat i przedłużenia), Medicover, karnety zawieszone i oczekujące,
--  * push i wiadomość na czacie, kliknięcie otwiera zakładkę Karnet; w treści prawdziwy rabat i bonus.
--
-- Jak to działa:
--  * karnety_powiadomienia – dziennik wysłanych wiadomości (jedna na klubowicza, rodzaj i karnet); czyta administrator,
--  * karnety_powiadomienia_wyslij(p_wykonaj, p_teraz) – serwer co godzinę (minuta 23, po przeliczeniu bufora o minucie 7):
--    p_wykonaj = false – tylko lista (podgląd); true – zapis w dzienniku, wiadomość na czacie i prośba do aplikacji
--    o push (/api/karnety-koniec, klucz harmonogramu z sejfu – jak urodziny i Medicover).
-- Cofnięcie: supabase/rollback/20261223090000_karnety_powiadomienia.sql

-- 1. Dziennik wysłanych powiadomień
create table if not exists public.karnety_powiadomienia (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  klient_id bigint not null,
  rodzaj text not null check (rodzaj in ('przed_koncem', 'ostatnie_wejscie', 'bufor', 'koniec')),
  klucz text not null,
  karnet text,
  tresc text not null,
  push_at timestamptz,
  unique (klient_id, rodzaj, klucz)
);
create index if not exists karnety_powiadomienia_data on public.karnety_powiadomienia (created_at desc);
alter table public.karnety_powiadomienia enable row level security;
revoke all on table public.karnety_powiadomienia from anon, authenticated;
grant select on table public.karnety_powiadomienia to authenticated;
drop policy if exists "karnety_powiadomienia: odczyt admin" on public.karnety_powiadomienia;
create policy "karnety_powiadomienia: odczyt admin" on public.karnety_powiadomienia
  for select to authenticated using (public.is_admin());

-- 2. Wyszukanie i wysyłka
create or replace function public.karnety_powiadomienia_wyslij(p_wykonaj boolean default true, p_teraz timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (p_teraz at time zone 'Europe/Warsaw')::date;
  godz integer := extract(hour from (p_teraz at time zone 'Europe/Warsaw'))::integer;
  c record;
  v jsonb;
  k jsonb;
  x jsonb;
  i integer;
  j integer;
  v_nazwa text;
  v_id text;
  wazny_do date;
  wazny_od date;
  cena numeric;
  z_buforem boolean;
  ilosc boolean;
  poz integer;
  pocz integer;
  inny boolean;
  stal numeric;
  v_rabat numeric;
  v_liczba integer;
  v_bonus numeric;
  v_rodzaj text;
  v_klucz text;
  v_tresc text;
  dni integer;
  straty text[];
  lista jsonb := '[]'::jsonb;
  v_ids bigint[];
  v_tok text;
begin
  -- poza godzinami 9:00–21:59 nic nie wysyłamy (podgląd też jest pusty, żeby pokazywał to, co poszłoby teraz)
  if godz < 9 or godz > 21 then
    return jsonb_build_object('wykonano', p_wykonaj, 'godzina', godz, 'liczba', 0, 'lista', '[]'::jsonb, 'poza_godzinami', true);
  end if;

  for c in
    select kl.id, kl."karnetyKlubowicza" as karnety, coalesce(kl.portfel_bonus, 0) as bonus, kl.rabat, kl.discount,
           kl.system_discount_offset,
           coalesce(kl."hasLostContinuity", false) or coalesce(kl.has_lost_continuity, false) as utracona
      from public.klienci kl
     where kl.id not in (5000, 999999999)
       and kl."karnetyKlubowicza" is not null
       and jsonb_typeof(kl."karnetyKlubowicza") in ('array', 'string')
     order by kl.id
  loop
    v := c.karnety;
    if jsonb_typeof(v) = 'string' then
      begin
        v := (v #>> '{}')::jsonb;
      exception when others then
        continue;
      end;
    end if;
    if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) = 0 then
      continue;
    end if;

    -- rabat na następny karnet (jak przy zakupie): stały rabat albo poziom za ciągłość (2, 4, potem +1, najwyżej 25%)
    stal := coalesce(nullif(regexp_replace(coalesce(c.discount, ''), '[^0-9.]', '', 'g'), '')::numeric, 0);
    v_rabat := 0;
    if stal > 0 then
      v_rabat := stal;
    elsif not c.utracona then
      select coalesce(max(coalesce(substring(y ->> 'cykl' from '^[0-9]{1,4}')::integer, 1)), 0) into v_liczba
        from jsonb_array_elements(v) y
       where jsonb_typeof(y) = 'object' and not public.umowa_karnet(y)
         and coalesce(public.portfel_liczba(y ->> 'cena'), 0) > 150;
      if v_liczba > 0 then
        v_rabat := least(25, greatest(coalesce(c.rabat, 0),
          case when v_liczba = 1 then 2 when v_liczba = 2 then 4 else least(25, 4 + (v_liczba - 2)) end
            + coalesce(c.system_discount_offset, 0), 0));
      end if;
    end if;
    v_bonus := round(c.bonus, 2);

    for i in 0 .. jsonb_array_length(v) - 1 loop
      k := v -> i;
      continue when jsonb_typeof(k) <> 'object';
      v_nazwa := coalesce(nullif(k ->> 'nazwa', ''), nullif(k ->> 'pass', ''), 'karnet');
      -- pomijane: umowy 12M, Medicover, zawieszone i oczekujące
      continue when public.umowa_karnet(k);
      continue when lower(v_nazwa) like '%medicover%';
      continue when coalesce(k ->> 'zawieszonyOd', '') <> '';
      wazny_do := public.karnet_data(k ->> 'waznyDo');
      continue when wazny_do is null;
      wazny_od := coalesce(public.karnet_data(k ->> 'waznyOd'),
                           public.karnet_data(substring(coalesce(k ->> 'statusTekst', '') from '(?i)wa[żz]ny\s+od:\s*([0-9]{4}-[0-9]{2}-[0-9]{2})')));
      continue when (wazny_od is not null and wazny_od > dzis) or coalesce(k ->> 'statusTekst', '') ilike '%oczekuj%';

      v_id := coalesce(nullif(k ->> 'id', ''), v_nazwa);
      -- cena jak przy buforze: z katalogu, a gdy go brak – z karnetu
      select kk.cena into cena from public.katalog_karnetow kk
       where lower(trim(kk.nazwa)) = lower(trim(v_nazwa)) order by kk.id limit 1;
      if not found then
        cena := null;
      end if;
      cena := coalesce(cena, public.portfel_liczba(k ->> 'cena'), 0);
      z_buforem := cena > 150;
      ilosc := public.automat_karnet_ilosciowy(k) and coalesce(k ->> 'pozostaloWejsc', '') ~ '^\s*[+-]?[0-9]{1,9}';
      poz := case when ilosc then substring(trim(k ->> 'pozostaloWejsc') from '^[+-]?[0-9]{1,9}')::integer end;
      pocz := substring(coalesce(k ->> 'poczatkoweWejsc', '') from '^\s*([0-9]{1,6})')::integer;

      -- inny ważny (albo już kupiony następny) karnet – bez przypominania
      inny := false;
      for j in 0 .. jsonb_array_length(v) - 1 loop
        continue when j = i;
        x := v -> j;
        continue when jsonb_typeof(x) <> 'object';
        if public.umowa_karnet(x)
           or (public.karnet_data(x ->> 'waznyDo') >= dzis
               and coalesce(x ->> 'buforDo', '') = '' and coalesce(x ->> 'koniecKarnetu', '') = ''
               and not (public.automat_karnet_ilosciowy(x)
                        and coalesce(substring(trim(coalesce(x ->> 'pozostaloWejsc', '')) from '^[+-]?[0-9]{1,9}')::integer, 1) <= 0)) then
          inny := true;
          exit;
        end if;
      end loop;
      continue when inny;

      v_rodzaj := null;
      if z_buforem and public.karnet_data(k ->> 'buforDo') = dzis then
        -- dzień bufora (dzień po końcu karnetu powyżej 150 zł)
        v_rodzaj := 'bufor';
        v_klucz := v_id || ':' || dzis::text;
        straty := array['ciągłości'];
        if v_rabat > 0 then
          straty := straty || ('rabatu ' || trim_scale(v_rabat)::text || '%');
        end if;
        if v_bonus > 0 then
          straty := straty || ('bonusu ' || public.portfel_tekst(v_bonus) || ' w portfelu');
        end if;
        v_tresc := '⚠️ Twój karnet „' || v_nazwa || '” się skończył. Masz czas do końca dnia (' || to_char(dzis, 'DD.MM')
                 || '), żeby kupić nowy i nie stracić '
                 || case when array_length(straty, 1) = 1 then straty[1]
                         else array_to_string(straty[1:array_length(straty, 1) - 1], ', ') || ' i ' || straty[array_length(straty, 1)] end
                 || '. Kupisz go w zakładce Karnet.';
      elsif not z_buforem and public.karnet_data(k ->> 'koniecKarnetu') = dzis then
        -- karnet do 150 zł: wejścia wykorzystane, ostatni trening dziś się odbył – jutro karnet zniknie
        v_rodzaj := 'koniec';
        v_klucz := v_id || ':' || wazny_do::text;
        v_tresc := '🎟️ Wykorzystano wszystkie wejścia z karnetu „' || v_nazwa || '”. Nowy karnet kupisz w zakładce Karnet.';
      elsif not z_buforem and wazny_do = dzis and not (ilosc and poz <= 0) then
        v_rodzaj := 'koniec';
        v_klucz := v_id || ':' || wazny_do::text;
        v_tresc := '⏳ Twój karnet „' || v_nazwa || '” kończy się dziś.'
                 || case when ilosc and poz = 1 then ' Niewykorzystane wejście przepadnie.'
                         when ilosc and poz > 1 then ' Niewykorzystane wejścia (' || poz || ') przepadną.' else '' end
                 || ' Nowy karnet kupisz w zakładce Karnet.';
      elsif wazny_do - dzis between 1 and 3 and coalesce(k ->> 'buforDo', '') = '' and coalesce(k ->> 'koniecKarnetu', '') = ''
            and not (ilosc and poz <= 0) then
        v_rodzaj := 'przed_koncem';
        v_klucz := v_id || ':' || wazny_do::text;
        dni := wazny_do - dzis;
        v_tresc := '⏳ Twój karnet „' || v_nazwa || '” kończy się ' || to_char(wazny_do, 'DD.MM')
                 || case when dni = 1 then ' (jutro).' else ' (za ' || dni || ' dni).' end
                 || case when ilosc and poz = 1 then ' Zostało Ci 1 wejście – po tej dacie przepadnie.'
                         when ilosc and poz % 10 between 2 and 4 and poz % 100 not between 12 and 14
                           then ' Zostały Ci ' || poz || ' wejścia – po tej dacie przepadną.'
                         when ilosc and poz > 0 then ' Zostało Ci ' || poz || ' wejść – po tej dacie przepadną.'
                         else '' end
                 || case when z_buforem then ' Kup kolejny w zakładce Karnet, żeby zachować ciągłość'
                         || case when v_rabat > 0 then ' i rabat ' || trim_scale(v_rabat)::text || '%' else '' end || '.'
                         else ' Kolejny kupisz w zakładce Karnet.' end;
      elsif ilosc and poz = 1 and coalesce(pocz, 2) > 1 and wazny_do - dzis > 3 and coalesce(k ->> 'buforDo', '') = '' then
        v_rodzaj := 'ostatnie_wejscie';
        v_klucz := v_id || ':' || wazny_do::text;
        v_tresc := '🎟️ W karnecie „' || v_nazwa || '” zostało ostatnie wejście.'
                 || case when z_buforem then ' Kup kolejny w zakładce Karnet, żeby zachować ciągłość'
                         || case when v_rabat > 0 then ' i rabat ' || trim_scale(v_rabat)::text || '%' else '' end || '.'
                         else ' Kolejny kupisz w zakładce Karnet.' end;
      end if;

      continue when v_rodzaj is null;
      continue when exists (select 1 from public.karnety_powiadomienia p
                             where p.klient_id = c.id and p.rodzaj = v_rodzaj and p.klucz = v_klucz);
      lista := lista || jsonb_build_array(jsonb_build_object('klient_id', c.id, 'rodzaj', v_rodzaj, 'klucz', v_klucz,
                                                             'karnet', v_nazwa, 'tresc', v_tresc));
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
revoke all on function public.karnety_powiadomienia_wyslij(boolean, timestamptz) from public, anon, authenticated;

-- 3. Harmonogram: co godzinę, minuta 23 (tylko tam, gdzie jest pg_cron – na produkcji; baza testowa go nie ma)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('karnety-powiadomienia') where exists (select 1 from cron.job where jobname = 'karnety-powiadomienia');
    perform cron.schedule('karnety-powiadomienia', '23 * * * *', 'select public.karnety_powiadomienia_wyslij(true);');
  end if;
end;
$cron$;
