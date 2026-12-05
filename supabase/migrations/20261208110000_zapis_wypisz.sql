-- Ochrona danych klientów, etap 3c (05.12.2026): wypis z zajęć i zwrot wejścia przez funkcję w bazie.
-- Dotąd telefon najpierw usuwał zapis, a potem sam dopisywał wejście w profilu (całą listę karnetów ze swojej
-- kopii) – baza nie mogła sprawdzić, czy zwrot się należy. Teraz jedna funkcja robi oba kroki naraz:
--  * swój profil, trener albo administrator,
--  * klubowicz nie wypisze się z zajęć, które już się odbyły (wcześniejszy dzień),
--  * usuwa zapis (wszystkie warianty klucza daty) i TYLKO gdy zapis naprawdę był – zwraca 1 wejście
--    na wskazany karnet (nigdy ponad liczbę wejść z zakupu „poczatkoweWejsc”),
--  * opis karnetu „Wykorzystano…/Zarezerwowano…” wraca do „Ważny do: …” (inne opisy bez zmian).
-- Zwrot nie należy się za zajęcia z dostępu dodatkowego (strona przekazuje p_zwrot = false).

create or replace function public.zapis_wypisz(
  p_klient_id bigint, p_klucze text[], p_zapis_id bigint default null, p_zwrot boolean default true,
  p_indeks integer default null, p_karnet_id text default null, p_nazwa text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  obsluga boolean := public.is_admin() or public.is_trener();
  dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_klucz text;
  v_d date;
  n_usun integer := 0;
  v jsonb;
  k jsonb;
  i integer;
  idx integer := null;
  poz integer;
  pocz integer;
  status text;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'powod', 'brak logowania');
  end if;
  if p_klient_id is null or coalesce(array_length(p_klucze, 1), 0) = 0 then
    return jsonb_build_object('ok', false, 'powod', 'brak danych');
  end if;
  if not (obsluga or p_klient_id in (select public.moje_id_klienta())) then
    return jsonb_build_object('ok', false, 'powod', 'brak uprawnień');
  end if;

  -- klubowicz: nie z zajęć z poprzednich dni (zwrot wejścia za odbyty trening)
  if not obsluga then
    foreach v_klucz in array p_klucze loop
      v_d := public.karnet_data_zajec(v_klucz, dzis);
      if v_d is not null and v_d < dzis then
        return jsonb_build_object('ok', false, 'powod', 'zajęcia już się odbyły');
      end if;
    end loop;
  end if;

  with usuniete as (
    delete from public.zapisy_zajec z
     where z.klient_id = p_klient_id
       and (z.class_key = any (p_klucze) or (p_zapis_id is not null and z.id = p_zapis_id))
    returning z.id
  )
  select count(*) into n_usun from usuniete;

  if n_usun = 0 then
    return jsonb_build_object('ok', true, 'usunieto', 0, 'zwrocono', false, 'powod', 'brak zapisu');
  end if;
  if not coalesce(p_zwrot, true) then
    return jsonb_build_object('ok', true, 'usunieto', n_usun, 'zwrocono', false);
  end if;

  -- zwrot 1 wejścia na karnet wskazany przez stronę (numer na liście; gdy lista się zmieniła – po id/nazwie)
  select kl."karnetyKlubowicza" into v from public.klienci kl where kl.id = p_klient_id for update;
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      v := null;
    end;
  end if;
  if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) = 0 then
    return jsonb_build_object('ok', true, 'usunieto', n_usun, 'zwrocono', false, 'powod', 'brak karnetów');
  end if;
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
         and coalesce(jsonb_typeof(k -> 'pozostaloWejsc'), 'null') <> 'null' then
        idx := i;
        exit;
      end if;
    end loop;
  end if;
  if idx is null then
    return jsonb_build_object('ok', true, 'usunieto', n_usun, 'zwrocono', false, 'powod', 'nie znaleziono karnetu');
  end if;

  k := v -> idx;
  if coalesce(jsonb_typeof(k -> 'pozostaloWejsc'), 'null') = 'null' then
    return jsonb_build_object('ok', true, 'usunieto', n_usun, 'zwrocono', false, 'powod', 'karnet bez wejść');
  end if;
  poz := coalesce(substring(trim(k ->> 'pozostaloWejsc') from '^[+-]?[0-9]{1,9}')::integer, 0);
  pocz := substring(trim(coalesce(k ->> 'poczatkoweWejsc', '')) from '^[0-9]{1,9}')::integer;
  if pocz is not null and pocz > 0 and poz >= pocz then
    return jsonb_build_object('ok', true, 'usunieto', n_usun, 'zwrocono', false, 'powod', 'karnet ma już wszystkie wejścia');
  end if;

  status := k ->> 'statusTekst';
  if status is null or status ilike 'Wykorzystano%' or status ilike 'Zarezerwowano%' then
    status := case when coalesce(k ->> 'waznyDo', '') <> '' then 'Ważny do: ' || (k ->> 'waznyDo') else 'Aktywny' end;
  end if;
  k := k || jsonb_build_object('pozostaloWejsc', poz + 1, 'zeroEntriesGraceUntil', null, 'statusTekst', status);
  v := jsonb_set(v, array[idx::text], k);
  update public.klienci set "karnetyKlubowicza" = v where id = p_klient_id;

  return jsonb_build_object('ok', true, 'usunieto', n_usun, 'zwrocono', true, 'pozostalo', poz + 1, 'karnet', k);
end;
$$;
revoke all on function public.zapis_wypisz(bigint, text[], bigint, boolean, integer, text, text) from public, anon;
grant execute on function public.zapis_wypisz(bigint, text[], bigint, boolean, integer, text, text) to authenticated;
