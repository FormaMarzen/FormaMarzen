-- Cofnięcie: aneks do umowy obozu (20261231236000_wydarzenia_aneks.sql).
-- Usuwa funkcje aneksu i wyzwalacz, przywraca poprzednie wersje: edytora wzorów (20261231233000) oraz strony z linkiem
-- i listy linków (20261231230000). Tabela wydarzenia_aneksy, wzory aneksów i nowe kolumny zostają (dane, nie kod) –
-- usuwa się je ręcznie, dopiero gdy aneksy na pewno nie są potrzebne.
drop trigger if exists wydarzenia_umowy_aneks_po_zmianie on public.wydarzenia_umowy;
drop function if exists public.wydarzenia_umowy_aneks_po_zmianie();
drop function if exists public.wydarzenie_aneks_link_podpisz(text, boolean, boolean, text);
drop function if exists public.wydarzenia_aneksy_do_podpisu();
drop function if exists public.wydarzenie_aneks_podpisz(bigint, boolean, text);
drop function if exists public.wydarzenie_aneks_tresc(bigint);
drop function if exists public.wydarzenie_aneks_przygotuj(bigint, bigint, date, time, date, time, date);
drop function if exists public.wydarzenie_aneks_utworz(bigint, boolean);
drop function if exists public.wydarzenie_aneks_tresc_teraz(bigint, timestamptz);
drop function if exists public.wydarzenie_aneks_wypelnij(text, jsonb, integer, timestamptz, date, time, date, time, date, numeric, timestamptz);
drop function if exists public.wydarzenie_aneks_doplata(numeric, date, date);
drop function if exists public.wydarzenie_umowa_wzor_podglad(text, text);
drop function if exists public.wydarzenie_umowa_wzor_zapisz(bigint, text, text, text);
drop function if exists public.wydarzenie_umowa_wzor_blad(text, text, text);

