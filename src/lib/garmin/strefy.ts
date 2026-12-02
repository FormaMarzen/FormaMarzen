/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Garmina to dowolny JSON */
// Strefy tętna: ustawienia z zegarka (osobno bieg, rower, domyślne) i liczenie czasu w strefach.
// Wszystkie treningi liczymy według OBECNYCH ustawień zegarka (Garmin zapisuje przy treningu strefy z dnia treningu,
// więc po poprawieniu stref w zegarku starsze treningi miałyby w Garminie stare, błędne strefy).

// granice: dolne granice stref Z1–Z5 (5 liczb) albo null (wtedy wzór od HRmax / LTHR)
export type Progi = { hrMax: number; lthr: number; granice: number[] | null };

export function strefaDlaTetna(hr: number, p: Progi): number {
  if (p.granice) {
    let s = 0;
    for (let i = 1; i < 5; i++) if (hr >= p.granice[i]) s = i;
    return s;
  }
  if (hr <= Math.round(p.hrMax * 0.72)) return 0;
  if (hr <= Math.round(p.hrMax * 0.82)) return 1;
  if (hr <= p.lthr) return 2;
  if (hr <= Math.round(p.hrMax * 0.96)) return 3;
  return 4;
}

export const podpisProgow = (p: Progi) => `${p.hrMax}/${p.lthr}/${p.granice ? p.granice.join(',') : 'wzor'}`;

// granice stref jednego wpisu z ustawień zegarka (5 rosnących liczb) albo null
function granice(z: any): number[] | null {
  const g = [z?.zone1Floor, z?.zone2Floor, z?.zone3Floor, z?.zone4Floor, z?.zone5Floor].map((v: any) => Number(v || 0));
  return g.every((v, i) => v >= 50 && v <= 220 && (i === 0 || v > g[i - 1])) ? g.map(v => Math.round(v)) : null;
}

export type StrefyZegarka = { hrMax: number; lthr: number; sporty: Record<string, number[]> };

// Ustawienia stref z zegarka: HRmax i LTHR (bieg, a gdy brak – domyślne) oraz granice stref dla każdego sportu
export function strefyZegarka(lista: any): StrefyZegarka {
  const wynik: StrefyZegarka = { hrMax: 0, lthr: 0, sporty: {} };
  if (!Array.isArray(lista) || !lista.length) return wynik;
  const sport = (z: any) => String(z?.sport || '').toUpperCase();
  for (const z of lista) { const g = granice(z); if (g && sport(z)) wynik.sporty[sport(z)] = g; }
  const s = lista.find((z: any) => sport(z) === 'RUNNING') || lista.find((z: any) => sport(z) === 'DEFAULT') || lista[0];
  const m = Number(s?.maxHeartRateUsed || s?.maxHeartRate || 0);
  if (m >= 145 && m <= 215) wynik.hrMax = Math.round(m);
  const lt = Number(s?.lactateThresholdHeartRateUsed || 0);
  if (lt >= 125 && lt <= 200) wynik.lthr = Math.round(lt);
  return wynik;
}

// Które ustawienia stref pasują do rodzaju treningu
export function graniceDlaTypu(sporty: Record<string, number[]> | null | undefined, typ: string): number[] | null {
  if (!sporty) return null;
  const t = (typ || '').toLowerCase();
  const kolejnosc = /cycl|bik|spin/.test(t) ? ['CYCLING', 'DEFAULT', 'RUNNING']
    : /swim/.test(t) ? ['SWIMMING', 'DEFAULT', 'RUNNING']
      : /run|treadmill/.test(t) ? ['RUNNING', 'DEFAULT']
        : ['DEFAULT', 'RUNNING'];
  for (const k of kolejnosc) if (Array.isArray(sporty[k]) && sporty[k].length === 5) return sporty[k];
  return null;
}

// Czas w strefach z ciągłego zapisu tętna („details” z Garmina). Czas poniżej Z1 pomijamy (jak Garmin).
export function strefyZSerii(det: any, p: Progi): number[] | null {
  const opisy: any[] = Array.isArray(det?.metricDescriptors) ? det.metricDescriptors : [];
  const wiersze: any[] = Array.isArray(det?.activityDetailMetrics) ? det.activityDetailMetrics : [];
  const idx = (k: string) => { const o = opisy.find(x => x?.key === k); return o ? Number(o.metricsIndex) : -1; };
  const iHr = idx('directHeartRate');
  const iT = idx('sumElapsedDuration') >= 0 ? idx('sumElapsedDuration') : idx('sumDuration');
  const iTs = idx('directTimestamp');
  if (iHr < 0 || wiersze.length < 2) return null;
  const czasy: (number | null)[] = wiersze.map(w => {
    const m = w?.metrics || [];
    if (iT >= 0 && Number.isFinite(Number(m[iT]))) return Number(m[iT]);
    if (iTs >= 0 && Number.isFinite(Number(m[iTs]))) return Number(m[iTs]) / 1000;
    return null;
  });
  const z = [0, 0, 0, 0, 0];
  let lacznie = 0;
  for (let k = 0; k < wiersze.length - 1; k++) {
    const hr = Number(wiersze[k]?.metrics?.[iHr]);
    const t0 = czasy[k], t1 = czasy[k + 1];
    if (!Number.isFinite(hr) || hr < 40 || t0 === null || t1 === null) continue;
    const dt = t1 - t0;
    if (!(dt > 0 && dt <= 60)) continue; // przerwy w zapisie dłuższe niż minuta pomijamy
    if (p.granice && hr < p.granice[0]) continue;
    z[strefaDlaTetna(hr, p)] += dt;
    lacznie += dt;
  }
  return lacznie > 0 ? z.map(v => Math.round(v)) : null;
}

// Zastępczo: strefy z okrążeń (średnie tętno okrążenia) albo ze średniego tętna treningu
export function strefyZOkrazen(okr: any[], srHr: number | null, czas: number, p: Progi): { zones: number[]; przyblizone: boolean } {
  const zones: number[] = [0, 0, 0, 0, 0];
  for (const l of okr) if (l.hr && l.hr > 60 && l.t > 0) zones[strefaDlaTetna(l.hr, p)] += l.t;
  if (zones.reduce((a, b) => a + b, 0) === 0 && srHr && srHr > 60 && czas > 0) {
    zones[strefaDlaTetna(srHr, p)] = czas;
    return { zones, przyblizone: !okr.length };
  }
  return { zones, przyblizone: false };
}
