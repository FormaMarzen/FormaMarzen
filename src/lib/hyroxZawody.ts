// HYROX – zawody zawodnika (tabela hyrox_zawody): typy i obliczenia wspólne dla przeglądarki i serwera.
// Główne zawody = najbliższe, które się jeszcze nie skończyły. Minione = historia.

export type RodzajZawodow = 'hyrox' | 'bieg' | 'inne';

export type PozycjaHarmonogramu = { dzien: string; kategoria: string; od: string; do: string | null };

// Start znaleziony na liście startowej HYROX (startlist.hyrox.com).
export type StartZListy = {
  dywizja: string; fala: string; godzina: string; kategoria: string; dzien: string | null;
  numer: string | null; zawodnicy: string; grupa?: string; znaleziono?: string;
};

export type Zawody = {
  id: number;
  klient_id: number;
  rodzaj: RodzajZawodow;
  zrodlo: 'hyroxpoland' | 'reczne';
  zrodlo_id: string | null;
  nazwa: string;
  data_od: string;
  data_do: string | null;
  miejsce: string | null;
  link: string | null;
  kategoria: string | null;
  dzien_startu: string | null;
  godzina_startu: string | null;
  harmonogram: PozycjaHarmonogramu[];
  notatka: string | null;
  start_lista: StartZListy | null;      // godzina z listy startowej (null = wpisana ręcznie albo brak)
  start_kandydaci: StartZListy[] | null; // kilka pasujących startów do wyboru
  start_sprawdzono_at: string | null;
  start_komunikat: string | null;
};

// Zawody z hyroxpoland.com (lista do wyboru u administratora).
export type ZawodyHyroxPoland = {
  zrodlo_id: string; // adres strony zawodów
  nazwa: string;
  data_od: string;
  data_do: string | null;
  miejsce: string | null;
  harmonogram: PozycjaHarmonogramu[];
};

export const RODZAJE_ZAWODOW: { klucz: RodzajZawodow; nazwa: string; ikona: string }[] = [
  { klucz: 'hyrox', nazwa: 'HYROX', ikona: '🏁' },
  { klucz: 'bieg', nazwa: 'Bieg', ikona: '🏃' },
  { klucz: 'inne', nazwa: 'Inne', ikona: '🎯' },
];

export const ikonaZawodow = (r: string) => RODZAJE_ZAWODOW.find(x => x.klucz === r)?.ikona || '🎯';

const DNI = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const DNI_KROTKO = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];
const MIESIACE = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];

const czyData = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const utc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const dzienTygodniaZDaty = (d: string) => new Date(utc(d)).getUTCDay();
export const nazwaDnia = (d: string) => DNI[dzienTygodniaZDaty(d)];

/** Liczba dni od dziś do danej daty (0 = dziś, ujemna = minęło). */
export const dniDo = (data: string, dzis: string) => Math.round((utc(data) - utc(dzis)) / 86400000);

/** Ostatni dzień zawodów. */
export const koniecZawodow = (z: Pick<Zawody, 'data_od' | 'data_do'>) => z.data_do || z.data_od;

/** Dzień, do którego liczymy: dzień startu zawodnika, a gdy nie jest znany – pierwszy dzień zawodów. */
export const dzienOdliczania = (z: Pick<Zawody, 'data_od' | 'dzien_startu'>) => z.dzien_startu || z.data_od;

/** Godzina bez sekund (baza zwraca „09:20:00”). */
export const godzina = (g: string | null | undefined) => (g ? String(g).slice(0, 5) : '');

/** „7 maja 2027” albo „7–9 maja 2027” / „30 kwietnia – 2 maja 2027”. */
export function opisDat(od: string, doDnia?: string | null): string {
  const d1 = `${+od.slice(8, 10)} ${MIESIACE[+od.slice(5, 7) - 1]}`;
  if (!doDnia || doDnia === od) return `${d1} ${od.slice(0, 4)}`;
  if (od.slice(0, 7) === doDnia.slice(0, 7)) return `${+od.slice(8, 10)}–${+doDnia.slice(8, 10)} ${MIESIACE[+doDnia.slice(5, 7) - 1]} ${doDnia.slice(0, 4)}`;
  const rok1 = od.slice(0, 4) !== doDnia.slice(0, 4) ? ` ${od.slice(0, 4)}` : '';
  return `${d1}${rok1} – ${+doDnia.slice(8, 10)} ${MIESIACE[+doDnia.slice(5, 7) - 1]} ${doDnia.slice(0, 4)}`;
}

/** „pt–nd” (dni tygodnia zawodów). */
export function opisDniTygodnia(od: string, doDnia?: string | null): string {
  const a = DNI_KROTKO[dzienTygodniaZDaty(od)];
  if (!doDnia || doDnia === od) return DNI[dzienTygodniaZDaty(od)];
  return `${a}–${DNI_KROTKO[dzienTygodniaZDaty(doDnia)]}`;
}

/** „sobota 8 maja” */
export const opisDnia = (d: string) => `${nazwaDnia(d)} ${+d.slice(8, 10)} ${MIESIACE[+d.slice(5, 7) - 1]}`;

const odmiana = (n: number, jeden: string, kilka: string, wiele: string) =>
  n === 1 ? jeden : ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? kilka : wiele;

export const tekstDni = (n: number) => `${n} ${odmiana(n, 'dzień', 'dni', 'dni')}`;
export const tekstTygodni = (n: number) => `${n} ${odmiana(n, 'tydzień', 'tygodnie', 'tygodni')}`;

export type StanOdliczania =
  | { stan: 'przed'; dni: number; tygodnie: number; resztaDni: number }
  | { stan: 'dzis' }
  | { stan: 'trwa' }
  | { stan: 'po' };

