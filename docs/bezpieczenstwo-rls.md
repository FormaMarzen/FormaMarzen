# Zabezpieczenie bazy danych (RLS) – zasady i plan

Ten dokument opisuje, **kto w aplikacji może widzieć i zmieniać jakie dane**, oraz plan włączania zabezpieczeń
na poziomie bazy danych (Row Level Security w Supabase). Decyzje w sekcji „Zasady” podjął właściciel klubu.

## Role

| Rola | Jak rozpoznawana |
|---|---|
| **Administrator** | Konto `maciejklaput@gmail.com` (konto główne) oraz `maciejklaput@icloud.com` (profil klubowicza właściciela, połączony z kontem głównym). Lista w `src/lib/admin.ts`. |
| **Trener** | Adres e-mail konta jest w tabeli `trenerzy` (kolumna `email`). |
| **Klubowicz** | Każde inne zalogowane konto; jego profil to wiersz w `klienci`, gdzie `"E-mail"` = e-mail konta. |
| **Gość (bez logowania)** | Strony: `/login`, `/rejestracja*`, `/grafik-publiczny`, `/update-password`. |

## Zasady (decyzje właściciela, 01.12.2026)

- **Trener** widzi **uczestników swoich zajęć**: imię, nazwisko, zdjęcie – żeby sprawdzać obecność.
  Trener **nie** widzi analiz formy, badań krwi, karnetów ani płatności klubowiczów.
  - **„Swoje zajęcia”** = zajęcia, przy których w grafiku jest wpisany ten trener, **z uwzględnieniem ręcznych zmian
    administratora** (np. zastępstwo na konkretny dzień w `nadpisania_zajec` albo zmiana trenera na stałe w `grafik_zajec`).
    Po takiej zmianie nowy trener od razu widzi uczestników i może sprawdzać obecność.
  - Trener łączony jest z zajęciami po imieniu i nazwisku z `trenerzy.imie_nazwisko` (tak jak dziś działają przypomnienia
    „5 minut przed treningiem”). Stan obecny (przed RLS): każdy trener może zaznaczać obecność na wszystkich zajęciach.
- **Klubowicz** widzi **listę uczestników zajęć** (imię, nazwisko, zdjęcie) – jak dotychczas.
  Poza tym widzi wyłącznie **swoje** dane: profil, karnety, portfel, płatności, zapisy, wyniki, pomiary, badania.
- **Czat i ranking**: imię, nazwisko, zdjęcie innych klubowiczów są widoczne (potrzebne do działania).
- **Administrator** widzi i zmienia wszystko.
- **Pieniądze** (`transakcje`, `autopay_transakcje`, portfel): klubowicz tylko **czyta swoje**; zapisuje wyłącznie serwer.
- **Konto właściciela**: zachowujemy obecne działanie – konto główne = administrator połączony z profilem klubowicza.

## Zasady wdrażania (każdy krok)

1. Zmiana najpierw na **testowej kopii** bazy (`FormaMarzen - TEST`) i w kodzie na osobnej gałęzi.
2. **Robot** (`tests/robot/`) sprawdza wszystkie trzy role – wersja obecna kontra po zmianie. Wymagane: 0 punktów „gorzej”.
3. Właściciel zatwierdza Pull Request; zmiana w bazie produkcyjnej w spokojnej porze.
4. Dla każdej zmiany w bazie gotowe polecenie cofnięcia (np. `alter table … disable row level security;`).

## Plan

1. **Przygotowanie** – spis dostępu do tabel (poniżej), rozbudowa robota o kolejne czynności każdej roli.
2. **Operacje na cudzych danych przenieść na serwer** (API z kluczem serwisowym), m.in.:
   - przesunięcie osoby z listy rezerwowej po wypisie innego klubowicza,
   - rejestracja nowego klubowicza (strony `/rejestracja*` zapisują dziś do `klienci`, `transakcje`, `referrals` bez logowania),
   - obecności zaznaczane przez trenera.
   Wymaga zmiennej `SUPABASE_SERVICE_ROLE_KEY` w Vercelu.
3. **RLS tabela po tabeli**, od najmniej ryzykownych:
   1. ustawienia klubu (karnety, rodzaje zajęć, grafik, zasady zapisów) – odczyt dla wszystkich, zapis tylko administrator,
   2. dane zdrowotne (`klub_badania_krwi`, `analiza_formy`, `klub_wlasne_badania`),
   3. pieniądze (`transakcje`, `autopay_transakcje`, `kody_rabatowe_uzycia`),
   4. `klienci`, `zapisy_zajec` i pozostałe.

## Spis: kto czyta i zapisuje którą tabelę

Wygenerowane automatycznie (`python3 tests/robot/spis-tabel.py`). „admin” = strony administratora,
„serwer” = API aplikacji, „wspólna” = strony dostępne dla klubowiczów/trenerów (część także dla gości).

Tabele używane przez strony **bez logowania**: `ambassador_settings`, `ambassador_tiers`, `club_booking_rules`,
`czat_wiadomosci`, `grafik_zajec`, `historia_powiadomien`, `karnety`, `katalog_karnetow`, `klienci`, `nadpisania_zajec`,
`push_subscriptions`, `referrals`, `regulation_acceptances`, `regulations`, `rodzaje_zajec`, `transakcje`,
`wydarzenia_kilkudniowe`, `zajecia_jednorazowe`, `zapisy_zajec`.

