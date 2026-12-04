// Lista startowa HYROX (startlist.hyrox.com, system mika:timing) – szukanie zawodnika i jego godziny startu (fali).
// Lista pojawia się zwykle w poniedziałek w tygodniu zawodów. Tylko odczyt publicznych danych, bez logowania.
//  1) getSearchFields – nazwy zawodów („2027 Krakow”) i kategorie danych zawodów („HYROX - Saturday”)
//  2) lista startowa kategorii z filtrem po nazwisku – kolumny: zawodnik(cy), numer, kategoria wiekowa, dzień, fala („9:20 HYROX MEN”)
import 'server-only';
import { bezEncji } from '@/lib/hyroxPoland';
import { dzienTygodniaZDaty } from '@/lib/hyroxZawody';

const ADRES = 'https://startlist.hyrox.com';
const NAGLOWKI = { 'User-Agent': 'Mozilla/5.0 (compatible; FormaMarzenApp/1.0)', 'Accept-Language': 'en' };

export type WpisListy = { zawodnicy: string; numer: string | null; dzienTyg: string | null; fala: string; dywizja: string };
export type WynikStartu = {
  dywizja: string;      // np. „HYROX - Saturday”
  fala: string;         // np. „9:20 HYROX MEN”
  godzina: string;      // „09:20”
  kategoria: string;    // „HYROX MEN”
  dzien: string | null; // RRRR-MM-DD
  numer: string | null;
  zawodnicy: string;
};
export type SzukanieStartu =
  | { stan: 'brak_listy'; komunikat: string }
  | { stan: 'nie_znaleziono'; grupa: string; komunikat: string }
  | { stan: 'kilka'; grupa: string; komunikat: string; kandydaci: WynikStartu[] }
  | { stan: 'znaleziono'; grupa: string; wynik: WynikStartu };

const DNI: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };

