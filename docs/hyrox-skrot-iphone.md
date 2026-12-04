# HYROX – Apple Watch przez Skrót na iPhonie (wersja testowa)

Apple nie udostępnia danych z aplikacji **Zdrowie** przez internet – może je przeczytać tylko program **na telefonie**.
Dlatego używamy bezpłatnej aplikacji **Skróty** (jest na każdym iPhonie): Skrót czyta dane z ostatnich 7 dni i wysyła je do aplikacji klubu.

| Co przychodzi z telefonu | Gdzie w aplikacji klubu |
|---|---|
| Tętno spoczynkowe | RHR (to samo pole co z Garmina) |
| HRV (Apple mierzy SDNN – inaczej niż Garmin) | „Apple (SDNN)” pod kafelkiem HRV i w raporcie dla trenera AI |
| Sen z fazami (głęboki, REM, podstawowy, przebudzenia) | Sen (to samo pole co z Garmina; bez „wyniku snu”) |
| Kroki | raport dla trenera AI |
| Kalorie aktywne + spoczynkowe | Bilans kcal (CPM) |
| VO2max | raport dla trenera AI („VO2max (Apple)”) |

Treningi (bieg, siłownia…) na razie **nie** przychodzą – najpierw sprawdzamy, co telefon faktycznie wysyła.

---

## Krok 1 – właściciel: zbuduj Skrót raz (na swoim iPhonie)

Nazwy w Skrótach mogą się trochę różnić zależnie od wersji iOS – w nawiasach nazwy angielskie.
Akcje dodajesz przyciskiem wyszukiwania na dole edytora.

**1. Nowy skrót** → nazwa: `Forma Marzeń – Zdrowie`.

**2. Klucz zawodnika**
- akcja **Tekst** (Text) → wpisz na razie `wklej-klucz`
- akcja **Ustaw zmienną** (Set Variable) → nazwa `klucz`

**3. Tętno spoczynkowe** – 6 akcji:
1. **Znajdź próbki zdrowotne** (Find Health Samples)
   - Typ: **Tętno spoczynkowe** (Resting Heart Rate)
   - dodaj filtr: **Data początkowa** · **w ciągu ostatnich** · **7 dni**
   - Sortuj według: **Data początkowa**, kolejność: **od najstarszych**, Limit: **wyłączony**
2. **Powtórz z każdym** (Repeat with Each) – wstaw do niego wynik z punktu 1
3. wewnątrz powtarzania: akcja **Tekst** z dokładnie takim wierszem (średniki między polami):
   `[Powtarzany element › Data początkowa];[Powtarzany element › Data końcowa];[Powtarzany element › Wartość]`
   - zmienną wstawiasz: stuknij w pole → „Powtarzany element” → stuknij w nią jeszcze raz → wybierz właściwość
   - przy obu datach stuknij w zmienną → **Format daty: ISO 8601** i włącz **Uwzględnij czas ISO 8601**
4. (koniec powtarzania – Skróty dodają same)
5. **Połącz tekst** (Combine Text) → „Wyniki powtarzania”, łącznik: **Nowe wiersze**
6. **Ustaw zmienną** → nazwa `tetno`

**4. Pozostałe dane** – najprościej: przytrzymaj blok z kroku 3 → **Duplikuj**, potem zmień w kopii **Typ** i **nazwę zmiennej**:

| Typ w „Znajdź próbki zdrowotne” | Dodatkowo | Nazwa zmiennej |
|---|---|---|
| Zmienność rytmu serca (Heart Rate Variability) | – | `hrv` |
| Sen (Sleep / Analiza snu) | – | `sen` |
| Kroki (Steps) | **Grupuj według: Dzień** | `kroki` |
| Energia aktywna (Active Energy) | **Grupuj według: Dzień** | `aktywna` |
| Energia spoczynkowa (Resting Energy) | **Grupuj według: Dzień** | `spoczynkowa` |
| VO₂ max | filtr: ostatnie **30** dni | `vo2max` |

