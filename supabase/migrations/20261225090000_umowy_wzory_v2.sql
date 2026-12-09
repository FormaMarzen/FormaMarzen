-- Umowy: wersja 2 obu wzorów (poprawki właściciela z 09.12.2026) + prorata w treści umowy
--
-- * umowy_wzory: OPEN v2 i Ogólnorozwojowe v2 (tekst od właściciela, pola do wypełnienia jak w v1, literówki poprawione);
--   v1 przestają być aktywne – nowe umowy (zakup, przedłużenie, przygotowane przez admina) dostają v2.
--   Umowy już podpisane zostają bez zmian (mają zapisaną własną treść i skrót).
-- * Umowy czekające na podpis z wzorem v1 (status „do_podpisu”) przechodzą na v2 tego samego rodzaju –
--   nikt nie podpisze już starej wersji.
-- * Nowe pole {{PRORATA}}: „Za okres od DD.MM.RRRR do końca miesiąca Uczestnik płaci X zł (prorata).”;
--   gdy proraty nie ma – zdanie znika. {{DATA_OD}} = początek 12 miesięcy (przy zakupie: 1. dzień następnego miesiąca).
--   umowa_wypelnij_umowa(tresc, dane, umowa, kiedy) – liczy to z umowy i woła dotychczasową umowa_wypelnij.
-- * umowa_podglad i umowa_podpisz – bez zmian poza wypełnianiem treści (umowa_wypelnij_umowa).
-- Cofnięcie: supabase/rollback/20261225090000_umowy_wzory_v2.sql

-- 1. wypełnienie treści z danymi umowy (prorata i początek 12 miesięcy)
create or replace function public.umowa_wypelnij_umowa(p_tresc text, p_dane jsonb, p_u public.umowy, p_zawarta timestamptz)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_start date := p_u.data_od;
  v_od date;
  v_kwota numeric;
  v_zdanie text := '';
  v_tresc text := p_tresc;
begin
  if coalesce(p_u.szczegoly ->> 'zakup', '') = 'tak' then
    -- zakup w zakładce Karnet: prorata od dnia zakupu do końca miesiąca, 12 miesięcy od 1. dnia następnego
    v_kwota := coalesce((p_u.szczegoly ->> 'prorata_kwota')::numeric, 0);
    v_od := p_u.data_od;
    v_start := (date_trunc('month', p_u.data_od) + interval '1 month')::date;
  elsif jsonb_typeof(p_u.szczegoly -> 'plan') = 'object' then
    -- przedłużenie / nowa umowa: prorata po bonusie za zawieszenie (jeśli jest), 12 miesięcy od startu
    v_kwota := coalesce((p_u.szczegoly -> 'plan' ->> 'prorata_kwota')::numeric, 0);
    v_od := (p_u.szczegoly -> 'plan' ->> 'prorata_od')::date;
  end if;
  if coalesce(v_kwota, 0) > 0 and v_od is not null then
    v_zdanie := 'Za okres od ' || to_char(v_od, 'DD.MM.YYYY') || ' do końca miesiąca Uczestnik płaci '
             || replace(to_char(v_kwota, 'FM999999990.00'), '.', ',') || ' zł (prorata).';
  end if;
  if v_zdanie = '' then
    v_tresc := replace(replace(v_tresc, '{{PRORATA}}' || chr(10), ''), '{{PRORATA}}', '');
  else
    v_tresc := replace(v_tresc, '{{PRORATA}}', v_zdanie);
  end if;
  return public.umowa_wypelnij(v_tresc, p_dane, p_u.cena_miesieczna, v_start, p_zawarta);
end;
$$;
revoke all on function public.umowa_wypelnij_umowa(text, jsonb, public.umowy, timestamptz) from public, anon, authenticated;

-- 2. podgląd umowy (jak dotąd, wypełnianie z prorata)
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
  return public.umowa_wypelnij_umowa(v_tresc, public.umowa_dane_uczestnika(u.klient_id), u, now());
end;
$$;
revoke all on function public.umowa_podglad(bigint) from public, anon;
grant execute on function public.umowa_podglad(bigint) to authenticated;

