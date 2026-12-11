-- W6: link do aneksu (bez logowania) nie pokazuje PESEL-u, numeru dowodu ani adresu uczestnika.
--  * Do tej pory strona z linkiem dostawała treść aneksu wypełnioną danymi z podpisanej umowy, a po podpisie
--    cały zapis aneksu (z danymi). Kto miał link (np. przesłany dalej), widział te dane, choć nic nie wpisywał.
--  * Teraz treść dla linku jest wypełniana danymi zakrytymi: PESEL „*******1234”, dowód „******456”,
--    adres „(adres jak w umowie)”. Ta sama funkcja i te same daty – różni się tylko zakryciem.
--  * W bazie bez zmian: podpisany aneks zapisuje pełną treść i skrót SHA-256 jak dotąd. Administrator
--    i klubowicz w aplikacji widzą pełną treść jak dotąd.
--  * Funkcje jak w 20261231236000_wydarzenia_aneks.sql; zmienione tylko miejsca z treścią i danymi.

-- 1. Zakrycie danych (wewnętrzne)
create or replace function public.wydarzenie_dane_zakryte(p_dane jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_dane is null or jsonb_typeof(p_dane) <> 'object' then p_dane
  else (p_dane - 'pesel' - 'nr_dowodu' - 'adres' - 'ulica' - 'kod_pocztowy' - 'miejscowosc' - 'data_urodzenia')
       || case when nullif(p_dane ->> 'pesel', '') is not null
               then jsonb_build_object('pesel', repeat('*', greatest(char_length(p_dane ->> 'pesel') - 4, 0)) || right(p_dane ->> 'pesel', 4))
               else '{}'::jsonb end
       || case when nullif(p_dane ->> 'nr_dowodu', '') is not null
               then jsonb_build_object('nr_dowodu', repeat('*', greatest(char_length(p_dane ->> 'nr_dowodu') - 3, 0)) || right(p_dane ->> 'nr_dowodu', 3))
               else '{}'::jsonb end
       || case when nullif(p_dane ->> 'adres', '') is not null
               then jsonb_build_object('adres', '(adres jak w umowie)')
               else '{}'::jsonb end
  end;
$$;
revoke all on function public.wydarzenie_dane_zakryte(jsonb) from public, anon, authenticated;

-- 2. Treść aneksu dla linku (wewnętrzne): jak wydarzenie_aneks_tresc_teraz, ale z zakrytymi danymi
create or replace function public.wydarzenie_aneks_tresc_zakryta(p_aneks_id bigint, p_teraz timestamptz)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a public.wydarzenia_aneksy;
  m public.wydarzenia_umowy;
  u record;
  v_reszta numeric := 0;
  v_tresc text;
begin
  select * into a from public.wydarzenia_aneksy x where x.id = p_aneks_id;
  if not found then
    return null;
  end if;
  select * into m from public.wydarzenia_umowy x where x.id = a.umowa_id;
  select x.cena, x.wplacono into u from public.wydarzenia_uczestnicy x where x.id = a.uczestnik_id;
  if found then
    v_reszta := greatest(round(coalesce(u.cena, 0) - coalesce(u.wplacono, 0), 2), 0);
  end if;
  select public.wydarzenie_aneks_wypelnij(t.tresc, public.wydarzenie_dane_zakryte(m.dane_uczestnika), a.numer, m.podpisano_at,
                                          a.data_od, a.godz_od, a.data_do, a.godz_do, a.termin_doplaty, v_reszta, p_teraz)
    into v_tresc
    from public.wydarzenia_umowy_wzory t where t.id = a.wzor_id;
  return v_tresc;
end;
$$;
revoke all on function public.wydarzenie_aneks_tresc_zakryta(bigint, timestamptz) from public, anon, authenticated;

-- 3. Strona z linkiem: aneks do podpisu – treść z zakrytymi danymi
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
  a public.wydarzenia_aneksy;
  t jsonb;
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
    -- aneks czekający na podpis (krok D)
    select * into a from public.wydarzenia_aneksy x where x.umowa_id = m.id and x.status = 'do_podpisu';
    if found then
      t := public.wydarzenie_aneks_tresc_teraz(a.id, now());
      return jsonb_build_object('ok', true, 'stan', 'aneks', 'tytul', m.szczegoly ->> 'tytul', 'osoba', m.szczegoly -> 'osoba',
                                'podpisano_at', m.podpisano_at,
                                'opiekun', m.dane_uczestnika -> 'opiekun',
                                'aneks', jsonb_build_object('id', a.id, 'numer', a.numer, 'data_od', a.data_od, 'godz_od', a.godz_od,
                                                            'data_do', a.data_do, 'godz_do', a.godz_do,
                                                            'termin_doplaty', a.termin_doplaty, 'reszta', (t ->> 'reszta')::numeric),
                                'tresc', public.wydarzenie_aneks_tresc_zakryta(a.id, now()));
    end if;
    return jsonb_build_object('ok', true, 'stan', 'podpisana', 'tytul', m.szczegoly ->> 'tytul',
                              'osoba', m.szczegoly -> 'osoba', 'podpisano_at', m.podpisano_at,
                              'aneks_podpisany', (select max(x.numer) from public.wydarzenia_aneksy x
                                                   where x.umowa_id = m.id and x.status = 'podpisany'));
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
  select public.wydarzenie_umowa_wypelnij(t2.tresc, v_dane, m.cena, m.zadatek, m.szczegoly ->> 'bonus', now())
    into v_tresc from public.wydarzenia_umowy_wzory t2 where t2.id = m.wzor_id;

  return jsonb_build_object('ok', true, 'stan', 'do_podpisu', 'tytul', m.szczegoly ->> 'tytul', 'osoba', m.szczegoly -> 'osoba',
                            'platnik', nullif(v_platnik, ''), 'wazny_do', m.podpis_wazny_do, 'cena', m.cena, 'zadatek', m.zadatek,
                            'tresc', v_tresc);
end;
$$;
revoke all on function public.wydarzenie_umowa_link(text, jsonb) from public;
grant execute on function public.wydarzenie_umowa_link(text, jsonb) to anon, authenticated;

-- 4. Podpis aneksu przez link – w odpowiedzi (do PDF) treść i dane zakryte
create or replace function public.wydarzenie_aneks_link_podpisz(p_token text, p_zgoda boolean, p_opiekun boolean,
                                                               p_urzadzenie text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l record;
  m public.wydarzenia_umowy;
  a public.wydarzenia_aneksy;
  t jsonb;
  v_teraz timestamptz := now();
  v_naglowki json;
  v_ip text;
  v_wynik public.wydarzenia_aneksy;
  v_osoba text;
  v_opiekun text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Nieprawidłowy link.' using errcode = '22023';
  end if;
  select * into l from public.wydarzenia_umowy_linki k where k.token = p_token;
  if not found then
    raise exception 'Nieprawidłowy link.' using errcode = '22023';
  end if;
  select * into m from public.wydarzenia_umowy x where x.id = l.umowa_id;
  if m.status is distinct from 'podpisana' then
    raise exception 'Najpierw musi być podpisana umowa – odśwież stronę.' using errcode = '22023';
  end if;
  select * into a from public.wydarzenia_aneksy x where x.umowa_id = m.id and x.status = 'do_podpisu' for update;
  if not found then
    raise exception 'Ten aneks nie czeka na podpis – odśwież stronę.' using errcode = '22023';
  end if;
  v_opiekun := nullif(trim(coalesce(m.dane_uczestnika -> 'opiekun' ->> 'imie', '') || ' ' || coalesce(m.dane_uczestnika -> 'opiekun' ->> 'nazwisko', '')), '');
  if v_opiekun is not null and not coalesce(p_opiekun, false) then
    raise exception 'Zaznacz, że podpisujesz aneks jako rodzic lub opiekun prawny uczestnika.' using errcode = '22023';
  end if;
  if not coalesce(p_zgoda, false) then
    raise exception 'Zaznacz, że akceptujesz treść aneksu.' using errcode = '22023';
  end if;
  t := public.wydarzenie_aneks_tresc_teraz(a.id, v_teraz);
  if coalesce(t ->> 'tresc', '') = '' or t -> 'dane' is null or jsonb_typeof(t -> 'dane') <> 'object' then
    raise exception 'Nie udało się przygotować treści aneksu – skontaktuj się z klubem.' using errcode = '22023';
  end if;

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  update public.wydarzenia_aneksy x
     set status = 'podpisany', status_zmiana_at = v_teraz, dane_uczestnika = t -> 'dane', reszta = (t ->> 'reszta')::numeric,
         tresc = t ->> 'tresc', tresc_sha256 = encode(sha256(convert_to(t ->> 'tresc', 'UTF8')), 'hex'), zgoda_aneks = true,
         podpisano_at = v_teraz, podpis_email = nullif(lower(coalesce(auth.jwt() ->> 'email', '')), ''), podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400),
         szczegoly = x.szczegoly || jsonb_build_object('podpis_przez_link', true)
                     || case when v_opiekun is not null then jsonb_build_object('podpisal_opiekun', v_opiekun) else '{}'::jsonb end
   where x.id = a.id
  returning * into v_wynik;

  if m.platnik_id is not null then
    v_osoba := trim(coalesce(m.szczegoly -> 'osoba' ->> 'imie', '') || ' ' || coalesce(m.szczegoly -> 'osoba' ->> 'nazwisko', ''));
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, m.platnik_id, null,
            '✅ „' || coalesce(nullif(v_osoba, ''), 'uczestnik') || '” podpisał(a) Aneks nr ' || a.numer || ' do umowy na „'
              || coalesce(nullif(trim(m.szczegoly ->> 'tytul'), ''), 'wydarzenie') || '”'
              || case when v_opiekun is not null then ' (podpisał rodzic / opiekun prawny: ' || v_opiekun || ')' else '' end || '.',
            false, false, '{}'::jsonb);
  end if;

  -- do PDF na stronie z linkiem (tylko teraz). PESEL, dowód i adres zakryte (W6) – w bazie zostaje pełny podpisany tekst.
  return jsonb_build_object('ok', true, 'aneks', to_jsonb(v_wynik) - 'podpis_ip' - 'podpis_urzadzenie' - 'podpis_email'
                                                  || jsonb_build_object('tresc', public.wydarzenie_aneks_tresc_zakryta(a.id, v_teraz),
                                                                        'dane_uczestnika', public.wydarzenie_dane_zakryte(v_wynik.dane_uczestnika),
                                                                        'dane_zakryte', true));
end;
$$;
revoke all on function public.wydarzenie_aneks_link_podpisz(text, boolean, boolean, text) from public;
grant execute on function public.wydarzenie_aneks_link_podpisz(text, boolean, boolean, text) to anon, authenticated;
