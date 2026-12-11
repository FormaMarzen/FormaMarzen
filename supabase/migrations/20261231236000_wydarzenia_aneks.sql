-- Wydarzenia, krok D: aneks do umowy obozu (dokładny termin i dopłata reszty) – decyzje właściciela 10–11.12.2026.
--
--  * Wzory aneksów w tym samym edytorze co wzory umów (wydarzenia_umowy_wzory.rodzaj = 'aneks'), z własnymi polami:
--    {{NUMER}}, {{DATA_UMOWY}}, {{DATA_ANEKSU}}, {{UCZESTNIK}}, {{PESEL}}, {{ADRES}}, {{DOWOD}}, {{DATA_OD}}, {{GODZ_OD}},
--    {{DATA_DO}}, {{GODZ_DO}}, {{TERMIN_DOPLATY}}, {{DOPLATA}} (całe zdanie o dopłacie albo „całość opłacona”).
--    Pierwszy wzór: Aneks nr 1 – COS OPO Wałcz 2027 (tekst właściciela; sposób dopłaty jak w umowie: gotówka w klubie
--    albo online w aplikacji – decyzja 11.12.2026).
--  * Administrator: „Przygotuj aneks” przy wydarzeniu – wzór aneksu, dokładne daty z godzinami i termin dopłaty reszty.
--    Baza zapisuje termin w wydarzeniu (data od / do, termin dopłaty), tworzy aneks dla każdej podpisanej umowy i wysyła
--    wiadomość na czacie (uczestnik z kontem – podpis w aplikacji; dodatkowa osoba – zapisujący dostaje ten sam link).
--  * Kto podpisze umowę później (zapis po ogłoszeniu terminu), od razu dostaje aneks do podpisu (po umowie).
--  * Ponowne „Przygotuj aneks” z innym terminem: niepodpisany aneks jest zastępowany, a do podpisanego powstaje
--    kolejny (Aneks nr 2). Ten sam termin – nic się nie zmienia.
--  * Brak podpisu aneksu – nic nie przepada (decyzja 11.12.2026): umowa obowiązuje, czerwony wykrzyknik zostaje,
--    administrator widzi na liście, kto nie podpisał. Umowa wygasła / zastąpiona / rozwiązana – niepodpisany aneks
--    jest anulowany.
-- Uprawnienia: aneksy czyta administrator (wszystkie) i klubowicz (swoje); zmiany tylko przez funkcje poniżej.
-- Cofnięcie: supabase/rollback/20261231236000_wydarzenia_aneks.sql

-- 1. Rodzaj wzoru i termin z aneksu w wydarzeniu
alter table public.wydarzenia_umowy_wzory add column if not exists rodzaj text not null default 'umowa';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'wydarzenia_umowy_wzory_rodzaj') then
    alter table public.wydarzenia_umowy_wzory add constraint wydarzenia_umowy_wzory_rodzaj check (rodzaj in ('umowa', 'aneks'));
  end if;
end;
$$;

alter table public.wydarzenia add column if not exists aneks_wzor_id bigint
  references public.wydarzenia_umowy_wzory (id) on delete restrict;
alter table public.wydarzenia add column if not exists aneks_data_od date;
alter table public.wydarzenia add column if not exists aneks_godz_od time;
alter table public.wydarzenia add column if not exists aneks_data_do date;
alter table public.wydarzenia add column if not exists aneks_godz_do time;
alter table public.wydarzenia add column if not exists aneks_termin_doplaty date;
alter table public.wydarzenia add column if not exists aneks_przygotowano_at timestamptz;

-- 2. Aneksy
create table if not exists public.wydarzenia_aneksy (
  id bigint generated always as identity primary key,
  umowa_id bigint not null references public.wydarzenia_umowy (id) on delete cascade,
  wydarzenie_id bigint references public.wydarzenia (id) on delete set null,
  uczestnik_id bigint references public.wydarzenia_uczestnicy (id) on delete set null,
  klient_id bigint references public.klienci (id) on delete set null,
  platnik_id bigint references public.klienci (id) on delete set null,
  wzor_id bigint not null references public.wydarzenia_umowy_wzory (id),
  numer integer not null default 1 check (numer between 1 and 99),
  status text not null default 'do_podpisu' check (status in ('do_podpisu', 'podpisany', 'zastapiony', 'anulowany')),
  data_od date not null,
  godz_od time,
  data_do date not null,
  godz_do time,
  termin_doplaty date,
  szczegoly jsonb not null default '{}'::jsonb,
  utworzono_at timestamptz not null default now(),
  status_zmiana_at timestamptz,
  dane_uczestnika jsonb,
  reszta numeric(10, 2),
  tresc text,
  tresc_sha256 text,
  zgoda_aneks boolean,
  podpisano_at timestamptz,
  podpis_email text,
  podpis_ip text,
  podpis_urzadzenie text,
  constraint wydarzenia_aneksy_daty check (data_do >= data_od),
  constraint wydarzenia_aneksy_podpisany_kompletny check (
    status <> 'podpisany'
    or (podpisano_at is not null and tresc is not null and tresc_sha256 is not null and dane_uczestnika is not null and zgoda_aneks))
);
create unique index if not exists wydarzenia_aneksy_aktywny on public.wydarzenia_aneksy (umowa_id) where status = 'do_podpisu';
create index if not exists wydarzenia_aneksy_umowa on public.wydarzenia_aneksy (umowa_id);
create index if not exists wydarzenia_aneksy_wydarzenie on public.wydarzenia_aneksy (wydarzenie_id);
create index if not exists wydarzenia_aneksy_klient on public.wydarzenia_aneksy (klient_id);
create index if not exists wydarzenia_aneksy_platnik on public.wydarzenia_aneksy (platnik_id);

