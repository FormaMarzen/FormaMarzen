/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Garmina to dowolny JSON */
// Pobieranie danych z Garmin Connect do tabel HYROX (dla jednego zawodnika na raz).
// Logika odczytu pól jak w Hybrid Coach; zapis do: hyrox_dane_dzienne, hyrox_aktywnosci, hyrox_profil.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { zaszyfruj, odszyfruj } from './szyfrowanie';
import { garminGet, wazneTokeny, type GarminTokeny } from './klient';

const MAKS_DNI_NA_RAZ = 10;
const MAKS_ODCINKOW_NA_RAZ = 15;
const MAKS_STREF_NA_RAZ = 20;

function dataWarszawa(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function plusDni(s: string, n: number): string {
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const liczba = (v: any): number | null => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const calk = (v: any): number | null => { const n = liczba(v); return n === null ? null : Math.round(n); };

function odchylenieTemp(sen: any): number | null {
  if (!sen) return null;
  const dto = sen.dailySleepDTO || {};
  const kand = [dto.avgSkinTempDeviationC, dto.skinTempDeviationC, dto.averageSkinTempDeviation, sen.avgSkinTempDeviationC,
    sen.skinTempDeviationC, sen.skinTempData?.avgSkinTempDeviationC, sen.skinTempData?.averageDeviation, dto.skinTempData?.avgSkinTempDeviationC];
  for (const k of kand) { const n = liczba(k); if (n !== null) return Number(n.toFixed(2)); }
  for (const arr of [sen.sleepSkinTemp, sen.skinTempList, dto.sleepSkinTemp]) {
    if (Array.isArray(arr) && arr.length) {
      const w = arr.map((x: any) => Number(x?.deviation ?? x?.value ?? NaN)).filter((v: number) => !isNaN(v) && Math.abs(v) < 5);
      if (w.length) return Number((w.reduce((a: number, b: number) => a + b, 0) / w.length).toFixed(2));
    }
  }
  return null;
}

// Progi tętna zawodnika. granice = dolne granice stref Z2–Z5 ustawione w zegarku (Garmin), gdy są dostępne –
// wtedy strefy w aplikacji liczą się dokładnie tak jak w zegarku.
type Progi = { hrMax: number; lthr: number; granice: number[] | null };

function strefaDlaTetna(hr: number, p: Progi): number {
  if (p.granice) {
    let s = 0;
    for (let i = 0; i < 4; i++) if (hr >= p.granice[i]) s = i + 1;
    return s;
  }
  if (hr <= Math.round(p.hrMax * 0.72)) return 0;
  if (hr <= Math.round(p.hrMax * 0.82)) return 1;
  if (hr <= p.lthr) return 2;
  if (hr <= Math.round(p.hrMax * 0.96)) return 3;
  return 4;
}
const podpisProgow = (p: Progi) => `${p.hrMax}/${p.lthr}/${p.granice ? p.granice.join(',') : 'wzor'}`;

function strefyZOkrazen(okr: any[], srHr: number | null, czas: number, p: Progi): { zones: number[]; przyblizone: boolean } {
  const zones: number[] = [0, 0, 0, 0, 0];
  for (const l of okr) if (l.hr && l.hr > 60 && l.t > 0) zones[strefaDlaTetna(l.hr, p)] += l.t;
  if (zones.reduce((a, b) => a + b, 0) === 0 && srHr && srHr > 60 && czas > 0) {
    zones[strefaDlaTetna(srHr, p)] = czas;
    return { zones, przyblizone: !okr.length };
  }
  return { zones, przyblizone: false };
}

// Strefy tętna z ustawień zegarka (bieganie, a gdy brak – ustawienia domyślne)
function strefyZegarka(lista: any): { hrMax: number; lthr: number; granice: number[] | null } {
  const wynik = { hrMax: 0, lthr: 0, granice: null as number[] | null };
  if (!Array.isArray(lista) || !lista.length) return wynik;
  const sport = (z: any) => String(z?.sport || '').toUpperCase();
  const s = lista.find((z: any) => sport(z) === 'RUNNING') || lista.find((z: any) => sport(z) === 'DEFAULT') || lista[0];
  const m = Number(s?.maxHeartRateUsed || s?.maxHeartRate || 0);
  if (m >= 145 && m <= 215) wynik.hrMax = Math.round(m);
  const lt = Number(s?.lactateThresholdHeartRateUsed || 0);
  if (lt >= 125 && lt <= 200) wynik.lthr = Math.round(lt);
  const g = [s?.zone2Floor, s?.zone3Floor, s?.zone4Floor, s?.zone5Floor].map((v: any) => Number(v || 0));
  if (g.every((v, i) => v >= 60 && v <= 220 && (i === 0 || v > g[i - 1]))) wynik.granice = g.map(v => Math.round(v));
  return wynik;
}

// Próg mleczanowy z zegarka – Garmin zwraca listę wpisów (osobno prędkość, osobno tętno)
function progZZegarka(lt: any): number {
  const wpisy = Array.isArray(lt) ? lt : lt ? [lt] : [];
  for (const w of wpisy) {
    const v = Number(w?.heartRate || w?.lactateThresholdHeartRate || 0);
    if (v >= 125 && v <= 200) return Math.round(v);
  }
  return 0;
}

function efIDryf(okrazenia: any[], dystansM: number, czasS: number, srHr: number | null): { ef: number | null; dryf: number | null } {
  let ef: number | null = null;
  if (dystansM >= 1500 && czasS > 0 && srHr && srHr > 90) ef = Number(((dystansM / (czasS / 60)) / srHr).toFixed(3));
  let dryf: number | null = null;
  const ok = okrazenia.filter(l => l.d >= 400 && l.t > 30 && l.hr && l.hr > 90);
  if (ok.length >= 4) {
    const pol = Math.floor(ok.length / 2);
    const efPol = (a: any[]) => {
      const d = a.reduce((s, x) => s + x.d, 0), t = a.reduce((s, x) => s + x.t, 0), h = a.reduce((s, x) => s + x.hr, 0) / a.length;
      return t > 0 && h > 0 ? (d / (t / 60)) / h : 0;
    };
    const e1 = efPol(ok.slice(0, pol)), e2 = efPol(ok.slice(pol));
    if (e1 > 0 && e2 > 0) dryf = Number((((e1 - e2) / e1) * 100).toFixed(1));
  }
  return { ef, dryf };
}

function czyBieg(typ: string, nazwa: string): boolean {
  return /running|run|treadmill|trail_running|track_running/.test(typ.toLowerCase()) || /\bbieg\b/.test(nazwa.toLowerCase());
}

// Waga i skład ciała z Garmin Connect. Zwraca mapę: dzień -> pola sklad_* (ostatni pomiar z danego dnia).
async function pobierzSkladCiala(at: string, od: string, doD: string): Promise<Map<string, Record<string, any>>> {
  const kg = (v: any): number | null => { const n = liczba(v); if (n === null || n <= 0) return null; return Number((n > 500 ? n / 1000 : n).toFixed(1)); };
  const zaokr = (v: any, m = 1): number | null => { const n = liczba(v); return n === null || n <= 0 ? null : Number(n.toFixed(m)); };
  const pomiary: any[] = [];
  const zakres = await garminGet<any>(`/weight-service/weight/dateRange?startDate=${od}&endDate=${doD}`, at);
  if (Array.isArray(zakres?.dateWeightList)) pomiary.push(...zakres.dateWeightList);
  if (!pomiary.length) {
    const dzienne = await garminGet<any>(`/weight-service/weight/range/${od}/${doD}?includeAll=true`, at);
    for (const d of (Array.isArray(dzienne?.dailyWeightSummaries) ? dzienne.dailyWeightSummaries : [])) {
      if (d?.latestWeight) pomiary.push({ ...d.latestWeight, calendarDate: d.latestWeight.calendarDate || d.summaryDate });
    }
  }
  const wynik = new Map<string, Record<string, any>>();
  const czasPom = (p: any) => Number(p?.timestampGMT || p?.date || 0);
  for (const p of [...pomiary].sort((a, b) => czasPom(a) - czasPom(b))) {
    const dzien = String(p?.calendarDate || '').slice(0, 10);
    const waga = kg(p?.weight);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dzien) || waga === null) continue;
    wynik.set(dzien, {
      sklad_waga_kg: waga,
      sklad_bmi: zaokr(p.bmi),
      sklad_tluszcz_proc: zaokr(p.bodyFat),
      sklad_woda_proc: zaokr(p.bodyWater),
      sklad_miesnie_kg: kg(p.muscleMass),
      sklad_kosci_kg: kg(p.boneMass),
      sklad_tluszcz_trzewny: zaokr(p.visceralFat, 0),
      sklad_wiek_metaboliczny: zaokr(p.metabolicAge, 0),
      sklad_zrodlo: p.sourceType ? String(p.sourceType) : null,
    });
  }
  return wynik;
}

