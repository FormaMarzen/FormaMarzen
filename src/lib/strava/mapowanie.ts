/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Stravy to dowolny JSON */
// Strava -> wiersz hyrox_aktywnosci (ten sam układ co treningi z Garmina, zrodlo_id = „strava_<id>”).
// Bez zapytań do sieci i bazy – łatwe do sprawdzenia na przykładowych danych.
import { strefaDlaTetna, type Progi } from '@/lib/garmin/strefy';

export const PRZEDROSTEK = 'strava_';
export const czyZeStravy = (zrodloId: string | null | undefined) => String(zrodloId || '').startsWith(PRZEDROSTEK);

// rodzaj treningu w zapisie jak z Garmina (strefy dla biegu / roweru, tempo vs prędkość)
const TYPY: Record<string, string> = {
  Run: 'running', TrailRun: 'trail_running', VirtualRun: 'treadmill_running', Walk: 'walking', Hike: 'hiking',
  Ride: 'cycling', GravelRide: 'gravel_cycling', MountainBikeRide: 'mountain_biking', EBikeRide: 'e_bike_fitness',
  EMountainBikeRide: 'e_bike_mountain', VirtualRide: 'virtual_ride', Velomobile: 'cycling', Handcycle: 'cycling',
  Swim: 'lap_swimming', Rowing: 'rowing', VirtualRow: 'indoor_rowing',
  WeightTraining: 'strength_training', Crossfit: 'hiit', HighIntensityIntervalTraining: 'hiit', Workout: 'fitness_equipment',
  Elliptical: 'elliptical', StairStepper: 'stair_climbing', Yoga: 'yoga', Pilates: 'pilates',
};
export function typZeStravy(a: any): string {
  const s = String(a?.sport_type || a?.type || '');
  if (TYPY[s]) return TYPY[s];
  return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase() || 'other';
}
const czyBieg = (typ: string) => /run/.test(typ);

const liczba = (v: any): number | null => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const calk = (v: any): number | null => { const n = liczba(v); return n === null ? null : Math.round(n); };

/** Okrążenia Stravy -> odcinki jak z Garmina: nr, d (m), t (s), hr, hrMax. */
export function odcinkiZeStravy(laps: any): { nr: number; d: number; t: number; hr: number | null; hrMax: number | null }[] {
  if (!Array.isArray(laps)) return [];
  return laps.map((l: any, i: number) => ({
    nr: Number(l.lap_index || i + 1),
    d: Math.round(Number(l.distance || 0)),
    t: Math.round(Number(l.moving_time || l.elapsed_time || 0)),
    hr: calk(l.average_heartrate),
    hrMax: calk(l.max_heartrate),
  }));
}

/** Czas w strefach z zapisu tętna Stravy (strumienie time + heartrate). Przerwy dłuższe niż minuta pomijamy. */
export function strefyZeStrumieni(strumienie: any, p: Progi): number[] | null {
  const t: any[] = strumienie?.time?.data;
  const hr: any[] = strumienie?.heartrate?.data;
  if (!Array.isArray(t) || !Array.isArray(hr) || t.length < 2 || hr.length !== t.length) return null;
  const z = [0, 0, 0, 0, 0];
  let lacznie = 0;
  for (let k = 0; k < t.length - 1; k++) {
    const h = Number(hr[k]);
    const dt = Number(t[k + 1]) - Number(t[k]);
    if (!Number.isFinite(h) || h < 40 || !(dt > 0 && dt <= 60)) continue;
    if (p.granice && h < p.granice[0]) continue;
    z[strefaDlaTetna(h, p)] += dt;
    lacznie += dt;
  }
  return lacznie > 0 ? z.map(v => Math.round(v)) : null;
}

/** Strefy przybliżone (okrążenia, a gdy ich brak – średnie tętno), gdy brak pełnego zapisu tętna. */
export function strefyPrzyblizone(odcinki: { t: number; hr: number | null }[], srHr: number | null, czas: number, p: Progi): number[] | null {
  const z = [0, 0, 0, 0, 0];
  for (const l of odcinki) if (l.hr && l.hr > 60 && l.t > 0) z[strefaDlaTetna(l.hr, p)] += l.t;
  if (z.some(v => v > 0)) return z;
  if (srHr && srHr > 60 && czas > 0) { z[strefaDlaTetna(srHr, p)] = czas; return z; }
  return null;
}

