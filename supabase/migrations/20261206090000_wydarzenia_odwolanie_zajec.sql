-- Wydarzenie klubu (wydarzenia_kilkudniowe) odwołuje wszystkie zajęcia w swoich dniach.
-- 1) wydarzenie_odwolaj_zajecia(id) – wywołuje administrator po dodaniu wydarzenia: wypisuje wszystkich
--    (zapisanych i z listy rezerwowej) ze wszystkich zajęć w dniach wydarzenia – każdy tydzień, także weekend,
--    tylko zajęcia, które jeszcze się nie zaczęły. Karnet na wejścia: zwrot 1 wejścia (jak przy odwołaniu zajęć),
--    poza zajęciami z dostępu dodatkowego. Każdy wypis trafia do historii (transakcje). Zwraca listę wypisanych
--    – aplikacja wysyła z niej powiadomienia.
-- 2) Strażnik zapisów: nikt nie zapisze się na zajęcia w dniu wydarzenia (również „Automatyczne zapisy”
--    i stara wersja aplikacji) – baza zwraca czytelny błąd.
-- 3) Klucze z kropką („15_07.10”) – stary, nieużywany przez grafik format z „Automatycznych zapisów”;
--    funkcja daty rozpoznaje go, żeby nic nie przepadło w dniach wydarzeń.
-- Cofnięcie: supabase/rollback/20261206090000_wydarzenia_odwolanie_zajec.sql

-- Data zajęć z klucza zapisu (id_DD/MM, id_D/M, id_RRRR-MM-DD, także stary id_DD.MM)
create or replace function public.zapisy_data_klucza(p_klucz text, p_wzgledem date)
returns date
language sql
immutable
set search_path to ''
as $$
  select public.karnet_data_zajec(
           case when p_klucz ~ '_[0-9]{1,2}\.[0-9]{1,2}$'
                then regexp_replace(p_klucz, '_([0-9]{1,2})\.([0-9]{1,2})$', '_\1/\2')
                else p_klucz end,
           p_wzgledem);
$$;
revoke all on function public.zapisy_data_klucza(text, date) from public, anon, authenticated;

