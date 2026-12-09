-- Umowy online, krok 2: wzory umów, umowa do podpisu, podpis w aplikacji, korekty danych – 09.12.2026
--
--  * umowy_wzory  – treść wzorów („OPEN” oraz „Ogólnorozwojowe, Tabata, Rozciąganie”) z polami
--      {{DATA_ZAWARCIA}} {{UCZESTNIK}} {{ADRES}} {{PESEL}} {{DOWOD}} {{CENA}} {{DATA_OD}}. Czytają zalogowani.
--      Nowa wersja wzoru = nowy wiersz (podpisane umowy zachowują swoją treść).
--  * umowy        – umowa do podpisu albo podpisana. Czyta: sam klubowicz i administrator.
--      Przy podpisie zapisuje się: treść z wypełnionymi danymi, jej skrót SHA-256, dane uczestnika,
--      trzy zgody, czas z serwera, e-mail konta, adres IP i urządzenie.
--  * umowy_korekty – poprawka danych (PESEL, dowód, adres) po podpisie: stare → nowe, kto i kiedy.
--      Dopisuje się sama przy każdej zmianie w dane_do_umowy; treść podpisanej umowy zostaje bez zmian.
--  * umowa_przygotuj(...)  – administrator przygotowuje umowę do podpisu (cena > 0 zł, czas na podpis).
--  * umowa_podglad(id)     – treść do przeczytania przed podpisem (klubowicz – swoja, administrator).
--  * umowa_podpisz(...)    – tylko sam klubowicz; wymaga danych do umowy i trzech zgód.
--  * umowa_anuluj(id)      – administrator, tylko umowa czekająca na podpis.
-- Bez wpływu na karnety: karnet przedłuża / dodaje się jak dotąd (automatycznie – w kolejnych krokach).
-- Cofnięcie: supabase/rollback/20261218090000_umowy_podpis.sql

-- 1. wzory
create table if not exists public.umowy_wzory (
  id bigint generated always as identity primary key,
  rodzaj text not null check (rodzaj in ('open', 'ogolnorozwojowe')),
  wersja integer not null,
  tytul text not null,
  tresc text not null,
  aktywny boolean not null default true,
  utworzono_at timestamptz not null default now(),
  unique (rodzaj, wersja)
);
alter table public.umowy_wzory enable row level security;
revoke all on table public.umowy_wzory from anon, authenticated;
grant select on table public.umowy_wzory to authenticated;
drop policy if exists "umowy_wzory: odczyt dla zalogowanych" on public.umowy_wzory;
create policy "umowy_wzory: odczyt dla zalogowanych" on public.umowy_wzory
  for select to authenticated using (true);

