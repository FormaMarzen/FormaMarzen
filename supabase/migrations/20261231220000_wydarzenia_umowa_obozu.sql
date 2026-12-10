-- Wydarzenia, krok B: umowa obozu podpisywana w aplikacji przy zapisie – przed zapłatą (decyzje właściciela 10.12.2026).
--
--  * wydarzenia_umowy_wzory: wzory umów obozów (pierwszy: COS Wałcz 2027 – tekst właściciela, poprawione literówki w § 3),
--    wydarzenia.umowa_wzor_id: administrator wybiera wzór w edycji wydarzenia; bez wzoru – zapis bez umowy jak dotąd.
--  * wydarzenia_umowy: umowa klubowicza (osobno od umów 12M – nic w umowach 12M się nie zmienia). Treść wypełnia baza:
--    data, dane uczestnika (imię, nazwisko, adres z kodem i miejscowością, PESEL, dowód), cena z dnia zapisu (z rabatem,
--    bez koszulki), zadatek z wydarzenia, reszta, kwoty słownie i bonus przy opłacie całości.
--  * Kolejność: rezerwacja miejsca → umowa (dane, treść, 3 zgody, „Zawieram umowę z obowiązkiem zapłaty”) → zapłata
--    (online) albo wpłata gotówką w klubie. Bez podpisanej umowy baza nie przygotuje płatności online i nie przyjmie
--    gotówki (dotyczy własnego zapisu klubowicza; dodatkowe osoby – krok C; osoby dopisane przez administratora – bez zmian).
--  * Gdy rezerwacja wygaśnie albo zostanie anulowana bez wpłaty, umowa wygasa (§ 2 ust. 2 umowy).
--  * Gdy cena zapisu zmieni się przed pierwszą wpłatą (nowa rezerwacja), stara umowa jest zastępowana nową do podpisu.
-- Cofnięcie: supabase/rollback/20261231220000_wydarzenia_umowa_obozu.sql

-- 1. Kwota słownie (np. 400 → „czterysta złotych 00/100”)
create or replace function public.kwota_slownie_3(p_n integer)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  jed text[] := array['', 'jeden', 'dwa', 'trzy', 'cztery', 'pięć', 'sześć', 'siedem', 'osiem', 'dziewięć'];
  nas text[] := array['dziesięć', 'jedenaście', 'dwanaście', 'trzynaście', 'czternaście', 'piętnaście', 'szesnaście',
                      'siedemnaście', 'osiemnaście', 'dziewiętnaście'];
  dzi text[] := array['', '', 'dwadzieścia', 'trzydzieści', 'czterdzieści', 'pięćdziesiąt', 'sześćdziesiąt',
                      'siedemdziesiąt', 'osiemdziesiąt', 'dziewięćdziesiąt'];
  sta text[] := array['', 'sto', 'dwieście', 'trzysta', 'czterysta', 'pięćset', 'sześćset', 'siedemset', 'osiemset',
                      'dziewięćset'];
  v_r integer := p_n % 100;
begin
  return trim(regexp_replace(
    sta[p_n / 100 + 1] || ' '
      || case when v_r between 10 and 19 then nas[v_r - 9] else dzi[v_r / 10 + 1] || ' ' || jed[v_r % 10 + 1] end,
    '\s+', ' ', 'g'));
end;
$$;
revoke all on function public.kwota_slownie_3(integer) from public, anon, authenticated;

create or replace function public.kwota_slownie(p_kwota numeric)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v numeric := round(abs(coalesce(p_kwota, 0)), 2);
  v_zl bigint := trunc(v);
  v_gr integer := ((v - trunc(v)) * 100)::integer;
  v_tys integer;
  v_res integer;
  v_slowa text := '';
  v_forma text;
begin
  if v_zl >= 1000000 then
    return to_char(v_zl, 'FM999999999990') || ' złotych ' || lpad(v_gr::text, 2, '0') || '/100';
  end if;
  v_tys := (v_zl / 1000)::integer;
  v_res := (v_zl % 1000)::integer;
  if v_tys = 1 then
    v_slowa := 'tysiąc';
  elsif v_tys > 1 then
    v_slowa := public.kwota_slownie_3(v_tys) || ' '
               || case when v_tys % 10 between 2 and 4 and v_tys % 100 not between 12 and 14 then 'tysiące' else 'tysięcy' end;
  end if;
  if v_res > 0 then
    v_slowa := trim(v_slowa || ' ' || public.kwota_slownie_3(v_res));
  end if;
  if v_slowa = '' then
    v_slowa := 'zero';
  end if;
  v_forma := case when v_zl = 1 then 'złoty'
                  when v_zl % 10 between 2 and 4 and v_zl % 100 not between 12 and 14 then 'złote'
                  else 'złotych' end;
  return v_slowa || ' ' || v_forma || ' ' || lpad(v_gr::text, 2, '0') || '/100';