alter table public.wydarzenia_aneksy enable row level security;
revoke all on table public.wydarzenia_aneksy from anon, authenticated;
grant select on table public.wydarzenia_aneksy to authenticated;
drop policy if exists "wydarzenia_aneksy: swoje albo administrator" on public.wydarzenia_aneksy;
create policy "wydarzenia_aneksy: swoje albo administrator" on public.wydarzenia_aneksy
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));

-- 3. Pierwszy wzór aneksu (tekst właściciela z pliku „Umowa i Aneks – COS Wałcz 2027 v2”)
insert into public.wydarzenia_umowy_wzory (tytul, tresc, rodzaj)
select 'Aneks nr 1 – COS OPO Wałcz 2027 (wersja 1)', $tresc$ANEKS NR {{NUMER}} DO UMOWY O UCZESTNICTWO W ZGRUPOWANIU SPORTOWYM

do Umowy zawartej w dniu {{DATA_UMOWY}} r.
Sporządzony w dniu {{DATA_ANEKSU}} r. w Świnoujściu pomiędzy:

Organizatorem: SWEET HOUSE SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ z siedzibą w Świnoujściu (ul. Grunwaldzka 88, 72-600 Świnoujście), KRS: 0001070519, NIP: 8551608003, reprezentowaną przez Macieja Piotra Kłaputa – Członka Zarządu,
a
Uczestnikiem: {{UCZESTNIK}} (PESEL: {{PESEL}}).

§ 1. Ustalenie dokładnego terminu Zgrupowania
1. W wykonaniu § 1 ust. 3 Umowy o uczestnictwo w zgrupowaniu sportowym Strony zgodnie potwierdzają, że Zgrupowanie w Centralnym Ośrodku Sportu – Ośrodku Przygotowań Olimpijskich w Wałczu odbędzie się w terminie:
od dnia {{DATA_OD}} r. (godz. {{GODZ_OD}}) do dnia {{DATA_DO}} r. (godz. {{GODZ_DO}}).
2. Szczegółowy harmonogram zajęć treningowych i organizacyjnych jest dostępny dla Uczestnika w aplikacji „Forma Marzeń” w zakładce „Wydarzenia”.

§ 2. Rozliczenie pozostałej części ceny
1. {{DOPLATA}}
2. Wpłaty można dokonać gotówką w klubie lub online w aplikacji „Forma Marzeń” (zakładka „Wydarzenia”).

§ 3. Postanowienia końcowe
1. Pozostałe postanowienia Umowy o uczestnictwo w zgrupowaniu sportowym pozostają bez zmian.
2. Aneks sporządzono w formie dokumentowej zgodnie z § 6 ust. 2 Umowy i udostępniono Uczestnikowi w aplikacji „Forma Marzeń”.$tresc$, 'aneks'
where not exists (select 1 from public.wydarzenia_umowy_wzory w where w.tytul = 'Aneks nr 1 – COS OPO Wałcz 2027 (wersja 1)');

-- 4. Zdanie o dopłacie reszty (wewnętrzne)
create or replace function public.wydarzenie_aneks_doplata(p_reszta numeric, p_termin date, p_data_od date)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_reszta, 0) <= 0
      then 'Uczestnik wpłacił całą cenę za udział w Zgrupowaniu – nie ma pozostałej części ceny do zapłaty.'
    else 'Uczestnik zobowiązuje się do wpłaty pozostałej części ceny za udział w Zgrupowaniu w kwocie '
         || replace(to_char(p_reszta, 'FM999999990.00'), '.', ',') || ' zł brutto (słownie: ' || public.kwota_slownie(p_reszta)
         || ') najpóźniej do dnia ' || coalesce(to_char(p_termin, 'DD.MM.YYYY'), '……………') || ' r.'
         || case when p_termin is not null and p_data_od is not null and p_data_od - p_termin > 0
                 then ' (' || (p_data_od - p_termin) || case when p_data_od - p_termin = 1 then ' dzień' else ' dni' end
                      || ' przed rozpoczęciem Zgrupowania).'
                 else '' end
  end;
$$;
revoke all on function public.wydarzenie_aneks_doplata(numeric, date, date) from public, anon, authenticated;

