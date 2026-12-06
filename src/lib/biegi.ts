/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Garmina to dowolny JSON */
// Biegi (cel przygotowań „Bieg”): obliczenia wspólne dla serwera, okna zawodnika i raportu dla trenera AI.
// Bez zależności od serwera – można je sprawdzać osobno.

export const PROG_DLUGIEGO_BIEGU_M = 20000; // „długie biegi” – od 20 km
export const WERSJA_SZCZEGOLOW_BIEGU = 1; // kilometry + zwolnienie + pogoda

export type KilometrBiegu = {
  km: number; // numer kilometra (ostatni może być niepełny)
  d: number; // dystans odcinka (m)
  t: number; // czas odcinka (s)
  tempo: number | null; // s/km
  hr: number | null; // tętno średnie
  hrMax: number | null;
  plus: number; // podbiegi (m)
  minus: number; // zbiegi (m)
  kad: number | null; // kadencja (kroki/min)
  wys: number | null; // wysokość na końcu odcinka (m n.p.m.)
};

export type ZwolnienieBiegu = {
  od_km: number | null; // pierwszy km zwolnienia (null = bez wyraźnego zwolnienia)
  tempo_ref_s_km: number | null; // mediana tempa w pierwszej 1/3 (bez 1. km)
  tempo_ref_skor_s_km: number | null; // jw. – tempo skorygowane o podbiegi
  spadek_konc_proc: number | null; // o ile % wolniej (tempo skorygowane) w ostatniej 1/3 niż w pierwszej
  tetno_przed: number | null; // tętno śr. przed zwolnieniem
  tetno_po: number | null; // tętno śr. od zwolnienia
  pierwsza_polowa_s: number | null;
  druga_polowa_s: number | null;
};

export type BiegHyrox = {
  zrodlo_id: string;
  start_at: string | null;
  data: string | null;
  typ: string | null;
  nazwa: string | null;
  dystans_m: number | null;
  czas_s: number | null;
  czas_ruchu_s: number | null;
  tetno_sr: number | null;
  tetno_max: number | null;
  przewyzszenie_plus: number | null;
  przewyzszenie_minus: number | null;
  kilometry: KilometrBiegu[] | null;
  zwolnienie: ZwolnienieBiegu | null;
  pogoda: Record<string, any> | null;
  dane: Record<string, any> | null;
};

const liczba = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function czyBiegTyp(typ: string, nazwa = ''): boolean {
  const t = (typ || '').toLowerCase();
  if (/walk|hik/.test(t)) return false;
  return /running|_run$|^run$|treadmill|track|trail|ultra/.test(t) || (!t && /\bbieg\b/i.test(nazwa));
}

