// Lista zawodów HYROX w Polsce z oficjalnej strony hyroxpoland.com (tylko do odczytu, bez logowania).
//  1) https://hyroxpoland.com/find-my-race/?filter_region=poland – karty zawodów: nazwa, daty, adres strony
//  2) strona każdych zawodów – miejsce („Event Location”) i planowy harmonogram kategorii („Race Schedule”)
// Wynik trzymamy w pamięci serwera 6 godzin, żeby nie obciążać strony HYROX.
import 'server-only';
import { poprawnyHarmonogram, dzienTygodniaZDaty, type PozycjaHarmonogramu, type ZawodyHyroxPoland } from '@/lib/hyroxZawody';

const STRONA = 'https://hyroxpoland.com';
const LISTA = `${STRONA}/find-my-race/?filter_region=poland`;
const WAZNOSC_MS = 6 * 60 * 60 * 1000;

let pamiec: { kiedy: number; lista: ZawodyHyroxPoland[] } | null = null;

const MIESIACE: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  sty: 1, lut: 2, kwi: 4, maj: 5, cze: 6, lip: 7, sie: 8, wrz: 9, paz: 10, 'paź': 10, lis: 11, gru: 12,
};
const DNI: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  niedziela: 0, poniedzialek: 1, 'poniedziałek': 1, wtorek: 2, sroda: 3, 'środa': 3, czwartek: 4, piatek: 5, 'piątek': 5, sobota: 6,
};