-- 5. Wypełnienie treści aneksu (wewnętrzne). Dane osoby jak w umowie (z opiekunem osoby małoletniej).
create or replace function public.wydarzenie_aneks_wypelnij(p_tresc text, p_dane jsonb, p_numer integer, p_data_umowy timestamptz,
                                                           p_data_od date, p_godz_od time, p_data_do date, p_godz_do time,
                                                           p_termin date, p_reszta numeric, p_teraz timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(replace(replace(replace(
    public.wydarzenie_umowa_wypelnij(p_tresc, coalesce(p_dane, '{}'::jsonb), 0, 0, '', p_teraz),
    '{{NUMER}}', coalesce(p_numer, 1)::text),
    '{{DATA_ANEKSU}}', coalesce(to_char(p_teraz at time zone 'Europe/Warsaw', 'DD.MM.YYYY'), '……………')),
    '{{DATA_UMOWY}}', coalesce(to_char(p_data_umowy at time zone 'Europe/Warsaw', 'DD.MM.YYYY'), '……………')),
    '{{DATA_OD}}', coalesce(to_char(p_data_od, 'DD.MM.YYYY'), '……………')),
    '{{GODZ_OD}}', coalesce(to_char(p_godz_od, 'HH24:MI'), '……')),
    '{{DATA_DO}}', coalesce(to_char(p_data_do, 'DD.MM.YYYY'), '……………')),
    '{{GODZ_DO}}', coalesce(to_char(p_godz_do, 'HH24:MI'), '……')),
    '{{TERMIN_DOPLATY}}', coalesce(to_char(p_termin, 'DD.MM.YYYY'), '……………')),
    '{{DOPLATA}}', public.wydarzenie_aneks_doplata(p_reszta, p_termin, p_data_od));
$$;
revoke all on function public.wydarzenie_aneks_wypelnij(text, jsonb, integer, timestamptz, date, time, date, time, date, numeric, timestamptz)
  from public, anon, authenticated;

-- 6. Treść konkretnego aneksu na teraz (wewnętrzne): dane z podpisanej umowy, reszta z zapisu (cena − wpłacono)
create or replace function public.wydarzenie_aneks_tresc_teraz(p_aneks_id bigint, p_teraz timestamptz)
returns jsonb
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
  select public.wydarzenie_aneks_wypelnij(t.tresc, m.dane_uczestnika, a.numer, m.podpisano_at, a.data_od, a.godz_od,
                                          a.data_do, a.godz_do, a.termin_doplaty, v_reszta, p_teraz)
    into v_tresc
    from public.wydarzenia_umowy_wzory t where t.id = a.wzor_id;
  return jsonb_build_object('tresc', v_tresc, 'reszta', v_reszta, 'dane', m.dane_uczestnika);
end;
$$;
revoke all on function public.wydarzenie_aneks_tresc_teraz(bigint, timestamptz) from public, anon, authenticated;

-- 7. Aneks dla podpisanej umowy (wewnętrzne): tworzy, zastępuje niepodpisany albo dodaje kolejny numer.
--    Wynik: 'nowy', 'bez_zmian' albo null (umowa niepodpisana / wydarzenie bez ogłoszonego terminu).
create or replace function public.wydarzenie_aneks_utworz(p_umowa_id bigint, p_wiadomosc boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.wydarzenia_umowy;
  e record;
  a public.wydarzenia_aneksy;
  v_numer integer;
  v_reszta numeric := 0;
  v_osoba text;
  v_token text;
  v_termin text;
  v_tresc text;
begin
  select * into m from public.wydarzenia_umowy x where x.id = p_umowa_id;
  if not found or m.status <> 'podpisana' or m.wydarzenie_id is null then
    return null;
  end if;
  select x.id, x.tytul, x.aneks_wzor_id, x.aneks_data_od, x.aneks_godz_od, x.aneks_data_do, x.aneks_godz_do,
         x.aneks_termin_doplaty, x.aneks_przygotowano_at
    into e from public.wydarzenia x where x.id = m.wydarzenie_id;
  if not found or e.aneks_przygotowano_at is null or e.aneks_wzor_id is null or e.aneks_data_od is null or e.aneks_data_do is null then
    return null;
  end if;

  select * into a from public.wydarzenia_aneksy x where x.umowa_id = m.id and x.status = 'do_podpisu' for update;
  if found then
    if a.wzor_id = e.aneks_wzor_id and a.data_od = e.aneks_data_od and a.godz_od is not distinct from e.aneks_godz_od
       and a.data_do = e.aneks_data_do and a.godz_do is not distinct from e.aneks_godz_do
       and a.termin_doplaty is not distinct from e.aneks_termin_doplaty then
      return 'bez_zmian';
    end if;
    update public.wydarzenia_aneksy x set status = 'zastapiony', status_zmiana_at = now() where x.id = a.id;
    v_numer := a.numer;
  else
    select * into a from public.wydarzenia_aneksy x where x.umowa_id = m.id and x.status = 'podpisany'
     order by x.numer desc, x.id desc limit 1;
    if found then
      if a.data_od = e.aneks_data_od and a.godz_od is not distinct from e.aneks_godz_od
         and a.data_do = e.aneks_data_do and a.godz_do is not distinct from e.aneks_godz_do
         and a.termin_doplaty is not distinct from e.aneks_termin_doplaty then
        return 'bez_zmian';
      end if;
      v_numer := a.numer + 1;
    else
      v_numer := 1;
    end if;
  end if;

  insert into public.wydarzenia_aneksy (umowa_id, wydarzenie_id, uczestnik_id, klient_id, platnik_id, wzor_id, numer,
                                        data_od, godz_od, data_do, godz_do, termin_doplaty, szczegoly)
  values (m.id, m.wydarzenie_id, m.uczestnik_id, m.klient_id, m.platnik_id, e.aneks_wzor_id, v_numer,
          e.aneks_data_od, e.aneks_godz_od, e.aneks_data_do, e.aneks_godz_do, e.aneks_termin_doplaty,
          jsonb_build_object('tytul', coalesce(m.szczegoly ->> 'tytul', e.tytul), 'osoba', m.szczegoly -> 'osoba'))
  returning * into a;

  if p_wiadomosc then
    select greatest(round(coalesce(x.cena, 0) - coalesce(x.wplacono, 0), 2), 0) into v_reszta
      from public.wydarzenia_uczestnicy x where x.id = a.uczestnik_id;
    v_termin := 'od ' || to_char(a.data_od, 'DD.MM.YYYY') || coalesce(' (godz. ' || to_char(a.godz_od, 'HH24:MI') || ')', '')
                || ' do ' || to_char(a.data_do, 'DD.MM.YYYY') || coalesce(' (godz. ' || to_char(a.godz_do, 'HH24:MI') || ')', '');
    if m.klient_id is not null then
      v_tresc := '📝 Znamy dokładny termin „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenia') || '”: ' || v_termin || '. '
                 || 'Podpisz Aneks nr ' || a.numer || ' do umowy w zakładce Wydarzenia (przy tym wydarzeniu).'
                 || case when coalesce(v_reszta, 0) > 0 and a.termin_doplaty is not null
                         then ' Dopłata reszty: ' || replace(to_char(v_reszta, 'FM999990.00'), '.', ',') || ' zł do ' || to_char(a.termin_doplaty, 'DD.MM.YYYY') || '.'
                         else '' end;
      insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
      values (5000, 'Forma Marzeń (System)', null, m.klient_id, null, v_tresc, false, false, '{}'::jsonb);
    elsif m.platnik_id is not null then
      select l.token into v_token from public.wydarzenia_umowy_linki l where l.umowa_id = m.id;
      v_osoba := trim(coalesce(m.szczegoly -> 'osoba' ->> 'imie', '') || ' ' || coalesce(m.szczegoly -> 'osoba' ->> 'nazwisko', ''));
      v_tresc := '📝 Znamy dokładny termin „' || coalesce(nullif(trim(e.tytul), ''), 'wydarzenia') || '”: ' || v_termin || '. '
                 || 'Osoba „' || coalesce(nullif(v_osoba, ''), 'uczestnik') || '” musi podpisać Aneks nr ' || a.numer || ' do umowy'
                 || case when v_token is not null
                         then ' – wyślij jej ten sam link co do umowy: https://forma-marzen.vercel.app/umowa-obozu/' || v_token
                         else '' end
                 || '. Link znajdziesz też w zakładce Wydarzenia.';
      insert into public.czat_wiadomosci (nadawca_id, nadawca_nazwa, nadawca_avatar, odbiorca_id, grupa_id, tresc, przeczytana, przypinana, reakcje)
      values (5000, 'Forma Marzeń (System)', null, m.platnik_id, null, v_tresc, false, false, '{}'::jsonb);
    end if;
  end if;
  return 'nowy';
