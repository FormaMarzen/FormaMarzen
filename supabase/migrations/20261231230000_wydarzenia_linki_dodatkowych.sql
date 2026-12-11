-- Wydarzenia, krok C: umowa obozu dla dodatkowych osób (bez konta) przez link – 2 dni na podpis (decyzje właściciela
-- 10–11.12.2026).
--
--  * Gdy klubowicz zapisuje (i płaci za) dodatkową osobę na wydarzenie z wybranym wzorem umowy, baza od razu tworzy
--    umowę tej osoby (do podpisu) i link (losowy, 64 znaki). Termin podpisu: 2 dni od zapisu tej osoby
--    (gotówka – od rezerwacji w aplikacji; online – od zaksięgowania wpłaty, bo do tej chwili to tylko 30-minutowa
--    rezerwacja, z której klubowicz może zrezygnować).
--    Zapisujący dostaje link na czacie i w zakładce Wydarzenia (przyciski „Wyślij link” / „Kopiuj link”).
--  * Osoba z linkiem (bez logowania) uzupełnia dane (PESEL, dowód, adres z kodem i miejscowością), czyta umowę,
--    zaznacza 3 zgody i podpisuje. Osoba niepełnoletnia (wiek z PESEL-u): podpisuje opiekun prawny (imię, nazwisko,
--    zaznaczenie „podpisuję jako rodzic/opiekun prawny”) – w umowie zdanie, kto zawarł umowę w imieniu małoletniego.
--    Dane osoby są tylko w jej umowie (nie tworzymy konta). Po podpisie link pokazuje już tylko „umowa podpisana”.
--  * Brak podpisu w 2 dni: zapis osoby znika, miejsce wraca do puli, umowa „wygasła”. Pieniądze: wpłata online –
--    przepada zadatek (§ 3 ust. 1), reszta do zwrotu; gotówka – zwrot całości. Administrator widzi „do zwrotu” i
--    zaznacza „Zwrócone”. Zapisujący dostaje wiadomość na czacie.
--  * wydarzenia_uczestnicy.wplacono_gotowka – ile z wpłat przyszło gotówką (potrzebne do rozliczenia powyżej).
-- Uprawnienia: link – tylko przez funkcje (tabela linków bez dostępu z aplikacji); zapisujący widzi linki swoich
-- osób (funkcja), administrator – wszystko; trener i gość – nic poza stroną z linkiem.
-- Cofnięcie: supabase/rollback/20261231230000_wydarzenia_linki_dodatkowych.sql

-- 1. Kolumny
alter table public.wydarzenia_uczestnicy add column if not exists wplacono_gotowka numeric not null default 0;

alter table public.wydarzenia_umowy add column if not exists platnik_id bigint references public.klienci (id) on delete set null;
alter table public.wydarzenia_umowy add column if not exists podpis_wazny_do timestamptz;
alter table public.wydarzenia_umowy add column if not exists przepadlo numeric(10, 2);
alter table public.wydarzenia_umowy add column if not exists do_zwrotu numeric(10, 2);
alter table public.wydarzenia_umowy add column if not exists zwrot_at timestamptz;
alter table public.wydarzenia_umowy add column if not exists zwrot_przez text;
create index if not exists wydarzenia_umowy_platnik on public.wydarzenia_umowy (platnik_id);

-- 2. Linki (tylko przez funkcje – bez dostępu z aplikacji)
create table if not exists public.wydarzenia_umowy_linki (
  umowa_id bigint primary key references public.wydarzenia_umowy (id) on delete cascade,
  token text not null unique check (token ~ '^[0-9a-f]{64}$'),
  utworzono_at timestamptz not null default now()
);
alter table public.wydarzenia_umowy_linki enable row level security;
revoke all on table public.wydarzenia_umowy_linki from anon, authenticated;

