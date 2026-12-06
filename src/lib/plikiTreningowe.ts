/* eslint-disable @typescript-eslint/no-explicit-any -- pola plików FIT/GPX/TCX to dowolne wartości */
// Odczyt plików treningowych dodanych przez zawodnika (FIT z zegarka/Stravy, GPX, TCX) – bez zewnętrznych bibliotek.
// Wynik to tekst (markdown) dla trenera AI: podsumowanie, kilometry, tętno, okrążenia, serie siłowe, baseny, zapis w czasie.
// Format FIT: opis Garmina (FIT Protocol, nagłówek 12/14 B, komunikaty definicji i danych, skrócony znacznik czasu).
import { kilometryZSerii, zwolnienieZKilometrow, tempoTekst, czasTekst } from './biegi';

export type PunktTreningu = {
  ts: number | null; // ms od 1970
  t: number; // s od startu
  d: number | null; // m od startu
  lat: number | null; lon: number | null;
  ele: number | null; hr: number | null; cad: number | null; pow: number | null; spd: number | null; temp: number | null;
};

export type PlikTreningowy = {
  format: 'FIT' | 'GPX' | 'TCX';
  rodzaj: string; // aktywność / plan treningu / trasa …
  nazwa: string | null;
  sport: string | null;
  bieg: boolean;
  start: number | null; // ms
  sesje: Record<string, any>[];
  okrazenia: Record<string, any>[];
  serie: Record<string, any>[];
  dlugosci: Record<string, any>[];
  kroki: Record<string, any>[];
  punkty: PunktTreningu[];
  urzadzenie: string | null;
  uwagi: string[];
};

// ───────────────────────── FIT ─────────────────────────

const FIT_EPOKA = 631065600; // 1989-12-31 00:00:00 UTC w sekundach od 1970
const ROZMIAR_BAZY: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 1, 8: 4, 9: 8, 10: 1, 11: 2, 12: 4, 13: 1, 14: 8, 15: 8, 16: 8 };

type DefinicjaFit = { le: boolean; global: number; pola: { num: number; rozm: number; baza: number }[]; dlugosc: number };
export type KomunikatFit = { g: number; f: Record<number, any> };

function wartoscFit(dv: DataView, p: number, baza: number, le: boolean): number | null {
  switch (baza) {
    case 0: case 2: case 13: { const v = dv.getUint8(p); return v === 0xff ? null : v; }
    case 1: { const v = dv.getInt8(p); return v === 0x7f ? null : v; }
    case 3: { const v = dv.getInt16(p, le); return v === 0x7fff ? null : v; }
    case 4: { const v = dv.getUint16(p, le); return v === 0xffff ? null : v; }
    case 5: { const v = dv.getInt32(p, le); return v === 0x7fffffff ? null : v; }
    case 6: { const v = dv.getUint32(p, le); return v === 0xffffffff ? null : v; }
    case 8: { const v = dv.getFloat32(p, le); return Number.isFinite(v) ? v : null; }
    case 9: { const v = dv.getFloat64(p, le); return Number.isFinite(v) ? v : null; }
    case 10: { const v = dv.getUint8(p); return v === 0 ? null : v; }
    case 11: { const v = dv.getUint16(p, le); return v === 0 ? null : v; }
    case 12: { const v = dv.getUint32(p, le); return v === 0 ? null : v; }
    case 14: { const v = dv.getBigInt64(p, le); return v === BigInt('0x7fffffffffffffff') ? null : Number(v); }
    case 15: { const v = dv.getBigUint64(p, le); return v === BigInt('0xffffffffffffffff') ? null : Number(v); }
    case 16: { const v = dv.getBigUint64(p, le); return v === BigInt(0) ? null : Number(v); }
    default: return null;
  }
}

function polaFit(buf: Uint8Array, dv: DataView, p: number, d: DefinicjaFit): Record<number, any> {
  const f: Record<number, any> = {};
  let q = p;
  for (const pole of d.pola) {
    const baza = pole.baza & 0x1f;
    const rb = ROZMIAR_BAZY[baza];
    if (baza === 7) {
      let k = q; const kon = q + pole.rozm;
      while (k < kon && buf[k] !== 0) k++;
      const s = new TextDecoder().decode(buf.subarray(q, k)).trim();
      if (s) f[pole.num] = s;
    } else if (rb && pole.rozm >= rb && pole.rozm % rb === 0) {
      const n = pole.rozm / rb;
      if (n === 1) { const v = wartoscFit(dv, q, baza, d.le); if (v !== null) f[pole.num] = v; }
      else {
        const tab: (number | null)[] = [];
        for (let i = 0; i < n; i++) tab.push(wartoscFit(dv, q + i * rb, baza, d.le));
        if (tab.some(v => v !== null)) f[pole.num] = tab;
      }
    }
    q += pole.rozm;
  }
  return f;
}

