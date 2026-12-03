/* eslint-disable @typescript-eslint/no-explicit-any -- dane z zegarka to dowolny JSON z bazy */
// HYROX – plik z tygodnia (niedziela–sobota): Excel i PDF.
// Dane pobierane w przeglądarce tymi samymi uprawnieniami co okno zawodnika (zawodnik – swoje, administrator – wszystkich).

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  dodajDni, dzisWarszawa, dniOkresu, polaczDni, wOkresie, sredniaPol, procentStref, pomiarySkladu, POLA_SKLADU,
  ZRODLA_PROGOW, formatCzasu, type DzienHyrox, type SamopoczucieHyrox,
} from './hyrox';
import { skoroszyt, type Arkusz, type Komorka } from './xlsx';

const DNI_TYG = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];

// Kolumny „dzień po dniu” – wspólne dla Excela i PDF
type Kolumna = { klucz: string; nazwa: string; czas?: boolean; m?: number };
export const KOLUMNY_DNI: Kolumna[] = [
  { klucz: 'hrv_last_night_avg', nazwa: 'HRV noc (ms)' },
  { klucz: 'hrv_5min_high', nazwa: 'HRV 5-min max (ms)' },
  { klucz: 'sleep_total_sec', nazwa: 'Sen (h:mm)', czas: true },
  { klucz: 'sleep_score', nazwa: 'Wynik snu' },
  { klucz: 'sleep_deep_sec', nazwa: 'Sen głęboki (h:mm)', czas: true },
  { klucz: 'sleep_rem_sec', nazwa: 'Sen REM (h:mm)', czas: true },
  { klucz: 'sleep_awakenings', nazwa: 'Wybudzenia', m: 1 },
  { klucz: 'resting_hr', nazwa: 'RHR (bpm)' },
  { klucz: 'avg_overnight_hr', nazwa: 'Tętno nocne (bpm)' },
  { klucz: 'skin_temp_deviation_c', nazwa: 'Temp. skóry (odchylenie °C)', m: 1 },
  { klucz: 'body_battery_high', nazwa: 'Body Battery max' },
  { klucz: 'body_battery_low', nazwa: 'Body Battery min' },
  { klucz: 'body_battery_charged', nazwa: 'Body Battery naładowane' },
  { klucz: 'body_battery_drained', nazwa: 'Body Battery zużyte' },
  { klucz: 'total_calories_cpm', nazwa: 'CPM (kcal)' },
  { klucz: 'bmr_kcal', nazwa: 'PPM / BMR (kcal)' },
  { klucz: 'active_calories', nazwa: 'Kalorie aktywne (kcal)' },
  { klucz: 'training_readiness', nazwa: 'Gotowość (/100)' },
  { klucz: 'recovery_time_hours', nazwa: 'Czas regeneracji (h)', m: 1 },
  { klucz: 'stress_avg', nazwa: 'Stres śr.' },
  { klucz: 'stress_max', nazwa: 'Stres max' },
  { klucz: 'rest_stress_sec', nazwa: 'Odpoczynek (h:mm)', czas: true },
  { klucz: 'acute_load', nazwa: 'Acute Load' },
  { klucz: 'chronic_load', nazwa: 'Chronic Load' },
  { klucz: 'doms', nazwa: 'DOMS (1–10)', m: 1 },
  { klucz: 'rpe', nazwa: 'RPE (1–10)', m: 1 },
];

export type AktywnoscEksport = {
  data: string; godzina: string; nazwa: string; typ: string;
  czas_s: number | null; dystans_m: number | null; tetno_sr: number | null; tetno_max: number | null; kalorie: number | null;
  training_load: number | null; ef: number | null; dryf_proc: number | null; zones_sec: number[] | null; zones_opis: string;
  okrazenia: { nr: number; d: number; t: number; hr: number | null; hrMax?: number | null }[];
};

export type TydzienEksport = {
  zawodnik: string;
  od: string; do: string; od30: string;
  wygenerowano: string;
  dni: { data: string; dzien: string; dane: Record<string, any>; notatka: string | null; strefy: number[] | null }[];
  srTydz: Record<string, number | null>;
  sr30: Record<string, number | null>;
  strefyTydz: number[] | null; strefy30: number[] | null; strefySekTydz: number[];
  aktywnosci: AktywnoscEksport[];
  profil: Record<string, any>; profilPobrano: string | null;
  sklad: { data: string; dane: Record<string, any> }[];
};

