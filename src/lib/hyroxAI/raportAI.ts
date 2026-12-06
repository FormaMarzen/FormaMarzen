/* eslint-disable @typescript-eslint/no-explicit-any -- dane z zegarka to dowolny JSON z bazy */
// Raport danych HYROX dla trenera AI (Claude) – tekst w formacie Markdown, zwięzły i kompletny.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { szczegolyAktywnosci, wczytajAktywnosc } from '@/lib/garmin/szczegoly';
import { sekcjaRodzajuTreningu } from '@/lib/hyroxAI/grafik';
import { sekcjaZawodow } from '@/lib/hyroxAI/zawody';
import { sekcjaBiegu } from '@/lib/hyroxAI/biegi';
import {
  WSKAZNIKI_DZIENNE, ostatniTydzien, ostatnie30Dni, dzisWarszawa, dodajDni, polaczDni, wOkresie,
  sredniaPol, formatWartosci, procentStref, procentZSekund, formatCzasu, tempoNaKm, formatGodzMin,
  ZRODLA_PROGOW, POLA_SKLADU, czyPoleSkladu, pomiarySkladu, zmianaSkladu, type DzienHyrox, type SamopoczucieHyrox,
} from '@/lib/hyrox';

// status wytrenowania z zegarka (Garmin „training status”) po polsku
const STATUSY: Record<string, string> = {
  PRODUCTIVE: 'Produktywny', MAINTAINING: 'Utrzymanie', RECOVERY: 'Regeneracja', PEAKING: 'Szczyt formy',
  OVERREACHING: 'Przeciążenie', UNPRODUCTIVE: 'Nieproduktywny', DETRAINING: 'Spadek formy', STRAINED: 'Przemęczenie',
  NO_STATUS: 'Brak statusu', PAUSED: 'Wstrzymany',
};
const statusPL = (v: any) => (v ? STATUSY[String(v).toUpperCase().replace(/_\d+$/, '')] || String(v).replace(/_/g, ' ').toLowerCase() : '–');
// główna korzyść treningu (Garmin „trainingEffectLabel”)
const KORZYSCI: Record<string, string> = {
  AEROBIC_BASE: 'Baza tlenowa', TEMPO: 'Tempo', LACTATE_THRESHOLD: 'Próg', VO2MAX: 'VO2max',
  ANAEROBIC_CAPACITY: 'Wydolność beztlenowa', SPEED: 'Szybkość', RECOVERY: 'Regeneracja', NO_BENEFIT: 'Brak efektu',
};
export const korzyscPL = (v: any) => (v ? KORZYSCI[String(v).toUpperCase()] || String(v).replace(/_/g, ' ').toLowerCase() : '–');
const ACWR_PL: Record<string, string> = { LOW: 'niskie', OPTIMAL: 'optymalne', HIGH: 'wysokie', VERY_HIGH: 'bardzo wysokie' };
const para = (a: any, b: any, m = 0) => (a == null && b == null ? '–' : `${n(a, m)}/${n(b, m)}`);
const czasWyscigu = (s: any) => (Number(s) > 0 ? formatCzasu(Number(s)) : '–');
const tempoS = (s: any) => (Number(s) > 0 ? `${Math.floor(Number(s) / 60)}:${String(Math.round(Number(s) % 60)).padStart(2, '0')} /km` : '–');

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
    db.from('hyrox_pliki').select('id, data, nazwa').eq('klient_id', klientId).gte('data', dodajDni(dzis, -14)).order('data', { ascending: false }),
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

  linie.push(...await sekcjaZawodow(klientId).catch(() => [] as string[]));
  linie.push(...await sekcjaRodzajuTreningu(klientId).catch(() => [] as string[]));

  linie.push('', '## 1. Regeneracja i telemetria dobowa', '| Wskaźnik | Dziś | Średnia tygodnia | Średnia 30 dni | Szczegóły (dziś) |', '|---|---|---|---|---|');
  for (const w of WSKAZNIKI_DZIENNE) {
    const pod = w.podpis ? (w.podpis(srD) || '') : '';
    linie.push(`| ${w.nazwa} | ${formatWartosci(w, srD[w.klucz] ?? null)} | ${formatWartosci(w, srT[w.klucz] ?? null)} | ${formatWartosci(w, srM[w.klucz] ?? null)} | ${pod} |`);
  }
  if (ost?.dane?.hrv_status) linie.push(`Status HRV (ostatni dzień): ${ost.dane.hrv_status}${ost.dane.hrv_baseline_low != null ? ` • norma HRV (baseline): ${n(ost.dane.hrv_baseline_low)}–${n(ost.dane.hrv_baseline_high)} ms` : ''}${ost.dane.hrv_weekly_avg != null ? ` • średnia HRV 7 dni (Garmin): ${n(ost.dane.hrv_weekly_avg)} ms` : ''}.`);
  // Apple Watch (Skrót na iPhonie): HRV jako SDNN (inna metoda niż Garmin), kroki, VO2max z Apple
  const zApple = wOkresie(wszystkie, mies).filter(d => d.dane?.zrodlo_apple);
  if (zApple.length) {
    const srA = (lista: DzienHyrox[], k: string) => { const w = lista.map(d => d.dane?.[k]).filter(v => typeof v === 'number') as number[]; return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null; };
    const tA = wOkresie(wszystkie, tydz).filter(d => d.dane?.zrodlo_apple);
    linie.push(`Apple Watch (Skrót na iPhonie, ${zApple.length} dni w 30): HRV SDNN noc – tydzień ${n(srA(tA, 'hrv_sdnn_apple'))} ms, 30 dni ${n(srA(zApple, 'hrv_sdnn_apple'))} ms (SDNN ≠ RMSSD z Garmina – porównuj tylko z danymi Apple) • kroki/dzień – tydzień ${n(srA(tA, 'steps'))}, 30 dni ${n(srA(zApple, 'steps'))}${pd.vo2max_apple != null ? ` • VO2max (Apple, ${pd.vo2max_apple_data}): ${n(pd.vo2max_apple, 1)}` : ''}. Sen z Apple nie ma „wyniku snu”.`);
  }
  // jedzenie z Fitatu: średnia tygodnia (nd–sb) i 30 dni – tylko dni z wpisami
  const zJedzeniem = (okres: { od: string; do: string }) => wOkresie(wszystkie, okres).filter(d => typeof d.dane?.fitatu_kcal === 'number' && d.dane.fitatu_kcal > 0);
  const srJ = (lista: DzienHyrox[], k: string) => (lista.length ? lista.reduce((a, d) => a + Number(d.dane[k] || 0), 0) / lista.length : null);
  const jT = zJedzeniem(tydz), jM = zJedzeniem(mies);
  if (jT.length || jM.length) {
    const opis = (l: DzienHyrox[]) => (l.length ? `${n(srJ(l, 'fitatu_kcal'))} kcal, B ${n(srJ(l, 'fitatu_bialko_g'))} g / W ${n(srJ(l, 'fitatu_wegle_g'))} g / T ${n(srJ(l, 'fitatu_tluszcz_g'))} g (dni z wpisami: ${l.length})` : 'brak wpisów');
    linie.push(`Jedzenie (Fitatu) – średnia tygodnia: ${opis(jT)}; średnia 30 dni: ${opis(jM)}.`);
  }
  // ostatni dzień, w którym zegarek podał status wytrenowania
  const zeStatusem = [...zDanymi].reverse().find(d => d.dane?.training_status);
  if (zeStatusem) {
    const x = zeStatusem.dane;
    linie.push(`Status wytrenowania (Garmin, ${zeStatusem.data}): **${statusPL(x.training_status)}**${x.training_status_od ? ` – od ${x.training_status_od}` : ''}${x.acwr != null ? ` • ACWR (obciążenie ostre/przewlekłe): ${n(x.acwr, 2)}${x.acwr_status ? ` (${ACWR_PL[String(x.acwr_status).toUpperCase()] || String(x.acwr_status).toLowerCase()})` : ''}` : ''}${x.load_focus_aer_low != null ? ` • Obciążenie 4 tyg. – tlenowe niskie ${n(x.load_focus_aer_low)}, tlenowe wysokie ${n(x.load_focus_aer_high)}, beztlenowe ${n(x.load_focus_anaer)}` : ''}.`);
  }

  linie.push('', '## 2. Model obciążeń i wydolność',
    `CTL (forma 42d): ${n(pd.ctl_42d)} • ATL (zmęczenie 7d): ${n(pd.atl_7d)} • TSB: ${n(pd.tsb_form)} • VO2max: ${n(pd.vo2max_running, 1)} • Endurance: ${n(pd.endurance_score)}`,
    `LTHR: ${n(pd.lthr_bpm)} bpm (źródło: ${ZRODLA_PROGOW[pd.progi_zrodlo?.lthr] || 'brak informacji'}) • HRmax: ${n(pd.hr_max)} bpm (źródło: ${ZRODLA_PROGOW[pd.progi_zrodlo?.hr_max] || 'brak informacji'})${Array.isArray(pd.strefy_granice) ? ` • Strefy biegowe z zegarka – dolne granice ${pd.strefy_granice.length === 5 ? 'Z1–Z5' : 'Z2–Z5'}: ${pd.strefy_granice.join(' / ')} bpm` : ''}${pd.strefy_sporty?.CYCLING ? ` • Strefy rowerowe – Z1–Z5 od: ${pd.strefy_sporty.CYCLING.join(' / ')} bpm` : ''} • EF (ekonomia biegu): ${n(pd.avg_running_economy, 3)} • Dryf tętna: ${n(pd.avg_cardiac_drift_pct, 1)}% • HRV norma 28d: ${n(pd.hrv_28d_avg)} ms (zakres ${n(pd.hrv_balanced_low)}–${n(pd.hrv_balanced_high)})`);
  const wyscigi = [['5 km', pd.prognoza_5k_s], ['10 km', pd.prognoza_10k_s], ['półmaraton', pd.prognoza_polmaraton_s], ['maraton', pd.prognoza_maraton_s]].filter(x => Number(x[1]) > 0);
  linie.push(`Próg z zegarka${pd.prog_data ? ` (${pd.prog_data})` : ''}: tempo progowe ${tempoS(pd.tempo_progowe_s_km)} • moc progowa bieg ${pd.moc_progowa_bieg_w ? `${n(pd.moc_progowa_bieg_w)} W` : '–'}${pd.moc_progowa_bieg_wkg ? ` (${n(pd.moc_progowa_bieg_wkg, 2)} W/kg)` : ''}${pd.moc_progowa_rower_w ? ` • FTP rower ${n(pd.moc_progowa_rower_w)} W` : ''}${pd.moc_progowa_data ? ` (moc z ${pd.moc_progowa_data})` : ''}`,
    `Prognozy czasów (Garmin${pd.prognozy_data ? `, ${pd.prognozy_data}` : ''}): ${wyscigi.length ? wyscigi.map(([k, v]) => `${k} ${czasWyscigu(v)}`).join(' • ') : 'brak'} • Hill Score: ${n(pd.hill_score)}${pd.hill_score_sila != null ? ` (siła ${n(pd.hill_score_sila)}, wytrzymałość ${n(pd.hill_score_wytrzymalosc)})` : ''}`);
  const st = procentStref(wOkresie(wszystkie, tydz)), sm = procentStref(wOkresie(wszystkie, mies)), s6 = procentZSekund(pd.zone_distribution_6w);
  const strefy = (a: number[] | null) => (a ? a.map((x, i) => `Z${i + 1} ${x}%`).join(', ') : 'brak');
  linie.push(`Strefy tętna – tydzień: ${strefy(st)}; 30 dni: ${strefy(sm)}; 6 tygodni: ${strefy(s6)}.`);

  linie.push('', '## 3. Dzień po dniu (30 dni)',
    'Kolumny: HRV (ms, noc) • Śr. HRV 7d i norma (baseline) • Status HRV • Sen • Wynik snu • RHR • BB max • Gotowość • Stres • Acute/Chronic load • ACWR • Status wytrenowania • Oddech w nocy śr/min (/min) • SpO2 w nocy śr/min (%) • kcal spożyte (B/W/T g – z Fitatu, oznaczone „F”, albo z Garmin Connect) • DOMS • RPE',
    '| Data | HRV | HRV 7d (norma) | Status HRV | Sen | Wynik snu | RHR | BB max | Gotowość | Stres | Acute/Chronic | ACWR | Status wytrenowania | Oddech | SpO2 | kcal spożyte (B/W/T) | DOMS | RPE |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const d of wOkresie(wszystkie, { od, do: dzis })) {
    const x = d.dane || {};
    const norma = x.hrv_baseline_low != null ? ` (${n(x.hrv_baseline_low)}–${n(x.hrv_baseline_high)})` : '';
    // jedzenie: najpierw Fitatu (dziennik posiłków), inaczej Garmin Connect
    const zFitatu = x.fitatu_kcal != null;
    const kcalJ = zFitatu ? x.fitatu_kcal : x.consumed_kcal;
    const [bJ, wJ, tJ] = zFitatu ? [x.fitatu_bialko_g, x.fitatu_wegle_g, x.fitatu_tluszcz_g] : [x.consumed_protein_g, x.consumed_carbs_g, x.consumed_fat_g];
    const makro = bJ != null || wJ != null || tJ != null ? ` (${n(bJ)}/${n(wJ)}/${n(tJ)})` : '';
    linie.push(`| ${d.data} | ${n(x.hrv_last_night_avg)} | ${n(x.hrv_weekly_avg)}${norma} | ${x.hrv_status ?? '–'} | ${x.sleep_total_sec ? formatGodzMin(x.sleep_total_sec) : '–'} | ${n(x.sleep_score)} | ${n(x.resting_hr)} | ${n(x.body_battery_high)} | ${n(x.training_readiness)} | ${n(x.stress_avg)} | ${para(x.acute_load, x.chronic_load)} | ${n(x.acwr, 2)} | ${x.training_status ? statusPL(x.training_status) : '–'} | ${para(x.resp_sleep_avg, x.resp_sleep_min, 1)} | ${para(x.spo2_avg, x.spo2_min)} | ${kcalJ != null ? `${n(kcalJ)}${makro}${zFitatu ? ' F' : ''}` : '–'} | ${n(x.doms)} | ${n(x.rpe)} |`);
  }

  linie.push('', '## 4. Aktywności – ostatnie 14 dni (✱ = ostatni tydzień)',
    'TE = efekt treningowy z zegarka (tlenowy/beztlenowy, 0–5). RPE/odczucie = wpisane w zegarku po treningu (RPE 1–10, odczucie 0–100: 0 bardzo słabo, 100 bardzo dobrze). Strefy: „tętno” = policzone z pełnego zapisu tętna (sekunda po sekundzie), „okrążenia” = przybliżone ze średnich okrążeń.',
    '| ID | Data | Aktywność | Czas | Dystans | Tempo | Tętno śr/max | kcal | Load | TE tl/beztl | Główna korzyść | RPE/odczucie | Kadencja | Krok (cm) | Moc śr (W) | Strefy Z1–Z5 (min) | EF | Dryf |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const a of ((akt as any[]) || [])) {
    const data = a.start_at ? dzisWarszawa(new Date(a.start_at)) : '';
    const znak = data >= tydz.od && data <= tydz.do ? '✱ ' : '';
    const x = a.dane || {};
    const strefyA = Array.isArray(x.zones_sec) && x.zones_sec.some((v: number) => v > 0)
      ? `${x.zones_sec.map((v: number) => Math.round(Number(v) / 60)).join('/')} (${x.zones_zrodlo === 'tetno' ? 'tętno' : x.zones_zrodlo === 'okrazenia' || x.zones_przyblizone ? 'okrążenia' : 'zegarek'})` : '–';
    linie.push(`| ${a.zrodlo_id} | ${znak}${data} | ${a.nazwa || a.typ || ''}${String(a.zrodlo_id).startsWith('strava_') ? ' (Strava)' : ''} | ${formatCzasu(a.czas_s)} | ${a.dystans_m ? `${(a.dystans_m / 1000).toFixed(2)} km` : '–'} | ${tempoNaKm(a.czas_s, a.dystans_m)} | ${a.tetno_sr ?? '–'}/${a.tetno_max ?? '–'} | ${a.kalorie ?? '–'} | ${n(x.training_load)} | ${para(x.te_aerobic, x.te_anaerobic, 1)} | ${korzyscPL(x.te_label)} | ${para(x.rpe_zegarek, x.odczucie_zegarek, 1)} | ${n(x.kadencja)} | ${n(x.dlugosc_kroku_cm)} | ${n(x.moc_sr)} | ${strefyA} | ${n(x.ef, 3)} | ${x.dryf_proc != null ? `${x.dryf_proc}%` : '–'} |`);
  }
  if (!(akt as any[])?.length) linie.push('| – | – | brak aktywności | | | | | | | | | | | | | | | |');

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
    linie.push('Treść pliku (analiza treningu FIT/GPX/TCX, zdjęcie): narzędzie `pliki_zawodnika` z ID; starsze pliki: `pliki_zawodnika` bez ID. Gdy nie widzisz tego narzędzia: `szczegoly_treningu` z id = `plik-<ID>` (np. `plik-7`) albo `pliki` (lista).');
    for (const p of pliki as any[]) linie.push(`- ID ${p.id} • ${p.data}: ${p.nazwa}`);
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
  linie.push(...await sekcjaBiegu(klientId).catch(() => [] as string[]));
  linie.push('', 'Szczegóły treningu (okrążenia z tętnem śr./maks., zapis tętna co ok. 10 s, serie siłowe, RPE): narzędzie `szczegoly_treningu` z ID z tabeli aktywności (także z tabeli długich biegów). Historia biegów (kilometry, filtry po dacie, dystansie i nazwie): narzędzie `historia_biegow`. Świeże dane z zegarka: narzędzie `odswiez_dane_garmin`.');
  return linie.join('\n');
}