export function czytajFit(dane: Uint8Array): KomunikatFit[] {
  const buf = dane;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const wynik: KomunikatFit[] = [];
  let poz = 0;
  while (poz + 12 <= buf.length) {
    const hs = buf[poz];
    if (hs < 12 || poz + hs > buf.length) break;
    const rozmiar = dv.getUint32(poz + 4, true);
    if (String.fromCharCode(buf[poz + 8], buf[poz + 9], buf[poz + 10], buf[poz + 11]) !== '.FIT') {
      if (!wynik.length) throw new Error('To nie jest plik FIT (brak znacznika .FIT).');
      break;
    }
    const koniec = Math.min(buf.length, poz + hs + rozmiar);
    const defs: (DefinicjaFit | undefined)[] = new Array(16);
    let ostTs = 0;
    let p = poz + hs;
    while (p < koniec) {
      const h = buf[p++];
      if (h & 0x80) {
        // skrócony znacznik czasu (5 bitów przesunięcia)
        const d = defs[(h >> 5) & 3];
        if (!d || p + d.dlugosc > buf.length) break;
        const f = polaFit(buf, dv, p, d); p += d.dlugosc;
        ostTs = ostTs + (((h & 0x1f) - (ostTs & 0x1f)) & 0x1f);
        f[253] = ostTs;
        wynik.push({ g: d.global, f });
        continue;
      }
      const lt = h & 0x0f;
      if (h & 0x40) {
        if (p + 5 > buf.length) break;
        const le = buf[p + 1] === 0;
        const global = dv.getUint16(p + 2, le);
        const n = buf[p + 4]; p += 5;
        const pola: DefinicjaFit['pola'] = [];
        let dl = 0;
        for (let i = 0; i < n && p + 3 <= buf.length; i++) { pola.push({ num: buf[p], rozm: buf[p + 1], baza: buf[p + 2] }); dl += buf[p + 1]; p += 3; }
        if (h & 0x20) {
          const nd = buf[p++];
          for (let i = 0; i < nd && p + 3 <= buf.length; i++) { pola.push({ num: 1000 + buf[p], rozm: buf[p + 1], baza: 13 }); dl += buf[p + 1]; p += 3; }
        }
        defs[lt] = { le, global, pola, dlugosc: dl };
      } else {
        const d = defs[lt];
        if (!d || p + d.dlugosc > buf.length) break;
        const f = polaFit(buf, dv, p, d); p += d.dlugosc;
        if (typeof f[253] === 'number') ostTs = f[253];
        wynik.push({ g: d.global, f });
      }
    }
    poz = koniec + 2; // suma kontrolna pliku
  }
  if (!wynik.length) throw new Error('Nie udało się odczytać pliku FIT (pusty albo uszkodzony).');
  return wynik;
}

const SPORT: Record<number, string> = {
  0: 'ogólny', 1: 'bieg', 2: 'rower', 3: 'zmiana (triathlon)', 4: 'sprzęt fitness', 5: 'pływanie', 10: 'trening', 11: 'marsz',
  12: 'narciarstwo biegowe', 13: 'narciarstwo zjazdowe', 15: 'wioślarstwo', 17: 'wędrówka', 18: 'multisport',
};
const POD_SPORT: Record<number, string> = {
  0: 'ogólny', 1: 'bieżnia', 2: 'ulica', 3: 'teren (trail)', 4: 'bieżnia lekkoatletyczna', 6: 'rower stacjonarny', 7: 'szosa',
  8: 'MTB', 15: 'orbitrek', 17: 'basen', 18: 'wody otwarte', 20: 'trening siłowy', 26: 'trening cardio',
};
const STYL: Record<number, string> = { 0: 'kraul', 1: 'grzbiet', 2: 'żabka', 3: 'motyl', 4: 'ćwiczenia', 5: 'mieszany', 6: 'zmienny' };
const RODZAJ_PLIKU: Record<number, string> = { 4: 'aktywność', 5: 'plan treningu', 6: 'trasa', 1: 'urządzenie', 2: 'ustawienia', 3: 'profil sportu' };

