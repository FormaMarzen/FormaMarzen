-- Wydarzenia – luka 2 (11.12.2026): osoba niepełnoletnia nie zapisuje się sama.
-- Decyzja właściciela: poniżej 18 lat w dniu rozpoczęcia wydarzenia klubowicz nie zapisze się sam przez aplikację
-- (online ani gotówką). Zapisuje go klub (administrator) albo rodzic lub opiekun przy swoim zapisie (jako dodatkową
-- osobę – umowę podpisuje opiekun przez link, to już działa).
--  * wiek: data urodzenia z profilu (klienci."Urodziny"), a gdy jej brak – z PESEL-u w danych do umowy;
--  * wieku nie znamy – klubowicz raz potwierdza „Mam ukończone 18 lat” (tabela pelnoletnosc_oswiadczenia);
--  * wyzwalacz na wydarzenia_uczestnicy – przy nowym zapisie samego siebie (klubowicz, nie administrator)
--    sprawdza wiek; przy odmowie cały zapis jest cofany (miejsce zostaje w puli), klubowicz dostaje komunikat;
--  * wyzwalacz na wydarzenia_umowy – umowy obozu nie podpisze sam klubowicz, którego PESEL wskazuje
--    na mniej niż 18 lat w dniu rozpoczęcia (np. gdy wcześniej potwierdził pełnoletność niezgodnie z prawdą).
-- Funkcje zapisu (wydarzenie_zapisz_sie, _gotowka, wydarzenie_zapisz_osoby) bez zmian.

create table if not exists public.pelnoletnosc_oswiadczenia (
  klient_id bigint primary key references public.klienci(id) on delete cascade,
  oswiadczono_at timestamptz not null default now()
);
alter table public.pelnoletnosc_oswiadczenia enable row level security;
revoke all on table public.pelnoletnosc_oswiadczenia from public, anon, authenticated;
drop policy if exists pelnoletnosc_oswiadczenia_admin on public.pelnoletnosc_oswiadczenia;
create policy pelnoletnosc_oswiadczenia_admin on public.pelnoletnosc_oswiadczenia
  for select to authenticated using (public.is_admin());
grant select on table public.pelnoletnosc_oswiadczenia to authenticated;
-- administrator może usunąć potwierdzenie (np. złożone niezgodnie z prawdą) – klubowicz zostanie zapytany ponownie
drop policy if exists pelnoletnosc_oswiadczenia_admin_usun on public.pelnoletnosc_oswiadczenia;
create policy pelnoletnosc_oswiadczenia_admin_usun on public.pelnoletnosc_oswiadczenia
  for delete to authenticated using (public.is_admin());
grant delete on table public.pelnoletnosc_oswiadczenia to authenticated;

-- data urodzenia klubowicza: profil (RRRR-MM-DD), a gdy brak – PESEL z danych do umowy
create or replace function public.klient_data_urodzenia(p_klient_id bigint)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tekst text;
  v_data date;
begin
  select trim(coalesce(k."Urodziny", '')) into v_tekst from public.klienci k where k.id = p_klient_id;
  if v_tekst ~ '^\d{4}-\d{2}-\d{2}$' then
    begin
      v_data := v_tekst::date;
    exception when others then
      v_data := null;
    end;
  end if;
  if v_data is null then
    select public.pesel_data_urodzenia(d.pesel) into v_data from public.dane_do_umowy d where d.klient_id = p_klient_id;
  end if;
  return v_data;
end;
$$;
revoke all on function public.klient_data_urodzenia(bigint) from public, anon, authenticated;

