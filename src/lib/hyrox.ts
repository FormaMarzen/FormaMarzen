/* eslint-disable @typescript-eslint/no-explicit-any -- dane z zegarka to dowolny JSON z bazy */
// HYROX – obliczenia do zakładki: tydzień niedziela–sobota, średnie (tydzień / 30 dni), strefy, aktywności.
// Nazwy pól w danych dziennych są takie same jak w aplikacji Hybrid Coach (pobieranie z Garmina – etap 2).

export type DzienHyrox = { data: string; dane: Record<string, any> };
export type SamopoczucieHyrox = { data: string; doms: number | null; rpe: number | null; notatka?: string | null };
export type AktywnoscHyrox = {
  id?: number;
  zrodlo_id: string;
  start_at: string | null;
  typ: string | null;
  nazwa: string | null;
  czas_s: number | null;
  dystans_m: number | null;
  tetno_sr: number | null;
  tetno_max: number | null;
  kalorie: number | null;
  odcinki?: any;
  dane?: any;
};

// ---------- daty (strefa Europe/Warsaw) ----------
export function dzisWarszawa(teraz: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(teraz);
}

export function dodajDni(dataStr: string, dni: number): string {
  const d = new Date(Date.UTC(+dataStr.slice(0, 4), +dataStr.slice(5, 7) - 1, +dataStr.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + dni);
  return d.toISOString().slice(0, 10);
}

function dzienTygodnia(dataStr: string): number {
  // 0 = niedziela … 6 = sobota
  return new Date(Date.UTC(+dataStr.slice(0, 4), +dataStr.slice(5, 7) - 1, +dataStr.slice(8, 10))).getUTCDay();
}

// Ostatni pełny tydzień niedziela–sobota: kończy się w najbliższą sobotę ≤ dziś (w sobotę – dziś).
export function ostatniTydzien(teraz: Date = new Date()): { od: string; do: string } {
  const dzis = dzisWarszawa(teraz);
  const doSoboty = (dzienTygodnia(dzis) + 1) % 7; // sobota → 0, niedziela → 1, …
  const koniec = dodajDni(dzis, -doSoboty);
  return { od: dodajDni(koniec, -6), do: koniec };
}

// Najbliższy tydzień planu (niedziela–sobota): w niedzielę – bieżący, w pozostałe dni – od najbliższej niedzieli
export function najblizszyTydzien(teraz: Date = new Date()): { od: string; do: string } {
  const dzis = dzisWarszawa(teraz);
  let od = dodajDni(ostatniTydzien(teraz).do, 1);
  if (od < dzis) od = dodajDni(od, 7);
  return { od, do: dodajDni(od, 6) };
}

export function ostatnie30Dni(teraz: Date = new Date()): { od: string; do: string } {
  const { do: koniec } = ostatniTydzien(teraz);
  return { od: dodajDni(koniec, -29), do: koniec };
}

export function dniOkresu(od: string, doD: string): string[] {
  const wynik: string[] = [];
  for (let d = od; d <= doD; d = dodajDni(d, 1)) wynik.push(d);
  return wynik;
}

// ---------- wskaźniki dzienne ----------
export type Wskaznik = {
  klucz: string;
  nazwa: string;
  jednostka?: string;
  format?: (v: number) => string;
  lepiejWyzej?: boolean; // do strzałki: czy wzrost jest dobry
  podpis?: (sr: Record<string, number | null>) => string | null; // dodatkowa linia na karcie
};

export function formatGodzMin(sekundy: number): string {
  const min = Math.round(sekundy / 60);
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

const zaokr = (v: number, m = 0) => {
  const p = Math.pow(10, m);
  return String(Math.round(v * p) / p).replace('.', ',');
};

// Pola, z których liczymy średnie (wszystkie liczbowe pola dzienne)
export const POLA_SREDNICH = [
  'hrv_last_night_avg', 'hrv_5min_high', 'sleep_score', 'sleep_total_sec', 'sleep_deep_sec', 'sleep_rem_sec',
  'sleep_awakenings', 'resting_hr', 'avg_overnight_hr', 'skin_temp_deviation_c', 'body_battery_high',
  'body_battery_low', 'body_battery_charged', 'body_battery_drained', 'total_calories_cpm', 'bmr_kcal',
  'active_calories', 'training_readiness', 'recovery_time_hours', 'stress_avg', 'stress_max', 'rest_stress_sec',
  'acute_load', 'chronic_load', 'doms', 'rpe', 'hrv_sdnn_apple',
];

export const WSKAZNIKI_DZIENNE: Wskaznik[] = [
  {
    klucz: 'hrv_last_night_avg', nazwa: 'HRV (noc)', jednostka: 'ms', lepiejWyzej: true,
    podpis: s => [
      s.hrv_5min_high != null ? `5-min max: ${zaokr(s.hrv_5min_high)} ms` : null,
      s.hrv_sdnn_apple != null ? `Apple (SDNN): ${zaokr(s.hrv_sdnn_apple)} ms` : null,
    ].filter(Boolean).join(' • ') || null,
  },
  {
    klucz: 'sleep_total_sec', nazwa: 'Sen', format: formatGodzMin, lepiejWyzej: true,
    podpis: s => [
      s.sleep_score != null ? `Wynik: ${zaokr(s.sleep_score)}` : null,
      s.sleep_deep_sec != null ? `Deep: ${formatGodzMin(s.sleep_deep_sec)}` : null,
      s.sleep_rem_sec != null ? `REM: ${formatGodzMin(s.sleep_rem_sec)}` : null,
      s.sleep_awakenings != null ? `Wybudz.: ${zaokr(s.sleep_awakenings, 1)}` : null,
    ].filter(Boolean).join(' • ') || null,
  },
  {
    klucz: 'resting_hr', nazwa: 'RHR (tętno spoczynkowe)', jednostka: 'bpm', lepiejWyzej: false,
    podpis: s => [
      s.avg_overnight_hr != null ? `Nocne: ${zaokr(s.avg_overnight_hr)} bpm` : null,
      s.skin_temp_deviation_c != null ? `Temp. skóry: ${s.skin_temp_deviation_c >= 0 ? '+' : ''}${zaokr(s.skin_temp_deviation_c, 1)}°C` : null,
    ].filter(Boolean).join(' • ') || null,
  },
  {
    klucz: 'body_battery_high', nazwa: 'Body Battery (max)', jednostka: '%', lepiejWyzej: true,
    podpis: s => [
      s.body_battery_charged != null ? `+${zaokr(s.body_battery_charged)} naładowane` : null,
      s.body_battery_drained != null ? `−${zaokr(s.body_battery_drained)} zużyte` : null,
    ].filter(Boolean).join(' / ') || null,
  },
  {
    klucz: 'total_calories_cpm', nazwa: 'Bilans kcal (CPM)', jednostka: 'kcal',
    podpis: s => [
      s.bmr_kcal != null ? `PPM (BMR): ${zaokr(s.bmr_kcal)} kcal` : null,
      s.active_calories != null ? `Aktywne: ${zaokr(s.active_calories)} kcal` : null,
    ].filter(Boolean).join(' • ') || null,
  },
  {
    klucz: 'training_readiness', nazwa: 'Gotowość', jednostka: '/ 100', lepiejWyzej: true,
    podpis: s => s.recovery_time_hours != null ? `Czas regeneracji: ${zaokr(s.recovery_time_hours, 1)} h` : null,
  },
  {
    klucz: 'stress_avg', nazwa: 'Stres dobowy', lepiejWyzej: false,
    podpis: s => [
      s.stress_max != null ? `max ${zaokr(s.stress_max)}` : null,
      s.rest_stress_sec != null ? `Odpoczynek: ${formatGodzMin(s.rest_stress_sec)}` : null,
    ].filter(Boolean).join(' • ') || null,
  },
  {
    klucz: 'acute_load', nazwa: 'Garmin Load (Acute / Chronic)',
    format: v => zaokr(v),
    podpis: s => s.chronic_load != null ? `Chronic: ${zaokr(s.chronic_load)}` : null,
  },
  {
    klucz: 'doms', nazwa: 'DOMS (zakwasy 1–10)', lepiejWyzej: false,
    format: v => zaokr(v, 1),
    podpis: s => s.rpe != null ? `RPE dnia: ${zaokr(s.rpe, 1)}` : null,
  },
];

export function sredniaPol(dni: { dane: Record<string, any> }[], pola = POLA_SREDNICH): Record<string, number | null> {
  const wynik: Record<string, number | null> = {};
  for (const pole of pola) {
    const wart = dni.map(d => d.dane?.[pole]).filter(v => v !== null && v !== undefined && v !== '' && !isNaN(Number(v))).map(Number);
    wynik[pole] = wart.length ? wart.reduce((a, b) => a + b, 0) / wart.length : null;
  }
  return wynik;
}

// Dane dzienne + DOMS/RPE złączone po dacie
export function polaczDni(dni: DzienHyrox[], samopoczucie: SamopoczucieHyrox[]): DzienHyrox[] {
  const mapa = new Map<string, DzienHyrox>();
  for (const d of dni) mapa.set(d.data, { data: d.data, dane: { ...(d.dane || {}) } });
  for (const s of samopoczucie) {
    const d = mapa.get(s.data) || { data: s.data, dane: {} };
    if (s.doms != null) d.dane.doms = s.doms;
    if (s.rpe != null) d.dane.rpe = s.rpe;
    mapa.set(s.data, d);
  }
  return [...mapa.values()].sort((a, b) => a.data.localeCompare(b.data));
}

export function wOkresie<T extends { data: string }>(lista: T[], okres: { od: string; do: string }): T[] {
  return lista.filter(x => x.data >= okres.od && x.data <= okres.do);
}

export function formatWartosci(w: Wskaznik, v: number | null): string {
  if (v === null || v === undefined || isNaN(v)) return '–';
  if (w.format) return w.format(v);
  return `${zaokr(v)}${w.jednostka ? ` ${w.jednostka}` : ''}`;
}

export function zmiana(w: Wskaznik, tydzien: number | null, miesiac: number | null): { tekst: string; kolor: 'dobry' | 'zly' | 'neutralny' } | null {
  if (tydzien === null || miesiac === null || miesiac === 0) return null;
  const proc = ((tydzien - miesiac) / Math.abs(miesiac)) * 100;
  if (Math.abs(proc) < 1) return { tekst: '≈ bez zmian', kolor: 'neutralny' };
  const strzalka = proc > 0 ? '⬆' : '⬇';
  const kolor = w.lepiejWyzej === undefined ? 'neutralny' : (proc > 0) === w.lepiejWyzej ? 'dobry' : 'zly';
  return { tekst: `${strzalka} ${proc > 0 ? '+' : ''}${Math.round(proc)}% vs 30 dni`, kolor };
}

// ---------- strefy tętna ----------
// Czas w strefach (sekundy) z danych dziennych -> procent udziału (suma 100%)
export function procentStref(dni: DzienHyrox[]): number[] | null {
  const suma = [0, 0, 0, 0, 0];
  let jest = false;
  for (const d of dni) {
    const z = d.dane?.zones_sec;
    if (Array.isArray(z) && z.length >= 5) {
      for (let i = 0; i < 5; i++) suma[i] += Number(z[i]) || 0;
      jest = true;
    }
  }
  const cal = suma.reduce((a, b) => a + b, 0);
  if (!jest || cal <= 0) return null;
  return suma.map(s => Math.round((s / cal) * 1000) / 10);
}

export function procentZSekund(sekundy: any): number[] | null {
  if (!Array.isArray(sekundy) || sekundy.length < 5) return null;
  const s = sekundy.slice(0, 5).map((x: any) => Number(x) || 0);
  const cal = s.reduce((a: number, b: number) => a + b, 0);
  if (cal <= 0) return null;
  return s.map((x: number) => Math.round((x / cal) * 1000) / 10);
}

// ---------- aktywności ----------
export function aktywnosci14Dni(lista: AktywnoscHyrox[], teraz: Date = new Date()): (AktywnoscHyrox & { data: string; ostatniTydzien: boolean })[] {
  const dzis = dzisWarszawa(teraz);
  const od = dodajDni(dzis, -13);
  const tydz = ostatniTydzien(teraz);
  return lista
    .map(a => ({ ...a, data: a.start_at ? dzisWarszawa(new Date(a.start_at)) : '' }))
    .filter(a => a.data && a.data >= od && a.data <= dzis)
    .sort((a, b) => String(b.start_at).localeCompare(String(a.start_at)))
    .map(a => ({ ...a, ostatniTydzien: a.data >= tydz.od && a.data <= tydz.do }));
}

export function tempoNaKm(czasS: number | null, dystansM: number | null): string {
  if (!czasS || !dystansM || dystansM < 50) return '–';
  const sNaKm = czasS / (dystansM / 1000);
  const m = Math.floor(sNaKm / 60);
  const s = Math.round(sNaKm % 60);
  return `${m}:${String(s === 60 ? 59 : s).padStart(2, '0')} /km`;
}

export function formatCzasu(czasS: number | null): string {
  if (!czasS) return '–';
  const h = Math.floor(czasS / 3600);
  const m = Math.floor((czasS % 3600) / 60);
  const s = Math.round(czasS % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

// ---------- skład ciała (waga Garmin Index / wpisy w Garmin Connect) ----------
export type PoleSkladu = { klucz: string; nazwa: string; jedn: string; m: number; lepiejWiecej?: boolean | null };
export const POLA_SKLADU: PoleSkladu[] = [
  { klucz: 'sklad_waga_kg', nazwa: 'Waga', jedn: 'kg', m: 1, lepiejWiecej: null },
  { klucz: 'sklad_tluszcz_proc', nazwa: 'Tkanka tłuszczowa', jedn: '%', m: 1, lepiejWiecej: false },
  { klucz: 'sklad_miesnie_kg', nazwa: 'Masa mięśni szkieletowych', jedn: 'kg', m: 1, lepiejWiecej: true },
  { klucz: 'sklad_woda_proc', nazwa: 'Woda w organizmie', jedn: '%', m: 1, lepiejWiecej: true },
  { klucz: 'sklad_kosci_kg', nazwa: 'Masa kostna', jedn: 'kg', m: 1, lepiejWiecej: null },
  { klucz: 'sklad_bmi', nazwa: 'BMI', jedn: '', m: 1, lepiejWiecej: null },
  { klucz: 'sklad_tluszcz_trzewny', nazwa: 'Tłuszcz trzewny', jedn: '', m: 0, lepiejWiecej: false },
  { klucz: 'sklad_wiek_metaboliczny', nazwa: 'Wiek metaboliczny', jedn: 'lat', m: 0, lepiejWiecej: false },
];
export const czyPoleSkladu = (k: string) => k.startsWith('sklad_');
// pomiary składu ciała (dni z wagą), od najnowszego
export function pomiarySkladu(dni: { data: string; dane: Record<string, any> }[]): { data: string; dane: Record<string, any> }[] {
  return dni.filter(d => typeof d.dane?.sklad_waga_kg === 'number').sort((a, b) => (a.data < b.data ? 1 : -1));
}
// zmiana względem pomiaru sprzed ok. 30 dni (najstarszy pomiar nie młodszy niż 30 dni, a gdy brak – najstarszy dostępny)
export function zmianaSkladu(pomiary: { data: string; dane: Record<string, any> }[], klucz: string): number | null {
  if (pomiary.length < 2) return null;
  const ost = pomiary[0];
  const granica = dodajDni(ost.data, -30);
  const porown = pomiary.find(p => p.data <= granica) || pomiary[pomiary.length - 1];
  const a = ost.dane?.[klucz], b = porown.dane?.[klucz];
  return typeof a === 'number' && typeof b === 'number' && porown !== ost ? Number((a - b).toFixed(1)) : null;
}

// skąd pochodzą progi tętna (HRmax / LTHR) zapisane w profilu
export const ZRODLA_PROGOW: Record<string, string> = {
  zegarek: 'z ustawień zegarka',
  reczne: 'ustawione ręcznie przez trenera',
  treningi: 'obliczone z treningów (zegarek nie podał wartości)',
  szacunek: 'szacunkowe',
};

// ---------- legenda (teksty jak w Hybrid Coach) ----------
export type PozycjaLegendy = { skrot: string; tytul: string; opis: string; norma: string };

export const LEGENDA_MODEL: PozycjaLegendy[] = [
  { skrot: 'CTL (42d)', tytul: 'Chronic Training Load — Przewlekła forma bazowa', opis: 'Suma obciążeń z ostatnich 6 tygodni (42 dni). Pokazuje, jak duży „silnik” wytrzymałościowy zbudowałeś.', norma: 'Im wyższy i stabilniejszy wzrost bez skoków >10%/tydzień, tym lepsza odporność w drugiej połowie HYROX.' },
  { skrot: 'ATL (7d)', tytul: 'Acute Training Load — Ostre zmęczenie (7 dni)', opis: 'Obciążenie treningowe z ostatniego tygodnia. Reaguje natychmiast na ciężkie symulacje i interwały.', norma: 'Powinno rosnąć w blokach budujących i wyraźnie spadać w tygodniu przedstartowym (Tapering).' },
  { skrot: 'TSB', tytul: 'Training Stress Balance — Bilans formy (CTL − ATL)', opis: 'Różnica między formą bazową a świeżym zmęczeniem. Określa aktualną świeżość startową.', norma: 'Trening: -10 do -30 • Dzień startu HYROX: +5 do +25 (pełna świeżość bez utraty formy).' },
  { skrot: 'VO2max / Endurance', tytul: 'Pułap tlenowy i Ocena Wytrzymałości', opis: 'Maksymalny pobór tlenu w biegu (ml/kg/min) oraz indeks wytrzymałości długodystansowej Garmin.', norma: 'Wyższe VO2max obniża koszt tlenowy biegów pomiędzy stacjami.' },
  { skrot: 'LTHR / HRmax', tytul: 'Próg mleczanowy i Tętno maksymalne', opis: 'Granica, powyżej której kwas mlekowy narasta szybciej, niż organizm zdąży go utylizować.', norma: 'Biegi 1–4 trzymaj poniżej LTHR; próg przekraczaj dopiero na biegach 7–8.' },
  { skrot: 'EF & Dryf tętna', tytul: 'Ekonomia biegu i Dryf sercowy', opis: 'EF = stosunek prędkości do tętna (im wyższy, tym szybciej biegniesz przy niższym pulsie). Dryf = wzrost tętna w 2. połowie biegu przy tym samym tempie.', norma: 'Dryf < 5% oznacza bardzo dobrą bazę tlenową; > 7% sugeruje potrzebę dłuższego biegania w Z2.' },
  { skrot: 'Strefy Z1–Z5', tytul: 'Rozkład intensywności treningowej', opis: 'Procentowy udział czasu spędzonego w 5 strefach tętna, liczony względem indywidualnych progów HRmax i LTHR.', norma: 'Optymalny podział hybrydowy: ok. 70–80% w Z1–Z2 (baza) i 20–30% w Z3–Z5 (progi i stacje).' },
];

export const LEGENDA_DZIENNA: PozycjaLegendy[] = [
  { skrot: 'HRV (Noc / 5m)', tytul: 'Zmienność rytmu zatokowego serca', opis: 'Najczulszy wskaźnik gotowości układu nerwowego (AUN). Średnia nocna oraz najwyższa 5-minutowa wartość z nocy.', norma: 'Status BALANCED (w widełkach 28-dniowych). Spadek o >15% poniżej normy wymusza lżejszy trening.' },
  { skrot: 'Sen (Deep / REM)', tytul: 'Architektura snu i wybudzenia', opis: 'Deep (sen głęboki) odpowiada za naprawę mięśni i wyrzut hormonu wzrostu; REM regeneruje układ nerwowy i koordynację.', norma: 'Minimum 7–8h łącznie, z czego >1h Deep i >1h 15m REM.' },
  { skrot: 'Temp. skóry w nocy', tytul: 'Odchylenie temperatury powierzchniowej', opis: 'Różnica temperatury ciała względem Twojej normy bazowej podczas snu.', norma: 'Odchylenie ≥ +0,4°C sygnalizuje ukryty stan zapalny, infekcję lub przegrzanie (np. po saunie).' },
  { skrot: 'RHR / Tętno nocne', tytul: 'Tętno spoczynkowe i średnie tętno podczas snu', opis: 'Podstawowe obciążenie układu krążenia w spoczynku.', norma: 'Skok RHR o ≥ +4 bpm względem normy 28-dniowej oznacza niepełną regenerację lub odwodnienie.' },
  { skrot: 'DOMS & RPE dnia', tytul: 'Subiektywna bolesność mięśniowa i obciążenie dnia', opis: 'Zegarek nie widzi lokalnych zakwasów (np. pleców i brzucha po drążku). Suwak DOMS (1–10) pozwala dobrać bezpieczne ćwiczenia.', norma: 'DOMS ≥ 7 wymaga odciążenia danej partii mięśniowej w kolejnej jednostce.' },
  { skrot: 'CPM & Body Battery', tytul: 'Całkowita Przemiana Materii i Energia', opis: 'CPM = suma spoczynkowego PPM (BMR) + kalorii aktywnych (punkt zero dla diety). Body Battery = poziom zasobów energetycznych (0–100).', norma: 'Poranne naładowanie Body Battery > 75% oznacza pełną gotowość do mocnego akcentu.' },
  { skrot: 'Recovery & Acute Load', tytul: 'Czas regeneracji i krótkoterminowe obciążenie', opis: 'Szacowany czas w godzinach do pełnej odbudowy tkankowej oraz aktualny ładunek zmęczenia z ostatnich dni.', norma: 'Gdy Recovery Time < 12h i Readiness > 65, organizm jest gotowy na kolejną jednostkę jakościową.' },
];