const nazwaZKodu = (mapa: Record<number, string>, v: any) => (typeof v === 'number' ? `${mapa[v] ?? 'inny'} (kod ${v})` : null);
const fitCzas = (v: any) => (typeof v === 'number' ? (v + FIT_EPOKA) * 1000 : null);
const skala = (v: any, s: number, o = 0) => (typeof v === 'number' ? v / s - o : null);

export function analizujFit(dane: Uint8Array): PlikTreningowy {
  const kom = czytajFit(dane);
  const wsz = (g: number) => kom.filter(k => k.g === g).map(k => k.f);
  const fileId = wsz(0)[0] || {};
  const sporty = wsz(12)[0] || {};
  const sesjeR = wsz(18);
  const sportKod = sesjeR[0]?.[5] ?? sporty[0];
  const podKod = sesjeR[0]?.[6] ?? sporty[1];
  const sesje = sesjeR.map(s => ({
    start: fitCzas(s[2]), sport: nazwaZKodu(SPORT, s[5]), rodzaj: nazwaZKodu(POD_SPORT, s[6]), profil: typeof s[110] === 'string' ? s[110] : null,
    czas_s: skala(s[7], 1000), czas_ruchu_s: skala(s[8], 1000), dystans_m: skala(s[9], 100), kcal: s[11] ?? null,
    predkosc_sr: skala(s[124] ?? s[14], 1000), predkosc_max: skala(s[15], 1000), tetno_sr: s[16] ?? null, tetno_max: s[17] ?? null,
    kadencja_sr: s[18] ?? null, moc_sr: s[20] ?? null, podbiegi_m: s[22] ?? null, zbiegi_m: s[23] ?? null,
    te_tlenowy: skala(s[24], 10), te_beztlenowy: skala(s[137], 10), okrazen: s[26] ?? null, basen_m: skala(s[44], 100),
  }));
  const okrazenia = wsz(19).map((l, i) => ({
    nr: i + 1, start: fitCzas(l[2]), czas_s: skala(l[7], 1000), czas_ruchu_s: skala(l[8], 1000), dystans_m: skala(l[9], 100),
    kcal: l[11] ?? null, predkosc_sr: skala(l[110] ?? l[13], 1000), tetno_sr: l[15] ?? null, tetno_max: l[16] ?? null,
    kadencja_sr: l[17] ?? null, podbiegi_m: l[21] ?? null, zbiegi_m: l[22] ?? null,
  }));
  const serie = wsz(225).map(s => ({
    start: fitCzas(s[6]), czas_s: skala(s[0], 1000), powtorzenia: s[3] ?? null, ciezar_kg: skala(s[4], 16),
    rodzaj: s[5] === 0 ? 'odpoczynek' : s[5] === 1 ? 'seria' : null,
    kategoria: Array.isArray(s[7]) ? s[7].filter((v: any) => v !== null).join('/') || null : s[7] ?? null,
    podkategoria: Array.isArray(s[8]) ? s[8].filter((v: any) => v !== null).join('/') || null : s[8] ?? null,
  }));
  const dlugosci = wsz(101).map(x => ({
    start: fitCzas(x[2]), czas_s: skala(x[3], 1000), ruchy: x[5] ?? null, predkosc: skala(x[6], 1000),
    styl: typeof x[7] === 'number' ? STYL[x[7]] ?? `kod ${x[7]}` : null, aktywna: x[12] !== 0,
  }));
  const trening = wsz(26)[0];
  const kroki = wsz(27).map((k, i) => ({
    nr: i + 1, nazwa: k[0] ?? null, czas_typ: k[1] ?? null, czas_wartosc: k[2] ?? null, cel_typ: k[3] ?? null,
    cel_wartosc: k[4] ?? null, cel_od: k[5] ?? null, cel_do: k[6] ?? null, intensywnosc: k[7] ?? null, notatka: k[8] ?? null,
  }));

  const rek = wsz(20);
  const ts0 = rek.find(r => typeof r[253] === 'number')?.[253] ?? null;
  const punkty: PunktTreningu[] = [];
  for (const r of rek) {
    if (typeof r[253] !== 'number' || ts0 === null) continue;
    const ele = typeof r[78] === 'number' ? r[78] / 5 - 500 : typeof r[2] === 'number' ? r[2] / 5 - 500 : null;
    const cad = typeof r[4] === 'number' ? r[4] + (typeof r[53] === 'number' ? r[53] / 128 : 0) : null;
    punkty.push({
      ts: (r[253] + FIT_EPOKA) * 1000, t: r[253] - ts0, d: skala(r[5], 100),
      lat: typeof r[0] === 'number' ? (r[0] * 180) / 2 ** 31 : null, lon: typeof r[1] === 'number' ? (r[1] * 180) / 2 ** 31 : null,
      ele, hr: typeof r[3] === 'number' && r[3] > 0 ? r[3] : null, cad, pow: r[7] ?? null, spd: skala(r[73] ?? r[6], 1000),
      temp: typeof r[13] === 'number' ? r[13] : null,
    });
  }
  const urz = wsz(23).find(u => u[2] || u[4]);
  const uwagi: string[] = [];
  if (kom.some(k => Object.keys(k.f).some(x => Number(x) >= 1000))) uwagi.push('Plik zawiera dodatkowe pola aplikacji (developer fields) – pominięte.');
  return {
    format: 'FIT',
    rodzaj: nazwaZKodu(RODZAJ_PLIKU, fileId[0]) || 'nieznany',
    nazwa: trening?.[8] ?? (typeof sporty[3] === 'string' ? sporty[3] : null),
    sport: [nazwaZKodu(SPORT, sportKod), typeof podKod === 'number' && podKod !== 0 ? nazwaZKodu(POD_SPORT, podKod) : null].filter(Boolean).join(', ') || null,
    bieg: sportKod === 1 || sportKod === 11 || sportKod === 17,
    start: sesje[0]?.start ?? fitCzas(fileId[4]) ?? (punkty[0]?.ts ?? null),
    sesje, okrazenia, serie, dlugosci, kroki, punkty,
    urzadzenie: urz ? `producent ${urz[2] ?? '?'}, model ${urz[4] ?? '?'}` : (fileId[1] ? `producent ${fileId[1]}, model ${fileId[2] ?? '?'}` : null),
    uwagi,
  };
}

