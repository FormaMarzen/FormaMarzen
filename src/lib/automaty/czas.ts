// Czas w strefie klubu (Europe/Warsaw) – niezależnie od strefy serwera (Vercel działa w UTC).
// Automaty w przeglądarce liczyły czas lokalnie (telefony klientów w Polsce), więc serwer musi liczyć tak samo,
// łącznie ze zmianą czasu letni/zimowy.

export const STREFA_KLUBU = 'Europe/Warsaw';

type Czesci = { rok: number; miesiac: number; dzien: number; godzina: number; minuta: number; dzienTygodnia: number };

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: STREFA_KLUBU,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  weekday: 'short', hour12: false,
});

const DNI: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Data i godzina „na zegarku w klubie” dla danej chwili. */
export function czesciWarszawa(chwila: Date): Czesci {
  const p: Record<string, string> = {};
  for (const { type, value } of fmt.formatToParts(chwila)) p[type] = value;
  return {
    rok: Number(p.year),
    miesiac: Number(p.month),
    dzien: Number(p.day),
    godzina: Number(p.hour) % 24,
    minuta: Number(p.minute),
    dzienTygodnia: DNI[p.weekday],
  };
}

/** Różnica (ms) między czasem w Warszawie a UTC w danej chwili (np. +1h zimą, +2h latem). */
function przesuniecieMs(chwila: Date): number {
  const c = czesciWarszawa(chwila);
  const jakoUtc = Date.UTC(c.rok, c.miesiac - 1, c.dzien, c.godzina, c.minuta, chwila.getUTCSeconds(), chwila.getUTCMilliseconds());
  return jakoUtc - chwila.getTime();
}

/** Chwila (ms od 1970) odpowiadająca podanej dacie i godzinie na zegarku w klubie. */
export function warszawaNaMs(rok: number, miesiac: number, dzien: number, godzina: number, minuta: number): number {
  const naiwnie = Date.UTC(rok, miesiac - 1, dzien, godzina, minuta, 0);
  let wynik = naiwnie - przesuniecieMs(new Date(naiwnie));
  // druga iteracja – poprawne wyniki w okolicy zmiany czasu
  wynik = naiwnie - przesuniecieMs(new Date(wynik));
  return wynik;
}

/** Dni robocze (pon–pt) tygodnia widocznego na stronie głównej – tak jak getMonday() w aplikacji
 *  (w sobotę i niedzielę pokazywany jest już następny tydzień). */
export function dniTygodniaGrafiku(teraz: Date) {
  const c = czesciWarszawa(teraz);
  // data „kalendarzowa” bez godzin, liczona w UTC tylko jako licznik dni
  const dzis = new Date(Date.UTC(c.rok, c.miesiac - 1, c.dzien));
  let dt = c.dzienTygodnia;
  if (dt === 6) { dzis.setUTCDate(dzis.getUTCDate() + 2); dt = 1; }
  else if (dt === 0) { dzis.setUTCDate(dzis.getUTCDate() + 1); dt = 1; }
  const poniedzialek = new Date(dzis);
  poniedzialek.setUTCDate(dzis.getUTCDate() - (dt - 1));

  const klucze = ['pon', 'wt', 'sr', 'czw', 'pt'];
  return klucze.map((key, i) => {
    const d = new Date(poniedzialek);
    d.setUTCDate(poniedzialek.getUTCDate() + i);
    const rok = d.getUTCFullYear();
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    return { key, date: `${dd}/${mm}`, isoDate: `${rok}-${mm}-${dd}`, rok };
  });
}
