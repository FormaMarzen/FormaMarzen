-- Święta w grafiku (decyzje właściciela z 08.12.2026).
--  * system sam zna dni ustawowo wolne od pracy (także ruchome: Wielkanoc, Zielone Świątki, Boże Ciało),
--    Wigilię (wolna od 2025) i 31 grudnia („Sylwester” – decyzja klubu),
--  * w dniu święta wszystkie zajęcia są odwołane: automat_zajecia zwraca „brak zajęć”, strażnik blokuje zapisy
--    (także „Automatyczne zapisy” i starą wersję aplikacji) – przez wydarzenie_w_dniu, jak przy wydarzeniach klubu,
--  * administrator może święto usunąć (zajęcia wracają takie, jakie powinny być w tym dniu) i przywrócić
--    (osoby zapisane na ten dzień są wypisywane jak przy wydarzeniu klubu: zwrot wejścia, wpis w historii),
--    a także dodać własny dzień świąteczny i go usunąć.
--
--  * dni_swiateczne                      – zmiany administratora (wyłączone święta ustawowe, własne dni), tylko przez funkcje,
--  * swieta_ustawowe(rok)                – lista świąt w danym roku,
--  * swieto_w_dniu(data)                 – nazwa obowiązującego święta albo null,
--  * swieta_w_zakresie(od, do)           – do grafiku (także dla gości): data, nazwa, czy obowiązuje, czy własne,
--  * swieto_ustaw(data, obowiazuje)      – administrator: usuń / przywróć święto (własne dni: usuń = skasuj),
--  * swieto_dodaj(data, nazwa)           – administrator: własny dzień świąteczny,
--  * dzien_swiateczny_odwolaj_zajecia    – wewnętrzna: wypisanie z zajęć w dniu święta.
-- Cofnięcie: supabase/rollback/20261216090000_swieta_w_grafiku.sql

create table if not exists public.dni_swiateczne (
  data date primary key,
  nazwa text not null,
  wlasne boolean not null default false,
  obowiazuje boolean not null default true,
  zmieniono_at timestamptz not null default now(),
  zmienil text
);
alter table public.dni_swiateczne enable row level security;
revoke all on table public.dni_swiateczne from anon, authenticated;

-- 1. Święta w roku
create or replace function public.swieta_ustawowe(p_rok integer)
returns table (data date, nazwa text)
language plpgsql
immutable
set search_path to ''
as $$
declare
  a integer; b integer; c integer; d integer; e integer; f integer; g integer; h integer;
  i integer; k integer; l integer; m integer; v_mies integer; v_dzien integer;
  v_wielkanoc date;
begin
  if p_rok is null or p_rok < 2000 or p_rok > 2200 then
    return;
  end if;
  -- data Wielkanocy (algorytm Meeusa/Jonesa/Butchera)
  a := p_rok % 19; b := p_rok / 100; c := p_rok % 100; d := b / 4; e := b % 4;
  f := (b + 8) / 25; g := (b - f + 1) / 3; h := (19 * a + b - d - g + 15) % 30;
  i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  v_mies := (h + l - 7 * m + 114) / 31; v_dzien := ((h + l - 7 * m + 114) % 31) + 1;
  v_wielkanoc := make_date(p_rok, v_mies, v_dzien);

  return query values
    (make_date(p_rok, 1, 1), 'Nowy Rok'),
    (make_date(p_rok, 1, 6), 'Trzech Króli'),
    (v_wielkanoc, 'Wielkanoc'),
    (v_wielkanoc + 1, 'Poniedziałek Wielkanocny'),
    (make_date(p_rok, 5, 1), 'Święto Pracy'),
    (make_date(p_rok, 5, 3), 'Święto Konstytucji 3 Maja'),
    (v_wielkanoc + 49, 'Zielone Świątki'),
    (v_wielkanoc + 60, 'Boże Ciało'),
    (make_date(p_rok, 8, 15), 'Wniebowzięcie NMP'),
    (make_date(p_rok, 11, 1), 'Wszystkich Świętych'),
    (make_date(p_rok, 11, 11), 'Święto Niepodległości'),
    (make_date(p_rok, 12, 24), 'Wigilia'),
    (make_date(p_rok, 12, 25), 'Boże Narodzenie'),
    (make_date(p_rok, 12, 26), 'Drugi dzień Bożego Narodzenia'),
    (make_date(p_rok, 12, 31), 'Sylwester');
end;
$$;
revoke all on function public.swieta_ustawowe(integer) from public, anon, authenticated;