export type WynikPobrania = { dni: number; aktywnosci: number; zakres: string; pierwszePobranieZakonczone: boolean };

export async function pobierzDlaZawodnika(klientId: number): Promise<WynikPobrania> {
  const db = supabaseSerwer();
  const { data: pol, error } = await db.from('hyrox_garmin').select('*').eq('klient_id', klientId).maybeSingle();
  if (error) throw new Error('Błąd odczytu połączenia z Garminem.');
  if (!pol) throw new Error('Zawodnik nie ma połączonego konta Garmin.');
  await db.from('hyrox_garmin').update({ ostatnia_proba_at: new Date().toISOString() }).eq('klient_id', klientId);

  try {
    // 1. dostęp
    const { tokeny, zmienione } = await wazneTokeny(odszyfruj<GarminTokeny>(pol.tokeny));
    if (zmienione) await db.from('hyrox_garmin').update({ tokeny: zaszyfruj(tokeny) }).eq('klient_id', klientId);
    const at = tokeny.oauth2.access_token;

    let displayName: string = pol.display_name || '';
    if (!displayName) {
      const prof = await garminGet<any>('/userprofile-service/socialProfile', at);
      displayName = prof?.displayName ? String(prof.displayName) : '';
      if (displayName) await db.from('hyrox_garmin').update({ display_name: displayName }).eq('klient_id', klientId);
    }
    if (!displayName) throw new Error('Garmin nie zwrócił profilu użytkownika.');

    // 2. które dni pobrać
    const dzis = dataWarszawa();
    const najstarszy = plusDni(dzis, -29);
    const odOstatniego = pol.ostatnie_pobranie_at ? plusDni(dataWarszawa(new Date(pol.ostatnie_pobranie_at)), -1) : null;
    const dni: string[] = [];
    const startNowych = odOstatniego && odOstatniego > najstarszy ? odOstatniego : najstarszy;
    for (let d = dzis; d >= startNowych && dni.length < MAKS_DNI_NA_RAZ; d = plusDni(d, -1)) dni.push(d);
    // pierwsze pobranie: dociąganie wstecz do 30 dni
    let zaladowanoOd: string = pol.zaladowano_od || dzis;
    if (dni.length < MAKS_DNI_NA_RAZ && zaladowanoOd > najstarszy) {
      for (let d = plusDni(zaladowanoOd, -1); d >= najstarszy && dni.length < MAKS_DNI_NA_RAZ; d = plusDni(d, -1)) {
        if (!dni.includes(d)) dni.push(d);
      }
    }
    const minDzien = dni.reduce((a, b) => (a < b ? a : b), dzis);
    if (!pol.zaladowano_od || minDzien < zaladowanoOd) zaladowanoOd = minDzien;

    // 3. dane dzienne
    // HRV – zapytania o ciągłe zakresy dni (np. najnowsze dni + dociągane starsze)
    const posortowane = [...dni].sort();
    const zakresy: Array<[string, string]> = [];
    for (const d of posortowane) {
      const ost = zakresy[zakresy.length - 1];
      if (ost && plusDni(ost[1], 1) === d) ost[1] = d; else zakresy.push([d, d]);
    }
    const hrvMapa = new Map<string, any>();
    for (const [od, doD] of zakresy) {
      const hrvZakres = await garminGet<any>(`/hrv-service/hrv/daily/${od}/${doD}`, at);
      for (const h of (Array.isArray(hrvZakres?.hrvSummaries) ? hrvZakres.hrvSummaries : [])) {
        if (h?.calendarDate) hrvMapa.set(String(h.calendarDate), h);
      }
    }
    const { data: istniejace } = await db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).gte('data', minDzien);
    const poprzednie = new Map<string, any>((istniejace || []).map((r: any) => [r.data, r.dane || {}]));
    const wiersze: any[] = [];
    for (const d of dni) {
      const [sum, sen, got, status] = await Promise.all([
        garminGet<any>(`/usersummary-service/usersummary/daily/${displayName}?calendarDate=${d}`, at),
        garminGet<any>(`/wellness-service/wellness/dailySleepData/${displayName}?date=${d}&nonSleepBufferMinutes=60`, at),
        garminGet<any>(`/metrics-service/metrics/trainingreadiness/${d}`, at),
        garminGet<any>(`/metrics-service/metrics/trainingstatus/aggregated/${d}`, at),
      ]);
      const sdto = sen?.dailySleepDTO || {};
      const wyniki = sdto.sleepScores?.overall || {};
      let nocneHr = calk(sdto.averageHeartRate);
      if (!nocneHr && Array.isArray(sen?.sleepHeartRate)) {
        const p = sen.sleepHeartRate.map((s: any) => Number(s?.value || 0)).filter((v: number) => v > 30 && v < 180);
        if (p.length) nocneHr = Math.round(p.reduce((a: number, b: number) => a + b, 0) / p.length);
      }
      const gotowosc = Array.isArray(got) && got.length ? got[0] : (got && typeof got === 'object' ? got : null);
      const urz = status?.mostRecentTrainingStatus?.latestTrainingStatusData || {};
      const pierwszeUrz: any = Object.values(urz)[0] || {};
      const obc = pierwszeUrz?.acuteTrainingLoadDTO || {};
      const hrv = hrvMapa.get(d);
      const nowe: Record<string, any> = {
        hrv_last_night_avg: calk(hrv?.lastNightAvg),
        hrv_5min_high: calk(hrv?.lastNight5MinHigh),
        hrv_weekly_avg: calk(hrv?.weeklyAvg),
        hrv_status: hrv?.status ? String(hrv.status) : null,
        sleep_score: calk(wyniki.value),
        sleep_total_sec: calk(sdto.sleepTimeSeconds),
        sleep_deep_sec: calk(sdto.deepSleepSeconds),
        sleep_rem_sec: calk(sdto.remSleepSeconds),
        sleep_light_sec: calk(sdto.lightSleepSeconds),
        sleep_awake_sec: calk(sdto.awakeSleepSeconds),
        sleep_awakenings: calk(sdto.awakeCount),
        skin_temp_deviation_c: odchylenieTemp(sen),
        resting_hr: calk(sum?.restingHeartRate),
        avg_overnight_hr: nocneHr,
        stress_avg: calk(sum?.averageStressLevel),
        stress_max: calk(sum?.maxStressLevel),
        rest_stress_sec: calk(sum?.restStressDuration),
        total_calories_cpm: calk(sum?.totalKilocalories),
        bmr_kcal: calk(sum?.bmrKilocalories),
        active_calories: calk(sum?.activeKilocalories),
        body_battery_charged: calk(sum?.bodyBatteryChargedValue),
        body_battery_drained: calk(sum?.bodyBatteryDrainedValue),
        body_battery_high: calk(sum?.bodyBatteryHighestValue),
        body_battery_low: calk(sum?.bodyBatteryLowestValue),
        training_readiness: calk(gotowosc?.score),
        recovery_time_hours: liczba(gotowosc?.recoveryTime) !== null ? Number((Number(gotowosc.recoveryTime) / 60).toFixed(1)) : null,
        acute_load: liczba(obc.dailyTrainingLoadAcute),
        chronic_load: liczba(obc.dailyTrainingLoadChronic),
      };
      const maCos = Object.values(nowe).some(v => v !== null);
      if (!maCos) continue;
      const scalone = { ...(poprzednie.get(d) || {}) };
      for (const [k, v] of Object.entries(nowe)) if (v !== null) scalone[k] = v;
      wiersze.push({ klient_id: klientId, data: d, dane: scalone, pobrano_at: new Date().toISOString() });
    }
    if (wiersze.length) {
      const { error: e } = await db.from('hyrox_dane_dzienne').upsert(wiersze, { onConflict: 'klient_id,data' });
      if (e) throw new Error(`Błąd zapisu danych dziennych: ${e.message}`);
    }

    // 3b. waga i skład ciała (wagi Garmin Index / wpisy ręczne w Garmin Connect) – 90 dni, ostatni pomiar z dnia
    const sklad = await pobierzSkladCiala(at, plusDni(dzis, -89), dzis);
    if (sklad.size) {
      const { data: istn } = await db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).in('data', [...sklad.keys()]);
      const mapaIstn = new Map<string, any>((istn || []).map((r: any) => [r.data, r.dane || {}]));
      const wierszeSkladu = [...sklad.entries()].map(([d, pom]) => ({
        klient_id: klientId, data: d, dane: { ...(mapaIstn.get(d) || wiersze.find(w => w.data === d)?.dane || {}), ...pom },
      }));
      const { error: e } = await db.from('hyrox_dane_dzienne').upsert(wierszeSkladu, { onConflict: 'klient_id,data' });
      if (e) throw new Error(`Błąd zapisu składu ciała: ${e.message}`);
    }

    // 4. progi tętna (HRmax, LTHR) – przede wszystkim wartości ustawione w zegarku
    const start42 = plusDni(dzis, -41);
    const [lista, lt, strefyA, vo2, wytrz, hrv28] = await Promise.all([
      garminGet<any[]>(`/activitylist-service/activities/search/activities?start=0&limit=100&startDate=${start42}`, at),
      garminGet<any>('/biometric-service/biometric/latestLactateThreshold', at),
      garminGet<any[]>('/biometric-service/heartRateZones', at),
      garminGet<any[]>(`/metrics-service/metrics/maxmet/daily/${plusDni(dzis, -27)}/${dzis}`, at),
      garminGet<any>(`/metrics-service/metrics/endurancescore/stats?startDate=${plusDni(dzis, -27)}&endDate=${dzis}&aggregation=weekly`, at),
      garminGet<any>(`/hrv-service/hrv/daily/${plusDni(dzis, -27)}/${dzis}`, at),
    ]);
    const strefy = Array.isArray(strefyA) && strefyA.length ? strefyA : await garminGet<any[]>('/biometric-service/biometric/heartRateZones', at);
    const aktywnosci = Array.isArray(lista) ? lista : [];
    let maxObs = 0, prog20 = 0;
    for (const a of aktywnosci) {
      const mx = Number(a.maxHR || 0), sr = Number(a.averageHR || 0), t = Number(a.duration || 0);
      if (mx >= 140 && mx <= 206 && mx > maxObs) maxObs = Math.round(mx);
      if (t >= 1080 && sr >= 135 && sr <= 192 && sr > prog20) prog20 = Math.round(sr);
    }
    const zeg = strefyZegarka(strefy);
    const ltZeg = progZZegarka(lt) || zeg.lthr;
    const { data: profPop } = await db.from('hyrox_profil').select('dane').eq('klient_id', klientId).maybeSingle();
    const daneProf: Record<string, any> = { ...(profPop?.dane || {}) };
    const zrodloPop = daneProf.progi_zrodlo || {};
    const reczneMax = Number(daneProf.reczne_hr_max || 0), reczneLt = Number(daneProf.reczne_lthr || 0);
    // kolejność: ustawione ręcznie > zegarek > (poprzednia wartość z zegarka) > obliczone z treningów
    let hrMax: number, zrMax: string;
    if (reczneMax) { hrMax = reczneMax; zrMax = 'reczne'; }
    else if (zeg.hrMax) { hrMax = zeg.hrMax; zrMax = 'zegarek'; }
    else if (zrodloPop.hr_max === 'zegarek' && Number(daneProf.hr_max)) { hrMax = Number(daneProf.hr_max); zrMax = 'zegarek'; }
    else if (maxObs) { hrMax = maxObs; zrMax = 'treningi'; }
    else { hrMax = Number(daneProf.hr_max || 185); zrMax = 'szacunek'; }
    let lthr: number, zrLt: string;
    if (reczneLt) { lthr = reczneLt; zrLt = 'reczne'; }
    else if (ltZeg) { lthr = ltZeg; zrLt = 'zegarek'; }
    else if (zrodloPop.lthr === 'zegarek' && Number(daneProf.lthr_bpm)) { lthr = Number(daneProf.lthr_bpm); zrLt = 'zegarek'; }
    else if (prog20) { lthr = prog20; zrLt = 'treningi'; }
    else { lthr = Number(daneProf.lthr_bpm || Math.round(hrMax * 0.895)); zrLt = 'szacunek'; }
    // granice stref z zegarka tylko, gdy progi też są z zegarka (inaczej wzór od HRmax/LTHR)
    const granice = zrMax === 'zegarek' && zrLt !== 'reczne' ? (zeg.granice || daneProf.strefy_granice || null) : null;
    const progi: Progi = { hrMax, lthr, granice: Array.isArray(granice) && granice.length === 4 ? granice : null };
    const podpis = podpisProgow(progi);

    // 5. aktywności (42 dni) + odcinki dla ostatnich 14 dni
    const { data: zapisane } = await db.from('hyrox_aktywnosci').select('zrodlo_id, dane, odcinki').eq('klient_id', klientId).gte('start_at', `${start42}T00:00:00Z`);
    const zOdcinkami = new Set((zapisane || []).filter((r: any) => Array.isArray(r.dane?.zones_sec)).map((r: any) => r.zrodlo_id));
    const daneZapisanych = new Map<string, any>((zapisane || []).map((r: any) => [r.zrodlo_id, r.dane || {}]));
    const odcinkiZapisanych = new Map<string, any[]>((zapisane || []).map((r: any) => [r.zrodlo_id, Array.isArray(r.odcinki) ? r.odcinki : []]));
    const start14 = plusDni(dzis, -13);
    let pobranoOdcinkow = 0, pobranoStref = 0;
    const doZapisu: any[] = [];
    for (const a of aktywnosci) {
      const id = String(a.activityId || '');
      if (!id) continue;
      const nazwa = String(a.activityName || 'Trening Garmin');
      const typ = String(a.activityType?.typeKey || '');
      const startLok = String(a.startTimeLocal || '');
      const dataAkt = startLok ? startLok.split(' ')[0] : dzis;
      const startGmt = a.startTimeGMT ? `${String(a.startTimeGMT).replace(' ', 'T')}Z` : null;
      const czas = Math.round(Number(a.duration || 0));
      const dyst = Math.round(Number(a.distance || 0));
      const srHr = a.averageHR ? Math.round(Number(a.averageHR)) : null;
      const mxHr = a.maxHR && Number(a.maxHR) <= 206 ? Math.round(Number(a.maxHR)) : null;
      let dane: Record<string, any> = { ...(daneZapisanych.get(id) || {}), typeKey: typ, data_lokalna: dataAkt, training_load: liczba(a.activityTrainingLoad) };
      if (!zOdcinkami.has(id) && dataAkt >= start14 && pobranoOdcinkow < MAKS_ODCINKOW_NA_RAZ) {
        pobranoOdcinkow++;
        const odc = await garminGet<any>(`/activity-service/activity/${id}/splits`, at);
        const laps = Array.isArray(odc?.lapDTOs) ? odc.lapDTOs : [];
        const okr = laps.map((l: any, i: number) => ({
          nr: Number(l.lapIndex || i + 1), d: Math.round(Number(l.distance || 0)), t: Math.round(Number(l.duration || 0)),
          hr: l.averageHR ? Math.round(Number(l.averageHR)) : null,
        }));
        const { zones } = strefyZOkrazen(okr, srHr, czas, progi);
        const { ef, dryf } = czyBieg(typ, nazwa) ? efIDryf(okr, dyst, czas, srHr) : { ef: null, dryf: null };
        dane = { ...dane, zones_sec: zones, zones_przyblizone: false, progi: podpis, ef, dryf_proc: dryf };
        if (okr.length) doZapisu.push({ id, odcinki: okr });
      } else if (!dane.zones_garmin && (!Array.isArray(dane.zones_sec) || dane.progi !== podpis) && srHr && srHr > 60 && czas > 0) {
        // brak stref albo zmieniły się progi tętna -> przeliczenie z zapisanych okrążeń (lub średniego tętna)
        const { zones, przyblizone } = strefyZOkrazen(odcinkiZapisanych.get(id) || [], srHr, czas, progi);
        dane = { ...dane, zones_sec: zones, zones_przyblizone: przyblizone, progi: podpis };
      }
      // czas w strefach dokładnie jak w Garmin Connect (strefy właściwe dla sportu: bieg, rower…)
      if (!dane.zones_garmin && srHr && pobranoStref < MAKS_STREF_NA_RAZ) {
        pobranoStref++;
        const zg = await garminGet<any[]>(`/activity-service/activity/${id}/hrTimeInZones`, at);
        const z: number[] = [0, 0, 0, 0, 0];
        for (const x of (Array.isArray(zg) ? zg : [])) {
          const nr = Number(x?.zoneNumber), sek = Math.round(Number(x?.secsInZone) || 0);
          if (nr >= 1 && nr <= 5) z[nr - 1] += sek;
        }
        if (z.reduce((a, b) => a + b, 0) > 0) {
          dane = { ...dane, zones_sec: z, zones_przyblizone: false, zones_garmin: true };
        }
      }
      const odcinki = doZapisu.find(x => x.id === id)?.odcinki;
      const wpis: Record<string, any> = {
        klient_id: klientId, zrodlo_id: id, start_at: startGmt, typ, nazwa, czas_s: czas, dystans_m: dyst || null,
        tetno_sr: srHr, tetno_max: mxHr, kalorie: a.calories ? Math.round(Number(a.calories)) : null, dane,
      };
      if (odcinki) wpis.odcinki = odcinki;
      const { error: e } = await db.from('hyrox_aktywnosci').upsert([wpis], { onConflict: 'klient_id,zrodlo_id' });
      if (e) throw new Error(`Błąd zapisu aktywności: ${e.message}`);
      daneZapisanych.set(id, dane);
    }

    // 6. strefy dzień po dniu (z aktywności) -> dane dzienne z 30 dni
    const strefyDni = new Map<string, number[]>();
    for (const [, d] of daneZapisanych) {
      if (!Array.isArray(d.zones_sec) || !d.data_lokalna || d.data_lokalna < najstarszy) continue;
      const s = strefyDni.get(d.data_lokalna) || [0, 0, 0, 0, 0];
      for (let i = 0; i < 5; i++) s[i] += Number(d.zones_sec[i]) || 0;
      strefyDni.set(d.data_lokalna, s);
    }
    if (strefyDni.size) {
      const { data: dzienne } = await db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).gte('data', najstarszy);
      const mapa = new Map<string, any>((dzienne || []).map((r: any) => [r.data, r.dane || {}]));
      const aktual = [...strefyDni.entries()].map(([d, z]) => ({ klient_id: klientId, data: d, dane: { ...(mapa.get(d) || {}), zones_sec: z } }));
      await db.from('hyrox_dane_dzienne').upsert(aktual, { onConflict: 'klient_id,data' });
    }

    // 7. profil (model obciążeń i wydolność)
    const ostatniStatus = (wiersze.find(w => w.data === dzis) || wiersze[0])?.dane || {};
    const ctl = liczba(ostatniStatus.chronic_load) ?? liczba(daneProf.ctl_42d);
    const atl = liczba(ostatniStatus.acute_load) ?? liczba(daneProf.atl_7d);
    let vo2max: number | null = daneProf.vo2max_running ?? null;
    if (Array.isArray(vo2) && vo2.length) {
      const g = vo2[vo2.length - 1]?.generic || {};
      const v = Number(g.vo2MaxPreciseValue || g.vo2MaxValue || 0);
      if (v > 0) vo2max = Number(v.toFixed(1));
    }
    let wytrzymalosc: number | null = daneProf.endurance_score ?? null;
    if (wytrz) { const v = Number(wytrz.avg || wytrz.overallScore || 0); if (v > 0) wytrzymalosc = Math.round(v); }
    const hrv28lista = (Array.isArray(hrv28?.hrvSummaries) ? hrv28.hrvSummaries : []).map((h: any) => Number(h.lastNightAvg || 0)).filter((v: number) => v > 0);
    const ostHrv = Array.isArray(hrv28?.hrvSummaries) && hrv28.hrvSummaries.length ? hrv28.hrvSummaries[hrv28.hrvSummaries.length - 1] : null;
    const efy: number[] = [], dryfy: number[] = [];
    const strefy6: number[] = [0, 0, 0, 0, 0];
    for (const [, d] of daneZapisanych) {
      if (d.data_lokalna && d.data_lokalna >= start42) {
        if (typeof d.ef === 'number') efy.push(d.ef);
        if (typeof d.dryf_proc === 'number') dryfy.push(d.dryf_proc);
        if (Array.isArray(d.zones_sec)) for (let i = 0; i < 5; i++) strefy6[i] += Number(d.zones_sec[i]) || 0;
      }
    }
    const sr = (a: number[], m: number) => (a.length ? Number((a.reduce((x, y) => x + y, 0) / a.length).toFixed(m)) : null);
    const nowyProfil = {
      ...daneProf,
      ctl_42d: ctl,
      atl_7d: atl,
      tsb_form: ctl !== null && atl !== null ? Number((ctl - atl).toFixed(1)) : null,
      vo2max_running: vo2max,
      endurance_score: wytrzymalosc,
      lthr_bpm: lthr,
      hr_max: hrMax,
      progi_zrodlo: { hr_max: zrMax, lthr: zrLt },
      strefy_granice: progi.granice,
      hrv_28d_avg: hrv28lista.length ? Math.round(hrv28lista.reduce((a: number, b: number) => a + b, 0) / hrv28lista.length) : daneProf.hrv_28d_avg ?? null,
      hrv_balanced_low: ostHrv?.baseline?.balancedLow ? Math.round(Number(ostHrv.baseline.balancedLow)) : daneProf.hrv_balanced_low ?? null,
      hrv_balanced_high: ostHrv?.baseline?.balancedUpper ? Math.round(Number(ostHrv.baseline.balancedUpper)) : daneProf.hrv_balanced_high ?? null,
      avg_running_economy: sr(efy, 3) ?? daneProf.avg_running_economy ?? null,
      avg_cardiac_drift_pct: sr(dryfy, 1) ?? daneProf.avg_cardiac_drift_pct ?? null,
      zone_distribution_6w: strefy6.some(z => z > 0) ? strefy6 : daneProf.zone_distribution_6w ?? null,
    };
    await db.from('hyrox_profil').upsert([{ klient_id: klientId, dane: nowyProfil, pobrano_at: new Date().toISOString() }], { onConflict: 'klient_id' });

    // 8. zapis stanu
    await db.from('hyrox_garmin').update({
      ostatnie_pobranie_at: new Date().toISOString(), ostatni_blad: null, zaladowano_od: zaladowanoOd,
    }).eq('klient_id', klientId);
    return { dni: wiersze.length, aktywnosci: aktywnosci.length, zakres: `${minDzien} – ${dzis}`, pierwszePobranieZakonczone: zaladowanoOd <= najstarszy };
  } catch (e: any) {
    const opis = String(e?.message || e).slice(0, 300);
    await db.from('hyrox_garmin').update({ ostatni_blad: opis }).eq('klient_id', klientId);
    throw e;
  }
}
