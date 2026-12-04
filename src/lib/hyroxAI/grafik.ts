/* eslint-disable @typescript-eslint/no-explicit-any -- wiersze grafiku to dowolny JSON z bazy (jak w automatach) */
// Grafik klubu dla trenera AI: zajęcia w wybranym tygodniu (tak jak na stronie głównej – z odwołaniami,
// zmianami godzin i zajęciami jednorazowymi) oraz zaznaczenie, na które zajęcia zapisany jest zawodnik.
// Tylko do odczytu. Innych klubowiczów pokazujemy wyłącznie jako liczbę zapisanych (bez nazwisk).
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { przygotuj, zajeciaDnia, type DaneGrafiku } from '@/lib/automaty/planer';
import { warszawaNaMs } from '@/lib/automaty/czas';
import { dodajDni, najblizszyTydzien } from '@/lib/hyrox';
import { DNI_TYGODNIA, KLUCZ_DNIA_Z_NUMERU, czyRodzajTreningu, poprawneTreningi, opisTreningow } from '@/lib/hyroxTreningi';

export type ZajeciaTygodnia = {
  data: string;            // RRRR-MM-DD
  dzien: string;           // np. „poniedziałek”
  start: string;
  koniec: string;
  nazwa: string;
  trener: string;
  limit: number | null;
  zapisanych: number;
  rezerwa: number;
  odwolane: boolean;
  minelo: boolean;         // zajęcia już się skończyły
  zawodnik: 'zapisany' | 'rezerwa' | null;
  obecnosc: 'obecny' | 'nieobecny' | null;
};

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const numerDnia = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).getUTCDay();
const nazwaDnia = (iso: string) => DNI_TYGODNIA.find(d => d.klucz === KLUCZ_DNIA_Z_NUMERU[numerDnia(iso)])?.nazwa || '';

/** Początek tygodnia: podana data (RRRR-MM-DD) albo najbliższy tydzień planu (od niedzieli). */
export function poczatekTygodnia(od?: unknown): string {
  return typeof od === 'string' && DATA.test(od) && !isNaN(Date.parse(od)) ? od : najblizszyTydzien().od;
}

/** Zajęcia z grafiku klubu w 7 dniach od daty `od` i status zawodnika na każdych z nich. */
export async function zajeciaTygodnia(klientId: number, od: string, teraz: Date = new Date()): Promise<ZajeciaTygodnia[]> {
  const db = supabaseSerwer();
  const daty = Array.from({ length: 7 }, (_, i) => dodajDni(od, i));
  // zapisy i nadpisania tylko z tych dni (klucz zajęć: „<id>_DD/MM”, czasem „<id>_D/M” albo „<id>_RRRR-MM-DD”)
  const wzorce = daty.flatMap(d => {
    const dzien = Number(d.slice(8, 10)), mies = Number(d.slice(5, 7));
    return [`class_key.like.*_${ddmm(d)}`, `class_key.like.*_${dzien}/${mies}`, `class_key.like.*_${d}`];
  }).join(',');
  const [sz, je, na, za] = await Promise.all([
    db.from('grafik_zajec').select('*'),
    db.from('zajecia_jednorazowe').select('*'),
    db.from('nadpisania_zajec').select('*').or(wzorce),
    db.from('zapisy_zajec').select('id, class_key, klient_id, status, obecny, nieobecny, created_at, waitlist_cutoff_minutes').or(wzorce),
  ]);
  const blad = sz.error || je.error || na.error || za.error;
  if (blad) throw new Error(`Nie udało się odczytać grafiku: ${blad.message}`);

  const dane: DaneGrafiku = {
    szablony: sz.data || [], jednorazowe: je.data || [], nadpisania: na.data || [], zapisy: za.data || [],
    zasady: null, logiPrzywrocen: [], logiStraznika: [],
  };
  const p = przygotuj(dane, Number(od.slice(0, 4)));
  const wynik: ZajeciaTygodnia[] = [];

  for (const data of daty) {
    const col = { key: KLUCZ_DNIA_Z_NUMERU[numerDnia(data)], date: ddmm(data) };
    for (const c of zajeciaDnia(col, p) as any[]) {
      if (c.isUsunięte) continue;
      // zajęcia jednorazowe z pełną datą z innego roku (ten sam dzień i miesiąc) – pomijamy
      if (c.isJednorazowe && c.fullDateStr && DATA.test(String(c.fullDateStr)) && c.fullDateStr !== data) continue;
      const lista: any[] = p.signups[c.classKey] || [];
      const moj = lista.find(s => Number(s.klient_id ?? s.id) === klientId);
      const koniec = String(c.end || c.start || '00:00');
      const [h, m] = koniec.split(':').map(Number);
      const koniecMs = warszawaNaMs(+data.slice(0, 4), +data.slice(5, 7), +data.slice(8, 10), h || 0, m || 0);
      wynik.push({
        data, dzien: nazwaDnia(data), start: String(c.start || ''), koniec: String(c.end || ''),
        nazwa: String(c.title || ''), trener: String(c.trainer || ''),
        limit: c.limit != null && !isNaN(Number(c.limit)) ? Number(c.limit) : null,
        zapisanych: lista.filter(s => s.status === 'zapisany').length,
        rezerwa: lista.filter(s => s.status === 'krzesełko').length,
        odwolane: !!c.isOdwołane,
        minelo: koniecMs < teraz.getTime(),
        zawodnik: moj ? (moj.status === 'krzesełko' ? 'rezerwa' : 'zapisany') : null,
        obecnosc: moj?.obecny ? 'obecny' : moj?.nieobecny ? 'nieobecny' : null,
      });
    }
  }
  return wynik.sort((a, b) => a.data.localeCompare(b.data) || a.start.localeCompare(b.start));
}

