-- Wydarzenia: edytor wzorów umów obozów w aplikacji (administrator) – 11.12.2026
--
--  * Administrator dodaje, kopiuje, poprawia i usuwa wzory umów w zakładce Wydarzenia („📄 Wzory umów”), bez pisania
--    do programisty. Wzór wybiera potem w edycji wydarzenia („Umowa przy zapisie”).
--  * Zasady:
--      - wzoru, który ma już podpisane umowy (także później rozwiązane), nie można zmienić (wszyscy uczestnicy mają tę samą treść) –
--        trzeba zrobić kopię i wybrać ją w wydarzeniu; podpisane umowy mają i tak zapisaną własną treść,
--      - umowy jeszcze niepodpisane („do podpisu”) dostaną nową treść przy podpisie (administrator widzi, ile ich jest),
--      - usunąć można tylko wzór nieużywany (bez wydarzenia i bez żadnej umowy),
--      - pola {{…}} sprawdzane: tylko znane nazwy, bez niedomkniętych nawiasów; obowiązkowe: UCZESTNIK, PESEL, DOWOD,
--        ADRES, CENA, ZADATEK (umowa zawsze ma dane osoby i kwoty),
--      - podgląd: treść z przykładowymi danymi (ta sama funkcja wypełniania co przy podpisie).
--  * Tabela wzorów dalej tylko do odczytu dla administratora – zmiany wyłącznie przez funkcje poniżej.
-- Cofnięcie: supabase/rollback/20261231233000_wydarzenia_umowy_wzory_edytor.sql

alter table public.wydarzenia_umowy_wzory add column if not exists zmieniono_at timestamptz;
alter table public.wydarzenia_umowy_wzory add column if not exists zmienil text;

-- 1. Sprawdzenie treści (wewnętrzne): null = w porządku, inaczej opis błędu po polsku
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

-- 2. Lista wzorów z informacją, gdzie są używane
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

-- 3. Podgląd: treść z przykładowymi danymi (bez zapisywania)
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

-- 4. Zapis: nowy wzór (p_id = null) albo poprawka istniejącego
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

-- 5. Usunięcie – tylko wzór nieużywany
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