| Tabela | Odczyt | Zapis (insert/update/upsert/delete) |
|---|---|---|
| `aktualne_promocje` | /promocje (wspólna) | /promocje (wspólna) |
| `ambassador_settings` | /ustawienia/program-ambasador (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/ambasador (wspólna)<br>/karnet (wspólna)<br>/rejestracja-karnet (wspólna) | /ustawienia/program-ambasador (admin) |
| `ambassador_tiers` | /ustawienia/program-ambasador (admin)<br>/ambasador (wspólna)<br>/karnet (wspólna)<br>/rejestracja-karnet (wspólna) | /ustawienia/program-ambasador (admin) |
| `analiza_formy` | /analiza-formy (wspólna) | /analiza-formy (wspólna) |
| `automatyczne_zapisy` | — | /raporty/automatyczne-zapisy (admin)<br>/raporty/klienci (admin) |
| `autopay_transakcje` | /api/autopay/webhook/route.ts (serwer)<br>/portfel (wspólna) | /api/autopay/init/route.ts (serwer)<br>/api/autopay/webhook/route.ts (serwer) |
| `avatars` | /wyzwania (wspólna) | — |
| `badania` | /analiza-formy (wspólna) | — |
| `baza_odzywianie` | /baza-wiedzy (wspólna)<br>/layout.tsx (wspólna) | — |
| `baza_przepisow` | /baza-wiedzy (wspólna)<br>/layout.tsx (wspólna) | /baza-wiedzy (wspólna) |
| `baza_sport` | /baza-wiedzy (wspólna)<br>/layout.tsx (wspólna) | — |
| `booking_logs` | /ustawienia/zasady-zapisow (admin)<br>/ (wspólna) | /raporty/klienci (admin)<br>/ustawienia/zasady-zapisow (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/ (wspólna)<br>/moje-zapisy (wspólna)<br>/portfel (wspólna) |
| `club_booking_rules` | /raporty/automatyczne-zapisy (admin)<br>/ustawienia/karnety (admin)<br>/ustawienia/rodzaje-zajec (admin)<br>/ustawienia/zasady-zapisow (admin)<br>/ (wspólna)<br>/grafik-publiczny (wspólna)<br>/karnet (wspólna)<br>/layout.tsx (wspólna)<br>/moje-zapisy (wspólna)<br>/twoj-bonus (wspólna) | /ustawienia/karnety (admin)<br>/ustawienia/rodzaje-zajec (admin)<br>/ustawienia/zasady-zapisow (admin)<br>/karnet (wspólna)<br>/twoj-bonus (wspólna) |
| `cwiczenia_slownik` | /moje-wyniki (wspólna) | /moje-wyniki (wspólna) |
| `czat` | — | /analiza-formy (wspólna)<br>/layout.tsx (wspólna) |
| `czat_grupy` | /components/ClubChat.tsx (wspólna) | components/ClubChat.tsx (wspólna) |
| `czat_wiadomosci` | /wydarzenia (wspólna)<br>/components/ClubChat.tsx (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/ (wspólna)<br>/analiza-formy (wspólna)<br>/baza-wiedzy (wspólna)<br>/karnet (wspólna)<br>/layout.tsx (wspólna)<br>/odziez (wspólna)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna)<br>/wydarzenia (wspólna)<br>/wyzwania (wspólna)<br>components/ClubChat.tsx (wspólna) |
| `grafik_zajec` | /raporty/kalendarz (admin)<br>/raporty/klienci (admin)<br>/raporty/trenerzy (admin)<br>/ustawienia/zajecia (admin)<br>/api/calendar/route.ts (serwer)<br>/grafik-publiczny (wspólna)<br>/rejestracja (wspólna) | /ustawienia/zajecia (admin) |
| `historia_powiadomien` | /komunikacja/historia-powiadomien (admin) | /api/autopay/webhook/route.ts (serwer)<br>/api/push/send/route.ts (serwer)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna) |
| `indywidualne_limity_zapisow` | /ustawienia/zasady-zapisow (admin) | /ustawienia/zasady-zapisow (admin) |
| `karnety` | /komunikacja/ogloszenia (admin)<br>/ustawienia/karnety (admin)<br>/ustawienia/kody-rabatowe (admin)<br>/ustawienia/zasady-zapisow (admin)<br>/layout.tsx (wspólna)<br>/rejestracja-karnet (wspólna)<br>/twoj-bonus (wspólna) | /ustawienia/karnety (admin)<br>/karnet (wspólna)<br>/twoj-bonus (wspólna) |
| `katalog_karnetow` | /grafik-publiczny (wspólna)<br>/layout.tsx (wspólna)<br>/oferta-karnetow (wspólna)<br>/twoj-bonus (wspólna) | /oferta-karnetow (wspólna)<br>/twoj-bonus (wspólna) |
| `klienci` | /komunikacja/ogloszenia (admin)<br>/raporty/aktywnosc (admin)<br>/raporty/centrum (admin)<br>/raporty/klienci (admin)<br>/raporty/transakcje (admin)<br>/raporty/trenerzy (admin)<br>/ustawienia/karnety (admin)<br>/ustawienia/platnosci-online (admin)<br>/ustawienia/program-ambasador (admin)<br>/ustawienia/zasady-zapisow (admin)<br>/ustawienia/zespol (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/api/calendar/route.ts (serwer)<br>/api/push/send/route.ts (serwer)<br>/ (wspólna)<br>/ambasador (wspólna)<br>/analiza-formy (wspólna)<br>/baza-wiedzy (wspólna)<br>/karnet (wspólna)<br>/layout.tsx (wspólna)<br>/moje-wyniki (wspólna)<br>/moje-zapisy (wspólna)<br>/odziez (wspólna)<br>/portfel (wspólna)<br>/regulamin (wspólna)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna)<br>/sklep (wspólna)<br>/twoj-bonus (wspólna)<br>/wydarzenia (wspólna)<br>/wyzwania (wspólna)<br>/components/ClubChat.tsx (wspólna) | /raporty/automatyczne-zapisy (admin)<br>/raporty/klienci (admin)<br>/ustawienia/karnety (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/api/push/send/route.ts (serwer)<br>/ (wspólna)<br>/analiza-formy (wspólna)<br>/karnet (wspólna)<br>/layout.tsx (wspólna)<br>/moje-zapisy (wspólna)<br>/odziez (wspólna)<br>/portfel (wspólna)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna)<br>/sklep (wspólna)<br>components/ClubChat.tsx (wspólna) |
| `klub_badania_krwi` | /analiza-formy (wspólna)<br>/layout.tsx (wspólna) | /analiza-formy (wspólna) |
| `klub_dyscypliny` | — | /wyzwania (wspólna) |
| `klub_odznaki_definicje` | — | /wyzwania (wspólna) |
| `klub_odznaki_klubowicze` | /wyzwania (wspólna) | /wyzwania (wspólna) |
| `klub_redukcja_edycje` | /analiza-formy (wspólna)<br>/layout.tsx (wspólna) | /analiza-formy (wspólna) |
| `klub_redukcja_nagrody` | /analiza-formy (wspólna) | /analiza-formy (wspólna) |
| `klub_redukcja_pomiary` | /analiza-formy (wspólna) | /analiza-formy (wspólna) |
| `klub_redukcja_uczestnicy` | /analiza-formy (wspólna)<br>/layout.tsx (wspólna)<br>/wyzwania (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/analiza-formy (wspólna) |
| `klub_wlasne_badania` | /analiza-formy (wspólna) | /analiza-formy (wspólna) |
| `klub_wyzwania` | /layout.tsx (wspólna)<br>/wyzwania (wspólna) | /wyzwania (wspólna) |
| `klubowicze` | /ustawienia/zasady-zapisow (admin) | — |
| `kody_rabatowe` | /ustawienia/kody-rabatowe (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/karnet (wspólna) | /ustawienia/kody-rabatowe (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/karnet (wspólna) |
| `kody_rabatowe_uzycia` | /karnet (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/karnet (wspólna) |
| `nadpisania_zajec` | /raporty/klienci (admin)<br>/raporty/trenerzy (admin)<br>/api/calendar/route.ts (serwer)<br>/grafik-publiczny (wspólna) | / (wspólna) |
| `oceny_przepisow` | /baza-wiedzy (wspólna) | /baza-wiedzy (wspólna) |
| `odliczanie_wydarzen` | / (wspólna) | / (wspólna) |
| `odziez_kampanie` | /api/autopay/webhook/route.ts (serwer)<br>/layout.tsx (wspólna)<br>/odziez (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/odziez (wspólna) |
| `odziez_wyswietlenia` | /layout.tsx (wspólna)<br>/odziez (wspólna) | /odziez (wspólna) |
| `odziez_zamowienia` | /api/autopay/webhook/route.ts (serwer)<br>/layout.tsx (wspólna)<br>/odziez (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/odziez (wspólna) |
| `ogloszenia` | /komunikacja/ogloszenia (admin) | /komunikacja/ogloszenia (admin) |
| `order_items` | /api/autopay/webhook/route.ts (serwer) | /sklep (wspólna) |
| `orders` | /api/autopay/webhook/route.ts (serwer)<br>/layout.tsx (wspólna)<br>/sklep (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/layout.tsx (wspólna)<br>/sklep (wspólna) |
| `powiadomienia` | — | /analiza-formy (wspólna)<br>/baza-wiedzy (wspólna)<br>/layout.tsx (wspólna) |
| `products` | /api/autopay/webhook/route.ts (serwer)<br>/sklep (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/sklep (wspólna) |
| `push_subscriptions` | /komunikacja/historia-powiadomien (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/api/push/send/route.ts (serwer)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna)<br>/components/ClubChat.tsx (wspólna) | /komunikacja/historia-powiadomien (admin)<br>/api/push/send/route.ts (serwer) |
| `referrals` | /ustawienia/program-ambasador (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/ambasador (wspólna)<br>/karnet (wspólna)<br>/rejestracja-karnet (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/karnet (wspólna)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna) |
| `regulation_acceptances` | /regulamin (wspólna)<br>/components/AuthGuard.tsx (wspólna) | /regulamin (wspólna)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna)<br>components/AuthGuard.tsx (wspólna) |
| `regulations` | /regulamin (wspólna)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna)<br>/components/AuthGuard.tsx (wspólna) | /regulamin (wspólna) |
| `rodzaje_zajec` | /ustawienia/karnety (admin)<br>/ustawienia/zajecia (admin)<br>/ustawienia/zasady-zapisow (admin)<br>/grafik-publiczny (wspólna) | /ustawienia/rodzaje-zajec (admin) |
| `rpc:fn_przelicz_wynik_redukcji` | src/app/analiza-formy/page.tsx (wspólna) | — |
| `sugestie_suplementow` | /baza-wiedzy (wspólna)<br>/layout.tsx (wspólna) | /baza-wiedzy (wspólna) |
| `suplementy` | /baza-wiedzy (wspólna)<br>/layout.tsx (wspólna) | — |
| `transakcje` | /raporty/automatyczne-zapisy (admin)<br>/raporty/centrum (admin)<br>/raporty/klienci (admin)<br>/raporty/transakcje (admin)<br>/raporty/zajecia-i-zapisy (admin)<br>/ustawienia/platnosci-online (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/ (wspólna)<br>/karnet (wspólna)<br>/portfel (wspólna)<br>/twoj-bonus (wspólna) | /raporty/automatyczne-zapisy (admin)<br>/raporty/klienci (admin)<br>/ustawienia/karnety (admin)<br>/ustawienia/platnosci-online (admin)<br>/api/autopay/webhook/route.ts (serwer)<br>/ (wspólna)<br>/karnet (wspólna)<br>/layout.tsx (wspólna)<br>/moje-zapisy (wspólna)<br>/odziez (wspólna)<br>/portfel (wspólna)<br>/rejestracja (wspólna)<br>/rejestracja-karnet (wspólna)<br>/rejestracja-ogolna (wspólna)<br>/sklep (wspólna) |
| `trenerzy` | /raporty/kalendarz (admin)<br>/raporty/trenerzy (admin)<br>/ustawienia/karnety (admin)<br>/ustawienia/zajecia (admin)<br>/ustawienia/zespol (admin)<br>/analiza-formy (wspólna)<br>/layout.tsx (wspólna)<br>/twoj-bonus (wspólna) | /raporty/klienci (admin)<br>/raporty/trenerzy (admin)<br>/ustawienia/zespol (admin)<br>/layout.tsx (wspólna) |
| `wydarzenia` | /api/autopay/webhook/route.ts (serwer)<br>/layout.tsx (wspólna)<br>/wydarzenia (wspólna) | /api/autopay/webhook/route.ts (serwer)<br>/wydarzenia (wspólna) |
| `wydarzenia_kilkudniowe` | /grafik-publiczny (wspólna) | / (wspólna) |
| `wydarzenia_progi_cenowe` | /wydarzenia (wspólna) | /wydarzenia (wspólna) |
| `wyniki_klubowiczow` | /moje-wyniki (wspólna) | /moje-wyniki (wspólna) |
| `zajecia_jednorazowe` | /raporty/kalendarz (admin)<br>/raporty/klienci (admin)<br>/raporty/trenerzy (admin)<br>/ustawienia/zajecia (admin)<br>/api/calendar/route.ts (serwer)<br>/grafik-publiczny (wspólna)<br>/rejestracja (wspólna) | /ustawienia/zajecia (admin)<br>/ (wspólna) |
| `zapisy_zajec` | /raporty/aktywnosc (admin)<br>/raporty/automatyczne-zapisy (admin)<br>/raporty/klienci (admin)<br>/raporty/trenerzy (admin)<br>/ustawienia/karnety (admin)<br>/api/calendar/route.ts (serwer)<br>/ (wspólna)<br>/grafik-publiczny (wspólna)<br>/karnet (wspólna)<br>/moje-zapisy (wspólna)<br>/rejestracja (wspólna)<br>/wyzwania (wspólna) | /raporty/automatyczne-zapisy (admin)<br>/raporty/klienci (admin)<br>/ustawienia/karnety (admin)<br>/ (wspólna)<br>/karnet (wspólna)<br>/moje-zapisy (wspólna)<br>/rejestracja (wspólna) |

<!-- tabel: 63 -->

## Stan prac (01.12.2026, koniec dnia)

**Zrobione:**
- RLS etap A (produkcja): `ogloszenia`, `grafik_zajec`, `zajecia_jednorazowe`, `rodzaje_zajec`, `wydarzenia_kilkudniowe`, `club_booking_rules` – zapis tylko administrator.
- Automaty grafiku na serwerze – etap 1 (obserwacja): `/api/automaty` co 5 min (pg_cron `automaty-grafiku`), decyzje w `automaty_decyzje`.
- Weryfikacja podpisu Autopay w trybie obserwacji (`AUTOPAY_ITN_ENFORCE = false`, wynik w `autopay_transakcje.gateway_response.itn_weryfikacja`).
- Naprawione błędy w tle: bonus (`bonus_verified_tiers`), Portfel, Regulamin, Wyzwania, kalendarz ICS (`ustawienia_kalendarza`), usuwanie wygasłych powiadomień.

**02.12.2026 – historia karnetów:** tabela `karnety_historia_zmiany` (dziennik zmian karnetów) wypełniana wyzwalaczem `karnety_historia_zmiany_trg` na `klienci."karnetyKlubowicza"` (dodanie / zmiana ważności, raty, zawieszenia, blokady / usunięcie, z autorem zmiany). RLS: odczyt tylko administrator, brak zapisu z aplikacji (zapisuje wyłącznie wyzwalacz). Błąd wyzwalacza nigdy nie blokuje zmiany karnetu. Zakładka „🎟️ Historia karnetów” w profilu klienta (`src/components/HistoriaKarnetow.tsx`, logika `src/lib/historiaKarnetow.ts`) – okresy sprzed uruchomienia dziennika odtwarzane z płatności Autopay i historii w karnetach.

**02.12.2026 – RLS etap B:** `karnety`, `katalog_karnetow`, `ambassador_settings`, `ambassador_tiers`, `klub_redukcja_nagrody`, `trenerzy` – odczyt wszyscy, zapis tylko administrator (trener może zmienić swój wiersz w `trenerzy` – telefon z profilu). Pominięte, bo zapisuje je obsługa płatności Autopay kluczem publicznym (serwer NIE używa klucza service role – sprawdzone w dzienniku zapytań: `sb_publishable_…`): `odziez_kampanie`, `products`, `wydarzenia`, `czat_wiadomosci`; oraz `klub_redukcja_edycje` (automatyczna zmiana statusu w przeglądarkach). Te tabele wymagają najpierw przeniesienia zapisów na serwer z kluczem service role (zmienna w Vercel).

**02.12.2026 – rejestracja przez funkcje w bazie (punkt B):** strony `/rejestracja`, `/rejestracja-karnet`, `/rejestracja-ogolna` nie czytają już tabeli `klienci` jako gość: sprawdzenie e-maila – `czy_konto_istnieje(e-mail)`, kod polecający – `znajdz_ambasadora(kod)` (tylko id, imię, nazwisko, kod), rabat ambasadora – `nagrodz_ambasadora(id)` (tylko dla rzeczywiście poleconego klubowicza; ta sama logika 10/25/35/50%). Pozostałe zapisy przy rejestracji robi już zalogowany nowy klubowicz (rejestracja bez e-maila potwierdzającego daje od razu sesję) – przy RLS na `klienci`/`transakcje`/`referrals`/`zapisy_zajec` wystarczą zasady „swój wiersz”. Do zrobienia przy RLS `klienci`: `/karnet` – obsługa polecenia przy pierwszym zakupie (zapis do `referrals`, odczyt profilu ambasadora).

**02.12.2026 – dane zdrowotne:** `analiza_formy`, `klub_badania_krwi`, `klub_wlasne_badania` – administrator wszystko, klubowicz i trener tylko swoje wpisy (numer klubowicza albo e-mail; funkcje `moje_id_klienta()`, `czy_moj_wpis()`), gość nic. Decyzja właściciela 02.12: trener w „Analizie formy” widzi tylko swoje dane (jak klubowicz). Strona `/analiza-formy` pobiera pełne profile klubowiczów tylko dla administratora (pozostali – imię, nazwisko, zdjęcie do rankingu redukcji).

**02.12.2026 – zakładka HYROX (etap 1):** tabele `hyrox_zawodnicy`, `hyrox_plany`, `hyrox_samopoczucie`, `hyrox_dane_dzienne`, `hyrox_profil`, `hyrox_aktywnosci` – administrator wszystko, zawodnik tylko swoje (po nadaniu dostępu, funkcje `czy_moj_hyrox()`, `czy_moj_hyrox_plik()`), trenerzy i goście nic; prywatny magazyn plików `hyrox-plany` (folder = numer klubowicza). Klucz serwera `SUPABASE_SERVICE_ROLE_KEY` dodany w Vercelu 02.12 (sprawdzenie: `/api/status-serwera`). Etap 2: pobieranie z Garmina (zawodnicy: sobota 20:00; właściciel: codziennie 7:30 i 21:00 + ręcznie), łącznik dla trenera AI.

**03.12.2026 – RLS punkt D, grupa 1:** `aktualne_promocje`, `cwiczenia_slownik` – odczyt wszyscy, zapis tylko administrator.
Stare, puste tabele, których aplikacja nie używa (`clothing_campaigns`, `clothing_orders`, `clothing_user_views`,
`produkty_spozywcze`) – RLS bez zasad, czyli dostęp tylko dla serwera. Kolejne grupy punktu D (po jednej na PR):
przepisy i oceny (`baza_przepisow`, `oceny_przepisow`), powiadomienia (`powiadomienia`, `historia_powiadomien`,
`push_subscriptions`), wyzwanie redukcji (`klub_redukcja_*`), odzież i sklep (`odziez_*`, `orders`, `order_items`),
rabaty i polecenia (`kody_rabatowe*`, `referrals`), grafik (`nadpisania_zajec`, `automatyczne_zapisy`),
na końcu `klienci`, `zapisy_zajec`, `transakcje`, `autopay_transakcje`.

**03.12.2026 – zakładki schowane:** „Wyniki klubowiczów / Moje wyniki” i „Wyzwania i Odznaki” (`src/lib/funkcjeKlubu.ts`);
naliczanie odznak wyłączone (wyzwalacze `trg_auto_pierwszy_krok`, `trg_sprawdz_odznaki_zapisy`, `trg_sprawdz_odznaki_wyzwanie`).

**03.12.2026 – RLS punkt D, grupa 2:** `baza_przepisow` – odczyt wszyscy, dodanie tylko jako autor (własny e-mail),
zmiana autor albo administrator, usunięcie administrator; „Zgłoś błąd” przez funkcję `zglos_blad_przepisu(id)` (każdy zalogowany).
`oceny_przepisow` – odczyt wszyscy, dodanie / zmiana tylko własnej oceny, usunięcie administrator.
Robot: `ONLY_API=1` – szybki przebieg samych sprawdzeń bazy (bez przeglądarki).

**03.12.2026 – RLS punkt D, grupa 3:** `push_subscriptions` (urządzenia administratora) i `historia_powiadomien` – tylko
administrator i serwer; `powiadomienia` – zalogowany może dodać, czyta tylko administrator. Strony rejestracji i czat nie
czytają już urządzeń administratorów – wysyłają `sendToAdmins`, a serwer (`/api/push/send`, klucz service role) sam je wyszukuje
i zapisuje historię (`src/lib/powiadomAdministratorow.ts`).

**03.12.2026 – RLS punkt D, grupa 4 (wyzwanie redukcji):** `klub_redukcja_edycje` – odczyt wszyscy, zapis administrator;
automatyczny status (zapisy → aktywne, aktywne → zakończone dzień po końcu) przez funkcję `redukcja_aktualizuj_statusy()`.
`klub_redukcja_uczestnicy` – odczyt zalogowani, zapis do wyzwania tylko siebie, zmiana tylko swojego wiersza, usunięcie
administrator; wyzwalacz `trg_redukcja_uczestnicy_ochrona` nie pozwala klubowiczowi zmienić „opłacone” (poza płatnością
z portfela), punktów ani „brak pomiaru końcowego”. `klub_redukcja_pomiary` – odczyt: swoje, administrator, uczestnik tej samej
edycji u osób z „pokaż pomiary”; zapis administrator. Ranking i podium biorą punkty z funkcji `redukcja_wyniki(edycja)` (bez wagi).
Do zrobienia w grupie „klienci”: płatność wpisowego z portfela przenieść na serwer (dziś portfel pobiera przeglądarka).

**03.12.2026 – RLS punkt D, grupa 5 (odzież i sklep):** `odziez_kampanie` – odczyt wszyscy, zapis administrator; automaty
kampanii (minimum osiągnięte → 7 dni, potem „w realizacji”) i licznik opłaconych przez funkcję `odziez_automaty(kampania)`;
odwołanie ze zwrotem do portfeli – tylko w przeglądarce administratora. `odziez_zamowienia`, `odziez_wyswietlenia` – odczyt
i dodanie swoich, reszta administrator. `orders`, `order_items` – odczyt i dodanie swoich (e-mail konta), zmiana administrator.
Wyzwalacze `trg_odziez_zamowienia_ochrona`, `trg_orders_ochrona`: „opłacone” od razu tylko przy płatności portfelem.
`products` – odczyt aktywnych wszyscy, zapis administrator (wcześniej zasada pozwalała każdemu zmieniać produkty);
stan magazynu po zakupie portfelem zdejmuje funkcja `sklep_zdejmij_ze_stanu(zamówienie, rozmiary)` – raz na zamówienie
(kolumna `orders.stan_zdjety_at`). Do zrobienia w grupie „klienci”: płatności portfelem (odzież, sklep) przenieść na serwer.

**03.12.2026 – RLS punkt D, grupa 6 (kody rabatowe i polecenia):** `kody_rabatowe` – tylko administrator (wcześniej każdy, nawet
niezalogowany, widział wszystkie kody i mógł zmienić ich wartość); klubowicz sprawdza wpisany kod funkcją
`sprawdz_kod_rabatowy(kod)`, użycie zapisuje `uzyj_kodu_rabatowego(...)`. `kody_rabatowe_uzycia` – odczyt swoje, zapis administrator
i funkcja. `referrals` – odczyt swoje (polecający albo polecony), dodanie tylko polecenia siebie (raz – ograniczenie
`unique_referred_client`), zmiana administrator; zaliczenie po pierwszym karnecie `zalicz_polecenie(nazwa, cena)` (próg z
`ambassador_settings`), liczba poleceń ambasadora `liczba_polecen_ambasadora(id)`. Rejestracja zapisuje polecenie po utworzeniu profilu.

**03.12.2026 – RLS punkt D, grupa 7 (grafik):** `nadpisania_zajec` – odczyt wszyscy (publiczny grafik, kalendarz), zapis tylko
administrator (wcześniej każdy, nawet niezalogowany, mógł zmienić, odwołać albo usunąć dowolne zajęcia). Automatyczne odwołanie
zajęć przy zbyt małej liczbie osób (przeglądarka każdej osoby) – funkcja `odwolaj_zajecia_za_malo_osob(klucze, ...)`: baza sama
sprawdza termin i minimum z `club_booking_rules`, ręczne przywrócenie i wcześniejsze odwołanie; gdy warunki nie są spełnione, strona
nic nie robi (bez zwrotów wejść). Klucze zajęć jednorazowych mają postać `j_<id>_<data>`. `automatyczne_zapisy` – tylko administrator.
Uwaga na później: `booking_logs` (zapis dla każdego zalogowanego) – wpis „przywrócone ręcznie” mógłby dodać klubowicz; do poprawy
przy przenoszeniu automatów na serwer.

**03.12.2026 – grupa „klienci”, krok A (lista klubowiczów):** strony grafiku, Moich zapisów, karnetu, czatu i Analizy formy
pobierają listę klubowiczów funkcją `klienci_lista(numery)` (`src/lib/klienciLista.ts`): administrator – pełne profile,
każdy – pełny własny profil, o innych tylko numer, imię, nazwisko, zdjęcie, „ostatnio online” i dzień/miesiąc urodzin;
e-mail tylko kont obsługi (administrator, trenerzy); trener dodatkowo karnety, portfel i blokadę (lista uczestników zajęć).
Tabela `klienci` jeszcze otwarta – pojedyncze profile innych osób czytają automaty w przeglądarce (zwroty wejść, awans
z rezerwy) i czat przy wysyłce powiadomień; to zmienią kroki B i D. Baza wiedzy: podpisy autorów przepisów
`klienci_autorzy_przepisow()` (e-mail tylko autorów przepisów).

**04.12.2026 – grupa „klienci”, krok B (automaty grafiku – etap 2, wykonanie):** każdą czynność automatów wykonuje jedna
funkcja w bazie, która sama sprawdza warunki i robi wszystko naraz albo nic (blokada na zajęcia – ta sama co w
`odwolaj_zajecia_za_malo_osob`): `automat_zwolnij_krzeselko`, `automat_awansuj`, `automat_odwolaj` (zwroty wejść –
`automat_zwroc_wejscie`, karnet ilościowy jak `isQuantityPass` – `automat_karnet_ilosciowy`) oraz `automat_po_wypisie`
(strona po wypisaniu się kogoś: najpierw odwołanie, potem awans z rezerwy). Uruchamia je serwer (`/api/automaty`, klucz
automatów z sejfu) albo zalogowana osoba – wywołanie bez spełnionych warunków niczego nie zmienia. Funkcje zwracają treść
powiadomień; serwer wysyła je przez `src/lib/push/doKlientow.ts` (klucz serwera), strona – przez `/api/push/send`.
Przełącznik `automaty_ustawienia.tryb` (odczyt: `automaty_tryb()`): `obserwacja` – jak dotąd (automaty w przeglądarkach,
serwer tylko dziennik); `wykonanie` – serwer co 5 minut, strona nie uruchamia automatów w tle, a po wypisie woła
`automat_po_wypisie` (przy błędzie – stary sposób; baza wtedy niczego nie zmieniła). Przełączenie i powrót bez wdrażania:
`update public.automaty_ustawienia set tryb = 'wykonanie', zmieniono = now() where id = 1;` (powrót: `'obserwacja'`).
Po włączeniu trybu `wykonanie` przeglądarki nie zmieniają już cudzych zapisów i karnetów w automatach – warunek kroku D (RLS `klienci`).

**Portfel: własne środki + bonus (04.12, migracja `20261204130000_portfel_bonus`).** Suma portfela jest w `"Portfel"`
(tekst) i `portfel` (liczba), a `portfel_bonus` mówi, ile z niej to bonus od klubu. Wyzwalacz `klienci_portfel_synchronizuj`:
(1) pilnuje, by oba pola portfela miały tę samą kwotę (wystarczy zapisać jedno), (2) przy wydatku najpierw zmniejsza bonus,
(3) kasuje bonus (wpis `bonus_wygasl` w `transakcje`), gdy ciągłość jest przerwana i w profilu nie ma już karnetu,
(4) ignoruje bezpośredni zapis `portfel_bonus` z aplikacji. Bonus i doładowanie admin dodaje funkcją
`portfel_zmien_admin(klient, kwota, 'doladowanie'|'bonus', opis)` (tylko `is_admin()`; wpis `portfel` / `portfel_bonus`
w `transakcje`). Własne pieniądze nigdy nie kasują się same. To pierwszy fragment kroku C (płatności portfelem przez bazę).

**04.12.2026 – ochrona klientów, etap 1 (migracja `20261206120000_klienci_bez_dostepu_dla_gosci`):** tabele `klienci`,
`transakcje`, `zapisy_zajec`, `autopay_transakcje` zamknięte dla niezalogowanych (RLS + odebrane uprawnienia `anon`).
Zalogowani – tymczasowo jak dotąd (zasada `<tabela>_zalogowani_tymczasowo`). Strony bez logowania (`/grafik-publiczny`,
`/rejestracja`) biorą liczby zapisów z funkcji `zapisy_publiczne(klucze)` – tylko klucz zajęć, status i liczba osób
(bez listy kluczy: zajęcia od wczoraj do 90 dni naprzód). Kalendarz w telefonie (`/api/calendar`) czyta dane kluczem serwera.
Etap 2: klubowicz czyta tylko swój profil, transakcje i płatności (po przełączeniu automatów na „wykonanie”).
Etap 3: karnet, portfel, rabat i blokada zmieniane tylko przez funkcje w bazie (zapis na zajęcia, płatności portfelem,
nieobecność u trenera, zakupy).

**04.12.2026 22:41 UTC – automaty grafiku w trybie „wykonanie”** (`automaty_ustawienia.tryb`; powrót do obserwacji:
`update public.automaty_ustawienia set tryb = 'obserwacja', zmieniono = now() where id = 1`). Migracja
`20261206130000_automaty_bez_dni_wydarzen`: `automat_zajecia` zwraca „brak zajęć” w dniu wydarzenia klubu
(`wydarzenie_w_dniu`), więc w święta, Sylwestra i obozy automaty niczego nie odwołują ani nie zmieniają.

**05.12.2026 – ochrona klientów, etap 2 (migracja `20261207090000_klienci_odczyt_tylko_swoj`):** `klienci`, `transakcje`
– klubowicz czyta, zmienia i usuwa tylko swoje wiersze (profil: e-mail w wierszu = e-mail konta; transakcje:
`moje_id_klienta()`), trener i administrator – wszystkie
(nowa funkcja `is_trener()`: e-mail konta w `trenerzy`); `autopay_transakcje` – swoje i administrator (trener nie).
Dodawanie wierszy – tymczasowo bez zmian (etap 3). Imiona innych osób – `klienci_lista` (jak dotąd). Zmiany w aplikacji:
czat – urządzenia odbiorców wyszukuje serwer (`/api/push/send`, `clientIds`); „Moje zapisy” – po wypisaniu się awans
z rezerwy i odwołanie „za mało osób” robi `automat_po_wypisie` (jak w grafiku); „Ambasador” – imiona poleconych
z `klienci_lista`. Wyzwalacz kodu polecającego (`generate_client_referral_code`) – security definer.
Uwaga: powrót automatów do trybu „obserwacja” wymaga najpierw cofnięcia etapu 2 (automaty w przeglądarce czytają
cudze profile).

**05.12.2026 – ochrona klientów, etap 3a – obserwacja (migracja `20261208090000_klienci_obserwacja_zmian`):** wyzwalacz
`klienci_obserwacja_trg` zapisuje w tabeli `klienci_zmiany_obserwacja` (czyta tylko administrator) każdą zmianę
karnetu, portfela, bonusu, rabatu, blokady, ciągłości, zawieszeń, polecenia, dostępów i e-maila zrobioną wprost z telefonu
klubowicza albo trenera (rola, e-mail, czy własny profil, pola przed/po). Niczego nie blokuje. Pomija administratora,
serwer i funkcje w bazie (security definer). Nowy profil – tylko pola z treścią. Sprawdzenie, co zmienia aplikacja:
`select rola, wlasny_profil, kolumny, count(*) from klienci_zmiany_obserwacja group by 1,2,3 order by 4 desc`.
Kolejne kroki etapu 3: przeniesienie tych czynności do funkcji w bazie (zapis/wypis – wejście z karnetu, zakupy i
płatności portfelem, zawieszenie, nieobecność u trenera), potem blokada zmian tych pól z telefonu.
Cofnięcie: `supabase/rollback/20261208090000_klienci_obserwacja_zmian.sql`.

**05.12.2026 – etap 3b – zapis na zajęcia zabiera wejście przez bazę (migracja `20261208100000_karnet_zuzyj_wejscie`):**
funkcja `karnet_zuzyj_wejscie(klient, klucz_zajęć, numer_karnetu, id, nazwa)` (security definer) – swój profil, trener
albo administrator; wymaga istniejącego zapisu na te zajęcia; blokuje profil, zmienia tylko wskazany karnet (wejść o 1
mniej, nigdy więcej) i ustawia opis jak dotąd. Strona (grafik: zapis, lista rezerwowa, zapis klubowicza przez trenera)
wybiera karnet jak wcześniej i woła funkcję zamiast zapisywać całą listę karnetów; gdy funkcji brak w bazie – po staremu.
Robot: `flowZapisWejscie` (`ONLY_ZAPIS_WEJSCIE=1`). Cofnięcie: `supabase/rollback/20261208100000_karnet_zuzyj_wejscie.sql`
(strona sama wraca wtedy do starego zapisu).

**05.12.2026 – etap 3c – wypis z zajęć zwraca wejście przez bazę (migracja `20261208110000_zapis_wypisz`):**
funkcja `zapis_wypisz(klient, klucze, id_zapisu, zwrot, numer_karnetu, id, nazwa)` (security definer) – swój profil,
trener albo administrator; klubowicz nie wypisze się z zajęć z poprzednich dni; usuwa zapis i TYLKO gdy zapis naprawdę
był, zwraca 1 wejście na wskazany karnet (nigdy ponad liczbę wejść z zakupu `poczatkoweWejsc`); opis
„Wykorzystano…/Zarezerwowano…” wraca do „Ważny do: …”. Strona (grafik: dwa miejsca wypisu, „Moje zapisy”) woła funkcję
zamiast usuwać zapis i zapisywać całą listę karnetów; gdy funkcji brak w bazie – po staremu. Ograniczenie: o tym, czy
zwrot się należy (zajęcia z dostępu dodatkowego – bez zwrotu), decyduje strona (`p_zwrot`); nadużycie ogranicza wymóg
istniejącego zapisu i limit wejść z zakupu. Robot: `flowZapisWejscie` (`ONLY_ZAPIS_WEJSCIE=1`, kroki 4–6).
Znane osobno (poza 3c): „Moje zapisy” nie rozpoznaje zajęć jednorazowych (klucz `j_…`) – pokazuje je w historii.
Cofnięcie: `supabase/rollback/20261208110000_zapis_wypisz.sql` (strona sama wraca wtedy do starego sposobu).

**05.12.2026 – etap 3d – zakupy portfelem przez bazę (migracja `20261208120000_portfel_zaplac_zakup`):**
funkcja `portfel_zaplac_zakup(rodzaj, id, klient)` (security definer) dla sklepu (id zamówienia), odzieży klubowej
(id zamówienia) i wpisowego do wyzwania redukcji (id edycji). Cenę bierze baza (produkty / kampania / wpisowe edycji),
blokuje profil, nie pozwala zejść poniżej zera (brak środków – zamówienie wraca do „czeka na płatność”), każde
zamówienie opłaca tylko raz (nowa kolumna `portfel_pobrano_at` w `orders` i `odziez_zamowienia`), wyzwanie raz na edycję
(zapisuje też uczestnika), dopisuje historię (`sklep_portfel`, `Zakup odzież`, `redukcja_fee_portfel` – wpisowe portfelem
dotąd nie miało wpisu). Bonus schodzi pierwszy (wyzwalacz portfela). Swój profil; wpisowe za kogoś – trener/administrator.
Strony: sklep, odzież, Analiza formy (wyzwanie); gdy funkcji brak – po staremu. Zwroty i zamówienia ręczne robi
administrator (bez zmian). Do etapu końcowego: klubowicz wciąż może sam oznaczyć zamówienie/udział jako opłacony –
zablokujemy to razem z polami portfela. Robot: `flowPortfelZakupy` (`ONLY_PORTFEL_ZAKUP=1`).
Cofnięcie: `supabase/rollback/20261208120000_portfel_zaplac_zakup.sql`.

**05.12.2026 – etap 3e – kupno karnetu z portfela / bezpłatnego przez bazę (migracja `20261208130000_karnet_kup_portfelem`):**
funkcja `karnet_kup_portfelem(nazwa, cena, karnet, profil, kod)` (security definer), tylko swój profil. Strona liczy cenę
i rabaty jak dotąd, a baza: bierze karnet z oferty (`karnety`), sprawdza, że cena nie jest niższa niż cena z oferty po
rabatach, do których klubowicz ma prawo – urodziny (okno 5 dni od dnia urodzin, raz w roku), rabat stały albo jego
ciągłość (zapisany rabat / poziom z cyklu, do 25%), jego próg ambasadora (jednorazowo, tylko karnet z progu), rabat
z polecenia (próg polecającego, przed pierwszym płatnym karnetem) – albo po ważnym kodzie rabatowym; nie wyżej niż cena
z oferty. Blokuje profil, pobiera całą kwotę z portfela (bez długu), dopisuje karnet do AKTUALNEJ listy z bazy (zużyte
i przeterminowane odpadają, karnet na wejścia przejmuje wejścia poprzedniego), sama ustala wejścia, ważność (nie dłużej
niż długość z oferty), cenę, „Wygasa”, opłacenie umowy i zdjęcie blokady za umowę; rabat ciągłości i cykl podnosi
najwyżej o krok; rok rabatu urodzinowego i próg ambasadora zapisuje jako wykorzystane (także gdy bez nich cena byłaby
za niska). Zapisuje historię (`zakup_karnetu`) i od razu użycie kodu rabatowego (licznik + limit na osobę – dotąd strona
robiła to osobno i dało się to pominąć). Płatność przez AutoPay i przedłużenia/raty umowy – kroki 3e2 i 3e3.
Strona: Karnety (zakup); gdy funkcji brak – po staremu. Robot: `flowKarnetKupPortfelem` (`ONLY_KARNET_KUP=1`).
Cofnięcie: `supabase/rollback/20261208130000_karnet_kup_portfelem.sql`.

**05.12.2026 – etap 3e2 – przedłużenie karnetu i rata umowy z portfela / bezpłatnie przez bazę (migracja `20261208140000_karnet_przedluz_portfelem`):**
funkcja `karnet_przedluz_portfelem(id karnetu, cena, karnet, profil, kod)` (security definer), tylko swój profil. Baza
bierze karnet po id z AKTUALNEJ listy w bazie (nie ze strony). Umowa 12M: baza sama ustala kolejną ratę („N+1 / 12”),
ważność (koniec następnego miesiąca) i „opłacona do”, zdejmuje blokadę za brak wpłaty; po 12. racie – bonus za dni
zawieszenia (bezpłatnie, raz); umowa w całości opłacona – odmowa. Cena zapisana na umowie już się nie zmienia (rabat
dotyczy jednej raty – dotąd strona nadpisywała ją ceną po rabacie). Inny karnet: cena nie niższa niż z oferty po
rabatach (te same zasady co w 3e), ważność nie dłuższa niż długość karnetu od końca obecnej. Karnet na wejścia –
odmowa (kupuje się nowy). Ta sama operacja w ciągu 10 s – odmowa (podwójne kliknięcie). Zapisuje historię
(`oplata_raty_12m`, `zakup_karnetu`, `bonus_zawieszenia_12m`) i użycie kodu rabatowego. AutoPay – krok 3e3.
Strona: Karnety (przedłużenie / rata); gdy funkcji brak – po staremu. Robot: `flowKarnetPrzedluzPortfelem`
(`ONLY_KARNET_PRZEDLUZ=1`). Cofnięcie: `supabase/rollback/20261208140000_karnet_przedluz_portfelem.sql`.

**05.12.2026 – etap 3e3 – zakup / przedłużenie karnetu i rata umowy przez AutoPay (migracja `20261209100000_karnet_autopay`):**
dotąd telefon podawał kwotę do zapłaty, a po płatności serwer zapisywał w profilu listę karnetów, stan portfela, rabat,
cykl i „Cena” przesłane z telefonu przy starcie płatności. Teraz zasady z 3e/3e2 są w „rdzeniach”
`karnet_kup_rdzen` / `karnet_przedluz_rdzen` (dla wskazanego klubowicza, z częścią opłaconą przez AutoPay i trybem
„tylko sprawdź”; niedostępne dla klubowiczów), a `karnet_kup_portfelem` / `karnet_przedluz_portfelem` są ich
nakładkami (działanie bez zmian). Start płatności (`/api/autopay/init`): każda płatność tylko za swój profil (token,
administrator widzi wszystkie); karnet – `karnet_autopay_przygotuj` sprawdza cenę, rabaty, datę i kwotę AutoPay
(= cena minus część z portfela, nie więcej niż w portfelu) przed bankiem. Potwierdzenie z banku
(`/api/autopay/webhook`): `karnet_autopay_rozlicz(numer zamówienia)` – tylko serwer, raz na zamówienie, jeszcze raz
sprawdza wszystko na aktualnym profilu i pobiera część z AKTUALNEGO portfela; gdy coś się już nie zgadza – zapłacona
kwota AutoPay trafia do portfela (wpis „Zwrot do portfela…”) i administrator dostaje powiadomienie. Historia jak
dotąd (`zakup_karnetu_autopay`, `zakup_umowy_autopay`, `przedluzenie_karnetu_autopay`, `oplata_raty_12m_autopay`,
„Zamówienie: …”). Robot: `flowKarnetAutopay` (`ONLY_KARNET_AUTOPAY=1`). Cofnięcie:
`supabase/rollback/20261209100000_karnet_autopay.sql` (razem z wycofaniem strony).

**05.12.2026 – etap 3f – zawieszenie i odwieszenie karnetu przez bazę (migracja `20261210090000_karnet_zawieszenie`):**
funkcje `karnet_zawies(id karnetu, od, do)` i `karnet_odwies(id karnetu)` (security definer), tylko swój profil, na
AKTUALNEJ liście karnetów z bazy. Baza sprawdza zasady jak dotąd strona: początek najwcześniej jutro, koniec nie
przed początkiem, nie po ważności, bez nakładania na inne zawieszenia, karnet nie zablokowany; zwykły karnet – limity
okresów (kwartał, lipiec/sierpień, wrzesień po wakacjach, 14 dni); umowa 12M – pula dni (30), same weekendy się nie
liczą. Zwykły karnet: ważność od razu dłuższa o dni zawieszenia. Umowa: dni idą do puli bonusu (po 12. racie).
Zawieszenie wypisuje z zajęć w tym okresie i zwraca wejścia (jak dotąd). Odwieszenie przed końcem: baza liczy
faktyczne dni i oddaje resztę (ważność krótsza / pula wraca); odwołanie przed początkiem – zawieszenie oznaczone
`anulowano` i nie liczy się do limitów. Koniec zawieszenia po terminie robi serwer
(`karnet_zawieszenia_zakoncz`, harmonogram `karnety-zawieszenia` co godzinę o :05) – BEZ drugiego wydłużenia
ważności (dotąd robiła to strona przy otwarciu i wydłużała karnet drugi raz, a przy umowie dopisywała drugi wpis
historii = podwójny bonus); wpis w `karnety_bufor_dziennik` (`koniec_zawieszenia`). Strony: Karnet, strona główna
(usunięte samoczynne odwieszanie), ukryty panel klubowicza w Ustawieniach; gdy funkcji brak – po staremu. Robot:
`flowKarnetZawieszenie` (`ONLY_KARNET_ZAWIESZENIE=1`). Cofnięcie: `supabase/rollback/20261210090000_karnet_zawieszenie.sql`
(razem z wycofaniem strony). Karnety na produkcji z podwójnym wydłużeniem – poprawione osobno, po zgodzie właściciela.

**05.12.2026 – etap 3h – usunięte automatyczne przedłużanie karnetu (bez migracji):** dotąd strona główna, Karnet
i lista klientów u administratora przy otwarciu przedłużały karnet czasowy, który się skończył, gdy klubowicz miał
zapisy po jego końcu – i pobierały cenę z portfela (także na minus), z wpisem „Automatyczne przedłużenie karnetu…”
i utratą ciągłości. Właściciel zrezygnował z tej zasady (klubowicze nie chcieli płacić za przedłużenie bez ich
decyzji), więc kod jest usunięty, a nie przeniesiony na serwer. Strony nie zapisują już portfela przy otwarciu.
Karnet po terminie obsługuje bufor karnetów na serwerze (`karnety_bufor_przelicz`, od 04.12.2026). Stare wpisy w historii zostają (filtry ich
wyświetlania bez zmian). Robot: `flowBezAutoPrzedluzenia` (`ONLY_BEZ_AUTO_PRZEDLUZENIA=1`). Cofnięcie: wycofanie PR.

**Strona główna i Karnet bez zapisu karnetu z przeglądarki (05.12.2026, bez migracji):** obie strony przy otwarciu próbowały
zapisać karnety klubowicza razem z kolumną `continuityBreakNotice`, której nie ma w tabeli `klienci` – baza zawsze odrzucała
cały zapis (błąd PGRST204), więc nic się nie zapisywało. Zapis usunięty (decyzja właściciela), zamiast włączania starej logiki
przeglądarki: koniec karnetu, bufor i ciągłość liczy serwer (`karnety_bufor_przelicz`), zawieszenia – `karnet_zawieszenia_zakoncz`.
Strony tylko wyświetlają stan. Zostaje zapis `last_seen`. Raporty → Klienci (admin) zapisuje jak dotąd – do przeniesienia
w etapie 3. Robot: `flowBezZapisuKarnetuZPrzegladarki` (`ONLY_BEZ_ZAPISU_KARNETU=1`). Cofnięcie: wycofanie PR.

**Obecności – tabelka „Nie sprawdzono obecności” (05.12.2026, migracja `20261211090000_obecnosci_niesprawdzone`):** funkcja
`obecnosci_niesprawdzone(p_dni default 14)` (tylko odczyt, `security definer`) zwraca zajęcia z ostatnich 14 dni, które już się
skończyły, nie są odwołane ani usunięte i mają na liście głównej (`status = 'zapisany'`) choć jedną osobę bez „obecny”/„nieobecny”.
Admin – wszystkie zajęcia; trener – tylko te, które prowadzi (prowadzący z nadpisania, inaczej z grafiku / zajęć jednorazowych,
porównanie z `trenerzy.imie_nazwisko` dla jego e-maila, bez względu na wielkość liter i spacje); klubowicz i gość – odmowa (42501).
Strona główna pokazuje tabelkę na górze (admin i trener), kliknięcie otwiera okno zajęć, lista odświeża się po zmianie zapisów.
Robot: `flowObecnosciNiesprawdzone` (`ONLY_OBECNOSCI=1`). Cofnięcie: `supabase/rollback/20261211090000_obecnosci_niesprawdzone.sql`
+ wycofanie PR (bez funkcji w bazie tabelka się po prostu nie pokazuje).
Przy okazji (decyzja właściciela): tabela KLIENCI na dole strony głównej admina usunięta – lista klientów jest w Raporty → Klienci. Zamiast niej
małe podsumowanie: osoby w aplikacji, aktywne karnety (zaczęte i niewygasłe, z umowami 12M; w tym zawieszone) i ich wartość na
miesiąc (karnet kilkumiesięczny – cena podzielona przez liczbę miesięcy, umowa 12M – jedna rata). Liczone z danych już
wczytanych przez stronę, bez zmian w bazie.

**HYROX – cel „Bieg”, historia biegów, dane cyklu (06.12.2026, migracja `20261212090000_hyrox_bieg`):**
`hyrox_zawodnicy` – nowe kolumny `cel_przygotowan` (`hyrox` / `bieg` / puste; zmienia administrator), `cykl_zgoda`,
`cykl_zgoda_at`. Zgodę na dane cyklu włącza **tylko sama zawodniczka** (funkcja `hyrox_cykl_zgoda(klient, zgoda)`);
administrator może ją tylko wyłączyć; wyłączenie usuwa pobrane dane cyklu. Wyzwalacz `hyrox_cykl_zgoda_straznik` pilnuje tego
także przy zwykłym zapisie wiersza. `hyrox_biegi` (biegi z 12 miesięcy + wszystkie biegi od 20 km z całej historii zegarka:
tempo i tętno na każdy km, przewyższenie, moment zwolnienia, pogoda, pot) – administrator wszystko, zawodnik tylko odczyt
swoich, trener i gość nic. `hyrox_cykl` – odczyt administrator i zawodniczka, zapis tylko serwer. Pobieranie: serwer
(`/api/hyrox/garmin/biegi`, token automatów), harmonogram `hyrox-biegi` co 5 min po 3 zawodników z celem „Bieg”, aż cała
historia zostanie przejrzana; potem raz na dobę nowe biegi. Funkcje tylko dla serwera: `hyrox_profil_dopisz`,
`hyrox_biegi_do_pobrania`, `hyrox_biegi_planuj`; status `hyrox_biegi_status(klient)` – administrator albo właściciel danych.
Trener AI: sekcja „9. Bieg” w raporcie i narzędzie `historia_biegow`. Uwaga: adresy Garmina są nieoficjalne – sprawdzone
dopiero na produkcji. Robot: `flowHyroxBieg` (`ONLY_BIEG=1`). Cofnięcie: `supabase/rollback/20261212090000_hyrox_bieg.sql`
(usuwa pobraną historię biegów i dane cyklu – da się je pobrać ponownie) + wycofanie PR.

**HYROX – pliki zawodnika dla trenera AI i historia plików (06.12.2026, bez migracji):** nowe narzędzie łącznika
`pliki_zawodnika` – bez ID lista wszystkich plików zawodnika (filtry od/do/szukaj), z ID zawartość jednego pliku: FIT/GPX/TCX
(eksporty ze Stravy / zegarka) czytane na serwerze bez zewnętrznych bibliotek (`src/lib/plikiTreningowe.ts`: podsumowanie,
kilometry, czas w przedziałach tętna, okrążenia, serie siłowe, długości basenu, zapis w czasie), zdjęcia JPG/PNG/GIF/WEBP do
ok. 3,7 MB jako obraz, pliki tekstowe jako tekst; PDF i HEIC – komunikat. Serwer czyta tylko pliki zawodnika, do którego należy
klucz łącznika (`klient_id` + `id`). Okno „Pliki i zrzuty ekranu”: na wierzchu tylko ostatnie 7 dni, starsze dni w zwiniętej
„Historii plików” z wyszukiwarką (nazwa, data); pliki nie są usuwane, linki do plików tworzone tylko dla widocznych dni.
Robot: `flowHyrox` (`ONLY_HYROX=1`). Cofnięcie: wycofanie PR.

**Łącznik AI – furtka dla starszych rozmów (06.12.2026, bez migracji):** Claude zapamiętuje listę narzędzi z chwili rozpoczęcia
rozmowy, więc nowsze narzędzia są w starych rozmowach niewidoczne. `szczegoly_treningu` przyjmuje w polu id wywołanie innego
narzędzia łącznika: `@nazwa {json}` (np. `@pliki_zawodnika {"id": 7}`) albo skrót `plik-7` / `pliki`; na końcu `pobierz_dane_hyrox`
jest aktualna lista narzędzi (budowana z listy łącznika – nowe narzędzia pojawiają się same). Ten sam klucz zawodnika, te same
uprawnienia (tylko dane tego zawodnika); `szczegoly_treningu` nie wywoła samego siebie (`src/lib/hyroxAI/posrednik.ts`).

**Urodziny z serwera (migracja `20261213090000_urodziny_serwer`):** życzenia z rabatem 20% wysyła baza w dniu urodzin
od 5:00 czasu polskiego (pg_cron `urodziny`, co godzinę w minucie 3), a nie przeglądarka klubowicza (wcześniej dopiero po wejściu
w Karnet, a mechanizm w czacie nie działał – czytał nieistniejącą kolumnę). `urodziny_do_wyslania(p_teraz)` – klubowicze z dzisiejszą
datą w kolumnie „Urodziny” (RRRR-MM-DD; 29.02 → 28.02 w roku zwykłym) bez tegorocznych życzeń (`ostatnie_zyczenia_rok`);
`urodziny_wyslij(p_teraz)` – w jednym poleceniu wpisuje rok i wiadomość w czacie (nadawca 5000 „Forma Marzeń (System)”), drugi raz
nic nie wysyła; potem prosi `/api/urodziny` (klucz harmonogramu z sejfu) o push – tylko do osób z wpisanym tegorocznym rokiem.
Obie funkcje niedostępne dla gościa i zalogowanych. Rabat 20% przez 5 dni bez zmian (liczy go strona Karnet).
Cofnięcie: `supabase/rollback/20261213090000_urodziny_serwer.sql` + wycofanie PR.

**Zapowiedź zawieszenia (bez migracji):** napis „Zawieszony…” zapisany przy zawieszeniu ekrany pokazują tylko w trakcie
zawieszenia (`src/lib/karnetStan.ts`: `napisStanuKarnetu`, `zawieszenieZaplanowane`). Przed początkiem – „Ważny do: …” +
„⏳ Zawieszenie zaplanowane od … do …” (strona główna, Karnet, profil u administratora); po końcu – „Ważny do: …”, nawet zanim
serwer (`karnet_zawieszenia_zakoncz`, co godzinę) wyczyści dane. Robot: `ONLY_ZAWIESZENIE_ZAPOWIEDZ=1`.

**Medicover (migracja `20261214090000_medicover_zasady.sql`):** strażnik `klienci_medicover_zasady` (BEFORE INSERT/UPDATE
„karnetyKlubowicza”, każda ścieżka zapisu): nowy Medicover – ważny do końca bieżącego miesiąca (zakup 1–19) albo kolejnego
(od 20.), `dataZakupu`; przedłużenie przez klubowicza tylko od 20. dnia (albo po wygaśnięciu), zawsze do końca kolejnego miesiąca;
administrator / automaty – data przycinana do końca kolejnego miesiąca; drugi ważny Medicover – odmowa (zalogowani; automaty bez
logowania nigdy nie dostają odmowy). `karnet_kup_portfelem` / `karnet_przedluz_portfelem` odsyłają stronie datę po strażniku.
`medicover_do_usuniecia(p_teraz)` – podgląd: ważny, niezawieszony Medicover bez obecności przez 21 dni (obecność = zapis „zapisany”
na zajęcia do dziś, bez „nieobecny”; koniec zawieszenia liczy się jak obecność) albo bez żadnej obecności 14 dni od zakupu
(stare karnety bez `dataZakupu` – data z identyfikatora karnetu). `medicover_usun(p_wykonaj, p_teraz)` – usuwa karnet, wypisuje
z przyszłych zajęć (`zapisy_wypisz_przyszle`), wpis `transakcje` „medicover_usuniety”, wiadomość w czacie (5000), push przez
`/api/medicover` (tylko osoby z wpisem z ostatniej doby). pg_cron „medicover” codziennie 6:17 UTC. Funkcje niedostępne dla
gościa i zalogowanych. Strona Karnet zamiast „Przedłuż” pokazuje, od kiedy można przedłużyć (`src/lib/medicover.ts`).
Robot: `ONLY_MEDICOVER=1`. Cofnięcie: `supabase/rollback/20261214090000_medicover_zasady.sql` + wycofanie PR.

**Przypomnienia o obecności (migracja `20261215090000_obecnosci_przypomnienia.sql`):** wysyła serwer, nie przeglądarka (stary
mechanizm na stronie głównej działał tylko przy otwartej aplikacji, a wiadomość w czacie nie zapisywała się – usunięty razem
z przypomnieniem 5 min przed zajęciami i podsumowaniem dnia, decyzja właściciela 08.12.2026). `obecnosci_przypomnienia_do_wyslania(p_teraz)`
– dzisiejsze zajęcia (jak w grafiku: `automat_zajecia`, nadpisania, odwołania, dni wydarzeń) 15 min–3 h po końcu, z kimś z listy
głównej bez „obecny”/„nieobecny”, prowadzone przez trenera z tabeli `trenerzy` (bez administratora). `obecnosci_przypomnienia_wyslij`
– wpis w dzienniku `obecnosci_przypomnienia` (każde zajęcia najwyżej raz; RLS bez zasad – tylko serwer; wpisy starsze niż 60 dni
usuwane), wiadomość w czacie od 5000 ze znacznikiem `[REMINDER_PO_ZAJECIACH_…]`, push przez `/api/obecnosci` (klucz harmonogramu;
każde przypomnienie oznaczane przed wysyłką). pg_cron „obecnosci-przypomnienia” co minutę. Tabela „Nie sprawdzono obecności”
na stronie głównej bez zmian. Robot: `ONLY_OBECNOSCI_PRZYPOMNIENIA=1`.
Cofnięcie: `supabase/rollback/20261215090000_obecnosci_przypomnienia.sql` + wycofanie PR.

**Zaplanowane sprawdzenia:** 01.12 21:30 – dziennik bazy po RLS etap A; 03.12 20:10 – porównanie automatów (serwer vs przeglądarka).

**Następne kroki:**
1. RLS dla tabel zmienianych tylko przez administratora: `karnety`, `katalog_karnetow`, `trenerzy`, `ambassador_settings`, `ambassador_tiers`, `odziez_kampanie`, `klub_redukcja_edycje`, `klub_redukcja_nagrody` (każdą najpierw sprawdzić w spisie i kodzie).
2. Tabele z RLS „wszyscy mogą wszystko” (np. `czat_wiadomosci`, `products`, `wydarzenia`) – właściwe zasady.
3. Automaty etap 2 (serwer wykonuje, automaty w przeglądarkach wyłączone) – po porównaniu 03.12.
4. Rejestracja i zwroty wejść przez serwer.
5. RLS: `klienci`, `zapisy_zajec`, `transakcje`, `autopay_transakcje`, dane zdrowotne.
6. Po kilku prawdziwych płatnościach: `AUTOPAY_ITN_ENFORCE = true`.

**Środowisko testowe:** projekt Supabase `FormaMarzen - TEST`; uruchomienie: `tests/robot/start.sh --build`, robot: `node tests/robot/robot.js` (zmienne TEST_URL, TEST_ANON, PASS_* – hasła kont testowych można ustawić ponownie przez SQL w projekcie TEST).

**08.12.2026 – dni świąteczne w grafiku (migracja `20261216090000_swieta_w_grafiku`):** lista świąt liczona w bazie
(`swieta_ustawowe(rok)`: święta ustawowo wolne z Wielkanocą, Zielonymi Świątkami i Bożym Ciałem liczonymi od daty
Wielkanocy, do tego Wigilia i 31 grudnia „Sylwester”). Tabela `dni_swiateczne` (tylko serwer) trzyma wyjątki
administratora: święto usunięte z grafiku (`obowiazuje = false`) albo własny dzień (`wlasne = true`).
`swieto_w_dniu(data)` i `wydarzenie_w_dniu(data)` traktują obowiązujące święto jak dzień wydarzenia klubu, więc
automaty nic nie robią, a strażnik zapisów odmawia zapisu („W dniu … jest dzień świąteczny …”). Grafik (także publiczny)
czyta `swieta_w_zakresie(od, do)` (gość i zalogowani). Administrator: `swieto_ustaw(data, obowiazuje)` (usuń /
przywróć) i `swieto_dodaj(data, nazwa)`. Przywrócenie i dodanie od razu wypisują zapisanych i rezerwowych
(`dzien_swiateczny_odwolaj_zajecia`: zwrot wejścia, wpis w `transakcje`, `booking_logs` HOLIDAY_CLASSES_CANCELLED),
a aplikacja wysyła im powiadomienia. Cofnięcie: `supabase/rollback/20261216090000_swieta_w_grafiku.sql`.

**09.12.2026 – dane do umowy (migracja `20261217090000_dane_do_umowy`):** tabela `dane_do_umowy` (PESEL, numer dowodu
osobistego, adres; jeden wiersz na klubowicza). Odczyt: sam klubowicz (`moje_id_klienta()`) i administrator – trener
i gość nie. Bez bezpośredniego zapisu do tabeli; zapis tylko przez `dane_do_umowy_zapisz(klient_id, pesel, nr_dowodu, adres)`
(klubowicz – swoje, administrator – każdego), która sprawdza: cyfrę kontrolną i datę w PESEL-u, zgodność PESEL-u z datą
urodzenia w profilu (`klienci."Urodziny"`, gdy wpisana), cyfrę kontrolną numeru dowodu (3 litery + 6 cyfr), adres
(5–200 znaków) i to, że ten sam PESEL nie jest przypisany do innego konta. Administrator potwierdza dane z dowodem
w klubie (`dane_do_umowy_potwierdz` – zapisuje kto i kiedy); każda zmiana PESEL-u, dowodu lub adresu kasuje
potwierdzenie. `dane_do_umowy_usun` – tylko administrator (np. na prośbę klubowicza). Usunięcie konta klubowicza
usuwa jego dane do umowy. Cofnięcie: `supabase/rollback/20261217090000_dane_do_umowy.sql`.

**09.12.2026 – umowy w aplikacji: przygotowanie, podpis, korekty (migracja `20261218090000_umowy_podpis`):**
`umowy_wzory` – treść wzorów („OPEN” i „Ogólnorozwojowe, Tabata, Rozciąganie”) z polami do wypełnienia; czytają
zalogowani, zmiana tylko SQL-em (nowa wersja = nowy wiersz, podpisane umowy mają własną kopię treści).
`umowy` – czyta sam klubowicz i administrator (trener i gość nie); bez bezpośredniego zapisu do tabeli.
`umowa_przygotuj(klient, rodzaj, cena, data_od, typ, dni_na_podpis)` – tylko administrator; cena musi być > 0 zł,
jedna umowa czekająca na podpis na klubowicza, okres 12 miesięcy. `umowa_podglad(id)` – treść z aktualnymi danymi
(po podpisie – podpisana treść). `umowa_podpisz(id, 3 zgody, urządzenie)` – tylko sam klubowicz (po e-mailu z tokenu),
w czasie na podpis, z danymi do umowy i trzema zgodami; zapisuje treść z danymi, skrót SHA-256, dane uczestnika,
czas z serwera, e-mail konta, IP (nagłówek x-forwarded-for) i urządzenie (user-agent). Podpis nie czeka na
sprawdzenie danych z dowodem – administrator sprawdza je później (strona główna: „Umowy z niesprawdzonymi danymi”).
`umowa_anuluj(id)` – administrator, tylko umowa czekająca na podpis. `umowy_korekty` – po każdej zmianie PESEL-u,
dowodu lub adresu w `dane_do_umowy` wyzwalacz dopisuje korektę (stare → nowe, kto) do każdej podpisanej umowy
klubowicza; treść podpisanej umowy się nie zmienia, PDF pokazuje korekty pod umową. Usunięcie konta zostawia umowę
(klient_id = null) jako dowód. Cofnięcie: `supabase/rollback/20261218090000_umowy_podpis.sql` (usuwa też podpisane umowy).

**09.12.2026 – przedłużenie umowy 12M online (migracja `20261219090000_umowy_przedluzenie`):** bez nowych tabel;
wybór zapisuje się jako zwykła umowa w `umowy` (typ `przedluzenie` albo `nowa`, w `szczegoly` – id karnetu i plan).
`umowa_przedluzenie_stan(klient)` – klubowicz widzi tylko swoje karnety (podany cudzy klient jest pomijany),
administrator – wskazanego klubowicza. `umowa_przedluz(karnet, typ, rodzaj, klient)` – klubowicz tylko swoją umowę
i tylko w oknie (ostatni miesiąc umowy i czas bonusu za zawieszenie); za innego klubowicza tylko administrator
(może też poza oknem, klubowicz ma wtedy 3 dni na podpis); trener – odmowa. Cena: „Przedłuż umowę” – z karnetu
(ta sama), „Nowa umowa” – z cennika (`karnety`), cena 0 zł – odmowa. Tylko umowy 12 miesięcy po racie 12 / 12
(np. 10 / 10 – odmowa). Klubowicz z niewłączonym bonusem za zawieszenie najpierw go aktywuje („AKTYWUJ BONUS”),
dopiero potem przedłuża – inaczej odmowa (administrator przygotowujący za klubowicza – bez tego warunku). Plan liczy baza: dni zawieszeń od 20.09.2026 → bonus, prorata do końca miesiąca, nowa umowa
od 1. dnia. Po podpisie (`umowa_podpisz`, tylko sam klubowicz) baza zapisuje przedłużenie w karnecie i od razu włącza
bonus. Kolejne płatności (prorata, rata 1 / 12) – kwota i data tylko z bazy: portfel / Autopay przez
`karnet_przedluz_rdzen` (zaniżona cena – odmowa), u administratora `umowa_oplac_krok_admin` (gotówka / przelew;
inni – „brak uprawnień”). Rata 1 / 12 zaczyna nową umowę: nowa pula 30 dni zawieszenia, staż w „Mój bonus”
(`stazPoprzedni`) +12 przy przedłużeniu, 0 przy nowej umowie. Cofnięcie: `supabase/rollback/20261219090000_umowy_przedluzenie.sql`
(karnety z zapisanym przedłużeniem trzeba wtedy poprawić ręcznie).

**09.12.2026 – koniec umowy bez przedłużenia (migracja `20261220090000_umowy_koniec_bez_przedluzenia`):** bez nowych
tabel. `umowy_koniec_usun(wykonaj, dzień)` – tylko serwer (harmonogram `umowy-koniec` co godzinę, minuta 9);
klubowicz, trener i administrator z aplikacji – odmowa (robot sprawdza). Karnet umowy z opłaconą ostatnią ratą
(12 / 12 albo „Bonus / 12”; także rozwiązana, np. 10 / 10) bez podpisanego przedłużenia znika z profilu dzień po
końcu okna (koniec umowy albo bonusu za zawieszenie – jak w planie przedłużenia; 10 / 10 – dzień po ważności).
Zostają: umowa w trakcie (rata < ostatniej), z podpisanym przedłużeniem, zawieszona i z przedłużeniem przygotowanym
przez administratora, dopóki nie minie czas na podpis. Przy usunięciu: utrata ciągłości („Mój bonus” od nowa, rabat 0,
bonus w portfelu wygasa, własne pieniądze zostają), wypisanie z przyszłych zajęć, wpisy w historii (`umowa_zakonczona`,
`utrata_ciaglosci`), wiadomość na czacie, wpis w `karnety_bufor_dziennik` – chyba że został inny ważny karnet
(wtedy bez wypisania; ciągłość zostaje przy umowie albo karnecie powyżej 150 zł).
Cofnięcie: `supabase/rollback/20261220090000_umowy_koniec_bez_przedluzenia.sql` (usunięte karnety – ręcznie z historii).

**09.12.2026 – wypowiedzenie umowy (migracja `20261221090000_umowy_wypowiedzenie`):** nowa tabela
`umowy_wypowiedzenia` (dowód: kto, kiedy – czas z serwera, e-mail konta, IP, urządzenie, rodzaj, powód, cofnięcie).
Odczyt: administrator wszystkie, klubowicz tylko swoje; zapis tylko przez funkcje (brak praw do zapisu wprost).
`umowa_wypowiedzenie_stan(klient)` – plan dla zalogowanego (klubowicz: swój, tylko 3 miesiące; administrator: każdy
klient, trzy rodzaje); bez IP i urządzenia w historii. `umowa_wypowiedz(karnet, rodzaj, potwierdzam, powód, klient,
urządzenie)` – klubowicz tylko swoją umowę i tylko 3 miesiące (od 1. dnia następnego miesiąca, do końca miesiąca);
za klubowicza i inne rodzaje (ważne powody – 1 miesiąc, natychmiast) tylko administrator, z wymaganym powodem;
trener – odmowa; bez potwierdzenia skutków – odmowa. Umowa, która i tak kończy się przed końcem okresu
wypowiedzenia (ostatnia rata, bonus, prorata, przedłużenie) – „nie trzeba wypowiadać”. Skutki: ostatnia rata
skrócona (np. 5 / 12 → 5 / 8), bonus za zawieszenie przepada, przygotowane przedłużenie do podpisu anulowane,
wpis w historii (`umowa_wypowiedzenie`), wiadomość na czacie. Natychmiast: karnet usuwany od razu przez
`umowy_koniec_usun` (utrata ciągłości jak przy końcu umowy). `umowa_wypowiedzenie_cofnij(id)` – tylko administrator,
nie dla „natychmiast”. `umowy_koniec_usun` – nowy parametr klienta, nadal tylko serwer; usuwa wypowiedzianą umowę
dzień po końcu okresu wypowiedzenia. `karnet_zawies` – odmowa w okresie wypowiedzenia (trwające zawieszenie kończy
się normalnie). Robot sprawdza wszystkie odmowy i oba widoki (Karnet, profil klienta).
Cofnięcie: `supabase/rollback/20261221090000_umowy_wypowiedzenie.sql` (tabela zostaje; karnety z wypowiedzeniem –
ręcznie).

**10.12.2026 – zakup nowej umowy w zakładce Karnet (migracja `20261222090000_umowy_zakup`):** krok 1 – podpis online,
krok 2 – zapłata (portfel albo AutoPay). `umowa_zakup_przygotuj(nazwa)` – tylko zalogowany klubowicz, dla siebie;
tylko karnet umowy z cennika (cena z cennika, nie z telefonu); odmowa, gdy ma już umowę 12M albo czeka na niego
umowa przygotowana przez klub; poprzedni niedokończony zakup anulowany. Umowa od dziś do końca miesiąca za 12 miesięcy,
3 dni na podpis. `karnet_kup_rdzen` (portfel i AutoPay): karnet umowy tylko z podpisaną umową zakupu tego samego
karnetu sprzed mniej niż 3 dni, jeszcze nieopłaconą, i bez innej umowy 12M; karnet dostaje numer umowy (`umowaId`),
umowa – numer karnetu i czas zapłaty (drugi raz tą samą umową – odmowa). Zmiana ceny w cenniku po podpisie – odmowa
(zakup od nowa). `umowy_zakup_wygas` – tylko serwer (co godzinę): podpisana i niezapłacona przez 3 dni → anulowana
+ wiadomość na czacie; niepodpisana po terminie → anulowana. Na ekranie klubowicz nie widzi niedokończonych zakupów
w „Moje umowy”, a pasek „Masz umowę do podpisania” ich nie pokazuje. Robot sprawdza odmowy i cały zakup na ekranie.
Cofnięcie: `supabase/rollback/20261222090000_umowy_zakup.sql` (+ wklejenie poprzedniej wersji `karnet_kup_rdzen`).

**10.12.2026 – powiadomienia o końcu karnetu (migracja `20261223090000_karnety_powiadomienia`):** nowa tabela
`karnety_powiadomienia` (dziennik wysłanych wiadomości: klubowicz, rodzaj, karnet, treść, czas push) – odczyt tylko
administrator, zapis tylko przez funkcję (brak praw do zapisu wprost). `karnety_powiadomienia_wyslij(wykonaj, teraz)` –
tylko serwer (co godzinę, minuta 23, wysyłka 9:00–21:59): 3 dni przed końcem ważności, ostatnie wejście, dzień bufora
(karnety powyżej 150 zł – z prawdziwym rabatem i bonusem w portfelu), koniec karnetu do 150 zł; każda wiadomość raz;
pomija umowy 12M, Medicover, karnety zawieszone i oczekujące oraz klubowiczów z innym ważnym albo kupionym następnym
karnetem. Wiadomość na czacie wpisuje baza, push wysyła `/api/karnety-koniec` (klucz harmonogramu; treść z dziennika,
każdy wpis raz – `push_at`). Robot sprawdza odmowy dla gościa, klubowicza, trenera i administratora oraz klucz.
Cofnięcie: `supabase/rollback/20261223090000_karnety_powiadomienia.sql`.

**10.12.2026 – przypomnienie o racie umowy (migracja `20261224090000_umowy_raty_przypomnienia`):** dziennik
`karnety_powiadomienia` dostaje rodzaje `rata_termin` i `rata_ostatni_dzien` (klucz – miesiąc). `umowy_raty_przypomnij(wykonaj,
teraz)` – tylko serwer (co godzinę, minuta 29; działa tylko 1. i 3. dnia miesiąca 9:00–21:59): do tych samych osób, które
4. dnia dostałyby blokadę (karnet umowy i „opłacona do” wcześniejsza niż 1. dzień miesiąca), z kwotą i numerem raty (albo
proratą przy przedłużeniu); pomija umowy w całości opłacone i w bonusie; każde przypomnienie raz w miesiącu. Czat wpisuje
baza, push wysyła `/api/karnety-koniec` (typ `RATA_UMOWY`). Robot sprawdza odmowy dla gościa, klubowicza, trenera
i administratora. Cofnięcie: `supabase/rollback/20261224090000_umowy_raty_przypomnienia.sql`.

**10.12.2026 – wzory umów, wersja 2 (migracja `20261225090000_umowy_wzory_v2`):** nowe wzory OPEN i Ogólnorozwojowe
(tekst od właściciela); wersje 1 nieaktywne, umowy czekające na podpis przechodzą na wersję 2, podpisane zostają bez
zmian (własna treść i skrót). Nowa funkcja `umowa_wypelnij_umowa(tresc, dane, umowa, kiedy)` – bez praw dla ról
aplikacji, woła ją tylko `umowa_podglad` i `umowa_podpisz` (zmienione tylko w tym jednym wywołaniu): zdanie o proracie
(albo jego brak) i początek 12 miesięcy. Uprawnienia funkcji podglądu i podpisu bez zmian. Robot: przepływy umów
(dane, podpis, przedłużenie, wypowiedzenie, zakup) bez zmian w wynikach. Cofnięcie:
`supabase/rollback/20261225090000_umowy_wzory_v2.sql`.

**10.12.2026 – wypowiedzenie umowy z podpisanym przedłużeniem (migracja `20261226090000_umowy_wypowiedzenie_przedluzenie`):**
decyzja właściciela 09.12 – okres wypowiedzenia liczony jak zwykle (3 miesiące od 1. dnia następnego miesiąca), prorata
to 1. miesiąc okresu, reszta to raty nowej umowy (np. złożone 09.12, prorata w styczniu, nowa umowa od 01.02 → koniec
31.03, nowa umowa ma 2 raty: 1 / 2 i 2 / 2). Zmienione funkcje: `umowa_wypowiedzenie_plan` (nowy przypadek; „ważne
powody” kończące się przed startem nowej umowy – odmowa z podpowiedzią), `umowa_wypowiedz` (rata obecnego karnetu bez
zmian, w przedłużeniu pole `raty`), `umowa_wypowiedzenie_cofnij` (przed startem – znowu 12 rat; po starcie – „n / 12”
i bonus za zawieszenie wraca), `umowa_przedluzenie_krok` (start nowej umowy jako „1 / raty”, wypowiedziana – bez bonusu),
`umowy_raty_przypomnij` (w treści rata z bazy). Uprawnienia bez zmian. W aplikacji: przed złożeniem każde
wypowiedzenie pyta „Czy na pewno…”. Opisy w historii płatności przy starcie nowej umowy nadal mówią „rata 1 / 12”
(funkcji płatności nie zmieniano). Robot: `ONLY_WYP_PRZEDLUZENIE` (4 sprawdzenia) i dotychczasowe przepływy umów bez
zmian w wynikach. Cofnięcie: `supabase/rollback/20261226090000_umowy_wypowiedzenie_przedluzenie.sql`.

**10.12.2026 – termin na cofnięcie wypowiedzenia (migracja `20261227090000_umowy_wypowiedzenie_termin_cofniecia`):**
decyzja właściciela 09.12 – wypowiedzenie można cofnąć tylko do końca miesiąca, w którym zostało złożone, i tylko w
obsłudze klubu. `umowa_wypowiedzenie_cofnij` po tym terminie odmawia (także administratorowi); `umowa_wypowiedz` dopisuje
termin do wiadomości na czacie. W aplikacji termin widać w oknie wypowiedzenia, w pytaniu „Czy na pewno…”, po złożeniu,
a u administratora przycisk „Cofnij wypowiedzenie” znika po terminie. Uprawnienia bez zmian. Sprawdzone na TEST: wpis z
listopada – odmowa, z bieżącego miesiąca – przechodzi; robot (`ONLY_WYP_PRZEDLUZENIE`, `ONLY_WYPOWIEDZENIE`) bez błędów.
Cofnięcie: `supabase/rollback/20261227090000_umowy_wypowiedzenie_termin_cofniecia.sql`.

**10.12.2026 – przedłużenie umowy: 3 dni na pierwszą płatność (migracja `20261228090000_umowy_przedluzenie_3_dni`):**
decyzja właściciela 09.12 („Pierwszą płatność”) – po podpisaniu przedłużenia (albo nowej umowy przy przedłużeniu)
klubowicz ma 3 dni od podpisu na pierwszą płatność: jest prorata → prorata, nie ma proraty → rata 1 / 12 z góry. Bez
niej przedłużenie przepada, jak przy zakupie umowy. Nowa funkcja `umowy_przedluzenie_wygas(p_wykonaj, p_teraz)`
(tylko serwer – odebrana `public`, `anon`, `authenticated`; harmonogram `umowy-przedluzenie-wygas` co godzinę, minuta 23,
tylko gdy jest pg_cron): usuwa z karnetu pole `przedluzenie` (włączony już bonus za zawieszenie zostaje), umowa
przedłużenia → „anulowana” („brak zapłaty w 3 dni”), wiadomość na czacie od „Forma Marzeń (System)”. Pomija przedłużenia
z wypowiedzeniem (wypowiedzenie samo ustala koniec umowy i raty). W aplikacji: termin („Zapłać do …”) w oknie po podpisie
i w ramce „Przedłużenie podpisane” (zakładka Karnet i profil u administratora). Sprawdzone na TEST: 6 przypadków
(wygasa: prorata po 73 h, bez proraty po 4 dniach; zostaje: prorata opłacona, z wypowiedzeniem, po 71 h; karnety zapisane
jako tekst), robot `ONLY_PRZEDLUZENIE` (12 sprawdzeń, w tym termin i odmowa wywołania z aplikacji) oraz
`ONLY_WYP_PRZEDLUZENIE`, `ONLY_UMOWY`, `ONLY_ZAKUP_UMOWY`, `ONLY_BONUS_PRORATA` bez błędów. Na produkcji w chwili
wdrożenia jedyne podpisane przedłużenie ma opłaconą proratę – nikogo nie dotyczy od razu.
Cofnięcie: `supabase/rollback/20261228090000_umowy_przedluzenie_3_dni.sql`.

**10.12.2026 – czat: zasady dostępu (migracja `20261229090000_czat_zasady_dostepu`):** do tej pory zasada „Dostęp do
wiadomości czatu” (wszyscy, `true`) pozwalała każdemu – także bez logowania – czytać, zmieniać i usuwać wszystkie
wiadomości (także prywatne rozmowy z obsługą klubu), a grupy mógł zakładać, zmieniać i usuwać każdy. Teraz:
`czat_wiadomosci` – niezalogowani nic; klubowicz czyta tylko wiadomości, które wysłał albo dostał, i wiadomości grup, do
których należy (albo które założył); wysyła tylko jako siebie (w grupie – tylko jako jej członek); cudzą wiadomość może
tylko oznaczyć jako przeczytaną albo dodać reakcję; przypina tylko administrator; nadawcy, odbiorcy i grupy nie da się
zmienić (wyzwalacz `czat_wiadomosci_straznik`); usuwa nadawca albo administrator. Administrator widzi i zmienia wszystko.
`czat_grupy` – lista grup dla zalogowanych; założyć grupę można tylko jako jej założyciel; założyciel i administrator
zmieniają wszystko, pozostali tylko siebie: dołączenie do grupy publicznej (gdy nie są zablokowani), wyjście, wyciszenie,
prośba o dołączenie (wyzwalacz `czat_grupy_straznik`); usuwa założyciel albo administrator. Funkcje pomocnicze:
`czat_lista_id` (lista numerów z pola JSON – liczby albo teksty), `czat_czy_w_grupie` (członek albo założyciel).
Zostaje na później: wiadomości „Forma Marzeń (System)” (5000) nadal wysyła przeglądarka zalogowanej osoby (rejestracja,
polecenia, wyzwania, przypomnienia o wydarzeniach) – przeniesienie ich na serwer to osobny krok; załączniki w schowku
`chat-attachments` są nadal pod publicznymi linkami. W aplikacji: przypomnienia o dopłacie za wydarzenie wysyła już tylko
przeglądarka administratora (klubowicz nie widzi cudzych wiadomości, więc przypomnienie wychodziłoby wielokrotnie).
Robot: nowy przepływ `ONLY_CZAT` (35 sprawdzeń: gość, klubowicz, trener, administrator, grupy), odczyty i sprzątanie
czatu w innych przepływach – jako administrator. Cofnięcie: `supabase/rollback/20261229090000_czat_zasady_dostepu.sql`.

**10.12.2026 – przypomnienia o dopłacie reszty za wydarzenie z serwera (migracja `20261230090000_wydarzenia_przypomnienia_reszta`):**
decyzja właściciela 10.12 – przypomnienia ma wysyłać system o stałej porze, a nie przeglądarka po otwarciu zakładki
Wydarzenia. Nowa funkcja `wydarzenia_przypomnij_reszte(p_wykonaj, p_teraz)` (tylko serwer – odebrana `public`, `anon`,
`authenticated`; harmonogram `wydarzenia-przypomnienia-reszta` co godzinę, minuta 2, działa 9:00–21:59, tylko gdy jest
pg_cron): 5 i 2 dni przed terminem „reszta_do” wiadomość na czacie od „Forma Marzeń (System)” i push (przez
`/api/karnety-koniec`, kliknięcie otwiera Wydarzenia) do uczestników bez statusu „całość”. Odbiorca: numer klienta przy
uczestniku, a gdy go brak – klubowicz o tym samym e-mailu. Każde przypomnienie raz (dziennik `karnety_powiadomienia`,
rodzaje `wydarzenie_reszta_5` i `wydarzenie_reszta_2`, klucz: wydarzenie + termin – zmiana terminu daje nowe
przypomnienie). Na razie bez kwoty (aplikacja nie zapisuje ceny i rabatu uczestnika – dojdzie przy przebudowie płatności
wydarzeń). Z zakładki Wydarzenia usunięto wysyłanie przypomnień z przeglądarki. Sprawdzone na TEST: 8:00 – nic; 10:00 –
2 osoby (dubel jednej osoby, „całość” i nieznany e-mail pominięte); drugie wywołanie – 0; 2 dni przed – 2; po dopłacie –
1; 4 dni przed – 0; nowy termin – nowe przypomnienie. Robot: `ONLY_WYDARZENIA_PRZYPOMNIENIA` (odmowa dla gościa,
klubowicza, trenera i administratora). Cofnięcie: `supabase/rollback/20261230090000_wydarzenia_przypomnienia_reszta.sql`.

**10.12.2026 – wydarzenia i progi cenowe zmienia tylko administrator, koszulka z ceną z bazy (migracja `20261231090000_wydarzenia_zapis_admin`):**
przed zmianą każdy zalogowany mógł dodać, zmienić albo usunąć dowolne wydarzenie (np. listę uczestników, statusy
płatności, cenę, cudze zamówienia koszulek), a progi cenowe mógł zmieniać każdy, także niezalogowany. Teraz:
`wydarzenia` i `wydarzenia_progi_cenowe` – odczyt dla zalogowanych (jak dotąd), dodawanie, zmiana i usuwanie tylko
`is_admin()`; niezalogowani bez dostępu. Klubowicz zamawia koszulkę funkcją `wydarzenie_koszulka_zamow(wydarzenie,
rozmiar, rodzaj)` – tylko swoje zamówienie (dane z jego profilu), cena z wydarzenia, sprawdzenie włączenia i terminu,
bez nadpisania zamówienia już opłaconego. Start płatności Autopay za koszulkę (`/api/autopay/init`, typ `koszulka_fee`)
sprawdza w bazie funkcją `wydarzenie_koszulka_przygotuj(wydarzenie, klient, kwota)`: swój profil, kwota = cena koszulki,
istnieje nieopłacone zamówienie. Webhook Autopay oznacza koszulkę jako opłaconą tylko, gdy wpłata pokrywa cenę; inaczej
push do administratora. Zasady sprzedaży koszulek (niższa cena przy opłacie całości – decyzja właściciela 10.12) dojdą
przy przebudowie zapisów na wydarzenia. Sprawdzone na TEST (SQL): zamówienie, zła kwota, cudzy profil, opłacone
zamówienie, termin minął, administrator zmienia, gość – odmowa. Robot: `ONLY_WYDARZENIA_ZAPIS` (6 sprawdzeń); tabele
`wydarzenia*` dopisane do odczytów robota jako administrator. Cofnięcie: `supabase/rollback/20261231090000_wydarzenia_zapis_admin.sql`.

**10.12.2026 – uczestnicy wydarzeń w osobnej tabeli (migracja `20261231100000_wydarzenia_uczestnicy`):**
przed zmianą lista uczestników była polem JSON w wydarzeniu (bez ceny i dat wpłat), a każdy zalogowany pobierał je
razem z adresami e-mail wszystkich uczestników. Teraz tabela `wydarzenia_uczestnicy` (wiersz = uczestnik: konto albo
wpis ręczny, cena, zadatek, data wpłaty zadatku i całości – ustawiane przez bazę przy zmianie statusu, kolejność).
Odczyt: administrator – wszystko, zalogowany – tylko swoje wiersze; lista do wyświetlenia przez
`wydarzenia_lista_uczestnikow()` (bez e-maili; pełne nazwisko tylko dla zapisanych na dane wydarzenie, pozostali –
inicjał; status płatności tylko przy własnym wpisie). Zmiany – tylko administrator (`wydarzenie_uczestnicy_zapisz`
z formularza wydarzenia albo szybka zmiana statusu w tabeli). Przeniesienie: każda osoba z pola JSON → wiersz (ta sama
kolejność i status, konto po numerze albo e-mailu), cena = cena wydarzenia z opisem „cena sprzed zmiany” (decyzja
właściciela 10.12: w Świeradowie wszyscy zapłacili 1080 zł), bez dat wpłat. Przypomnienia o dopłacie
(`wydarzenia_przypomnij_reszte`) czytają nową tabelę. Aplikacja nie czyta już pola `wydarzenia.uczestnicy` – zostaje
jako kopia zapasowa (usunięcie osobno, po zgodzie właściciela; do tego czasu jest nadal widoczne przez API dla
zalogowanych). Robot: `ONLY_WYDARZENIA_UCZESTNICY` (5 sprawdzeń, także ekran admina, klubowicza i trenera).
Cofnięcie: `supabase/rollback/20261231100000_wydarzenia_uczestnicy.sql`.

**10.12.2026 – cena wydarzenia rosnąca codziennie + liczniki (migracja `20261231110000_wydarzenia_cena_dnia`):**
przed zmianą cena skakała tylko na granicy puli, a stronę „aktualnej puli” liczyła przeglądarka według daty UTC. Teraz
cenę na dany dzień liczy baza (`wydarzenie_cena_dnia(wydarzenie, dzień)`, czas polski): różnica między ceną bieżącej
puli a ceną następnej dzielona na dni bieżącej puli, do pełnej złotówki; ostatnia pula – cena stała; pula wyprzedana
przed terminem → następna startuje od razu, a jej różnica rozkłada się na dni, które zostały. Dzień wyprzedania puli
zapisuje wyzwalacz w nowej kolumnie `wydarzenia_progi_cenowe.wyprzedana_dnia` (po dodaniu miejsc – znika; formularz
wydarzenia przy zapisie go zachowuje). Strona pobiera cenę dziś i jutro funkcją `wydarzenia_ceny_dnia()` (tylko
zalogowani; funkcje działają z uprawnieniami wywołującego – odczyt pul jak dotąd) i pokazuje „Sprzedaż startuje za…”,
„Koniec puli za…” i „Jutro cena: …”; o północy (czas polski) cena odświeża się sama. Pule z ceną-tekstem (np.
„Wkrótce”) – jak dotąd. Rabat obozowy na ekranie – od ceny dnia, do pełnej złotówki. Sprawdzone na TEST (SQL): ceny
dzień po dniu na pulach jak w Wałczu (1000/1150/1250), wyprzedanie puli, wyzwalacz, gość – odmowa. Robot:
`ONLY_WYDARZENIA_CENA_DNIA` (4 sprawdzenia, także ekran klubowicza i zapis formularza przez administratora).
Cofnięcie: `supabase/rollback/20261231110000_wydarzenia_cena_dnia.sql`.

**10.12.2026 – zapis online na wydarzenie: zadatek albo całość przez Autopay (migracja `20261231120000_wydarzenia_zapis_online`):**
przed zmianą klubowicz nie mógł sam zapisać się na wydarzenie (listę prowadził tylko administrator). Teraz w oknie
wydarzenia jest „Zapis na wydarzenie”: klubowicz zapisuje SIEBIE (`wydarzenie_zapisz_sie`, tylko zalogowani) – baza
liczy cenę dnia (`wydarzenie_cena_dnia`) minus rabat obozowy z profilu (procent albo kwota, do pełnej złotówki; ważny,
gdy zapis do dnia wygaśnięcia), zadatek bez rabatu; miejsce zdejmuje z bieżącej puli i trzyma 30 minut
(`wydarzenia_uczestnicy.rezerwacja_do`, `pula_id`). Płatność tylko Autopay (nie z portfela): `/api/autopay/init` dla
typu `wydarzenie_zapis` sprawdza w bazie (`wydarzenie_platnosc_przygotuj`, z tokenem klubowicza) własny zapis i kwotę
(zadatek albo pozostała kwota do całości) i zapisuje w płatności dane zapisu z bazy (nie z przeglądarki). Potwierdzenie
z banku rozlicza `wydarzenie_zapis_rozlicz` (tylko klucz serwera, raz na zamówienie): kwota wpłacona
(`wydarzenia_uczestnicy.wplacono`), status zadatek/całość, koniec rezerwacji, zużycie rabatu jednorazowego przy pierwszej
wpłacie (stały zostaje), wpis w transakcjach (`wydarzenie_autopay`), wiadomość na czacie z kwotą do dopłaty i terminem;
gdy rezerwacja zdążyła wygasnąć – zapis wraca (miejsce z puli, a gdy go brak – powiadomienie dla administratora).
Rezerwacje bez wpłaty wygasają (`wydarzenia_rezerwacje_wygas`: co 5 minut na produkcji oraz przy każdym zapisie) –
miejsce wraca do puli; klubowicz może też anulować (`wydarzenie_rezerwacja_anuluj`). Po wpłacie zadatku – przycisk
„Dopłać resztę”. Lista do wyświetlenia (`wydarzenia_lista_uczestnikow`) nie pokazuje cudzych rezerwacji w toku; przy
własnym wpisie – cena, zadatek i kwota wpłacona. Formularz administratora: lista uczestników usuwa tylko osoby, które
administrator widział i skreślił (`wydarzenie_uczestnicy_zapisz(…, p_znane)`; zapisy online z czasu edycji zostają, przy
skreśleniu miejsce wraca do puli), a pule cenowe są zmieniane w miejscu (`wydarzenie_progi_zapisz`, tylko
administrator; liczba miejsc: zmiana z formularza dodawana do stanu w bazie) zamiast kasowania i wstawiania od nowa.
Zmiana statusu przez administratora ustawia kwotę wpłaconą z ceny i zadatku. Gotówka, zapis kilku osób i tańsza
koszulka – w kolejnych krokach. Sprawdzone na TEST (SQL): cena z rabatem % i kwotowym, jednorazowy zużyty / stały
zostaje, rezerwacja, anulowanie, wygaśnięcie, rozliczenie zadatku i reszty, druga próba rozliczenia, płatność po
wygaśnięciu (także bez miejsca w puli), formularz administratora, odmowy dla klubowicza, trenera i gościa. Robot:
`ONLY_WYDARZENIA_ZAPIS_ONLINE` (6 sprawdzeń, także ekran klubowicza i formularz administratora).
Cofnięcie: `supabase/rollback/20261231120000_wydarzenia_zapis_online.sql`.

**10.12.2026 – Wydarzenia: zapis z płatnością gotówką (krok 5b).** Migracja `20261231140000_wydarzenia_gotowka.sql`.
`wydarzenie_zapisz_sie_gotowka` (zalogowani; zapis tylko siebie – przez `wydarzenie_zapisz_sie`, ta sama cena dnia,
rabat i miejsce z puli) trzyma miejsce 3 dni (ponowny wybór gotówki nie przedłuża terminu) i wysyła wiadomość na
czacie. `wydarzenie_gotowka_wplata` – tylko administrator (`is_admin()`), kwota tylko zadatek albo pozostała kwota do
całości; księguje wpłatę (`wydarzenie_wplata_zaksieguj`) i dodaje wpis w transakcjach („… - Gotówka”). Rezerwacje bez
wpłaty po terminie usuwa `wydarzenia_rezerwacje_wygas` (miejsce wraca do puli, wiadomość dla klubowicza). Lista
uczestników dla klubowicza: przy własnym wpisie dodatkowo źródło zapisu i zadeklarowana kwota gotówki; cudze
rezerwacje nadal ukryte. Sprawdzone na TEST (SQL): zapis, zmiana kwoty, brak przedłużenia, odmowa dla klubowicza,
zła kwota, zadatek i reszta, druga próba, zamiana rezerwacji online na gotówkę, wygaśnięcie z wiadomością. Robot:
`ONLY_WYDARZENIA_GOTOWKA` (4 sprawdzenia, także ekran klubowicza i przyciski administratora).
Cofnięcie: `supabase/rollback/20261231140000_wydarzenia_gotowka.sql`.

**10.12.2026 – Wydarzenia: niesprzedane miejsca puli przechodzą do następnej puli.** Migracja
`20261231150000_wydarzenia_pule_przenoszenie.sql`. Nowa `wydarzenia_pule_przenies` (bez dostępu dla użytkowników –
woła ją tylko `wydarzenia_rezerwacje_wygas`, co 5 minut na produkcji i przy każdym zapisie): wolne miejsca puli, której
termin minął, trafiają do najbliższej następnej puli z trwającym terminem; stara pula pokazuje same sprzedane miejsca,
start sprzedaży następnej bez zmian, ostatnia pula zatrzymuje miejsca. Limit osób na wydarzenie = suma pul.
`wydarzenie_zapis_rozlicz` (tylko serwer): gdy po wygaśnięciu rezerwacji w jej puli nie ma już miejsca, bierze je
z bieżącej puli. Sprawdzone na TEST (SQL, wycofane): przeniesienie 2 miejsc (0/4, 6 → 8/8), powtórka bez zmian,
wygasła rezerwacja z minionej puli przechodzi dalej (suma 20), rozliczenie płatności z bieżącej puli, ostatnia pula
bez następnej. Robot: `ONLY_WYDARZENIA_PRZENIESIENIE`.
Cofnięcie: `supabase/rollback/20261231150000_wydarzenia_pule_przenoszenie.sql` (przeniesionych miejsc nie cofa).

**10.12.2026 – Przedłużenie umowy: wiadomość o pierwszej płatności i kafelek na stronie głównej.** Migracja
`20261231153000_umowy_przedluzenie_info_platnosc.sql`. Nowa `umowa_przedluzenie_info_platnosc` (bez dostępu dla
użytkowników – woła ją tylko `umowa_podpisz`): po podpisaniu przedłużenia (albo nowej umowy przy przedłużeniu)
wysyła klubowiczowi wiadomość na czacie – co zapłacić (prorata albo rata 1 / 12), ile i do kiedy (3 dni od podpisu).
Bez wiadomości, gdy pierwsza płatność nie jest potrzebna (opłacona prorata, przedłużenie z wypowiedzeniem). Błąd
wysyłki nie cofa podpisu. `umowa_podpisz` – poza tym bez zmian (uprawnienia jak w `20261225090000_umowy_wzory_v2.sql`).
Strona główna klubowicza: czerwony kafelek „Zapłać za przedłużenie umowy” z kwotą i terminem (znika po zapłacie).
Robot: `ONLY_PRZEDLUZENIE` (podpis → wiadomość i kafelek; po zapłacie proraty kafelek znika).
Cofnięcie: `supabase/rollback/20261231153000_umowy_przedluzenie_info_platnosc.sql`.

**10.12.2026 – Wydarzenia: zapis kilku osób naraz i dopisanie osoby później (krok 5c).** Migracja
`20261231160000_wydarzenia_zapis_kilku_osob.sql`. Kolumna `wydarzenia_uczestnicy.platnik_id` (kto płaci za dodatkową
osobę; dodatkowa osoba nie ma konta – `klient_id` puste). Nowa `wydarzenie_zapisz_osoby` (tylko zalogowany, działa na
własnym profilu z `moje_id_klienta()`): zapis siebie i do 10 osób (imię i nazwisko każdej), miejsca od bieżącej puli
dalej (gdy zabraknie – następna pula po jej cenie, z informacją), limit = wolne miejsca łącznie, rabat tylko dla
zapisującego; online (30 minut) albo gotówka (3 dni, jedna wiadomość na czacie). Wewnętrzna `wydarzenie_grupa_do_zaplaty`
(bez dostępu dla użytkowników) liczy jedną kwotę za wszystkie osoby zapisującego: zadatek – osoby bez wpłaty; całość –
reszta za wszystkich. `wydarzenie_platnosc_przygotuj` (przed bankiem) przyjmuje tylko tę kwotę i zapisuje listę osób
w płatności; `wydarzenie_zapis_rozlicz` (tylko serwer) rozdziela wpłatę na osoby (wygasłą rezerwację odtwarza),
stare płatności bez listy osób – jak dotąd. `wydarzenie_wplata_zaksieguj` / `wydarzenie_gotowka_wplata`: wiadomość
i wpis w transakcjach za dodatkową osobę trafiają do zapisującego. `wydarzenia_rezerwacje_wygas` i
`wydarzenie_rezerwacja_anuluj` obejmują osoby zapisującego. `wydarzenia_lista_uczestnikow`: nowa kolumna `platnik_ja`
– zapisujący widzi pełne nazwisko, cenę i stan wpłaty swoich osób; inni jak dotąd (inicjał nazwiska, bez kwot, bez
cudzych rezerwacji). Sprawdzone na TEST (SQL, wycofane): zapis 3 osób z przejściem do następnej puli, odmowy (za mało
miejsc, brak nazwiska), kwoty przed bankiem, gotówka, potwierdzenie przez administratora, dopisanie później,
anulowanie, wygasanie, rozliczenie płatności za grupę i płatności w starym formacie. Robot: `ONLY_WYDARZENIA_KILKA_OSOB`.
Cofnięcie: `supabase/rollback/20261231160000_wydarzenia_zapis_kilku_osob.sql` (dodatkowe osoby zostają na liście jako zwykli uczestnicy).

**10.12.2026 – Wydarzenia: koszulka w bonusie za opłatę całości (krok 5d).** Migracja
`20261231170000_wydarzenia_koszulka_bonus.sql`. Kolumny: `wydarzenia.koszulka_bonus_cena` (cena koszulki w bonusie,
ustawia administrator w formularzu wydarzenia) i `wydarzenia_uczestnicy.koszulka_rozmiar`, `koszulka_typ`,
`koszulka_cena` (wybrana koszulka osoby). Wewnętrzna `wydarzenie_koszulka_bonus_cena` (bez dostępu dla użytkowników):
cena na dziś, gdy bonus włączony, z ceną i w datach bonusu (czas polski). `wydarzenie_zapisz_osoby` ma nowy, opcjonalny
parametr `p_koszulki` (stara 4-parametrowa wersja usunięta, ta sama ochrona: tylko zalogowany, własny profil): przy
płatności całości (online albo gotówką) klubowicz zaznacza koszulkę dla siebie i każdej swojej osoby osobno, z rozmiarem
(XS–3XL) i krojem (męska, damska, dziecięca, inna); cena koszulki doliczana jest do ceny osoby (kwota do zapłaty
obejmuje koszulkę), odznaczenie ją odejmuje; nowej koszulki nie da się wybrać po końcu bonusu; przy wyborze zadatku
niezapłacona koszulka znika. `wydarzenie_grupa_do_zaplaty` przekazuje koszulkę do płatności, `wydarzenie_zapis_rozlicz`
odtwarza ją przy wygasłej rezerwacji, `wydarzenie_wplata_zaksieguj` podaje w wiadomości „(w tym koszulka M – 60.00 zł)”.
`wydarzenia_lista_uczestnikow`: kolumny koszulki tylko dla własnego wpisu i własnych osób (inni – puste). Strona:
moduł koszulek widoczny po otwarciu wydarzenia (nie tylko w strefie zapisanych); administrator widzi w tabeli koszulek
także koszulki z bonusu („🎁 bonus za całość”, opłacone razem z całością). Strona działa też przed wgraniem migracji
(pobiera wydarzenia bez nowej kolumny). Sprawdzone na TEST (SQL, wycofane) i robotem: `ONLY_WYDARZENIA_KOSZULKA_BONUS`.
Cofnięcie: `supabase/rollback/20261231170000_wydarzenia_koszulka_bonus.sql` (cena koszulki niezapłaconej w całości
odejmowana od ceny osoby, kolumny usunięte).

**10.12.2026 – Wydarzenia: koszulkę wyjazdową zamawia tylko uczestnik.** Migracja
`20261231180000_wydarzenia_koszulka_tylko_uczestnicy.sql`. `wydarzenie_koszulka_zamow` – jak w
`20261231090000_wydarzenia_zapis_admin.sql`, plus sprawdzenie, że zamawiający jest na liście uczestników wydarzenia
(rezerwacja czekająca na wpłatę się nie liczy); inaczej odmowa „Koszulkę do wyjazdu zamawiają tylko uczestnicy
wyjazdu.” Uprawnienia bez zmian (tylko zalogowani). Strona: osoba spoza listy widzi moduł koszulek bez przycisku
zamówienia. Koszulki obozowe nie są łączone z zakładką Odzież (bez zmian w Odzieży). Zamówienia dodawane przez
administratora – bez zmian. Robot: `ONLY_WYDARZENIA_ZAPIS` (odmowa przed zapisem, zamówienie po zapisie),
`ONLY_WYDARZENIA_KOSZULKA_BONUS` (ekran niezapisanego trenera).
Cofnięcie: `supabase/rollback/20261231180000_wydarzenia_koszulka_tylko_uczestnicy.sql`.

**10.12.2026 – Wydarzenia krok 6: przypomnienie o dopłacie reszty z kwotą (migracja
`20261231190000_wydarzenia_przypomnienia_kwota.sql`).** `wydarzenia_przypomnij_reszte` – harmonogram, pora (9:00–21:59),
dni (5 i 2 przed `reszta_do`), dziennik `karnety_powiadomienia` (te same rodzaje i klucze) i push – bez zmian. Zmiana:
jedno przypomnienie dla osoby, która płaci – za siebie i za swoje dodatkowe osoby (`platnik_id`), z kwotą do dopłaty
(cena − wpłacono, razem; cena zawiera koszulkę z bonusu) i listą osób („Ty, Anna Kowalska”); osoba bez ceny – treść bez
kwoty; pomijane osoby z całością i rezerwacje w toku. Uprawnienia bez zmian: funkcję uruchamia tylko harmonogram serwera
(odmowa dla gościa, klubowicza, trenera i administratora z aplikacji – robot `ONLY_WYDARZENIA_PRZYPOMNIENIA`).
Sprawdzone na TEST (podgląd i wysyłka, drugie uruchomienie nic nie wysyła).
Cofnięcie: `supabase/rollback/20261231190000_wydarzenia_przypomnienia_kwota.sql`.

**10.12.2026 – Wydarzenia krok A: usunięcie starej listy uczestników (migracja
`20261231200000_wydarzenia_usun_stara_liste.sql`).** Kolumna `wydarzenia.uczestnicy` (JSON) usunięta – od kroku 3
uczestnicy są tylko w tabeli `wydarzenia_uczestnicy`, a aplikacja i funkcje w bazie nie używały już tej kolumny.
Zabezpieczenie w migracji: przerywa się (bez zmian), jeśli ktoś ze starej listy nie ma wiersza w nowej tabeli (to samo
imię i nazwisko w tym samym wydarzeniu). Produkcja przed zmianą: dane tylko w jednym wydarzeniu (Świeradów, 20 osób) –
wszystkie 20 w nowej tabeli z tym samym statusem płatności. Uprawnienia bez zmian.
Cofnięcie: `supabase/rollback/20261231200000_wydarzenia_usun_stara_liste.sql` (odtwarza kolumnę i wypełnia ją z nowej tabeli).

**10.12.2026 – Dane do umowy: kod pocztowy i miejscowość (migracja `20261231210000_dane_do_umowy_miejscowosc.sql`).**
`dane_do_umowy`: nowe kolumny `kod_pocztowy` (00-000) i `miejscowosc`; `adres` = ulica i numer. `dane_do_umowy_zapisz`
ma 2 nowe pola (obowiązkowe; „72600” → „72-600”); wywołanie z jednym polem adresu (stara wersja aplikacji) bierze kod
i miejscowość z końca adresu „…, 72-600 Świnoujście”, a bez nich odmawia. Uprawnienia bez zmian (klubowicz – swoje,
administrator; trener i gość – odmowa). `umowa_dane_uczestnika` składa pełny adres do treści umowy; korekty po podpisie
obejmują kod i miejscowość; nowy wyzwalacz `umowy_pelny_adres` nie pozwala podpisać umowy bez kodu i miejscowości.
Zapisane wcześniej dane (3 na produkcji, wszystkie bez kodu) zostają – klubowicz uzupełnia je przy następnej umowie
(ekran sam pokazuje formularz). Podpisane umowy zachowują swoją treść.
Cofnięcie: `supabase/rollback/20261231210000_dane_do_umowy_miejscowosc.sql` (kod i miejscowość dopisane na końcu adresu).

**10.12.2026 – Wydarzenia krok B: umowa obozu podpisywana w aplikacji (migracja
`20261231220000_wydarzenia_umowa_obozu.sql`).** Nowe tabele: `wydarzenia_umowy_wzory` (treść wzoru; czyta tylko
administrator, zapis tylko migracją) i `wydarzenia_umowy` (umowa uczestnika: status do podpisu / podpisana / wygasła /
zastąpiona / rozwiązana, cena, zadatek, dane uczestnika, treść z sumą SHA-256, 3 zgody, data, e-mail, IP i urządzenie
podpisu). RLS: klubowicz czyta tylko swoje umowy, administrator wszystkie; trener i gość – nic; nikt nie zapisuje
bezpośrednio (tylko funkcje). `wydarzenia.umowa_wzor_id` – administrator wybiera wzór w formularzu wydarzenia
(bez wzoru zapis działa jak dotąd). Funkcje: `wydarzenie_umowa_przygotuj` (klubowicz, tylko swój zapis; tworzy lub
odświeża umowę do podpisu z ceną dnia i zadatkiem wydarzenia), `wydarzenie_umowa_podpisz` (tylko sam klubowicz, tylko
w czasie rezerwacji, wymagane 3 zgody i pełne dane do umowy), `kwota_slownie` (kwota słownie do treści),
wyzwalacz przy usunięciu zapisu (umowa bez wpłaty – „wygasła”, z wpłatą – „rozwiązana”). Zmienione:
`wydarzenie_platnosc_przygotuj` (płatność online dopiero po podpisie własnej umowy) i `wydarzenie_gotowka_wplata`
(administrator przyjmie gotówkę dopiero po podpisie). Umowa jest wymagana tylko przy zapisie online/gotówką na własne
konto przed pierwszą wpłatą; osoby dodane przez administratora i dodatkowe osoby bez konta – bez zmian (krok C).
Zmiana ceny przed wpłatą = stara umowa „zastąpiona”, nowa do podpisu. Robot `ONLY_WYDARZENIA_UMOWA`.
Cofnięcie: `supabase/rollback/20261231220000_wydarzenia_umowa_obozu.sql` (tabele z podpisanymi umowami zostają).

**11.12.2026 – Wydarzenia krok C: umowa dodatkowej osoby podpisywana przez link (migracja
`20261231230000_wydarzenia_linki_dodatkowych.sql`).** Gdy klubowicz zapisuje dodatkową osobę (bez konta) na wydarzenie
z wybranym wzorem umowy, baza tworzy jej umowę do podpisu i link (losowe 64 znaki) – przy zapisie gotówką od razu,
przy zapisie online dopiero po zaksięgowaniu wpłaty. Termin podpisu: 2 dni. Nowa tabela `wydarzenia_umowy_linki`
(RLS włączone, bez zasad i bez uprawnień dla `anon`/`authenticated` – tylko funkcje). Nowe kolumny:
`wydarzenia_umowy.platnik_id`, `podpis_wazny_do`, `przepadlo`, `do_zwrotu`, `zwrot_at`, `zwrot_przez`;
`wydarzenia_uczestnicy.wplacono_gotowka`. Funkcje dla niezalogowanych (`anon`): tylko `wydarzenie_umowa_link`
(stan i podgląd treści – bez zapisu, bez danych płatnika poza imieniem i inicjałem) i `wydarzenie_umowa_link_podpisz`
(podpis – walidacja PESEL/dowodu/adresu jak w danych do umowy; osoba niepełnoletnia według PESEL-u: wymagane imię
i nazwisko rodzica/opiekuna i zaznaczenie; ten sam PESEL nie podpisze drugiej umowy na to samo wydarzenie). Oba
wymagają poprawnego linku. `wydarzenie_linki_moje` (zalogowany: tylko osoby, za które płaci), `wydarzenie_zwrot_oznacz`
(tylko administrator). Wewnętrzne (bez uprawnień): `wydarzenie_umowa_dodatkowej_utworz`, wyzwalacz
`wydarzenia_uczestnicy_umowa_dodatkowej`, `wydarzenia_linki_wygas` (co 5 minut na produkcji): brak podpisu w terminie –
zapis usunięty, miejsce wraca do puli, zadatek wpłacony online przepada, reszta i cała gotówka do zwrotu (administrator
oznacza „Zwrócone”), wiadomość na czacie do płatnika. Strona `/umowa-obozu/<link>` jest publiczna (AuthGuard, layout) i
używa osobnego klienta bez sesji – podpis nigdy nie trafia na konto osoby, która akurat jest zalogowana. Zmieniona
`wydarzenie_wplata_zaksieguj` (liczy wpłaty gotówką; po wpłacie online tworzy umowę dodatkowej osoby).
Robot `ONLY_WYDARZENIA_LINKI`. Cofnięcie: `supabase/rollback/20261231230000_wydarzenia_linki_dodatkowych.sql`.

**11.12.2026 – Edytor wzorów umów obozów (migracja `20261231233000_wydarzenia_umowy_wzory_edytor.sql`).**
Administrator dodaje, kopiuje, poprawia i usuwa wzory umów w zakładce Wydarzenia („📄 Wzory umów”). Tabela
`wydarzenia_umowy_wzory` bez zmian w uprawnieniach (odczyt tylko administrator, zapis wprost – nikt); zmiany wyłącznie
przez funkcje dla zalogowanych, każda sprawdza `is_admin()`: `wydarzenie_umowy_wzory_lista` (wzory + gdzie wybrane,
liczba umów podpisanych / do podpisu), `wydarzenie_umowa_wzor_podglad` (treść z przykładowymi danymi),
`wydarzenie_umowa_wzor_zapisz` (nowy albo poprawka), `wydarzenie_umowa_wzor_usun`. Zasady: wzoru z podpisanymi
(także rozwiązanymi) umowami nie można zmienić – tylko kopia; usunąć można tylko wzór niewybrany w żadnym wydarzeniu
i bez żadnej umowy; pola `{{…}}` tylko ze znanej listy, bez niedomkniętych nawiasów, obowiązkowe: UCZESTNIK, PESEL,
DOWOD, ADRES, CENA, ZADATEK (wewnętrzna `wydarzenie_umowa_wzor_blad`, bez uprawnień). Nowe kolumny
`zmieniono_at`, `zmienil`. Robot `ONLY_WZORY_UMOW`.
Cofnięcie: `supabase/rollback/20261231233000_wydarzenia_umowy_wzory_edytor.sql` (wzory dodane w aplikacji zostają).

**11.12.2026 – Wydarzenia krok D: aneks do umowy obozu z dokładnym terminem (migracja
`20261231236000_wydarzenia_aneks.sql`).** Gdy znany jest dokładny termin, administrator klika przy wydarzeniu
„📝 Przygotuj aneks” (wzór aneksu, daty z godzinami, termin dopłaty reszty). Nowa tabela `wydarzenia_aneksy`
(RLS: odczyt – administrator albo własny aneks przez `klient_id`; zapis wprost – nikt, tylko funkcje; jeden aneks
„do podpisu” na umowę). `wydarzenia_umowy_wzory.rodzaj` (umowa / aneks); nowe kolumny `wydarzenia.aneks_*`.
Funkcje dla zalogowanych: `wydarzenie_aneks_przygotuj` (tylko `is_admin()`: sprawdza daty, zapisuje termin
w wydarzeniu – także `data_od`, `data_do`, `reszta_do` – i tworzy aneks dla każdej podpisanej umowy; te same warunki
– bez nowego aneksu, inne – kolejny numer; wiadomość na czacie do uczestnika albo płatnika z tym samym linkiem),
`wydarzenie_aneks_tresc` (własny albo administrator), `wydarzenie_aneks_podpisz` (tylko sam klubowicz, zgoda wymagana),
`wydarzenia_aneksy_do_podpisu` (moje i osób, za które płacę – czerwony wykrzyknik). Dla niezalogowanych (`anon`)
przez link do umowy: `wydarzenie_umowa_link` (nowy stan „aneks”) i `wydarzenie_aneks_link_podpisz` (gdy umowę zawarł
rodzic/opiekun – wymagane zaznaczenie, że podpisuje rodzic/opiekun). Wewnętrzne (bez uprawnień):
`wydarzenie_aneks_doplata`, `_wypelnij`, `_tresc_teraz`, `_utworz` i wyzwalacz `wydarzenia_umowy_aneks_po_zmianie`
(umowa podpisana po ogłoszeniu terminu – od razu aneks; umowa wygasła / zastąpiona / rozwiązana – aneks „do podpisu”
anulowany). Brak podpisu aneksu nie zmienia umowy ani zapisu. Edytor wzorów obsługuje aneksy (własne pola `{{…}}`,
obowiązkowe UCZESTNIK, PESEL, DATA_OD, DATA_DO). Robot `ONLY_WYDARZENIA_ANEKS`.
Cofnięcie: `supabase/rollback/20261231236000_wydarzenia_aneks.sql` (tabela, wzory i podpisane aneksy zostają).

## 11.12.2026 – Medicover: 7 dni bez zapisu, 10 dni bez obecności

Migracja `20261231239000_medicover_7_10_dni.sql` zmienia tylko dwie funkcje serwera (bez uprawnień dla
`anon`/`authenticated`, jak dotąd): `medicover_do_usuniecia` – nowe terminy (7 dni od zakupu bez żadnego zapisu,
lista rezerwowa się nie liczy; 10 dni bez obecności od zakupu / ostatniego treningu / końca zawieszenia, zapis na
przyszłe zajęcia nie chroni) i `medicover_usun` – treść wiadomości w czacie zależna od powodu. Harmonogram, strażnik
profilu i wypisywanie z przyszłych zajęć bez zmian. Tekst powiadomienia push (`/api/medicover`) obejmuje oba powody.
Cofnięcie: `supabase/rollback/20261231239000_medicover_7_10_dni.sql` (przywraca 14 / 21 dni).

## 11.12.2026 – Wydarzenia: rezygnacja uczestnika

Migracja `20261231242000_wydarzenia_rezygnacja.sql`. Nowa tabela `wydarzenia_rezygnacje` (ślad: kto, kiedy, ile
wpłacił, ile do zwrotu, kiedy zwrócono). RLS: odczyt tylko `is_admin()`; zapis wprost – nikt (bez INSERT/UPDATE/DELETE
dla `anon`/`authenticated`), tylko funkcje. Funkcje dla zalogowanych, obie sprawdzają `is_admin()`:
`wydarzenie_rezygnacja(p_uczestnik_id, p_zwrot)` – zwrot od 0 do kwoty wpłaconej; zapisuje rezygnację, usuwa
uczestnika (umowa i aneks – istniejące wyzwalacze), oddaje miejsce do jego puli (+1) i uruchamia
`wydarzenia_pule_przenies` (pula po terminie – miejsce do następnej); wiadomość na czacie do uczestnika, a za
dodatkową osobę – do zapisującego, z informacją o zwrocie. `wydarzenie_rezygnacja_zwrot_oznacz(p_id)` – „Zwrócone”
(raz, tylko gdy jest kwota do zwrotu). Robot `ONLY_WYDARZENIA_REZYGNACJA`.
Cofnięcie: `supabase/rollback/20261231242000_wydarzenia_rezygnacja.sql` (funkcje; tabela z historią zostaje).

## 11.12.2026 – Wydarzenia: strefa uczestnika i zamówienia koszulek poufne

Migracja `20261231246000_wydarzenia_strefa_prywatnosc.sql`. Tabela `wydarzenia`: rola `authenticated` ma prawo SELECT
tylko do kolumn jawnych (grant na listę kolumn). Kolumny poufne – `koszulki_zamowienia` (imiona, nazwiska, e-maile),
`whatsapp_url`, `zbiorka`, `google_maps_url`, `ekwipunek`, `strefa_opis`, `plan_grafiki`, `plan_grafika_url` – nie są
do odczytu wprost (także `select=*` daje odmowę; administrator też czyta je funkcją). Funkcja
`wydarzenia_strefa()` (security definer, tylko zalogowani): administrator – wszystko; uczestnik (na liście, nie sama
rezerwacja czekająca na wpłatę) – strefa uczestnika; każdy zalogowany – tylko własne zamówienie koszulki (numer
profilu albo e-mail). `wydarzenie_koszulka_status(p_wydarzenie_id, p_id, p_email, p_status)` – tylko `is_admin()`,
zmienia status jednego zamówienia (bez nadpisywania całej listy). Strona: zapis formularza wydarzenia wysyła listę
zamówień tylko, gdy administrator ją zmienił (wpłata z banku w czasie edycji nie ginie); nieopłaconą koszulkę
klubowicz może opłacić ponownie („Zapłać / zmień rozmiar”); zbiórka z samym linkiem do mapy jest widoczna; linki
WhatsApp i mapy tylko http/https. **Nowa kolumna w `wydarzenia` wymaga własnego `grant select (kolumna)`.**
Robot `ONLY_WYDARZENIA_STREFA`. Cofnięcie: `supabase/rollback/20261231246000_wydarzenia_strefa_prywatnosc.sql`.

## 11.12.2026 – Płatności online: klubowicz nie zmienia ani nie usuwa swoich płatności

Migracja `20261231248000_autopay_transakcje_bez_zmian.sql`. Tabela `autopay_transakcje`: zmiana (`update`) i usuwanie
(`delete`) – tylko `is_admin()`; dodawanie (`insert`) – administrator albo klubowicz tylko na swój profil
(`user_id in moje_id_klienta()`) i tylko ze statusem `pending` (zastępuje `autopay_transakcje_dodawanie_tymczasowo`,
które pozwalało każdemu zalogowanemu dodać dowolny wiersz). Odczyt bez zmian (swoje / administrator). Powód: serwer
płatności (webhook) rozlicza według rodzaju i danych zapisanych w wierszu – klubowicz mógł zmienić rodzaj płatności po
starcie i wpłatą 1 zł rozliczyć np. zapis na obóz. Wiersza dodanego wprost nie da się opłacić: `order_id` jest unikalny,
a podpis do banku `/api/autopay/init` wystawia dopiero po udanym zapisie wiersza. Serwer (klucz serwera) i funkcje
security definer – bez zmian. Robot `ONLY_API` (flowKlienciTylkoSwoje). Cofnięcie:
`supabase/rollback/20261231248000_autopay_transakcje_bez_zmian.sql`.

## 11.12.2026 – Płatności online za sklep, odzież i wpisowe: kwota sprawdzana w bazie

Migracja `20261231250000_zakup_autopay_przygotuj.sql`. Funkcja `zakup_autopay_przygotuj(p_rodzaj, p_id, p_klient_id,
p_kwota)` (security definer, tylko zalogowani; profil swój albo – administrator – dowolny; wpisowe za kogoś: trener
albo administrator). `/api/autopay/init` woła ją przed bankiem dla `shop_order` / `sklep_zakup` (id zamówienia),
`tshirt_purchase` / `odziez_zakup` (numer płatności zapisany w `odziez_zamowienia.autopay_order_id`) i `redukcja_fee`
(id edycji). Sprawdza: czyje zamówienie, czy czeka na płatność online, kwotę (sklep – suma ilość × cena produktu;
odzież – cena kampanii, pusta → 110 zł; wpisowe – kwota edycji, puste → 30 zł). Numery zamówienia / kampanii /
edycji zapisywane przy płatności (i używane przez webhook) pochodzą z odpowiedzi funkcji, nie z przeglądarki.
Gdy funkcji jeszcze nie ma (chwila między wdrożeniem strony a migracją) – płatność jak dotąd. Robot
`ONLY_ZAKUPY_AUTOPAY` (także w `ONLY_API`). Cofnięcie: `supabase/rollback/20261231250000_zakup_autopay_przygotuj.sql`.

## 11.12.2026 – Wydarzenia: zapis formularza administratora nie kasuje wpłat z czasu edycji

Migracja `20261231252000_wydarzenia_formularz_nie_kasuje_wplat.sql`. `wydarzenie_uczestnicy_zapisz` (nadal tylko
administrator) dostaje przy każdej osobie `status_przed` – status płatności z chwili otwarcia formularza. Status
bez zmiany w formularzu → w bazie zostaje stan aktualny (wpłata online, gotówka z czasu edycji nie jest cofana, kwota
wpłacona i daty wpłat zostają). Status zmieniony w formularzu, a w bazie w tym czasie też inny → zmiana pominięta
(lista `konflikty` w odpowiedzi). Osoba z formularza, której wiersza już nie ma (rezygnacja / usunięcie w tym czasie),
nie jest dodawana na nowo (lista `pominieci`). Strona pokazuje administratorowi ostrzeżenie z nazwiskami. Strona bez
`status_przed` (stara wersja) – status zapisywany jak dotąd, ale usunięci w tym czasie też nie wracają. Robot
`ONLY_WYDARZENIA_UCZESTNICY` (krok 3c). Cofnięcie: `supabase/rollback/20261231252000_wydarzenia_formularz_nie_kasuje_wplat.sql`.

## 11.12.2026 – Wydarzenia: po terminie zadatku zapisani dopłacają resztę

Migracja `20261231254000_wydarzenia_doplata_po_terminie_zadatku.sql`. `wydarzenie_zapisz_osoby` po dacie „zadatek do”
odmawia jak dotąd: nowego zapisu, rezerwacji bez wpłaty, dopisania osób i zadatku. Osoba już zapisana z wpłatą
(zadatek albo część gotówką) może dopłacić całość za siebie i swoje osoby – online albo gotówką. Strona po terminie
pokazuje panel zapisu tylko zapisanym (dopłata reszty, umowa, aneks), bez zadatku i dopisywania osób; niezapisani
widzą „Zapisy zostały zakończone”. Robot `ONLY_WYDARZENIA_PO_TERMINIE`. Cofnięcie:
`supabase/rollback/20261231254000_wydarzenia_doplata_po_terminie_zadatku.sql`.

## 11.12.2026 – Wydarzenia: druga płatność – ostrzeżenie i nadpłata do zwrotu

Migracja `20261231256000_wydarzenia_nadplata.sql`. Dwie płatności online rozpoczęte naraz za ten sam zapis przechodzą
obie i baza księguje obie wpłaty. Teraz `wydarzenie_wplata_zaksieguj` zapisuje wpłatę ponad cenę w nowej kolumnie
`wydarzenia_uczestnicy.nadplata` i dopisuje do wiadomości na czacie „Nadpłata: X zł – klub ją zwróci.”. Administrator
widzi przy uczestniku „Nadpłata X PLN – do zwrotu” i przycisk „Zwrot oddany” (funkcja
`wydarzenie_nadplata_zwrot_oznacz`, tylko administrator): wpłata wraca do ceny, nadpłata = 0, zapisane kiedy, kto
i ile zwrócono (`nadplata_zwrocono`, `nadplata_zwrot_at`, `nadplata_zwrot_przez`), klubowicz dostaje wiadomość.
Kolumny zmienia tylko baza i administrator (zasady tabeli bez zmian). Strona: przed płatnością za wydarzenie, gdy
klubowicz ma płatność za to wydarzenie rozpoczętą w ostatnich 30 minutach i jeszcze nierozliczoną, pyta „Masz
rozpoczętą płatność – jeśli już zapłaciłeś, nie płać ponownie. Kontynuować?”. Robot `ONLY_WYDARZENIA_NADPLATA`.
Cofnięcie: `supabase/rollback/20261231256000_wydarzenia_nadplata.sql` (kolumny zostają).

## 11.12.2026 – Wydarzenia: rezerwacja w trakcie płatności i płatność po rezygnacji

Migracja `20261231258000_wydarzenia_platnosc_po_rezerwacji.sql`. `wydarzenia_rezerwacje_wygas`: zapis z płatnością
online rozpoczętą i jeszcze nierozliczoną (`autopay_transakcje` pending, ostatnie 30 minut) nie wygasa – rezerwacja
trwa do 30 minut od startu płatności, więc podpisana umowa i miejsce zostają. `wydarzenie_zapis_rozlicz` (tylko
serwer): gdy administrator przyjął rezygnację osoby po starcie płatności, osoba nie wraca na listę – wpłata trafia
do listy rezygnacji jako kwota do zwrotu („płatność online po rezygnacji”), płacący dostaje wiadomość, administrator
powiadomienie; gdy zapis wygasł mimo to (płatność dłuższa niż 30 minut), odtworzony zapis odzyskuje podpisaną umowę.
Robot: `ONLY_WYDARZENIA_UMOWA` (krok 4a/4b). Cofnięcie: `supabase/rollback/20261231258000_wydarzenia_platnosc_po_rezerwacji.sql`.

## 11.12.2026 – Wydarzenia: plakietka statusu wpłaty u administratora (W3)

Migracja `20261231260000_wydarzenia_wplata_cofnij.sql`. Plakietka „Oczekuje / Zadatek / Całość” przy uczestniku nie
zmienia już statusu bez pytania: kliknięcie „w górę” pyta o kwotę i zapisuje wpłatę gotówką przez
`wydarzenie_gotowka_wplata` (wiadomość dla klubowicza, sprawdzenie umowy); na „Całości” (albo przyciskiem
„↩️ Cofnij wpłatę”) cofa wpłatę nowa funkcja `wydarzenie_wplata_cofnij` – tylko administrator, status „Oczekuje”,
wpłata 0, wiadomość dla klubowicza, w transakcjach zapis z kwotą ujemną za cofniętą gotówkę. Nowa kolumna
`wplacono_online` (liczy ją `wydarzenie_wplata_zaksieguj`): wpłaty online nie da się cofnąć – zwrot pieniędzy
tylko przez „Rezygnację”. Osoba bez ceny (wpis ręczny): plakietka zmienia sam status, po pytaniu.
Robot: `ONLY_WYDARZENIA_PLAKIETKA`. Cofnięcie: `supabase/rollback/20261231260000_wydarzenia_wplata_cofnij.sql`.

## 11.12.2026 – Wydarzenia: usuwanie osób z wpłatą i wydarzeń, błędy zapisu (W4)

Migracja `20261231262000_wydarzenia_formularz_nie_usuwa_wplat.sql`. `wydarzenie_uczestnicy_zapisz` (tylko
administrator) nie usuwa osoby z wpłatą (`wplacono > 0`) – zostaje na liście, odpowiedź podaje ją w `zostawieni`,
a strona prosi o „🚪 Rezygnację” (zapisuje zwrot). „✕” przy takiej osobie w formularzu od razu to wyjaśnia.
Usunięcie wydarzenia (RLS: tylko administrator, bez zmian) najpierw pokazuje liczbę uczestników, wpłaty
(online / gotówką) i podpisane umowy, przy wpłatach pyta drugi raz; wynik usunięcia jest sprawdzany. Błąd zapisu
wydarzenia jest pokazywany (dotąd tylko w konsoli), formularz zostaje otwarty.
Robot: `ONLY_WYDARZENIA_USUWANIE`. Cofnięcie: `supabase/rollback/20261231262000_wydarzenia_formularz_nie_usuwa_wplat.sql`.

## 11.12.2026 – Wydarzenia: link do aneksu bez PESEL-u, dowodu i adresu (W6)

Migracja `20261231264000_wydarzenia_aneks_link_bez_pesel.sql`. Strona z linkiem do umowy (bez logowania) w stanie
„aneks” dostawała treść aneksu wypełnioną danymi z podpisanej umowy, a po podpisie – cały zapis aneksu z danymi
(`wydarzenie_umowa_link`, `wydarzenie_aneks_link_podpisz`). Kto miał link, widział PESEL, numer dowodu i adres.
Teraz obie funkcje zwracają treść wypełnioną danymi zakrytymi (nowe funkcje wewnętrzne `wydarzenie_dane_zakryte`,
`wydarzenie_aneks_tresc_zakryta`, bez dostępu z zewnątrz): PESEL „*******1234”, dowód „******456”, adres
„(adres jak w umowie)”; odpowiedź po podpisie ma `dane_zakryte: true`, a PDF z linku dopisek, że skrót SHA-256
dotyczy pełnej treści. W bazie bez zmian: podpisany aneks zapisuje pełną treść i skrót; administrator i klubowicz
w aplikacji widzą pełną treść. Robot: `ONLY_WYDARZENIA_ANEKS`. Cofnięcie:
`supabase/rollback/20261231264000_wydarzenia_aneks_link_bez_pesel.sql`.

## 11.12.2026 – Wydarzenia: opłacona koszulka nie ginie (W5)

Migracja `20261231266000_wydarzenia_koszulka_wplata_nie_ginie.sql`. Serwer po płatności online za koszulkę
(Autopay, `koszulka_fee`) zapisywał całą listę zamówień (odczyt → zmiana → zapis), więc zamówienie albo wpłata
z tej samej chwili mogły zostać nadpisane. Teraz robi to w bazie `wydarzenie_koszulka_oplacona_online` (tylko
`service_role`, blokada wiersza, zmienia tylko zamówienia tej osoby – e-mail albo numer klubowicza). Formularz
administratora przy zmianie listy koszulek zapisuje ją przez `wydarzenie_koszulki_zapisz` (tylko administrator,
blokada wiersza): zamówienie opłacone w czasie edycji zostaje opłacone (gdy administrator nie zmienił jego statusu),
zamówienia złożone w tym czasie są dopisane, a strona o tym informuje. Baza bez tych funkcji – zapis jak dotąd.
Robot: `ONLY_WYDARZENIA_STREFA` (krok 6). Cofnięcie: `supabase/rollback/20261231266000_wydarzenia_koszulka_wplata_nie_ginie.sql`.

## 11.12.2026 – Wydarzenia: formularz nie zmienia statusu wpłaty osoby z ceną

Migracja `20261231268000_wydarzenia_formularz_status_z_wplat.sql`. Przełącznik „Oczekuje / Zadatek / Całość”
w formularzu wydarzenia zmieniał sam status, bez kwoty, transakcji i wiadomości – u osoby z ceną status mógł
nie zgadzać się z wpłatami. Teraz `wydarzenie_uczestnicy_zapisz` u osoby z ceną zostawia status z bazy, a próbę
zmiany zwraca w `bez_zmiany_statusu` (strona pokazuje komunikat z nazwiskiem). W formularzu taka osoba ma znaczek
tylko do odczytu („🟡 Zadatek · 400 zł z 1080 zł”); wpłatę zapisuje przycisk 💵, a cofa ↩️ na liście uczestników.
Osoby bez ceny (dopisane ręcznie) mają przełącznik jak dotąd. Robot: `ONLY_WYDARZENIA_UCZESTNICY` (krok 3d).
Cofnięcie: `supabase/rollback/20261231268000_wydarzenia_formularz_status_z_wplat.sql`.

## 11.12.2026 – Wydarzenia: rezerwacja gotówką nie blokuje miejsc bez końca (W7)

Migracja `20261231270000_wydarzenia_gotowka_limit.sql`. Decyzje właściciela: 3 dni na wpłatę gotówki (bez zmian),
najwyżej 4 nieopłacone miejsca gotówką naraz u jednej osoby (ona i osoby, które zapisała) w jednym wydarzeniu, a kto
nie zapłacił gotówką w terminie, na to wydarzenie zapisze się już tylko z płatnością online (albo dopisze go
administrator). Nowa tabela `wydarzenia_gotowka_przepadle` (wpis robi `wydarzenia_rezerwacje_wygas`; odczyt tylko
administrator, zapis tylko funkcje w bazie). Wyzwalacz `wydarzenia_uczestnicy_gotowka_limit` sprawdza limit i blokadę
przy nowej rezerwacji gotówką klubowicza (administrator i serwer bez limitu); przy odmowie cały zapis jest cofany,
a klubowicz widzi komunikat. Wiadomość na czacie po wygaśnięciu: „Możesz zapisać się ponownie z płatnością online”.
Robot: `ONLY_WYDARZENIA_GOTOWKA` (flowWydarzeniaGotowkaLimit). Cofnięcie: `supabase/rollback/20261231270000_wydarzenia_gotowka_limit.sql`.

## 11.12.2026 – Wydarzenia: osoba dopisana przez administratora ma cenę i miejsce w puli (W8)

Migracja `20261231272000_wydarzenia_reczny_uczestnik_cena.sql` (nowa wersja `wydarzenie_uczestnicy_zapisz`).
Decyzje właściciela: w formularzu wydarzenia pole „Cena” podpowiada dzisiejszą cenę (z puli, a bez pul – cenę
wydarzenia), administrator może ją zmienić, puste pole = osoba bez ceny. Cena dotyczy wpisu ręcznego i klubowicza
z wyszukiwarki. Osoba z ceną zaczyna od „Oczekuje” (wpłatę zapisuje przycisk 💵 na liście uczestników), dostaje
zadatek z wydarzenia i opis „cena ustalona przez administratora”. Każda nowa osoba dopisana przez administratora
zajmuje miejsce w puli: w bieżącej, a gdy jest pełna – w następnej z wolnymi miejscami. Gdy wolnych miejsc nie ma,
osoba i tak jest dopisana (ponad limit), a administrator dostaje komunikat „Brak wolnych miejsc w pulach”
(funkcja zwraca `bez_miejsca`). Lista uczestników zapisuje się teraz po pulach, więc działa też w nowym wydarzeniu.
Usunięcie osoby z formularza oddaje jej miejsce do puli (jak dotąd). Robot: `ONLY_WYDARZENIA_RECZNY_CENA`
(flowWydarzeniaRecznyCena) i krok 3b w `ONLY_WYDARZENIA_UCZESTNICY`.
Cofnięcie: `supabase/rollback/20261231272000_wydarzenia_reczny_uczestnik_cena.sql`.

## 11.12.2026 – Wydarzenia: drobne poprawki ekranu (1–7)

Bez zmian w bazie – tylko strona `src/app/wydarzenia/page.tsx`.
1. Kod zniżki ważny do końca swojego dnia w Polsce (wcześniej znikał o północy UTC, czyli o 1:00/2:00).
2. Kwoty z groszami: „249,50 PLN” zamiast zaokrąglania (cena, reszta kwoty).
3. Kafelek „Twoja reszta” u zapisanej osoby z ceną = jej cena minus wpłaty (zamiast reszty całego wydarzenia).
4. Otwarte okno wydarzenia ma adres `?wydarzenie=ID` – odświeżenie strony lub link otwiera je ponownie; ✕ czyści adres.
5. Liczniki „Koniec puli za” / „Start za” liczą do północy w Polsce, także na telefonie ustawionym na inną strefę.
6. Odmiana: „1 miejsce”, „2 miejsca”, „5 miejsc”.
7. Plakietki na karcie (zapisy zamknięte, „!”, zniżka, przyciski administratora) w jednym rzędzie – nie nachodzą na siebie.
Robot: `ONLY_WYDARZENIA_DROBNE` (flowWydarzeniaDrobne).
Osobno (następny PR, zmiana w bazie): druga zamówiona koszulka tej samej osoby.

## 11.12.2026 – Wydarzenia: druga koszulka tej samej osoby (poprawka nr 8)

Migracja `20261231274000_wydarzenia_koszulka_nr.sql`. Każde zamówienie koszulki na wydarzenie ma własny numer `nr`
(istniejące zamówienia dostały go w migracji – dopisane tylko to pole). Wcześniej zamówienie rozpoznawała para
numer klubowicza + e-mail, więc dwie koszulki tej samej osoby wyglądały tak samo.
- `wydarzenie_koszulka_status` – nowy parametr `p_nr`: przełącznik „Opłacone / Do wpłaty” zmienia dokładnie jedno
  zamówienie (bez `p_nr` – jak dotąd). Stara wersja z 4 parametrami usunięta (nowa ma 5., domyślny).
- `wydarzenie_koszulki_zapisz` – zamówienia porównywane po `nr` (bez numeru – jak dotąd); brakujące numery nadawane przy zapisie.
- `wydarzenie_koszulka_oplacona_online` (serwer, wpłata Autopay) – jedna wpłata oznacza jedną koszulkę: ostatnią nieopłaconą tej osoby
  (wcześniej wszystkie jej koszulki).
- `wydarzenie_koszulka_zamow` – klubowicz zmienia rozmiar swojej ostatniej nieopłaconej koszulki, pozostałe zostają;
  odmowa „już opłacona” tylko, gdy nie ma żadnej nieopłaconej.
- Ekran: nowe zamówienia dodawane przez administratora dostają numer; „!” przy nowym zamówieniu liczony po numerze
  (dawny klucz osoby wystarcza, gdy osoba ma jedno zamówienie – stare „!” nie wracają); klubowiczowi pokazujemy
  ostatnią nieopłaconą koszulkę (tę zmienia „Zapłać / zmień rozmiar”).
Robot: `ONLY_WYDARZENIA_KOSZULKA_NR` (flowWydarzeniaKoszulkaNr). Wpłatę online (jedna wpłata = jedna koszulka) sprawdza test SQL.
Cofnięcie: `supabase/rollback/20261231274000_wydarzenia_koszulka_nr.sql` (pole `nr` zostaje – stare funkcje go nie używają).

## 11.12.2026 – Wydarzenia: sprawdzanie dat w formularzu (luka 1)

Bez zmian w bazie – tylko strona `src/app/wydarzenia/page.tsx` (funkcja `sprawdzDatyWydarzenia`).
Formularz wydarzenia (administrator) sprawdza daty na bieżąco i przy „Zapisz do bazy”.
- Błąd – zapis zablokowany (czerwona ramka „Popraw daty”): brak daty rozpoczęcia/zakończenia, koniec przed początkiem,
  termin reszty przed terminem zadatku, koniec bonusu za całość przed jego początkiem, pula kończąca się przed swoim
  startem, dwie pule nakładające się terminami.
- Ostrzeżenie – pytanie „Zapisać mimo to?” (żółta ramka „Sprawdź daty”): termin zadatku po rozpoczęciu, termin reszty
  po zakończeniu, termin koszulek po zakończeniu, pula trwająca dłużej niż wydarzenie, nowe wydarzenie kończące się w przeszłości.
  To tylko ostrzeżenia, bo bywają celowe (np. sprzedaż ostatniej puli w trakcie obozu).
Daty aneksu sprawdza już baza (`wydarzenie_aneks_przygotuj`) – bez zmian.
Robot: `ONLY_WYDARZENIA_DATY` (flowWydarzeniaDaty).

## 11.12.2026 – Wydarzenia: drukowanie listy uczestników (luka 3)

Bez zmian w bazie – tylko strona `src/app/wydarzenia/page.tsx` (funkcja `drukujListeUczestnikow`).
Przycisk „🖨️ Drukuj listę” w oknie wydarzenia widzi tylko administrator. Otwiera nowe okno z tabelą do druku
albo zapisu jako PDF (A4 poziomo):
- uczestnicy: imię i nazwisko, kto zapisał (dodatkowa osoba), telefon (klubowicza; przy dodatkowej osobie – płatnika),
  wpłata (Całość / Zadatek / Oczekuje / Rezerwacja / Czeka na gotówkę), do zapłaty, koszulka w bonusie, umowa obozu
  (gdy wydarzenie ma wzór umowy), kratka „Obecność” i pole „Uwagi”; na górze liczby i suma do zapłaty;
- koszulki: zamówione osobno i w bonusie za całość, z podsumowaniem rozmiarów i kratką „Wydano”.
Telefony pobierane z `klienci` tylko w chwili drukowania (administrator ma do nich dostęp – RLS bez zmian).
Wydruk nie zawiera e-maili, PESEL-u ani adresów; w stopce: „Dokument zawiera dane osobowe – po wydarzeniu zniszcz go.”
Robot: `ONLY_WYDARZENIA_DRUK` (flowWydarzeniaDruk; klubowicz nie ma przycisku).

## 11.12.2026 – Wydarzenia: osoba niepełnoletnia nie zapisuje się sama (luka 2)

Migracja `20261231276000_wydarzenia_niepelnoletni.sql`. Decyzja właściciela: poniżej 18 lat w dniu rozpoczęcia
wydarzenia klubowicz nie zapisze się sam przez aplikację (online ani gotówką). Zapisuje go klub (administrator)
albo rodzic lub opiekun przy swoim zapisie („+ Dodaj osobę” – umowę podpisuje opiekun przez link).
- Wiek: `klient_data_urodzenia` – data urodzenia z profilu (`klienci."Urodziny"`), a gdy brak – z PESEL-u
  (`dane_do_umowy`); `wydarzenie_pelnoletnosc` – pełnoletni / niepełnoletni / nieznany w dniu `data_od`.
- Wyzwalacz `wydarzenia_uczestnicy_pelnoletnosc` (BEFORE INSERT): tylko gdy klubowicz (nie administrator, nie serwer)
  wstawia wiersz z samym sobą – czyli każdy samodzielny zapis (`wydarzenie_zapisz_sie`, `_gotowka`,
  `wydarzenie_zapisz_osoby`). Niepełnoletni – błąd (podpowiedź `niepelnoletni`), cały zapis cofnięty, miejsce w puli.
  Wiek nieznany – błąd z podpowiedzią `potwierdz_wiek`; strona pyta „Czy masz ukończone 18 lat?” i po „OK” wywołuje
  `oswiadcz_pelnoletnosc()` (tabela `pelnoletnosc_oswiadczenia`: klubowicz tylko przez funkcję, administrator
  odczyt i usunięcie). Znana data urodzenia ma pierwszeństwo przed oświadczeniem.
- Bez zmian: osoba dopisana przez administratora może zapłacić; dodatkowe osoby (bez konta) – bez sprawdzania.
- Wyzwalacz `wydarzenia_umowy_pelnoletnosc` (BEFORE UPDATE OF status): umowy obozu nie podpisze sam klubowicz,
  którego PESEL wskazuje na mniej niż 18 lat w dniu rozpoczęcia.
Robot: `ONLY_WYDARZENIA_NIEPELNOLETNI` (flowWydarzeniaNiepelnoletni). Test SQL: dorosły, 15 lat (online, gotówka),
18 lat w dniu rozpoczęcia / dzień później, administrator dopisuje, wiek nieznany + oświadczenie, osoba dodatkowa, umowa.
Cofnięcie: `supabase/rollback/20261231276000_wydarzenia_niepelnoletni.sql`.
Decyzja właściciela (11.12.2026): zostaje jak jest – rodzic dopisuje dziecko tylko razem ze sobą.

## 11.12.2026 – Konto rodzinne, część 1: zaproszenia

Migracja `20261231278000_konto_rodzinne_zaproszenia.sql`. Klubowicz prosi o dostęp do konta innej osoby; ta osoba
akceptuje (z oświadczeniem, że przekazuje decydowanie kontem i odpowiada za działania) albo odrzuca.
- Tabela `konta_rodzinne` (właściciel konta, osoba zarządzająca, status, 7 dni na odpowiedź) i
  `konta_rodzinne_rejestr` (rejestr decyzji): RLS włączony, **brak uprawnień** dla anon/authenticated – wszystko przez
  funkcje `security definer`. Rejestr jest niezmienny (wyzwalacz blokuje UPDATE, DELETE i TRUNCATE dla każdego).
- Funkcje dla zalogowanych: `konto_rodzinne_szukaj` (imię i nazwisko, bez siebie, administratora i trenerów),
  `_popros`, `_odpowiedz` (akceptacja wymaga oświadczenia), `_zakoncz` (właściciel: odrzuć/wycofaj; zarządzający:
  anuluj/zrezygnuj), `_moje`, `_rejestr` (tylko strony powiązania i administrator); administrator: `_admin`, `_admin_usun`.
- Nie można prosić o dostęp do konta administratora ani trenera (`konto_rodzinne_sluzbowe` – sprawdzane przy prośbie
  i przy akceptacji). Limit 5 (oczekujące + aktywne) dla każdej osoby w każdą stronę.
- Funkcje pomocnicze (`_nazwa`, `_sluzbowe`, `_zapisz_rejestr`, `_wygas`, `_opis`) bez dostępu z zewnątrz.
Część 1 nie daje jeszcze żadnego dostępu do cudzych danych – przełączanie kont to część 2.
Cofnięcie: `supabase/rollback/20261231278000_konto_rodzinne_zaproszenia.sql` (tabele zostają).

## 11.12.2026 – Konto rodzinne, część 2: przełączanie kont

Migracja `20261231279000_konto_rodzinne_przelaczanie.sql` + funkcja serwerowa (Edge Function)
`supabase/functions/konto-rodzinne-przelacz`. Osoba z **aktywnym** dostępem przełącza się na konto właściciela
(strona główna „Przełącz użytkownika” albo profil → „Przełącz na to konto”) i widzi aplikację dokładnie tak, jak
właściciel – z jego uprawnieniami, nie większymi.
- Jak to działa: funkcja serwerowa sprawdza zalogowaną osobę, wywołuje `konto_rodzinne_przelacz_start` (aktywne
  powiązanie, właściciel nie jest kontem służbowym, osoba nie jest już przełączona), tworzy sesję logowania na konto
  właściciela i zapisuje ją przez `konto_rodzinne_przelacz_zapisz` (tabela `konta_rodzinne_sesje` + wpis
  „przełączenie” w rejestrze). Obie funkcje tylko dla `service_role`. Klucz serwisowy jest wyłącznie w funkcji
  serwerowej (Supabase dodaje go sam), nigdy w przeglądarce.
- Własna sesja osoby zarządzającej czeka w przeglądarce (`localStorage`, klucz `fm_konto_rodzinne_powrot`);
  „Wróć na swoje konto” (`konto_rodzinne_powrot`) kończy sesję przełączenia, usuwa ją z `auth.sessions`
  (stary token przestaje działać) i przywraca własną sesję. Wylogowanie na cudzym koncie najpierw wraca na swoje.
- **Strażnik zapytań** `konto_rodzinne_straznik` (`pgrst.db_pre_request` roli `authenticator`): przy każdym zapytaniu
  do API sprawdza, czy sesja jest przełączeniem. Zakończone (wycofanie przez właściciela, rezygnacja, usunięcie
  powiązania, powrót) → błąd 401 od razu, bez czekania na wygaśnięcie tokenu. Aktywne → blokada funkcji konta
  rodzinnego (`_szukaj`, `_popros`, `_odpowiedz`, `_zakoncz`) – na cudzym koncie nie da się zmieniać jego ustawień
  konta rodzinnego ani przełączać dalej. Zwykłe sesje: jedno zapytanie po indeksie (klucz główny), nic więcej.
- Wyzwalacz `konta_rodzinne_po_zmianie`: gdy powiązanie przestaje być aktywne albo zostaje usunięte, wszystkie jego
  sesje przełączenia są kończone i usuwane z `auth.sessions`.
- Na cudzym koncie aplikacja: nie zmienia hasła (strona zmiany hasła odmawia), nie zapisuje powiadomień push,
  pokazuje stały pasek „Jesteś na koncie: …” i co minutę (oraz po powrocie do okna) sprawdza, czy dostęp trwa.
- Tabela `konta_rodzinne_sesje`: RLS włączony, brak uprawnień dla anon/authenticated; `konto_rodzinne_sesja`
  (zalogowani) zwraca tylko stan bieżącej sesji.
Cofnięcie: `supabase/rollback/20261231279000_konto_rodzinne_przelaczanie.sql` – **najpierw** wyłącza strażnika
(`alter role authenticator reset pgrst.db_pre_request`), potem usuwa funkcje; tabela sesji zostaje.

## 11.12.2026 – Konto rodzinne, część 3: ślad „X w imieniu Y”

Migracja `20261231280000_konto_rodzinne_w_imieniu.sql`. Gdy osoba przełączona na cudze konto (część 2) wykonuje
operację na koncie, płaci, podpisuje umowę / umowę na wydarzenie / aneks albo składa lub cofa wypowiedzenie, baza
zapisuje przy tym rekordzie, kto naprawdę działał, i dodaje wpis do rejestru konta rodzinnego („X w imieniu Y: …”).
- Kolumna `w_imieniu` (jsonb: kto, kto_id, wlasciciel, wlasciciel_id, powiazanie_id) w tabelach `transakcje`,
  `autopay_transakcje`, `umowy`, `wydarzenia_umowy`, `wydarzenia_aneksy`, `umowy_wypowiedzenia`.
- Ślad ustawiają **wyłącznie wyzwalacze w bazie** na podstawie sesji przełączenia (`konto_rodzinne_w_imieniu`).
  Wartość podana z przeglądarki (anon/authenticated) jest zastępowana; po podpisie ślad umowy nie zmienia się.
  Gotowy ślad może przekazać tylko serwer (rola `service_role` albo zadania bez tokenu): start płatności online
  (`/api/autopay/init` pobiera ślad z sesji osoby płacącej) i potwierdzenie z banku (operacje z numerem zamówienia
  w opisie albo zapisane w tej samej transakcji co zmiana statusu płatności dostają ślad płatności).
- Operacja dotycząca innej osoby wykonana w trakcie przełączenia (np. awans kogoś z listy rezerwowej) nie dostaje
  śladu – tylko rekordy właściciela konta.
- Ślad nigdy nie blokuje płatności ani podpisu (błędy przy jego zapisie są pomijane).
- Widać go: raport Transakcje, historia operacji w profilu klienta, portfel, PDF umowy / umowy na wydarzenie /
  aneksu („Podpisał(a) przez konto rodzinne”), rejestr konta rodzinnego (wpisy wyróżnione).
Cofnięcie: `supabase/rollback/20261231280000_konto_rodzinne_w_imieniu.sql` (kolumny zostają).

## 12.12.2026 – Medicover: wyjątek dla wybranej osoby

Migracja `20261231281000_medicover_wyjatki.sql` (decyzja właściciela, jednorazowo). Nowa tabela `medicover_wyjatki`
(klient_id, chroniony_do, powod): RLS włączony, brak uprawnień dla `anon`/`authenticated` – wpis dodaje się tylko
na serwerze, po zgodzie właściciela. `medicover_do_usuniecia` pomija osobę z wpisem, dopóki `chroniony_do` ≥ dziś
(ani 7 dni bez zapisu, ani 10 dni bez obecności); od następnego dnia działają zwykłe zasady. `medicover_usun`,
harmonogram i strażnik profilu bez zmian. Robot (`ONLY_MEDICOVER=1`) sprawdza, że gość, klubowicz i administrator
z aplikacji nie czytają ani nie dopisują wyjątku.
Cofnięcie: `supabase/rollback/20261231281000_medicover_wyjatki.sql` (tabela zostaje).

## 12.12.2026 – Medicover: ramka przy karnecie w profilu klubowicza + ochrona konkretnego karnetu

Migracja `20261231282000_medicover_ochrona_karnetu.sql`.
- `medicover_wyjatki` dostaje `karnet_id` (klucz: klient + karnet) i `zmieniono`; istniejący wpis został przypięty do
  aktualnego karnetu Medicover tej osoby. `medicover_do_usuniecia` pomija tylko karnet z ważną ochroną – nowy karnet
  Medicover jej nie dziedziczy.
- `medicover_stan(p_klient_id)` (tylko admin, `is_admin()`, inaczej błąd 42501): dla każdego karnetu Medicover –
  zakup, ostatni trening, najbliższy zapis, ochrona, dzień usunięcia przez automat, jeśli nie będzie treningu (te same
  zasady co automat), powód.
- `medicover_ochrona_ustaw(p_klient_id, p_karnet_id, p_chroniony_do)` (tylko admin): ustawia albo (null) zdejmuje
  ochronę karnetu; data od dziś do roku naprzód; wpis w `transakcje` („medicover_ochrona”).
- Profil klubowicza (panel admina): ramka „Medicover – automat usuwania” w karcie karnetu Medicover
  (`src/components/MedicoverAutomat.tsx`).
Robot (`ONLY_MEDICOVER=1`): klubowicz nie odczyta dat i nie ustawi ochrony; admin widzi ramkę z datą z bazy, ustawia
i zdejmuje ochronę, oba kroki w historii.
Cofnięcie: `supabase/rollback/20261231282000_medicover_ochrona_karnetu.sql` + wycofanie PR (tabela zostaje).

## 12.12.2026 – Etap 3i: rejestracja z karnetem 0 PLN (Medicover) przez bazę

Dotąd strona `/rejestracja-karnet` przy karnecie 0 PLN zapisywała nowy profil od razu z karnetem, „Cena”, „Wygasa” i wpisem
historii – wprost z telefonu (jedyny taki zapis klubowicza w obserwacji od 07.12). Teraz profil powstaje bez karnetu,
a karnet przypisuje baza tą samą funkcją co zakup w zakładce Karnet (`karnet_kup_portfelem`: cena z oferty, ważność,
zasady Medicover, wpis „Aktywacja bezpłatnego karnetu: … (rejestracja…)” w `transakcje`). Gdy baza odmówi – konto zostaje,
klubowicz widzi komunikat, a administrator wiadomość na czacie i push „karnet NIE został przypisany – przypisz ręcznie”.
Płatne karnety – bez zmian (aktywują się po płatności online). Bez migracji. Robot: `flowRejestracjaBezDlugu`
(`ONLY_REJESTRACJA_KARNET=1`) – nowy punkt „karnet przypisała baza, nie telefon”. Cofnięcie: wycofanie PR.

## 12.12.2026 – Etap 3j: rata umowy z zakładki Portfel przez bazę

Przycisk „Opłać z portfela” w zakładce Portfel (rozliczenie umowy 12M) zapisywał wprost z telefonu portfel, listę
karnetów (rata, ważność), „opłacona do”, zdjęcie blokady i wpis historii – bez żadnego sprawdzenia w bazie. Teraz woła
tę samą funkcję co zakładka Karnet (`karnet_przedluz_portfelem`): baza sama ustala kolejną ratę, ważność i „opłacona
do”, sprawdza cenę z umową, pobiera portfel (bez długu, bonus pierwszy), zdejmuje blokadę za brak wpłaty, zapisuje
historię (`oplata_raty_12m`) i odrzuca podwójne kliknięcie. Gdy funkcji brak – po staremu. Bez migracji.
Robot: `flowKarnetPrzedluzPortfelem` (`ONLY_KARNET_PRZEDLUZ=1`) – krok 4 „rata umowy z zakładki Portfel przez bazę”
(w tym: brak wpisu w `klienci_zmiany_obserwacja`). Cofnięcie: wycofanie PR.

## 12.12.2026 – Transakcje → „Obozy / wydarzenia”: karta rozliczenia obozu (VAT marża)

Nowa zakładka w Transakcjach (tylko administrator): wybór turnusu i karta dla księgowości – dane turnusu (nazwa,
miejsce, termin), uczestnicy (należne / otrzymane), każda wpłata i zwrot z datą, formą i numerem paragonu, raporty
z kasy fiskalnej, koszty pomniejszające marżę (faktury, nr KSeF), zwroty / rezygnacje / korekty oraz wyliczenie:
sprzedaż brutto − koszty = marża brutto, VAT = marża × 23/123. Przycisk „Drukuj kartę / PDF”.
Migracja `20261231283000_wydarzenia_rozliczenie_obozu.sql`:
- `wydarzenia_ksiega` – księga wpłat i zwrotów turnusu. Wiersze dopisują wyzwalacze (bez zmian w funkcjach płatności):
  zmiana `wplacono` / `wplacono_online` / `wplacono_gotowka` uczestnika (online, gotówka, cofnięcie, zwrot nadpłaty),
  płatność online po rezygnacji, „Zwrócone” przy rezygnacji i przy umowie bez podpisu. Wpłaty sprzed karty dopisane
  raz jako „przeniesione” (data i forma do uzupełnienia). Strażnik: automatycznej kwoty nie zmienia ani nie usuwa nikt
  (tylko paragon i opis; przy przeniesionych także data i forma); ręczne wpisy administratora – zawsze z opisem.
- `wydarzenia_koszty`, `wydarzenia_raporty_kasy`, `wydarzenia_rozliczenia` (miejsce, uwagi).
RLS: wszystkie cztery tabele – tylko administrator (`is_admin()`); klubowicz i trener nic nie widzą.
Robot: `flowKartaObozu` (`ONLY_KARTA_OBOZU=1`). Cofnięcie: `supabase/rollback/20261231283000_wydarzenia_rozliczenie_obozu.sql`
+ wycofanie PR.

## 12.12.2026 – Portfel: poprawki strony (umowa w przedłużeniu, 12 / 12, historia, odświeżanie)

Bez migracji – tylko strona `src/app/portfel/page.tsx`:
- Umowa z podpisanym przedłużeniem: kwota i rata jak w zakładce Karnet i w bazie (`krokPrzedluzenia` →
  prorata albo rata 1 / 12 nowej umowy), także w płatności online (rozliczenie z tą ceną).
- Umowa w całości opłacona (np. 12 / 12, trwa bonus) – bez przycisków płatności; przy dniach zawieszenia wskazówka
  „Aktywuj bonus” w zakładce Karnet.
- Usunięta stara ścieżka „Opłać z portfela” zapisująca portfel i karnety wprost z telefonu (gdy brak funkcji w bazie) –
  teraz zawsze `karnet_przedluz_portfelem`, inaczej komunikat. Usunięte zakładanie profilu z telefonu (insert do
  `klienci`, zawsze odrzucany) i martwy baner „Przerwanie ciągłości (automatyczne przedłużenie)”.
- Historia: „+” i zielony kolor dla wpływów (doładowanie, spłata, bonus, zwrot), „−” dla płatności; płatność online
  pokazywana raz, gdy numer zamówienia (BUY-, EXT-, SHOP-, RED-, TSHIRT-, WYD-…) jest już w opisie transakcji.
- Po powrocie z bramki (`status=success`) dane wczytują się ponownie po 3, 8 i 20 s oraz po powrocie do karty.
Robot: `flowPortfelUmowa` (`ONLY_PORTFEL_UMOWA=1`). Cofnięcie: wycofanie PR.

## 12.12.2026 – Strażnik portfela: stan portfela zmienia z aplikacji tylko administrator

Migracja `20261231284000_klienci_portfel_straznik.sql` – wyzwalacz `klienci_portfel_straznik_trg` (BEFORE INSERT / UPDATE
na `klienci`, funkcja bez `security definer`):
- Działa tylko dla zapytań wysłanych wprost z aplikacji (rola `authenticated` / `anon`). Funkcje w bazie
  (`karnet_przedluz_portfelem`, `portfel_zmien_admin`, zakupy, zwroty…) i serwer (Autopay, automaty) – bez zmian.
- Administrator (`is_admin()`) – bez zmian.
- Klubowicz i trener: zmiana „Portfel”, `portfel` albo `portfel_bonus` → odmowa (403, komunikat po polsku).
  Ta sama kwota zapisana inaczej (np. „100 PLN” / „100.00 PLN”) przechodzi, więc zapis innych danych profilu działa.
- Nowy profil (rejestracja) musi zaczynać z pustym portfelem.
Robot: `flowPortfelStraznik` (`ONLY_PORTFEL_STRAZNIK=1`). Cofnięcie:
`supabase/rollback/20261231284000_klienci_portfel_straznik.sql` + wycofanie PR.

## 12.12.2026 – Płatności (transakcje): zmienia i usuwa z aplikacji tylko administrator

Migracja `20261231285000_transakcje_zmiana_tylko_admin.sql` – zasady `transakcje_zmiana` (UPDATE) i `transakcje_usuwanie`
(DELETE) tylko dla `is_admin()`. Dotąd mógł to zrobić także trener (każdy wpis) i klubowicz (swoje wpisy).
Bez zmian: odczyt (swoje / trener / admin), dodawanie, funkcje w bazie (security definer) i serwer (klucz serwera).
W aplikacji jedyne bezpośrednie usuwanie płatności jest przy usuwaniu klienta w panelu administratora.
Robot: `flowTransakcjeTylkoAdmin` (`ONLY_TRANSAKCJE_ADMIN=1`). Cofnięcie:
`supabase/rollback/20261231285000_transakcje_zmiana_tylko_admin.sql` + wycofanie PR.

## 12.12.2026 – Dziennik zapisów (booking_logs): czyta tylko administrator i trener

Migracja `20261231286000_booking_logs_odczyt_admin_trener.sql`:
- odczyt `booking_logs` (zasada `booking_logs_odczyt`) – tylko `is_admin()` / `is_trener()`; dotąd każdy zalogowany
  (klubowicz widział m.in. kto się zapisał, wypisał, kto ma blokadę). Dopisywanie wpisów – bez zmian.
- `grafik_przywrocone_klucze()` (security definer) – klucze zajęć ręcznie przywróconych przez administratora; grafik
  klubowicza nadal pokazuje je jako nieodwołane.
- `zajecia_odwolanie_zablokowane(klucze)` (security definer) – tylko „tak / nie”: czy zajęcia były już odwołane
  automatycznie albo przywrócone (ochrona przed ponownym odwołaniem w przeglądarce).
Strona `src/app/page.tsx` korzysta z tych funkcji; gdy ich brak – czyta dziennik po staremu.
Robot: `flowDziennikZapisow` (`ONLY_DZIENNIK_ZAPISOW=1`). Cofnięcie:
`supabase/rollback/20261231286000_booking_logs_odczyt_admin_trener.sql` + wycofanie PR.