// ───────────────────────── GPX / TCX ─────────────────────────

const tag = (s: string, nazwa: string) => {
  const m = s.match(new RegExp(`<(?:[\\w-]+:)?${nazwa}\\b[^>]*>([^<]*)<`, 'i'));
  return m ? m[1].trim() : null;
};
const num = (v: string | null) => { if (v === null || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
const czasMs = (v: string | null) => { if (!v) return null; const x = Date.parse(v); return Number.isFinite(x) ? x : null; };
const czyBiegNazwa = (s: string | null) => !!s && /run|bieg|trail|jog|walk|hik|marsz|spacer/i.test(s);

function zPunktow(surowe: Omit<PunktTreningu, 't'>[]): PunktTreningu[] {
  const z = surowe.filter(p => p.ts !== null || p.d !== null || p.lat !== null);
  const ts0 = z.find(p => p.ts !== null)?.ts ?? null;
  return z.map((p, i) => ({ ...p, t: p.ts !== null && ts0 !== null ? (p.ts - ts0) / 1000 : i }));
}

export function analizujGpx(tekst: string): PlikTreningowy {
  if (!/<gpx\b/i.test(tekst)) throw new Error('To nie jest plik GPX.');
  const trk = tekst.match(/<trk\b[\s\S]*?(?:<\/trk>|$)/i)?.[0] || tekst;
  const nazwa = tag(trk, 'name') || tag(tekst, 'name');
  const typ = tag(trk, 'type');
  const czesci = tekst.split(/<trkpt\b/i).slice(1);
  const surowe = czesci.map(c => {
    const kon = c.search(/<\/trkpt>|\/>\s*$/i);
    const s = kon > 0 ? c.slice(0, kon) : c;
    const lat = num(s.match(/\blat\s*=\s*"([^"]+)"/i)?.[1] ?? null);
    const lon = num(s.match(/\blon\s*=\s*"([^"]+)"/i)?.[1] ?? null);
    return {
      ts: czasMs(tag(s, 'time')), d: null, lat, lon, ele: num(tag(s, 'ele')), hr: num(tag(s, 'hr')) ?? num(tag(s, 'heartrate')),
      cad: num(tag(s, 'cad')) ?? num(tag(s, 'cadence')), pow: num(tag(s, 'power')), spd: num(tag(s, 'speed')), temp: num(tag(s, 'atemp')) ?? num(tag(s, 'temp')),
    };
  });
  const punkty = zPunktow(surowe);
  if (!punkty.length) throw new Error('Plik GPX nie zawiera punktów trasy (trkpt).');
  dystansZGps(punkty);
  const plik: PlikTreningowy = {
    format: 'GPX', rodzaj: 'aktywność', nazwa, sport: typ, bieg: czyBiegNazwa(typ) || czyBiegNazwa(nazwa),
    start: punkty[0].ts, sesje: [], okrazenia: [], serie: [], dlugosci: [], kroki: [], punkty, urzadzenie: tekst.match(/<gpx\b[^>]*\bcreator\s*=\s*"([^"]+)"/i)?.[1] ?? null, uwagi: [],
  };
  return plik;
}

export function analizujTcx(tekst: string): PlikTreningowy {
  if (!/<TrainingCenterDatabase\b/i.test(tekst)) throw new Error('To nie jest plik TCX.');
  const sport = tekst.match(/<Activity\b[^>]*\bSport\s*=\s*"([^"]+)"/i)?.[1] ?? null;
  const okrazenia = [...tekst.matchAll(/<Lap\b[^>]*StartTime\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/Lap>/gi)].map((m, i) => {
    const bezPunktow = m[2].replace(/<Track>[\s\S]*?<\/Track>/gi, '');
    return {
      nr: i + 1, start: czasMs(m[1]), czas_s: num(tag(bezPunktow, 'TotalTimeSeconds')), dystans_m: num(tag(bezPunktow, 'DistanceMeters')),
      kcal: num(tag(bezPunktow, 'Calories')),
      tetno_sr: num(bezPunktow.match(/<AverageHeartRateBpm>[\s\S]*?<Value>([^<]+)</i)?.[1] ?? null),
      tetno_max: num(bezPunktow.match(/<MaximumHeartRateBpm>[\s\S]*?<Value>([^<]+)</i)?.[1] ?? null),
    };
  });
  const surowe = tekst.split(/<Trackpoint\b/i).slice(1).map(c => {
    const s = c.split(/<\/Trackpoint>/i)[0];
    return {
      ts: czasMs(tag(s, 'Time')), d: num(tag(s, 'DistanceMeters')), lat: num(tag(s, 'LatitudeDegrees')), lon: num(tag(s, 'LongitudeDegrees')),
      ele: num(tag(s, 'AltitudeMeters')), hr: num(s.match(/<HeartRateBpm\b[^>]*>[\s\S]*?<Value>([^<]+)</i)?.[1] ?? null),
      cad: num(tag(s, 'Cadence')) ?? num(tag(s, 'RunCadence')), pow: num(tag(s, 'Watts')), spd: num(tag(s, 'Speed')), temp: null,
    };
  });
  const punkty = zPunktow(surowe);
  if (!punkty.some(p => p.d !== null)) dystansZGps(punkty);
  return {
    format: 'TCX', rodzaj: 'aktywność', nazwa: tag(tekst, 'Notes') || tag(tekst, 'Name'), sport, bieg: czyBiegNazwa(sport),
    start: okrazenia[0]?.start ?? punkty[0]?.ts ?? null, sesje: [], okrazenia, serie: [], dlugosci: [], kroki: [], punkty,
    urzadzenie: tekst.match(/<Creator\b[\s\S]*?<Name>([^<]+)</i)?.[1]?.trim() ?? null, uwagi: [],
  };
}

