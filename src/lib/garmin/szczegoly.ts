/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Garmina to dowolny JSON */
// Pełne szczegóły jednej aktywności z Garmin Connect (na żądanie, bez zapisu w bazie):
// podsumowanie, przebieg w czasie (tętno, tempo, wysokość, kadencja, moc), okrążenia, czas w strefach, serie siłowe.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { zaszyfruj, odszyfruj } from './szyfrowanie';
import { garminGet, wazneTokeny, type GarminTokeny } from './klient';
import { graniceDlaTypu, strefyZSerii } from './strefy';

const MAKS_PUNKTOW = 600;

export type PozycjaPodsumowania = { etykieta: string; wartosc: string };
export type SeriaAktywnosci = { t: number[]; tetno: (number | null)[]; tempo: (number | null)[]; predkosc: (number | null)[]; wysokosc: (number | null)[]; kadencja: (number | null)[]; moc: (number | null)[]; dystans: (number | null)[] };
export type OkrazenieAktywnosci = { nr: number; dystans_m: number | null; czas_s: number | null; tetno_sr: number | null; tetno_max: number | null; tempo_s_km: number | null; predkosc_kmh: number | null; przewyzszenie_m: number | null; kadencja: number | null; moc: number | null; kcal: number | null };
export type SeriaSilowa = { nr: number; cwiczenie: string; powtorzenia: number | null; ciezar_kg: number | null; czas_s: number | null };
export type SzczegolyAktywnosci = {
  zrodlo: 'garmin' | 'baza';
  uwaga: string | null;
  nazwa: string; typ: string; start: string | null; opis: string | null;
  podsumowanie: PozycjaPodsumowania[];
  seria: SeriaAktywnosci | null;
  okrazenia: OkrazenieAktywnosci[];
  strefy: { strefa: number; od_bpm: number | null; czas_s: number }[];
  serie_silowe: SeriaSilowa[];
};

