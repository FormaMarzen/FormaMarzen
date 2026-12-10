-- Dane do umowy: kod pocztowy i miejscowość (decyzja właściciela 10.12.2026 – klubowicze wpisywali tylko ulicę).
--
--  * dane_do_umowy: nowe kolumny kod_pocztowy (NN-NNN) i miejscowosc; kolumna adres = ulica i numer.
--    Zapisane wcześniej dane zostają; brakujący kod i miejscowość klubowicz uzupełnia przy następnej umowie.
--  * dane_do_umowy_zapisz(..., p_kod_pocztowy, p_miejscowosc) – kod i miejscowość obowiązkowe. Gdy ich nie podano
--    (stara wersja aplikacji), baza bierze je z końca adresu „…, 72-600 Świnoujście”; bez nich – odmowa.
--  * umowa_dane_uczestnika: „adres” w umowie = „ulica i numer, kod miejscowość” (+ osobne pola).
--  * umowy_korekta_danych: zmiana kodu lub miejscowości po podpisie też trafia do korekt.
--  * umowy_pelny_adres (wyzwalacz): umowy nie da się podpisać bez kodu pocztowego i miejscowości.
-- Podpisane umowy zachowują swoją treść (adres z dnia podpisu).
-- Cofnięcie: supabase/rollback/20261231210000_dane_do_umowy_miejscowosc.sql

-- 1. kolumny
alter table public.dane_do_umowy add column if not exists kod_pocztowy text;
alter table public.dane_do_umowy add column if not exists miejscowosc text;
alter table public.dane_do_umowy drop constraint if exists dane_do_umowy_kod_check;
alter table public.dane_do_umowy add constraint dane_do_umowy_kod_check
  check (kod_pocztowy is null or kod_pocztowy ~ '^[0-9]{2}-[0-9]{3}$');
alter table public.dane_do_umowy drop constraint if exists dane_do_umowy_miejscowosc_check;
alter table public.dane_do_umowy add constraint dane_do_umowy_miejscowosc_check
  check (miejscowosc is null or char_length(miejscowosc) between 2 and 80);

-- 2. zapis danych (zastępuje wersję z 4 polami)
drop function if exists public.dane_do_umowy_zapisz(bigint, text, text, text);
create or replace function public.dane_do_umowy_zapisz(p_klient_id bigint, p_pesel text, p_nr_dowodu text, p_adres text,
                                                       p_kod_pocztowy text default null, p_miejscowosc text default null)
returns public.dane_do_umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pesel text := regexp_replace(coalesce(p_pesel, ''), '\s', '', 'g');
  v_dowod text := upper(regexp_replace(coalesce(p_nr_dowodu, ''), '[\s-]', '', 'g'));
  v_adres text := regexp_replace(trim(coalesce(p_adres, '')), '\s+', ' ', 'g');
  v_kod text := regexp_replace(coalesce(p_kod_pocztowy, ''), '\s', '', 'g');
  v_miasto text := regexp_replace(trim(coalesce(p_miejscowosc, '')), '\s+', ' ', 'g');
  v_czesci text[];
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_urodziny text;
  v_data date;
  v_stare public.dane_do_umowy;
  v_wynik public.dane_do_umowy;