function dystansZGps(punkty: PunktTreningu[]) {
  let d = 0; let pop: PunktTreningu | null = null;
  for (const p of punkty) {
    if (p.lat !== null && p.lon !== null) {
      if (pop && pop.lat !== null && pop.lon !== null) d += haversine(pop.lat, pop.lon, p.lat, p.lon);
      pop = p;
    }
    p.d = pop ? d : null;
  }
}

function haversine(a1: number, o1: number, a2: number, o2: number) {
  const R = 6371000, r = Math.PI / 180;
  const da = (a2 - a1) * r, dO = (o2 - o1) * r;
  const x = Math.sin(da / 2) ** 2 + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

// ───────────────────────── opis dla trenera AI ─────────────────────────

const n = (v: any, m = 0) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '–' : String(Math.round(Number(v) * 10 ** m) / 10 ** m));
const km2 = (m: any) => (Number(m) > 0 ? (Number(m) / 1000).toFixed(2) : '–');
const dataCzas = (ms: number | null) => (ms === null ? '–' : new Date(ms).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' }));
const tempoZPredk = (v: any) => (Number(v) > 0.3 ? `${tempoTekst(1000 / Number(v))} /km` : '–');

export function opisPlikuTreningowego(plik: PlikTreningowy, nazwaPliku: string, wsp: { maxWierszy?: number } = {}): string {
  const L: string[] = [];
  const pk = plik.punkty;
  L.push(`# Plik „${nazwaPliku}” (${plik.format}, ${plik.rodzaj})`);
  const info = [plik.nazwa && `nazwa: ${plik.nazwa}`, plik.sport && `sport: ${plik.sport}`, plik.start !== null && `start: ${dataCzas(plik.start)}`, plik.urzadzenie && `urządzenie: ${plik.urzadzenie}`].filter(Boolean);
  if (info.length) L.push(info.join(' • '));
  for (const u of plik.uwagi) L.push(`Uwaga: ${u}`);

  // podsumowanie z punktów (gdy brak sesji w pliku – GPX/TCX)
  const zHr = pk.filter(p => p.hr !== null);
  const czasCalk = pk.length > 1 ? pk[pk.length - 1].t - pk[0].t : null;
  const dyst = pk.reduce((m, p) => (p.d !== null && p.d > m ? p.d : m), 0);
  let plus = 0, minus = 0; let ref: number | null = null;
  for (const p of pk) { if (p.ele === null) continue; if (ref === null) ref = p.ele; else if (p.ele - ref >= 2) { plus += p.ele - ref; ref = p.ele; } else if (ref - p.ele >= 2) { minus += ref - p.ele; ref = p.ele; } }
  const wys = pk.filter(p => p.ele !== null).map(p => p.ele as number);
  let hrS = 0, hrT = 0;
  for (let i = 0; i < pk.length - 1; i++) { const dt = pk[i + 1].t - pk[i].t; if (pk[i].hr !== null && dt > 0 && dt <= 30) { hrS += (pk[i].hr as number) * dt; hrT += dt; } }

  if (plik.sesje.length) {
    L.push('', '## Podsumowanie (z pliku)');
    for (const s of plik.sesje) {
      L.push([
        s.sport && `sport ${s.sport}${s.rodzaj ? `, ${s.rodzaj}` : ''}${s.profil ? ` („${s.profil}”)` : ''}`,
        `czas ${czasTekst(s.czas_s)}${s.czas_ruchu_s && Math.abs(s.czas_ruchu_s - (s.czas_s || 0)) > 30 ? ` (ruch ${czasTekst(s.czas_ruchu_s)})` : ''}`,
        s.dystans_m ? `dystans ${km2(s.dystans_m)} km` : null,
        s.predkosc_sr ? `tempo śr. ${tempoZPredk(s.predkosc_sr)} (${n(s.predkosc_sr * 3.6, 1)} km/h)` : null,
        s.tetno_sr ? `tętno ${n(s.tetno_sr)}/${n(s.tetno_max)}` : null,
        s.kadencja_sr ? `kadencja ${n(s.kadencja_sr)}` : null, s.moc_sr ? `moc śr. ${n(s.moc_sr)} W` : null,
        s.podbiegi_m !== null ? `przewyższenie +${n(s.podbiegi_m)}/−${n(s.zbiegi_m)} m` : null,
        s.kcal ? `${n(s.kcal)} kcal` : null, s.te_tlenowy ? `TE ${n(s.te_tlenowy, 1)}/${n(s.te_beztlenowy, 1)}` : null,
        s.basen_m ? `basen ${n(s.basen_m)} m` : null,
      ].filter(Boolean).join(' • '));
    }
  }
  if (pk.length > 1) {
    L.push('', '## Z zapisu punktów');
    L.push([
      `${pk.length} punktów`, czasCalk !== null ? `czas ${czasTekst(czasCalk)}` : null, dyst > 0 ? `dystans ${km2(dyst)} km` : null,
      dyst > 0 && czasCalk ? `tempo śr. ${tempoTekst(czasCalk / (dyst / 1000))} /km` : null,
      zHr.length ? `tętno śr. ${hrT ? n(hrS / hrT) : '–'}, maks. ${n(Math.max(...zHr.map(p => p.hr as number)))}` : 'brak tętna w pliku',
      wys.length ? `przewyższenie +${n(plus)}/−${n(minus)} m (wysokość ${n(Math.min(...wys))}–${n(Math.max(...wys))} m)` : null,
    ].filter(Boolean).join(' • '));
  }

  // czas w przedziałach tętna (co 10 ud./min)
  if (hrT > 60) {
    const kosze = new Map<number, number>();
    for (let i = 0; i < pk.length - 1; i++) { const dt = pk[i + 1].t - pk[i].t; const h = pk[i].hr; if (h !== null && dt > 0 && dt <= 30) { const k = Math.floor(h / 10) * 10; kosze.set(k, (kosze.get(k) || 0) + dt); } }
    L.push('', '## Czas w przedziałach tętna (strefy zawodnika: pobierz_dane_hyrox)', '| Tętno | Czas | % |', '|---|---|---|');
    for (const [k, s] of [...kosze.entries()].sort((a, b) => a[0] - b[0])) L.push(`| ${k}–${k + 9} | ${czasTekst(s)} | ${n((100 * s) / hrT)} |`);
  }

  // kilometry (bieg, marsz, rower itp. z dystansem)
  if (dyst >= 1000) {
    const det = {
      metricDescriptors: [{ key: 'sumDistance', metricsIndex: 0 }, { key: 'sumDuration', metricsIndex: 1 }, { key: 'directHeartRate', metricsIndex: 2 }, { key: 'directElevation', metricsIndex: 3 }, ...(plik.bieg ? [{ key: 'directRunCadence', metricsIndex: 4 }] : [])],
      activityDetailMetrics: pk.filter(p => p.d !== null).map(p => ({ metrics: [p.d, p.t, p.hr, p.ele, p.cad] })),
    };
    const kil = kilometryZSerii(det);
    if (kil?.length) {
      L.push('', '## Kilometry', '| km | Dystans (m) | Czas | Tempo | Tętno śr | Tętno max | Podbieg (m) | Zbieg (m) | Kadencja | Wysokość (m) |', '|---|---|---|---|---|---|---|---|---|---|');
      for (const k of kil) L.push(`| ${k.km} | ${k.d} | ${czasTekst(k.t)} | ${tempoTekst(k.tempo)} | ${n(k.hr)} | ${n(k.hrMax)} | ${k.plus} | ${k.minus} | ${n(k.kad)} | ${n(k.wys)} |`);
      if (plik.bieg) {
        const z = zwolnienieZKilometrow(kil);
        if (z) L.push('', `Zwolnienie (szacunek: 3 km z rzędu ≥10% wolniej niż mediana pierwszej 1/3, tempo skorygowane o podbiegi): ${z.od_km ? `od ${z.od_km}. km` : 'brak wyraźnego zwolnienia'}${z.spadek_konc_proc !== null ? `, końcówka ${z.spadek_konc_proc > 0 ? '+' : ''}${z.spadek_konc_proc}%` : ''}${z.pierwsza_polowa_s ? `, połowy ${czasTekst(z.pierwsza_polowa_s)} / ${czasTekst(z.druga_polowa_s)}` : ''}${z.tetno_przed ? `, tętno przed/po ${z.tetno_przed}/${n(z.tetno_po)}` : ''}`);
      }
    }
  }

  if (plik.okrazenia.length > 1 || (plik.okrazenia.length === 1 && !plik.sesje.length)) {
    L.push('', '## Okrążenia', '| Nr | Czas | Dystans (km) | Tempo | Tętno śr/max | Kadencja | Przewyższenie +/− | kcal |', '|---|---|---|---|---|---|---|---|');
    for (const o of plik.okrazenia.slice(0, 200)) {
      const tempoO = o.predkosc_sr ? tempoZPredk(o.predkosc_sr) : (o.czas_s && o.dystans_m ? `${tempoTekst(o.czas_s / (o.dystans_m / 1000))} /km` : '–');
      L.push(`| ${o.nr} | ${czasTekst(o.czas_s)} | ${km2(o.dystans_m)} | ${tempoO} | ${n(o.tetno_sr)}/${n(o.tetno_max)} | ${n(o.kadencja_sr)} | ${o.podbiegi_m ?? '–'}/${o.zbiegi_m ?? '–'} | ${n(o.kcal)} |`);
    }
  }

  if (plik.serie.length) {
    L.push('', '## Serie (trening siłowy)', 'Kategoria/podkategoria = kody ćwiczeń Garmina (FIT exercise_category).', '| Nr | Start | Rodzaj | Czas | Powtórzenia | Ciężar (kg) | Kategoria | Podkategoria |', '|---|---|---|---|---|---|---|---|');
    plik.serie.slice(0, 300).forEach((s, i) => L.push(`| ${i + 1} | ${dataCzas(s.start)} | ${s.rodzaj ?? '–'} | ${czasTekst(s.czas_s)} | ${n(s.powtorzenia)} | ${n(s.ciezar_kg, 1)} | ${s.kategoria ?? '–'} | ${s.podkategoria ?? '–'} |`));
  }

  if (plik.dlugosci.length) {
    const akt = plik.dlugosci.filter(d => d.aktywna);
    const style = new Map<string, number>();
    for (const d of akt) style.set(d.styl || '–', (style.get(d.styl || '–') || 0) + 1);
    L.push('', '## Pływanie – długości basenu', `Aktywne długości: ${akt.length} (przerwy: ${plik.dlugosci.length - akt.length}) • style: ${[...style.entries()].map(([s, k]) => `${s} ${k}`).join(', ')}`,
      '| Nr | Styl | Czas | Ruchy | Tempo /100 m |', '|---|---|---|---|---|');
    akt.slice(0, 200).forEach((d, i) => L.push(`| ${i + 1} | ${d.styl ?? '–'} | ${czasTekst(d.czas_s)} | ${n(d.ruchy)} | ${Number(d.predkosc) > 0 ? tempoTekst(100 / Number(d.predkosc)) : '–'} |`));
  }

  if (plik.kroki.length) {
    L.push('', '## Kroki zaplanowanego treningu (wartości surowe z pliku FIT)', '| Nr | Nazwa | Czas: typ / wartość | Cel: typ / wartość / od–do | Intensywność | Notatka |', '|---|---|---|---|---|---|');
    for (const k of plik.kroki) L.push(`| ${k.nr} | ${k.nazwa ?? '–'} | ${k.czas_typ ?? '–'} / ${k.czas_wartosc ?? '–'} | ${k.cel_typ ?? '–'} / ${k.cel_wartosc ?? '–'} / ${k.cel_od ?? '–'}–${k.cel_do ?? '–'} | ${k.intensywnosc ?? '–'} | ${k.notatka ?? '–'} |`);
  }

  // zapis w czasie (najwyżej ~maxWierszy wierszy)
  if (pk.length > 2 && czasCalk) {
    const max = wsp.maxWierszy ?? 150;
    const krok = Math.max(5, Math.ceil(czasCalk / max / 5) * 5);
    const kol = { d: pk.some(p => p.d !== null), hr: zHr.length > 0, ele: wys.length > 0, cad: pk.some(p => p.cad !== null), pow: pk.some(p => p.pow !== null), temp: pk.some(p => p.temp !== null) };
    const nag = ['Czas', kol.d && 'km', kol.d && 'Tempo', kol.hr && 'Tętno', kol.ele && 'Wysokość (m)', kol.cad && 'Kadencja', kol.pow && 'Moc (W)', kol.temp && 'Temp. (°C)'].filter(Boolean) as string[];
    L.push('', `## Zapis co ${krok} s`, `| ${nag.join(' | ')} |`, `|${nag.map(() => '---').join('|')}|`);
    let nast = 0; let pop: PunktTreningu | null = null;
    for (const p of pk) {
      if (p.t < nast) continue;
      let tempoP = '–';
      if (pop && p.d !== null && pop.d !== null && p.d > pop.d && p.t > pop.t) tempoP = tempoTekst((p.t - pop.t) / ((p.d - pop.d) / 1000));
      else if (p.spd && p.spd > 0.3) tempoP = tempoTekst(1000 / p.spd);
      const w = [p.t > 0 ? czasTekst(p.t) : '0:00', kol.d && (p.d !== null ? (p.d / 1000).toFixed(2) : '–'), kol.d && tempoP, kol.hr && n(p.hr), kol.ele && n(p.ele), kol.cad && n(p.cad !== null && plik.bieg && p.cad < 120 ? p.cad * 2 : p.cad), kol.pow && n(p.pow), kol.temp && n(p.temp)].filter(x => x !== false);
      L.push(`| ${w.join(' | ')} |`);
      pop = p; nast = p.t + krok;
    }
  }
  if (!plik.sesje.length && pk.length <= 1 && !plik.kroki.length && !plik.serie.length) L.push('', 'Plik nie zawiera danych treningu (brak zapisu punktów i podsumowania).');
  return L.join('\n');
}

export function rozszerzenie(nazwa: string | null | undefined): string {
  const m = String(nazwa || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}