insert into public.umowy_wzory (rodzaj, wersja, tytul, tresc) values
  ('open', 1, 'Umowa 12M – OPEN', $wzor$UMOWA O ŚWIADCZENIE USŁUG TRENINGOWYCH (TRENINGI GRUPOWE - OPEN)

Zawarta w dniu {{DATA_ZAWARCIA}} w ŚWINOUJŚCIU, pomiędzy:

SWEET HOUSE SP. Z O.O.
z siedzibą w Świnoujściu, ul. Grunwaldzkiej 88, 72-600,
NIP: 8551608003, zwanym „Organizatorem” reprezentowaną przez Macieja Kłaput – członek zarządu,
a
{{UCZESTNIK}}, zamieszkałym w {{ADRES}}, PESEL: {{PESEL}}, nr dowodu osobistego: {{DOWOD}}, zwanym dalej „Uczestnikiem”.

§ 1 PRZEDMIOT UMOWY

Trener zobowiązuje się do prowadzenia na rzecz Uczestnika cyklicznych treningów grupowych w zakresie TRENINGÓW GRUPOWYCH według aktualnego grafiku znajdującego się na stronie www.forma-marzeń.vercel.app/grafik-publiczny - lub w klubie u trenera.
Zajęcia odbywają się w klubie FORMA MARZEŃ w Świnoujściu przy ul. Grunwaldzkiej 88, 72-600 zgodnie z aktualnym grafikiem jak w pkt. 1 niniejszego paragrafu.
Uczestnik oświadcza, że nie posiada przeciwwskazań zdrowotnych do wykonywania ćwiczeń fizycznych objętych programem treningowym.
Regulamin na stronie/aplikacji Forma Marzeń jest integralną częścią niniejszej umowy - www.forma-marzeń.vercel.app .
Uczestnikowi przysługuje usługa dodatkowa polegająca na analizie składu ciała oraz wyliczenia zapotrzebowania kalorycznego raz na dwa miesiące. Niewykorzystane pomiary nie podlegają zwrotowi/wykonaniu w innym terminie.
Uczestnikowi przysługuje 30 dni w trakcie trwania umowy w których może zawiesić karnet. Dni zawieszenia zostaną dodane po zakończeniu 12 miesięcy umowy. W przypadku wcześniejszego rozwiązania umowy dni zawieszenia przepadają.

§ 2 PŁATNOŚCI I KARNET ODNAWIALNY

Uczestnik zobowiązuje się do uiszczania opłaty abonamentowej w wysokości {{CENA}} PLN brutto miesięcznie.
Płatność realizowana jest w modelu cyklicznym (subskrypcyjnym).
Uczestnik wyraża zgodę na automatyczne obciążanie jego karty płatniczej / rachunku bankowego kwotą abonamentu w każdym miesiącu obowiązywania umowy w przypadku dostępności takiej funkcji w systemie rezerwacyjnym Forma Marzeń w dniu 1-go dnia każdego miesiąca.
W przypadku braku automatycznego rozliczania płatności uczestnik ma obowiązek opłacić subskrypcje do 3-go dnia miesiąca gotówką na treningu, w aplikacji Forma Marzeń, przelewem na rachunek bankowy mBank: 04 1140 2004 0000 3202 8431 1073 lub przy pomocy przelewu BLIK na numer telefonu: 453 229 407.
W przypadku braku możliwości pobrania środków, lub płatności za karnet do 3-go dnia miesiąca, Trener ma prawo zawiesić Uczestnika w prawach do udziału w zajęciach do momentu uregulowania zaległości. Czas zawieszenia nie zwalnia uczestnika z pełnego uregulowania płatności zgodnie z umową oraz nie przysługuje prawo do zwrotu/odrobienia zajęć które odbyły się w trakcie zawieszenia.
W przypadku opóźnienia w zapłacie należności, Zamawiający zapłaci odsetki ustawowe za każdy dzień opóźnienia.

§ 3 CZAS TRWANIA UMOWY I WARUNKI WYPOWIEDZENIA

Umowa zostaje zawarta na czas określony 12 pełnych miesięcy kalendarzowych od dnia {{DATA_OD}}.
Stronom przysługuje prawo do wcześniejszego rozwiązania umowy z zachowaniem 3-miesięcznego okresu wypowiedzenia.
Okres wypowiedzenia liczony jest od pierwszego dnia miesiąca następującego po miesiącu, w którym złożono wypowiedzenie.
Po upływie 12 miesięcy umowa zostaje zakończona.

§ 4 WAŻNE POWODY ROZWIĄZANIA UMOWY

Uczestnik ma prawo ubiegać się o wcześniejsze rozwiązanie umowy w przypadku wystąpienia nagłych, udokumentowanych przyczyn zdrowotnych (trwała niezdolność do ćwiczeń potwierdzona zaświadczeniem lekarskim od lekarza specjalisty) lub zmiany miejsca zamieszkania o więcej niż 50 km od miejsca treningów.
W przypadku braku zaświadczenia lekarskiego klubowicz może rozwiązać umowę z jednomiesięcznym okresem wypowiedzenia liczonym na koniec miesiąca w którym klubowicz powiadomił obsługę. Wypowiedzenie następuje wyłącznie za zgodą klubu.

Trener ma prawo rozwiązać umowę ze skutkiem natychmiastowym w przypadku rażącego naruszania przez Uczestnika regulaminu zajęć lub zasad bezpieczeństwa.
W przypadku zaistnienia ważnych powodów rozwiązania umowy, zastosowanie ma rozwiązanie z jednomiesięcznym okresem liczonym na koniec miesiąca w którym klubowicz powiadomił klub o takim powodzie.

§ 5 NIEOBECNOŚCI I ODWOŁYWANIE ZAJĘĆ

Niewykorzystane przez Uczestnika wejścia na treningi w danym miesiącu nie przechodzą na kolejne miesiące ani nie podlegają zwrotowi pieniężnemu.
Trener zastrzega sobie prawo do odwołania zajęć w przypadku zdarzeń losowych lub zbyt małej liczby uczestników (zgodnie z limitami w aplikacji). W przypadku zdarzeń losowych Uczestnikowi przysługuje prawo do odrobienia zajęć w innym terminie. Uczestnik ma prawo tylko do odrabiania zajęć na które był zapisany przed momentem odwołania. Treningi nie odbywają się w dni ustawowo wolne od pracy.

§ 6 OCHRONA WIZERUNKU I DANE OSOBOWE

Administratorem danych osobowych Uczestnika jest SWEET HOUSE SP. Z O.O. z siedzibą w Świnoujściu przy ul. Grunwaldzkiej 88, 72-600, NIP: 8551608003.
Dane osobowe Uczestnika przetwarzane są w celu: a) zawarcia i prawidłowej realizacji niniejszej Umowy (podstawa prawna: art. 6 ust. 1 lit. b RODO), b) realizacji obowiązków prawnych ciążących na Administratorze, w szczególności wystawiania faktur i prowadzenia sprawozdawczości księgowej (podstawa prawna: art. 6 ust. 1 lit. c RODO), c) ewentualnego ustalenia, dochodzenia lub obrony przed roszczeniami, co stanowi prawnie uzasadniony interes Administratora (podstawa prawna: art. 6 ust. 1 lit. f RODO).
Odbiorcami danych osobowych mogą być podmioty upoważnione na podstawie przepisów prawa oraz podmioty świadczące na rzecz Administratora usługi niezbędne do realizacji umowy, w tym: biuro księgowe, obsługa prawna oraz dostawcy systemów informatycznych do zarządzania treningami (w tym operator systemu Vercel i Supabase).
Dane osobowe będą przechowywane przez okres trwania Umowy, a po jej zakończeniu przez okres wymagany przepisami prawa podatkowego (5 lat liczonych od końca roku kalendarzowego) oraz przez okres przedawnienia ewentualnych roszczeń cywilnoprawnych.
Uczestnikowi przysługuje prawo do: żądania dostępu do swoich danych osobowych, ich sprostowania, usunięcia, ograniczenia przetwarzania, a także prawo do przenoszenia danych oraz wniesienia sprzeciwu wobec przetwarzania.
Uczestnik ma prawo wniesienia skargi do organu nadzorczego (Prezesa Urzędu Ochrony Danych Osobowych), jeżeli uzna, że przetwarzanie jego danych narusza przepisy RODO.
Podanie danych osobowych jest dobrowolne, jednakże odmowa ich podania uniemożliwi zawarcie i realizację niniejszej Umowy.

