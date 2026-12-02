/* eslint-disable @typescript-eslint/no-explicit-any -- dane z zegarka to dowolny JSON z bazy */
// Raport danych HYROX dla trenera AI (Claude) – tekst w formacie Markdown, zwięzły i kompletny.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import {
  WSKAZNIKI_DZIENNE, ostatniTydzien, ostatnie30Dni, dzisWarszawa, dodajDni, polaczDni, wOkresie,
  sredniaPol, formatWartosci, procentStref, procentZSekund, formatCzasu, tempoNaKm, formatGodzMin,
  ZRODLA_PROGOW, POLA_SKLADU, czyPoleSkladu, pomiarySkladu, zmianaSkladu, type DzienHyrox, type SamopoczucieHyrox,
} from '@/lib/hyrox';

const n = (v: any, m = 0) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? '–' : String(Math.round(Number(v) * 10 ** m) / 10 ** m));

export async function raportDlaAI(klientId: number): Promise<string> {
  const db = supabaseSerwer();
  const dzis = dzisWarszawa();
  const tydz = ostatniTydzien();
  const mies = ostatnie30Dni();
  const od = dodajDni(dzis, -30);
  const [{ data: k }, { data: dni }, { data: sam }, { data: akt }, { data: prof }, { data: plany }, { data: pliki }, { data: g }] = await Promise.all([
    db.from('klienci').select('"Imię", "Nazwisko"').eq('id', klientId).maybeSingle(),
    db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).gte('data', od).order('data'),
    db.from('hyrox_samopoczucie').select('data, doms, rpe, notatka').eq('klient_id', klientId).gte('data', od).order('data'),
    db.from('hyrox_aktywnosci').select('zrodlo_id, start_at, typ, nazwa, czas_s, dystans_m, tetno_sr, tetno_max, kalorie, dane')
      .eq('klient_id', klientId).gte('start_at', `${dodajDni(dzis, -14)}T00:00:00Z`).order('start_at', { ascending: false }),
    db.from('hyrox_profil').select('dane, pobrano_at').eq('klient_id', klientId).maybeSingle(),
    db.from('hyrox_plany').select('rodzaj, nazwa, opis, created_at').eq('klient_id', klientId).order('created_at', { ascending: false }),
    db.from('hyrox_pliki').select('data, nazwa').eq('klient_id', klientId).gte('data', dodajDni(dzis, -14)).order('data', { ascending: false }),
    db.from('hyrox_garmin').select('ostatnie_pobranie_at, ostatni_blad').eq('klient_id', klientId).maybeSingle(),
  ]);
  const { data: skladDni } = await db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId)
    .gte('data', dodajDni(dzis, -90)).not('dane->sklad_waga_kg', 'is', null);
  const sklad = pomiarySkladu((skladDni as DzienHyrox[]) || []);

  const wszystkie = polaczDni((dni as DzienHyrox[]) || [], (sam as SamopoczucieHyrox[]) || []);
  const zDanymi = wszystkie.filter(d => d.data <= dzis && Object.keys(d.dane || {}).some(x => !['zones_sec', 'doms', 'rpe'].includes(x) && !czyPoleSkladu(x)));
  const ost = zDanymi[zDanymi.length - 1] || null;
  const srD = sredniaPol(ost ? [ost] : []);
  const srT = sredniaPol(wOkresie(wszystkie, tydz));
  const srM = sredniaPol(wOkresie(wszystkie, mies));
  const pd = (prof as any)?.dane || {};
  const linie: string[] = [];

  linie.push(`# Dane HYROX – ${(k as any)?.['Imię'] || ''} ${(k as any)?.['Nazwisko'] || ''}`.trim());
  linie.push(`Dziś: ${dzis}. Ostatni dzień z zegarka: ${ost?.data || 'brak'}. Ostatni pełny tydzień (nd–sb): ${tydz.od} – ${tydz.do}. Okres 30 dni: ${mies.od} – ${mies.do}.`);
  const pobrano = (g as any)?.ostatnie_pobranie_at ? new Date((g as any).ostatnie_pobranie_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' }) : 'nigdy';
  linie.push(`Ostatnie pobranie z Garmin Connect: ${pobrano}${(g as any)?.ostatni_blad ? ` (ostatni błąd: ${(g as any).ostatni_blad})` : ''}.`);

  linie.push('', '## 1. Regeneracja i telemetria dobowa', '| Wskaźnik | Dziś | Średnia tygodnia | Średnia 30 dni | Szczegóły (dziś) |', '|---|---|---|---|---|');
  for (const w of WSKAZNIKI_DZIENNE) {
    const pod = w.podpis ? (w.podpis(srD) || '') : '';
    linie.push(`| ${w.nazwa} | ${formatWartosci(w, srD[w.klucz] ?? null)} | ${formatWartosci(w, srT[w.klucz] ?? null)} | ${formatWartosci(w, srM[w.klucz] ?? null)} | ${pod} |`);
  }
  if (ost?.dane?.hrv_status) linie.push(`Status HRV (ostatni dzień): ${ost.dane.hrv_status}.`);

  linie.push('', '## 2. Model obciążeń i wydolność',
    `CTL (forma 42d): ${n(pd.ctl_42d)} • ATL (zmęczenie 7d): ${n(pd.atl_7d)} • TSB: ${n(pd.tsb_form)} • VO2max: ${n(pd.vo2max_running, 1)} • Endurance: ${n(pd.endurance_score)}`,
    `LTHR: ${n(pd.lthr_bpm)} bpm (źródło: ${ZRODLA_PROGOW[pd.progi_zrodlo?.lthr] || 'brak informacji'}) • HRmax: ${n(pd.hr_max)} bpm (źródło: ${ZRODLA_PROGOW[pd.progi_zrodlo?.hr_max] || 'brak informacji'})${Array.isArray(pd.strefy_granice) ? ` • Strefy biegowe z zegarka – dolne granice ${pd.strefy_granice.length === 5 ? 'Z1–Z5' : 'Z2–Z5'}: ${pd.strefy_granice.join(' / ')} bpm` : ''}${pd.strefy_sporty?.CYCLING ? ` • Strefy rowerowe – Z1–Z5 od: ${pd.strefy_sporty.CYCLING.join(' / ')} bpm` : ''} • EF (ekonomia biegu): ${n(pd.avg_running_economy, 3)} • Dryf tętna: ${n(pd.avg_cardiac_drift_pct, 1)}% • HRV norma 28d: ${n(pd.hrv_28d_avg)} ms (zakres ${n(pd.hrv_balanced_low)}–${n(pd.hrv_balanced_high)})`);
  const st = procentStref(wOkresie(wszystkie, tydz)), sm = procentStref(wOkresie(wszystkie, mies)), s6 = procentZSekund(pd.zone_distribution_6w);
  const strefy = (a: number[] | null) => (a ? a.map((x, i) => `Z${i + 1} ${x}%`).join(', ') : 'brak');
  linie.push(`Strefy tętna – tydzień: ${strefy(st)}; 30 dni: ${strefy(sm)}; 6 tygodni: ${strefy(s6)}.`);

  linie.push('', '## 3. Dzień po dniu (30 dni)', '| Data | HRV | Sen | Wynik snu | RHR | BB max | Gotowość | Stres | Acute load | DOMS | RPE |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const d of wOkresie(wszystkie, { od, do: dzis })) {
    const x = d.dane || {};
    linie.push(`| ${d.data} | ${n(x.hrv_last_night_avg)} | ${x.sleep_total_sec ? formatGodzMin(x.sleep_total_sec) : '–'} | ${n(x.sleep_score)} | ${n(x.resting_hr)} | ${n(x.body_battery_high)} | ${n(x.training_readiness)} | ${n(x.stress_avg)} | ${n(x.acute_load)} | ${n(x.doms)} | ${n(x.rpe)} |`);
  }

  linie.push('', '## 4. Aktywności – ostatnie 14 dni (✱ = ostatni tydzień)', '| ID | Data | Aktywność | Czas | Dystans | Tempo | Tętno śr/max | kcal | Load | EF | Dryf |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const a of ((akt as any[]) || [])) {
    const data = a.start_at ? dzisWarszawa(new Date(a.start_at)) : '';
    const znak = data >= tydz.od && data <= tydz.do ? '✱ ' : '';
    linie.push(`| ${a.zrodlo_id} | ${znak}${data} | ${a.nazwa || a.typ || ''} | ${formatCzasu(a.czas_s)} | ${a.dystans_m ? `${(a.dystans_m / 1000).toFixed(2)} km` : '–'} | ${tempoNaKm(a.czas_s, a.dystans_m)} | ${a.tetno_sr ?? '–'}/${a.tetno_max ?? '–'} | ${a.kalorie ?? '–'} | ${n(a.dane?.training_load)} | ${n(a.dane?.ef, 3)} | ${a.dane?.dryf_proc != null ? `${a.dane.dryf_proc}%` : '–'} |`);
  }
  if (!(akt as any[])?.length) linie.push('| – | – | brak aktywności | | | | | | | | |');

  const notatki = ((sam as any[]) || []).filter(s => s.notatka).slice(-14);
  if (notatki.length) {
    linie.push('', '## 5. Notatki zawodnika (DOMS/RPE)');
    for (const s of notatki) linie.push(`- ${s.data}: DOMS ${s.doms ?? '–'}, RPE ${s.rpe ?? '–'} – ${s.notatka}`);
  }
  linie.push('', '## 6. Plany treningowe (od trenera)');
  if ((plany as any[])?.length) for (const p of plany as any[]) linie.push(`- ${dzisWarszawa(new Date(p.created_at))}: ${p.rodzaj === 'tydzien' ? '[plan tygodnia, zdjęcie] ' : '[makrocykl] '}${p.nazwa}${p.opis ? ` – ${p.opis}` : ''}`);
  else linie.push('- brak');
  if ((pliki as any[])?.length) {
    linie.push('', '## 7. Pliki i zrzuty dodane przez zawodnika (14 dni)');
    for (const p of pliki as any[]) linie.push(`- ${p.data}: ${p.nazwa}`);
  }
  linie.push('', '## 8. Waga i skład ciała (Garmin, 90 dni)');
  if (sklad.length) {
    const pola = POLA_SKLADU.filter(p => sklad.some(x => typeof x.dane[p.klucz] === 'number'));
    linie.push(`Ostatni pomiar ${sklad[0].data}: ` + pola.filter(p => typeof sklad[0].dane[p.klucz] === 'number').map(p => {
      const z = zmianaSkladu(sklad, p.klucz);
      return `${p.nazwa} ${n(sklad[0].dane[p.klucz], p.m)}${p.jedn ? ` ${p.jedn}` : ''}${z !== null ? ` (${z > 0 ? '+' : ''}${z} w ok. 30 dni)` : ''}`;
    }).join(' • '));
    linie.push('', `| Data | ${pola.map(p => `${p.nazwa}${p.jedn ? ` (${p.jedn})` : ''}`).join(' | ')} |`, `|---|${pola.map(() => '---').join('|')}|`);
    for (const x of sklad.slice(0, 30)) linie.push(`| ${x.data} | ${pola.map(p => n(x.dane[p.klucz], p.m)).join(' | ')} |`);
  } else linie.push('- brak pomiarów (waga Garmin Index albo wpis wagi w Garmin Connect)');
  linie.push('', 'Szczegóły okrążeń treningu: narzędzie `szczegoly_treningu` z ID z tabeli aktywności. Świeże dane z zegarka: narzędzie `odswiez_dane_garmin`.');
  return linie.join('\n');
}

