/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Garmina to dowolny JSON */
// Pobieranie danych z Garmin Connect do tabel HYROX (dla jednego zawodnika na raz).
// Logika odczytu pól jak w Hybrid Coach; zapis do: hyrox_dane_dzienne, hyrox_aktywnosci, hyrox_profil.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { pobierzFitatu } from '@/lib/fitatu/pobieranie';
import { usunDuplikatyStravy } from '@/lib/strava/pobieranie';
import { zaszyfruj, odszyfruj } from './szyfrowanie';
import { garminGet, wazneTokeny, type GarminTokeny } from './klient';
import { strefyZegarka, graniceDlaTypu, strefyZSerii, strefyZOkrazen, podpisProgow, type Progi } from './strefy';

const MAKS_DNI_NA_RAZ = 10;
const MAKS_ODCINKOW_NA_RAZ = 15;
const MAKS_SERII_NA_RAZ = 12; // treningi przeliczane z pełnego zapisu tętna w jednym pobraniu
const MAKS_PODSUMOWAN_NA_RAZ = 10; // treningi z ostatnich 7 dni sprawdzane pod kątem RPE / odczucia wpisanego w zegarku
const WERSJA_POL_DNIA = 2; // dni zapisane starszą wersją pobierania są uzupełniane o nowe pola (status wytrenowania, oddech, SpO2…)
const WERSJA_OKRAZEN = 2; // okrążenia z tętnem maksymalnym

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

// Wpis statusu wytrenowania z głównego urządzenia (Garmin zwraca osobny wpis dla każdego zegarka)
function wpisUrzadzenia(mapa: any): any {
  const wpisy: any[] = mapa && typeof mapa === 'object' ? Object.values(mapa) : [];
  return wpisy.find(w => w?.primaryTrainingDevice) || wpisy[0] || {};
}
const tekst = (v: any): string | null => (v === null || v === undefined || v === '' ? null : String(v));

// Tempo progowe z zegarka: Garmin podaje prędkość w m/s albo w dziesiątkach m/s (np. 0,36 = 3,6 m/s)
function tempoProgowe(lt: any): number | null {
  const wpisy = Array.isArray(lt) ? lt : lt ? [lt] : [];
  for (const w of wpisy) {
    let v = Number(w?.speed || 0);
    if (!(v > 0)) continue;
    if (v < 1.2) v *= 10;
    const sKm = Math.round(1000 / v);
    if (sKm >= 150 && sKm <= 600) return sKm;
  }
  return null;
}
function dataWpisuProgu(lt: any): string | null {
  const wpisy = Array.isArray(lt) ? lt : lt ? [lt] : [];
  const daty = wpisy.map(w => tekst(w?.calendarDate)).filter(Boolean) as string[];
  return daty.length ? daty.sort().pop()!.slice(0, 10) : null;
}

function mocProgowa(bieg: any, rower: any, pop: Record<string, any>) {
  const b = Array.isArray(bieg) ? bieg[0] : bieg;
  const r = Array.isArray(rower) ? rower[0] : rower;
  const mocB = calk(b?.functionalThresholdPower);
  const wkg = liczba(b?.powerToWeight);
  const mocR = calk(r?.functionalThresholdPower);
  return {
    moc_progowa_bieg_w: mocB && mocB > 0 ? mocB : pop.moc_progowa_bieg_w ?? null,
    moc_progowa_bieg_wkg: wkg && wkg > 0 ? Number(wkg.toFixed(2)) : pop.moc_progowa_bieg_wkg ?? null,
    moc_progowa_rower_w: mocR && mocR > 0 ? mocR : pop.moc_progowa_rower_w ?? null,
    moc_progowa_data: tekst(b?.calendarDate ?? r?.calendarDate)?.slice(0, 10) ?? pop.moc_progowa_data ?? null,
  };
}