§ 7 Reklamacje

Uczestnik ma prawo składać reklamacje dotyczące usług drogą mailową na adres sweethouse.szczecin@gmail.com . Organizator rozpatrzy reklamację w terminie 14 dni.

§ 7 POSTANOWIENIA KOŃCOWE

W sprawach nieuregulowanych Umową mają zastosowanie odpowiednie przepisy powszechnie obowiązującego prawa, w szczególności przepisy Kodeksu cywilnego.
Strony będą dążyły do polubownego rozstrzygania wszelkich sporów powstałych w związku z wykonaniem Umowy, jednak w przypadku, gdy nie osiągną porozumienia, zaistniały spór będzie poddany rozstrzygnięciu przez sąd powszechny właściwy miejscowo dla siedziby Wykonawcy.
Zmiana Umowy wymaga formy pisemnej pod rygorem nieważności.
Oświadczam, że zapoznałem się z Regulaminem dostępnym w aplikacji Wod guru służącej do zapisywania się na poszczególne zajęcia i akceptuję jego treść przed podpisaniem umowy.
Strony mają obowiązek wzajemnego informowania o wszelkich zmianach statusu prawnego swojej firmy, a także o wszczęciu postępowania upadłościowego, układowego i likwidacyjnego.
Umowę sporządzono w dwóch jednobrzmiących egzemplarzach, po jednym dla każdej ze Stron.$wzor$),
  ('ogolnorozwojowe', 1, 'Umowa 12M – Ogólnorozwojowe, Tabata, Rozciąganie', $wzor$UMOWA O ŚWIADCZENIE USŁUG TRENINGOWYCH (TRENINGI GRUPOWE – OGÓLNOROZWOJOWE, ROZCIĄGANIE I TABATA)

Zawarta w dniu {{DATA_ZAWARCIA}} w ŚWINOUJŚCIU, pomiędzy:

SWEET HOUSE SP. Z O.O.
z siedzibą w Świnoujściu, ul. Grunwaldzka 88, 72-600,
NIP: 8551608003, zwanym „Organizatorem” reprezentowaną przez Macieja Kłaput – członek zarządu,
a
{{UCZESTNIK}}, zamieszkałym w {{ADRES}}, PESEL: {{PESEL}}, nr dowodu osobistego: {{DOWOD}}, zwanym dalej „Uczestnikiem”.

§ 1 PRZEDMIOT UMOWY

Trener zobowiązuje się do prowadzenia na rzecz Uczestnika cyklicznych treningów grupowych w zakresie TRENINGÓW GRUPOWYCH według aktualnego grafiku znajdującego się na stronie www.forma-marzeń.vercel.app/grafik-publiczny - lub w klubie u trenera.
Niniejsza umowa umożliwia uczestnictwo w poniższych treningach:
- Ogólnorozwojowe
- TABATA
- Rozciąganie
Zajęcia odbywają się w klubie FORMA MARZEŃ w Świnoujściu przy ul. Grunwaldzkiej 88, 72-600 zgodnie z aktualnym grafikiem jak w pkt. 1 niniejszego paragrafu.
Uczestnik oświadcza, że nie posiada przeciwwskazań zdrowotnych do wykonywania ćwiczeń fizycznych objętych programem treningowym.
Regulamin na stronie/aplikacji Forma Marzeń jest integralną częścią niniejszej umowy - www.forma-marzeń.vercel.app .
Uczestnikowi przysługuje usługa dodatkowa polegająca na analizie składu ciała oraz wyliczenia zapotrzebowania kalorycznego raz na dwa miesiące. Niewykorzystane pomiary nie podlegają zwrotowi/wykonaniu w innym terminie.
Uczestnikowi przysługuje 30 dni w trakcie trwania umowy w których może zawiesić karnet. Dni zawieszenia zostaną dodane po zakończeniu 12 miesięcy umowy. W przypadku wcześniejszego rozwiązania umowy dni zawieszenia przepadają.

§ 2 PŁATNOŚCI I KARNET ODNAWIALNY

Uczestnik zobowiązuje się do uiszczania opłaty abonamentowej w wysokości {{CENA}} PLN brutto miesięcznie.
Płatność realizowana jest w modelu cyklicznym (subskrypcyjnym).
Uczestnik wyraża zgodę na automatyczne obciążanie jego karty płatniczej / rachunku bankowego kwotą abonamentu w każdym miesiącu obowiązywania umowy w przypadku dostępności takiej funkcji w systemie rezerwacyjnym Forma Marzeń. w dniu 1-go dnia każdego miesiąca.
W przypadku braku automatycznego rozliczania płatności uczestnik ma obowiązek opłacić subskrypcje do 3-go dnia miesiąca gotówką na treningu, przelewem na rachunek bankowy mBank: 04 1140 2004 0000 3202 8431 1073 lub przy pomocy przelewu BLIK na numer telefonu: 453 229 407
W przypadku braku możliwości pobrania środków, lub płatności za karnet do 3-go dnia miesiąca, Trener ma prawo zawiesić Uczestnika w prawach do udziału w zajęciach do momentu uregulowania zaległości. Czas zawieszenia nie zwalnia uczestnika z pełnego uregulowania płatności zgodnie z umową oraz nie przysługuje prawo do zwrotu/odrobienia zajęć które odbyły się w trakcie zawieszenia.
W przypadku opóźnienia w zapłacie należności, Zamawiający zapłaci odsetki ustawowe za każdy dzień opóźnienia.

§ 3 CZAS TRWANIA UMOWY I WARUNKI WYPOWIEDZENIA

Umowa zostaje zawarta na czas określony 12 pełnych miesięcy kalendarzowych od dnia {{DATA_OD}}.
Stronom przysługuje prawo do wcześniejszego rozwiązania umowy z zachowaniem 3-miesięcznego okresu wypowiedzenia.
Okres wypowiedzenia liczony jest od pierwszego dnia miesiąca następującego po miesiącu, w którym złożono wypowiedzenie.
Po upływie 12 miesięcy umowa zostaje zakończona.

§ 4 WAŻNE POWODY ROZWIĄZANIA UMOWY

Uczestnik ma prawo ubiegać się o wcześniejsze rozwiązanie umowy w przypadku wystąpienia nagłych, udokumentowanych przyczyn zdrowotnych (trwała niezdolność do ćwiczeń potwierdzona zaświadczeniem lekarskim od lekarza specjalisty) lub zmiany miejsca zamieszkania o więcej niż 50 km od miejsca treningów.
W przypadku braku zaświadczenia lekarskiego klubowicz może rozwiązać umowę z jednomiesięcznym okresem wypowiedzenia liczonym na koniec miesiąca w którym klubowicz powiadomił obsługę. Wypowiedzenie następuje wyłącznie za zgodą klubu.
Trener ma prawo rozwiązać umowę ze skutkiem natychmiastowym w przypadku rażącego naruszania przez Uczestnika regulaminu zajęć lub zasad bezpieczeństwa.
W przypadku zaistnienia ważnych powodów rozwiązania umowy, zastosowanie ma rozwiązanie z jednomiesięcznym okresem liczonym na koniec miesiąca w którym klubowicz powiadomił klub o takim powodzie.

§ 5 NIEOBECNOŚCI I ODWOŁYWANIE ZAJĘĆ

Niewykorzystane przez Uczestnika wejścia na treningi w danym miesiącu nie przechodzą na kolejne miesiące ani nie podlegają zwrotowi pieniężnemu.
Trener zastrzega sobie prawo do odwołania zajęć w przypadku zdarzeń losowych lub zbyt małej liczby uczestników (poniżej 2 osób). W przypadku zdarzeń losowych Uczestnikowi przysługuje prawo do odrobienia zajęć w innym terminie. Uczestnik ma prawo tylko do odrabiania zajęć na które był zapisany przed momentem odwołania. Treningi nie odbywają się w dni ustawowo wolne od pracy.

§ 6 OCHRONA WIZERUNKU I DANE OSOBOWE

Administratorem danych osobowych Uczestnika jest SWEET HOUSE SP. Z O.O. z siedzibą w Świnoujściu przy ul. Grunwalzka 88, 72-600, NIP: 8551608003.
Dane osobowe Uczestnika przetwarzane są w celu: a) zawarcia i prawidłowej realizacji niniejszej Umowy (podstawa prawna: art. 6 ust. 1 lit. b RODO), b) realizacji obowiązków prawnych ciążących na Administratorze, w szczególności wystawiania faktur i prowadzenia sprawozdawczości księgowej (podstawa prawna: art. 6 ust. 1 lit. c RODO), c) ewentualnego ustalenia, dochodzenia lub obrony przed roszczeniami, co stanowi prawnie uzasadniony interes Administratora (podstawa prawna: art. 6 ust. 1 lit. f RODO).
Odbiorcami danych osobowych mogą być podmioty upoważnione na podstawie przepisów prawa oraz podmioty świadczące na rzecz Administratora usługi niezbędne do realizacji umowy, w tym: biuro księgowe, obsługa prawna oraz dostawcy systemów informatycznych do zarządzania treningami (w tym operator systemu Vercel i Supabase).
Dane osobowe będą przechowywane przez okres trwania Umowy, a po jej zakończeniu przez okres wymagany przepisami prawa podatkowego (5 lat liczonych od końca roku kalendarzowego) oraz przez okres przedawnienia ewentualnych roszczeń cywilnoprawnych.
Uczestnikowi przysługuje prawo do: żądania dostępu do swoich danych osobowych, ich sprostowania, usunięcia, ograniczenia przetwarzania, a także prawo do przenoszenia danych oraz wniesienia sprzeciwu wobec przetwarzania.
Uczestnik ma prawo wniesienia skargi do organu nadzorczego (Prezesa Urzędu Ochrony Danych Osobowych), jeżeli uzna, że przetwarzanie jego danych narusza przepisy RODO.
Podanie danych osobowych jest dobrowolne, jednakże odmowa ich podania uniemożliwi zawarcie i realizację niniejszej Umowy.

