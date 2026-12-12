-- Karnet Medicover – ramka w profilu klubowicza (panel admina), decyzja właściciela z 12.12.2026:
--  * przy karnecie Medicover widać daty, które liczy automat (zakup, ostatni trening, najbliższy zapis,
--    termin usunięcia, jeśli nie będzie treningu, i powód),
--  * admin może ręcznie ustawić „ochronę do” (automat nie usuwa karnetu do tej daty włącznie) albo ją zdjąć,
--  * ochrona dotyczy konkretnego karnetu (kolumna karnet_id) – nowy karnet Medicover jej nie dziedziczy.
-- Zmiany: medicover_wyjatki + karnet_id (klucz: klient + karnet), medicover_do_usuniecia sprawdza też karnet,
-- nowe funkcje tylko dla admina: medicover_stan (odczyt) i medicover_ochrona_ustaw (zapis + wpis w historii).
-- medicover_usun, harmonogram (pg_cron „medicover” 6:17 UTC), strażnik profilu i wiadomości – bez zmian.
-- Cofnięcie: supabase/rollback/20261231282000_medicover_ochrona_karnetu.sql

-- 1. Wyjątek przypięty do konkretnego karnetu
alter table public.medicover_wyjatki add column if not exists karnet_id text;
update public.medicover_wyjatki w
   set karnet_id = (
     select x ->> 'id'
       from public.klienci c,
            jsonb_array_elements(case when jsonb_typeof(public.karnet_lista_json(c."karnetyKlubowicza")) = 'array'
                                      then public.karnet_lista_json(c."karnetyKlubowicza") else '[]'::jsonb end) x
      where c.id = w.klient_id and jsonb_typeof(x) = 'object' and public.medicover_karnet(x)
        and coalesce(x ->> 'id', '') <> ''
      order by public.karnet_data(x ->> 'waznyDo') desc nulls last
      limit 1)
 where w.karnet_id is null;
-- wyjątek osoby, która nie ma już karnetu Medicover, nic nie chroni
delete from public.medicover_wyjatki where karnet_id is null;
alter table public.medicover_wyjatki alter column karnet_id set not null;
alter table public.medicover_wyjatki drop constraint if exists medicover_wyjatki_pkey;
alter table public.medicover_wyjatki add primary key (klient_id, karnet_id);
alter table public.medicover_wyjatki add column if not exists zmieniono timestamptz not null default now();

-- 2. Lista do usunięcia (podgląd) – bez karnetu z ważną ochroną
create or replace function public.medicover_do_usuniecia(p_teraz timestamptz default now())
returns table (klient_id bigint, karnet_id text, zakup date, ostatnia_obecnosc date, koniec_zawieszenia date, powod text)
language sql
stable
security definer
set search_path to ''
as $$
  with dzis as (
    select (p_teraz at time zone 'Europe/Warsaw')::date as d
  ), mk as (
    select c.id::bigint as klient_id, x ->> 'id' as karnet_id,
           coalesce(public.karnet_data(x ->> 'dataZakupu'),
                    case when (x ->> 'id') ~ '^1[0-9]{12}$'
                         then (to_timestamp((x ->> 'id')::bigint / 1000.0) at time zone 'Europe/Warsaw')::date end,
                    dzis.d) as zakup,
           (select max(public.karnet_data(h ->> 'do'))
              from jsonb_array_elements(case when jsonb_typeof(x -> 'historiaZawieszen') = 'array'
                                             then x -> 'historiaZawieszen' else '[]'::jsonb end) h
             where jsonb_typeof(h) = 'object' and coalesce(h ->> 'anulowano', '') <> 'true'
               and public.karnet_data(h ->> 'do') <= dzis.d) as koniec_zawieszenia
      from public.klienci c, dzis,
           jsonb_array_elements(case when jsonb_typeof(public.karnet_lista_json(c."karnetyKlubowicza")) = 'array'
                                     then public.karnet_lista_json(c."karnetyKlubowicza") else '[]'::jsonb end) x
     where public.medicover_karnet(x)
       and coalesce(x ->> 'id', '') <> ''
       and coalesce(public.karnet_data(x ->> 'waznyDo'), dzis.d) >= dzis.d
       and coalesce(x ->> 'zawieszonyOd', '') = ''
       and not exists (select 1 from public.medicover_wyjatki w
                        where w.klient_id = c.id::bigint and w.karnet_id = x ->> 'id' and w.chroniony_do >= dzis.d)
  ), ob as (
    select mk.*,
           (select max(public.zapisy_data_klucza(z.class_key, dzis.d))
              from public.zapisy_zajec z
             where z.klient_id = mk.klient_id and z.nieobecny is not true
               and coalesce(z.status, 'zapisany') = 'zapisany'
               and public.zapisy_data_klucza(z.class_key, dzis.d) between mk.zakup and dzis.d) as ostatnia,
           exists (select 1
                     from public.zapisy_zajec z
                    where z.klient_id = mk.klient_id
                      and coalesce(z.status, 'zapisany') = 'zapisany'
                      and public.zapisy_data_klucza(z.class_key, dzis.d) >= mk.zakup) as jest_zapis
      from mk, dzis
  )
  select ob.klient_id, ob.karnet_id, ob.zakup, ob.ostatnia, ob.koniec_zawieszenia,
         case when not ob.jest_zapis and dzis.d - ob.zakup > 7 then 'brak zapisu na zajęcia przez 7 dni od zakupu'
              else 'brak obecności przez 10 dni' end
    from ob, dzis
   where (not ob.jest_zapis and dzis.d - ob.zakup > 7)
      or (dzis.d - greatest(ob.zakup, ob.ostatnia, ob.koniec_zawieszenia) > 10);
