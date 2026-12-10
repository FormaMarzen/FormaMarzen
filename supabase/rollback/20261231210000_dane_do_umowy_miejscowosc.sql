-- Cofnięcie 20261231210000_dane_do_umowy_miejscowosc.sql: wraca jedno pole adresu (kod i miejscowość dopisane
-- na końcu adresu, żeby nic nie zginęło), stare wersje funkcji z 20261217090000 i 20261218090000, bez wyzwalacza pełnego adresu.

drop trigger if exists umowy_pelny_adres on public.umowy;
drop function if exists public.umowy_pelny_adres();

update public.dane_do_umowy d
   set adres = left(concat_ws(', ', d.adres, nullif(trim(concat_ws(' ', d.kod_pocztowy, d.miejscowosc)), '')), 200)
 where d.kod_pocztowy is not null or d.miejscowosc is not null;

drop function if exists public.dane_do_umowy_zapisz(bigint, text, text, text, text, text);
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

create or replace function public.umowy_korekta_danych()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (old.pesel, old.nr_dowodu, old.adres) is distinct from (new.pesel, new.nr_dowodu, new.adres) then
    insert into public.umowy_korekty (umowa_id, zmienil, stare, nowe)
    select u.id, new.zmienil,
           jsonb_build_object('pesel', old.pesel, 'nr_dowodu', old.nr_dowodu, 'adres', old.adres),
           jsonb_build_object('pesel', new.pesel, 'nr_dowodu', new.nr_dowodu, 'adres', new.adres)
      from public.umowy u
     where u.klient_id = new.klient_id and u.status = 'podpisana';
  end if;
  return new;
end;
$$;
revoke all on function public.umowy_korekta_danych() from public, anon, authenticated;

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
           'pesel', d.pesel, 'nr_dowodu', d.nr_dowodu, 'adres', d.adres)
    from public.klienci k
    left join public.dane_do_umowy d on d.klient_id = k.id
   where k.id = p_klient_id;
$$;
revoke all on function public.umowa_dane_uczestnika(bigint) from public, anon, authenticated;

alter table public.dane_do_umowy drop constraint if exists dane_do_umowy_kod_check;
alter table public.dane_do_umowy drop constraint if exists dane_do_umowy_miejscowosc_check;
alter table public.dane_do_umowy drop column if exists kod_pocztowy;
alter table public.dane_do_umowy drop column if exists miejscowosc;