/** Rodzaj treningu zawodnika z bazy (null, gdy nie ustawiono albo baza jeszcze bez tej funkcji). */
export async function rodzajTreningu(klientId: number) {
  const { data, error } = await supabaseSerwer().from('hyrox_zawodnicy')
    .select('rodzaj_treningu, treningi_personalne').eq('klient_id', klientId).maybeSingle();
  if (error || !data) return { rodzaj: null, treningi: [] };
  return { rodzaj: czyRodzajTreningu(data.rodzaj_treningu) ? data.rodzaj_treningu : null, treningi: poprawneTreningi(data.treningi_personalne) };
}

// odmiana: 1 zajęcia, 2–4 zajęcia, 5+ zajęć (12–14 zajęć)
const liczbaZajec = (n: number) => (n === 1 || ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? 'zajęcia' : 'zajęć');

const opisZawodnika = (z: ZajeciaTygodnia) => {
  if (!z.zawodnik) return '–';
  const s = z.zawodnik === 'rezerwa' ? '🪑 lista rezerwowa' : '✅ zapisany';
  return z.obecnosc ? `${s}, ${z.obecnosc === 'obecny' ? 'był obecny' : 'nieobecny'}` : s;
};

/** Tekst (Markdown) dla narzędzia sprawdz_grafik. */
export async function grafikDlaAI(klientId: number, odArg?: unknown): Promise<string> {
  const od = poczatekTygodnia(odArg);
  const doDnia = dodajDni(od, 6);
  const [zajecia, r] = await Promise.all([zajeciaTygodnia(klientId, od), rodzajTreningu(klientId)]);
  const linie = [`# Grafik klubu Forma Marzeń: ${od} – ${doDnia}`];
  if (r.rodzaj === 'personalny') {
    linie.push(`Zawodnik trenuje **personalnie**${r.treningi.length ? `: ${opisTreningow(r.treningi)}` : ' (dni i godziny nie zostały wpisane)'}. Grafik zajęć grupowych poniżej – tylko informacyjnie.`);
  } else if (r.rodzaj === 'grupowy') {
    linie.push('Zawodnik trenuje na **zajęciach grupowych** – kolumna „Zawodnik” pokazuje, na które zajęcia jest zapisany.');
  } else {
    linie.push('Rodzaj treningu zawodnika (personalny / grupowy) nie został ustawiony w aplikacji.');
  }
  linie.push('Zapisy mogą się jeszcze zmienić (zawodnik może dopisać się lub wypisać). „Minęło” = zajęcia już się skończyły.', '',
    '| Data | Dzień | Godziny | Zajęcia | Trener | Zapisanych / limit | Rezerwa | Status | Zawodnik |',
    '|---|---|---|---|---|---|---|---|---|');
  for (const z of zajecia) {
    const status = z.odwolane ? '❌ odwołane' : z.minelo ? 'minęło' : 'w planie';
    linie.push(`| ${z.data} | ${z.dzien} | ${z.start}${z.koniec ? `–${z.koniec}` : ''} | ${z.nazwa} | ${z.trener || '–'} | ${z.zapisanych}${z.limit ? ` / ${z.limit}` : ''} | ${z.rezerwa || '–'} | ${status} | ${opisZawodnika(z)} |`);
  }
  if (!zajecia.length) linie.push('| – | – | – | brak zajęć w grafiku | | | | | |');
  const moje = zajecia.filter(z => z.zawodnik && !z.odwolane);
  linie.push('', moje.length
    ? `Zawodnik jest zapisany na ${moje.length} ${liczbaZajec(moje.length)} w tym tygodniu: ${moje.map(z => `${z.dzien} ${z.data.slice(8, 10)}.${z.data.slice(5, 7)} ${z.start} ${z.nazwa}${z.zawodnik === 'rezerwa' ? ' (rezerwa)' : ''}`).join('; ')}.`
    : 'Zawodnik nie jest zapisany na żadne zajęcia w tym tygodniu.');
  linie.push('Inny tydzień: wywołaj sprawdz_grafik z parametrem od = pierwszy dzień (RRRR-MM-DD).');
  return linie.join('\n');
}

/** Krótka sekcja do raportu pobierz_dane_hyrox. */
export async function sekcjaRodzajuTreningu(klientId: number): Promise<string[]> {
  const r = await rodzajTreningu(klientId);
  const linie = ['', '## 0. Rodzaj treningu w klubie'];
  if (r.rodzaj === 'personalny') {
    linie.push(`Trening **personalny** – stałe treningi w tygodniu: ${r.treningi.length ? opisTreningow(r.treningi) : 'nie wpisano dni i godzin'}.`);
    return linie;
  }
  if (r.rodzaj !== 'grupowy') {
    linie.push('Nie ustawiono (personalny / grupowy). Grafik klubu: narzędzie `sprawdz_grafik`.');
    return linie;
  }
  linie.push('Trening na **zajęciach grupowych** według grafiku klubu. Pełny grafik tygodnia (wszystkie zajęcia, liczba miejsc, odwołania): narzędzie `sprawdz_grafik`.');
  try {
    const od = najblizszyTydzien().od;
    const moje = (await zajeciaTygodnia(klientId, od)).filter(z => z.zawodnik && !z.odwolane);
    linie.push(`Zapisany w najbliższym tygodniu (${od} – ${dodajDni(od, 6)}): ${moje.length
      ? moje.map(z => `${z.dzien} ${z.data} ${z.start} ${z.nazwa}${z.zawodnik === 'rezerwa' ? ' (rezerwa)' : ''}`).join('; ')
      : 'na razie na żadne zajęcia'}.`);
  } catch {
    linie.push('Nie udało się odczytać zapisów z grafiku – użyj `sprawdz_grafik`.');
  }
  return linie;
}