const liczbaLubNull = (v: any): number | null => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const zaokr = (v: number | null, m = 0): number | null => (v === null ? null : Math.round(v * Math.pow(10, m)) / Math.pow(10, m));
const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const ddmmrrrr = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const godzinaWarszawa = (iso: string) => new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const czasNaTekst = (sek: number | null) => { if (sek === null) return '–'; const m = Math.round(sek / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const strefyDnia = (d: Record<string, any>): number[] | null => (Array.isArray(d?.zones_sec) && d.zones_sec.length >= 5 ? d.zones_sec.slice(0, 5).map((x: any) => Number(x) || 0) : null);

// Tygodnie do wyboru: bieżący (jeszcze trwa) i 8 poprzednich pełnych
export function tygodnieDoWyboru(teraz: Date = new Date()): { od: string; do: string; opis: string }[] {
  const dzis = dzisWarszawa(teraz);
  const dzien = new Date(Date.UTC(+dzis.slice(0, 4), +dzis.slice(5, 7) - 1, +dzis.slice(8, 10))).getUTCDay();
  const biezacyOd = dodajDni(dzis, -dzien);
  const wynik: { od: string; do: string; opis: string }[] = [];
  for (let i = 0; i < 9; i++) {
    const od = dodajDni(biezacyOd, -7 * i);
    const doD = dodajDni(od, 6);
    // w sobotę bieżący tydzień jest już pełny
    wynik.push({ od, do: doD, opis: `${ddmm(od)} – ${ddmmrrrr(doD)}${doD > dzis ? ' (bieżący, jeszcze trwa)' : ''}` });
  }
  return wynik;
}

export async function pobierzTydzien(supabase: SupabaseClient, klientId: number, zawodnik: string, od: string, doD: string): Promise<TydzienEksport> {
  const od30 = dodajDni(doD, -29);
  const [d, s, a, p, sk] = await Promise.all([
    supabase.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).gte('data', od30).lte('data', doD).order('data'),
    supabase.from('hyrox_samopoczucie').select('data, doms, rpe, notatka').eq('klient_id', klientId).gte('data', od30).lte('data', doD),
    supabase.from('hyrox_aktywnosci').select('zrodlo_id, start_at, typ, nazwa, czas_s, dystans_m, tetno_sr, tetno_max, kalorie, odcinki, dane')
      .eq('klient_id', klientId).gte('start_at', `${dodajDni(od, -1)}T00:00:00Z`).lte('start_at', `${dodajDni(doD, 1)}T23:59:59Z`).order('start_at'),
    supabase.from('hyrox_profil').select('dane, pobrano_at').eq('klient_id', klientId).maybeSingle(),
    supabase.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId)
      .gte('data', dodajDni(od, -90)).lte('data', doD).not('dane->sklad_waga_kg', 'is', null).order('data', { ascending: false }),
  ]);
  const blad = d.error || s.error || a.error || p.error || sk.error;
  if (blad) throw new Error(blad.message);

  const dzienne = (d.data as DzienHyrox[]) || [];
  const samop = (s.data as SamopoczucieHyrox[]) || [];
  const polaczone = polaczDni(dzienne, samop);
  const tydz = { od, do: doD };
  const okres30 = { od: od30, do: doD };

  const dni = dniOkresu(od, doD).map((data, i) => {
    const dz = polaczone.find(x => x.data === data);
    return {
      data, dzien: DNI_TYG[i] || '',
      dane: dz?.dane || {},
      notatka: samop.find(x => x.data === data)?.notatka || null,
      strefy: strefyDnia(dzienne.find(x => x.data === data)?.dane || {}),
    };
  });
  const strefySekTydz = [0, 0, 0, 0, 0];
  for (const x of dni) if (x.strefy) x.strefy.forEach((v, i) => { strefySekTydz[i] += v; });

  const aktywnosci: AktywnoscEksport[] = ((a.data as any[]) || [])
    .map(r => ({ r, data: r.start_at ? dzisWarszawa(new Date(r.start_at)) : '' }))
    .filter(x => x.data >= od && x.data <= doD)
    .map(({ r, data }) => {
      const dn = r.dane || {};
      const zr = dn.zones_zrodlo === 'tetno' ? 'z pełnego zapisu tętna' : dn.zones_zrodlo === 'okrazenia' || dn.zones_przyblizone ? 'przybliżone (z okrążeń)' : '';
      return {
        data, godzina: r.start_at ? godzinaWarszawa(r.start_at) : '', nazwa: r.nazwa || r.typ || 'Trening', typ: r.typ || '',
        czas_s: liczbaLubNull(r.czas_s), dystans_m: liczbaLubNull(r.dystans_m), tetno_sr: liczbaLubNull(r.tetno_sr), tetno_max: liczbaLubNull(r.tetno_max),
        kalorie: liczbaLubNull(r.kalorie), training_load: liczbaLubNull(dn.training_load), ef: liczbaLubNull(dn.ef), dryf_proc: liczbaLubNull(dn.dryf_proc),
        zones_sec: Array.isArray(dn.zones_sec) && dn.zones_sec.length >= 5 ? dn.zones_sec.slice(0, 5).map((x: any) => Number(x) || 0) : null,
        zones_opis: zr,
        okrazenia: Array.isArray(r.odcinki) ? r.odcinki.filter((o: any) => o && typeof o === 'object') : [],
      };
    });

  const pomiary = pomiarySkladu((sk.data as DzienHyrox[]) || []);
  const wTygodniu = pomiary.filter(x => x.data >= od);
  const przed = pomiary.find(x => x.data < od);
  const sklad = [...wTygodniu, ...(przed ? [przed] : [])];

  return {
    zawodnik, od, do: doD, od30,
    wygenerowano: new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' }).format(new Date()),
    dni,
    srTydz: sredniaPol(wOkresie(polaczone, tydz)),
    sr30: sredniaPol(wOkresie(polaczone, okres30)),
    strefyTydz: procentStref(wOkresie(dzienne, tydz)),
    strefy30: procentStref(wOkresie(dzienne, okres30)),
    strefySekTydz,
    aktywnosci,
    profil: (p.data as any)?.dane || {},
    profilPobrano: (p.data as any)?.pobrano_at || null,
    sklad,
  };
}

