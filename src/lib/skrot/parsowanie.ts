/* eslint-disable @typescript-eslint/no-explicit-any -- dane ze Skrótów iPhone'a to dowolny JSON/tekst */
// Skrót na iPhonie (aplikacja Skróty) -> dane dzienne zawodnika (te same pola co z Garmina, gdzie się da).
// Bez zapytań do sieci i bazy – łatwe do sprawdzenia na przykładowych danych.
//
// Skrót wysyła JSON: { "tetno_spoczynkowe": "...", "hrv": "...", "sen": "...", "kroki": "...", "aktywna_energia": "...",
//                     "spoczynkowa_energia": "...", "vo2max": "..." }
// Każde pole to tekst – jeden pomiar w wierszu: „początek;koniec;wartość” (daty najlepiej ISO 8601,
// ale rozumiemy też daty po polsku i angielsku, np. „4 gru 2026 o 07:00”). Może też być lista takich wierszy
// albo lista obiektów { start, koniec, wartosc }.

export type Probka = { start: Date; koniec: Date | null; w: string };

const STREFA = 'Europe/Warsaw';
const MIESIACE: [RegExp, number][] = [
  [/^(sty|jan)/, 1], [/^(lut|feb)/, 2], [/^(mar)/, 3], [/^(kwi|apr)/, 4], [/^(maj|may)/, 5], [/^(cze|jun)/, 6],
  [/^(lip|jul)/, 7], [/^(sie|aug)/, 8], [/^(wrz|sep)/, 9], [/^(paź|paz|oct)/, 10], [/^(lis|nov)/, 11], [/^(gru|dec)/, 12],
];

/** Przesunięcie strefy Warszawy (ms) w danej chwili. */
function przesuniecie(ms: number): number {
  const c = new Intl.DateTimeFormat('en-US', { timeZone: STREFA, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(ms)).reduce((a: any, p) => { a[p.type] = Number(p.value); return a; }, {});
  return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second) - Math.floor(ms / 1000) * 1000;
}
/** Czas „ścienny” w Warszawie -> chwila. */
function zWarszawy(r: number, m: number, d: number, g = 0, mi = 0, s = 0): Date | null {
  if (!(r >= 2000 && r <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 && g >= 0 && g <= 24 && mi >= 0 && mi < 60)) return null;
  const naiwny = Date.UTC(r, m - 1, d, g, mi, s);
  let t = naiwny - przesuniecie(naiwny);
  t = naiwny - przesuniecie(t);
  return new Date(t);
}