-- poprzednia strona z linkiem i lista linków (20261231230000)
create or replace function public.wydarzenie_umowa_link(p_token text, p_dane jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l record;
  m public.wydarzenia_umowy;
  u record;
  v_dane jsonb;
  v_tresc text;
  v_kod text;
  v_platnik text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'powod', 'Nieprawidłowy link. Poproś osobę, która Cię zapisała, o nowy link.');
  end if;
  select * into l from public.wydarzenia_umowy_linki k where k.token = p_token;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nieprawidłowy link. Poproś osobę, która Cię zapisała, o nowy link.');
  end if;
  perform public.wydarzenia_linki_wygas(l.umowa_id);
  select * into m from public.wydarzenia_umowy x where x.id = l.umowa_id;
  if m.status = 'podpisana' then
    return jsonb_build_object('ok', true, 'stan', 'podpisana', 'tytul', m.szczegoly ->> 'tytul',
                              'osoba', m.szczegoly -> 'osoba', 'podpisano_at', m.podpisano_at);
  end if;
  if m.status <> 'do_podpisu' then
    return jsonb_build_object('ok', true, 'stan', 'wygasla', 'tytul', m.szczegoly ->> 'tytul', 'osoba', m.szczegoly -> 'osoba',
                              'powod', case when coalesce((m.szczegoly ->> 'brak_podpisu')::boolean, false)
                                            then 'Termin na podpisanie umowy minął – zapis wygasł, a miejsce wróciło do puli. Skontaktuj się z osobą, która Cię zapisała.'
                                            else 'Ten zapis nie jest już aktualny. Skontaktuj się z osobą, która Cię zapisała.' end);
  end if;
  select * into u from public.wydarzenia_uczestnicy x where x.id = m.uczestnik_id;
  select trim(coalesce(k."Imię", '') || ' ' || left(coalesce(k."Nazwisko", ''), 1) || case when coalesce(k."Nazwisko", '') <> '' then '.' else '' end)
    into v_platnik from public.klienci k where k.id = m.platnik_id;

  -- podgląd: dane wpisane na stronie (bez zapisywania)
  v_kod := regexp_replace(coalesce(p_dane ->> 'kod_pocztowy', ''), '\s', '', 'g');
  if v_kod ~ '^[0-9]{5}$' then
    v_kod := substr(v_kod, 1, 2) || '-' || substr(v_kod, 3);
  end if;
  v_dane := jsonb_build_object(
    'imie', trim(coalesce(u.imie, '')), 'nazwisko', trim(coalesce(u.nazwisko, '')),
    'pesel', nullif(left(regexp_replace(coalesce(p_dane ->> 'pesel', ''), '\s', '', 'g'), 11), ''),
    'nr_dowodu', nullif(left(upper(regexp_replace(coalesce(p_dane ->> 'nr_dowodu', ''), '[\s-]', '', 'g')), 9), ''),
    'adres', nullif(concat_ws(', ', nullif(left(trim(coalesce(p_dane ->> 'adres', '')), 200), ''),
                              nullif(trim(concat_ws(' ', nullif(v_kod, ''), nullif(left(trim(coalesce(p_dane ->> 'miejscowosc', '')), 80), ''))), '')), ''));
  if nullif(trim(coalesce(p_dane -> 'opiekun' ->> 'imie', '') || coalesce(p_dane -> 'opiekun' ->> 'nazwisko', '')), '') is not null then
    v_dane := v_dane || jsonb_build_object('opiekun', jsonb_build_object(
      'imie', left(trim(coalesce(p_dane -> 'opiekun' ->> 'imie', '')), 60), 'nazwisko', left(trim(coalesce(p_dane -> 'opiekun' ->> 'nazwisko', '')), 80)));
  end if;
  select public.wydarzenie_umowa_wypelnij(t.tresc, v_dane, m.cena, m.zadatek, m.szczegoly ->> 'bonus', now())
    into v_tresc from public.wydarzenia_umowy_wzory t where t.id = m.wzor_id;

  return jsonb_build_object('ok', true, 'stan', 'do_podpisu', 'tytul', m.szczegoly ->> 'tytul', 'osoba', m.szczegoly -> 'osoba',
                            'platnik', nullif(v_platnik, ''), 'wazny_do', m.podpis_wazny_do, 'cena', m.cena, 'zadatek', m.zadatek,
                            'tresc', v_tresc);
end;
$$;
revoke all on function public.wydarzenie_umowa_link(text, jsonb) from public;
grant execute on function public.wydarzenie_umowa_link(text, jsonb) to anon, authenticated;

create or replace function public.wydarzenie_linki_moje(p_wydarzenie_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.wydarzenia_linki_wygas();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'umowa_id', m.id, 'uczestnik_id', m.uczestnik_id, 'osoba', m.szczegoly -> 'osoba', 'status', m.status,
             'wazny_do', m.podpis_wazny_do, 'podpisano_at', m.podpisano_at,
             'token', case when m.status = 'do_podpisu' then l.token end,
             'przepadlo', m.przepadlo, 'do_zwrotu', m.do_zwrotu, 'zwrot_at', m.zwrot_at) order by m.id)
      from public.wydarzenia_umowy m
      left join public.wydarzenia_umowy_linki l on l.umowa_id = m.id
     where m.wydarzenie_id = p_wydarzenie_id and m.klient_id is null
       and m.platnik_id in (select public.moje_id_klienta())
       and (m.status in ('do_podpisu', 'podpisana')
            or (m.status = 'wygasla' and coalesce((m.szczegoly ->> 'brak_podpisu')::boolean, false)))), '[]'::jsonb);