§ 7 Reklamacje

Uczestnik ma prawo składać reklamacje dotyczące usług drogą mailową na adres sweethouse.szczecin@gmail.com . Organizator rozpatrzy reklamację w terminie 14 dni.

§ 7 POSTANOWIENIA KOŃCOWE

W sprawach nieuregulowanych Umową mają zastosowanie odpowiednie przepisy powszechnie obowiązującego prawa, w szczególności przepisy Kodeksu cywilnego.
Strony będą dążyły do polubownego rozstrzygania wszelkich sporów powstałych w związku z wykonaniem Umowy, jednak w przypadku, gdy nie osiągną porozumienia, zaistniały spór będzie poddany rozstrzygnięciu przez sąd powszechny właściwy miejscowo dla siedziby Wykonawcy.
Zmiana Umowy wymaga formy pisemnej pod rygorem nieważności.
Oświadczam, że zapoznałem się z Regulaminem dostępnym w aplikacji Wod guru służącej do zapisywania się na poszczególne zajęcia i akceptuję jego treść przed podpisaniem umowy.
Strony mają obowiązek wzajemnego informowania o wszelkich zmianach statusu prawnego swojej firmy, a także o wszczęciu postępowania upadłościowego, układowego i likwidacyjnego.
Umowę sporządzono w dwóch jednobrzmiących egzemplarzach, po jednym dla każdej ze Stron.$wzor$)
on conflict (rodzaj, wersja) do nothing;