end;
$$;
revoke all on function public.wydarzenie_aneks_utworz(bigint, boolean) from public, anon, authenticated;

-- 8. Umowa podpisana po ogłoszeniu terminu → od razu aneks; umowa wygasła / zastąpiona / rozwiązana → aneks anulowany
create or replace function public.wydarzenia_umowy_aneks_po_zmianie()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'podpisana' and old.status is distinct from 'podpisana' then
    perform public.wydarzenie_aneks_utworz(new.id, false);
  elsif new.status in ('wygasla', 'zastapiona', 'rozwiazana') and old.status is distinct from new.status then
    update public.wydarzenia_aneksy x set status = 'anulowany', status_zmiana_at = now()
     where x.umowa_id = new.id and x.status = 'do_podpisu';
  end if;
  return new;
end;
$$;
revoke all on function public.wydarzenia_umowy_aneks_po_zmianie() from public, anon, authenticated;
drop trigger if exists wydarzenia_umowy_aneks_po_zmianie on public.wydarzenia_umowy;
create trigger wydarzenia_umowy_aneks_po_zmianie after update of status on public.wydarzenia_umowy
  for each row execute function public.wydarzenia_umowy_aneks_po_zmianie();

-- 9. Administrator: „Przygotuj aneks” (termin w wydarzeniu + aneks dla każdej podpisanej umowy + wiadomości)
create or replace function public.wydarzenie_aneks_przygotuj(p_wydarzenie_id bigint, p_wzor_id bigint, p_data_od date, p_godz_od time,
                                                            p_data_do date, p_godz_do time, p_termin_doplaty date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  v_dzis date := (now() at time zone 'Europe/Warsaw')::date;
  v_wynik text;
  v_nowe integer := 0;
  v_bez integer := 0;
  r record;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Aneks przygotowuje tylko administrator.');
  end if;
  select x.id, x.umowa_wzor_id into e from public.wydarzenia x where x.id = p_wydarzenie_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia – odśwież stronę.');
  end if;
  if e.umowa_wzor_id is null then
    return jsonb_build_object('ok', false, 'powod', 'To wydarzenie nie ma umowy przy zapisie – aneks nie jest potrzebny.');
  end if;
  if p_wzor_id is null or not exists (select 1 from public.wydarzenia_umowy_wzory w where w.id = p_wzor_id and w.rodzaj = 'aneks') then
    return jsonb_build_object('ok', false, 'powod', 'Wybierz wzór aneksu (dodasz go w „📄 Wzory umów”).');
  end if;
  if p_data_od is null or p_data_do is null or p_godz_od is null or p_godz_do is null then
    return jsonb_build_object('ok', false, 'powod', 'Podaj datę i godzinę rozpoczęcia oraz zakończenia.');
  end if;
  if p_data_do < p_data_od then
    return jsonb_build_object('ok', false, 'powod', 'Data zakończenia nie może być wcześniejsza niż data rozpoczęcia.');
  end if;
  if p_data_od < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'Data rozpoczęcia jest w przeszłości – sprawdź rok.');
  end if;
  if p_termin_doplaty is null then
    return jsonb_build_object('ok', false, 'powod', 'Podaj termin dopłaty reszty.');
  end if;
  if p_termin_doplaty > p_data_od then
    return jsonb_build_object('ok', false, 'powod', 'Termin dopłaty musi być najpóźniej w dniu rozpoczęcia.');
  end if;
  if p_termin_doplaty < v_dzis then
    return jsonb_build_object('ok', false, 'powod', 'Termin dopłaty jest w przeszłości – wybierz dzisiejszą albo późniejszą datę.');
  end if;

  update public.wydarzenia x
     set aneks_wzor_id = p_wzor_id, aneks_data_od = p_data_od, aneks_godz_od = p_godz_od, aneks_data_do = p_data_do,
         aneks_godz_do = p_godz_do, aneks_termin_doplaty = p_termin_doplaty, aneks_przygotowano_at = now(),
         data_od = p_data_od, data_do = p_data_do, reszta_do = to_char(p_termin_doplaty, 'YYYY-MM-DD')
   where x.id = e.id;

  for r in select m.id from public.wydarzenia_umowy m
            where m.wydarzenie_id = e.id and m.status = 'podpisana' order by m.id
  loop
    v_wynik := public.wydarzenie_aneks_utworz(r.id, true);
    if v_wynik = 'nowy' then
      v_nowe := v_nowe + 1;
    elsif v_wynik = 'bez_zmian' then
      v_bez := v_bez + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'nowe', v_nowe, 'bez_zmian', v_bez);