-- 3. Treść umowy: osoba małoletnia – kto zawiera umowę w jej imieniu (reszta jak w 20261231220000)
create or replace function public.wydarzenie_umowa_wypelnij(p_tresc text, p_dane jsonb, p_cena numeric, p_zadatek numeric,
                                                            p_bonus text, p_zawarta timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(p_tresc,
    '{{DATA_ZAWARCIA}}', coalesce(to_char(p_zawarta at time zone 'Europe/Warsaw', 'DD.MM.YYYY'), '……………')),
    '{{UCZESTNIK}}', coalesce(nullif(trim(concat_ws(' ', p_dane ->> 'imie', p_dane ->> 'nazwisko')), ''), '……………')
                     || case when nullif(trim(concat_ws(' ', p_dane -> 'opiekun' ->> 'imie', p_dane -> 'opiekun' ->> 'nazwisko')), '') is not null
                             then ' (osoba małoletnia, w imieniu której umowę zawiera rodzic / opiekun prawny: '
                                  || trim(concat_ws(' ', p_dane -> 'opiekun' ->> 'imie', p_dane -> 'opiekun' ->> 'nazwisko')) || ')'
                             else '' end),
    '{{ADRES}}', coalesce(nullif(p_dane ->> 'adres', ''), '……………')),
    '{{PESEL}}', coalesce(nullif(p_dane ->> 'pesel', ''), '……………')),
    '{{DOWOD}}', coalesce(nullif(p_dane ->> 'nr_dowodu', ''), '……………')),
    '{{CENA_SLOWNIE}}', public.kwota_slownie(p_cena)),
    '{{CENA}}', replace(to_char(p_cena, 'FM999999990.00'), '.', ',')),
    '{{ZADATEK_SLOWNIE}}', public.kwota_slownie(coalesce(p_zadatek, 0))),
    '{{ZADATEK}}', replace(to_char(coalesce(p_zadatek, 0), 'FM999999990.00'), '.', ',')),
    '{{RESZTA}}', replace(to_char(greatest(p_cena - coalesce(p_zadatek, 0), 0), 'FM999999990.00'), '.', ',')),
    '{{BONUS}}', coalesce(p_bonus, ''));
$$;
revoke all on function public.wydarzenie_umowa_wypelnij(text, jsonb, numeric, numeric, text, timestamptz) from public, anon, authenticated;