end;
$$;
revoke all on function public.kwota_slownie(numeric) from public, anon;
grant execute on function public.kwota_slownie(numeric) to authenticated;

-- 2. Wzory umów obozów (czyta administrator; klubowicz widzi wypełnioną treść przez funkcję)
create table if not exists public.wydarzenia_umowy_wzory (
  id bigint generated always as identity primary key,
  tytul text not null check (char_length(tytul) between 3 and 200),
  tresc text not null,
  utworzono_at timestamptz not null default now()
);
alter table public.wydarzenia_umowy_wzory enable row level security;
revoke all on table public.wydarzenia_umowy_wzory from anon, authenticated;
grant select on table public.wydarzenia_umowy_wzory to authenticated;
drop policy if exists "wydarzenia_umowy_wzory: administrator" on public.wydarzenia_umowy_wzory;
create policy "wydarzenia_umowy_wzory: administrator" on public.wydarzenia_umowy_wzory
  for select to authenticated using (public.is_admin());

alter table public.wydarzenia add column if not exists umowa_wzor_id bigint
  references public.wydarzenia_umowy_wzory (id) on delete restrict;

insert into public.wydarzenia_umowy_wzory (tytul, tresc)
select 'Umowa obozu – COS OPO Wałcz 2027 (wersja 1)', $tresc$UMOWA O UCZESTNICTWO W ZGRUPOWANIU SPORTOWYM

Zawarta w dniu {{DATA_ZAWARCIA}} r. w Świnoujściu pomiędzy:

Organizatorem: SWEET HOUSE SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ z siedzibą w Świnoujściu (ul. Grunwaldzka 88, 72-600 Świnoujście), KRS: 0001070519, NIP: 8551608003, reprezentowaną przez Macieja Piotra Kłaputa – Członka Zarządu,
a
Uczestnikiem: {{UCZESTNIK}}, zamieszkałym pod adresem: {{ADRES}}, PESEL: {{PESEL}}, nr dowodu osobistego: {{DOWOD}}.

§ 1. Przedmiot umowy
1. Organizator zobowiązuje się do przeprowadzenia zamkniętego zgrupowania sportowo-treningowego przeznaczonego wyłącznie dla podopiecznych Organizatora (dalej: „Zgrupowanie”) w Centralnym Ośrodku Sportu – Ośrodku Przygotowań Olimpijskich w Wałczu.
2. Zgrupowanie odbędzie się w okresie czerwiec–lipiec 2027 r. i obejmuje 4 dni pobytu (3 doby hotelowe / 3 noclegi), rozpoczynając się od popołudniowego zakwaterowania i pierwszego treningu w dniu przyjazdu oraz kończąc porannym treningiem i wymeldowaniem w dniu wyjazdu.
3. Dokładny termin Zgrupowania oraz szczegółowy harmonogram zajęć zostaną ogłoszone przez Organizatora najpóźniej do dnia 15 maja 2027 r. poprzez udostępnienie ich każdemu Uczestnikowi w aplikacji „Forma Marzeń” w zakładce „Wydarzenia”.
4. W ramach Zgrupowania Organizator zapewnia:
a) realizację programu treningowego i warsztatowego pod opieką wykwalifikowanej kadry trenerskiej,
b) dostęp do infrastruktury sportowej COS OPO Wałcz zgodnie z harmonogramem,
c) zakwaterowanie w pokojach 2-osobowych oraz pełne wyżywienie (3 posiłki dziennie) w COS OPO Wałcz,
d) grupowe ubezpieczenie NNW Uczestnika na czas trwania Zgrupowania.
5. Dojazd do COS OPO Wałcz oraz powrót Uczestnik organizuje i finansuje we własnym zakresie.