end;
$$;
revoke all on function public.wydarzenie_aneks_przygotuj(bigint, bigint, date, time, date, time, date) from public, anon, authenticated;
grant execute on function public.wydarzenie_aneks_przygotuj(bigint, bigint, date, time, date, time, date) to authenticated;

-- 10. Treść aneksu do przeczytania (klubowicz – swój, administrator – każdy)
create or replace function public.wydarzenie_aneks_tresc(p_aneks_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a public.wydarzenia_aneksy;
  t jsonb;
begin
  select * into a from public.wydarzenia_aneksy x where x.id = p_aneks_id;
  if not found or not (public.is_admin() or (a.klient_id is not null and exists (select 1 from public.moje_id_klienta() k where k = a.klient_id))) then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono aneksu.');
  end if;
  if a.status = 'podpisany' then
    return jsonb_build_object('ok', true, 'aneks', to_jsonb(a) - 'tresc', 'tresc', a.tresc);
  end if;
  t := public.wydarzenie_aneks_tresc_teraz(a.id, now());
  return jsonb_build_object('ok', true, 'aneks', to_jsonb(a) - 'tresc', 'tresc', t ->> 'tresc', 'reszta', (t ->> 'reszta')::numeric);
end;
$$;
revoke all on function public.wydarzenie_aneks_tresc(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_aneks_tresc(bigint) to authenticated;

-- 11. Podpis aneksu w aplikacji (tylko sam klubowicz)
create or replace function public.wydarzenie_aneks_podpisz(p_aneks_id bigint, p_zgoda boolean, p_urzadzenie text default null)
returns public.wydarzenia_aneksy
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.wydarzenia_aneksy;
  v_status_umowy text;
  t jsonb;
  v_teraz timestamptz := now();
  v_naglowki json;
  v_ip text;
  v_wynik public.wydarzenia_aneksy;
begin
  select * into a from public.wydarzenia_aneksy x where x.id = p_aneks_id for update;
  if not found or a.klient_id is null or not exists (select 1 from public.moje_id_klienta() k where k = a.klient_id) then
    raise exception 'Aneks podpisuje tylko sam klubowicz w swojej aplikacji.' using errcode = '42501';
  end if;
  if a.status <> 'do_podpisu' then
    raise exception 'Ten aneks nie czeka na podpis – odśwież stronę.' using errcode = '22023';
  end if;
  select m.status into v_status_umowy from public.wydarzenia_umowy m where m.id = a.umowa_id;
  if v_status_umowy is distinct from 'podpisana' then
    raise exception 'Umowa do tego aneksu nie jest już aktualna – odśwież stronę.' using errcode = '22023';
  end if;
  if not coalesce(p_zgoda, false) then
    raise exception 'Zaznacz, że akceptujesz treść aneksu.' using errcode = '22023';
  end if;
  t := public.wydarzenie_aneks_tresc_teraz(a.id, v_teraz);
  if coalesce(t ->> 'tresc', '') = '' or t -> 'dane' is null or jsonb_typeof(t -> 'dane') <> 'object' then
    raise exception 'Nie udało się przygotować treści aneksu – napisz do klubu.' using errcode = '22023';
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
         podpisano_at = v_teraz, podpis_email = lower(coalesce(auth.jwt() ->> 'email', '')), podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400)
   where x.id = a.id
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.wydarzenie_aneks_podpisz(bigint, boolean, text) from public, anon;
grant execute on function public.wydarzenie_aneks_podpisz(bigint, boolean, text) to authenticated;

-- 12. Wykrzyknik: aneksy czekające na mój podpis albo na podpis osób, które zapisałem (wg wydarzenia)
create or replace function public.wydarzenia_aneksy_do_podpisu()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('wydarzenie_id', s.wydarzenie_id, 'ile', s.ile, 'moje', s.moje)), '[]'::jsonb)
    from (select a.wydarzenie_id, count(*) as ile, count(*) filter (where a.klient_id is not null) as moje
            from public.wydarzenia_aneksy a
           where a.status = 'do_podpisu' and a.wydarzenie_id is not null
             and (a.klient_id in (select public.moje_id_klienta())
                  or (a.klient_id is null and a.platnik_id in (select public.moje_id_klienta())))
           group by a.wydarzenie_id) s;