end;
$$;
revoke all on function public.wydarzenie_linki_moje(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_linki_moje(bigint) to authenticated;

-- poprzedni edytor wzorów (20261231233000)
create or replace function public.wydarzenie_umowa_wzor_blad(p_tytul text, p_tresc text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_dozwolone text[] := array['DATA_ZAWARCIA', 'UCZESTNIK', 'ADRES', 'PESEL', 'DOWOD', 'CENA', 'CENA_SLOWNIE',
                              'ZADATEK', 'ZADATEK_SLOWNIE', 'RESZTA', 'BONUS'];
  v_wymagane text[] := array['UCZESTNIK', 'PESEL', 'DOWOD', 'ADRES', 'CENA', 'ZADATEK'];
  v_pole text;
  v_brak text[];
  v_reszta text;
begin
  if char_length(coalesce(p_tytul, '')) < 3 or char_length(p_tytul) > 200 then
    return 'Nazwa wzoru: od 3 do 200 znaków.';
  end if;
  if char_length(coalesce(p_tresc, '')) < 200 then
    return 'Treść umowy jest za krótka (co najmniej 200 znaków).';
  end if;
  if char_length(p_tresc) > 60000 then
    return 'Treść umowy jest za długa (najwyżej 60 000 znaków).';
  end if;
  for v_pole in select distinct m[1] from regexp_matches(p_tresc, '\{\{([^{}]*)\}\}', 'g') m loop
    if not (v_pole = any (v_dozwolone)) then
      return 'Nieznane pole {{' || v_pole || '}} – sprawdź literówkę. Dozwolone: {{' || array_to_string(v_dozwolone, '}}, {{') || '}}.';
    end if;
  end loop;
  v_reszta := regexp_replace(p_tresc, '\{\{[A-Z_]+\}\}', '', 'g');
  if position('{{' in v_reszta) > 0 or position('}}' in v_reszta) > 0 then
    return 'W treści jest niedomknięte pole – każde pole zapisz jako {{NAZWA}} (dwa nawiasy z każdej strony).';
  end if;
  select array_agg(x) into v_brak from unnest(v_wymagane) x where position('{{' || x || '}}' in p_tresc) = 0;
  if v_brak is not null then
    return 'Brakuje obowiązkowych pól: {{' || array_to_string(v_brak, '}}, {{') || '}} – bez nich umowa nie będzie miała danych osoby albo kwot.';
  end if;
  return null;
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_blad(text, text) from public, anon, authenticated;

create or replace function public.wydarzenie_umowy_wzory_lista()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Wzory umów widzi tylko administrator.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', w.id, 'tytul', w.tytul, 'tresc', w.tresc, 'utworzono_at', w.utworzono_at, 'zmieniono_at', w.zmieniono_at,
             'wydarzenia', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'tytul', e.tytul) order by e.data_od, e.id)
                                       from public.wydarzenia e where e.umowa_wzor_id = w.id), '[]'::jsonb),
             'podpisane', (select count(*) from public.wydarzenia_umowy m where m.wzor_id = w.id and m.status in ('podpisana', 'rozwiazana')),
             'do_podpisu', (select count(*) from public.wydarzenia_umowy m where m.wzor_id = w.id and m.status = 'do_podpisu'),
             'wszystkie_umowy', (select count(*) from public.wydarzenia_umowy m where m.wzor_id = w.id))
           order by w.id)
      from public.wydarzenia_umowy_wzory w), '[]'::jsonb);
end;
$$;
revoke all on function public.wydarzenie_umowy_wzory_lista() from public, anon, authenticated;
grant execute on function public.wydarzenie_umowy_wzory_lista() to authenticated;

create or replace function public.wydarzenie_umowa_wzor_podglad(p_tresc text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Podgląd wzoru umowy jest tylko dla administratora.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'ok', true,
    'blad', public.wydarzenie_umowa_wzor_blad('Podgląd', coalesce(p_tresc, '')),
    'tresc', public.wydarzenie_umowa_wypelnij(
               replace(coalesce(p_tresc, ''), E'\r\n', E'\n'),
               jsonb_build_object('imie', 'Jan', 'nazwisko', 'Przykładowy', 'pesel', '90010112345', 'nr_dowodu', 'ABC123456',
                                  'adres', 'ul. Przykładowa 1, 72-600 Świnoujście'),
               1000, 400,
               'Przy opłacie całości Uczestnik może skorzystać z bonusu: koszulka wyjazdowa za cenę 60,00 zł. Cena zostaje doliczona do ceny udziału w wydarzeniu.',
               now()));
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_podglad(text) from public, anon, authenticated;
grant execute on function public.wydarzenie_umowa_wzor_podglad(text) to authenticated;