/** Bez polskich znaków i wielkich liter, tylko litery i spacje. */
export const normalizujNazwe = (t: string) =>
  (t || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

async function getSearchFields(grupa?: string) {
  const dane = new URLSearchParams({ func: 'getSearchFields', 'options[lang]': 'EN_CAP', 'options[pid]': 'startlist' });
  if (grupa) { dane.set('options[b][search][event_main_group]', grupa); dane.set('options[b][search][event]', ''); }
  const res = await fetch(`${ADRES}/index.php?content=ajax2&func=getSearchFields`, {
    method: 'POST', cache: 'no-store', body: dane, headers: { ...NAGLOWKI, 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`lista startowa odpowiedziała ${res.status}`);
  const j = await res.json();
  const pola = j?.branches?.search?.fields || {};
  const lista = (nazwa: string): [string, string][] =>
    (pola[nazwa]?.data || []).map((x: { v: unknown }) => (Array.isArray(x.v) ? [String(x.v[0]), String(x.v[1])] : [String(x.v), String(x.v)]));
  return { grupy: lista('event_main_group').map(g => g[0]), dywizje: lista('event') };
}

/** Miasto z adresu strony zawodów: „…/event/hyrox-krakow-26-27/” → „krakow”. */
export function miastoZAdresu(adres: string | null | undefined): string {
  const slug = /\/event\/([a-z0-9-]+)\/?/.exec(adres || '')?.[1] || '';
  return slug.split('-').filter(c => c && c !== 'hyrox' && !/^\d+$/.test(c) && !['season', 'youngstars'].includes(c)).join(' ');
}

/** Nazwa zawodów na liście startowej, np. „2027 Krakow” (rok i miasto; bez Youngstars). */
export function wybierzGrupe(grupy: string[], miasto: string, rok: string): string | null {
  const m = normalizujNazwe(miasto);
  if (!m) return null;
  const pasujace = grupy.filter(g => {
    const n = normalizujNazwe(g);
    return n.includes(m) && n.includes(rok) && !n.includes('youngstars');
  });
  return pasujace[0] || null;
}

/** Wiersze listy startowej z HTML (jedna kategoria, filtr po nazwisku). */
export function wierszeListy(html: string, dywizja: string): WpisListy[] {
  const wynik: WpisListy[] = [];
  const elementy = html.split(/<li class="[^"]*list-group-item[^"]*row[^"]*">/).slice(1);
  for (const el of elementy) {
    const zawodnicy = /type-(?:fullname|relay_member)[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/.exec(el)?.[1];
    if (!zawodnicy) continue;
    const pole = (etykieta: string) => {
      const m = new RegExp(`list-label">${etykieta}</div>([\\s\\S]*?)</div>`).exec(el);
      return m ? bezEncji(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
    };
    const fala = pole('Startwave');
    if (!fala) continue;
    wynik.push({ zawodnicy: bezEncji(zawodnicy).replace(/\s+/g, ' ').trim(), numer: pole('Bib no\\.') || null, dzienTyg: pole('Day') || null, fala, dywizja });
  }
  return wynik;
}

/** Czy wpis dotyczy tej osoby: „Nazwisko, Imię” (pojedynczo) albo „Imię Nazwisko, Imię Nazwisko” (pary, sztafety).
 *  2 = dokładnie (imię i nazwisko), 1 = z dodatkowymi imionami, 0 = nie. */
export function dopasowanieOsoby(zawodnicy: string, imie: string, nazwisko: string): 0 | 1 | 2 {
  const i = normalizujNazwe(imie).split(' ')[0] || '', n = normalizujNazwe(nazwisko);
  if (!n) return 0;
  const czesci = zawodnicy.split(',').map(normalizujNazwe).filter(Boolean);
  if (czesci.length === 2 && czesci[0] === n && (!i || czesci[1].split(' ')[0] === i)) return czesci[1] === i || !i ? 2 : 1;
  let wynik: 0 | 1 | 2 = 0;
  for (const c of czesci) {
    if (c === `${i} ${n}`.trim() || c === `${n} ${i}`.trim()) return 2;
    const slowa = c.split(' ');
    if (n.split(' ').every(x => slowa.includes(x)) && (!i || slowa.includes(i))) wynik = 1;
  }
  return wynik;
}
export const toTaOsoba = (zawodnicy: string, imie: string, nazwisko: string) => dopasowanieOsoby(zawodnicy, imie, nazwisko) > 0;

/** „9:20 HYROX MEN” → godzina „09:20”, kategoria „HYROX MEN”. */
export function rozbierzFale(fala: string): { godzina: string; kategoria: string } | null {
  const m = /^(\d{1,2}):(\d{2})\s*(.*)$/.exec((fala || '').trim());
  if (!m) return null;
  return { godzina: `${m[1].padStart(2, '0')}:${m[2]}`, kategoria: m[3].trim() };
}

/** Data dnia startu w zawodach (wg dnia tygodnia z listy). */
export function dataDnia(dzienTyg: string | null, od: string, doDnia: string | null): string | null {
  const nr = DNI[normalizujNazwe(dzienTyg || '').split(' ')[0]];
  if (nr === undefined) return null;
  for (let d = od, k = 0; k < 10; k++) {
    if (dzienTygodniaZDaty(d) === nr) return d;
    if (!doDnia || d >= doDnia) break;
    d = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1)).toISOString().slice(0, 10);
  }
  return null;
}

async function szukajWDywizji(grupa: string, kod: string, nazwa: string, nazwisko: string): Promise<WpisListy[]> {
  const p = new URLSearchParams({ pid: 'startlist_list', pidp: 'upcoming_nav', event_main_group: grupa, event: kod, 'search[name]': nazwisko, num_results: '100' });
  const res = await fetch(`${ADRES}/?${p.toString()}`, { cache: 'no-store', headers: NAGLOWKI, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`lista startowa odpowiedziała ${res.status}`);
  const html = await res.text();
  // nagłówek „Start List: 2027 Krakow / HYROX (Saturday)” – upewniamy się, że to te zawody
  const naglowek = /Start List:\s*([^<]+)/.exec(html)?.[1] || '';
  if (!normalizujNazwe(bezEncji(naglowek)).startsWith(normalizujNazwe(grupa))) return [];
  return wierszeListy(html, nazwa);
}

/** Gdy pasuje kilka startów: najlepsze dopasowanie nazwiska, potem kategoria i dzień ustawione przez admina,
 *  potem start indywidualny / w parze przed sztafetą. */
export function zawezStarty<T extends WynikStartu & { ocena: number }>(lista: T[], kategoria?: string | null, dzien?: string | null): T[] {
  let w = lista.filter(t => t.ocena === Math.max(...lista.map(x => x.ocena)));
  const k = normalizujNazwe(kategoria || '');
  if (k && w.length > 1) {
    const zKat = w.filter(t => normalizujNazwe(t.kategoria) === k || normalizujNazwe(t.kategoria).includes(k) || k.includes(normalizujNazwe(t.kategoria)));
    if (zKat.length) w = zKat;
  }
  if (dzien && w.length > 1) { const zDnia = w.filter(t => t.dzien === dzien); if (zDnia.length) w = zDnia; }
  if (w.length > 1) { const bezSztafet = w.filter(t => !/relay/i.test(`${t.dywizja} ${t.kategoria}`)); if (bezSztafet.length) w = bezSztafet; }
  return w;
}

/** Szuka zawodnika na liście startowej zawodów z hyroxpoland.com. */
export async function znajdzStart(p: {
  imie: string; nazwisko: string; zrodloId: string | null; nazwa: string; dataOd: string; dataDo: string | null;
  kategoria?: string | null; dzien?: string | null;
}): Promise<SzukanieStartu> {
  const miasto = miastoZAdresu(p.zrodloId) || p.nazwa.replace(/hyrox/ig, '');
  const { grupy } = await getSearchFields();
  const grupa = wybierzGrupe(grupy, miasto, p.dataOd.slice(0, 4));
  if (!grupa) return { stan: 'brak_listy', komunikat: 'Lista startowa tych zawodów nie jest jeszcze opublikowana.' };
  const { dywizje } = await getSearchFields(grupa);
  if (!dywizje.length) return { stan: 'brak_listy', komunikat: 'Lista startowa tych zawodów nie ma jeszcze kategorii.' };
  // najpierw nazwisko jak w aplikacji, potem bez polskich znaków (gdy się różni)
  const nazwiska = [p.nazwisko.trim(), normalizujNazwe(p.nazwisko)].filter((n, i, t) => n && t.findIndex(x => x.toLowerCase() === n.toLowerCase()) === i);
  const trafienia: (WynikStartu & { ocena: number })[] = [];
  for (const nazwisko of nazwiska) {
    for (let i = 0; i < dywizje.length; i += 5) {
      const czesc = await Promise.all(dywizje.slice(i, i + 5).map(([kod, nazwa]) => szukajWDywizji(grupa, kod, nazwa, nazwisko).catch(() => [] as WpisListy[])));
      for (const w of czesc.flat()) {
        const ocena = dopasowanieOsoby(w.zawodnicy, p.imie, p.nazwisko);
        const f = rozbierzFale(w.fala);
        if (!ocena || !f) continue;
        if (trafienia.some(t => t.numer === w.numer && t.fala === w.fala)) continue;
        trafienia.push({ ocena, dywizja: w.dywizja, fala: w.fala, godzina: f.godzina, kategoria: f.kategoria, dzien: dataDnia(w.dzienTyg, p.dataOd, p.dataDo), numer: w.numer, zawodnicy: w.zawodnicy });
      }
    }
    if (trafienia.length) break;
  }
  if (!trafienia.length) return { stan: 'nie_znaleziono', grupa, komunikat: `Lista startowa „${grupa}” jest opublikowana, ale nie ma na niej zawodnika (${p.imie} ${p.nazwisko}).` };
  const wybrane = zawezStarty(trafienia, p.kategoria, p.dzien).map(t => ({ dywizja: t.dywizja, fala: t.fala, godzina: t.godzina, kategoria: t.kategoria, dzien: t.dzien, numer: t.numer, zawodnicy: t.zawodnicy }));
  if (wybrane.length > 1) return { stan: 'kilka', grupa, kandydaci: wybrane.slice(0, 10), komunikat: `Na liście „${grupa}” jest kilka pasujących startów – wybierz właściwy.` };
  return { stan: 'znaleziono', grupa, wynik: wybrane[0] };
}