$$;
revoke all on function public.wydarzenia_aneksy_do_podpisu() from public, anon, authenticated;
grant execute on function public.wydarzenia_aneksy_do_podpisu() to authenticated;

-- 13. Strona z linkiem – jak w 20261231230000_wydarzenia_linki_dodatkowych.sql, plus: po podpisanej umowie aneks do podpisu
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
                                'tresc', t ->> 'tresc');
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

-- 14. Podpis aneksu przez link (dodatkowa osoba bez konta; za osobę małoletnią – opiekun, jak przy umowie)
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

  -- do PDF na stronie z linkiem (tylko teraz)
  return jsonb_build_object('ok', true, 'aneks', to_jsonb(v_wynik) - 'podpis_ip' - 'podpis_urzadzenie' - 'podpis_email');
end;
$$;
revoke all on function public.wydarzenie_aneks_link_podpisz(text, boolean, boolean, text) from public;
grant execute on function public.wydarzenie_aneks_link_podpisz(text, boolean, boolean, text) to anon, authenticated;

-- 15. Zapisujący: linki i stan umów osób, za które płaci – jak w 20261231230000, plus stan aneksu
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
             'token', case when m.status = 'do_podpisu' or (m.status = 'podpisana' and an.status = 'do_podpisu') then l.token end,
             'przepadlo', m.przepadlo, 'do_zwrotu', m.do_zwrotu, 'zwrot_at', m.zwrot_at,
             'aneks', case when an.id is not null
                           then jsonb_build_object('id', an.id, 'numer', an.numer, 'status', an.status, 'podpisano_at', an.podpisano_at) end)
           order by m.id)
      from public.wydarzenia_umowy m
      left join public.wydarzenia_umowy_linki l on l.umowa_id = m.id
      left join lateral (select x.id, x.numer, x.status, x.podpisano_at from public.wydarzenia_aneksy x
                          where x.umowa_id = m.id and x.status in ('do_podpisu', 'podpisany')
                          order by (x.status = 'do_podpisu') desc, x.numer desc, x.id desc limit 1) an on true
     where m.wydarzenie_id = p_wydarzenie_id and m.klient_id is null
       and m.platnik_id in (select public.moje_id_klienta())
       and (m.status in ('do_podpisu', 'podpisana')
            or (m.status = 'wygasla' and coalesce((m.szczegoly ->> 'brak_podpisu')::boolean, false)))), '[]'::jsonb);