-- 3. podpis umowy (jak dotąd, wypełnianie z prorata)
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
  v_tresc := public.umowa_wypelnij_umowa(v_tresc, v_dane, u, v_teraz);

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
  -- umowa przedłużenia (krok 3): zapis w karnecie i bonus za zawieszenie – razem z podpisem
  if v_wynik.szczegoly ? 'karnet_id' then
    perform public.umowa_przedluzenie_zastosuj(v_wynik);
  end if;
  return v_wynik;
end;
$$;
revoke all on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.umowa_podpisz(bigint, boolean, boolean, boolean, text) to authenticated;

-- 4. wzory v2
insert into public.umowy_wzory (rodzaj, wersja, tytul, tresc, aktywny) values
  ('open', 2, 'Umowa 12M – OPEN', $wzor$UMOWA O ŚWIADCZENIE USŁUG TRENINGOWYCH (TRENINGI GRUPOWE - OPEN)

Zawarta w dniu {{DATA_ZAWARCIA}} w ŚWINOUJŚCIU, pomiędzy:

SWEET HOUSE SP. Z O.O.
z siedzibą w Świnoujściu, ul. Grunwaldzka 88, 72-600,
NIP: 8551608003, zwaną dalej „Organizatorem”, reprezentowaną przez Macieja Kłaputa – członka zarządu,
a
{{UCZESTNIK}}, zamieszkałym pod adresem: {{ADRES}}, PESEL: {{PESEL}}, nr dowodu osobistego: {{DOWOD}}, zwanym dalej „Uczestnikiem”.

§ 1 PRZEDMIOT UMOWY

Organizator zobowiązuje się do prowadzenia na rzecz Uczestnika cyklicznych treningów grupowych w zakresie TRENINGÓW GRUPOWYCH według aktualnego grafiku znajdującego się na stronie www.forma-marzen.vercel.app/grafik-publiczny - lub w klubie u trenera.
Zajęcia odbywają się w klubie FORMA MARZEŃ w Świnoujściu przy ul. Grunwaldzkiej 88, 72-600 zgodnie z aktualnym grafikiem jak w pkt. 1 niniejszego paragrafu.
Uczestnik oświadcza, że nie posiada przeciwwskazań zdrowotnych do wykonywania ćwiczeń fizycznych objętych programem treningowym.
Regulamin na stronie/aplikacji Forma Marzeń jest integralną częścią niniejszej umowy - www.forma-marzen.vercel.app.
Uczestnikowi przysługuje usługa dodatkowa polegająca na analizie składu ciała oraz wyliczeniu zapotrzebowania kalorycznego raz na dwa miesiące. Niewykorzystane pomiary nie podlegają zwrotowi/wykonaniu w innym terminie.
Uczestnikowi przysługuje 30 dni w trakcie trwania umowy, w których może zawiesić karnet. Dni zawieszenia zostaną dodane po zakończeniu 12 miesięcy umowy. W przypadku wcześniejszego rozwiązania umowy dni zawieszenia przepadają.

§ 2 PŁATNOŚCI I KARNET ODNAWIALNY

Uczestnik zobowiązuje się do uiszczania opłaty abonamentowej w wysokości {{CENA}} PLN brutto miesięcznie.
Płatność realizowana jest w modelu cyklicznym (subskrypcyjnym).
Uczestnik wyraża zgodę na automatyczne obciążanie jego karty płatniczej / rachunku bankowego kwotą abonamentu w każdym miesiącu obowiązywania umowy w przypadku dostępności takiej funkcji w systemie rezerwacyjnym Forma Marzeń w dniu 1-go dnia każdego miesiąca.
W przypadku braku automatycznego rozliczania płatności uczestnik ma obowiązek opłacić subskrypcję do 3-go dnia miesiąca gotówką na treningu, w aplikacji Forma Marzeń, przelewem na rachunek bankowy mBank: 04 1140 2004 0000 3202 8431 1073 lub przy pomocy przelewu BLIK na numer telefonu: 453 229 407.
W przypadku braku możliwości pobrania środków, lub płatności za karnet do 3-go dnia miesiąca, Organizator ma prawo zawiesić Uczestnika w prawach do udziału w zajęciach do momentu uregulowania zaległości. Czas zawieszenia nie zwalnia uczestnika z pełnego uregulowania płatności zgodnie z umową oraz nie przysługuje prawo do zwrotu/odrobienia zajęć, które odbyły się w trakcie zawieszenia.
W przypadku opóźnienia w zapłacie należności, Uczestnik zapłaci odsetki ustawowe za każdy dzień opóźnienia.

§ 3 CZAS TRWANIA UMOWY I WARUNKI WYPOWIEDZENIA

Umowa zostaje zawarta na czas określony 12 pełnych miesięcy kalendarzowych od dnia {{DATA_OD}}.
{{PRORATA}}
Stronom przysługuje prawo do wcześniejszego rozwiązania umowy z zachowaniem 3-miesięcznego okresu wypowiedzenia.
Okres wypowiedzenia liczony jest od pierwszego dnia miesiąca następującego po miesiącu, w którym złożono wypowiedzenie.
Po upływie 12 miesięcy umowa zostaje zakończona.

§ 4 WAŻNE POWODY ROZWIĄZANIA UMOWY

Uczestnik ma prawo ubiegać się o wcześniejsze rozwiązanie umowy w przypadku wystąpienia nagłych, udokumentowanych przyczyn zdrowotnych (trwała niezdolność do ćwiczeń potwierdzona zaświadczeniem lekarskim od lekarza specjalisty) lub zmiany miejsca zamieszkania o więcej niż 50 km od miejsca treningów.
W przypadku braku zaświadczenia lekarskiego Uczestnik może rozwiązać umowę z jednomiesięcznym okresem wypowiedzenia liczonym na koniec miesiąca w którym Uczestnik powiadomił Organizatora. Wypowiedzenie następuje wyłącznie za zgodą Organizatora.
Organizator ma prawo rozwiązać umowę ze skutkiem natychmiastowym w przypadku rażącego naruszania przez Uczestnika regulaminu zajęć lub zasad bezpieczeństwa.
W przypadku zaistnienia ważnych powodów rozwiązania umowy, zastosowanie ma rozwiązanie z jednomiesięcznym okresem liczonym na koniec miesiąca w którym Uczestnik powiadomił Organizatora o takim powodzie.

§ 5 NIEOBECNOŚCI I ODWOŁYWANIE ZAJĘĆ

Niewykorzystane przez Uczestnika wejścia na treningi w danym miesiącu nie przechodzą na kolejne miesiące ani nie podlegają zwrotowi pieniężnemu.
Organizator zastrzega sobie prawo do odwołania zajęć w przypadku zdarzeń losowych lub zbyt małej liczby uczestników (zgodnie z limitami w aplikacji). W przypadku zdarzeń losowych Uczestnikowi przysługuje prawo do odrobienia zajęć w innym terminie. Uczestnik ma prawo tylko do odrabiania zajęć, na które był zapisany przed momentem odwołania. Treningi nie odbywają się w dni ustawowo wolne od pracy.

§ 6 OCHRONA WIZERUNKU I DANE OSOBOWE

Administratorem danych osobowych Uczestnika jest SWEET HOUSE SP. Z O.O. z siedzibą w Świnoujściu przy ul. Grunwaldzkiej 88, 72-600, NIP: 8551608003.
Dane osobowe Uczestnika przetwarzane są w celu: a) zawarcia i prawidłowej realizacji niniejszej Umowy (podstawa prawna: art. 6 ust. 1 lit. b RODO), b) realizacji obowiązków prawnych ciążących na Administratorze, w szczególności wystawiania faktur i prowadzenia sprawozdawczości księgowej (podstawa prawna: art. 6 ust. 1 lit. c RODO), c) ewentualnego ustalenia, dochodzenia lub obrony przed roszczeniami, co stanowi prawnie uzasadniony interes Administratora (podstawa prawna: art. 6 ust. 1 lit. f RODO).
Odbiorcami danych osobowych mogą być podmioty upoważnione na podstawie przepisów prawa oraz podmioty świadczące na rzecz Administratora usługi niezbędne do realizacji umowy, w tym: biuro księgowe, obsługa prawna oraz dostawcy systemów informatycznych do zarządzania treningami (w tym operator systemu Vercel i Supabase), a także operator płatności Autopay.
Dane osobowe będą przechowywane przez okres trwania Umowy, a po jej zakończeniu przez okres wymagany przepisami prawa podatkowego (5 lat liczonych od końca roku kalendarzowego) oraz przez okres przedawnienia ewentualnych roszczeń cywilnoprawnych.
Uczestnikowi przysługuje prawo do: żądania dostępu do swoich danych osobowych, ich sprostowania, usunięcia, ograniczenia przetwarzania, a także prawo do przenoszenia danych oraz wniesienia sprzeciwu wobec przetwarzania.
Uczestnik ma prawo wniesienia skargi do organu nadzorczego (Prezesa Urzędu Ochrony Danych Osobowych), jeżeli uzna, że przetwarzanie jego danych narusza przepisy RODO.
Podanie danych osobowych jest dobrowolne, jednakże odmowa ich podania uniemożliwi zawarcie i realizację niniejszej Umowy.