-- 2. umowy
create table if not exists public.umowy (
  id bigint generated always as identity primary key,
  klient_id bigint references public.klienci (id) on delete set null,
  rodzaj text not null check (rodzaj in ('open', 'ogolnorozwojowe')),
  typ text not null default 'nowa' check (typ in ('nowa', 'przedluzenie', 'zmiana')),
  status text not null default 'do_podpisu' check (status in ('do_podpisu', 'podpisana', 'anulowana')),
  wzor_id bigint not null references public.umowy_wzory (id),
  cena_miesieczna numeric(10, 2) not null check (cena_miesieczna > 0),
  data_od date not null,
  data_do date not null,
  szczegoly jsonb not null default '{}'::jsonb,
  podpisz_do timestamptz,
  utworzyl text,
  utworzono_at timestamptz not null default now(),
  dane_uczestnika jsonb,
  tresc text,
  tresc_sha256 text,
  zgoda_umowa boolean,
  zgoda_start_przed_14_dni boolean,
  oswiadczenie_dane_prawdziwe boolean,
  podpisano_at timestamptz,
  podpis_email text,
  podpis_ip text,
  podpis_urzadzenie text,
  anulowano_at timestamptz,
  anulowal text,
  constraint umowy_daty check (data_do >= data_od),
  constraint umowy_podpisana_kompletna check (
    status <> 'podpisana' or (podpisano_at is not null and tresc is not null and tresc_sha256 is not null
                              and dane_uczestnika is not null and zgoda_umowa and zgoda_start_przed_14_dni
                              and oswiadczenie_dane_prawdziwe))
);
create index if not exists umowy_klient on public.umowy (klient_id);