export async function szczegolyTreningu(klientId: number, id: string): Promise<string> {
  const { data: a } = await supabaseSerwer().from('hyrox_aktywnosci')
    .select('zrodlo_id, start_at, typ, nazwa, czas_s, dystans_m, tetno_sr, tetno_max, kalorie, odcinki, dane')
    .eq('klient_id', klientId).eq('zrodlo_id', String(id)).maybeSingle();
  if (!a) return `Nie znaleziono treningu o ID ${id}.`;
  const x: any = a;
  const linie = [
    `# ${x.nazwa || x.typ} – ${x.start_at ? new Date(x.start_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' }) : ''}`,
    `Czas ${formatCzasu(x.czas_s)} • Dystans ${x.dystans_m ? `${(x.dystans_m / 1000).toFixed(2)} km` : '–'} • Tempo ${tempoNaKm(x.czas_s, x.dystans_m)} • Tętno ${x.tetno_sr ?? '–'}/${x.tetno_max ?? '–'} • kcal ${x.kalorie ?? '–'} • Load ${n(x.dane?.training_load)} • EF ${n(x.dane?.ef, 3)} • Dryf ${x.dane?.dryf_proc != null ? `${x.dane.dryf_proc}%` : '–'}`,
    `Strefy (s): ${Array.isArray(x.dane?.zones_sec) ? x.dane.zones_sec.map((s: number, i: number) => `Z${i + 1} ${Math.round(s)}`).join(', ') : 'brak'}${x.dane?.zones_przyblizone ? ' (przybliżone ze średniego tętna)' : ''}`,
  ];
  const odc = Array.isArray(x.odcinki) ? x.odcinki : [];
  if (odc.length) {
    linie.push('', '| Okrążenie | Dystans (m) | Czas | Tempo | Tętno śr |', '|---|---|---|---|---|');
    for (const o of odc) linie.push(`| ${o.nr} | ${o.d} | ${formatCzasu(o.t)} | ${tempoNaKm(o.t, o.d)} | ${o.hr ?? '–'} |`);
  } else {
    linie.push('', 'Brak szczegółów okrążeń dla tego treningu.');
  }
  return linie.join('\n');
}