// ---------- wspólne wyliczenia ----------
function zmianaProc(t: number | null, m: number | null): number | null {
  if (t === null || m === null || m === 0) return null;
  return Math.round(((t - m) / Math.abs(m)) * 100);
}

function podsumowanieTreningow(t: TydzienEksport) {
  const akt = t.aktywnosci;
  const suma = (f: (x: AktywnoscEksport) => number | null) => akt.reduce((s, x) => s + (f(x) || 0), 0);
  return {
    liczba: akt.length,
    czas: suma(x => x.czas_s),
    dystans: suma(x => x.dystans_m) / 1000,
    kalorie: suma(x => x.kalorie),
    load: suma(x => x.training_load),
  };
}

function wartoscDoTekstu(k: Kolumna, v: number | null): string {
  if (v === null) return '–';
  if (k.czas) return czasNaTekst(v);
  return String(zaokr(v, k.m ?? 0)).replace('.', ',');
}

function tempoLubPredkosc(x: AktywnoscEksport): string {
  if (!x.czas_s || !x.dystans_m || x.dystans_m < 50) return '';
  if (/run|walk|hik|treadmill/i.test(x.typ)) {
    const s = x.czas_s / (x.dystans_m / 1000);
    return `${Math.floor(s / 60)}:${String(Math.min(59, Math.round(s % 60))).padStart(2, '0')} /km`;
  }
  return `${String((x.dystans_m / 1000 / (x.czas_s / 3600)).toFixed(1)).replace('.', ',')} km/h`;
}

const MODEL: { klucz: string; nazwa: string; m?: number }[] = [
  { klucz: 'ctl_42d', nazwa: 'CTL (forma 42 dni)' },
  { klucz: 'atl_7d', nazwa: 'ATL (zmęczenie 7 dni)' },
  { klucz: 'tsb_form', nazwa: 'TSB (świeżość)' },
  { klucz: 'vo2max_running', nazwa: 'VO2max (bieg)', m: 1 },
  { klucz: 'endurance_score', nazwa: 'Endurance Score' },
  { klucz: 'lthr_bpm', nazwa: 'LTHR (bpm)' },
  { klucz: 'hr_max', nazwa: 'HRmax (bpm)' },
  { klucz: 'avg_running_economy', nazwa: 'EF – ekonomia biegu', m: 3 },
  { klucz: 'avg_cardiac_drift_pct', nazwa: 'Dryf tętna (%)', m: 1 },
];