alter table public.umowy enable row level security;
revoke all on table public.umowy from anon, authenticated;
grant select on table public.umowy to authenticated;
drop policy if exists "umowy: swoje albo administrator" on public.umowy;
create policy "umowy: swoje albo administrator" on public.umowy
  for select to authenticated
  using (public.is_admin() or klient_id in (select public.moje_id_klienta()));

-- 3. korekty danych po podpisie
create table if not exists public.umowy_korekty (
  id bigint generated always as identity primary key,
  umowa_id bigint not null references public.umowy (id) on delete cascade,
  zmieniono_at timestamptz not null default now(),
  zmienil text,
  stare jsonb not null,
  nowe jsonb not null
);
create index if not exists umowy_korekty_umowa on public.umowy_korekty (umowa_id);
alter table public.umowy_korekty enable row level security;
revoke all on table public.umowy_korekty from anon, authenticated;
grant select on table public.umowy_korekty to authenticated;
drop policy if exists "umowy_korekty: swoje albo administrator" on public.umowy_korekty;
create policy "umowy_korekty: swoje albo administrator" on public.umowy_korekty
  for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.umowy u where u.id = umowa_id and u.klient_id in (select public.moje_id_klienta())));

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
drop trigger if exists umowy_korekta_danych on public.dane_do_umowy;
create trigger umowy_korekta_danych after update on public.dane_do_umowy
  for each row execute function public.umowy_korekta_danych();

