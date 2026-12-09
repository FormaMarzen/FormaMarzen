-- Umowy online, krok 1: dane do umowy (PESEL, numer dowodu osobistego, adres zamieszkania) – 09.12.2026
--
-- Właściciel: PESEL i numer dowodu są w umowie obowiązkowe (na wypadek dochodzenia należności w sądzie).
-- Zabezpieczenia przed nieprawdziwymi danymi (darmowe):
--   * cyfra kontrolna PESEL i poprawna data zapisana w numerze,
--   * PESEL zgodny z datą urodzenia w profilu (kolumna "Urodziny"; gdy jest wpisana),
--   * cyfra kontrolna numeru dowodu (3 litery + 6 cyfr),
--   * jeden PESEL = jedno konto,
--   * administrator potwierdza dane z dowodem w klubie („Dane sprawdzone z dowodem”, kto i kiedy);
--     każda zmiana PESEL-u, dowodu lub adresu kasuje to potwierdzenie.
--
--  * dane_do_umowy – jeden wiersz na klubowicza. Czyta: sam klubowicz i administrator (trener – nie).
--      Zapis tylko przez funkcje poniżej (bez bezpośredniego dostępu do tabeli).
--  * pesel_poprawny(text), pesel_data_urodzenia(text), dowod_poprawny(text) – sprawdzanie numerów.
--  * dane_do_umowy_zapisz(klient_id, pesel, nr_dowodu, adres) – klubowicz (swoje) albo administrator.
--  * dane_do_umowy_potwierdz(klient_id, potwierdzone) – tylko administrator.
--  * dane_do_umowy_usun(klient_id) – tylko administrator (np. na prośbę klubowicza – RODO).
-- Cofnięcie: supabase/rollback/20261217090000_dane_do_umowy.sql

