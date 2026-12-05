-- Ochrona danych klientów, etap 3b (05.12.2026): zapis na zajęcia zabiera wejście z karnetu przez funkcję w bazie.
-- Dotąd telefon (klubowicz, trener) sam zapisywał w profilu CAŁĄ listę karnetów ze swojej kopii – mógł nadpisać
-- nowsze zmiany (np. zakup, zwrot) albo dowolnie zmienić karnet. Teraz strona wybiera karnet jak dotąd (te same
-- zasady), a baza:
--  * sprawdza, czy to swój profil (albo trener / administrator) i czy zapis na te zajęcia naprawdę istnieje,
--  * blokuje profil na czas zmiany i zmienia TYLKO ten jeden karnet: wejść o 1 mniej (nigdy więcej),
--  * ustawia opis karnetu jak dotąd („Wykorzystano wejście/wejścia”, „Zarezerwowano wejścia (wygasa …)”).
-- Zmiana robiona przez funkcję nie trafia do dziennika obserwacji (etap 3a).

create or replace function public.karnet_zuzyj_wejscie(
  p_klient_id bigint, p_class_key text, p_indeks integer, p_karnet_id text default null, p_nazwa text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v jsonb;
  k jsonb;
  i integer;
  idx integer := null;
  poz integer;
  nast integer;
  cena numeric;
  cena_txt text;
  nazwa text;
  status text;
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if p_klient_id is null or coalesce(p_class_key, '') = '' then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  if not (public.is_admin() or public.is_trener()
          or p_klient_id in (select public.moje_id_klienta())) then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;
  if not exists (select 1 from public.zapisy_zajec z
                  where z.klient_id = p_klient_id and z.class_key = p_class_key) then
    return jsonb_build_object('ok', false, 'powod', 'brak zapisu na te zajęcia');
  end if;

  select kl."karnetyKlubowicza" into v from public.klienci kl where kl.id = p_klient_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'brak profilu');
  end if;
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      v := null;
    end;
  end if;
  if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) = 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak karnetów');
  end if;

  -- karnet wskazany przez stronę (numer na liście); gdy lista zmieniła się w międzyczasie – ten sam karnet po id/nazwie
  if p_indeks is not null and p_indeks >= 0 and p_indeks < jsonb_array_length(v) then
    k := v -> p_indeks;
    if jsonb_typeof(k) = 'object'
       and (p_karnet_id is null or coalesce(k ->> 'id', '') = p_karnet_id)
       and (p_nazwa is null or coalesce(k ->> 'nazwa', '') = p_nazwa) then
      idx := p_indeks;
    end if;
  end if;
  if idx is null and (p_karnet_id is not null or p_nazwa is not null) then
    for i in 0 .. jsonb_array_length(v) - 1 loop
      k := v -> i;
      if jsonb_typeof(k) = 'object'
         and (p_karnet_id is null or coalesce(k ->> 'id', '') = p_karnet_id)
         and (p_nazwa is null or coalesce(k ->> 'nazwa', '') = p_nazwa)
         and coalesce(substring(trim(coalesce(k ->> 'pozostaloWejsc', '')) from '^[+-]?[0-9]{1,9}')::integer, 0) > 0 then
        idx := i;
        exit;
      end if;
    end loop;
  end if;
  if idx is null then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono karnetu');
  end if;

  k := v -> idx;
  poz := substring(trim(coalesce(k ->> 'pozostaloWejsc', '')) from '^[+-]?[0-9]{1,9}')::integer;
  if poz is null or poz <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak wejść na karnecie');
  end if;
  nast := poz - 1;

  -- opis karnetu – jak dotąd na stronie
  status := k ->> 'statusTekst';
  if nast = 0 then
    cena_txt := substring(regexp_replace(coalesce(k ->> 'cena', '0'), '[^0-9.-]', '', 'g') from '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)');
    cena := coalesce(cena_txt::numeric, 0);
    nazwa := lower(coalesce(k ->> 'nazwa', ''));
    if cena <= 150 then
      status := case when (k -> 'poczatkoweWejsc') = '1'::jsonb or nazwa like '%1 wejście%' or nazwa like '%pojedyncz%'
                     then 'Wykorzystano wejście' else 'Wykorzystano wejścia' end;
    else
      status := 'Zarezerwowano wejścia (wygasa ' || coalesce(nullif(k ->> 'waznyDo', ''), dzis::text) || ')';
    end if;
  end if;

  k := k || jsonb_build_object('pozostaloWejsc', nast, 'zeroEntriesGraceUntil', null);
  if status is not null then
    k := k || jsonb_build_object('statusTekst', status);
  end if;
  v := jsonb_set(v, array[idx::text], k);
  update public.klienci set "karnetyKlubowicza" = v where id = p_klient_id;

  return jsonb_build_object('ok', true, 'indeks', idx, 'pozostalo', nast, 'karnet', k);
end;
$$;
revoke all on function public.karnet_zuzyj_wejscie(bigint, text, integer, text, text) from public, anon;
grant execute on function public.karnet_zuzyj_wejscie(bigint, text, integer, text, text) to authenticated;