begin
  if not public.is_admin() and not exists (select 1 from public.moje_id_klienta() m where m = p_klient_id) then
    raise exception 'Możesz zmienić tylko swoje dane.' using errcode = '42501';
  end if;

  select k."Urodziny" into v_urodziny from public.klienci k where k.id = p_klient_id;
  if not found then
    raise exception 'Nie znaleziono klubowicza.' using errcode = 'P0002';
  end if;

  if not public.pesel_poprawny(v_pesel) then
    raise exception 'Nieprawidłowy numer PESEL – sprawdź, czy nie ma literówki.' using errcode = '22023';
  end if;
  v_data := public.pesel_data_urodzenia(v_pesel);
  if v_data > current_date then
    raise exception 'Nieprawidłowy numer PESEL – data urodzenia z numeru jest w przyszłości.' using errcode = '22023';
  end if;
  if trim(coalesce(v_urodziny, '')) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
     and substr(trim(v_urodziny), 1, 10) <> to_char(v_data, 'YYYY-MM-DD') then
    raise exception 'PESEL nie zgadza się z datą urodzenia w profilu (z PESEL wychodzi %). Sprawdź PESEL albo datę urodzenia w „Mój profil”.',
      to_char(v_data, 'DD.MM.YYYY') using errcode = '22023';
  end if;

  if not public.dowod_poprawny(v_dowod) then
    raise exception 'Nieprawidłowy numer dowodu osobistego (3 litery i 6 cyfr, np. ABC123456) – sprawdź, czy nie ma literówki.' using errcode = '22023';
  end if;

  -- stara wersja aplikacji (jedno pole adresu): kod i miejscowość z końca adresu „…, 72-600 Świnoujście”
  if v_kod = '' and v_miasto = '' then
    v_czesci := regexp_match(v_adres, '^(.*?)[,\s]+([0-9]{2}-?[0-9]{3})\s+(.+)$');
    if v_czesci is not null then
      v_adres := trim(both ' ,' from v_czesci[1]);
      v_kod := v_czesci[2];
      v_miasto := trim(v_czesci[3]);
    end if;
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

  if exists (select 1 from public.dane_do_umowy d where d.pesel = v_pesel and d.klient_id <> p_klient_id) then
    raise exception 'Ten PESEL jest już przypisany do innego konta w klubie. Skontaktuj się z klubem.' using errcode = '23505';
  end if;

  select * into v_stare from public.dane_do_umowy d where d.klient_id = p_klient_id for update;
  if found and v_stare.pesel = v_pesel and v_stare.nr_dowodu = v_dowod and v_stare.adres = v_adres
     and v_stare.kod_pocztowy is not distinct from v_kod and v_stare.miejscowosc is not distinct from v_miasto then
    return v_stare;  -- bez zmian: potwierdzenie z dowodem zostaje
  end if;

  insert into public.dane_do_umowy as d (klient_id, pesel, nr_dowodu, adres, kod_pocztowy, miejscowosc,
                                         sprawdzone_at, sprawdzone_przez, zmieniono_at, zmienil)
  values (p_klient_id, v_pesel, v_dowod, v_adres, v_kod, v_miasto, null, null, now(), nullif(v_email, ''))
  on conflict (klient_id) do update
    set pesel = excluded.pesel, nr_dowodu = excluded.nr_dowodu, adres = excluded.adres,
        kod_pocztowy = excluded.kod_pocztowy, miejscowosc = excluded.miejscowosc,
        sprawdzone_at = null, sprawdzone_przez = null, zmieniono_at = now(), zmienil = excluded.zmienil
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.dane_do_umowy_zapisz(bigint, text, text, text, text, text) from public, anon;
grant execute on function public.dane_do_umowy_zapisz(bigint, text, text, text, text, text) to authenticated;

-- 3. korekty po podpisie – także kod i miejscowość
create or replace function public.umowy_korekta_danych()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (old.pesel, old.nr_dowodu, old.adres, old.kod_pocztowy, old.miejscowosc)
     is distinct from (new.pesel, new.nr_dowodu, new.adres, new.kod_pocztowy, new.miejscowosc) then
    insert into public.umowy_korekty (umowa_id, zmienil, stare, nowe)
    select u.id, new.zmienil,
           jsonb_build_object('pesel', old.pesel, 'nr_dowodu', old.nr_dowodu, 'adres', old.adres,
                              'kod_pocztowy', old.kod_pocztowy, 'miejscowosc', old.miejscowosc),
           jsonb_build_object('pesel', new.pesel, 'nr_dowodu', new.nr_dowodu, 'adres', new.adres,
                              'kod_pocztowy', new.kod_pocztowy, 'miejscowosc', new.miejscowosc)
      from public.umowy u
     where u.klient_id = new.klient_id and u.status = 'podpisana';
  end if;
  return new;
end;
$$;
revoke all on function public.umowy_korekta_danych() from public, anon, authenticated;

-- 4. dane uczestnika do umowy: pełny adres
create or replace function public.umowa_dane_uczestnika(p_klient_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'imie', trim(coalesce(k."Imię", '')),
           'nazwisko', trim(coalesce(k."Nazwisko", '')),
           'email', lower(trim(coalesce(k."E-mail", ''))),
           'pesel', d.pesel, 'nr_dowodu', d.nr_dowodu,
           'adres', nullif(concat_ws(', ', nullif(d.adres, ''),
                                     nullif(trim(concat_ws(' ', d.kod_pocztowy, d.miejscowosc)), '')), ''),
           'ulica', d.adres, 'kod_pocztowy', d.kod_pocztowy, 'miejscowosc', d.miejscowosc)
    from public.klienci k
    left join public.dane_do_umowy d on d.klient_id = k.id
   where k.id = p_klient_id;
$$;
revoke all on function public.umowa_dane_uczestnika(bigint) from public, anon, authenticated;

-- 5. podpis tylko z pełnym adresem (kod pocztowy i miejscowość)
create or replace function public.umowy_pelny_adres()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'podpisana' and old.status is distinct from 'podpisana'
     and (coalesce(new.dane_uczestnika ->> 'kod_pocztowy', '') = '' or coalesce(new.dane_uczestnika ->> 'miejscowosc', '') = '') then
    raise exception 'Uzupełnij w danych do umowy kod pocztowy i miejscowość – bez pełnego adresu nie można zawrzeć umowy.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.umowy_pelny_adres() from public, anon, authenticated;
drop trigger if exists umowy_pelny_adres on public.umowy;
create trigger umowy_pelny_adres before update on public.umowy
  for each row execute function public.umowy_pelny_adres();