-- 2. Obowiązujące święto w dniu (zmiana administratora ma pierwszeństwo przed listą)
create or replace function public.swieto_w_dniu(p_data date)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select case
           when exists (select 1 from public.dni_swiateczne s where s.data = p_data)
             then (select case when s.obowiazuje then s.nazwa end from public.dni_swiateczne s where s.data = p_data)
           else (select u.nazwa from public.swieta_ustawowe(extract(year from p_data)::integer) u where u.data = p_data limit 1)
         end;
$$;
revoke all on function public.swieto_w_dniu(date) from public, anon, authenticated;

-- 3. Dzień wydarzenia klubu ALBO święta: automat_zajecia, automat_po_wypisie i strażnik zapisów
--    traktują go jednakowo (brak zajęć, brak zapisów, automaty nic nie robią)
create or replace function public.wydarzenie_w_dniu(p_data date)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(
    (select trim(w.title)
       from public.wydarzenia_kilkudniowe w
      where coalesce(w.date_from, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and p_data >= w.date_from::date
        and p_data <= case when coalesce(w.date_to, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                           then greatest(w.date_to::date, w.date_from::date) else w.date_from::date end
      order by w.id desc
      limit 1),
    public.swieto_w_dniu(p_data));
$$;
revoke all on function public.wydarzenie_w_dniu(date) from public, anon, authenticated;

-- 4. Strażnik zapisów: czytelny komunikat dla święta i dla wydarzenia klubu
create or replace function public.zapisy_straznik_wydarzen()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_d date;
  v_nazwa text;
  v_swieto text;
begin
  v_d := public.zapisy_data_klucza(new.class_key, (now() at time zone 'Europe/Warsaw')::date);
  if v_d is null then
    return new;
  end if;
  v_nazwa := public.wydarzenie_w_dniu(v_d);
  if v_nazwa is null then
    return new;
  end if;
  v_swieto := public.swieto_w_dniu(v_d);
  if v_swieto is not null and v_swieto = v_nazwa then
    raise exception 'W dniu % jest dzień świąteczny „%” – zajęcia się nie odbywają.', to_char(v_d, 'DD.MM.YYYY'), v_nazwa
      using errcode = 'P0001';
  end if;
  raise exception 'W dniu % jest wydarzenie klubu „%” – zajęcia się nie odbywają.', to_char(v_d, 'DD.MM.YYYY'), v_nazwa
    using errcode = 'P0001';
end;
$$;
revoke all on function public.zapisy_straznik_wydarzen() from public, anon, authenticated;

-- 5. Do grafiku: święta w zakresie dat (najwyżej ~3 lata), z informacją, czy obowiązują i czy są własne
create or replace function public.swieta_w_zakresie(p_od date, p_do date)
returns table (data date, nazwa text, obowiazuje boolean, wlasne boolean)
language sql
stable
security definer
set search_path to ''
as $$
  with zakres as (
    select p_od as od, least(p_do, p_od + 1100) as do_
  ), lista as (
    select u.data, u.nazwa
      from zakres z
      cross join generate_series(extract(year from z.od)::integer, extract(year from z.do_)::integer) r
      cross join lateral public.swieta_ustawowe(r) u
     where u.data between z.od and z.do_
  )
  select l.data, coalesce(s.nazwa, l.nazwa), coalesce(s.obowiazuje, true), coalesce(s.wlasne, false)
    from lista l
    left join public.dni_swiateczne s on s.data = l.data
  union all
  select s.data, s.nazwa, s.obowiazuje, s.wlasne
    from public.dni_swiateczne s, zakres z
   where s.data between z.od and z.do_
     and not exists (select 1 from lista l where l.data = s.data)
  order by 1;
$$;
revoke all on function public.swieta_w_zakresie(date, date) from public;
grant execute on function public.swieta_w_zakresie(date, date) to anon, authenticated;

-- 6. Wewnętrzna: wypisanie z zajęć w dniu święta (jak wydarzenie_odwolaj_zajecia: tylko zajęcia,
--    które się jeszcze nie zaczęły; zwrot wejścia poza dostępem dodatkowym; wpis w historii; lista do powiadomień)
create or replace function public.dzien_swiateczny_odwolaj_zajecia(p_data date, p_nazwa text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_teraz timestamp := now() at time zone 'Europe/Warsaw';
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
begin
  if p_data is null or p_data < v_dzis then
    return jsonb_build_object('ok', true, 'wypisani', 0, 'kropki', 0, 'lista', '[]'::jsonb);
  end if;

  for r in
    select z.id, z.klient_id, z.class_key, z.status, d.dzien
      from public.zapisy_zajec z
      cross join lateral (select public.zapisy_data_klucza(z.class_key, v_dzis) as dzien) d
     where d.dzien = p_data
     order by z.class_key, z.id
  loop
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
            || ', ' || public.automat_czas_trwania(v_start, v_end) || ') z powodu dnia świątecznego "' || p_nazwa || '".'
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
    values ('HOLIDAY_CLASSES_CANCELLED', 'SUCCESS',
            'Dzień świąteczny "' || p_nazwa || '" (' || to_char(p_data, 'YYYY-MM-DD') || '): wypisano ' || v_wypisani
            || ' zapisów z zajęć.',
            'dzien_swiateczny_odwolaj_zajecia',
            jsonb_build_object('data', p_data, 'wypisani', v_wypisani, 'kropki', v_kropki));
  end if;

  return jsonb_build_object('ok', true, 'wypisani', v_wypisani, 'kropki', v_kropki, 'lista', v_lista);
end;
$$;
revoke all on function public.dzien_swiateczny_odwolaj_zajecia(date, text) from public, anon, authenticated;

-- 7. Administrator: usuń / przywróć święto. Własny dzień: „usuń” kasuje go całkiem.
create or replace function public.swieto_ustaw(p_data date, p_obowiazuje boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_ust text;
  s record;
  v_nazwa text;
begin
  if not public.is_admin() then
    raise exception 'Tylko administrator może zmieniać dni świąteczne.' using errcode = '42501';
  end if;
  if p_data is null or p_obowiazuje is null then
    return jsonb_build_object('ok', false, 'blad', 'Brak daty.');
  end if;
  select u.nazwa into v_ust from public.swieta_ustawowe(extract(year from p_data)::integer) u where u.data = p_data limit 1;
  select * into s from public.dni_swiateczne where data = p_data;
  v_nazwa := coalesce(s.nazwa, v_ust);
  if v_nazwa is null then
    return jsonb_build_object('ok', false, 'blad', 'Ten dzień nie jest dniem świątecznym.');
  end if;

  if not p_obowiazuje then
    if s.data is not null and s.wlasne then
      delete from public.dni_swiateczne where data = p_data;
    else
      insert into public.dni_swiateczne (data, nazwa, wlasne, obowiazuje, zmieniono_at, zmienil)
      values (p_data, v_nazwa, false, false, now(), auth.jwt() ->> 'email')
      on conflict (data) do update set obowiazuje = false, zmieniono_at = now(), zmienil = excluded.zmienil;
    end if;
    return jsonb_build_object('ok', true, 'wypisani', 0, 'lista', '[]'::jsonb);
  end if;

  insert into public.dni_swiateczne (data, nazwa, wlasne, obowiazuje, zmieniono_at, zmienil)
  values (p_data, v_nazwa, coalesce(s.wlasne, v_ust is null), true, now(), auth.jwt() ->> 'email')
  on conflict (data) do update set obowiazuje = true, zmieniono_at = now(), zmienil = excluded.zmienil;
  return public.dzien_swiateczny_odwolaj_zajecia(p_data, v_nazwa);
end;
$$;
revoke all on function public.swieto_ustaw(date, boolean) from public, anon;
grant execute on function public.swieto_ustaw(date, boolean) to authenticated;

-- 8. Administrator: własny dzień świąteczny (albo zmiana nazwy) – od razu obowiązuje
create or replace function public.swieto_dodaj(p_data date, p_nazwa text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_nazwa text := trim(regexp_replace(coalesce(p_nazwa, ''), '\s+', ' ', 'g'));
  v_ust text;
begin
  if not public.is_admin() then
    raise exception 'Tylko administrator może dodawać dni świąteczne.' using errcode = '42501';
  end if;
  if p_data is null then
    return jsonb_build_object('ok', false, 'blad', 'Wybierz datę.');
  end if;
  if v_nazwa = '' or length(v_nazwa) > 60 then
    return jsonb_build_object('ok', false, 'blad', 'Wpisz nazwę (do 60 znaków).');
  end if;
  select u.nazwa into v_ust from public.swieta_ustawowe(extract(year from p_data)::integer) u where u.data = p_data limit 1;
  insert into public.dni_swiateczne (data, nazwa, wlasne, obowiazuje, zmieniono_at, zmienil)
  values (p_data, v_nazwa, v_ust is null, true, now(), auth.jwt() ->> 'email')
  on conflict (data) do update set nazwa = excluded.nazwa, obowiazuje = true, zmieniono_at = now(), zmienil = excluded.zmienil;
  return public.dzien_swiateczny_odwolaj_zajecia(p_data, v_nazwa);
end;
$$;
revoke all on function public.swieto_dodaj(date, text) from public, anon;
grant execute on function public.swieto_dodaj(date, text) to authenticated;