create or replace function public.wydarzenie_umowa_wzor_zapisz(p_id bigint, p_tytul text, p_tresc text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tytul text := regexp_replace(trim(coalesce(p_tytul, '')), '\s+', ' ', 'g');
  v_tresc text := trim(replace(coalesce(p_tresc, ''), E'\r\n', E'\n'));
  v_blad text;
  v_podpisane integer;
  v_do_podpisu integer;
  v_id bigint;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Wzory umów zmienia tylko administrator.');
  end if;
  v_blad := public.wydarzenie_umowa_wzor_blad(v_tytul, v_tresc);
  if v_blad is not null then
    return jsonb_build_object('ok', false, 'powod', v_blad);
  end if;
  if exists (select 1 from public.wydarzenia_umowy_wzory w
              where lower(w.tytul) = lower(v_tytul) and (p_id is null or w.id <> p_id)) then
    return jsonb_build_object('ok', false, 'powod', 'Wzór o tej nazwie już jest – nadaj inną nazwę (np. z dopiskiem „wersja 2”).');
  end if;

  if p_id is null then
    insert into public.wydarzenia_umowy_wzory (tytul, tresc, zmieniono_at, zmienil)
    values (v_tytul, v_tresc, now(), nullif(lower(coalesce(auth.jwt() ->> 'email', '')), ''))
    returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'nowy', true, 'do_podpisu', 0);
  end if;

  perform 1 from public.wydarzenia_umowy_wzory w where w.id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wzoru – odśwież listę.');
  end if;
  select count(*) filter (where m.status in ('podpisana', 'rozwiazana')), count(*) filter (where m.status = 'do_podpisu')
    into v_podpisane, v_do_podpisu
    from public.wydarzenia_umowy m where m.wzor_id = p_id;
  if v_podpisane > 0 then
    return jsonb_build_object('ok', false, 'powod',
      'Tę umowę podpisało już ' || v_podpisane || ' os. – jej treści nie można zmienić. Zrób kopię („Skopiuj”), popraw ją i wybierz kopię w wydarzeniu.');
  end if;
  update public.wydarzenia_umowy_wzory w
     set tytul = v_tytul, tresc = v_tresc, zmieniono_at = now(),
         zmienil = nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
   where w.id = p_id;
  return jsonb_build_object('ok', true, 'id', p_id, 'nowy', false, 'do_podpisu', v_do_podpisu);
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_zapisz(bigint, text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_umowa_wzor_zapisz(bigint, text, text) to authenticated;

create or replace function public.wydarzenie_umowa_wzor_usun(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wydarzenia text;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Wzory umów usuwa tylko administrator.');
  end if;
  perform 1 from public.wydarzenia_umowy_wzory w where w.id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wzoru – odśwież listę.');
  end if;
  select string_agg('„' || e.tytul || '”', ', ' order by e.id) into v_wydarzenia
    from public.wydarzenia e where e.umowa_wzor_id = p_id;
  if v_wydarzenia is not null then
    return jsonb_build_object('ok', false, 'powod',
      'Wzór jest wybrany w wydarzeniu ' || v_wydarzenia || ' – najpierw zmień tam umowę albo wybierz „Bez umowy”.');
  end if;
  if exists (select 1 from public.wydarzenia_umowy m where m.wzor_id = p_id) then
    return jsonb_build_object('ok', false, 'powod', 'Według tego wzoru są już umowy (także dawne) – wzór zostaje w historii.');
  end if;
  delete from public.wydarzenia_umowy_wzory w where w.id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_usun(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_umowa_wzor_usun(bigint) to authenticated;