-- 1. sprawdzanie numerów
create or replace function public.pesel_data_urodzenia(p_pesel text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  r integer; m integer; d integer; stulecie integer;
begin
  if p_pesel is null or p_pesel !~ '^[0-9]{11}$' then
    return null;
  end if;
  r := substr(p_pesel, 1, 2)::integer;
  m := substr(p_pesel, 3, 2)::integer;
  d := substr(p_pesel, 5, 2)::integer;
  if m between 81 and 92 then stulecie := 1800; m := m - 80;
  elsif m between 1 and 12 then stulecie := 1900;
  elsif m between 21 and 32 then stulecie := 2000; m := m - 20;
  elsif m between 41 and 52 then stulecie := 2100; m := m - 40;
  elsif m between 61 and 72 then stulecie := 2200; m := m - 60;
  else return null;
  end if;
  begin
    return make_date(stulecie + r, m, d);
  exception when others then
    return null;
  end;
end;
$$;
revoke all on function public.pesel_data_urodzenia(text) from public, anon, authenticated;

-- PESEL: 11 cyfr, prawdziwa data i cyfra kontrolna (wagi 1-3-7-9)
create or replace function public.pesel_poprawny(p_pesel text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  wagi integer[] := array[1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
  suma integer := 0;
begin
  if p_pesel is null or p_pesel !~ '^[0-9]{11}$' or public.pesel_data_urodzenia(p_pesel) is null then
    return false;
  end if;
  for i in 1..10 loop
    suma := suma + substr(p_pesel, i, 1)::integer * wagi[i];
  end loop;
  return (10 - suma % 10) % 10 = substr(p_pesel, 11, 1)::integer;
end;
$$;
revoke all on function public.pesel_poprawny(text) from public, anon, authenticated;

-- dowód osobisty: 3 litery + 6 cyfr; pierwsza cyfra jest kontrolna (wagi 7-3-1-9-7-3-1-7-3, litera A = 10)
create or replace function public.dowod_poprawny(p_numer text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  wagi integer[] := array[7, 3, 1, 9, 7, 3, 1, 7, 3];
  suma integer := 0;
  znak text;
begin
  if p_numer is null or p_numer !~ '^[A-Z]{3}[0-9]{6}$' then
    return false;
  end if;
  for i in 1..9 loop
    znak := substr(p_numer, i, 1);
    suma := suma + (case when znak between 'A' and 'Z' then ascii(znak) - 55 else znak::integer end) * wagi[i];
  end loop;
  return suma % 10 = 0;
end;
$$;
revoke all on function public.dowod_poprawny(text) from public, anon, authenticated;

-- 2. tabela
create table if not exists public.dane_do_umowy (
  klient_id bigint primary key references public.klienci (id) on delete cascade,
  pesel text not null,
  nr_dowodu text not null,
  adres text not null,
  sprawdzone_at timestamptz,
  sprawdzone_przez text,
  zmieniono_at timestamptz not null default now(),
  zmienil text,
  constraint dane_do_umowy_pesel_check check (public.pesel_poprawny(pesel)),
  constraint dane_do_umowy_dowod_check check (public.dowod_poprawny(nr_dowodu)),
  constraint dane_do_umowy_adres_check check (char_length(adres) between 5 and 200)
);
create unique index if not exists dane_do_umowy_pesel_unikalny on public.dane_do_umowy (pesel);

alter table public.dane_do_umowy enable row level security;
revoke all on table public.dane_do_umowy from anon, authenticated;
grant select on table public.dane_do_umowy to authenticated;

drop policy if exists "dane_do_umowy: swoje albo administrator" on public.dane_do_umowy;
create policy "dane_do_umowy: swoje albo administrator" on public.dane_do_umowy
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));

-- 3. zapis: klubowicz (swoje dane) albo administrator; każda zmiana kasuje potwierdzenie z dowodem
create or replace function public.dane_do_umowy_zapisz(p_klient_id bigint, p_pesel text, p_nr_dowodu text, p_adres text)
returns public.dane_do_umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pesel text := regexp_replace(coalesce(p_pesel, ''), '\s', '', 'g');
  v_dowod text := upper(regexp_replace(coalesce(p_nr_dowodu, ''), '[\s-]', '', 'g'));
  v_adres text := regexp_replace(trim(coalesce(p_adres, '')), '\s+', ' ', 'g');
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

  if char_length(v_adres) < 5 or char_length(v_adres) > 200 then
    raise exception 'Podaj pełny adres zamieszkania (ulica i numer, kod pocztowy, miejscowość).' using errcode = '22023';
  end if;

  if exists (select 1 from public.dane_do_umowy d where d.pesel = v_pesel and d.klient_id <> p_klient_id) then
    raise exception 'Ten PESEL jest już przypisany do innego konta w klubie. Skontaktuj się z klubem.' using errcode = '23505';
  end if;

  select * into v_stare from public.dane_do_umowy d where d.klient_id = p_klient_id for update;
  if found and v_stare.pesel = v_pesel and v_stare.nr_dowodu = v_dowod and v_stare.adres = v_adres then
    return v_stare;  -- bez zmian: potwierdzenie z dowodem zostaje
  end if;

  insert into public.dane_do_umowy as d (klient_id, pesel, nr_dowodu, adres, sprawdzone_at, sprawdzone_przez, zmieniono_at, zmienil)
  values (p_klient_id, v_pesel, v_dowod, v_adres, null, null, now(), nullif(v_email, ''))
  on conflict (klient_id) do update
    set pesel = excluded.pesel, nr_dowodu = excluded.nr_dowodu, adres = excluded.adres,
        sprawdzone_at = null, sprawdzone_przez = null, zmieniono_at = now(), zmienil = excluded.zmienil
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.dane_do_umowy_zapisz(bigint, text, text, text) from public, anon;
grant execute on function public.dane_do_umowy_zapisz(bigint, text, text, text) to authenticated;

-- 4. potwierdzenie z dowodem w klubie – tylko administrator
create or replace function public.dane_do_umowy_potwierdz(p_klient_id bigint, p_potwierdzone boolean)
returns public.dane_do_umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wynik public.dane_do_umowy;
begin
  if not public.is_admin() then
    raise exception 'Dane z dowodem potwierdza tylko administrator.' using errcode = '42501';
  end if;
  update public.dane_do_umowy d
     set sprawdzone_at = case when p_potwierdzone then now() end,
         sprawdzone_przez = case when p_potwierdzone then lower(coalesce(auth.jwt() ->> 'email', '')) end
   where d.klient_id = p_klient_id
  returning * into v_wynik;
  if not found then
    raise exception 'Ten klubowicz nie ma jeszcze wpisanych danych do umowy.' using errcode = 'P0002';
  end if;
  return v_wynik;
end;
$$;
revoke all on function public.dane_do_umowy_potwierdz(bigint, boolean) from public, anon;
grant execute on function public.dane_do_umowy_potwierdz(bigint, boolean) to authenticated;

-- 5. usunięcie danych – tylko administrator (np. na prośbę klubowicza)
create or replace function public.dane_do_umowy_usun(p_klient_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Dane do umowy usuwa tylko administrator.' using errcode = '42501';
  end if;
  delete from public.dane_do_umowy d where d.klient_id = p_klient_id;
  return found;
end;
$$;
revoke all on function public.dane_do_umowy_usun(bigint) from public, anon;
grant execute on function public.dane_do_umowy_usun(bigint) to authenticated;