$$;
revoke all on function public.medicover_do_usuniecia(timestamptz) from public, anon, authenticated;

-- 3. Stan karnetów Medicover klubowicza (tylko admin): daty liczone tak samo jak automat
create or replace function public.medicover_stan(p_klient_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  wynik jsonb := '[]'::jsonb;
  r record;
  v_ostatnia date;
  v_najblizszy date;
  v_jest_zapis boolean;
  v_termin date;
  v_powod text;
begin
  if not public.is_admin() then
    raise exception 'Brak uprawnień' using errcode = '42501';
  end if;
  for r in
    select x ->> 'id' as karnet_id,
           public.karnet_data(x ->> 'waznyDo') as wazny_do,
           coalesce(x ->> 'zawieszonyOd', '') <> '' as zawieszony,
           coalesce(public.karnet_data(x ->> 'dataZakupu'),
                    case when (x ->> 'id') ~ '^1[0-9]{12}$'
                         then (to_timestamp((x ->> 'id')::bigint / 1000.0) at time zone 'Europe/Warsaw')::date end,
                    v_dzis) as zakup,
           (select max(public.karnet_data(h ->> 'do'))
              from jsonb_array_elements(case when jsonb_typeof(x -> 'historiaZawieszen') = 'array'
                                             then x -> 'historiaZawieszen' else '[]'::jsonb end) h
             where jsonb_typeof(h) = 'object' and coalesce(h ->> 'anulowano', '') <> 'true'
               and public.karnet_data(h ->> 'do') <= v_dzis) as koniec_zawieszenia,
           (select w.chroniony_do from public.medicover_wyjatki w
             where w.klient_id = p_klient_id and w.karnet_id = x ->> 'id') as chroniony_do
      from public.klienci c,
           jsonb_array_elements(case when jsonb_typeof(public.karnet_lista_json(c."karnetyKlubowicza")) = 'array'
                                     then public.karnet_lista_json(c."karnetyKlubowicza") else '[]'::jsonb end) x
     where c.id = p_klient_id and jsonb_typeof(x) = 'object' and public.medicover_karnet(x)
       and coalesce(x ->> 'id', '') <> ''
  loop
    select max(public.zapisy_data_klucza(z.class_key, v_dzis)) into v_ostatnia
      from public.zapisy_zajec z
     where z.klient_id = p_klient_id and z.nieobecny is not true
       and coalesce(z.status, 'zapisany') = 'zapisany'
       and public.zapisy_data_klucza(z.class_key, v_dzis) between r.zakup and v_dzis;
    select min(public.zapisy_data_klucza(z.class_key, v_dzis)) into v_najblizszy
      from public.zapisy_zajec z
     where z.klient_id = p_klient_id
       and coalesce(z.status, 'zapisany') = 'zapisany'
       and public.zapisy_data_klucza(z.class_key, v_dzis) > v_dzis;
    select exists (select 1 from public.zapisy_zajec z
                    where z.klient_id = p_klient_id
                      and coalesce(z.status, 'zapisany') = 'zapisany'
                      and public.zapisy_data_klucza(z.class_key, v_dzis) >= r.zakup) into v_jest_zapis;

    -- pierwszy dzień, w którym automat usunie karnet, jeśli nie będzie kolejnego treningu
    v_termin := greatest(r.zakup, v_ostatnia, r.koniec_zawieszenia) + 11;
    v_powod := 'brak obecności przez 10 dni';
    if not v_jest_zapis and r.zakup + 8 < v_termin then
      v_termin := r.zakup + 8;
      v_powod := 'brak zapisu na zajęcia przez 7 dni od zakupu';
    end if;
    if r.chroniony_do is not null and r.chroniony_do >= v_dzis and r.chroniony_do + 1 > v_termin then
      v_termin := r.chroniony_do + 1;
    end if;
    v_termin := greatest(v_termin, v_dzis);
    if r.zawieszony then
      v_termin := null;
      v_powod := null;
    end if;

    wynik := wynik || jsonb_build_array(jsonb_build_object(
      'karnet_id', r.karnet_id,
      'zakup', r.zakup,
      'wazny_do', r.wazny_do,
      'zawieszony', r.zawieszony,
      'ostatnia_obecnosc', v_ostatnia,
      'koniec_zawieszenia', r.koniec_zawieszenia,
      'najblizszy_zapis', v_najblizszy,
      'jest_zapis', v_jest_zapis,
      'chroniony_do', case when r.chroniony_do >= v_dzis then r.chroniony_do end,
      'usuniecie_dnia', v_termin,
      'powod', v_powod,
      'wygasnie_wczesniej', (v_termin is not null and r.wazny_do is not null and r.wazny_do < v_termin)));
  end loop;
  return wynik;
end;
$$;
revoke all on function public.medicover_stan(bigint) from public, anon;
grant execute on function public.medicover_stan(bigint) to authenticated;

-- 4. Ustawienie / zdjęcie ochrony karnetu (tylko admin) + wpis w historii operacji klubowicza
create or replace function public.medicover_ochrona_ustaw(p_klient_id bigint, p_karnet_id text, p_chroniony_do date)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_jest boolean;
  v_bylo date;
begin
  if not public.is_admin() then
    raise exception 'Brak uprawnień' using errcode = '42501';
  end if;
  select exists (
    select 1 from public.klienci c,
           jsonb_array_elements(case when jsonb_typeof(public.karnet_lista_json(c."karnetyKlubowicza")) = 'array'
                                     then public.karnet_lista_json(c."karnetyKlubowicza") else '[]'::jsonb end) x
     where c.id = p_klient_id and jsonb_typeof(x) = 'object' and public.medicover_karnet(x)
       and x ->> 'id' = p_karnet_id) into v_jest;
  if not v_jest then
    return jsonb_build_object('ok', false, 'message', 'Nie znaleziono tego karnetu Medicover w profilu klubowicza.');
  end if;
  select w.chroniony_do into v_bylo from public.medicover_wyjatki w
   where w.klient_id = p_klient_id and w.karnet_id = p_karnet_id;

  if p_chroniony_do is null then
    delete from public.medicover_wyjatki where klient_id = p_klient_id and karnet_id = p_karnet_id;
    if v_bylo is not null then
      insert into public.transakcje (klient_id, typ_operacji, opis)
      values (p_klient_id, 'medicover_ochrona', 'Medicover: zdjęto ochronę przed automatycznym usunięciem (była do ' || v_bylo || ').');
    end if;
    return jsonb_build_object('ok', true, 'chroniony_do', null);
  end if;

  if p_chroniony_do < v_dzis then
    return jsonb_build_object('ok', false, 'message', 'Data ochrony nie może być wcześniejsza niż dzisiaj.');
  end if;
  if p_chroniony_do > v_dzis + 366 then
    return jsonb_build_object('ok', false, 'message', 'Ochronę można ustawić najwyżej na rok do przodu.');
  end if;
  insert into public.medicover_wyjatki (klient_id, karnet_id, chroniony_do, powod, zmieniono)
  values (p_klient_id, p_karnet_id, p_chroniony_do, 'Ustawione ręcznie przez administratora', now())
  on conflict (klient_id, karnet_id)
  do update set chroniony_do = excluded.chroniony_do, powod = excluded.powod, zmieniono = now();
  if v_bylo is distinct from p_chroniony_do then
    insert into public.transakcje (klient_id, typ_operacji, opis)
    values (p_klient_id, 'medicover_ochrona', 'Medicover: ochrona przed automatycznym usunięciem do ' || p_chroniony_do || '.');
  end if;
  return jsonb_build_object('ok', true, 'chroniony_do', p_chroniony_do);
end;
$$;
revoke all on function public.medicover_ochrona_ustaw(bigint, text, date) from public, anon;
grant execute on function public.medicover_ochrona_ustaw(bigint, text, date) to authenticated;

notify pgrst, 'reload schema';