// Kilometry z pełnego zapisu treningu („details” z Garmina: metricDescriptors + activityDetailMetrics)
export function kilometryZSerii(det: any): KilometrBiegu[] | null {
  const opisy: any[] = Array.isArray(det?.metricDescriptors) ? det.metricDescriptors : [];
  const wiersze: any[] = Array.isArray(det?.activityDetailMetrics) ? det.activityDetailMetrics : [];
  if (!opisy.length || wiersze.length < 2) return null;
  const idx = (...klucze: string[]) => {
    let naj = -1, ile = -1;
    for (const k of klucze) {
      const o = opisy.find(x => x?.key === k);
      if (!o) continue;
      const i = Number(o.metricsIndex);
      let n = 0;
      for (let r = 0; r < wiersze.length; r += Math.max(1, Math.floor(wiersze.length / 200))) { const v = Number(wiersze[r]?.metrics?.[i]); if (Number.isFinite(v) && v !== 0) n++; }
      if (n > ile) { naj = i; ile = n; }
    }
    return naj;
  };
  const iD = idx('sumDistance');
  if (iD < 0) return null;
  const iT = idx('sumDuration', 'sumElapsedDuration'), iTs = idx('directTimestamp');
  const iHr = idx('directHeartRate'), iEl = idx('directElevation', 'directEnhancedElevation');
  const iKad = idx('directDoubleCadence', 'directRunCadence');
  const ts0 = iTs >= 0 ? liczba(wiersze[0]?.metrics?.[iTs]) : null;
  type Pkt = { d: number; t: number; hr: number | null; el: number | null; kad: number | null };
  const pkt: Pkt[] = [];
  for (let k = 0; k < wiersze.length; k++) {
    const m: any[] = Array.isArray(wiersze[k]?.metrics) ? wiersze[k].metrics : [];
    const d = liczba(m[iD]);
    let t = iT >= 0 ? liczba(m[iT]) : null;
    if (t === null && ts0 !== null && iTs >= 0) { const ts = liczba(m[iTs]); t = ts !== null ? (ts - ts0) / 1000 : null; }
    if (d === null || t === null) continue;
    const hr = iHr >= 0 ? liczba(m[iHr]) : null;
    const el = iEl >= 0 ? liczba(m[iEl]) : null;
    const kad = iKad >= 0 ? liczba(m[iKad]) : null;
    // dystans nie może maleć (pojedyncze błędne punkty pomijamy)
    if (pkt.length && d < pkt[pkt.length - 1].d) continue;
    pkt.push({ d, t, hr: hr !== null && hr > 30 && hr < 230 ? hr : null, el: el !== null && el > -500 && el < 9000 ? el : null, kad: kad !== null && kad > 0 ? kad : null });
  }
  if (pkt.length < 2 || pkt[pkt.length - 1].d < 300) return null;

  const wynik: KilometrBiegu[] = [];
  type Akum = { t0: number; d0: number; hrS: number; hrT: number; hrMax: number | null; kadS: number; kadT: number; plus: number; minus: number };
  const nowy = (t0: number, d0: number): Akum => ({ t0, d0, hrS: 0, hrT: 0, hrMax: null, kadS: 0, kadT: 0, plus: 0, minus: 0 });
  let a = nowy(pkt[0].t, pkt[0].d);
  let granica = (Math.floor(pkt[0].d / 1000) + 1) * 1000;
  let elRef = pkt.find(p => p.el !== null)?.el ?? null;
  let ostEl: number | null = elRef;
  const zamknij = (tKon: number, dKon: number) => {
    const t = tKon - a.t0, d = dKon - a.d0;
    if (d <= 0 || t <= 0) return;
    let kad = a.kadT > 0 ? a.kadS / a.kadT : null;
    if (kad !== null && kad < 120) kad *= 2; // zapis „na jedną nogę”
    wynik.push({
      km: wynik.length + 1, d: Math.round(d), t: Math.round(t), tempo: d >= 100 ? Math.round(t / (d / 1000)) : null,
      hr: a.hrT > 0 ? Math.round(a.hrS / a.hrT) : null, hrMax: a.hrMax, plus: Math.round(a.plus), minus: Math.round(a.minus),
      kad: kad !== null ? Math.round(kad) : null, wys: ostEl !== null ? Math.round(ostEl) : null,
    });
  };
  for (let k = 0; k < pkt.length - 1; k++) {
    const p0 = pkt[k], p1 = pkt[k + 1];
    const dt = p1.t - p0.t;
    const dd = p1.d - p0.d;
    if (dt > 0 && dt <= 120) {
      if (p0.hr !== null) { a.hrS += p0.hr * dt; a.hrT += dt; a.hrMax = Math.max(a.hrMax ?? 0, Math.round(p0.hr)); }
      if (p0.kad !== null) { a.kadS += p0.kad * dt; a.kadT += dt; }
    }
    // podbiegi/zbiegi z progiem 2 m (szum wysokości z zegarka)
    if (p1.el !== null) {
      if (elRef === null) elRef = p1.el;
      else if (p1.el - elRef >= 2) { a.plus += p1.el - elRef; elRef = p1.el; }
      else if (elRef - p1.el >= 2) { a.minus += elRef - p1.el; elRef = p1.el; }
      ostEl = p1.el;
    }
    while (dd > 0 && p1.d >= granica && granica > p0.d) {
      const tB = p0.t + (dt * (granica - p0.d)) / dd;
      zamknij(tB, granica);
      a = nowy(tB, granica);
      granica += 1000;
    }
  }
  const ost = pkt[pkt.length - 1];
  if (ost.d - a.d0 >= 100) zamknij(ost.t, ost.d);
  return wynik.length ? wynik : null;
}

const mediana = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Tempo skorygowane o podbiegi: 1 m w górę ≈ 6 m po płaskim (szacunek)
const tempoSkor = (k: KilometrBiegu) => (k.d > 0 ? k.t / ((k.d + 6 * k.plus) / 1000) : Infinity);