-- 4. wypełnienie wzoru (brakujące dane – kropki)
create or replace function public.umowa_wypelnij(p_tresc text, p_dane jsonb, p_cena numeric, p_data_od date, p_zawarta timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(replace(p_tresc,
    '{{DATA_ZAWARCIA}}', coalesce(to_char(p_zawarta at time zone 'Europe/Warsaw', 'DD.MM.YYYY'), '……………')),
    '{{UCZESTNIK}}', coalesce(nullif(trim(concat_ws(' ', p_dane ->> 'imie', p_dane ->> 'nazwisko')), ''), '……………')),
    '{{ADRES}}', coalesce(nullif(p_dane ->> 'adres', ''), '……………')),
    '{{PESEL}}', coalesce(nullif(p_dane ->> 'pesel', ''), '……………')),
    '{{DOWOD}}', coalesce(nullif(p_dane ->> 'nr_dowodu', ''), '……………')),
    '{{CENA}}', replace(to_char(p_cena, 'FM999999990.00'), '.', ',')),
    '{{DATA_OD}}', to_char(p_data_od, 'DD.MM.YYYY'));
$$;
revoke all on function public.umowa_wypelnij(text, jsonb, numeric, date, timestamptz) from public, anon, authenticated;

-- dane uczestnika do umowy (imię i nazwisko z profilu + dane do umowy)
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

-- 5. administrator przygotowuje umowę do podpisu
create or replace function public.umowa_przygotuj(p_klient_id bigint, p_rodzaj text, p_cena numeric, p_data_od date,
                                                  p_typ text default 'nowa', p_dni_na_podpis integer default 3)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wzor public.umowy_wzory;
  v_wynik public.umowy;
begin
  if not public.is_admin() then
    raise exception 'Umowę do podpisu przygotowuje administrator.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.klienci k where k.id = p_klient_id) then
    raise exception 'Nie znaleziono klubowicza.' using errcode = 'P0002';
  end if;
  if coalesce(p_typ, '') not in ('nowa', 'przedluzenie', 'zmiana') then
    raise exception 'Nieznany rodzaj umowy (nowa / przedłużenie / zmiana).' using errcode = '22023';
  end if;
  if coalesce(p_cena, 0) <= 0 then
    raise exception 'Umowa musi mieć cenę większą niż 0 zł.' using errcode = '22023';
  end if;
  if p_data_od is null then
    raise exception 'Podaj datę rozpoczęcia umowy.' using errcode = '22023';
  end if;
  select * into v_wzor from public.umowy_wzory w
   where w.rodzaj = p_rodzaj and w.aktywny order by w.wersja desc limit 1;
  if not found then
    raise exception 'Brak wzoru umowy dla tego rodzaju.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.umowy u where u.klient_id = p_klient_id and u.status = 'do_podpisu'
              and (u.podpisz_do is null or u.podpisz_do > now())) then
    raise exception 'Ten klubowicz ma już umowę czekającą na podpis – najpierw ją anuluj.' using errcode = '23505';
  end if;

  insert into public.umowy (klient_id, rodzaj, typ, wzor_id, cena_miesieczna, data_od, data_do, podpisz_do, utworzyl)
  values (p_klient_id, p_rodzaj, p_typ, v_wzor.id, round(p_cena, 2), p_data_od,
          (p_data_od + interval '12 months' - interval '1 day')::date,
          now() + make_interval(days => greatest(1, coalesce(p_dni_na_podpis, 3))),
          lower(coalesce(auth.jwt() ->> 'email', '')))
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_przygotuj(bigint, text, numeric, date, text, integer) from public, anon;
grant execute on function public.umowa_przygotuj(bigint, text, numeric, date, text, integer) to authenticated;

