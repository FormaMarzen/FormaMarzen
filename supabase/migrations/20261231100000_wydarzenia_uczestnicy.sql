-- Wydarzenia: uczestnicy w osobnej tabeli (z ceną i datami wpłat), 10.12.2026
--
-- Przed zmianą lista uczestników była jednym polem JSON w wydarzeniu (wydarzenia.uczestnicy):
--  * bez ceny, bez daty wpłaty zadatku/całości, bez powiązania z kontem (tylko id albo e-mail w tekście),
--  * każdy zalogowany pobierał całe pole – razem z adresami e-mail wszystkich uczestników.
--
-- Po zmianie (krok 3 przebudowy Wydarzeń, decyzje właściciela z 10.12.2026):
--  * tabela wydarzenia_uczestnicy – jeden wiersz = jeden uczestnik: konto klubowicza (albo wpis ręczny), cena,
--    zadatek, data wpłaty zadatku i całości (ustawiane samoczynnie przy zmianie statusu), kolejność na liście,
--  * odczyt: administrator – wszystko; zalogowany – tylko swoje wiersze; lista do wyświetlenia (imię, nazwisko albo
--    inicjał, bez e-maili) – funkcja wydarzenia_lista_uczestnikow(),
--  * zmiany listy – tylko administrator (funkcja wydarzenie_uczestnicy_zapisz albo bezpośrednio w tabeli),
--  * przeniesienie obecnych list: każdy uczestnik z pola JSON → wiersz (ta sama kolejność i status), konto po numerze
--    albo e-mailu; cena = cena wydarzenia z dopiskiem „cena sprzed zmiany” (właściciel 10.12: wszyscy zapłacili tyle samo),
--    bez dat wpłat (nie były zapisywane),
--  * przypomnienia o dopłacie reszty (wydarzenia_przypomnij_reszte) czytają nową tabelę,
--  * stare pole wydarzenia.uczestnicy zostaje bez zmian jako kopia zapasowa (aplikacja przestaje go czytać i zapisywać);
--    usunięcie – osobny krok, po sprawdzeniu i zgodzie właściciela.
-- Cofnięcie: supabase/rollback/20261231100000_wydarzenia_uczestnicy.sql