const liczba = (v: any): number | null => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const zaokr = (v: any, m = 0): number | null => { const n = liczba(v); return n === null ? null : Number(n.toFixed(m)); };
const czas = (s: number | null): string => {
  if (s === null || s <= 0) return '–';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = Math.round(s % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
const tempoZPredkosci = (mps: number | null): number | null => (mps && mps > 0.3 ? Math.round(1000 / mps) : null);
const tempoTxt = (sKm: number | null) => (sKm ? `${Math.floor(sKm / 60)}:${String(Math.round(sKm % 60) === 60 ? 59 : Math.round(sKm % 60)).padStart(2, '0')} /km` : '–');
const plDzies = (n: number, m = 1) => n.toFixed(m).replace('.', ',');
const kmh = (mps: number | null) => (mps && mps > 0 ? `${plDzies(mps * 3.6)} km/h` : '–');
// biegi i chodzenie: tempo min/km; rower, wiosłowanie, inne: prędkość km/h
export const czyTempo = (typ: string) => /run|walk|hik|treadmill/i.test(typ || '');

// oceny efektu treningowego Garmina po polsku
const OCENY: Record<string, string> = {
  NO_BENEFIT: 'brak efektu', RECOVERY: 'regeneracja', MINOR_AEROBIC_BENEFIT: 'niewielki efekt tlenowy',
  MAINTAINING_AEROBIC_BASE: 'utrzymanie bazy tlenowej', MAINTAINING_AEROBIC_FITNESS: 'utrzymanie formy tlenowej',
  IMPROVING_AEROBIC_BASE: 'poprawa bazy tlenowej', IMPROVING_AEROBIC_FITNESS: 'poprawa formy tlenowej',
  HIGHLY_IMPROVING_AEROBIC_BASE: 'wyraźna poprawa bazy tlenowej', HIGHLY_IMPROVING_AEROBIC_FITNESS: 'wyraźna poprawa formy tlenowej',
  IMPROVING_LACTATE_THRESHOLD: 'poprawa progu mleczanowego', HIGHLY_IMPROVING_LACTATE_THRESHOLD: 'wyraźna poprawa progu mleczanowego',
  IMPROVING_VO2_MAX: 'poprawa VO2max', HIGHLY_IMPROVING_VO2_MAX: 'wyraźna poprawa VO2max',
  MINOR_ANAEROBIC_BENEFIT: 'niewielki efekt beztlenowy', MAINTAINING_ANAEROBIC_FITNESS: 'utrzymanie formy beztlenowej',
  IMPROVING_ANAEROBIC_CAPACITY: 'poprawa wydolności beztlenowej', HIGHLY_IMPROVING_ANAEROBIC_CAPACITY: 'wyraźna poprawa wydolności beztlenowej',
  IMPROVING_ANAEROBIC_CAPACITY_AND_POWER: 'poprawa mocy i wydolności beztlenowej', OVERREACHING: 'przeciążenie',
};
const ocena = (v: any): string | null => {
  if (!v) return null;
  const k = String(v).toUpperCase().replace(/_\d+$/, '');
  return OCENY[k] || k.replace(/_/g, ' ').toLowerCase();
};

const KORZYSCI: Record<string, string> = {
  AEROBIC_BASE: 'baza tlenowa', TEMPO: 'tempo', LACTATE_THRESHOLD: 'próg', VO2MAX: 'VO2max',
  ANAEROBIC_CAPACITY: 'wydolność beztlenowa', SPEED: 'szybkość', RECOVERY: 'regeneracja', NO_BENEFIT: 'brak efektu',
};

// pola podsumowania Garmina -> etykieta i sposób wyświetlenia
const POLA: Array<[string, string, (v: number) => string]> = [
  ['distance', 'Dystans', v => `${plDzies(v / 1000, 2)} km`],
  ['duration', 'Czas całkowity', v => czas(v)],
  ['movingDuration', 'Czas w ruchu', v => czas(v)],
  ['elapsedDuration', 'Czas od startu do końca', v => czas(v)],
  ['averageHR', 'Tętno średnie', v => `${Math.round(v)} bpm`],
  ['maxHR', 'Tętno maksymalne', v => `${Math.round(v)} bpm`],
  ['minHR', 'Tętno minimalne', v => `${Math.round(v)} bpm`],
  ['recoveryHeartRate', 'Tętno po 2 min odpoczynku', v => `${Math.round(v)} bpm`],
  ['calories', 'Kalorie (aktywne + spoczynkowe)', v => `${Math.round(v)} kcal`],
  ['bmrCalories', 'Kalorie spoczynkowe', v => `${Math.round(v)} kcal`],
  ['trainingEffect', 'Efekt treningowy – tlenowy', v => plDzies(v)],
  ['anaerobicTrainingEffect', 'Efekt treningowy – beztlenowy', v => plDzies(v)],
  ['activityTrainingLoad', 'Obciążenie treningowe (load)', v => `${Math.round(v)}`],
  ['elevationGain', 'Suma podejść', v => `${Math.round(v)} m`],
  ['elevationLoss', 'Suma zejść', v => `${Math.round(v)} m`],
  ['minElevation', 'Wysokość min.', v => `${Math.round(v)} m`],
  ['maxElevation', 'Wysokość max.', v => `${Math.round(v)} m`],
  ['averageRunCadence', 'Kadencja średnia', v => `${Math.round(v)} kr/min`],
  ['maxRunCadence', 'Kadencja maksymalna', v => `${Math.round(v)} kr/min`],
  ['averageBikeCadence', 'Kadencja średnia (rower)', v => `${Math.round(v)} obr/min`],
  ['strideLength', 'Długość kroku', v => `${plDzies(v / 100, 2)} m`],
  ['groundContactTime', 'Czas kontaktu z podłożem', v => `${Math.round(v)} ms`],
  ['verticalOscillation', 'Oscylacja pionowa', v => `${plDzies(v)} cm`],
  ['verticalRatio', 'Współczynnik pionowy', v => `${plDzies(v)} %`],
  ['averagePower', 'Moc średnia', v => `${Math.round(v)} W`],
  ['maxPower', 'Moc maksymalna', v => `${Math.round(v)} W`],
  ['normalizedPower', 'Moc znormalizowana', v => `${Math.round(v)} W`],
  ['steps', 'Kroki', v => `${Math.round(v)}`],
  ['averageTemperature', 'Temperatura średnia', v => `${plDzies(v)} °C`],
  ['waterEstimated', 'Szacowana utrata płynów', v => `${Math.round(v)} ml`],
  ['averageRespirationRate', 'Oddechy średnio', v => `${plDzies(v)} /min`],
  ['maxRespirationRate', 'Oddechy maks.', v => `${plDzies(v)} /min`],
  ['differenceBodyBattery', 'Zmiana Body Battery', v => `${v > 0 ? '+' : ''}${Math.round(v)}`],
  ['totalSets', 'Serie (siłowe)', v => `${Math.round(v)}`],
  ['activeSets', 'Serie aktywne', v => `${Math.round(v)}`],
  ['totalExerciseReps', 'Powtórzenia łącznie', v => `${Math.round(v)}`],
];

function podsumowanieZ(s: any, typ = ''): PozycjaPodsumowania[] {
  const wynik: PozycjaPodsumowania[] = [];
  const predkosci: Array<[string, string, (v: number) => string]> = czyTempo(typ)
    ? [['averageSpeed', 'Tempo średnie', v => tempoTxt(tempoZPredkosci(v))], ['averageMovingSpeed', 'Tempo średnie w ruchu', v => tempoTxt(tempoZPredkosci(v))], ['maxSpeed', 'Tempo najszybsze', v => tempoTxt(tempoZPredkosci(v))]]
    : [['averageSpeed', 'Prędkość średnia', v => kmh(v)], ['averageMovingSpeed', 'Prędkość średnia w ruchu', v => kmh(v)], ['maxSpeed', 'Prędkość maksymalna', v => kmh(v)]];
  const pola = [...POLA.slice(0, 4), ...predkosci, ...POLA.slice(4)];
  for (const [klucz, etykieta, f] of pola) {
    const v = liczba(s?.[klucz]);
    if (v === null || (v === 0 && !['differenceBodyBattery'].includes(klucz))) continue;
    if (klucz === 'distance' && v < 50) continue;
    wynik.push({ etykieta, wartosc: f(v) });
  }
  const oT = ocena(s?.aerobicTrainingEffectMessage), oB = ocena(s?.anaerobicTrainingEffectMessage);
  if (oT) wynik.push({ etykieta: 'Ocena efektu tlenowego (Garmin)', wartosc: oT });
  if (oB && oB !== 'brak efektu') wynik.push({ etykieta: 'Ocena efektu beztlenowego (Garmin)', wartosc: oB });
  const korzysc = s?.trainingEffectLabel ? KORZYSCI[String(s.trainingEffectLabel).toUpperCase()] || String(s.trainingEffectLabel).replace(/_/g, ' ').toLowerCase() : null;
  if (korzysc) wynik.push({ etykieta: 'Główna korzyść (Garmin)', wartosc: korzysc });
  // RPE i odczucie wpisane w zegarku po treningu (Garmin zapisuje RPE ×10, odczucie 0–100)
  const rpe = liczba(s?.directWorkoutRpe), feel = liczba(s?.directWorkoutFeel);
  if (rpe !== null && rpe > 0) wynik.push({ etykieta: 'RPE z zegarka (1–10)', wartosc: plDzies(rpe > 10 ? rpe / 10 : rpe, 0) });
  if (feel !== null) wynik.push({ etykieta: 'Odczucie z zegarka', wartosc: `${Math.round(feel)}/100 (${feel <= 12 ? 'bardzo słabo' : feel <= 37 ? 'słabo' : feel <= 62 ? 'normalnie' : feel <= 87 ? 'dobrze' : 'bardzo dobrze'})` });
  return wynik;
}

// Przebieg w czasie: z „details” Garmina (metricDescriptors + activityDetailMetrics), zmniejszony do MAKS_PUNKTOW
function seriaZ(det: any, maksPunktow = MAKS_PUNKTOW): SeriaAktywnosci | null {
  const opisy: any[] = Array.isArray(det?.metricDescriptors) ? det.metricDescriptors : [];
  const wiersze: any[] = Array.isArray(det?.activityDetailMetrics) ? det.activityDetailMetrics : [];
  if (!opisy.length || !wiersze.length) return null;
  // spośród kluczy wybieramy ten, który ma najwięcej wartości (np. rower: kadencja rowerowa zamiast biegowej)
  const idx = (...klucze: string[]) => {
    let naj = -1, ile = 0;
    for (const k of klucze) {
      const o = opisy.find(x => x?.key === k);
      if (!o) continue;
      const i = Number(o.metricsIndex);
      let n = 0;
      for (let r = 0; r < wiersze.length; r += Math.max(1, Math.floor(wiersze.length / 200))) { const v = Number(wiersze[r]?.metrics?.[i]); if (Number.isFinite(v) && v > 0) n++; }
      if (naj < 0 || n > ile) { naj = i; ile = n; }
    }
    return naj;
  };
  const iT = idx('sumElapsedDuration', 'sumDuration'), iTs = idx('directTimestamp');
  const iHr = idx('directHeartRate'), iV = idx('directSpeed', 'directEnhancedSpeed'), iEl = idx('directElevation', 'directEnhancedElevation');
  const iKad = idx('directRunCadence', 'directDoubleCadence', 'directBikeCadence'), iMoc = idx('directPower'), iDyst = idx('sumDistance');
  const krok = Math.max(1, Math.ceil(wiersze.length / maksPunktow));
  const s: SeriaAktywnosci = { t: [], tetno: [], tempo: [], predkosc: [], wysokosc: [], kadencja: [], moc: [], dystans: [] };
  const ts0 = iTs >= 0 ? liczba(wiersze[0]?.metrics?.[iTs]) : null;
  const pole = (m: any[], i: number) => (i >= 0 ? liczba(m[i]) : null);
  for (let k = 0; k < wiersze.length; k += krok) {
    const m: any[] = Array.isArray(wiersze[k]?.metrics) ? wiersze[k].metrics : [];
    let t = pole(m, iT);
    if (t === null && ts0 !== null) { const ts = pole(m, iTs); t = ts !== null ? (ts - ts0) / 1000 : null; }
    if (t === null) t = k;
    s.t.push(Math.round(t));
    s.tetno.push(zaokr(pole(m, iHr)));
    s.tempo.push(tempoZPredkosci(pole(m, iV)));
    { const v = pole(m, iV); s.predkosc.push(v !== null && v >= 0 ? Number((v * 3.6).toFixed(1)) : null); }
    s.wysokosc.push(zaokr(pole(m, iEl), 1));
    s.kadencja.push(zaokr(pole(m, iKad)));
    s.moc.push(zaokr(pole(m, iMoc)));
    s.dystans.push(zaokr(pole(m, iDyst)));
  }
  return s;
}

function okrazeniaZ(odc: any): OkrazenieAktywnosci[] {
  const laps: any[] = Array.isArray(odc?.lapDTOs) ? odc.lapDTOs : [];
  return laps.map((l, i) => ({
    nr: Number(l.lapIndex || i + 1),
    dystans_m: zaokr(l.distance), czas_s: zaokr(l.duration),
    tetno_sr: zaokr(l.averageHR), tetno_max: zaokr(l.maxHR),
    tempo_s_km: tempoZPredkosci(liczba(l.averageSpeed)),
    predkosc_kmh: liczba(l.averageSpeed) ? Number((Number(l.averageSpeed) * 3.6).toFixed(1)) : null,
    przewyzszenie_m: zaokr(l.elevationGain), kadencja: zaokr(l.averageRunCadence ?? l.averageBikeCadence),
    moc: zaokr(l.averagePower), kcal: zaokr(l.calories),
  }));
}

function serieSiloweZ(ex: any): SeriaSilowa[] {
  const serie: any[] = Array.isArray(ex?.exerciseSets) ? ex.exerciseSets : [];
  const wynik: SeriaSilowa[] = [];
  for (const s of serie) {
    if (String(s?.setType || '').toUpperCase() === 'REST') continue;
    const c = Array.isArray(s?.exercises) && s.exercises[0] ? s.exercises[0] : {};
    const nazwa = String(c.name || c.category || 'ćwiczenie').replace(/_/g, ' ').toLowerCase();
    const ciezar = liczba(s?.weight);
    wynik.push({ nr: wynik.length + 1, cwiczenie: nazwa, powtorzenia: zaokr(s?.repetitionCount), ciezar_kg: ciezar !== null && ciezar > 0 ? Number((ciezar > 1000 ? ciezar / 1000 : ciezar).toFixed(1)) : null, czas_s: zaokr(s?.duration) });
  }
  return wynik;
}

// Dane zapisane w bazie (gdy Garmin nie jest połączony albo nie odpowiada)
function zBazy(a: any, uwaga: string): SzczegolyAktywnosci {
  const podsumowanie = podsumowanieZ({ distance: a.dystans_m, duration: a.czas_s, averageHR: a.tetno_sr, maxHR: a.tetno_max, calories: a.kalorie, activityTrainingLoad: a.dane?.training_load,
    trainingEffect: a.dane?.te_aerobic, anaerobicTrainingEffect: a.dane?.te_anaerobic, trainingEffectLabel: a.dane?.te_label,
    directWorkoutRpe: a.dane?.rpe_zegarek, directWorkoutFeel: a.dane?.odczucie_zegarek, averageRunCadence: a.dane?.kadencja, averagePower: a.dane?.moc_sr }, a.typ || '');
  const okr: any[] = Array.isArray(a.odcinki) ? a.odcinki : [];
  return {
    zrodlo: 'baza', uwaga, nazwa: a.nazwa || 'Trening', typ: a.typ || '', start: a.start_at, opis: null, podsumowanie, seria: null,
    okrazenia: okr.map((l: any) => ({ nr: l.nr, dystans_m: l.d || null, czas_s: l.t || null, tetno_sr: l.hr ?? null, tetno_max: l.hrMax ?? null, tempo_s_km: l.d > 50 && l.t > 0 ? Math.round(l.t / (l.d / 1000)) : null, predkosc_kmh: l.d > 50 && l.t > 0 ? Number(((l.d / l.t) * 3.6).toFixed(1)) : null, przewyzszenie_m: null, kadencja: null, moc: null, kcal: null })),
    strefy: Array.isArray(a.dane?.zones_sec) ? a.dane.zones_sec.map((s: number, i: number) => ({ strefa: i + 1, od_bpm: null, czas_s: Number(s) || 0 })) : [],
    serie_silowe: [],
  };
}

// Trening z listy aktywności (42 dni) albo – starszy bieg – z historii biegów (cel „Bieg”), w tym samym kształcie
export async function wczytajAktywnosc(klientId: number, zrodloId: string): Promise<any | null> {
  const db = supabaseSerwer();
  const { data: a } = await db.from('hyrox_aktywnosci')
    .select('zrodlo_id, start_at, typ, nazwa, czas_s, dystans_m, tetno_sr, tetno_max, kalorie, odcinki, dane')
    .eq('klient_id', klientId).eq('zrodlo_id', zrodloId).maybeSingle();
  if (a) return a;
  const { data: b } = await db.from('hyrox_biegi')
    .select('zrodlo_id, start_at, typ, nazwa, czas_s, dystans_m, tetno_sr, tetno_max, kilometry, dane')
    .eq('klient_id', klientId).eq('zrodlo_id', zrodloId).maybeSingle();
  if (!b) return null;
  const x: any = b, g: any = x.dane || {};
  const num = (v: any) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    zrodlo_id: x.zrodlo_id, start_at: x.start_at, typ: x.typ, nazwa: x.nazwa, czas_s: x.czas_s, dystans_m: x.dystans_m,
    tetno_sr: x.tetno_sr, tetno_max: x.tetno_max, kalorie: num(g.calories) !== null ? Math.round(Number(g.calories)) : null,
    odcinki: Array.isArray(x.kilometry) ? x.kilometry.map((k: any) => ({ nr: k.km, d: k.d, t: k.t, hr: k.hr, hrMax: k.hrMax })) : null,
    dane: {
      training_load: num(g.activityTrainingLoad), te_aerobic: num(g.aerobicTrainingEffect), te_anaerobic: num(g.anaerobicTrainingEffect),
      te_label: g.trainingEffectLabel ?? null, kadencja: num(g.averageRunningCadenceInStepsPerMinute), moc_sr: num(g.avgPower),
    },
  };
}

// maksPunktow: ile punktów przebiegu zwrócić (ekran: 600; trener AI: więcej, by mieć tętno co kilka sekund)
export async function szczegolyAktywnosci(klientId: number, zrodloId: string, maksPunktow = MAKS_PUNKTOW): Promise<SzczegolyAktywnosci | null> {
  const db = supabaseSerwer();
  const a = await wczytajAktywnosc(klientId, zrodloId);
  if (!a) return null;
  if (!/^\d{1,20}$/.test(zrodloId)) return zBazy(a, zrodloId.startsWith('strava_') ? 'Trening ze Stravy – pokazujemy dane zapisane w aplikacji (okrążenia i strefy z zapisu tętna).' : 'Szczegóły dostępne tylko dla treningów z Garmina.');
  const { data: pol } = await db.from('hyrox_garmin').select('tokeny').eq('klient_id', klientId).maybeSingle();
  if (!pol) return zBazy(a, 'Konto Garmin nie jest połączone – pokazujemy dane zapisane w aplikacji.');
  try {
    const { tokeny, zmienione } = await wazneTokeny(odszyfruj<GarminTokeny>(pol.tokeny));
    if (zmienione) await db.from('hyrox_garmin').update({ tokeny: zaszyfruj(tokeny) }).eq('klient_id', klientId);
    const at = tokeny.oauth2.access_token;
    const [glowne, det, odc, strefy, cwicz] = await Promise.all([
      garminGet<any>(`/activity-service/activity/${zrodloId}`, at),
      garminGet<any>(`/activity-service/activity/${zrodloId}/details?maxChartSize=2000&maxPolylineSize=0`, at),
      garminGet<any>(`/activity-service/activity/${zrodloId}/splits`, at),
      garminGet<any[]>(`/activity-service/activity/${zrodloId}/hrTimeInZones`, at),
      garminGet<any>(`/activity-service/activity/${zrodloId}/exerciseSets`, at),
    ]);
    if (!glowne) return zBazy(a, 'Garmin nie odpowiedział – pokazujemy dane zapisane w aplikacji.');
    const s = glowne.summaryDTO || {};
    const typ = String(glowne.activityTypeDTO?.typeKey || a.typ || '');
    // czas w strefach według OBECNYCH stref z zegarka (Garmin pokazuje strefy z dnia treningu)
    const { data: prof } = await db.from('hyrox_profil').select('dane').eq('klient_id', klientId).maybeSingle();
    const pd: any = prof?.dane || {};
    const progi = { hrMax: Number(pd.hr_max) || 185, lthr: Number(pd.lthr_bpm) || 166, granice: graniceDlaTypu(pd.strefy_sporty, typ) };
    const zSerii = strefyZSerii(det, progi);
    const granice5 = progi.granice;
    const strefyObecne = zSerii ? zSerii.map((czas_s, i) => ({ strefa: i + 1, od_bpm: granice5 ? granice5[i] : null, czas_s })) : null;
    return {
      zrodlo: 'garmin', uwaga: null,
      nazwa: String(glowne.activityName || a.nazwa || 'Trening'),
      typ,
      start: a.start_at,
      opis: glowne.description ? String(glowne.description) : null,
      podsumowanie: podsumowanieZ({ ...s, activityTrainingLoad: s.activityTrainingLoad ?? a.dane?.training_load }, typ),
      seria: seriaZ(det, maksPunktow),
      okrazenia: okrazeniaZ(odc),
      strefy: strefyObecne || (Array.isArray(strefy) ? strefy : []).map((z: any) => ({ strefa: Number(z.zoneNumber), od_bpm: zaokr(z.zoneLowBoundary), czas_s: Math.round(Number(z.secsInZone) || 0) }))
        .filter(z => z.strefa >= 1 && z.strefa <= 5).sort((x, y) => x.strefa - y.strefa),
      serie_silowe: serieSiloweZ(cwicz),
    };
  } catch {
    return zBazy(a, 'Nie udało się pobrać szczegółów z Garmina – pokazujemy dane zapisane w aplikacji.');
  }
}