-- 6. podgląd treści (przed podpisem – z aktualnymi danymi; po podpisie – podpisana treść)
create or replace function public.umowa_podglad(p_umowa_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  u public.umowy;
  v_tresc text;
begin
  select * into u from public.umowy x where x.id = p_umowa_id;
  if not found or not (public.is_admin() or u.klient_id in (select public.moje_id_klienta())) then
    raise exception 'Nie znaleziono umowy.' using errcode = 'P0002';
  end if;
  if u.status = 'podpisana' then
    return u.tresc;
  end if;
  select w.tresc into v_tresc from public.umowy_wzory w where w.id = u.wzor_id;
  return public.umowa_wypelnij(v_tresc, public.umowa_dane_uczestnika(u.klient_id), u.cena_miesieczna, u.data_od, now());
end;
$$;
revoke all on function public.umowa_podglad(bigint) from public, anon;
grant execute on function public.umowa_podglad(bigint) to authenticated;

-- 7. podpis – tylko sam klubowicz
create or replace function public.umowa_podpisz(p_umowa_id bigint, p_zgoda_umowa boolean, p_zgoda_start boolean,
                                                p_oswiadczenie boolean, p_urzadzenie text default null)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  u public.umowy;
  v_tresc text;
  v_dane jsonb;
  v_teraz timestamptz := now();
  v_naglowki json;
  v_ip text;
  v_wynik public.umowy;
begin
  select * into u from public.umowy x where x.id = p_umowa_id for update;
  if not found or u.klient_id is null or not exists (select 1 from public.moje_id_klienta() m where m = u.klient_id) then
    raise exception 'Umowę podpisuje tylko sam klubowicz w swojej aplikacji.' using errcode = '42501';
  end if;
  if u.status <> 'do_podpisu' then
    raise exception 'Ta umowa nie czeka na podpis.' using errcode = '22023';
  end if;
  if u.podpisz_do is not null and u.podpisz_do < v_teraz then
    raise exception 'Czas na podpisanie tej umowy minął – skontaktuj się z klubem.' using errcode = '22023';
  end if;
  if not (coalesce(p_zgoda_umowa, false) and coalesce(p_zgoda_start, false) and coalesce(p_oswiadczenie, false)) then
    raise exception 'Zaznacz obie zgody i oświadczenie o prawdziwości danych.' using errcode = '22023';
  end if;
  v_dane := public.umowa_dane_uczestnika(u.klient_id);
  if coalesce(v_dane ->> 'pesel', '') = '' then
    raise exception 'Najpierw uzupełnij dane do umowy (PESEL, dowód osobisty, adres).' using errcode = '22023';
  end if;
  if coalesce(v_dane ->> 'imie', '') = '' or coalesce(v_dane ->> 'nazwisko', '') = '' then
    raise exception 'W profilu brakuje imienia lub nazwiska – skontaktuj się z klubem.' using errcode = '22023';
  end if;

  select w.tresc into v_tresc from public.umowy_wzory w where w.id = u.wzor_id;
  v_tresc := public.umowa_wypelnij(v_tresc, v_dane, u.cena_miesieczna, u.data_od, v_teraz);

  begin
    v_naglowki := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_naglowki := null;
  end;
  v_ip := nullif(trim(split_part(coalesce(v_naglowki ->> 'x-forwarded-for', v_naglowki ->> 'x-real-ip', ''), ',', 1)), '');

  update public.umowy x
     set status = 'podpisana',
         dane_uczestnika = v_dane,
         tresc = v_tresc,
         tresc_sha256 = encode(sha256(convert_to(v_tresc, 'UTF8')), 'hex'),
         zgoda_umowa = true,
         zgoda_start_przed_14_dni = true,
         oswiadczenie_dane_prawdziwe = true,
         podpisano_at = v_teraz,
         podpis_email = lower(coalesce(auth.jwt() ->> 'email', '')),
         podpis_ip = v_ip,
         podpis_urzadzenie = left(coalesce(nullif(v_naglowki ->> 'user-agent', ''), p_urzadzenie, ''), 400)
   where x.id = u.id
  returning * into v_wynik;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) to authenticated;

-- 8. anulowanie umowy czekającej na podpis – administrator
create or replace function public.umowa_anuluj(p_umowa_id bigint)
returns public.umowy
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wynik public.umowy;
begin
  if not public.is_admin() then
    raise exception 'Umowę anuluje administrator.' using errcode = '42501';
  end if;
  update public.umowy u
     set status = 'anulowana', anulowano_at = now(), anulowal = lower(coalesce(auth.jwt() ->> 'email', ''))
   where u.id = p_umowa_id and u.status = 'do_podpisu'
  returning * into v_wynik;
  if not found then
    raise exception 'Anulować można tylko umowę czekającą na podpis.' using errcode = '22023';
  end if;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_anuluj(bigint) from public, anon;
grant execute on function public.umowa_anuluj(bigint) to authenticated;