function nazwaPliku(t: TydzienEksport, rozszerzenie: string) {
  const czysta = t.zawodnik.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `HYROX_${czysta || 'zawodnik'}_${t.od}_${t.do}.${rozszerzenie}`;
}

// ---------- EXCEL ----------
export function eksportExcel(t: TydzienEksport): { nazwa: string; bajty: Uint8Array } {
  const N = (s: string): Komorka => ({ v: s, s: 'naglowek' });
  const B = (s: string): Komorka => ({ v: s, s: 'pogrubiony' });
  const czasExcel = (sek: number | null): Komorka => (sek === null ? null : { v: sek / 86400, s: 'czas' });
  const wart = (k: Kolumna, v: number | null): Komorka => (k.czas ? czasExcel(v) : zaokr(v, k.m ?? 0));
  const pod = podsumowanieTreningow(t);

  // 1. Podsumowanie
  const p: Komorka[][] = [
    [{ v: `HYROX – plik z tygodnia: ${t.zawodnik}`, s: 'tytul' }],
    [`Tydzień: ${ddmmrrrr(t.od)} (niedziela) – ${ddmmrrrr(t.do)} (sobota)`],
    [`Średnia 30 dni: ${ddmmrrrr(t.od30)} – ${ddmmrrrr(t.do)}`],
    [`Wygenerowano: ${t.wygenerowano}`],
    [],
    [N('Treningi w tygodniu'), N('Wartość')],
    ['Liczba treningów', pod.liczba],
    ['Łączny czas (h:mm)', czasExcel(pod.czas)],
    ['Łączny dystans (km)', zaokr(pod.dystans, 2)],
    ['Kalorie z treningów (kcal)', Math.round(pod.kalorie)],
    ['Obciążenie treningowe (suma Training Load)', Math.round(pod.load)],
    [],
    [N('Wskaźnik dzienny'), N('Średnia tygodnia'), N('Średnia 30 dni'), N('Zmiana tydzień vs 30 dni (%)')],
    ...KOLUMNY_DNI.map(k => [k.nazwa, wart(k, t.srTydz[k.klucz] ?? null), wart(k, t.sr30[k.klucz] ?? null), zmianaProc(t.srTydz[k.klucz] ?? null, t.sr30[k.klucz] ?? null)] as Komorka[]),
    [],
    [N('Strefy tętna (% czasu)'), N('Z1'), N('Z2'), N('Z3'), N('Z4'), N('Z5')],
    ['Tydzień', ...(t.strefyTydz || [null, null, null, null, null])],
    ['30 dni', ...(t.strefy30 || [null, null, null, null, null])],
    ['Tydzień – czas (h:mm)', ...t.strefySekTydz.map(s => czasExcel(s))],
    [],
    [N(`Model obciążeń (stan z ostatniego pobrania${t.profilPobrano ? `: ${dzisWarszawa(new Date(t.profilPobrano))}` : ''})`), N('Wartość'), N('Uwagi')],
    ...MODEL.map(m => [m.nazwa, zaokr(liczbaLubNull(t.profil[m.klucz]), m.m ?? 0),
      m.klucz === 'lthr_bpm' ? ZRODLA_PROGOW[t.profil?.progi_zrodlo?.lthr] || '' : m.klucz === 'hr_max' ? ZRODLA_PROGOW[t.profil?.progi_zrodlo?.hr_max] || '' : ''] as Komorka[]),
  ];
  if (Array.isArray(t.profil.strefy_granice) && t.profil.strefy_granice.length >= 5) {
    p.push(['Strefy z zegarka – dolne granice (bpm)', `Z1 ${t.profil.strefy_granice[0]}, Z2 ${t.profil.strefy_granice[1]}, Z3 ${t.profil.strefy_granice[2]}, Z4 ${t.profil.strefy_granice[3]}, Z5 ${t.profil.strefy_granice[4]}`]);
  }

  // 2. Dni
  const dniW: Komorka[][] = [
    [N('Data'), N('Dzień'), ...KOLUMNY_DNI.map(k => N(k.nazwa)), N('Z1 (min)'), N('Z2 (min)'), N('Z3 (min)'), N('Z4 (min)'), N('Z5 (min)'), N('Notatka zawodnika')],
    ...t.dni.map(x => [x.data, x.dzien, ...KOLUMNY_DNI.map(k => wart(k, liczbaLubNull(x.dane[k.klucz]))),
      ...(x.strefy ? x.strefy.map(s => Math.round(s / 60)) : [null, null, null, null, null]), x.notatka] as Komorka[]),
    [B('Średnia tygodnia'), '', ...KOLUMNY_DNI.map(k => wart(k, t.srTydz[k.klucz] ?? null))],
    [B('Średnia 30 dni'), '', ...KOLUMNY_DNI.map(k => wart(k, t.sr30[k.klucz] ?? null))],
  ];

  // 3. Treningi
  const tr: Komorka[][] = [
    [N('Data'), N('Godzina'), N('Trening'), N('Rodzaj'), N('Czas (h:mm)'), N('Dystans (km)'), N('Tempo / prędkość'), N('Tętno śr.'), N('Tętno max'),
      N('kcal'), N('Training Load'), N('EF'), N('Dryf tętna (%)'), N('Z1 (min)'), N('Z2 (min)'), N('Z3 (min)'), N('Z4 (min)'), N('Z5 (min)'), N('Strefy liczone')],
    ...t.aktywnosci.map(x => [x.data, x.godzina, x.nazwa, x.typ, czasExcel(x.czas_s), x.dystans_m ? zaokr(x.dystans_m / 1000, 2) : null, tempoLubPredkosc(x),
      x.tetno_sr, x.tetno_max, x.kalorie, zaokr(x.training_load, 0), zaokr(x.ef, 3), zaokr(x.dryf_proc, 1),
      ...(x.zones_sec ? x.zones_sec.map(s => zaokr(s / 60, 1)) : [null, null, null, null, null]), x.zones_opis] as Komorka[]),
  ];
  if (!t.aktywnosci.length) tr.push(['Brak treningów w tym tygodniu']);

  // 4. Okrążenia
  const ok: Komorka[][] = [[N('Data'), N('Trening'), N('Okrążenie'), N('Dystans (m)'), N('Czas'), N('Tempo / prędkość'), N('Tętno śr.'), N('Tętno max')]];
  for (const x of t.aktywnosci) for (const o of x.okrazenia) {
    ok.push([x.data, x.nazwa, o.nr, o.d || null, formatCzasu(o.t || null), tempoLubPredkosc({ ...x, czas_s: o.t, dystans_m: o.d }), o.hr, o.hrMax ?? null]);
  }
  if (ok.length === 1) ok.push(['Brak zapisanych okrążeń w tym tygodniu']);

  // 5. Skład ciała
  const polaSkl = POLA_SKLADU.filter(pole => t.sklad.some(x => typeof x.dane[pole.klucz] === 'number'));
  const skl: Komorka[][] = [[N('Data'), ...polaSkl.map(pole => N(`${pole.nazwa}${pole.jedn ? ` (${pole.jedn})` : ''}`)), N('Uwagi')],
    ...t.sklad.map(x => [x.data, ...polaSkl.map(pole => zaokr(liczbaLubNull(x.dane[pole.klucz]), pole.m)), x.data < t.od ? 'ostatni pomiar przed tym tygodniem' : ''] as Komorka[])];
  if (!t.sklad.length) skl.push(['Brak pomiarów wagi (Garmin Index albo wpis w Garmin Connect)']);

  const arkusze: Arkusz[] = [
    { nazwa: 'Podsumowanie', wiersze: p, szerokosci: [44, 18, 18, 26, 10, 10] },
    { nazwa: 'Dni', wiersze: dniW, szerokosci: [12, 13, ...KOLUMNY_DNI.map(() => 13), 9, 9, 9, 9, 9, 40], zamrozWierszy: 1 },
    { nazwa: 'Treningi', wiersze: tr, szerokosci: [12, 8, 30, 20, 10, 11, 14, 9, 9, 8, 12, 8, 12, 8, 8, 8, 8, 8, 24], zamrozWierszy: 1 },
    { nazwa: 'Okrążenia', wiersze: ok, szerokosci: [12, 30, 10, 12, 10, 16, 10, 10], zamrozWierszy: 1 },
    { nazwa: 'Skład ciała', wiersze: skl, szerokosci: [12, ...polaSkl.map(() => 16), 34], zamrozWierszy: 1 },
  ];
  return { nazwa: nazwaPliku(t, 'xlsx'), bajty: skoroszyt(arkusze) };
}