export type WierszAktywnosci = {
  zrodlo_id: string; start_at: string | null; typ: string; nazwa: string; czas_s: number; dystans_m: number | null;
  tetno_sr: number | null; tetno_max: number | null; kalorie: number | null; dane: Record<string, any>;
  odcinki?: ReturnType<typeof odcinkiZeStravy>;
};

/**
 * Wiersz treningu ze Stravy.
 * a – trening z listy; szczegoly – pełny trening (kalorie, urządzenie) albo null;
 * laps / strumienie – tylko dla nowych treningów (null = nie pobrano, zostają poprzednie wartości).
 */
export function wierszZeStravy(a: any, opcje: { szczegoly?: any; laps?: any; strumienie?: any; progi: Progi; poprzednie?: Record<string, any> | null; poprzednieOdcinki?: { t: number; hr: number | null }[] | null; poprzednieKalorie?: number | null }): WierszAktywnosci {
  const typ = typZeStravy(a);
  const czas = Math.round(Number(a.moving_time || a.elapsed_time || 0));
  const dyst = Math.round(Number(a.distance || 0));
  const srHr = a.has_heartrate === false ? null : calk(a.average_heartrate);
  const mxHr = a.has_heartrate === false ? null : calk(a.max_heartrate);
  const sz = opcje.szczegoly || null;
  // Strava podaje kadencję biegu w krokach jednej nogi – Garmin w krokach obu nóg na minutę
  const kad = liczba(a.average_cadence);
  const kalorie = calk(sz?.calories) || opcje.poprzednieKalorie || (liczba(a.kilojoules) ? Math.round(Number(a.kilojoules) / 4.184 / 0.24) : null);
  const dane: Record<string, any> = {
    ...(opcje.poprzednie || {}),
    zrodlo: 'strava',
    strava_id: String(a.id),
    typeKey: typ,
    sport_type: String(a.sport_type || a.type || ''),
    data_lokalna: String(a.start_date_local || a.start_date || '').slice(0, 10) || null,
    czas_calkowity_s: calk(a.elapsed_time),
    przewyzszenie_m: calk(a.total_elevation_gain),
    kadencja: kad !== null ? Math.round(czyBieg(typ) ? kad * 2 : kad) : null,
    moc_sr: calk(a.average_watts),
    moc_norm: calk(a.weighted_average_watts),
    wysilek_strava: calk(a.suffer_score),
  };
  if (sz?.device_name) dane.urzadzenie = String(sz.device_name).slice(0, 80);
  if (liczba(sz?.perceived_exertion) !== null) dane.rpe_zegarek = Number(Number(sz.perceived_exertion).toFixed(1));
  for (const k of Object.keys(dane)) if (dane[k] === null) delete dane[k];

  const wiersz: WierszAktywnosci = {
    zrodlo_id: `${PRZEDROSTEK}${a.id}`,
    start_at: a.start_date ? new Date(a.start_date).toISOString() : null,
    typ, nazwa: String(a.name || 'Trening Strava').slice(0, 200), czas_s: czas, dystans_m: dyst || null,
    tetno_sr: srHr, tetno_max: mxHr, kalorie, dane,
  };
  if (opcje.laps !== undefined && opcje.laps !== null) wiersz.odcinki = odcinkiZeStravy(opcje.laps);

  // strefy: z pełnego zapisu tętna, inaczej przybliżone (gdy tętno było mierzone)
  const zSerii = opcje.strumienie ? strefyZeStrumieni(opcje.strumienie, opcje.progi) : null;
  if (zSerii) Object.assign(dane, { zones_sec: zSerii, zones_zrodlo: 'tetno', zones_przyblizone: false });
  else if (srHr && (opcje.strumienie !== undefined || !Array.isArray(dane.zones_sec))) {
    const z = strefyPrzyblizone(wiersz.odcinki || opcje.poprzednieOdcinki || [], srHr, czas, opcje.progi);
    if (z) Object.assign(dane, { zones_sec: z, zones_zrodlo: 'okrazenia', zones_przyblizone: true });
  }
  return wiersz;
}

/** Czy trening ze Stravy to ten sam, który już przyszedł z Garmina (start w odstępie do 2 minut). */
export function duplikatGarmina(startStrava: string | null, startyGarmina: string[]): boolean {
  if (!startStrava) return false;
  const t = Date.parse(startStrava);
  return startyGarmina.some(s => Math.abs(Date.parse(s) - t) <= 120000);
}