§ 2. Cena, rezerwacja miejsca i warunki płatności (Zadatek)
1. Łączna cena za udział w Zgrupowaniu (zgodnie z ceną obowiązującą w dniu zawarcia umowy, z uwzględnieniem rabatu przysługującego Uczestnikowi) wynosi {{CENA}} zł brutto (słownie: {{CENA_SLOWNIE}}).
2. Warunkiem skutecznej rezerwacji miejsca na Zgrupowaniu jest wpłata przez Uczestnika zadatku w rozumieniu art. 394 Kodeksu cywilnego w wysokości {{ZADATEK}} zł (słownie: {{ZADATEK_SLOWNIE}}). Zadatek płatny online przy zawarciu umowy albo gotówką w klubie w ciągu 3 dni. Brak wpłaty w tym terminie oznacza wygaśnięcie umowy.
3. Pozostała część ceny w kwocie {{RESZTA}} zł płatna jest najpóźniej na 30 dni przed datą rozpoczęcia Zgrupowania (ogłoszoną w aplikacji „Forma Marzeń” / Aneksie nr 1) gotówką lub online w aplikacji.
4. Uczestnik może zapłacić całą cenę przy zawarciu umowy.
5. {{BONUS}}
6. Opłaty za Uczestnika może dokonać inna osoba, która zapisała go w aplikacji.

§ 3. Odstąpienie od umowy i zasady rozliczenia zadatku
1. Wpłacony zadatek w wysokości {{ZADATEK}} zł ma charakter całkowicie bezzwrotny w przypadku rezygnacji Uczestnika z udziału w Zgrupowaniu z jakichkolwiek przyczyn leżących po stronie Uczestnika (w tym również po ogłoszeniu dokładnego terminu Zgrupowania w ramach okresu czerwiec–lipiec 2027 r.).
2. W przypadku rezygnacji Uczestnik ma prawo wskazać inną osobę (podopiecznego Organizatora), która przejmie jego prawa i obowiązki z niniejszej umowy – wówczas wpłacony zadatek zostaje w całości zaliczony na poczet udziału nowego uczestnika. Przekazanie zgłasza się w klubie i zatwierdza je organizator.
3. Uczestnik, który wpłacił całą cenę i zrezygnuje nie później niż 2 miesiące przed rozpoczęciem Zgrupowania, otrzyma zwrot wpłaconej kwoty pomniejszonej o zadatek i cenę zamówionej koszulki. Zamówiona koszulka zostaje wydana Uczestnikowi. Zwrot nastąpi w terminie 10 dni roboczych od dnia zgłoszenia rezygnacji. Przy rezygnacji później niż 2 miesiące przed rozpoczęciem Zgrupowania wpłacona kwota nie podlega zwrotowi z zastrzeżeniem ust. 2.
4. W przypadku gdy Zgrupowanie nie odbędzie się z przyczyn niezależnych od Organizatora (w szczególności z powodu siły wyższej, decyzji administracyjnych, niedostępności terminów w COS OPO Wałcz lub nieuzbierania minimalnej grupy 10 uczestników) bądź z przyczyn leżących po stronie Organizatora, Organizator zwraca Uczestnikowi wszystkie wpłacone kwoty pomniejszone o cenę zamówionej koszulki w terminie 10 dni roboczych. Strony wyraźnie wyłączają obowiązek zwrotu zadatku w podwójnej wysokości (modyfikacja art. 394 § 1 Kodeksu cywilnego). Zamówiona koszulka zostanie wydana Uczestnikowi.

§ 4. Bezpieczeństwo, stan zdrowia i udział osób małoletnich
1. Uczestnik oświadcza, że jego stan zdrowia pozwala na udział w intensywnych zajęciach sportowych oraz że nie posiada żadnych przeciwwskazań lekarskich do uczestnictwa w Zgrupowaniu. Uczestnik bierze udział w treningach na własną odpowiedzialność w zakresie skutków wynikających z zatajenia schorzeń, urazów lub przyjmowanych leków.
2. Uczestnik zobowiązuje się do przestrzegania regulaminu COS OPO Wałcz, zasad BHP oraz poleceń kadry trenerskiej.
3. Osoba małoletnia biorąca udział w Zgrupowaniu uczestniczy w nim na takich samych zasadach i za taką samą odpłatnością jak osoba pełnoletnia, pod warunkiem jednoczesnego uczestnictwa w Zgrupowaniu jej rodzica lub opiekuna prawnego. Wyłączną opiekę prawną i faktyczną oraz pełną odpowiedzialność za bezpieczeństwo osoby małoletniej poza czasem prowadzonych zajęć treningowych sprawuje rodzic lub opiekun prawny. Za osobę małoletnią umowę podpisuje opiekun prawny.