§ 7 REKLAMACJE

Uczestnik ma prawo składać reklamacje dotyczące usług drogą mailową na adres sweethouse.szczecin@gmail.com. Organizator rozpatrzy reklamację w terminie 14 dni.

§ 8 POSTANOWIENIA KOŃCOWE

W sprawach nieuregulowanych Umową mają zastosowanie odpowiednie przepisy powszechnie obowiązującego prawa, w szczególności przepisy Kodeksu cywilnego.
Strony będą dążyły do polubownego rozstrzygania wszelkich sporów powstałych w związku z wykonaniem Umowy, jednak w przypadku, gdy nie osiągną porozumienia, zaistniały spór będzie poddany rozstrzygnięciu przez sąd powszechny właściwy miejscowo dla siedziby Organizatora.
Zmiana Umowy wymaga formy dokumentowej (np. w aplikacji Forma Marzeń).
Uczestnik oświadcza, że zapoznał się z Regulaminem dostępnym w aplikacji Forma Marzeń i akceptuje jego treść.
Strony mają obowiązek wzajemnego informowania o wszelkich zmianach statusu prawnego swojej firmy, a także o wszczęciu postępowania upadłościowego, układowego i likwidacyjnego.
Umowa zostaje zawarta w formie elektronicznej w aplikacji Forma Marzeń. Uczestnik może pobrać ją w PDF.$wzor$, true),
  ('ogolnorozwojowe', 2, 'Umowa 12M – Ogólnorozwojowe, Tabata, Rozciąganie', $wzor$UMOWA O ŚWIADCZENIE USŁUG TRENINGOWYCH (TRENINGI GRUPOWE – OGÓLNOROZWOJOWE, ROZCIĄGANIE I TABATA)

Zawarta w dniu {{DATA_ZAWARCIA}} w ŚWINOUJŚCIU, pomiędzy:

SWEET HOUSE SP. Z O.O.
z siedzibą w Świnoujściu, ul. Grunwaldzka 88, 72-600,
NIP: 8551608003, zwaną dalej „Organizatorem”, reprezentowaną przez Macieja Kłaputa – członka zarządu,
a
{{UCZESTNIK}}, zamieszkałym pod adresem: {{ADRES}}, PESEL: {{PESEL}}, nr dowodu osobistego: {{DOWOD}}, zwanym dalej „Uczestnikiem”.

§ 1 PRZEDMIOT UMOWY

Organizator zobowiązuje się do prowadzenia na rzecz Uczestnika cyklicznych treningów grupowych w zakresie TRENINGÓW GRUPOWYCH według aktualnego grafiku znajdującego się na stronie www.forma-marzen.vercel.app/grafik-publiczny - lub w klubie u trenera.
Niniejsza umowa umożliwia uczestnictwo w poniższych treningach:
- Ogólnorozwojowe
- TABATA
- Rozciąganie
Zajęcia odbywają się w klubie FORMA MARZEŃ w Świnoujściu przy ul. Grunwaldzkiej 88, 72-600 zgodnie z aktualnym grafikiem jak w pkt. 1 niniejszego paragrafu.
Uczestnik oświadcza, że nie posiada przeciwwskazań zdrowotnych do wykonywania ćwiczeń fizycznych objętych programem treningowym.
Regulamin na stronie/aplikacji Forma Marzeń jest integralną częścią niniejszej umowy - www.forma-marzen.vercel.app.
Uczestnikowi przysługuje usługa dodatkowa polegająca na analizie składu ciała oraz wyliczeniu zapotrzebowania kalorycznego raz na dwa miesiące. Niewykorzystane pomiary nie podlegają zwrotowi/wykonaniu w innym terminie.
Uczestnikowi przysługuje 30 dni w trakcie trwania umowy, w których może zawiesić karnet. Dni zawieszenia zostaną dodane po zakończeniu 12 miesięcy umowy. W przypadku wcześniejszego rozwiązania umowy dni zawieszenia przepadają.

§ 2 PŁATNOŚCI I KARNET ODNAWIALNY

Uczestnik zobowiązuje się do uiszczania opłaty abonamentowej w wysokości {{CENA}} PLN brutto miesięcznie.
Płatność realizowana jest w modelu cyklicznym (subskrypcyjnym).
Uczestnik wyraża zgodę na automatyczne obciążanie jego karty płatniczej / rachunku bankowego kwotą abonamentu w każdym miesiącu obowiązywania umowy w przypadku dostępności takiej funkcji w systemie rezerwacyjnym Forma Marzeń w dniu 1-go dnia każdego miesiąca.
W przypadku braku automatycznego rozliczania płatności uczestnik ma obowiązek opłacić subskrypcję do 3-go dnia miesiąca gotówką na treningu, w aplikacji Forma Marzeń, przelewem na rachunek bankowy mBank: 04 1140 2004 0000 3202 8431 1073 lub przy pomocy przelewu BLIK na numer telefonu: 453 229 407.
W przypadku braku możliwości pobrania środków, lub płatności za karnet do 3-go dnia miesiąca, Organizator ma prawo zawiesić Uczestnika w prawach do udziału w zajęciach do momentu uregulowania zaległości. Czas zawieszenia nie zwalnia uczestnika z pełnego uregulowania płatności zgodnie z umową oraz nie przysługuje prawo do zwrotu/odrobienia zajęć, które odbyły się w trakcie zawieszenia.
W przypadku opóźnienia w zapłacie należności, Uczestnik zapłaci odsetki ustawowe za każdy dzień opóźnienia.

§ 3 CZAS TRWANIA UMOWY I WARUNKI WYPOWIEDZENIA

Umowa zostaje zawarta na czas określony 12 pełnych miesięcy kalendarzowych od dnia {{DATA_OD}}.
{{PRORATA}}
Stronom przysługuje prawo do wcześniejszego rozwiązania umowy z zachowaniem 3-miesięcznego okresu wypowiedzenia.
Okres wypowiedzenia liczony jest od pierwszego dnia miesiąca następującego po miesiącu, w którym złożono wypowiedzenie.
Po upływie 12 miesięcy umowa zostaje zakończona.

§ 4 WAŻNE POWODY ROZWIĄZANIA UMOWY

Uczestnik ma prawo ubiegać się o wcześniejsze rozwiązanie umowy w przypadku wystąpienia nagłych, udokumentowanych przyczyn zdrowotnych (trwała niezdolność do ćwiczeń potwierdzona zaświadczeniem lekarskim od lekarza specjalisty) lub zmiany miejsca zamieszkania o więcej niż 50 km od miejsca treningów.
W przypadku braku zaświadczenia lekarskiego Uczestnik może rozwiązać umowę z jednomiesięcznym okresem wypowiedzenia liczonym na koniec miesiąca w którym Uczestnik powiadomił Organizatora. Wypowiedzenie następuje wyłącznie za zgodą Organizatora.
Organizator ma prawo rozwiązać umowę ze skutkiem natychmiastowym w przypadku rażącego naruszania przez Uczestnika regulaminu zajęć lub zasad bezpieczeństwa.
W przypadku zaistnienia ważnych powodów rozwiązania umowy, zastosowanie ma rozwiązanie z jednomiesięcznym okresem liczonym na koniec miesiąca w którym Uczestnik powiadomił Organizatora o takim powodzie.

§ 5 NIEOBECNOŚCI I ODWOŁYWANIE ZAJĘĆ

Niewykorzystane przez Uczestnika wejścia na treningi w danym miesiącu nie przechodzą na kolejne miesiące ani nie podlegają zwrotowi pieniężnemu.
Organizator zastrzega sobie prawo do odwołania zajęć w przypadku zdarzeń losowych lub zbyt małej liczby uczestników zgodnie z limitami w aplikacji Forma Marzeń. W przypadku zdarzeń losowych Uczestnikowi przysługuje prawo do odrobienia zajęć w innym terminie. Uczestnik ma prawo tylko do odrabiania zajęć, na które był zapisany przed momentem odwołania. Treningi nie odbywają się w dni ustawowo wolne od pracy.

§ 6 OCHRONA WIZERUNKU I DANE OSOBOWE

Administratorem danych osobowych Uczestnika jest SWEET HOUSE SP. Z O.O. z siedzibą w Świnoujściu przy ul. Grunwaldzkiej 88, 72-600, NIP: 8551608003.
Dane osobowe Uczestnika przetwarzane są w celu: a) zawarcia i prawidłowej realizacji niniejszej Umowy (podstawa prawna: art. 6 ust. 1 lit. b RODO), b) realizacji obowiązków prawnych ciążących na Administratorze, w szczególności wystawiania faktur i prowadzenia sprawozdawczości księgowej (podstawa prawna: art. 6 ust. 1 lit. c RODO), c) ewentualnego ustalenia, dochodzenia lub obrony przed roszczeniami, co stanowi prawnie uzasadniony interes Administratora (podstawa prawna: art. 6 ust. 1 lit. f RODO).
Odbiorcami danych osobowych mogą być podmioty upoważnione na podstawie przepisów prawa oraz podmioty świadczące na rzecz Administratora usługi niezbędne do realizacji umowy, w tym: biuro księgowe, obsługa prawna oraz dostawcy systemów informatycznych do zarządzania treningami (w tym operator systemu Vercel i Supabase), a także operator płatności Autopay.
Dane osobowe będą przechowywane przez okres trwania Umowy, a po jej zakończeniu przez okres wymagany przepisami prawa podatkowego (5 lat liczonych od końca roku kalendarzowego) oraz przez okres przedawnienia ewentualnych roszczeń cywilnoprawnych.
Uczestnikowi przysługuje prawo do: żądania dostępu do swoich danych osobowych, ich sprostowania, usunięcia, ograniczenia przetwarzania, a także prawo do przenoszenia danych oraz wniesienia sprzeciwu wobec przetwarzania.
Uczestnik ma prawo wniesienia skargi do organu nadzorczego (Prezesa Urzędu Ochrony Danych Osobowych), jeżeli uzna, że przetwarzanie jego danych narusza przepisy RODO.
Podanie danych osobowych jest dobrowolne, jednakże odmowa ich podania uniemożliwi zawarcie i realizację niniejszej Umowy.