-- Nazwa wydarzenia klubu w danym dniu (null, gdy go nie ma)
create or replace function public.wydarzenie_w_dniu(p_data date)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select trim(w.title)
    from public.wydarzenia_kilkudniowe w
   where coalesce(w.date_from, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     and p_data >= w.date_from::date
     and p_data <= case when coalesce(w.date_to, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                        then greatest(w.date_to::date, w.date_from::date) else w.date_from::date end
   order by w.id desc
   limit 1;
$$;
revoke all on function public.wydarzenie_w_dniu(date) from public, anon, authenticated;

-- Czy dostęp dodatkowy klubowicza obejmuje te zajęcia (jak dostepObejmujeZajecia w aplikacji)
create or replace function public.dostep_obejmuje_zajecia(p_klient_id bigint, p_tytul text, p_data date)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v jsonb;
  d jsonb;
  z text;
  t text;
begin
  if p_tytul is null or p_data is null then
    return false;
  end if;
  select k.dostepy_dodatkowe::jsonb into v from public.klienci k where k.id = p_klient_id;
  if v is null then
    return false;
  end if;
  if jsonb_typeof(v) = 'string' then
    begin
      v := (v #>> '{}')::jsonb;
    exception when others then
      return false;
    end;
  end if;
  if jsonb_typeof(v) <> 'array' then
    return false;
  end if;
  t := regexp_replace(regexp_replace(translate(lower(p_tytul), 'ąćęłńóśźż', 'acelnoszz'), '[/_,.+&()-]', ' ', 'g'), '\s+', '', 'g');
  for d in select * from jsonb_array_elements(v) loop
    if jsonb_typeof(d) = 'object'
       and coalesce(d ->> 'waznyDo', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
       and p_data <= left(d ->> 'waznyDo', 10)::date
       and jsonb_typeof(d -> 'zajecia') = 'array' then
      for z in select jsonb_array_elements_text(d -> 'zajecia') loop
        if t <> '' and regexp_replace(regexp_replace(translate(lower(z), 'ąćęłńóśźż', 'acelnoszz'), '[/_,.+&()-]', ' ', 'g'), '\s+', '', 'g') = t then
          return true;
        end if;
      end loop;
    end if;
  end loop;
  return false;
exception when others then
  return false;
end;
$$;
revoke all on function public.dostep_obejmuje_zajecia(bigint, text, date) from public, anon, authenticated;

-- 1) Odwołanie zajęć w dniach wydarzenia (tylko administrator)
create or replace function public.wydarzenie_odwolaj_zajecia(p_wydarzenie_id bigint)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  w record;
  r record;
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_teraz timestamp := now() at time zone 'Europe/Warsaw';
  v_od date;
  v_do date;
  v_id text;
  v_klucze text[];
  v_tytul text;
  v_start text;
  v_end text;
  o_start text;
  o_end text;
  v_hm text;
  v_dostep boolean;
  v_zwrot boolean;
  v_lista jsonb := '[]'::jsonb;
  v_wypisani integer := 0;
  v_kropki integer := 0;
  v_nazwa text;
begin
  if not public.is_admin() then
    raise exception 'Tylko administrator może odwołać zajęcia z powodu wydarzenia.' using errcode = '42501';
  end if;
  select * into w from public.wydarzenia_kilkudniowe where id = p_wydarzenie_id;
  if not found or coalesce(w.date_from, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return jsonb_build_object('ok', false, 'blad', 'Nie znaleziono wydarzenia.');
  end if;
  v_nazwa := trim(coalesce(w.title, 'Wydarzenie'));
  v_od := greatest(w.date_from::date, v_dzis);
  v_do := case when coalesce(w.date_to, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               then greatest(w.date_to::date, w.date_from::date) else w.date_from::date end;
  if v_do < v_od then
    return jsonb_build_object('ok', true, 'wypisani', 0, 'kropki', 0, 'lista', '[]'::jsonb);
  end if;

  for r in
    select z.id, z.klient_id, z.class_key, z.status, d.dzien
      from public.zapisy_zajec z
      cross join lateral (select public.zapisy_data_klucza(z.class_key, v_dzis) as dzien) d
     where d.dzien between v_od and v_do
     order by d.dzien, z.class_key, z.id
  loop
    -- stary klucz z kropką: niewidoczny w grafiku duplikat – usuwamy bez historii i bez zwrotu
    if r.class_key ~ '_[0-9]{1,2}\.[0-9]{1,2}$' then
      delete from public.zapisy_zajec where id = r.id;
      v_kropki := v_kropki + 1;
      continue;
    end if;

    v_id := substring(r.class_key from '^(.*)_[^_]+$');
    v_klucze := array[r.class_key,
                      v_id || '_' || to_char(r.dzien, 'DD/MM'),
                      v_id || '_' || extract(day from r.dzien)::integer || '/' || extract(month from r.dzien)::integer,
                      v_id || '_' || to_char(r.dzien, 'YYYY-MM-DD')];
    v_tytul := null; v_start := null; v_end := null;
    if v_id like 'j\_%' then
      select j.title, j.start_time, j.end_time into v_tytul, v_start, v_end
        from public.zajecia_jednorazowe j where j.id::text = substring(v_id from 3) limit 1;
    else
      select g.title, g.start, g."end" into v_tytul, v_start, v_end
        from public.grafik_zajec g where g.id::text = v_id limit 1;
    end if;
    o_start := null; o_end := null;
    select n.start, n."end" into o_start, o_end
      from public.nadpisania_zajec n
     where n.class_key = any (v_klucze) and coalesce(n.start, '') <> ''
     order by n.id desc limit 1;
    v_start := coalesce(nullif(o_start, ''), v_start);
    v_end := coalesce(nullif(o_end, ''), v_end);

    -- zajęcia dziś, które już się zaczęły – zostają (historia, obecności)
    v_hm := substring(coalesce(v_start, '') from '^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]');
    if r.dzien = v_dzis and (v_hm is null or (r.dzien + v_hm::time) <= v_teraz) then
      continue;
    end if;

    delete from public.zapisy_zajec where id = r.id;
    v_wypisani := v_wypisani + 1;

    v_dostep := public.dostep_obejmuje_zajecia(r.klient_id, v_tytul, r.dzien);
    v_zwrot := false;
    if not v_dostep then
      v_zwrot := public.automat_zwroc_wejscie(r.klient_id);
    end if;

    insert into public.transakcje (klient_id, typ_operacji, class_key, opis)
    values (r.klient_id, 'zajecia_wypis', r.class_key,
            'Wypisano z zajęć: ' || coalesce(nullif(v_tytul, ''), 'zajęcia') || ' ('
            || public.automat_opis_dnia(r.dzien, 1) || ' ' || coalesce(v_start, '') || '-' || coalesce(v_end, '')
            || ', ' || public.automat_czas_trwania(v_start, v_end) || ') z powodu wydarzenia "' || v_nazwa || '".'
            || case when v_zwrot then ' Zwrócono 1 wejście.'
                    when v_dostep then ' Bez zwrotu wejścia (dostęp dodatkowy).'
                    else ' Bez zwrotu wejścia (karnet bez limitu wejść).' end);

    v_lista := v_lista || jsonb_build_object(
      'klient_id', r.klient_id,
      'class_key', r.class_key,
      'tytul', coalesce(nullif(v_tytul, ''), 'zajęcia'),
      'data', to_char(r.dzien, 'DD/MM'),
      'start', coalesce(v_start, ''),
      'zwrot', v_zwrot);
  end loop;

  if v_wypisani > 0 or v_kropki > 0 then
    insert into public.booking_logs (action_type, status, reason, rule_applied, payload)
    values ('CLUB_EVENT_CLASSES_CANCELLED', 'SUCCESS',
            'Wydarzenie "' || v_nazwa || '" (' || w.date_from || ' – ' || coalesce(w.date_to, w.date_from)
            || '): wypisano ' || v_wypisani || ' zapisów z zajęć w dniach wydarzenia.',
            'wydarzenie_odwolaj_zajecia',
            jsonb_build_object('wydarzenie_id', p_wydarzenie_id, 'wypisani', v_wypisani, 'kropki', v_kropki));
  end if;

  return jsonb_build_object('ok', true, 'wypisani', v_wypisani, 'kropki', v_kropki, 'lista', v_lista);
end;
$$;
revoke all on function public.wydarzenie_odwolaj_zajecia(bigint) from public, anon;
grant execute on function public.wydarzenie_odwolaj_zajecia(bigint) to authenticated;

-- 2) Strażnik: brak zapisów na zajęcia w dniu wydarzenia klubu
create or replace function public.zapisy_straznik_wydarzen()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_d date;
  v_nazwa text;
begin
  v_d := public.zapisy_data_klucza(new.class_key, (now() at time zone 'Europe/Warsaw')::date);
  if v_d is null then
    return new;
  end if;
  v_nazwa := public.wydarzenie_w_dniu(v_d);
  if v_nazwa is null then
    return new;
  end if;
  raise exception 'W dniu % jest wydarzenie klubu „%” – zajęcia się nie odbywają.', to_char(v_d, 'DD.MM.YYYY'), v_nazwa
    using errcode = 'P0001';
end;
$$;
revoke all on function public.zapisy_straznik_wydarzen() from public, anon, authenticated;

drop trigger if exists zapisy_straznik_wydarzen_trg on public.zapisy_zajec;
create trigger zapisy_straznik_wydarzen_trg
  before insert on public.zapisy_zajec
  for each row execute function public.zapisy_straznik_wydarzen();