§ 5. Zgoda na utrwalanie i rozpowszechnianie wizerunku oraz RODO
1. Uczestnik wyraża bezterminową i nieodpłatną zgodę na utrwalanie jego wizerunku (oraz wizerunku reprezentowanej osoby małoletniej) w formie zdjęć oraz materiałów wideo podczas trwania Zgrupowania, a także na ich publikację i rozpowszechnianie przez Organizatora w celach informacyjnych, promocyjnych i marketingowych (w szczególności na stronach internetowych, w aplikacji „Forma Marzeń” oraz w mediach społecznościowych Organizatora i studia treningowego). Wyrażenie niniejszej zgody jest warunkiem uczestnictwa w Zgrupowaniu.
2. Administratorem danych osobowych Uczestnika jest SWEET HOUSE SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ z siedzibą w Świnoujściu (ul. Grunwaldzka 88, 72-600 Świnoujście).
3. Dane osobowe przetwarzane są w celu realizacji niniejszej umowy, dokonania rezerwacji w COS OPO Wałcz, zgłoszenia Uczestnika do grupowego ubezpieczenia NNW, obsługi komunikacji w aplikacji „Forma Marzeń” oraz dokumentacji fotograficznej i wideo Zgrupowania (art. 6 ust. 1 lit. a, b oraz c RODO). Uczestnikowi przysługuje prawo dostępu do swoich danych, ich sprostowania, usunięcia lub ograniczenia przetwarzania.

§ 6. Postanowienia końcowe
1. W sprawach nieuregulowanych niniejszą umową mają zastosowanie przepisy Kodeksu cywilnego.
2. Wszelkie zmiany umowy oraz oświadczenia stron mogą być składane w formie pisemnej lub dokumentowej (za pośrednictwem poczty elektronicznej lub powiadomień w aplikacji „Forma Marzeń”).

Potwierdzenie wpłaty zadatku widoczne w aplikacji „Forma Marzeń”.$tresc$
where not exists (select 1 from public.wydarzenia_umowy_wzory w where w.tytul = 'Umowa obozu – COS OPO Wałcz 2027 (wersja 1)');

-- 3. Umowy obozów
create table if not exists public.wydarzenia_umowy (
  id bigint generated always as identity primary key,
  wydarzenie_id bigint references public.wydarzenia (id) on delete set null,
  uczestnik_id bigint references public.wydarzenia_uczestnicy (id) on delete set null,
  klient_id bigint references public.klienci (id) on delete set null,
  wzor_id bigint not null references public.wydarzenia_umowy_wzory (id),
  status text not null default 'do_podpisu'
    check (status in ('do_podpisu', 'podpisana', 'wygasla', 'zastapiona', 'rozwiazana')),
  cena numeric(10, 2) not null check (cena >= 0),
  zadatek numeric(10, 2) check (zadatek is null or zadatek >= 0),
  szczegoly jsonb not null default '{}'::jsonb,
  utworzono_at timestamptz not null default now(),
  status_zmiana_at timestamptz,
  dane_uczestnika jsonb,
  tresc text,
  tresc_sha256 text,
  zgoda_umowa boolean,
  zgoda_zadatek boolean,
  oswiadczenie_dane_prawdziwe boolean,
  podpisano_at timestamptz,
  podpis_email text,
  podpis_ip text,
  podpis_urzadzenie text,
  constraint wydarzenia_umowy_podpisana_kompletna check (
    status not in ('podpisana', 'rozwiazana') or podpisano_at is null
    or (tresc is not null and tresc_sha256 is not null and dane_uczestnika is not null
        and zgoda_umowa and zgoda_zadatek and oswiadczenie_dane_prawdziwe)),
  constraint wydarzenia_umowy_podpisana_ma_podpis check (status <> 'podpisana' or podpisano_at is not null)
);
create unique index if not exists wydarzenia_umowy_aktywna on public.wydarzenia_umowy (uczestnik_id)
  where status in ('do_podpisu', 'podpisana');
create index if not exists wydarzenia_umowy_klient on public.wydarzenia_umowy (klient_id);
create index if not exists wydarzenia_umowy_wydarzenie on public.wydarzenia_umowy (wydarzenie_id);

alter table public.wydarzenia_umowy enable row level security;
revoke all on table public.wydarzenia_umowy from anon, authenticated;
grant select on table public.wydarzenia_umowy to authenticated;
drop policy if exists "wydarzenia_umowy: swoje albo administrator" on public.wydarzenia_umowy;
create policy "wydarzenia_umowy: swoje albo administrator" on public.wydarzenia_umowy
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));

-- 4. Czy zapis wymaga umowy i czy jest podpisana (wewnętrzne)
--    Wymagana: wydarzenie ma wzór, zapis klubowicza z aplikacji (nie dodatkowa osoba, nie dopisany przez administratora),
--    jeszcze bez wpłaty. Podpisana: umowa tego zapisu z tą samą ceną (bez koszulki) i zadatkiem.
create or replace function public.wydarzenie_umowa_wymagana(p_uczestnik_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.wydarzenia_uczestnicy x
      join public.wydarzenia e on e.id = x.wydarzenie_id
     where x.id = p_uczestnik_id and e.umowa_wzor_id is not null and x.klient_id is not null
       and x.zrodlo in ('online', 'gotowka') and x.wplacono = 0);