end;
$$;
revoke all on function public.wydarzenie_linki_moje(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_linki_moje(bigint) to authenticated;

-- 16. Edytor wzorów (20261231233000) – teraz z rodzajem: umowa albo aneks (własne pola i własne liczniki podpisów)
drop function if exists public.wydarzenie_umowa_wzor_podglad(text);
drop function if exists public.wydarzenie_umowa_wzor_zapisz(bigint, text, text);
drop function if exists public.wydarzenie_umowa_wzor_blad(text, text);

create or replace function public.wydarzenie_umowa_wzor_blad(p_tytul text, p_tresc text, p_rodzaj text default 'umowa')
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_aneks boolean := coalesce(p_rodzaj, 'umowa') = 'aneks';
  v_dozwolone text[] := case when coalesce(p_rodzaj, 'umowa') = 'aneks'
    then array['NUMER', 'DATA_UMOWY', 'DATA_ANEKSU', 'UCZESTNIK', 'PESEL', 'ADRES', 'DOWOD', 'DATA_OD', 'GODZ_OD', 'DATA_DO',
               'GODZ_DO', 'TERMIN_DOPLATY', 'DOPLATA']
    else array['DATA_ZAWARCIA', 'UCZESTNIK', 'ADRES', 'PESEL', 'DOWOD', 'CENA', 'CENA_SLOWNIE',
               'ZADATEK', 'ZADATEK_SLOWNIE', 'RESZTA', 'BONUS'] end;
  v_wymagane text[] := case when coalesce(p_rodzaj, 'umowa') = 'aneks'
    then array['UCZESTNIK', 'PESEL', 'DATA_OD', 'DATA_DO']
    else array['UCZESTNIK', 'PESEL', 'DOWOD', 'ADRES', 'CENA', 'ZADATEK'] end;
  v_pole text;
  v_brak text[];
  v_reszta text;
begin
  if coalesce(p_rodzaj, 'umowa') not in ('umowa', 'aneks') then
    return 'Nieznany rodzaj wzoru.';
  end if;
  if char_length(coalesce(p_tytul, '')) < 3 or char_length(p_tytul) > 200 then
    return 'Nazwa wzoru: od 3 do 200 znaków.';
  end if;
  if char_length(coalesce(p_tresc, '')) < 200 then
    return case when v_aneks then 'Treść aneksu jest za krótka (co najmniej 200 znaków).'
                else 'Treść umowy jest za krótka (co najmniej 200 znaków).' end;
  end if;
  if char_length(p_tresc) > 60000 then
    return case when v_aneks then 'Treść aneksu jest za długa (najwyżej 60 000 znaków).'
                else 'Treść umowy jest za długa (najwyżej 60 000 znaków).' end;
  end if;
  for v_pole in select distinct m[1] from regexp_matches(p_tresc, '\{\{([^{}]*)\}\}', 'g') m loop
    if not (v_pole = any (v_dozwolone)) then
      return 'Nieznane pole {{' || v_pole || '}} – sprawdź literówkę. Dozwolone'
             || case when v_aneks then ' w aneksie' else '' end || ': {{' || array_to_string(v_dozwolone, '}}, {{') || '}}.';
    end if;
  end loop;
  v_reszta := regexp_replace(p_tresc, '\{\{[A-Z_]+\}\}', '', 'g');
  if position('{{' in v_reszta) > 0 or position('}}' in v_reszta) > 0 then
    return 'W treści jest niedomknięte pole – każde pole zapisz jako {{NAZWA}} (dwa nawiasy z każdej strony).';
  end if;
  select array_agg(x) into v_brak from unnest(v_wymagane) x where position('{{' || x || '}}' in p_tresc) = 0;
  if v_brak is not null then
    return 'Brakuje obowiązkowych pól: {{' || array_to_string(v_brak, '}}, {{') || '}} – '
           || case when v_aneks then 'bez nich aneks nie będzie miał danych osoby albo terminu.'
                   else 'bez nich umowa nie będzie miała danych osoby albo kwot.' end;
  end if;
  return null;
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_blad(text, text, text) from public, anon, authenticated;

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
    select jsonb_agg(case when w.rodzaj = 'aneks' then
             jsonb_build_object(
               'id', w.id, 'rodzaj', w.rodzaj, 'tytul', w.tytul, 'tresc', w.tresc, 'utworzono_at', w.utworzono_at, 'zmieniono_at', w.zmieniono_at,
               'wydarzenia', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'tytul', e.tytul) order by e.data_od, e.id)
                                         from public.wydarzenia e where e.aneks_wzor_id = w.id), '[]'::jsonb),
               'podpisane', (select count(*) from public.wydarzenia_aneksy a where a.wzor_id = w.id and a.status = 'podpisany'),
               'do_podpisu', (select count(*) from public.wydarzenia_aneksy a where a.wzor_id = w.id and a.status = 'do_podpisu'),
               'wszystkie_umowy', (select count(*) from public.wydarzenia_aneksy a where a.wzor_id = w.id))
           else
             jsonb_build_object(
               'id', w.id, 'rodzaj', w.rodzaj, 'tytul', w.tytul, 'tresc', w.tresc, 'utworzono_at', w.utworzono_at, 'zmieniono_at', w.zmieniono_at,
               'wydarzenia', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'tytul', e.tytul) order by e.data_od, e.id)
                                         from public.wydarzenia e where e.umowa_wzor_id = w.id), '[]'::jsonb),
               'podpisane', (select count(*) from public.wydarzenia_umowy m where m.wzor_id = w.id and m.status in ('podpisana', 'rozwiazana')),
               'do_podpisu', (select count(*) from public.wydarzenia_umowy m where m.wzor_id = w.id and m.status = 'do_podpisu'),
               'wszystkie_umowy', (select count(*) from public.wydarzenia_umowy m where m.wzor_id = w.id))
           end
           order by w.id)
      from public.wydarzenia_umowy_wzory w), '[]'::jsonb);
end;
$$;
revoke all on function public.wydarzenie_umowy_wzory_lista() from public, anon, authenticated;
grant execute on function public.wydarzenie_umowy_wzory_lista() to authenticated;

create or replace function public.wydarzenie_umowa_wzor_podglad(p_tresc text, p_rodzaj text default 'umowa')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dane jsonb := jsonb_build_object('imie', 'Jan', 'nazwisko', 'Przykładowy', 'pesel', '90010112345', 'nr_dowodu', 'ABC123456',
                                     'adres', 'ul. Przykładowa 1, 72-600 Świnoujście');
  v_tresc text := replace(coalesce(p_tresc, ''), E'\r\n', E'\n');
  v_od date := (now() at time zone 'Europe/Warsaw')::date + 180;