export function stanOdliczania(z: Pick<Zawody, 'data_od' | 'data_do' | 'dzien_startu'>, dzis: string): StanOdliczania {
  const cel = dzienOdliczania(z);
  const dni = dniDo(cel, dzis);
  if (dni > 0) return { stan: 'przed', dni, tygodnie: Math.floor(dni / 7), resztaDni: dni % 7 };
  if (dni === 0) return { stan: 'dzis' };
  if (dniDo(koniecZawodow(z), dzis) >= 0 && !z.dzien_startu) return { stan: 'trwa' };
  return { stan: 'po' };
}

/** Krótki tekst odliczania: „za 154 dni”, „jutro”, „dziś!”. */
export function tekstOdliczania(s: StanOdliczania): string {
  if (s.stan === 'przed') return s.dni === 1 ? 'jutro' : `za ${tekstDni(s.dni)}`;
  if (s.stan === 'dzis') return 'dziś!';
  if (s.stan === 'trwa') return 'trwają';
  return 'zakończone';
}

/** Podział: nadchodzące (od najbliższych) i historia (od najnowszych). */
export function podzielZawody<T extends Pick<Zawody, 'data_od' | 'data_do' | 'dzien_startu'>>(lista: T[], dzis: string) {
  const nadchodzace = lista
    .filter(z => dniDo(koniecZawodow(z), dzis) >= 0 && !(z.dzien_startu && dniDo(z.dzien_startu, dzis) < 0))
    .sort((a, b) => dzienOdliczania(a).localeCompare(dzienOdliczania(b)));
  const historia = lista.filter(z => !nadchodzace.includes(z)).sort((a, b) => b.data_od.localeCompare(a.data_od));
  return { glowne: nadchodzace[0] || null, nadchodzace, historia };
}

/** Kategorie z harmonogramu (bez powtórzeń, w kolejności). */
export const kategorieHarmonogramu = (h: PozycjaHarmonogramu[]) => Array.from(new Set((h || []).map(p => p.kategoria)));

/** Planowe okna startu danej kategorii (z harmonogramu zawodów). */
export const oknaKategorii = (h: PozycjaHarmonogramu[], kategoria: string | null | undefined, dzien?: string | null) =>
  (h || []).filter(p => !!kategoria && p.kategoria === kategoria && (!dzien || p.dzien === dzien));

export function poprawnyHarmonogram(v: unknown): PozycjaHarmonogramu[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
    .map(p => ({ dzien: String(p.dzien || ''), kategoria: String(p.kategoria || '').trim(), od: String(p.od || ''), do: p.do ? String(p.do) : null }))
    .filter(p => czyData(p.dzien) && p.kategoria && /^\d{2}:\d{2}$/.test(p.od));
}

function startZListy(v: unknown): StartZListy | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const s = v as Record<string, unknown>;
  if (!/^\d{2}:\d{2}$/.test(String(s.godzina || ''))) return null;
  return {
    dywizja: String(s.dywizja || ''), fala: String(s.fala || ''), godzina: String(s.godzina), kategoria: String(s.kategoria || ''),
    dzien: czyData(s.dzien) ? s.dzien : null, numer: s.numer ? String(s.numer) : null, zawodnicy: String(s.zawodnicy || ''),
    grupa: s.grupa ? String(s.grupa) : undefined, znaleziono: s.znaleziono ? String(s.znaleziono) : undefined,
  };
}

export function poprawneZawody(v: unknown): Zawody | null {
  if (!v || typeof v !== 'object') return null;
  const z = v as Record<string, unknown>;
  if (!czyData(z.data_od) || !z.nazwa) return null;
  const rodzaj = (['hyrox', 'bieg', 'inne'] as const).find(r => r === z.rodzaj) || 'inne';
  return {
    id: Number(z.id),
    klient_id: Number(z.klient_id),
    rodzaj,
    zrodlo: z.zrodlo === 'hyroxpoland' ? 'hyroxpoland' : 'reczne',
    zrodlo_id: z.zrodlo_id ? String(z.zrodlo_id) : null,
    nazwa: String(z.nazwa),
    data_od: z.data_od,
    data_do: czyData(z.data_do) ? z.data_do : null,
    miejsce: z.miejsce ? String(z.miejsce) : null,
    link: typeof z.link === 'string' && /^https?:\/\//.test(z.link) ? z.link : null,
    kategoria: z.kategoria ? String(z.kategoria) : null,
    dzien_startu: czyData(z.dzien_startu) ? z.dzien_startu : null,
    godzina_startu: z.godzina_startu ? godzina(String(z.godzina_startu)) : null,
    harmonogram: poprawnyHarmonogram(z.harmonogram),
    notatka: z.notatka ? String(z.notatka) : null,
    start_lista: startZListy(z.start_lista),
    start_kandydaci: Array.isArray(z.start_kandydaci) ? z.start_kandydaci.map(startZListy).filter((x): x is StartZListy => !!x) : null,
    start_sprawdzono_at: z.start_sprawdzono_at ? String(z.start_sprawdzono_at) : null,
    start_komunikat: z.start_komunikat ? String(z.start_komunikat) : null,
  };
}

/** Opis startu zawodnika: „sobota 8 maja, 09:20” / „sobota 8 maja (godzina startu – po ogłoszeniu listy startowej)”. */
export function opisStartu(z: Zawody): string | null {
  if (!z.dzien_startu && !z.godzina_startu) return null;
  const dzien = z.dzien_startu ? opisDnia(z.dzien_startu) : '';
  if (z.godzina_startu) return `${dzien}${dzien ? ', ' : ''}godz. ${godzina(z.godzina_startu)}`;
  return dzien;
}