-- 4. Umowa + link dla dodatkowej osoby (wewnętrzne; wywołuje wyzwalacz przy zapisie)
create or replace function public.wydarzenie_umowa_dodatkowej_utworz(p_uczestnik_id bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  w record;
  m public.wydarzenia_umowy;
  v_cena numeric;
  v_kosz numeric;
  v_bonus text;
  v_token text;
  v_osoba text;
begin
  select * into u from public.wydarzenia_uczestnicy x where x.id = p_uczestnik_id;
  if not found or u.klient_id is not null or u.platnik_id is null or u.cena is null
     or coalesce(u.zrodlo, '') not in ('online', 'gotowka') then
    return null;
  end if;
  select e.id, e.tytul, e.umowa_wzor_id into w from public.wydarzenia e where e.id = u.wydarzenie_id;
  if w.umowa_wzor_id is null then
    return null;
  end if;
  if exists (select 1 from public.wydarzenia_umowy x where x.uczestnik_id = u.id and x.status in ('do_podpisu', 'podpisana')) then
    return null;
  end if;

  v_cena := round(u.cena - coalesce(u.koszulka_cena, 0), 2);
  v_kosz := coalesce(u.koszulka_cena, public.wydarzenie_koszulka_bonus_cena(u.wydarzenie_id));
  v_bonus := case when v_kosz is not null
                  then 'Przy opłacie całości Uczestnik może skorzystać z bonusu: koszulka wyjazdowa za cenę '
                       || replace(to_char(v_kosz, 'FM999999990.00'), '.', ',')
                       || ' zł. Cena zostaje doliczona do ceny udziału w wydarzeniu.'
                  else 'Przy opłacie całości Uczestnik może skorzystać z bonusu, jeśli Organizator ogłosi go w aplikacji „Forma Marzeń” (opis i cena bonusu podane w aplikacji). Cena bonusu zostaje doliczona do ceny udziału w wydarzeniu.' end;
  v_osoba := trim(coalesce(u.imie, '') || ' ' || coalesce(u.nazwisko, ''));

  insert into public.wydarzenia_umowy (wydarzenie_id, uczestnik_id, klient_id, platnik_id, wzor_id, cena, zadatek, szczegoly,
                                       podpis_wazny_do)
  values (u.wydarzenie_id, u.id, null, u.platnik_id, w.umowa_wzor_id, v_cena, round(u.zadatek, 2),
          jsonb_build_object('tytul', w.tytul, 'bonus', v_bonus, 'cena_opis', u.cena_opis,
                             'osoba', jsonb_build_object('imie', trim(coalesce(u.imie, '')), 'nazwisko', trim(coalesce(u.nazwisko, ''))),
                             'koszulka', case when u.koszulka_cena is not null
                                              then jsonb_build_object('rozmiar', u.koszulka_rozmiar, 'typ', u.koszulka_typ, 'cena', u.koszulka_cena) end),
          now() + interval '2 days')
  returning * into m;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.wydarzenia_umowy_linki (umowa_id, token) values (m.id, v_token);

  insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
  values (5000, 'Forma Marzeń (System)', null, u.platnik_id, null,
          '✍️ Umowa dla osoby „' || v_osoba || '” („' || coalesce(nullif(trim(w.tytul), ''), 'wydarzenie') || '”). '
            || 'Wyślij jej ten link – do ' || to_char(m.podpis_wazny_do at time zone 'Europe/Warsaw', 'DD.MM.YYYY, HH24:MI')
            || ' musi uzupełnić dane i podpisać umowę: https://forma-marzen.vercel.app/umowa-obozu/' || v_token
            || ' Bez podpisu w terminie zapis tej osoby wygaśnie, a miejsce wróci do puli (zadatek wpłacony online przepada, gotówkę oddamy). '
            || 'Link znajdziesz też w zakładce Wydarzenia.',
          false, false, '{}'::jsonb);
  return m.id;
end;
$$;
revoke all on function public.wydarzenie_umowa_dodatkowej_utworz(bigint) from public, anon, authenticated;

create or replace function public.wydarzenia_uczestnicy_umowa_dodatkowej()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- gotówka: od razu przy zapisie; online: dopiero po wpłacie (wydarzenie_wplata_zaksieguj)
  if new.klient_id is null and new.platnik_id is not null and new.zrodlo = 'gotowka' then
    perform public.wydarzenie_umowa_dodatkowej_utworz(new.id);
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_uczestnicy_umowa_dodatkowej() from public, anon, authenticated;
drop trigger if exists wydarzenia_uczestnicy_umowa_dodatkowej on public.wydarzenia_uczestnicy;
create trigger wydarzenia_uczestnicy_umowa_dodatkowej after insert on public.wydarzenia_uczestnicy
  for each row execute function public.wydarzenia_uczestnicy_umowa_dodatkowej();

-- 5. Brak podpisu w terminie: zapis znika, miejsce wraca, rozliczenie pieniędzy, wiadomość do zapisującego
create or replace function public.wydarzenia_linki_wygas(p_umowa_id bigint default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_online numeric;
  v_przepada numeric;
  v_zwrot numeric;
  v_n integer := 0;
  v_osoba text;
begin
  for r in
    select m.id as umowa_id, m.platnik_id as m_platnik, m.szczegoly, x.*, e.tytul as e_tytul
      from public.wydarzenia_umowy m
      join public.wydarzenia_uczestnicy x on x.id = m.uczestnik_id
      join public.wydarzenia e on e.id = x.wydarzenie_id
     where m.status = 'do_podpisu' and m.klient_id is null and m.podpis_wazny_do is not null
       and m.podpis_wazny_do < now() and x.klient_id is null
       and (p_umowa_id is null or m.id = p_umowa_id)
     for update of m, x
  loop
    v_online := greatest(coalesce(r.wplacono, 0) - coalesce(r.wplacono_gotowka, 0), 0);
    v_przepada := least(coalesce(r.zadatek, 0), v_online);
    v_zwrot := greatest(coalesce(r.wplacono, 0) - v_przepada, 0);
    v_osoba := trim(coalesce(r.imie, '') || ' ' || coalesce(r.nazwisko, ''));

    update public.wydarzenia_umowy x
       set przepadlo = nullif(v_przepada, 0), do_zwrotu = nullif(v_zwrot, 0),
           szczegoly = x.szczegoly || jsonb_build_object('brak_podpisu', true, 'wplacono', r.wplacono,
                                                         'wplacono_gotowka', r.wplacono_gotowka)
     where x.id = r.umowa_id;

    -- usunięcie zapisu: wyzwalacz z kroku B oznacza umowę jako „wygasła”; miejsce wraca do puli
    delete from public.wydarzenia_uczestnicy x where x.id = r.id;
    if r.pula_id is not null then
      update public.wydarzenia_progi_cenowe p set liczba_miejsc = coalesce(p.liczba_miejsc, 0) + 1 where p.id = r.pula_id;
    end if;

    if coalesce(r.platnik_id, r.m_platnik) is not null then
      insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
      values (5000, 'Forma Marzeń (System)', null, coalesce(r.platnik_id, r.m_platnik), null,
              '⌛ „' || v_osoba || '” nie podpisał(a) umowy na „' || coalesce(nullif(trim(r.e_tytul), ''), 'wydarzenie')
                || '” w ciągu 2 dni – zapis tej osoby wygasł, a miejsce wróciło do puli.'
                || case when v_przepada > 0 then ' Zadatek ' || to_char(v_przepada, 'FM999990.00') || ' zł wpłacony online przepada (§ 3 ust. 1 umowy).' else '' end
                || case when v_zwrot > 0 then ' Do zwrotu: ' || to_char(v_zwrot, 'FM999990.00') || ' zł – odbierzesz w klubie.' else '' end,
              false, false, '{}'::jsonb);
    end if;
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then
    perform public.wydarzenia_pule_przenies();
  end if;
  return v_n;
end;
$$;
revoke all on function public.wydarzenia_linki_wygas(bigint) from public, anon, authenticated;

-- 6. Strona z linkiem (bez logowania): stan umowy i podgląd treści z wpisanymi danymi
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

-- 7. Podpis przez link (bez logowania)
create or replace function public.wydarzenie_umowa_link_podpisz(p_token text, p_pesel text, p_nr_dowodu text, p_adres text,
                                                                p_kod_pocztowy text, p_miejscowosc text,
                                                                p_opiekun_imie text, p_opiekun_nazwisko text, p_opiekun boolean,
                                                                p_zgoda_umowa boolean, p_zgoda_zadatek boolean, p_oswiadczenie boolean,
                                                                p_urzadzenie text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l record;
  m public.wydarzenia_umowy;
  u record;
  v_pesel text := regexp_replace(coalesce(p_pesel, ''), '\s', '', 'g');
  v_dowod text := upper(regexp_replace(coalesce(p_nr_dowodu, ''), '[\s-]', '', 'g'));
  v_adres text := regexp_replace(trim(coalesce(p_adres, '')), '\s+', ' ', 'g');
  v_kod text := regexp_replace(coalesce(p_kod_pocztowy, ''), '\s', '', 'g');
  v_miasto text := regexp_replace(trim(coalesce(p_miejscowosc, '')), '\s+', ' ', 'g');
  v_op_imie text := regexp_replace(trim(coalesce(p_opiekun_imie, '')), '\s+', ' ', 'g');
  v_op_nazwisko text := regexp_replace(trim(coalesce(p_opiekun_nazwisko, '')), '\s+', ' ', 'g');
  v_teraz timestamptz := now();
  v_urodzenie date;
  v_maloletni boolean;
  v_dane jsonb;
  v_tresc text;
  v_naglowki json;
  v_ip text;
  v_wynik public.wydarzenia_umowy;
  v_osoba text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Nieprawidłowy link.' using errcode = '22023';
  end if;
  select * into l from public.wydarzenia_umowy_linki k where k.token = p_token;
  if not found then
    raise exception 'Nieprawidłowy link.' using errcode = '22023';
  end if;
  perform public.wydarzenia_linki_wygas(l.umowa_id);
  select * into m from public.wydarzenia_umowy x where x.id = l.umowa_id for update;
  if m.status = 'podpisana' then
    raise exception 'Ta umowa jest już podpisana.' using errcode = '22023';
  end if;
  if m.status <> 'do_podpisu' or m.podpis_wazny_do < v_teraz then
    raise exception 'Termin na podpisanie umowy minął – skontaktuj się z osobą, która Cię zapisała.' using errcode = '22023';
  end if;
  select * into u from public.wydarzenia_uczestnicy x where x.id = m.uczestnik_id for update;
  if not found then
    raise exception 'Ten zapis nie jest już aktualny – skontaktuj się z osobą, która Cię zapisała.' using errcode = '22023';
  end if;

  if not public.pesel_poprawny(v_pesel) then
    raise exception 'Nieprawidłowy numer PESEL – sprawdź, czy nie ma literówki.' using errcode = '22023';
  end if;
  v_urodzenie := public.pesel_data_urodzenia(v_pesel);
  if v_urodzenie > (v_teraz at time zone 'Europe/Warsaw')::date then
    raise exception 'Nieprawidłowy numer PESEL – data urodzenia z numeru jest w przyszłości.' using errcode = '22023';
  end if;
  if not public.dowod_poprawny(v_dowod) then
    raise exception 'Nieprawidłowy numer dowodu osobistego (3 litery i 6 cyfr, np. ABC123456) – sprawdź, czy nie ma literówki.' using errcode = '22023';
  end if;
  if v_kod ~ '^[0-9]{5}$' then
    v_kod := substr(v_kod, 1, 2) || '-' || substr(v_kod, 3);
  end if;
  if char_length(v_adres) < 3 or char_length(v_adres) > 200 then
    raise exception 'Podaj ulicę i numer domu (albo samą miejscowość i numer, jeśli nie ma ulicy).' using errcode = '22023';
  end if;
  if v_kod !~ '^[0-9]{2}-[0-9]{3}$' then
    raise exception 'Podaj kod pocztowy w formacie 00-000 (np. 72-600).' using errcode = '22023';
  end if;
  if char_length(v_miasto) < 2 or char_length(v_miasto) > 80 then
    raise exception 'Podaj miejscowość zamieszkania.' using errcode = '22023';
  end if;

  v_maloletni := v_urodzenie > ((v_teraz at time zone 'Europe/Warsaw')::date - interval '18 years')::date;
  if v_maloletni then
    if char_length(v_op_imie) < 2 or char_length(v_op_imie) > 60 or char_length(v_op_nazwisko) < 2 or char_length(v_op_nazwisko) > 80 then
      raise exception 'Uczestnik jest niepełnoletni – umowę podpisuje rodzic lub opiekun prawny. Podaj jego imię i nazwisko.' using errcode = '22023';
    end if;
    if not coalesce(p_opiekun, false) then
      raise exception 'Zaznacz, że podpisujesz umowę jako rodzic lub opiekun prawny uczestnika.' using errcode = '22023';
    end if;
  end if;
  if not (coalesce(p_zgoda_umowa, false) and coalesce(p_zgoda_zadatek, false) and coalesce(p_oswiadczenie, false)) then
    raise exception 'Zaznacz obie zgody i oświadczenie o prawdziwości danych.' using errcode = '22023';
  end if;
  if exists (select 1 from public.wydarzenia_umowy x
              where x.wydarzenie_id = m.wydarzenie_id and x.id <> m.id and x.status = 'podpisana'
                and x.dane_uczestnika ->> 'pesel' = v_pesel) then
    raise exception 'Osoba z tym numerem PESEL ma już podpisaną umowę na to wydarzenie.' using errcode = '23505';
  end if;

  v_osoba := trim(coalesce(u.imie, '') || ' ' || coalesce(u.nazwisko, ''));
  v_dane := jsonb_build_object('imie', trim(coalesce(u.imie, '')), 'nazwisko', trim(coalesce(u.nazwisko, '')),
                               'pesel', v_pesel, 'nr_dowodu', v_dowod,
                               'adres', v_adres || ', ' || v_kod || ' ' || v_miasto,
                               'ulica', v_adres, 'kod_pocztowy', v_kod, 'miejscowosc', v_miasto,
                               'data_urodzenia', to_char(v_urodzenie, 'YYYY-MM-DD'));
  if v_maloletni then
    v_dane := v_dane || jsonb_build_object('opiekun', jsonb_build_object('imie', v_op_imie, 'nazwisko', v_op_nazwisko));
  end if;

  -- cena i zadatek z zapisu (bez koszulki) – na wypadek zmiany przez administratora przed podpisem
  update public.wydarzenia_umowy x
     set cena = round(coalesce(u.cena, 0) - coalesce(u.koszulka_cena, 0), 2), zadatek = round(u.zadatek, 2)
   where x.id = m.id
  returning * into m;

  select public.wydarzenie_umowa_wypelnij(t.tresc, v_dane, m.cena, m.zadatek, m.szczegoly ->> 'bonus', v_teraz)
    into v_tresc from public.wydarzenia_umowy_wzory t where t.id = m.wzor_id;

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  update public.wydarzenia_umowy x
     set status = 'podpisana', status_zmiana_at = v_teraz, dane_uczestnika = v_dane, tresc = v_tresc,
         tresc_sha256 = encode(sha256(convert_to(v_tresc, 'UTF8')), 'hex'),
         zgoda_umowa = true, zgoda_zadatek = true, oswiadczenie_dane_prawdziwe = true,
         podpisano_at = v_teraz,
         podpis_email = nullif(lower(coalesce(auth.jwt() ->> 'email', '')), ''),
         podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400),
         szczegoly = x.szczegoly || jsonb_build_object('podpis_przez_link', true)
                     || case when v_maloletni then jsonb_build_object('podpisal_opiekun', v_op_imie || ' ' || v_op_nazwisko) else '{}'::jsonb end
   where x.id = m.id
  returning * into v_wynik;

  if m.platnik_id is not null then
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, m.platnik_id, null,
            '✅ „' || v_osoba || '” podpisał(a) umowę na „' || coalesce(nullif(trim(m.szczegoly ->> 'tytul'), ''), 'wydarzenie') || '”'
              || case when v_maloletni then ' (podpisał rodzic / opiekun prawny: ' || v_op_imie || ' ' || v_op_nazwisko || ')' else '' end || '.',
            false, false, '{}'::jsonb);
  end if;

  -- do PDF na stronie z linkiem (tylko teraz – później link pokazuje już tylko „umowa podpisana”)
  return jsonb_build_object('ok', true, 'umowa', to_jsonb(v_wynik) - 'podpis_ip' - 'podpis_urzadzenie' - 'podpis_email');
end;
$$;
revoke all on function public.wydarzenie_umowa_link_podpisz(text, text, text, text, text, text, text, text, boolean, boolean, boolean, boolean, text) from public;
grant execute on function public.wydarzenie_umowa_link_podpisz(text, text, text, text, text, text, text, text, boolean, boolean, boolean, boolean, text) to anon, authenticated;

-- 8. Zapisujący: linki i stan umów osób, za które płaci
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

-- 9. Administrator: zwrot pieniędzy po wygasłej umowie oznaczony jako zrobiony
create or replace function public.wydarzenie_zwrot_oznacz(p_umowa_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.wydarzenia_umowy;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Zwrot oznacza tylko administrator.');
  end if;
  select * into m from public.wydarzenia_umowy x where x.id = p_umowa_id for update;
  if not found or coalesce(m.do_zwrotu, 0) <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Przy tej umowie nie ma kwoty do zwrotu.');
  end if;
  if m.zwrot_at is not null then
    return jsonb_build_object('ok', false, 'powod', 'Zwrot jest już oznaczony.');
  end if;
  update public.wydarzenia_umowy x
     set zwrot_at = now(), zwrot_przez = nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
   where x.id = m.id;
  return jsonb_build_object('ok', true, 'do_zwrotu', m.do_zwrotu);
end;
$$;
revoke all on function public.wydarzenie_zwrot_oznacz(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_zwrot_oznacz(bigint) to authenticated;

-- 10. Księgowanie wpłaty – jak w 20261231170000_wydarzenia_koszulka_bonus.sql, plus: ile przyszło gotówką oraz
--     umowa z linkiem dla dodatkowej osoby (jeśli jeszcze jej nie ma – przy wpłacie online)
create or replace function public.wydarzenie_wplata_zaksieguj(p_uczestnik_id bigint, p_kwota numeric, p_sposob text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  w record;
  v_wplacono numeric;
  v_status text;
  v_reszta numeric;
  v_tresc text;
  v_termin text;
  v_odbiorca bigint;
begin
  select * into u from public.wydarzenia_uczestnicy x where x.id = p_uczestnik_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono zapisu');
  end if;
  select e.id, e.tytul, e.reszta_do into w from public.wydarzenia e where e.id = u.wydarzenie_id;
  v_wplacono := round(u.wplacono + greatest(coalesce(p_kwota, 0), 0), 2);
  v_status := case when u.cena is not null and v_wplacono >= u.cena then 'calosc'
                   when v_wplacono > 0 and (u.zadatek is null or v_wplacono >= least(u.zadatek, coalesce(u.cena, u.zadatek))) then 'zadatek'
                   else u.status_platnosci end;
  update public.wydarzenia_uczestnicy x
     set wplacono = v_wplacono, status_platnosci = v_status, rezerwacja_do = null,
         wplacono_gotowka = round(x.wplacono_gotowka + case when p_sposob = 'gotowka' then greatest(coalesce(p_kwota, 0), 0) else 0 end, 2)
   where x.id = u.id;

  -- rabat jednorazowy zużywa się przy pierwszej wpłacie (tylko zapisujący – dodatkowe osoby nie mają rabatu)
  if u.rabat_jednorazowy and u.wplacono = 0 and u.klient_id is not null then
    update public.klienci k
       set camp_discount_type = null, camp_discount_amount = null, camp_discount_unit = null, camp_discount_expiration = null
     where k.id = u.klient_id and coalesce(k.camp_discount_type, '') <> 'staly';
  end if;

  -- wiadomość na czacie: dla uczestnika, a za dodatkową osobę – dla zapisującego
  v_odbiorca := coalesce(u.klient_id, u.platnik_id);
  if v_odbiorca is not null then
    v_reszta := greatest(coalesce(u.cena, v_wplacono) - v_wplacono, 0);
    v_termin := case when w.reszta_do ~ '^\d{4}-\d{2}-\d{2}'
                     then ' do ' || to_char(substring(w.reszta_do from 1 for 10)::date, 'DD.MM.YYYY') else '' end;
    v_tresc := '✅ Zapis '
               || case when u.klient_id is null then '„' || trim(u.imie || ' ' || u.nazwisko) || '” ' else '' end
               || 'na „' || coalesce(nullif(trim(w.tytul), ''), 'wydarzenie') || '” potwierdzony. Wpłacono '
               || to_char(greatest(coalesce(p_kwota, 0), 0), 'FM999990.00') || ' zł'
               || case when p_sposob = 'online' then ' (online)' when p_sposob = 'gotowka' then ' (gotówka)' else '' end
               || '. Cena: ' || to_char(coalesce(u.cena, v_wplacono), 'FM999990.00') || ' zł'
               || case when u.koszulka_cena is not null
                       then ' (w tym koszulka ' || coalesce(u.koszulka_rozmiar, '') || ' – ' || to_char(u.koszulka_cena, 'FM999990.00') || ' zł)'
                       else '' end || '. '
               || case when v_reszta > 0 then 'Do dopłaty: ' || to_char(v_reszta, 'FM999990.00') || ' zł' || v_termin || '.'
                       else 'Całość opłacona – do zobaczenia!' end;
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    values (5000, 'Forma Marzeń (System)', null, v_odbiorca, null, v_tresc, false, false, '{}'::jsonb);
  end if;

  if u.klient_id is null and u.platnik_id is not null then
    perform public.wydarzenie_umowa_dodatkowej_utworz(u.id);
  end if;

  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'tytul', w.tytul,
                            'status', v_status, 'wplacono', v_wplacono, 'cena', u.cena, 'klient_id', u.klient_id);
end;
$$;
revoke all on function public.wydarzenie_wplata_zaksieguj(bigint, numeric, text) from public, anon, authenticated;

-- 11. Harmonogram: sprawdzanie terminów podpisu co 5 minut (tylko tam, gdzie jest pg_cron – na produkcji)
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('wydarzenia-linki-wygas') where exists (select 1 from cron.job where jobname = 'wydarzenia-linki-wygas');
    perform cron.schedule('wydarzenia-linki-wygas', '*/5 * * * *', 'select public.wydarzenia_linki_wygas();');
  end if;
end;
$cron$;