begin
  if not public.is_admin() then
    raise exception 'Podgląd wzoru umowy jest tylko dla administratora.' using errcode = '42501';
  end if;
  if coalesce(p_rodzaj, 'umowa') = 'aneks' then
    return jsonb_build_object(
      'ok', true,
      'blad', public.wydarzenie_umowa_wzor_blad('Podgląd', coalesce(p_tresc, ''), 'aneks'),
      'tresc', public.wydarzenie_aneks_wypelnij(v_tresc, v_dane, 1, now() - interval '30 days', v_od, '15:00'::time, v_od + 3,
                                                 '10:00'::time, v_od - 30, 600, now()));
  end if;
  return jsonb_build_object(
    'ok', true,
    'blad', public.wydarzenie_umowa_wzor_blad('Podgląd', coalesce(p_tresc, ''), 'umowa'),
    'tresc', public.wydarzenie_umowa_wypelnij(
               v_tresc, v_dane, 1000, 400,
               'Przy opłacie całości Uczestnik może skorzystać z bonusu: koszulka wyjazdowa za cenę 60,00 zł. Cena zostaje doliczona do ceny udziału w wydarzeniu.',
               now()));
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_podglad(text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_umowa_wzor_podglad(text, text) to authenticated;

create or replace function public.wydarzenie_umowa_wzor_zapisz(p_id bigint, p_tytul text, p_tresc text, p_rodzaj text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tytul text := regexp_replace(trim(coalesce(p_tytul, '')), '\s+', ' ', 'g');
  v_tresc text := trim(replace(coalesce(p_tresc, ''), E'\r\n', E'\n'));
  v_rodzaj text := lower(coalesce(nullif(trim(p_rodzaj), ''), 'umowa'));
  v_blad text;
  v_podpisane integer;
  v_do_podpisu integer;
  v_id bigint;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Wzory umów zmienia tylko administrator.');
  end if;
  if p_id is not null then
    -- poprawka: rodzaj zostaje taki, jaki ma wzór
    select w.rodzaj into v_rodzaj from public.wydarzenia_umowy_wzory w where w.id = p_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wzoru – odśwież listę.');
    end if;
  end if;
  if v_rodzaj not in ('umowa', 'aneks') then
    return jsonb_build_object('ok', false, 'powod', 'Nieznany rodzaj wzoru.');
  end if;
  v_blad := public.wydarzenie_umowa_wzor_blad(v_tytul, v_tresc, v_rodzaj);
  if v_blad is not null then
    return jsonb_build_object('ok', false, 'powod', v_blad);
  end if;
  if exists (select 1 from public.wydarzenia_umowy_wzory w
              where lower(w.tytul) = lower(v_tytul) and (p_id is null or w.id <> p_id)) then
    return jsonb_build_object('ok', false, 'powod', 'Wzór o tej nazwie już jest – nadaj inną nazwę (np. z dopiskiem „wersja 2”).');
  end if;

  if p_id is null then
    insert into public.wydarzenia_umowy_wzory (tytul, tresc, rodzaj, zmieniono_at, zmienil)
    values (v_tytul, v_tresc, v_rodzaj, now(), nullif(lower(coalesce(auth.jwt() ->> 'email', '')), ''))
    returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'nowy', true, 'do_podpisu', 0, 'rodzaj', v_rodzaj);
  end if;

  if v_rodzaj = 'aneks' then
    select count(*) filter (where a.status = 'podpisany'), count(*) filter (where a.status = 'do_podpisu')
      into v_podpisane, v_do_podpisu
      from public.wydarzenia_aneksy a where a.wzor_id = p_id;
  else
    select count(*) filter (where m.status in ('podpisana', 'rozwiazana')), count(*) filter (where m.status = 'do_podpisu')
      into v_podpisane, v_do_podpisu
      from public.wydarzenia_umowy m where m.wzor_id = p_id;
  end if;
  if v_podpisane > 0 then
    return jsonb_build_object('ok', false, 'powod',
      case when v_rodzaj = 'aneks'
           then 'Ten aneks podpisało już ' || v_podpisane || ' os. – jego treści nie można zmienić. Zrób kopię („Skopiuj”), popraw ją i wybierz kopię przy „Przygotuj aneks”.'
           else 'Tę umowę podpisało już ' || v_podpisane || ' os. – jej treści nie można zmienić. Zrób kopię („Skopiuj”), popraw ją i wybierz kopię w wydarzeniu.' end);
  end if;
  update public.wydarzenia_umowy_wzory w
     set tytul = v_tytul, tresc = v_tresc, zmieniono_at = now(),
         zmienil = nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
   where w.id = p_id;
  return jsonb_build_object('ok', true, 'id', p_id, 'nowy', false, 'do_podpisu', v_do_podpisu, 'rodzaj', v_rodzaj);
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_zapisz(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.wydarzenie_umowa_wzor_zapisz(bigint, text, text, text) to authenticated;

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
  select string_agg('„' || e.tytul || '”', ', ' order by e.id) into v_wydarzenia
    from public.wydarzenia e where e.aneks_wzor_id = p_id;
  if v_wydarzenia is not null then
    return jsonb_build_object('ok', false, 'powod',
      'Ten aneks jest użyty w wydarzeniu ' || v_wydarzenia || ' („Przygotuj aneks”) – wzór zostaje.');
  end if;
  if exists (select 1 from public.wydarzenia_umowy m where m.wzor_id = p_id)
     or exists (select 1 from public.wydarzenia_aneksy a where a.wzor_id = p_id) then
    return jsonb_build_object('ok', false, 'powod', 'Według tego wzoru są już umowy albo aneksy (także dawne) – wzór zostaje w historii.');
  end if;
  delete from public.wydarzenia_umowy_wzory w where w.id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.wydarzenie_umowa_wzor_usun(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_umowa_wzor_usun(bigint) to authenticated;