// ---------- PDF ----------
export async function eksportPdf(t: TydzienEksport): Promise<{ nazwa: string; blob: Blob }> {
  const modPdf: any = await import('pdfmake/build/pdfmake');
  const modFonty: any = await import('pdfmake/build/vfs_fonts');
  const pdfMake = modPdf.default || modPdf;
  const vfs = modFonty.default || modFonty;
  if (typeof pdfMake.addVirtualFileSystem === 'function') pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;

  const pod = podsumowanieTreningow(t);
  const H = (s: string) => ({ text: s, style: 'naglowek' });
  const tabela = (szer: any[], wiersze: any[][]) => ({
    table: { headerRows: 1, widths: szer, body: wiersze },
    layout: { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => '#CBD5E1', vLineColor: () => '#CBD5E1', fillColor: (r: number) => (r === 0 ? '#DBEAFE' : null), paddingTop: () => 2, paddingBottom: () => 2 },
    margin: [0, 0, 0, 10],
  });
  const strefyTxt = (v: number[] | null) => (v ? v.map(x => `${String(x).replace('.', ',')}%`) : ['–', '–', '–', '–', '–']);

  const content: any[] = [
    { text: `HYROX – plik z tygodnia: ${t.zawodnik}`, style: 'tytul' },
    { text: `Tydzień ${ddmmrrrr(t.od)} (niedziela) – ${ddmmrrrr(t.do)} (sobota) • średnia 30 dni: ${ddmmrrrr(t.od30)} – ${ddmmrrrr(t.do)} • wygenerowano ${t.wygenerowano}`, style: 'pod', margin: [0, 0, 0, 8] },
    { text: 'Treningi w tygodniu', style: 'sekcja' },
    tabela(['*', '*', '*', '*', '*'], [
      [H('Liczba treningów'), H('Łączny czas'), H('Dystans'), H('Kalorie'), H('Training Load (suma)')],
      [String(pod.liczba), czasNaTekst(pod.czas), `${String(zaokr(pod.dystans, 1)).replace('.', ',')} km`, `${Math.round(pod.kalorie)} kcal`, String(Math.round(pod.load))],
    ]),
    tabela([110, ...t.dni.map(() => '*'), 52, 52], [
      [H('Wskaźnik'), ...t.dni.map(x => H(`${x.dzien.slice(0, 3)}. ${ddmm(x.data)}`)), H('Śr. tydz.'), H('Śr. 30 dni')],
      ...KOLUMNY_DNI.map(k => [k.nazwa, ...t.dni.map(x => wartoscDoTekstu(k, liczbaLubNull(x.dane[k.klucz]))),
        { text: wartoscDoTekstu(k, t.srTydz[k.klucz] ?? null), bold: true }, wartoscDoTekstu(k, t.sr30[k.klucz] ?? null)]),
      ['Strefy Z1–Z5 (min)', ...t.dni.map(x => (x.strefy ? x.strefy.map(s => Math.round(s / 60)).join('/') : '–')), '', ''],
    ]),
  ];
  const notatki = t.dni.filter(x => x.notatka);
  if (notatki.length) {
    content.push({ text: 'Notatki zawodnika (DOMS / RPE)', style: 'sekcja', pageBreak: 'before' },
      tabela([70, '*'], [[H('Dzień'), H('Notatka')], ...notatki.map(x => [`${x.dzien} ${ddmm(x.data)}`, x.notatka || ''])]));
  }
  content.push({ text: 'Strefy tętna (% czasu)', style: 'sekcja', ...(notatki.length ? {} : { pageBreak: 'before' }) },
    tabela([110, '*', '*', '*', '*', '*'], [
      [H('Okres'), H('Z1'), H('Z2'), H('Z3'), H('Z4'), H('Z5')],
      ['Tydzień', ...strefyTxt(t.strefyTydz)],
      ['30 dni', ...strefyTxt(t.strefy30)],
      ['Tydzień – czas', ...t.strefySekTydz.map(s => czasNaTekst(s))],
    ]));
  content.push({ text: 'Treningi', style: 'sekcja' },
    t.aktywnosci.length
      ? tabela([52, 30, '*', 40, 44, 58, 50, 28, 40, 26, 92], [
        [H('Data'), H('Godz.'), H('Trening'), H('Czas'), H('Dystans'), H('Tempo / prędk.'), H('Tętno śr./max'), H('kcal'), H('Load'), H('EF'), H('Strefy Z1–Z5 (min)')],
        ...t.aktywnosci.map(x => [ddmm(x.data), x.godzina, x.nazwa, formatCzasu(x.czas_s), x.dystans_m ? `${String((x.dystans_m / 1000).toFixed(2)).replace('.', ',')} km` : '–',
          tempoLubPredkosc(x) || '–', `${x.tetno_sr ?? '–'} / ${x.tetno_max ?? '–'}`, x.kalorie ?? '–', x.training_load !== null ? Math.round(x.training_load) : '–',
          x.ef !== null ? String(zaokr(x.ef, 3)).replace('.', ',') : '–', x.zones_sec ? x.zones_sec.map(s => Math.round(s / 60)).join(' / ') : '–']),
      ])
      : { text: 'Brak treningów w tym tygodniu.', style: 'pod', margin: [0, 0, 0, 10] });
  content.push({ text: `Model obciążeń i progi (stan z ostatniego pobrania${t.profilPobrano ? `: ${ddmmrrrr(dzisWarszawa(new Date(t.profilPobrano)))}` : ''})`, style: 'sekcja' },
    tabela(['*', 80, '*'], [
      [H('Wskaźnik'), H('Wartość'), H('Uwagi')],
      ...MODEL.map(m => {
        const v = zaokr(liczbaLubNull(t.profil[m.klucz]), m.m ?? 0);
        const uw = m.klucz === 'lthr_bpm' ? ZRODLA_PROGOW[t.profil?.progi_zrodlo?.lthr] || '' : m.klucz === 'hr_max' ? ZRODLA_PROGOW[t.profil?.progi_zrodlo?.hr_max] || '' : '';
        return [m.nazwa, v === null ? '–' : String(v).replace('.', ','), uw];
      }),
    ]));
  if (t.sklad.length) {
    const polaSkl = POLA_SKLADU.filter(pole => t.sklad.some(x => typeof x.dane[pole.klucz] === 'number'));
    content.push({ text: 'Waga i skład ciała', style: 'sekcja' },
      tabela([60, ...polaSkl.map(() => '*')], [
        [H('Data'), ...polaSkl.map(pole => H(`${pole.nazwa}${pole.jedn ? ` (${pole.jedn})` : ''}`))],
        ...t.sklad.map(x => [x.data < t.od ? `${ddmm(x.data)} (przed)` : ddmm(x.data), ...polaSkl.map(pole => {
          const v = zaokr(liczbaLubNull(x.dane[pole.klucz]), pole.m); return v === null ? '–' : String(v).replace('.', ',');
        })]),
      ]));
  }

  const doc = {
    pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [24, 24, 24, 28],
    defaultStyle: { font: 'Roboto', fontSize: 7.5 },
    styles: {
      tytul: { fontSize: 14, bold: true, color: '#0C4A6E' },
      pod: { fontSize: 8, color: '#475569' },
      sekcja: { fontSize: 10, bold: true, color: '#0C4A6E', margin: [0, 4, 0, 4] },
      naglowek: { bold: true, color: '#0F172A' },
    },
    footer: (str: number, ile: number) => ({ text: `Forma Marzeń • HYROX • ${t.zawodnik} • strona ${str} z ${ile}`, alignment: 'center', fontSize: 7, color: '#94A3B8' }),
    content,
  };
  const blob: Blob = await new Promise(res => pdfMake.createPdf(doc).getBlob((b: Blob) => res(b)));
  return { nazwa: nazwaPliku(t, 'pdf'), blob };
}