-- wiek w dniu rozpoczęcia wydarzenia: 'pelnoletni' | 'niepelnoletni' | 'nieznany'
create or replace function public.wydarzenie_pelnoletnosc(p_klient_id bigint, p_wydarzenie_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ur date;
  v_dzien date;
begin
  select coalesce(e.data_od, (now() at time zone 'Europe/Warsaw')::date) into v_dzien
    from public.wydarzenia e where e.id = p_wydarzenie_id;
  v_dzien := coalesce(v_dzien, (now() at time zone 'Europe/Warsaw')::date);
  v_ur := public.klient_data_urodzenia(p_klient_id);
  if v_ur is null then
    return case when exists (select 1 from public.pelnoletnosc_oswiadczenia o where o.klient_id = p_klient_id)
                then 'pelnoletni' else 'nieznany' end;
  end if;
  return case when (v_ur + interval '18 years')::date <= v_dzien then 'pelnoletni' else 'niepelnoletni' end;
end;
$$;
revoke all on function public.wydarzenie_pelnoletnosc(bigint, bigint) from public, anon, authenticated;

-- klubowicz potwierdza pełnoletność (gdy aplikacja nie zna jego wieku)
create or replace function public.oswiadcz_pelnoletnosc()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_klient bigint;
begin
  select min(x) into v_klient from public.moje_id_klienta() x;
  if v_klient is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  insert into public.pelnoletnosc_oswiadczenia (klient_id) values (v_klient)
    on conflict (klient_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.oswiadcz_pelnoletnosc() from public, anon, authenticated;
grant execute on function public.oswiadcz_pelnoletnosc() to authenticated;

create or replace function public.wydarzenia_uczestnicy_pelnoletnosc()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wiek text;
begin
  -- tylko klubowicz zapisujący samego siebie (administrator i serwer – bez zmian; dodatkowe osoby – bez konta)
  if new.klient_id is null or coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' or public.is_admin() then
    return new;
  end if;
  if not exists (select 1 from public.moje_id_klienta() k where k = new.klient_id) then
    return new;
  end if;
  v_wiek := public.wydarzenie_pelnoletnosc(new.klient_id, new.wydarzenie_id);
  if v_wiek = 'niepelnoletni' then
    raise exception 'Zapis przez aplikację jest tylko dla osób pełnoletnich. Osobę niepełnoletnią zapisuje klub (napisz do nas) albo rodzic lub opiekun przy swoim zapisie (przycisk „+ Dodaj osobę” – umowę podpisze opiekun).'
      using errcode = '22023', hint = 'niepelnoletni';
  elsif v_wiek = 'nieznany' then
    raise exception 'Potwierdź, że masz ukończone 18 lat.' using errcode = '22023', hint = 'potwierdz_wiek';
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_uczestnicy_pelnoletnosc() from public, anon, authenticated;

drop trigger if exists wydarzenia_uczestnicy_pelnoletnosc on public.wydarzenia_uczestnicy;
create trigger wydarzenia_uczestnicy_pelnoletnosc
  before insert on public.wydarzenia_uczestnicy
  for each row execute function public.wydarzenia_uczestnicy_pelnoletnosc();

-- umowa obozu podpisywana przez samego klubowicza: PESEL poniżej 18 lat w dniu rozpoczęcia – bez podpisu
create or replace function public.wydarzenia_umowy_pelnoletnosc()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ur date;
  v_dzien date;
begin
  if new.status is distinct from 'podpisana' or old.status is not distinct from 'podpisana' or new.klient_id is null then
    return new;
  end if;
  v_ur := public.pesel_data_urodzenia(new.dane_uczestnika ->> 'pesel');
  if v_ur is null then
    return new;
  end if;
  select coalesce(e.data_od, (now() at time zone 'Europe/Warsaw')::date) into v_dzien
    from public.wydarzenia e where e.id = new.wydarzenie_id;
  v_dzien := coalesce(v_dzien, (now() at time zone 'Europe/Warsaw')::date);
  if (v_ur + interval '18 years')::date > v_dzien then
    raise exception 'Według numeru PESEL nie masz ukończonych 18 lat w dniu rozpoczęcia wydarzenia – umowy nie podpiszesz sam(-a). Napisz do klubu – zapisze Cię klub albo rodzic lub opiekun przy swoim zapisie.'
      using errcode = '22023', hint = 'niepelnoletni';
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_umowy_pelnoletnosc() from public, anon, authenticated;

drop trigger if exists wydarzenia_umowy_pelnoletnosc on public.wydarzenia_umowy;
create trigger wydarzenia_umowy_pelnoletnosc
  before update of status on public.wydarzenia_umowy
  for each row execute function public.wydarzenia_umowy_pelnoletnosc();