// Szczegóły jednego treningu dla trenera AI – na żywo z Garmina (gdy połączony), inaczej z bazy.
export async function szczegolyTreningu(klientId: number, id: string): Promise<string> {
  const a = await wczytajAktywnosc(klientId, String(id));
  if (!a) return `Nie znaleziono treningu o ID ${id}.`;
  const x: any = a;
  const sz = await szczegolyAktywnosci(klientId, String(id), 2000);
  const linie = [
    `# ${sz?.nazwa || x.nazwa || x.typ} – ${x.start_at ? new Date(x.start_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' }) : ''}`,
    `Źródło: ${sz?.zrodlo === 'garmin' ? 'Garmin Connect (na żywo)' : 'dane zapisane w aplikacji'}${sz?.uwaga ? ` – ${sz.uwaga}` : ''}`,
    `Load ${n(x.dane?.training_load)} • EF ${n(x.dane?.ef, 3)} • Dryf ${x.dane?.dryf_proc != null ? `${x.dane.dryf_proc}%` : '–'}`,
  ];
  if (sz?.opis) linie.push(`Opis: ${sz.opis}`);
  if (sz?.podsumowanie?.length) {
    linie.push('', '## Podsumowanie');
    for (const p of sz.podsumowanie) linie.push(`- ${p.etykieta}: ${p.wartosc}`);
  }
  // strefy: na żywo z pełnego zapisu tętna według obecnych stref zegarka; inaczej zapisane w bazie
  const strefy = sz?.strefy?.length ? sz.strefy : null;
  if (strefy) {
    const suma = strefy.reduce((s2, z) => s2 + z.czas_s, 0) || 1;
    linie.push('', `## Czas w strefach tętna${sz?.zrodlo === 'garmin' ? ' (z pełnego zapisu tętna, obecne strefy z zegarka)' : x.dane?.zones_zrodlo === 'tetno' ? ' (z pełnego zapisu tętna)' : ' (przybliżone z okrążeń)'}`);
    for (const z of strefy) linie.push(`- Z${z.strefa}${z.od_bpm ? ` (od ${z.od_bpm} bpm)` : ''}: ${formatCzasu(z.czas_s)} (${Math.round((z.czas_s / suma) * 100)}%)`);
  }
  const okr = sz?.okrazenia || [];
  if (okr.length) {
    const bieg = /run|walk|hik|treadmill/i.test(sz?.typ || x.typ || '');
    linie.push('', '## Okrążenia', `| Nr | Dystans (m) | Czas | ${bieg ? 'Tempo' : 'Prędkość'} | Tętno śr | Tętno max | Kadencja | Moc (W) | Przewyższenie (m) |`, '|---|---|---|---|---|---|---|---|---|');
    for (const o of okr) {
      const tp = bieg ? (o.tempo_s_km ? `${Math.floor(o.tempo_s_km / 60)}:${String(Math.round(o.tempo_s_km % 60)).padStart(2, '0')} /km` : '–') : (o.predkosc_kmh ? `${o.predkosc_kmh} km/h` : '–');
      linie.push(`| ${o.nr} | ${n(o.dystans_m)} | ${formatCzasu(o.czas_s)} | ${tp} | ${n(o.tetno_sr)} | ${n(o.tetno_max)} | ${n(o.kadencja)} | ${n(o.moc)} | ${n(o.przewyzszenie_m)} |`);
    }
  } else linie.push('', 'Brak okrążeń dla tego treningu.');
  if (sz?.serie_silowe?.length) {
    linie.push('', '## Serie siłowe (z zegarka)', '| Nr | Ćwiczenie | Powtórzenia | Ciężar (kg) | Czas |', '|---|---|---|---|---|');
    for (const s2 of sz.serie_silowe) linie.push(`| ${s2.nr} | ${s2.cwiczenie} | ${n(s2.powtorzenia)} | ${n(s2.ciezar_kg, 1)} | ${formatCzasu(s2.czas_s)} |`);
  }
  // zapis tętna co ok. 10 s (dłuższe treningi rzadziej – najwyżej ok. 900 punktów)
  const se = sz?.seria;
  if (se && se.t.length && se.tetno.some(v => v !== null)) {
    const koniec = se.t[se.t.length - 1] || 0;
    const co = Math.max(10, Math.ceil(koniec / 900 / 5) * 5);
    const jestMoc = se.moc.some(v => v), jestKad = se.kadencja.some(v => v);
    const bieg = /run|walk|hik|treadmill/i.test(sz?.typ || x.typ || '');
    linie.push('', `## Zapis tętna (co ok. ${co} s, CSV)`, `t_s,tetno${bieg ? ',tempo_s_km' : ',kmh'}${jestKad ? ',kadencja' : ''}${jestMoc ? ',moc_w' : ''}`);
    let nast = 0;
    for (let i = 0; i < se.t.length; i++) {
      if (se.t[i] < nast) continue;
      nast = se.t[i] + co;
      linie.push([se.t[i], se.tetno[i] ?? '', bieg ? se.tempo[i] ?? '' : se.predkosc[i] ?? '', ...(jestKad ? [se.kadencja[i] ?? ''] : []), ...(jestMoc ? [se.moc[i] ?? ''] : [])].join(','));
    }
  } else if (sz?.zrodlo !== 'garmin') {
    linie.push('', 'Zapis tętna sekunda po sekundzie jest dostępny tylko dla treningów z połączonego konta Garmin.');
  }
  return linie.join('\n');
}