**5. Wysłanie** – akcja **Pobierz zawartość URL** (Get Contents of URL):
- adres: `https://forma-marzen.vercel.app/api/hyrox/skrot/dane`
- rozwiń ustawienia (strzałka): **Metoda: POST**
- **Nagłówki** → dodaj: klucz `x-klucz`, wartość: zmienna `klucz`
- **Treść żądania: JSON** → dodaj pola typu **Tekst** (nazwa → zmienna):

| Nazwa pola (dokładnie tak) | Zmienna |
|---|---|
| `tetno_spoczynkowe` | `tetno` |
| `hrv` | `hrv` |
| `sen` | `sen` |
| `kroki` | `kroki` |
| `aktywna_energia` | `aktywna` |
| `spoczynkowa_energia` | `spoczynkowa` |
| `vo2max` | `vo2max` |

**6. Komunikat na telefonie**
- **Pobierz wartość ze słownika** (Get Dictionary Value) → klucz `komunikat`
- **Pokaż powiadomienie** (Show Notification) → ta wartość

**7. Pytanie o klucz przy dodawaniu Skrótu** (żeby każdy zawodnik wkleił swój):
- w edytorze stuknij **ⓘ** (Szczegóły) → **Konfiguracja** (Setup) → **Dodaj pytanie** (Add Question) → wskaż pole tekstowe z `wklej-klucz`
- pytanie: `Wklej klucz z aplikacji Forma Marzeń (zakładka HYROX)`

**8. Udostępnij** → **Kopiuj łącze iCloud**. Link wyślij zawodnikowi (opcjonalnie: dodaj go w Vercelu jako `NEXT_PUBLIC_SKROT_APPLE_LINK` – wtedy pojawi się w panelu zawodnika).

---

## Krok 2 – w aplikacji klubu (admin)

Zakładka **HYROX** → zawodnik → panel **„⌚ Apple Watch – Skrót na iPhonie”** → **Włącz i utwórz klucz** → **Kopiuj klucz**.
Klucz widać **tylko raz**. Zgubiony klucz = „Nowy klucz” (stary przestaje działać). Od teraz zawodnik widzi ten panel u siebie.

## Krok 3 – zawodnik (na swoim iPhonie)

1. Otwiera link do Skrótu → **Dodaj skrót** → wkleja swój klucz.
2. Uruchamia Skrót **raz ręcznie** → zezwala na dostęp do danych w Zdrowiu i na połączenie z `forma-marzen.vercel.app` (**Zawsze zezwalaj**).
   Na ekranie powinno pojawić się: „Forma Marzeń: zapisano 7 dni (…)”.
3. **Automatyzacja** (żeby działało samo): Skróty → **Automatyzacja** → **+** → **Aplikacja** → wybierz aplikację, którą otwiera codziennie
   (np. Strava albo Fitness) → **Jest otwarta** → **Uruchom natychmiast** → Skrót „Forma Marzeń – Zdrowie”.
   Dane Zdrowia są dostępne tylko przy odblokowanym telefonie – dlatego „gdy otworzę aplikację”, a nie „o godzinie”.

## Gdy coś nie działa

- Admin w panelu zawodnika ma **„Ostatnie przesłania z telefonu (diagnostyka)”** – widać dokładnie, co przyszło z telefonu (bez klucza).
  To wystarczy, żeby poprawić odczytywanie danych w aplikacji.
- „klucz nie działa” → utwórz nowy klucz i wklej go do Skrótu (w edytorze Skrótu, akcja Tekst na samej górze).
- „brak danych do zapisania” → w iPhonie: Ustawienia → Zdrowie → Dostęp do danych → Skróty – włącz wszystkie potrzebne rodzaje danych.

Wyłączenie: panel → **Wyłącz** (klucz i zapisane przesłania znikają, pobrane dane dzienne zostają).