$$;
revoke all on function public.wydarzenie_umowa_wymagana(bigint) from public, anon, authenticated;

create or replace function public.wydarzenie_umowa_podpisana(p_uczestnik_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not public.wydarzenie_umowa_wymagana(p_uczestnik_id)
         or exists (
           select 1
             from public.wydarzenia_uczestnicy x
             join public.wydarzenia_umowy m on m.uczestnik_id = x.id and m.status = 'podpisana'
            where x.id = p_uczestnik_id
              and m.cena = round(coalesce(x.cena, 0) - coalesce(x.koszulka_cena, 0), 2)
              and m.zadatek is not distinct from round(x.zadatek, 2));
$$;
revoke all on function public.wydarzenie_umowa_podpisana(bigint) from public, anon, authenticated;

-- 5. Wypełnienie treści umowy obozu (wewnętrzne)
create or replace function public.wydarzenie_umowa_wypelnij(p_tresc text, p_dane jsonb, p_cena numeric, p_zadatek numeric,
                                                            p_bonus text, p_zawarta timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(p_tresc,
    '{{DATA_ZAWARCIA}}', coalesce(to_char(p_zawarta at time zone 'Europe/Warsaw', 'DD.MM.YYYY'), '……………')),
    '{{UCZESTNIK}}', coalesce(nullif(trim(concat_ws(' ', p_dane ->> 'imie', p_dane ->> 'nazwisko')), ''), '……………')),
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

-- 6. Umowa do podpisu dla własnego zapisu (tworzy albo odświeża) + podgląd treści z aktualnymi danymi
create or replace function public.wydarzenie_umowa_przygotuj(p_wydarzenie_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_klient bigint;
  w record;
  u record;
  m public.wydarzenia_umowy;
  v_cena numeric;
  v_zadatek numeric;
  v_kosz numeric;
  v_bonus text;
  v_szczegoly jsonb;
  v_tresc text;
begin
  select min(x) into v_klient from public.moje_id_klienta() x;
  if v_klient is null then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono Twojego profilu klubowicza.');
  end if;
  select e.id, e.tytul, e.umowa_wzor_id into w from public.wydarzenia e where e.id = p_wydarzenie_id;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono wydarzenia.');
  end if;
  if w.umowa_wzor_id is null then
    return jsonb_build_object('ok', true, 'wymagana', false);
  end if;
  perform public.wydarzenia_rezerwacje_wygas();

  select * into u from public.wydarzenia_uczestnicy x
   where x.wydarzenie_id = p_wydarzenie_id and x.klient_id = v_klient
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Najpierw zarezerwuj miejsce – wybierz zadatek albo całość.');
  end if;
  if u.cena is null then
    return jsonb_build_object('ok', false, 'powod', 'Twój zapis nie ma ceny – napisz do klubu.');
  end if;

  v_cena := round(u.cena - coalesce(u.koszulka_cena, 0), 2);
  v_zadatek := round(u.zadatek, 2);
  v_kosz := coalesce(u.koszulka_cena, public.wydarzenie_koszulka_bonus_cena(p_wydarzenie_id));
  v_bonus := case when v_kosz is not null
                  then 'Przy opłacie całości Uczestnik może skorzystać z bonusu: koszulka wyjazdowa za cenę '
                       || replace(to_char(v_kosz, 'FM999999990.00'), '.', ',')
                       || ' zł. Cena zostaje doliczona do ceny udziału w wydarzeniu.'
                  else 'Przy opłacie całości Uczestnik może skorzystać z bonusu, jeśli Organizator ogłosi go w aplikacji „Forma Marzeń” (opis i cena bonusu podane w aplikacji). Cena bonusu zostaje doliczona do ceny udziału w wydarzeniu.' end;
  v_szczegoly := jsonb_build_object(
    'tytul', w.tytul, 'bonus', v_bonus, 'cena_opis', u.cena_opis,
    'koszulka', case when u.koszulka_cena is not null
                     then jsonb_build_object('rozmiar', u.koszulka_rozmiar, 'typ', u.koszulka_typ, 'cena', u.koszulka_cena) end);

  select * into m from public.wydarzenia_umowy x
   where x.uczestnik_id = u.id and x.status in ('do_podpisu', 'podpisana')
     for update;
  if found and m.status = 'podpisana' then
    if (m.cena = v_cena and m.zadatek is not distinct from v_zadatek) or u.wplacono > 0 then
      return jsonb_build_object('ok', true, 'wymagana', true, 'podpisana', true, 'umowa', to_jsonb(m) - 'tresc', 'tresc', m.tresc);
    end if;
    -- cena zapisu zmieniła się przed pierwszą wpłatą (nowa rezerwacja) – nowa umowa do podpisu
    update public.wydarzenia_umowy x set status = 'zastapiona', status_zmiana_at = now() where x.id = m.id;
    m := null;
  end if;

  if m.id is not null then
    update public.wydarzenia_umowy x
       set cena = v_cena, zadatek = v_zadatek, wzor_id = w.umowa_wzor_id, szczegoly = v_szczegoly
     where x.id = m.id
    returning * into m;
  else
    insert into public.wydarzenia_umowy (wydarzenie_id, uczestnik_id, klient_id, wzor_id, cena, zadatek, szczegoly)
    values (p_wydarzenie_id, u.id, v_klient, w.umowa_wzor_id, v_cena, v_zadatek, v_szczegoly)
    returning * into m;
  end if;

  select public.wydarzenie_umowa_wypelnij(t.tresc, public.umowa_dane_uczestnika(v_klient), m.cena, m.zadatek,
                                          m.szczegoly ->> 'bonus', now())
    into v_tresc
    from public.wydarzenia_umowy_wzory t where t.id = m.wzor_id;
  return jsonb_build_object('ok', true, 'wymagana', true, 'podpisana', false, 'umowa', to_jsonb(m) - 'tresc',
                            'tresc', v_tresc, 'rezerwacja_do', u.rezerwacja_do,
                            'wymagana_przed_wplata', public.wydarzenie_umowa_wymagana(u.id));
end;
$$;
revoke all on function public.wydarzenie_umowa_przygotuj(bigint) from public, anon, authenticated;
grant execute on function public.wydarzenie_umowa_przygotuj(bigint) to authenticated;

-- 7. Podpis umowy obozu (tylko sam klubowicz, przed wygaśnięciem rezerwacji)
create or replace function public.wydarzenie_umowa_podpisz(p_umowa_id bigint, p_zgoda_umowa boolean, p_zgoda_zadatek boolean,
                                                           p_oswiadczenie boolean, p_urzadzenie text default null)
returns public.wydarzenia_umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.wydarzenia_umowy;
  u record;
  v_dane jsonb;
  v_tresc text;
  v_teraz timestamptz := now();
  v_naglowki json;
  v_ip text;
  v_wynik public.wydarzenia_umowy;
begin
  select * into m from public.wydarzenia_umowy x where x.id = p_umowa_id for update;
  if not found or m.klient_id is null or not exists (select 1 from public.moje_id_klienta() k where k = m.klient_id) then
    raise exception 'Umowę podpisuje tylko sam klubowicz w swojej aplikacji.' using errcode = '42501';
  end if;
  if m.status <> 'do_podpisu' then
    raise exception 'Ta umowa nie czeka na podpis – odśwież stronę.' using errcode = '22023';
  end if;
  select * into u from public.wydarzenia_uczestnicy x where x.id = m.uczestnik_id for update;
  if not found or (u.rezerwacja_do is not null and u.rezerwacja_do < v_teraz and u.wplacono = 0) then
    raise exception 'Rezerwacja miejsca minęła – zapisz się ponownie.' using errcode = '22023';
  end if;
  if m.cena <> round(coalesce(u.cena, 0) - coalesce(u.koszulka_cena, 0), 2) or m.zadatek is distinct from round(u.zadatek, 2) then
    raise exception 'Cena zapisu zmieniła się – zamknij okno i otwórz umowę ponownie.' using errcode = '22023';
  end if;
  if not (coalesce(p_zgoda_umowa, false) and coalesce(p_zgoda_zadatek, false) and coalesce(p_oswiadczenie, false)) then
    raise exception 'Zaznacz obie zgody i oświadczenie o prawdziwości danych.' using errcode = '22023';
  end if;
  v_dane := public.umowa_dane_uczestnika(m.klient_id);
  if coalesce(v_dane ->> 'pesel', '') = '' then
    raise exception 'Najpierw uzupełnij dane do umowy (PESEL, dowód osobisty, adres).' using errcode = '22023';
  end if;
  if coalesce(v_dane ->> 'kod_pocztowy', '') = '' or coalesce(v_dane ->> 'miejscowosc', '') = '' then
    raise exception 'Uzupełnij w danych do umowy kod pocztowy i miejscowość – bez pełnego adresu nie można zawrzeć umowy.'
      using errcode = '22023';
  end if;
  if coalesce(v_dane ->> 'imie', '') = '' or coalesce(v_dane ->> 'nazwisko', '') = '' then
    raise exception 'W profilu brakuje imienia lub nazwiska – skontaktuj się z klubem.' using errcode = '22023';
  end if;

  select public.wydarzenie_umowa_wypelnij(t.tresc, v_dane, m.cena, m.zadatek, m.szczegoly ->> 'bonus', v_teraz)
    into v_tresc
    from public.wydarzenia_umowy_wzory t where t.id = m.wzor_id;

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  update public.wydarzenia_umowy x
     set status = 'podpisana',
         status_zmiana_at = v_teraz,
         dane_uczestnika = v_dane,
         tresc = v_tresc,
         tresc_sha256 = encode(sha256(convert_to(v_tresc, 'UTF8')), 'hex'),
         zgoda_umowa = true,
         zgoda_zadatek = true,
         oswiadczenie_dane_prawdziwe = true,
         podpisano_at = v_teraz,
         podpis_email = lower(coalesce(auth.jwt() ->> 'email', '')),
         podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400)
   where x.id = m.id
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.wydarzenie_umowa_podpisz(bigint, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.wydarzenie_umowa_podpisz(bigint, boolean, boolean, boolean, text) to authenticated;

-- 8. Zapis usunięty (rezerwacja wygasła / anulowana / administrator usunął osobę) – umowa wygasa albo jest rozwiązana
create or replace function public.wydarzenia_umowy_po_usunieciu_zapisu()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.wydarzenia_umowy x
     set status = case when old.wplacono > 0 and x.status = 'podpisana' then 'rozwiazana' else 'wygasla' end,
         status_zmiana_at = now()
   where x.uczestnik_id = old.id and x.status in ('do_podpisu', 'podpisana');
  return old;
end;
$$;
revoke all on function public.wydarzenia_umowy_po_usunieciu_zapisu() from public, anon, authenticated;
drop trigger if exists wydarzenia_umowy_po_usunieciu_zapisu on public.wydarzenia_uczestnicy;
create trigger wydarzenia_umowy_po_usunieciu_zapisu before delete on public.wydarzenia_uczestnicy
  for each row execute function public.wydarzenia_umowy_po_usunieciu_zapisu();

-- 9. Płatność online – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus: najpierw podpisana umowa
create or replace function public.wydarzenie_platnosc_przygotuj(p_uczestnik_id bigint, p_rodzaj text, p_kwota numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u record;
  v_klient bigint;
  v_rodzaj text := lower(trim(coalesce(p_rodzaj, '')));
  g jsonb;
  v_kwota numeric;
begin
  if v_rodzaj not in ('zadatek', 'calosc') then
    return jsonb_build_object('ok', false, 'powod', 'nieznany rodzaj wpłaty');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     and (x.klient_id in (select public.moje_id_klienta()) or x.platnik_id in (select public.moje_id_klienta()));
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'nie znaleziono Twojego zapisu');
  end if;
  v_klient := case when u.klient_id in (select public.moje_id_klienta()) then u.klient_id else u.platnik_id end;
  if exists (select 1 from public.wydarzenia_uczestnicy x
              where x.wydarzenie_id = u.wydarzenie_id and (x.klient_id = v_klient or x.platnik_id = v_klient)
                and x.rezerwacja_do is not null and x.rezerwacja_do < now()
                and x.status_platnosci = 'nieoplacone' and x.wplacono = 0) then
    return jsonb_build_object('ok', false, 'powod', 'rezerwacja miejsca minęła – zapisz się ponownie');
  end if;
  -- umowa obozu (krok B): własny zapis płacącego musi mieć podpisaną umowę przed pierwszą wpłatą
  if exists (select 1 from public.wydarzenia_uczestnicy x
              where x.wydarzenie_id = u.wydarzenie_id and x.klient_id = v_klient
                and not public.wydarzenie_umowa_podpisana(x.id)) then
    return jsonb_build_object('ok', false, 'powod', 'najpierw podpisz umowę (zakładka Wydarzenia)', 'umowa', true);
  end if;
  g := public.wydarzenie_grupa_do_zaplaty(u.wydarzenie_id, v_klient, v_rodzaj);
  v_kwota := coalesce((g ->> 'kwota')::numeric, 0);
  if v_kwota <= 0 then
    return jsonb_build_object('ok', false, 'powod', case when v_rodzaj = 'zadatek' then 'zadatek nie jest już do zapłaty'
                                                          else 'wydarzenie jest już opłacone' end);
  end if;
  if round(coalesce(p_kwota, 0), 2) <> round(v_kwota, 2) then
    return jsonb_build_object('ok', false, 'powod', 'kwota nie zgadza się (do zapłaty ' || to_char(v_kwota, 'FM999990.00') || ' zł)');
  end if;
  return jsonb_build_object('ok', true, 'uczestnik_id', u.id, 'wydarzenie_id', u.wydarzenie_id, 'klient_id', v_klient,
                            'rodzaj', v_rodzaj, 'kwota', v_kwota, 'liczba', (g ->> 'liczba')::integer, 'osoby', g -> 'osoby',
                            'cena', u.cena, 'zadatek', u.zadatek, 'pula_id', u.pula_id,
                            'rabat_jednorazowy', u.rabat_jednorazowy, 'cena_opis', u.cena_opis, 'tytul', u.tytul);
end;
$$;
revoke all on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_platnosc_przygotuj(bigint, text, numeric) to authenticated;

-- 10. Gotówka (administrator) – jak w 20261231160000_wydarzenia_zapis_kilku_osob.sql, plus: najpierw podpisana umowa
create or replace function public.wydarzenie_gotowka_wplata(p_uczestnik_id bigint, p_kwota numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  v_reszta numeric;
  v_kwota numeric := round(coalesce(p_kwota, 0), 2);
  v_zadatek boolean;
  wynik jsonb;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'powod', 'Wpłatę gotówką potwierdza tylko administrator.');
  end if;
  select x.*, e.tytul into u
    from public.wydarzenia_uczestnicy x join public.wydarzenia e on e.id = x.wydarzenie_id
   where x.id = p_uczestnik_id
     for update of x;
  if not found then
    return jsonb_build_object('ok', false, 'powod', 'Nie znaleziono zapisu – odśwież stronę.');
  end if;
  if u.cena is null then
    return jsonb_build_object('ok', false, 'powod', 'Ta osoba nie ma ceny – zmień status ręcznie.');
  end if;
  v_reszta := round(u.cena - u.wplacono, 2);
  if v_reszta <= 0 then
    return jsonb_build_object('ok', false, 'powod', 'Ten zapis jest już opłacony.');
  end if;
  -- umowa obozu (krok B): bez podpisanej umowy nie przyjmujemy pierwszej wpłaty
  if not public.wydarzenie_umowa_podpisana(u.id) then
    return jsonb_build_object('ok', false, 'powod',
      'Ta osoba nie podpisała jeszcze umowy. Poproś, żeby podpisała ją w aplikacji (Wydarzenia → Zapis na wydarzenie), potem potwierdź wpłatę.');
  end if;
  v_zadatek := u.wplacono = 0 and coalesce(u.zadatek, 0) > 0 and u.zadatek < u.cena and v_kwota = round(u.zadatek, 2);
  if not v_zadatek and v_kwota <> v_reszta then
    return jsonb_build_object('ok', false, 'powod', 'Kwota nie zgadza się (do zapłaty ' || to_char(v_reszta, 'FM999990.00') || ' zł'
                              || case when u.wplacono = 0 and coalesce(u.zadatek, 0) > 0 and u.zadatek < u.cena
                                      then ' albo zadatek ' || to_char(u.zadatek, 'FM999990.00') || ' zł' else '' end || ').');
  end if;

  wynik := public.wydarzenie_wplata_zaksieguj(u.id, v_kwota, 'gotowka');

  if coalesce(u.klient_id, u.platnik_id) is not null then
    insert into public.transakcje (klient_id, typ_operacji, kwota, opis, kwota_portfel)
    values (coalesce(u.klient_id, u.platnik_id), 'wydarzenie_gotowka', v_kwota,
            'Wpłata za wydarzenie: ' || coalesce(u.tytul, '') || ' – '
              || case when v_zadatek then 'zadatek' when u.wplacono > 0 then 'reszta' else 'całość' end
              || case when u.klient_id is null then ' za ' || trim(u.imie || ' ' || u.nazwisko) else '' end
              || ' (' || to_char(v_kwota, 'FM999999990.00') || ' PLN) - Gotówka',
            0);
  end if;
  return wynik;
end;
$$;
revoke all on function public.wydarzenie_gotowka_wplata(bigint, numeric) from public, anon, authenticated;
grant execute on function public.wydarzenie_gotowka_wplata(bigint, numeric) to authenticated;