/** Data ze Skrótów: ISO 8601 albo zapis lokalny (pl/en). Bez strefy = czas w Polsce. */
export function parsujDate(wejscie: any): Date | null {
  if (wejscie instanceof Date) return isNaN(wejscie.getTime()) ? null : wejscie;
  const s = String(wejscie ?? '').replace(/[  ]/g, ' ').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (m) {
    if (m[7]) { const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${(m[4] || '0').padStart(2, '0')}:${m[5] || '00'}:${m[6] || '00'}${m[7].length === 5 ? `${m[7].slice(0, 3)}:${m[7].slice(3)}` : m[7]}`); return isNaN(t) ? null : new Date(t); }
    return zWarszawy(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }
  const godzina = (t: string) => {
    const g = t.match(/(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(am|pm|AM|PM)?/);
    if (!g) return [0, 0, 0];
    let h = +g[1];
    if (g[4]) { const pm = g[4].toLowerCase() === 'pm'; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    return [h, +g[2], +(g[3] || 0)];
  };
  // 04.12.2026, 07:00  |  04/12/2026 07:00
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})\b(.*)$/);
  if (m) { const [h, mi, se] = godzina(m[4]); return zWarszawy(+m[3], +m[2], +m[1], h, mi, se); }
  // 4 gru 2026 o 07:00  |  4 grudnia 2026, 07:00  |  4 Dec 2026 at 07:00
  m = s.match(/^(\d{1,2})\.?\s+([a-ząćęłńóśźż]+)\.?\s+(\d{4})(.*)$/i);
  if (m) {
    const mies = MIESIACE.find(([r]) => r.test(m![2].toLowerCase()))?.[1];
    if (mies) { const [h, mi, se] = godzina(m[4]); return zWarszawy(+m[3], mies, +m[1], h, mi, se); }
  }
  // Dec 4, 2026 at 7:00 AM
  m = s.match(/^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(.*)$/i);
  if (m) {
    const mies = MIESIACE.find(([r]) => r.test(m![1].toLowerCase()))?.[1];
    if (mies) { const [h, mi, se] = godzina(m[4]); return zWarszawy(+m[3], mies, +m[2], h, mi, se); }
  }
  return null;
}

/** Liczba z tekstu („7 234”, „45,5 ms”, „62 uderz./min”). */
export function parsujLiczbe(wejscie: any): number | null {
  if (typeof wejscie === 'number') return Number.isFinite(wejscie) ? wejscie : null;
  const s = String(wejscie ?? '').replace(/[   ]/g, '').replace(',', '.');
  const m = s.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

export const dataLokalna = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: STREFA }).format(d);
const godzinaLokalna = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: STREFA, hour: '2-digit', hourCycle: 'h23' }).format(d));
const dodajDzien = (data: string) => { const d = new Date(`${data}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

/** Pole ze Skrótu -> lista pomiarów. Zwraca też liczbę wierszy, których nie udało się odczytać. */
export function probki(pole: any): { lista: Probka[]; bledne: number } {
  let wiersze: any[] = [];
  if (Array.isArray(pole)) wiersze = pole.flatMap(x => (typeof x === 'string' ? x.split(/\r?\n/) : [x]));
  else if (typeof pole === 'string') wiersze = pole.split(/\r?\n/);
  else if (pole && typeof pole === 'object') wiersze = [pole];
  const lista: Probka[] = [];
  let bledne = 0;
  for (const w of wiersze) {
    if (w === null || w === undefined || (typeof w === 'string' && !w.trim())) continue;
    let s: any, k: any, v: any;
    if (typeof w === 'object') {
      s = w.start ?? w.poczatek ?? w.startDate ?? w.od;
      k = w.koniec ?? w.end ?? w.endDate ?? w.do;
      v = w.wartosc ?? w.value ?? w.w;
    } else {
      const cz = String(w).split(/[;|\t]/).map(x => x.trim());
      if (cz.length >= 3) [s, k, v] = cz;
      else if (cz.length === 2) [s, v] = cz;
      else { bledne++; continue; }
    }
    const start = parsujDate(s);
    if (!start) { bledne++; continue; }
    lista.push({ start, koniec: parsujDate(k), w: String(v ?? '').trim() });
  }
  return { lista, bledne };
}

// ---------- sen ----------
type Faza = 'gleboki' | 'rem' | 'lekki' | 'sen' | 'czuwanie' | 'lozko' | null;
export function fazaSnu(w: string): Faza {
  const s = w.toLowerCase().trim();
  // HealthKit zapisuje fazy też jako liczby: 0 w łóżku, 1 sen, 2 czuwanie, 3 podstawowy, 4 głęboki, 5 REM
  const kody: Faza[] = ['lozko', 'sen', 'czuwanie', 'lekki', 'gleboki', 'rem'];
  if (/^\d$/.test(s)) return kody[Number(s)] ?? null;
  if (/deep|głęb|gleb/.test(s)) return 'gleboki';
  if (/\brem\b/.test(s)) return 'rem';
  if (/awake|wybudz|przebudz|czuwa|nie ?śpi|nie ?spi/.test(s)) return 'czuwanie';
  if (/core|light|podstaw|rdze|lekk|płyt|plyt/.test(s)) return 'lekki';
  if (/bed|łóżk|lozk/.test(s)) return 'lozko';
  if (/asleep|unspecified|sen|śpi|spi|sleep/.test(s)) return 'sen';
  return null;
}

/** Suma długości przedziałów bez podwójnego liczenia nakładających się (np. zegarek + inna aplikacja). */
function sumaBezNakladania(przedzialy: [number, number][]): number {
  const p = przedzialy.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let suma = 0, a = -Infinity, b = -Infinity;
  for (const [s, k] of p) {
    if (s > b) { if (b > a) suma += b - a; a = s; b = k; } else if (k > b) b = k;
  }
  if (b > a && Number.isFinite(a)) suma += b - a;
  return suma;
}
function polacz(przedzialy: [number, number][]): [number, number][] {
  const p = przedzialy.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const w: [number, number][] = [];
  for (const [s, k] of p) { const o = w[w.length - 1]; if (o && s <= o[1]) o[1] = Math.max(o[1], k); else w.push([s, k]); }
  return w;
}

export type WynikSkrotu = {
  dni: Record<string, Record<string, any>>;
  vo2max: { data: string; wartosc: number } | null;
  podsumowanie: Record<string, any>;
};

const POLA_ZNANE = ['tetno_spoczynkowe', 'hrv', 'sen', 'kroki', 'aktywna_energia', 'spoczynkowa_energia', 'vo2max'];
const ALIASY: Record<string, string> = {
  rhr: 'tetno_spoczynkowe', resting_hr: 'tetno_spoczynkowe', 'tętno_spoczynkowe': 'tetno_spoczynkowe',
  sleep: 'sen', steps: 'kroki', active_energy: 'aktywna_energia', basal_energy: 'spoczynkowa_energia', vo2: 'vo2max',
};

export function daneZeSkrotu(wejscie: any): WynikSkrotu {
  const dni: Record<string, Record<string, any>> = {};
  const dzien = (d: string) => (dni[d] ||= {});
  const pods: Record<string, any> = { probki: {}, bledne_wiersze: 0, nieznane_pola: [] as string[], nieznane_fazy_snu: [] as string[] };
  const pola: Record<string, any> = {};
  for (const [k0, v] of Object.entries(wejscie && typeof wejscie === 'object' ? wejscie : {})) {
    const k = ALIASY[k0.toLowerCase()] || k0.toLowerCase();
    if (POLA_ZNANE.includes(k)) pola[k] = v;
    else if (!['klucz', 'wersja', 'urzadzenie'].includes(k)) pods.nieznane_pola.push(k0.slice(0, 40));
  }
  const wez = (k: string) => { const r = probki(pola[k]); pods.probki[k] = r.lista.length; pods.bledne_wiersze += r.bledne; return r.lista; };

  // tętno spoczynkowe – jedna wartość na dzień (ostatnia)
  for (const p of wez('tetno_spoczynkowe').sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const v = parsujLiczbe(p.w);
    if (v !== null && v >= 25 && v <= 140) dzien(dataLokalna(p.start)).resting_hr = Math.round(v);
  }

  // HRV (Apple: SDNN, ms) – średnia z nocy (22:00–8:00, przypisana do dnia pobudki), a gdy brak – z całego dnia
  const noc = new Map<string, number[]>(), caly = new Map<string, number[]>();
  for (const p of wez('hrv')) {
    const v = parsujLiczbe(p.w);
    if (v === null || v <= 0 || v > 400) continue;
    const d = dataLokalna(p.start), h = godzinaLokalna(p.start);
    const dn = h >= 22 ? dodajDzien(d) : h < 8 ? d : null;
    if (dn) noc.set(dn, [...(noc.get(dn) || []), v]);
    caly.set(d, [...(caly.get(d) || []), v]);
  }
  const sr = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
  for (const d of new Set([...noc.keys(), ...caly.keys()])) {
    const n = noc.get(d), c = caly.get(d);
    if (n?.length) Object.assign(dzien(d), { hrv_sdnn_apple: sr(n), hrv_sdnn_apple_noc: true, hrv_sdnn_apple_n: n.length });
    else if (c?.length) Object.assign(dzien(d), { hrv_sdnn_apple: sr(c), hrv_sdnn_apple_noc: false, hrv_sdnn_apple_n: c.length });
  }

  // sen – fazy z zegarka, przypisane do dnia pobudki (koniec fazy + 6 h)
  const sen = new Map<string, Record<Exclude<Faza, null>, [number, number][]>>();
  for (const p of wez('sen')) {
    if (!p.koniec || p.koniec <= p.start || p.koniec.getTime() - p.start.getTime() > 16 * 3600000) continue;
    const f = fazaSnu(p.w);
    if (!f) { if (pods.nieznane_fazy_snu.length < 5 && !pods.nieznane_fazy_snu.includes(p.w.slice(0, 30))) pods.nieznane_fazy_snu.push(p.w.slice(0, 30)); continue; }
    const d = dataLokalna(new Date(p.koniec.getTime() + 6 * 3600000));
    const z = sen.get(d) || { gleboki: [], rem: [], lekki: [], sen: [], czuwanie: [], lozko: [] };
    z[f].push([p.start.getTime(), p.koniec.getTime()]);
    sen.set(d, z);
  }
  for (const [d, z] of sen) {
    const sek = (ms: number) => Math.round(ms / 1000);
    const total = sumaBezNakladania([...z.gleboki, ...z.rem, ...z.lekki, ...z.sen]);
    if (total <= 0) continue;
    const deep = sumaBezNakladania(z.gleboki), rem = sumaBezNakladania(z.rem);
    const fazy = z.gleboki.length + z.rem.length + z.lekki.length > 0;
    const wynik: Record<string, any> = { sleep_total_sec: sek(total) };
    if (fazy) Object.assign(wynik, { sleep_deep_sec: sek(deep), sleep_rem_sec: sek(rem), sleep_light_sec: sek(Math.max(0, total - deep - rem)) });
    if (z.czuwanie.length) Object.assign(wynik, { sleep_awake_sec: sek(sumaBezNakladania(z.czuwanie)), sleep_awakenings: polacz(z.czuwanie).length });
    Object.assign(dzien(d), wynik);
  }

  // kroki i energia – suma na dzień (w Skrócie: „Grupuj według: Dzień”)
  const sumuj = (k: string, cel: string, kj: boolean) => {
    const s = new Map<string, number>();
    for (const p of wez(k)) {
      let v = parsujLiczbe(p.w);
      if (v === null || v < 0) continue;
      if (kj && /kj/i.test(p.w)) v = v / 4.184;
      const d = dataLokalna(p.start);
      s.set(d, (s.get(d) || 0) + v);
    }
    for (const [d, v] of s) dzien(d)[cel] = Math.round(v);
  };
  sumuj('kroki', 'steps', false);
  sumuj('aktywna_energia', 'active_calories', true);
  sumuj('spoczynkowa_energia', 'bmr_kcal', true);
  for (const x of Object.values(dni)) if (x.active_calories != null && x.bmr_kcal != null) x.total_calories_cpm = x.active_calories + x.bmr_kcal;

  // VO2max – najnowszy pomiar
  let vo2max: WynikSkrotu['vo2max'] = null;
  for (const p of wez('vo2max')) {
    const v = parsujLiczbe(p.w);
    if (v === null || v < 10 || v > 95) continue;
    const d = dataLokalna(p.start);
    if (!vo2max || d >= vo2max.data) vo2max = { data: d, wartosc: Math.round(v * 10) / 10 };
  }
  if (vo2max) dzien(vo2max.data).vo2max_apple = vo2max.wartosc;

  for (const x of Object.values(dni)) x.zrodlo_apple = true;
  const daty = Object.keys(dni).sort();
  Object.assign(pods, { dni: daty.length, od: daty[0] || null, do: daty[daty.length - 1] || null });
  if (!pods.nieznane_pola.length) delete pods.nieznane_pola;
  if (!pods.nieznane_fazy_snu.length) delete pods.nieznane_fazy_snu;
  return { dni, vo2max, podsumowanie: pods };
}

/** Krótki komunikat dla telefonu (pokazywany w powiadomieniu Skrótu). */
export function komunikatSkrotu(p: Record<string, any>): string {
  const pr = p.probki || {};
  const czesci = [
    pr.tetno_spoczynkowe ? `tętno ${pr.tetno_spoczynkowe}` : null,
    pr.hrv ? `HRV ${pr.hrv}` : null,
    pr.sen ? `sen ${pr.sen}` : null,
    pr.kroki ? `kroki ${pr.kroki}` : null,
    pr.aktywna_energia || pr.spoczynkowa_energia ? `kcal ${(pr.aktywna_energia || 0) + (pr.spoczynkowa_energia || 0)}` : null,
    pr.vo2max ? `VO2max ${pr.vo2max}` : null,
  ].filter(Boolean);
  if (!p.dni) return 'Forma Marzeń: brak danych do zapisania – sprawdź uprawnienia Skrótu do aplikacji Zdrowie.';
  return `Forma Marzeń: zapisano ${p.dni} ${p.dni === 1 ? 'dzień' : 'dni'} (${czesci.join(', ')}).`;
}