-- 1. Tabela
create table if not exists public.wydarzenia_uczestnicy (
  id bigint generated always as identity primary key,
  wydarzenie_id bigint not null references public.wydarzenia(id) on delete cascade,
  klient_id bigint references public.klienci(id) on delete set null,
  imie text not null default '',
  nazwisko text not null default '',
  email text,
  status_platnosci text not null default 'nieoplacone'
    check (status_platnosci in ('nieoplacone', 'zadatek', 'calosc')),
  cena numeric(10, 2),
  zadatek numeric(10, 2),
  cena_opis text,
  zadatek_data timestamptz,
  calosc_data timestamptz,
  zrodlo text not null default 'admin' check (zrodlo in ('przeniesione', 'admin')),
  kolejnosc integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wydarzenia_uczestnicy_wydarzenie_idx on public.wydarzenia_uczestnicy (wydarzenie_id, kolejnosc);
create index if not exists wydarzenia_uczestnicy_klient_idx on public.wydarzenia_uczestnicy (klient_id);
create unique index if not exists wydarzenia_uczestnicy_klient_raz
  on public.wydarzenia_uczestnicy (wydarzenie_id, klient_id) where klient_id is not null;

-- 2. Daty wpłat ustawiane samoczynnie przy zmianie statusu
create or replace function public.wydarzenia_uczestnicy_daty()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' and new.zrodlo = 'przeniesione' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status_platnosci is not distinct from old.status_platnosci then
    return new;
  end if;
  if new.status_platnosci = 'nieoplacone' then
    new.zadatek_data := null;
    new.calosc_data := null;
  elsif new.status_platnosci = 'zadatek' then
    new.zadatek_data := coalesce(new.zadatek_data, now());
    new.calosc_data := null;
  else
    new.zadatek_data := coalesce(new.zadatek_data, now());
    new.calosc_data := coalesce(new.calosc_data, now());
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_uczestnicy_daty() from public, anon, authenticated;
drop trigger if exists wydarzenia_uczestnicy_daty on public.wydarzenia_uczestnicy;
create trigger wydarzenia_uczestnicy_daty
  before insert or update on public.wydarzenia_uczestnicy
  for each row execute function public.wydarzenia_uczestnicy_daty();

-- 3. Zasady dostępu
alter table public.wydarzenia_uczestnicy enable row level security;
drop policy if exists "uczestnicy wydarzeń: odczyt swoich i admin" on public.wydarzenia_uczestnicy;
drop policy if exists "uczestnicy wydarzeń: dodawanie admin" on public.wydarzenia_uczestnicy;
drop policy if exists "uczestnicy wydarzeń: zmiana admin" on public.wydarzenia_uczestnicy;
drop policy if exists "uczestnicy wydarzeń: usuwanie admin" on public.wydarzenia_uczestnicy;
create policy "uczestnicy wydarzeń: odczyt swoich i admin" on public.wydarzenia_uczestnicy
  for select to authenticated
  using ((select public.is_admin()) or klient_id in (select public.moje_id_klienta()));
create policy "uczestnicy wydarzeń: dodawanie admin" on public.wydarzenia_uczestnicy
  for insert to authenticated with check ((select public.is_admin()));
create policy "uczestnicy wydarzeń: zmiana admin" on public.wydarzenia_uczestnicy
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "uczestnicy wydarzeń: usuwanie admin" on public.wydarzenia_uczestnicy
  for delete to authenticated using ((select public.is_admin()));
revoke all on table public.wydarzenia_uczestnicy from anon;
revoke truncate, references, trigger on table public.wydarzenia_uczestnicy from authenticated;

-- 4. Lista do wyświetlenia (bez e-maili): pełne nazwisko widzi zapisany na to wydarzenie, pozostali – inicjał;
--    status płatności tylko przy własnym wpisie
create or replace function public.wydarzenia_lista_uczestnikow()
returns table (wydarzenie_id bigint, id bigint, kolejnosc integer, imie text, nazwisko text, to_ja boolean, status_platnosci text)
language sql
stable
security definer
set search_path = ''
as $$
  with ja as (
    select array(select public.moje_id_klienta()) as ids,
           lower(trim(coalesce(auth.jwt() ->> 'email', ''))) as email
  ), u as (
    select x.*,
           coalesce(x.klient_id = any (ja.ids), false)
             or (ja.email <> '' and lower(trim(coalesce(x.email, ''))) = ja.email) as moj
      from public.wydarzenia_uczestnicy x, ja
  ), zapisany as (
    select distinct u.wydarzenie_id from u where u.moj
  )
  select u.wydarzenie_id, u.id, u.kolejnosc, u.imie,
         case when u.wydarzenie_id in (select z.wydarzenie_id from zapisany z) then u.nazwisko
              when u.nazwisko <> '' then left(u.nazwisko, 1) || '.'
              else '' end,
         u.moj,
         case when u.moj then u.status_platnosci end
    from u
   order by u.wydarzenie_id, u.kolejnosc, u.id;
$$;
revoke all on function public.wydarzenia_lista_uczestnikow() from public, anon, authenticated;
grant execute on function public.wydarzenia_lista_uczestnikow() to authenticated;

-- 5. Zapis listy przez administratora (formularz wydarzenia): kolejność jak na liście; usunięci – kasowani;
--    nowi – dodawani; zmiana statusu ustawia datę wpłaty
create or replace function public.wydarzenie_uczestnicy_zapisz(p_wydarzenie_id bigint, p_lista jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lista jsonb := coalesce(p_lista, '[]'::jsonb);
  v_el jsonb;
  v_i integer := 0;
  v_row bigint;
  v_klient bigint;
  v_status text;
begin
  if not public.is_admin() then
    raise exception 'Listę uczestników zmienia tylko administrator.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.wydarzenia w where w.id = p_wydarzenie_id) then
    raise exception 'Nie znaleziono wydarzenia.';
  end if;
  if jsonb_typeof(v_lista) <> 'array' then
    raise exception 'Nieprawidłowa lista uczestników.';
  end if;

  -- najpierw usunięci z listy (żeby ponowne dodanie tej samej osoby nie zderzyło się z jej starym wierszem)
  delete from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id
     and x.id not in (
       select (e ->> 'rowId')::bigint from jsonb_array_elements(v_lista) e
        where coalesce(e ->> 'rowId', '') ~ '^\d{1,18}$'
     );

  for v_el in select e from jsonb_array_elements(v_lista) e loop
    continue when jsonb_typeof(v_el) <> 'object';
    v_i := v_i + 1;
    v_status := coalesce(nullif(v_el ->> 'status_platnosci', ''), 'nieoplacone');
    if v_status not in ('nieoplacone', 'zadatek', 'calosc') then
      v_status := 'nieoplacone';
    end if;
    v_klient := null;
    if coalesce(v_el ->> 'id', '') ~ '^\d{1,18}$' then
      select k.id into v_klient from public.klienci k where k.id = (v_el ->> 'id')::bigint;
    end if;

    v_row := null;
    if coalesce(v_el ->> 'rowId', '') ~ '^\d{1,18}$' then
      update public.wydarzenia_uczestnicy x
         set status_platnosci = v_status,
             kolejnosc = v_i,
             klient_id = coalesce(v_klient, x.klient_id),
             imie = coalesce(nullif(trim(v_el ->> 'imie'), ''), x.imie),
             nazwisko = coalesce(trim(v_el ->> 'nazwisko'), x.nazwisko),
             email = coalesce(nullif(trim(v_el ->> 'email'), ''), x.email)
       where x.id = (v_el ->> 'rowId')::bigint and x.wydarzenie_id = p_wydarzenie_id
      returning x.id into v_row;
    end if;

    if v_row is null then
      insert into public.wydarzenia_uczestnicy (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, kolejnosc, zrodlo)
      values (p_wydarzenie_id, v_klient, coalesce(trim(v_el ->> 'imie'), ''), coalesce(trim(v_el ->> 'nazwisko'), ''),
              nullif(trim(coalesce(v_el ->> 'email', '')), ''), v_status, v_i, 'admin');
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'liczba', v_i);
end;
$$;
revoke all on function public.wydarzenie_uczestnicy_zapisz(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.wydarzenie_uczestnicy_zapisz(bigint, jsonb) to authenticated;

-- 6. Przeniesienie obecnych list (tylko wydarzenia, które nie mają jeszcze wierszy w nowej tabeli)
insert into public.wydarzenia_uczestnicy
  (wydarzenie_id, klient_id, imie, nazwisko, email, status_platnosci, cena, zadatek, cena_opis, zrodlo, kolejnosc)
select w.id,
       coalesce(
         (select k.id from public.klienci k
           where coalesce(x.u ->> 'id', '') ~ '^\d{1,18}$' and k.id = (x.u ->> 'id')::bigint),
         (select k.id from public.klienci k
           where nullif(trim(coalesce(x.u ->> 'email', '')), '') is not null
             and lower(trim(k."E-mail")) = lower(trim(x.u ->> 'email'))
           order by k.id limit 1)
       ),
       coalesce(trim(x.u ->> 'imie'), ''),
       coalesce(trim(x.u ->> 'nazwisko'), ''),
       nullif(trim(coalesce(x.u ->> 'email', '')), ''),
       case when x.u ->> 'status_platnosci' in ('zadatek', 'calosc') then x.u ->> 'status_platnosci' else 'nieoplacone' end,
       public.portfel_liczba(w.cena),
       public.portfel_liczba(w.zadatek),
       'cena sprzed zmiany (lista przeniesiona 10.12.2026)',
       'przeniesione',
       x.nr::integer
  from public.wydarzenia w
  cross join lateral jsonb_array_elements(case when jsonb_typeof(w.uczestnicy) = 'array' then w.uczestnicy else '[]'::jsonb end)
       with ordinality as x(u, nr)
 where jsonb_typeof(x.u) = 'object'
   and not exists (select 1 from public.wydarzenia_uczestnicy y where y.wydarzenie_id = w.id)
 order by w.id, x.nr;

comment on column public.wydarzenia.uczestnicy is
  'Stara lista uczestników (kopia zapasowa). Od 10.12.2026 lista jest w tabeli wydarzenia_uczestnicy.';

-- 7. Przypomnienia o dopłacie reszty – z nowej tabeli (reszta jak w migracji 20261230090000)
create or replace function public.wydarzenia_przypomnij_reszte(p_wykonaj boolean default true, p_teraz timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dzis date := (p_teraz at time zone 'Europe/Warsaw')::date;
  godz integer := extract(hour from (p_teraz at time zone 'Europe/Warsaw'))::integer;
  w record;
  u record;
  termin date;
  dni integer;
  v_rodzaj text;
  v_klucz text;
  v_tresc text;
  v_klient bigint;
  v_tytul text;
  lista jsonb := '[]'::jsonb;
  v_ids bigint[];
  v_tok text;
begin
  -- tylko 9:00–21:59 (podgląd o innej porze jest pusty)
  if godz < 9 or godz > 21 then
    return jsonb_build_object('wykonano', p_wykonaj, 'godzina', godz, 'liczba', 0, 'lista', '[]'::jsonb, 'poza_terminem', true);
  end if;

  for w in
    select e.id, e.tytul, e.reszta_do
      from public.wydarzenia e
     where e.reszta_do ~ '^\d{4}-\d{2}-\d{2}'
     order by e.id
  loop
    begin
      termin := substring(w.reszta_do from 1 for 10)::date;
    exception when others then
      continue;
    end;
    dni := termin - dzis;
    continue when dni not in (5, 2);
    v_rodzaj := 'wydarzenie_reszta_' || dni;
    v_klucz := w.id || '_' || to_char(termin, 'YYYY-MM-DD');
    v_tytul := coalesce(nullif(trim(w.tytul), ''), 'wydarzenie');

    if dni = 5 then
      v_tresc := '⚠️ Przypomnienie o płatności: za 5 dni (' || to_char(termin, 'DD.MM.YYYY')
              || ') mija termin dopłaty reszty za wydarzenie „' || v_tytul || '”. Prosimy o wpłatę.';
    else
      v_tresc := '🚨 Pilne przypomnienie: za 2 dni (' || to_char(termin, 'DD.MM.YYYY')
              || ') mija ostateczny termin dopłaty reszty za wydarzenie „' || v_tytul || '”.';
    end if;

    for u in
      select x.klient_id, x.email
        from public.wydarzenia_uczestnicy x
       where x.wydarzenie_id = w.id and x.status_platnosci <> 'calosc'
       order by x.kolejnosc, x.id
    loop
      v_klient := null;
      if u.klient_id is not null then
        select k.id into v_klient from public.klienci k where k.id = u.klient_id;
      end if;
      if v_klient is null and nullif(trim(coalesce(u.email, '')), '') is not null then
        select k.id into v_klient from public.klienci k
         where lower(trim(k."E-mail")) = lower(trim(u.email))
         order by k.id limit 1;
      end if;
      continue when v_klient is null or v_klient in (5000, 999999999);
      continue when exists (select 1 from public.karnety_powiadomienia p
                             where p.klient_id = v_klient and p.rodzaj = v_rodzaj and p.klucz = v_klucz);
      continue when lista @> jsonb_build_array(jsonb_build_object('klient_id', v_klient, 'klucz', v_klucz));

      lista := lista || jsonb_build_array(jsonb_build_object('klient_id', v_klient, 'rodzaj', v_rodzaj, 'klucz', v_klucz,
                                                             'karnet', v_tytul, 'tresc', v_tresc));
    end loop;
  end loop;

  if not p_wykonaj or jsonb_array_length(lista) = 0 then
    return jsonb_build_object('wykonano', p_wykonaj, 'godzina', godz, 'liczba', jsonb_array_length(lista), 'lista', lista);
  end if;

  -- zapis w dzienniku (drugi raz ten sam klucz – pomijany) i wiadomość na czacie tylko dla nowych wpisów
  with nowe as (
    insert into public.karnety_powiadomienia (klient_id, rodzaj, klucz, karnet, tresc)
    select (y ->> 'klient_id')::bigint, y ->> 'rodzaj', y ->> 'klucz', y ->> 'karnet', y ->> 'tresc'
      from jsonb_array_elements(lista) y
    on conflict do nothing
    returning id, klient_id, tresc
  ), czat as (
    insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
    select 5000, 'Forma Marzeń (System)', null, n.klient_id, null, n.tresc, false, false, '{}'::jsonb
      from nowe n
    returning 1
  )
  select array_agg(n.id) into v_ids from nowe n;

  -- powiadomienie push przez aplikację (tylko tam, gdzie baza może wysyłać zapytania – na produkcji)
  if coalesce(array_length(v_ids, 1), 0) > 0 and exists (select 1 from pg_extension where extname = 'pg_net') then
    v_tok := (select decrypted_secret from vault.decrypted_secrets where name = 'automaty_token' limit 1);
    if v_tok is not null then
      perform net.http_post(
        url := 'https://forma-marzen.vercel.app/api/karnety-koniec',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-automaty-token', v_tok),
        body := jsonb_build_object('wpisy', to_jsonb(v_ids)),
        timeout_milliseconds := 60000
      );
    end if;
  end if;

  return jsonb_build_object('wykonano', true, 'godzina', godz, 'liczba', coalesce(array_length(v_ids, 1), 0), 'lista', lista);
end;
$$;
revoke all on function public.wydarzenia_przypomnij_reszte(boolean, timestamptz) from public, anon, authenticated;