function prognozyCzasow(p: any, pop: Record<string, any>) {
  const x = Array.isArray(p) ? p[p.length - 1] : p;
  const t = (k: string) => { const v = calk(x?.[k]); return v && v > 0 ? v : null; };
  return {
    prognoza_5k_s: t('time5K') ?? pop.prognoza_5k_s ?? null,
    prognoza_10k_s: t('time10K') ?? pop.prognoza_10k_s ?? null,
    prognoza_polmaraton_s: t('timeHalfMarathon') ?? pop.prognoza_polmaraton_s ?? null,
    prognoza_maraton_s: t('timeMarathon') ?? pop.prognoza_maraton_s ?? null,
    prognozy_data: tekst(x?.calendarDate)?.slice(0, 10) ?? pop.prognozy_data ?? null,
  };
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
  // dodatkowe (nieobowiązkowe) zapytania pomijamy, gdy pobieranie trwa już długo – limit serwera to 60 s
  const start = Date.now();
  const zostaloCzasu = (sek: number) => Date.now() - start < sek * 1000;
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
    // dni z 30 dni zapisane starszą wersją pobierania – uzupełniamy o nowe pola (w ramach limitu dni na jedno pobranie)
    if (dni.length < MAKS_DNI_NA_RAZ) {
      const { data: stare } = await db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).gte('data', najstarszy).order('data', { ascending: false });
      for (const r of (stare || []) as any[]) {
        if (dni.length >= MAKS_DNI_NA_RAZ) break;
        if (Number(r.dane?.pola_v || 0) < WERSJA_POL_DNIA && !dni.includes(r.data)) dni.push(r.data);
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
      const pierwszeUrz: any = wpisUrzadzenia(status?.mostRecentTrainingStatus?.latestTrainingStatusData);
      const obc = pierwszeUrz?.acuteTrainingLoadDTO || {};
      const bilans: any = wpisUrzadzenia(status?.mostRecentTrainingLoadBalance?.metricsTrainingLoadBalanceDTOMap);
      const hrv = hrvMapa.get(d);
      const spozyte = calk(sum?.consumedKilocalories);
      // makroskładniki tylko, gdy w Garmin Connect są wpisane posiłki (dziennik żywienia albo aplikacja zsynchronizowana z Garminem)
      let makro: { b: number | null; w: number | null; t: number | null } = { b: null, w: null, t: null };
      if (spozyte && spozyte > 0 && zostaloCzasu(25)) {
        const zyw = await garminGet<any>(`/nutrition-service/food/logs/${d}`, at);
        const suma = zyw?.dailyNutritionContent || zyw?.nutritionContent || zyw?.totals || zyw?.dailyNutritionTotals || null;
        if (suma) makro = { b: calk(suma.protein), w: calk(suma.carbs ?? suma.carbohydrates), t: calk(suma.fat) };
      }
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
        acwr: liczba(obc.dailyAcuteChronicWorkloadRatio) !== null ? Number(Number(obc.dailyAcuteChronicWorkloadRatio).toFixed(2)) : null,
        acwr_status: tekst(obc.acwrStatus),
        training_status: tekst(pierwszeUrz?.trainingStatusFeedbackPhrase) ? String(pierwszeUrz.trainingStatusFeedbackPhrase).replace(/_\d+$/, '') : null,
        training_status_kod: calk(pierwszeUrz?.trainingStatus),
        training_status_od: tekst(pierwszeUrz?.sinceDate)?.slice(0, 10) ?? null,
        load_focus_aer_low: calk(bilans?.monthlyLoadAerobicLow),
        load_focus_aer_high: calk(bilans?.monthlyLoadAerobicHigh),
        load_focus_anaer: calk(bilans?.monthlyLoadAnaerobic),
        load_focus_status: tekst(bilans?.trainingBalanceFeedbackPhrase),
        hrv_baseline_low: calk(hrv?.baseline?.balancedLow),
        hrv_baseline_high: calk(hrv?.baseline?.balancedUpper),
        resp_sleep_avg: liczba(sdto.averageRespirationValue) !== null ? Number(Number(sdto.averageRespirationValue).toFixed(1)) : null,
        resp_sleep_min: liczba(sdto.lowestRespirationValue) !== null ? Number(Number(sdto.lowestRespirationValue).toFixed(1)) : liczba(sum?.lowestRespirationValue),
        spo2_avg: calk(sdto.averageSpO2Value ?? sum?.averageSpo2),
        spo2_min: calk(sdto.lowestSpO2Value ?? sum?.lowestSpo2),
        consumed_kcal: spozyte && spozyte > 0 ? spozyte : null,
        consumed_protein_g: makro.b,
        consumed_carbs_g: makro.w,
        consumed_fat_g: makro.t,
      };
      const maCos = Object.values(nowe).some(v => v !== null);
      if (!maCos) continue;
      const scalone = { ...(poprzednie.get(d) || {}) };
      for (const [k, v] of Object.entries(nowe)) if (v !== null) scalone[k] = v;
      scalone.pola_v = WERSJA_POL_DNIA;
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
    const [prognozy, wzgorzaDzis, wzgorza90, mocBieg, ftpRower] = await Promise.all([
      garminGet<any>(`/metrics-service/metrics/racepredictions/latest/${displayName}`, at),
      garminGet<any>(`/metrics-service/metrics/hillscore?calendarDate=${dzis}`, at),
      garminGet<any>(`/metrics-service/metrics/hillscore/stats?startDate=${plusDni(dzis, -89)}&endDate=${dzis}&aggregation=daily`, at),
      garminGet<any>(`/biometric-service/biometric/powerToWeight/latest/${dzis}?sport=Running`, at),
      garminGet<any>('/biometric-service/biometric/latestFunctionalThresholdPower/CYCLING', at),
    ]);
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
    // granice stref z zegarka (osobno bieg / rower / domyślne) tylko, gdy progi też są z zegarka (inaczej wzór od HRmax/LTHR)
    const sporty: Record<string, number[]> | null = zrMax === 'zegarek' && zrLt !== 'reczne'
      ? (Object.keys(zeg.sporty).length ? zeg.sporty : (daneProf.strefy_sporty || null)) : null;
    const progiDla = (typ: string): Progi => ({ hrMax, lthr, granice: graniceDlaTypu(sporty, typ) });
    const progi = progiDla('running');

    // 5. aktywności (42 dni) + odcinki dla ostatnich 14 dni
    const { data: zapisane } = await db.from('hyrox_aktywnosci').select('zrodlo_id, dane, odcinki').eq('klient_id', klientId).gte('start_at', `${start42}T00:00:00Z`);
    const zOdcinkami = new Set((zapisane || []).filter((r: any) => Array.isArray(r.dane?.zones_sec)).map((r: any) => r.zrodlo_id));
    const daneZapisanych = new Map<string, any>((zapisane || []).map((r: any) => [r.zrodlo_id, r.dane || {}]));
    const odcinkiZapisanych = new Map<string, any[]>((zapisane || []).map((r: any) => [r.zrodlo_id, Array.isArray(r.odcinki) ? r.odcinki : []]));
    const start14 = plusDni(dzis, -13);
    let pobranoOdcinkow = 0, pobranoSerii = 0, pobranoPodsumowan = 0;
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
      // efekt treningowy, główna korzyść, kadencja, długość kroku, moc – z listy aktywności (bez dodatkowych zapytań)
      const zListy: Record<string, any> = {
        te_aerobic: liczba(a.aerobicTrainingEffect) !== null ? Number(Number(a.aerobicTrainingEffect).toFixed(1)) : null,
        te_anaerobic: liczba(a.anaerobicTrainingEffect) !== null ? Number(Number(a.anaerobicTrainingEffect).toFixed(1)) : null,
        te_label: tekst(a.trainingEffectLabel),
        kadencja: calk(a.averageRunningCadenceInStepsPerMinute ?? a.averageBikingCadenceInRevPerMinute),
        dlugosc_kroku_cm: calk(a.avgStrideLength),
        moc_sr: calk(a.avgPower),
        moc_norm: calk(a.normPower),
      };
      for (const [k, v] of Object.entries(zListy)) if (v !== null) dane[k] = v;
      // RPE i odczucie wpisane w zegarku po treningu (tylko treningi z ostatnich 7 dni, dopóki nie są wpisane)
      if (dataAkt >= plusDni(dzis, -6) && dane.rpe_zegarek == null && pobranoPodsumowan < MAKS_PODSUMOWAN_NA_RAZ && zostaloCzasu(35)) {
        pobranoPodsumowan++;
        const g = await garminGet<any>(`/activity-service/activity/${id}`, at);
        const sd = g?.summaryDTO || {};
        const rpe = liczba(sd.directWorkoutRpe), feel = liczba(sd.directWorkoutFeel);
        if (rpe !== null && rpe > 0) dane.rpe_zegarek = Number((rpe > 10 ? rpe / 10 : rpe).toFixed(1));
        if (feel !== null) dane.odczucie_zegarek = Math.round(feel);
      }
      const okrStare = Number(dane.okrazenia_v || 0) < WERSJA_OKRAZEN;
      // nowe treningi: zawsze; zapisane starszą wersją (bez tętna maks. na okrążeniach): tylko gdy starcza czasu
      if ((!zOdcinkami.has(id) || (okrStare && zostaloCzasu(30))) && dataAkt >= start14 && pobranoOdcinkow < MAKS_ODCINKOW_NA_RAZ) {
        pobranoOdcinkow++;
        const odc = await garminGet<any>(`/activity-service/activity/${id}/splits`, at);
        const laps = Array.isArray(odc?.lapDTOs) ? odc.lapDTOs : [];
        const okr = laps.map((l: any, i: number) => ({
          nr: Number(l.lapIndex || i + 1), d: Math.round(Number(l.distance || 0)), t: Math.round(Number(l.duration || 0)),
          hr: l.averageHR ? Math.round(Number(l.averageHR)) : null,
          hrMax: l.maxHR ? Math.round(Number(l.maxHR)) : null,
        }));
        if (odc || !zOdcinkami.has(id)) {
          const { ef, dryf } = czyBieg(typ, nazwa) ? efIDryf(okr, dyst, czas, srHr) : { ef: null, dryf: null };
          dane = { ...dane, ef, dryf_proc: dryf, ...(odc ? { okrazenia_v: WERSJA_OKRAZEN } : {}) };
        }
        if (okr.length) { doZapisu.push({ id, odcinki: okr }); odcinkiZapisanych.set(id, okr); }
      }
      // czas w strefach według obecnych stref z zegarka dla tego sportu – z pełnego zapisu tętna,
      // a gdy limit w tym pobraniu wyczerpany albo brak zapisu: z okrążeń / średniego tętna
      const p = progiDla(typ);
      const pod = podpisProgow(p);
      const zSerii = dane.zones_zrodlo === 'tetno' || dane.zones_zrodlo === 'brak_serii';
      if (srHr && srHr > 60 && czas > 0 && (dane.progi !== pod || !zSerii || !Array.isArray(dane.zones_sec))) {
        let gotowe = false;
        if (pobranoSerii < MAKS_SERII_NA_RAZ && zostaloCzasu(45)) {
          pobranoSerii++;
          const det = await garminGet<any>(`/activity-service/activity/${id}/details?maxChartSize=4000&maxPolylineSize=0`, at);
          const z = strefyZSerii(det, p);
          if (z) { dane = { ...dane, zones_sec: z, zones_przyblizone: false, zones_zrodlo: 'tetno', progi: pod }; gotowe = true; }
          else if (det) {
            const { zones, przyblizone } = strefyZOkrazen(odcinkiZapisanych.get(id) || [], srHr, czas, p);
            dane = { ...dane, zones_sec: zones, zones_przyblizone: przyblizone, zones_zrodlo: 'brak_serii', progi: pod }; gotowe = true;
          }
        }
        if (!gotowe && (dane.progi !== pod || !Array.isArray(dane.zones_sec))) {
          const { zones, przyblizone } = strefyZOkrazen(odcinkiZapisanych.get(id) || [], srHr, czas, p);
          dane = { ...dane, zones_sec: zones, zones_przyblizone: przyblizone, zones_zrodlo: 'okrazenia', progi: pod };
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

    // ten sam trening wcześniej przyszedł ze Stravy – zostaje wersja z Garmina (bez podwójnego liczenia stref)
    const zeStravy = await usunDuplikatyStravy(db, klientId, `${start42}T00:00:00Z`).catch(() => [] as string[]);
    for (const id of zeStravy) daneZapisanych.delete(id);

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
    let vo2zrodlo: string | null = daneProf.vo2max_zrodlo ?? null;
    let vo2data: string | null = daneProf.vo2max_data ?? null;
    let vo2zDnia = false;
    if (Array.isArray(vo2) && vo2.length) {
      for (let i = vo2.length - 1; i >= 0; i--) {
        const g = vo2[i]?.generic || {};
        const v = Number(g.vo2MaxPreciseValue || g.vo2MaxValue || 0);
        if (v > 0) { vo2max = Number(v.toFixed(1)); vo2zrodlo = 'zegarek'; vo2data = tekst(g.calendarDate)?.slice(0, 10) ?? null; vo2zDnia = true; break; }
      }
    }
    // zapasowo: VO2max zapisany przy ostatnim biegu (Garmin podaje go w liście aktywności)
    if (!vo2zDnia) {
      const zBiegu = aktywnosci.find(a => czyBieg(String(a.activityType?.typeKey || ''), String(a.activityName || '')) && Number(a.vO2MaxValue) > 0);
      if (zBiegu) { vo2max = Number(Number(zBiegu.vO2MaxValue).toFixed(1)); vo2zrodlo = 'bieg'; vo2data = String(zBiegu.startTimeLocal || '').slice(0, 10) || null; }
    }
    // Hill Score: wynik z dzisiaj, a gdy go nie ma – ostatni z 90 dni
    const hillLista = (Array.isArray(wzgorza90?.hillScoreDTOList) ? wzgorza90.hillScoreDTOList : []).filter((h: any) => liczba(h?.overallScore) !== null);
    const wzgorza = liczba(wzgorzaDzis?.overallScore) !== null ? wzgorzaDzis : hillLista[hillLista.length - 1] || wzgorzaDzis;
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
      vo2max_zrodlo: vo2zrodlo,
      vo2max_data: vo2data,
      endurance_score: wytrzymalosc,
      lthr_bpm: lthr,
      hr_max: hrMax,
      progi_zrodlo: { hr_max: zrMax, lthr: zrLt },
      strefy_granice: progi.granice,
      strefy_sporty: sporty,
      hrv_28d_avg: hrv28lista.length ? Math.round(hrv28lista.reduce((a: number, b: number) => a + b, 0) / hrv28lista.length) : daneProf.hrv_28d_avg ?? null,
      hrv_balanced_low: ostHrv?.baseline?.balancedLow ? Math.round(Number(ostHrv.baseline.balancedLow)) : daneProf.hrv_balanced_low ?? null,
      hrv_balanced_high: ostHrv?.baseline?.balancedUpper ? Math.round(Number(ostHrv.baseline.balancedUpper)) : daneProf.hrv_balanced_high ?? null,
      avg_running_economy: sr(efy, 3) ?? daneProf.avg_running_economy ?? null,
      avg_cardiac_drift_pct: sr(dryfy, 1) ?? daneProf.avg_cardiac_drift_pct ?? null,
      zone_distribution_6w: strefy6.some(z => z > 0) ? strefy6 : daneProf.zone_distribution_6w ?? null,
      // próg i wydolność z zegarka
      tempo_progowe_s_km: tempoProgowe(lt) ?? daneProf.tempo_progowe_s_km ?? null,
      prog_data: dataWpisuProgu(lt) ?? daneProf.prog_data ?? null,
      ...mocProgowa(mocBieg, ftpRower, daneProf),
      ...prognozyCzasow(prognozy, daneProf),
      hill_score: calk(wzgorza?.overallScore ?? (Array.isArray(wzgorza?.hillScoreDTOList) ? wzgorza.hillScoreDTOList.slice(-1)[0]?.overallScore : null)) ?? daneProf.hill_score ?? null,
      hill_score_sila: calk(wzgorza?.strengthScore) ?? daneProf.hill_score_sila ?? null,
      hill_score_wytrzymalosc: calk(wzgorza?.enduranceScore) ?? daneProf.hill_score_wytrzymalosc ?? null,
      hill_score_data: tekst(wzgorza?.calendarDate)?.slice(0, 10) ?? daneProf.hill_score_data ?? null,
    };
    await db.from('hyrox_profil').upsert([{ klient_id: klientId, dane: nowyProfil, pobrano_at: new Date().toISOString() }], { onConflict: 'klient_id' });

    // 8. zapis stanu
    await db.from('hyrox_garmin').update({
      ostatnie_pobranie_at: new Date().toISOString(), ostatni_blad: null, zaladowano_od: zaladowanoOd,
    }).eq('klient_id', klientId);
    // dziennik posiłków z Fitatu (gdy połączony) – przy okazji pobrania z Garmina; błąd Fitatu nie psuje pobrania z Garmina
    if (zostaloCzasu(45)) {
      const { data: fit } = await db.from('hyrox_fitatu').select('klient_id').eq('klient_id', klientId).maybeSingle();
      if (fit) await pobierzFitatu(klientId, { limitMs: Math.max(3000, 50000 - (Date.now() - start)) }).catch(() => null);
    }
    return { dni: wiersze.length, aktywnosci: aktywnosci.length, zakres: `${minDzien} – ${dzis}`, pierwszePobranieZakonczone: zaladowanoOd <= najstarszy };
  } catch (e: any) {
    const opis = String(e?.message || e).slice(0, 300);
    await db.from('hyrox_garmin').update({ ostatni_blad: opis }).eq('klient_id', klientId);
    throw e;
  }
}