// Szacowany moment zwolnienia: 3 km z rzędu co najmniej 10% wolniej (tempo skorygowane o podbiegi)
// niż mediana pierwszej 1/3 biegu (bez 1. km).
export function zwolnienieZKilometrow(km: KilometrBiegu[] | null): ZwolnienieBiegu | null {
  if (!km || km.length < 6) return null;
  const pelne = km.filter(k => k.d >= 900);
  if (pelne.length < 6) return null;
  const tercja = Math.max(3, Math.floor(pelne.length / 3));
  const pocz = pelne.slice(1, tercja);
  const ref = mediana(pocz.map(tempoSkor));
  const refSur = mediana(pocz.map(k => k.t / (k.d / 1000)));
  let od: number | null = null;
  if (ref) {
    for (let i = tercja; i + 2 < pelne.length; i++) {
      if ([0, 1, 2].every(j => tempoSkor(pelne[i + j]) >= ref * 1.1)) { od = pelne[i].km; break; }
    }
  }
  const kon = pelne.slice(pelne.length - tercja);
  const refKon = mediana(kon.map(tempoSkor));
  const srHr = (lista: KilometrBiegu[]) => { const w = lista.filter(k => k.hr !== null); return w.length ? Math.round(w.reduce((s, k) => s + (k.hr as number), 0) / w.length) : null; };
  const suma = km.reduce((s, k) => s + k.d, 0);
  let d = 0, polowa: number | null = null, czasDoPol = 0;
  for (const k of km) {
    if (polowa === null && d + k.d >= suma / 2) { polowa = czasDoPol + k.t * ((suma / 2 - d) / k.d); }
    d += k.d; czasDoPol += k.t;
  }
  const calosc = km.reduce((s, k) => s + k.t, 0);
  return {
    od_km: od,
    tempo_ref_s_km: refSur !== null ? Math.round(refSur) : null,
    tempo_ref_skor_s_km: ref !== null && Number.isFinite(ref) ? Math.round(ref) : null,
    spadek_konc_proc: ref && refKon && Number.isFinite(ref) && Number.isFinite(refKon) ? Number((((refKon - ref) / ref) * 100).toFixed(1)) : null,
    tetno_przed: od !== null ? srHr(km.filter(k => k.km < od)) : null,
    tetno_po: od !== null ? srHr(km.filter(k => k.km >= od)) : null,
    pierwsza_polowa_s: polowa !== null ? Math.round(polowa) : null,
    druga_polowa_s: polowa !== null ? Math.round(calosc - polowa) : null,
  };
}

// Pogoda z Garmina (stopnie Fahrenheita i mile/h w odpowiedzi) -> °C i km/h
export function pogodaZGarmina(w: any): Record<string, any> | null {
  if (!w || typeof w !== 'object') return null;
  const fNaC = (v: any) => { const n = liczba(v); return n === null ? null : Number((((n - 32) * 5) / 9).toFixed(1)); };
  const mphNaKmh = (v: any) => { const n = liczba(v); return n === null ? null : Math.round(n * 1.609); };
  const wynik = {
    temp_c: fNaC(w.temp),
    odczuwalna_c: fNaC(w.apparentTemp),
    punkt_rosy_c: fNaC(w.dewPoint),
    wilgotnosc_proc: liczba(w.relativeHumidity),
    wiatr_kmh: mphNaKmh(w.windSpeed),
    porywy_kmh: mphNaKmh(w.windGust),
    wiatr_kierunek: w.windDirectionCompassPoint ? String(w.windDirectionCompassPoint) : null,
    opis: w.weatherTypeDTO?.desc ? String(w.weatherTypeDTO.desc) : null,
    stacja: w.weatherStationDTO?.name ? String(w.weatherStationDTO.name) : null,
  };
  return Object.values(wynik).some(v => v !== null) ? wynik : null;
}

// Pola z listy aktywności Garmina, których nie potrzebujemy (dane właściciela konta)
export function oczyscWpisAktywnosci(a: any): Record<string, any> {
  const w: Record<string, any> = {};
  for (const [k, v] of Object.entries(a || {})) {
    if (/^owner|^userRoles$|^userPro$|^privacy$|^favorite$|^pr$|^manualActivity$|^autoCalcCalories$|^elevationCorrected$|^atpActivity$/.test(k)) continue;
    w[k] = v;
  }
  return w;
}

// Tydzień jak w całej zakładce HYROX: niedziela–sobota
export function poczatekTygodnia(data: string): string {
  const d = new Date(`${data.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}

export type TydzienBiegowy = { od: string; biegi: number; km: number; czas_s: number; plus: number; najdluzszy_km: number };

export function tygodnieBiegowe(biegi: Pick<BiegHyrox, 'data' | 'dystans_m' | 'czas_s' | 'przewyzszenie_plus'>[], odData: string, doData: string): TydzienBiegowy[] {
  const mapa = new Map<string, TydzienBiegowy>();
  for (let t = poczatekTygodnia(odData); t <= doData; ) {
    mapa.set(t, { od: t, biegi: 0, km: 0, czas_s: 0, plus: 0, najdluzszy_km: 0 });
    const d = new Date(`${t}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); t = d.toISOString().slice(0, 10);
  }
  for (const b of biegi) {
    if (!b.data || b.data < odData || b.data > doData) continue;
    const w = mapa.get(poczatekTygodnia(b.data));
    if (!w) continue;
    const km = Number(b.dystans_m || 0) / 1000;
    w.biegi++; w.km += km; w.czas_s += Number(b.czas_s || 0); w.plus += Number(b.przewyzszenie_plus || 0);
    w.najdluzszy_km = Math.max(w.najdluzszy_km, km);
  }
  return [...mapa.values()].map(w => ({ ...w, km: Number(w.km.toFixed(1)), najdluzszy_km: Number(w.najdluzszy_km.toFixed(1)), plus: Math.round(w.plus), czas_s: Math.round(w.czas_s) })).sort((a, b) => (a.od < b.od ? 1 : -1));
}

