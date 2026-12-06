// Łącznik HYROX dla trenera AI (Claude „custom connector”) – serwer MCP (Streamable HTTP, odpowiedzi JSON).
// Adres: /api/mcp/<tajny_klucz_zawodnika>. Klucz rozpoznaje zawodnika; dostęp tylko do jego danych, tylko do odczytu
// (plus odświeżenie danych z Garmina). Grafik klubu: bez nazwisk innych klubowiczów.
import { NextResponse } from 'next/server';
import { zawodnikDlaKlucza } from '@/lib/hyroxAI/lacznik';
import { raportDlaAI, szczegolyTreningu } from '@/lib/hyroxAI/raportAI';
import { grafikDlaAI } from '@/lib/hyroxAI/grafik';
import { historiaBiegow } from '@/lib/hyroxAI/biegi';
import { plikiZawodnika } from '@/lib/hyroxAI/pliki';
import { rozpoznajWywolanie, sekcjaNarzedzi } from '@/lib/hyroxAI/posrednik';
import { pobierzDlaZawodnika } from '@/lib/garmin/pobieranie';
import { supabaseSerwer } from '@/lib/supabaseSerwer';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WERSJE = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const NARZEDZIA = [
  {
    name: 'pobierz_dane_hyrox',
    title: 'Pobierz moje dane treningowe (HYROX)',
    description: 'Zwraca aktualne dane zawodnika z aplikacji Forma Marzeń: zawody, do których się przygotowuje (data, miejsce, dni i tygodnie do startu, kategoria, godzina startu), regeneracja i telemetria z zegarka Garmin (dziś, średnia ostatniego tygodnia nd–sb, średnia 30 dni), jedzenie z Fitatu (kcal, białko, węglowodany, tłuszcz), model obciążeń (CTL/ATL/TSB, VO2max, LTHR/HRmax, EF, dryf), strefy tętna, dane dzień po dniu z 30 dni, aktywności z 14 dni, waga i skład ciała (90 dni), DOMS/RPE, plany treningowe i lista plików dodanych przez zawodnika (otwierasz je narzędziem pliki_zawodnika), a przy celu „Bieg”: rekordy życiowe, historia prognoz czasów i VO2max, tygodnie biegowe z 6 miesięcy, miesiące z 12 miesięcy, długie biegi (od 20 km) z całej historii i – za zgodą – dane cyklu. Używaj zawsze, gdy potrzebujesz danych o treningu, regeneracji lub formie.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'szczegoly_treningu',
    title: 'Szczegóły treningu (okrążenia, zapis tętna)',
    description: 'Zwraca szczegóły jednego treningu prosto z Garmina: podsumowanie (TE, główna korzyść, RPE i odczucie z zegarka, kadencja, długość kroku, moc), czas w strefach z pełnego zapisu tętna, okrążenia (tętno śr. i maks., tempo, kadencja, moc), zapis tętna co ok. 10 s oraz serie siłowe (ćwiczenie, powtórzenia, ciężar). Parametr id = wartość z kolumny ID w tabeli aktywności z narzędzia pobierz_dane_hyrox. Id = „plik-7” otwiera plik nr 7 dodany przez zawodnika, a „@nazwa_narzedzia {json}” wywołuje inne narzędzie łącznika (lista na końcu pobierz_dane_hyrox).',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'ID treningu z tabeli aktywności' } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'historia_biegow',
    title: 'Historia biegów (kilometry, przewyższenia, pogoda, zwolnienie)',
    description: 'Historia biegów zawodnika z Garmina: wszystkie biegi z ostatnich 12 miesięcy i wszystkie biegi od 20 km z całej historii zegarka. Z parametrem id – jeden bieg: tempo, tętno, kadencja i podbiegi/zbiegi na każdym kilometrze, szacowany moment zwolnienia, połowy biegu, pogoda, utrata potu i wszystkie dane aktywności z Garmina. Bez id – lista biegów z filtrami: od / do (RRRR-MM-DD), min_km (np. 20), szukaj (fragment nazwy, np. „Kocioł”). Wykresy i zapis tętna co kilka sekund: szczegoly_treningu z tym samym ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID biegu (z tabeli długich biegów albo z listy)' },
        od: { type: 'string', description: 'Od dnia, RRRR-MM-DD' },
        do: { type: 'string', description: 'Do dnia, RRRR-MM-DD' },
        min_km: { type: 'number', description: 'Minimalny dystans w km' },
        szukaj: { type: 'string', description: 'Fragment nazwy biegu' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'pliki_zawodnika',
    title: 'Pliki dodane przez zawodnika (FIT, GPX, TCX, zrzuty ekranu)',
    description: 'Pliki, które zawodnik dodał w aplikacji (okienko „Pliki i zrzuty ekranu”): eksporty treningów ze Stravy / zegarka (FIT, GPX, TCX), zrzuty ekranu i pliki tekstowe. Bez id – lista wszystkich plików (ID, dzień dodania, nazwa, rodzaj) z filtrami od / do (RRRR-MM-DD) i szukaj (fragment nazwy). Z parametrem id – zawartość pliku: dla FIT/GPX/TCX analiza treningu (podsumowanie, kilometry z tempem i tętnem, czas w przedziałach tętna, okrążenia, serie siłowe, długości basenu, zapis w czasie), zdjęcie jako obraz, plik tekstowy jako tekst.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'number', description: 'ID pliku z listy' },
        od: { type: 'string', description: 'Od dnia dodania, RRRR-MM-DD' },
        do: { type: 'string', description: 'Do dnia dodania, RRRR-MM-DD' },
        szukaj: { type: 'string', description: 'Fragment nazwy pliku' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sprawdz_grafik',
    title: 'Sprawdź grafik zajęć klubu',
    description: 'Zwraca grafik zajęć grupowych klubu Forma Marzeń na 7 dni (data, godziny, nazwa zajęć, trener, liczba zapisanych i limit, odwołania) i zaznacza, na które zajęcia zapisany jest zawodnik (oraz jego obecność na zajęciach, które już minęły). Podaje też, czy zawodnik trenuje personalnie (stałe dni i godziny), czy na zajęciach grupowych. Używaj przy planowaniu treningów na kolejny tydzień. Parametr od (opcjonalny) = pierwszy dzień RRRR-MM-DD; bez niego – najbliższy tydzień planu (od niedzieli).',
    inputSchema: { type: 'object', properties: { od: { type: 'string', description: 'Pierwszy dzień tygodnia, RRRR-MM-DD (opcjonalnie)' } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'odswiez_dane_garmin',
    title: 'Odśwież dane z Garmin Connect',
    description: 'Pobiera najnowsze dane z zegarka Garmin do aplikacji (gdy dane z pobierz_dane_hyrox są nieaktualne). Można używać najwyżej raz na 10 minut. Po odświeżeniu wywołaj ponownie pobierz_dane_hyrox.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, idempotentHint: true },
  },
];

type Zapytanie = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const odp = (id: Zapytanie['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
const blad = (id: Zapytanie['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const tekst = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

async function wywolajNarzedzie(klientId: number, nazwa: string, arg: Record<string, unknown>) {
  if (nazwa === 'pobierz_dane_hyrox') return tekst(`${await raportDlaAI(klientId)}\n${sekcjaNarzedzi(NARZEDZIA)}`);
  if (nazwa === 'sprawdz_grafik') return tekst(await grafikDlaAI(klientId, arg?.od));
  if (nazwa === 'szczegoly_treningu') {
    // furtka dla rozmów rozpoczętych przed dodaniem nowszych narzędzi: id = „@nazwa {json}” albo „plik-7”
    const posr = rozpoznajWywolanie(String(arg?.id || ''));
    if (posr) {
      if ('blad' in posr) return tekst(posr.blad, true);
      if (posr.nazwa === 'szczegoly_treningu' || !NARZEDZIA.some(n => n.name === posr.nazwa)) {
        return tekst(`Nie ma narzędzia „${posr.nazwa}”. Dostępne: ${NARZEDZIA.map(n => n.name).filter(n => n !== 'szczegoly_treningu').join(', ')}.`, true);
      }
      return wywolajNarzedzie(klientId, posr.nazwa, posr.arg);
    }
    return tekst(await szczegolyTreningu(klientId, String(arg?.id || '')));
  }
  if (nazwa === 'historia_biegow') return tekst(await historiaBiegow(klientId, arg));
  if (nazwa === 'pliki_zawodnika') return plikiZawodnika(klientId, arg);
  if (nazwa === 'odswiez_dane_garmin') {
    const { data: g } = await supabaseSerwer().from('hyrox_garmin').select('ostatnia_proba_at').eq('klient_id', klientId).maybeSingle();
    if (!g) return tekst('Zawodnik nie ma połączonego konta Garmin w aplikacji Forma Marzeń.', true);
    const minut = g.ostatnia_proba_at ? (Date.now() - new Date(g.ostatnia_proba_at).getTime()) / 60000 : 999;
    if (minut < 10) return tekst(`Dane odświeżano ${Math.floor(minut)} min temu – kolejne odświeżenie możliwe za ${Math.ceil(10 - minut)} min. Użyj pobierz_dane_hyrox.`);
    try {
      const w = await pobierzDlaZawodnika(klientId);
      return tekst(`Odświeżono dane z Garmina (${w.zakres}, dni z danymi: ${w.dni}, aktywności: ${w.aktywnosci}). Wywołaj teraz pobierz_dane_hyrox.`);
    } catch (e) {
      return tekst(`Nie udało się odświeżyć danych z Garmina: ${e instanceof Error ? e.message : 'błąd'}`, true);
    }
  }
  return null;
}

export async function POST(request: Request, { params }: { params: Promise<{ klucz: string }> }) {
  const { klucz } = await params;
  let klientId: number | null = null;
  try { klientId = await zawodnikDlaKlucza(klucz); } catch { klientId = null; }
  if (!klientId) return NextResponse.json(blad(null, -32001, 'Nieprawidłowy lub wyłączony łącznik.'), { status: 404 });

  let z: Zapytanie;
  try { z = await request.json(); } catch { return NextResponse.json(blad(null, -32700, 'Nieprawidłowy JSON.'), { status: 400 }); }
  if (Array.isArray(z)) return NextResponse.json(blad(null, -32600, 'Paczki zapytań nie są obsługiwane.'), { status: 400 });

  // powiadomienia (bez id) – tylko potwierdzamy
  if (z.id === undefined || z.id === null) return new NextResponse(null, { status: 202 });

  switch (z.method) {
    case 'initialize': {
      const chce = String(z.params?.protocolVersion || '');
      return NextResponse.json(odp(z.id, {
        protocolVersion: WERSJE.includes(chce) ? chce : WERSJE[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'forma-marzen-hyrox', title: 'Forma Marzeń – HYROX', version: '1.0.0' },
        instructions: 'Dane treningowe zawodnika HYROX albo biegacza z aplikacji klubu Forma Marzeń (zawody i odliczanie do startu, zegarek Garmin, DOMS/RPE, plany, rodzaj treningu: personalny albo grupowy, cel przygotowań: HYROX albo bieg). Używaj pobierz_dane_hyrox, gdy potrzebujesz aktualnych danych, historia_biegow do analizy wcześniejszych biegów (kilometry, przewyższenia, pogoda), pliki_zawodnika do otwarcia plików dodanych przez zawodnika (treningi FIT/GPX/TCX ze Stravy lub zegarka, zrzuty ekranu), a sprawdz_grafik przy planowaniu kolejnego tygodnia (grafik zajęć klubu i zapisy zawodnika).',
      }));
    }
    case 'ping':
      return NextResponse.json(odp(z.id, {}));
    case 'tools/list':
      return NextResponse.json(odp(z.id, { tools: NARZEDZIA }));
    case 'tools/call': {
      const nazwa = String(z.params?.name || '');
      const arg = (z.params?.arguments as Record<string, unknown>) || {};
      try {
        const wynik = await wywolajNarzedzie(klientId, nazwa, arg);
        if (!wynik) return NextResponse.json(blad(z.id, -32602, `Nieznane narzędzie: ${nazwa}`));
        return NextResponse.json(odp(z.id, wynik));
      } catch (e) {
        return NextResponse.json(odp(z.id, tekst(`Błąd: ${e instanceof Error ? e.message : 'nieznany'}`, true)));
      }
    }
    case 'resources/list':
      return NextResponse.json(odp(z.id, { resources: [] }));
    case 'prompts/list':
      return NextResponse.json(odp(z.id, { prompts: [] }));
    default:
      return NextResponse.json(blad(z.id, -32601, `Nieobsługiwana metoda: ${z.method}`));
  }
}

export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}

export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}
