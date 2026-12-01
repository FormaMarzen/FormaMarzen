# Forma Marzeń – aplikacja klubu

Aplikacja internetowa klubu Forma Marzeń. Klienci zapisują się w niej na zajęcia, kupują karnety i płacą online. Obsługa klubu zarządza w niej grafikiem, klientami i raportami.

## Z czego się składa

| Element | Do czego służy |
|---|---|
| **Next.js 16** (React 19, Tailwind 4) | sama aplikacja – strony i logika |
| **Supabase** | baza danych (klienci, karnety, zapisy, płatności) i logowanie |
| **Autopay** | płatności online |
| **Web Push** | powiadomienia na telefon |
| **Vercel** | publikowanie aplikacji w internecie (automatycznie po zmianie w gałęzi `main`) |

## Najważniejsze części

- **Dla klientów:** grafik i zapisy (`grafik`, `moje-zapisy`), karnety (`karnet`, `oferta-karnetow`, `rejestracja-karnet`), portfel, wydarzenia, wyzwania, program ambasadorski, sklep.
- **Dla obsługi klubu:** raporty (`raporty/*`), ustawienia klubu (`ustawienia/*`), komunikacja i ogłoszenia (`komunikacja/*`).
- **Serwer (API):** webhook i start płatności Autopay (`api/autopay/*`), wysyłka powiadomień (`api/push/send`), kalendarz (`api/calendar`).

Kod stron jest w `src/app/`, wspólne elementy w `src/components/`.

## Zmienne środowiskowe

Ustawione w Vercelu (Settings → Environment Variables). Lokalnie wpisuje się je do pliku `.env.local`, którego **nie wolno** dodawać do repozytorium.

| Zmienna | Opis |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | adres projektu Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | publiczny klucz Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | tajny klucz Supabase z pełnym dostępem (tylko serwer) |
| `AUTOPAY_URL`, `AUTOPAY_SERVICE_ID`, `AUTOPAY_HASH_KEY`, `AUTOPAY_HASH_SEPARATOR` | konfiguracja płatności Autopay |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | klucze powiadomień push |

## Uruchomienie na komputerze

```bash
npm install
npm run dev      # aplikacja pod http://localhost:3000
npm run build    # sprawdzenie, czy wszystko się buduje
npm run lint     # sprawdzenie jakości kodu
```

## Zasady pracy

- Zmiany powstają na osobnej gałęzi, a do `main` trafiają dopiero po sprawdzeniu na wersji podglądowej.
- Zmiany w płatnościach, rabatach i karnetach testujemy szczególnie dokładnie (Autopay w trybie testowym).