export function tempoTekst(s: number | null | undefined): string {
  if (!s || !Number.isFinite(s) || s <= 0) return '–';
  const r = Math.round(s);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
}

export function czasTekst(s: number | null | undefined): string {
  if (!s || !Number.isFinite(Number(s)) || Number(s) <= 0) return '–';
  const r = Math.round(Number(s));
  const h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60), sek = r % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sek).padStart(2, '0')}` : `${m}:${String(sek).padStart(2, '0')}`;
}

// Rekordy życiowe z Garmina (personalrecord-service) – tylko biegowe; nazwy sprawdzane z wartością
const REKORDY: Record<number, { nazwa: string; dystans_m?: number; jedn: 's' | 'm' }> = {
  1: { nazwa: '1 km', dystans_m: 1000, jedn: 's' },
  2: { nazwa: '1 mila', dystans_m: 1609, jedn: 's' },
  3: { nazwa: '5 km', dystans_m: 5000, jedn: 's' },
  4: { nazwa: '10 km', dystans_m: 10000, jedn: 's' },
  5: { nazwa: 'półmaraton', dystans_m: 21097, jedn: 's' },
  6: { nazwa: 'maraton', dystans_m: 42195, jedn: 's' },
  7: { nazwa: 'najdłuższy bieg', jedn: 'm' },
};

export type RekordBiegowy = { typ: number; nazwa: string; wartosc: number; jedn: 's' | 'm'; data: string | null; aktywnosc_id: string | null; aktywnosc: string | null };

export function rekordyZGarmina(lista: any): RekordBiegowy[] {
  const wynik: RekordBiegowy[] = [];
  for (const r of Array.isArray(lista) ? lista : []) {
    const typ = Number(r?.typeId), w = liczba(r?.value);
    const opis = REKORDY[typ];
    if (!opis || w === null || w <= 0) continue;
    // nazwa tylko, gdy wartość pasuje do dystansu (tempo 2:30–12:00 /km); inaczej „rekord (typ N)”
    let nazwa = opis.nazwa;
    if (opis.dystans_m) {
      const tempo = w / (opis.dystans_m / 1000);
      if (tempo < 150 || tempo > 720) nazwa = `rekord (typ ${typ})`;
    } else if (w < 1000) nazwa = `rekord (typ ${typ})`;
    const data = String(r?.prStartTimeGmtFormatted || r?.actStartDateTimeInGMTFormatted || r?.prStartTimeGmt || '').slice(0, 10) || null;
    wynik.push({ typ, nazwa, wartosc: Math.round(w), jedn: opis.jedn, data, aktywnosc_id: r?.activityId ? String(r.activityId) : null, aktywnosc: r?.activityName ? String(r.activityName) : null });
  }
  return wynik.sort((a, b) => a.typ - b.typ);
}

export type PrognozaHistoria = { data: string; k5: number | null; k10: number | null; hm: number | null; m: number | null };

// Historia prognoz czasów – jedna wartość na tydzień (ostatnia w tygodniu)
export function prognozyHistoria(listy: any[]): PrognozaHistoria[] {
  const mapa = new Map<string, PrognozaHistoria>();
  for (const lista of listy) {
    for (const x of Array.isArray(lista) ? lista : lista ? [lista] : []) {
      const data = String(x?.calendarDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) continue;
      const t = (k: string) => { const v = liczba(x?.[k]); return v && v > 0 ? Math.round(v) : null; };
      const wpis = { data, k5: t('time5K'), k10: t('time10K'), hm: t('timeHalfMarathon'), m: t('timeMarathon') };
      if (!wpis.k5 && !wpis.k10 && !wpis.hm && !wpis.m) continue;
      const tydz = poczatekTygodnia(data);
      const ob = mapa.get(tydz);
      if (!ob || ob.data < data) mapa.set(tydz, wpis);
    }
  }
  return [...mapa.values()].sort((a, b) => (a.data < b.data ? -1 : 1));
}