§ 7 REKLAMACJE

Uczestnik ma prawo składać reklamacje dotyczące usług drogą mailową na adres sweethouse.szczecin@gmail.com. Organizator rozpatrzy reklamację w terminie 14 dni.

§ 8 POSTANOWIENIA KOŃCOWE

W sprawach nieuregulowanych Umową mają zastosowanie odpowiednie przepisy powszechnie obowiązującego prawa, w szczególności przepisy Kodeksu cywilnego.
Strony będą dążyły do polubownego rozstrzygania wszelkich sporów powstałych w związku z wykonaniem Umowy, jednak w przypadku, gdy nie osiągną porozumienia, zaistniały spór będzie poddany rozstrzygnięciu przez sąd powszechny właściwy miejscowo dla siedziby Organizatora.
Zmiana Umowy wymaga formy dokumentowej (np. w aplikacji Forma Marzeń).
Uczestnik oświadcza, że zapoznał się z Regulaminem w aplikacji Forma Marzeń i akceptuje jego treść.
Strony mają obowiązek wzajemnego informowania o wszelkich zmianach statusu prawnego swojej firmy, a także o wszczęciu postępowania upadłościowego, układowego i likwidacyjnego.
Umowa zostaje zawarta w formie elektronicznej w aplikacji Forma Marzeń. Uczestnik może pobrać ją w PDF.$wzor$, true)
on conflict (rodzaj, wersja) do update set tytul = excluded.tytul, tresc = excluded.tresc, aktywny = true;
update public.umowy_wzory set aktywny = false where wersja < 2;

-- 5. umowy czekające na podpis ze starym wzorem – nowa wersja tego samego rodzaju
update public.umowy u
   set wzor_id = w2.id
  from public.umowy_wzory w1, public.umowy_wzory w2
 where u.status = 'do_podpisu' and w1.id = u.wzor_id and w1.wersja < 2
   and w2.rodzaj = u.rodzaj and w2.wersja = 2;