const ENCJE: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘' };
export function bezEncji(t: string): string {
  return t
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENCJE[n.toLowerCase()] ?? m);
}
const tekst = (html: string) => bezEncji(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** „7. May. 2027” / „7 maj 2027” → „2027-05-07” */
export function dataZTekstu(t: string): string | null {
  const m = /(\d{1,2})\.?\s*([A-Za-zżźćńółęąśŻŹĆŃÓŁĘĄŚ]{3,})\.?\s*(\d{4})/.exec(t || '');
  if (!m) return null;
  const mies = MIESIACE[m[2].toLowerCase().slice(0, 3)];
  if (!mies) return null;
  const d = Number(m[1]);
  if (d < 1 || d > 31) return null;
  return `${m[3]}-${String(mies).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Karty zawodów z listy „find my race”. */
export function kartyZawodow(html: string): { zrodlo_id: string; nazwa: string; data_od: string; data_do: string | null }[] {
  const wynik: { zrodlo_id: string; nazwa: string; data_od: string; data_do: string | null }[] = [];
  const karty = html.match(/<article class="w-grid-item[\s\S]*?<\/article>/g) || [];
  for (const k of karty) {
    const t = /post_title[^>]*>\s*<a href="(https:\/\/hyroxpoland\.com\/event\/[a-z0-9-]+\/)"[^>]*>([\s\S]*?)<\/a>/.exec(k);
    if (!t) continue;
    const daty = Array.from(k.matchAll(/event_date_\d[^"]*"[^>]*>(?:<span class="w-post-elm-before">[^<]*<\/span>)?<span class="w-post-elm-value">([^<]+)</g)).map(m => dataZTekstu(tekst(m[1])));
    const od = daty[0];
    if (!od) continue;
    const doDnia = daty[1] && daty[1] >= od ? daty[1] : null;
    if (wynik.some(w => w.zrodlo_id === t[1])) continue;
    wynik.push({ zrodlo_id: t[1], nazwa: tekst(t[2]), data_od: od, data_do: doDnia });
  }
  return wynik;
}

/** Miejsce zawodów ze strony zawodów. */
export function miejsceZawodow(html: string): string | null {
  const m = /event_map_address[\s\S]*?<span class="w-post-elm-value">([\s\S]*?)<\/span>/.exec(html);
  const t = m ? tekst(m[1]) : '';
  return t && t.toUpperCase() !== 'TBA' ? t.slice(0, 300) : null;
}

/** Planowy harmonogram kategorii („Race Schedule”) – dni tygodnia przypisane do dat zawodów. */
export function harmonogramZawodow(html: string, od: string, doDnia: string | null): PozycjaHarmonogramu[] {
  const bezSkryptow = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ');
  const caly = bezEncji(bezSkryptow.replace(/<[^>]+>/g, '\n'));
  const start = caly.search(/Race Schedule|Harmonogram/i);
  if (start < 0) return [];
  let fragment = caly.slice(start);
  const koniec = fragment.search(/Laps to run|Relay Briefing|Athlete Check-?In|Check-?in zawodnik/i);
  if (koniec > 0) fragment = fragment.slice(0, koniec);
  const linie = fragment.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');

  // daty zawodów wg dnia tygodnia
  const dniZawodow: Record<number, string> = {};
  for (let d = od, i = 0; i < 10; i++) {
    dniZawodow[dzienTygodniaZDaty(d)] = d;
    if (!doDnia || d >= doDnia) break;
    const x = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1));
    d = x.toISOString().slice(0, 10);
  }

  const nazwyDni = Object.keys(DNI).join('|');
  // „FRIDAY – MAY 07”, „FRIDAY – FEBRUARY 19”, „WEDNESDAY 7. APRIL” (ale nie „HYROX FRIDAY NIGHT RELAY”)
  const L = '[A-Za-zżźćńółęąśŻŹĆŃÓŁĘĄŚ]';
  const naglowek = new RegExp(`\\b(${nazwyDni})\\b\\s*[–—-]?\\s*(?:${L}+\\.?\\s*\\d{1,2}\\b|\\d{1,2}\\.?\\s*${L}+)`, 'gi');
  const bloki: { dzien: string; tekst: string }[] = [];
  const naglowki = Array.from(linie.matchAll(naglowek));
  naglowki.forEach((m, i) => {
    const dzien = dniZawodow[DNI[m[1].toLowerCase()]];
    const tresc = linie.slice((m.index || 0) + m[0].length, i + 1 < naglowki.length ? naglowki[i + 1].index : undefined);
    if (dzien) bloki.push({ dzien, tekst: tresc });
  });

  const wynik: PozycjaHarmonogramu[] = [];
  const g = (t: string) => t.padStart(5, '0');
  for (const b of bloki) {
    for (const m of b.tekst.matchAll(/([A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻ’'&/ ]*[A-ZĄĆĘŁŃÓŚŹŻ])\s*(?:[–—-]\s*)?(\d{1,2}:\d{2})\s*(?:[–—-]\s*(\d{1,2}:\d{2}))?/g)) {
      const kategoria = m[1].replace(/\s+/g, ' ').replace(/’/g, "'").replace(/\s*\/\s*/g, ' / ').trim();
      if (kategoria.length > 60) continue;
      wynik.push({ dzien: b.dzien, kategoria, od: g(m[2]), do: m[3] ? g(m[3]) : null });
    }
  }
  return poprawnyHarmonogram(wynik);
}

async function pobierzHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FormaMarzenApp/1.0)', 'Accept-Language': 'en' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`hyroxpoland.com odpowiedziało ${res.status}`);
  return res.text();
}

/** Zawody HYROX w Polsce (nadchodzące), z miejscem i harmonogramem. */
export async function zawodyHyroxPoland(odswiez = false): Promise<ZawodyHyroxPoland[]> {
  if (!odswiez && pamiec && Date.now() - pamiec.kiedy < WAZNOSC_MS) return pamiec.lista;
  const karty = kartyZawodow(await pobierzHtml(LISTA));
  if (!karty.length) throw new Error('Nie znaleziono zawodów na hyroxpoland.com (zmieniła się strona?).');
  const lista = await Promise.all(karty.slice(0, 20).map(async k => {
    try {
      const html = await pobierzHtml(k.zrodlo_id);
      return { ...k, miejsce: miejsceZawodow(html), harmonogram: harmonogramZawodow(html, k.data_od, k.data_do) };
    } catch {
      return { ...k, miejsce: null, harmonogram: [] };
    }
  }));
  lista.sort((a, b) => a.data_od.localeCompare(b.data_od));
  pamiec = { kiedy: Date.now(), lista };
  return lista;
}
