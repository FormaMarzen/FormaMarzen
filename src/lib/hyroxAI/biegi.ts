/* eslint-disable @typescript-eslint/no-explicit-any -- dane z zegarka to dowolny JSON z bazy */
// Cel przygotowań „Bieg” – część raportu dla trenera AI i narzędzie historia_biegow.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { PROG_DLUGIEGO_BIEGU_M, tygodnieBiegowe, tempoTekst, czasTekst, type KilometrBiegu } from '@/lib/biegi';

const n = (v: any, m = 0) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? '–' : String(Math.round(Number(v) * 10 ** m) / 10 ** m));
const km = (m: any) => (Number(m) > 0 ? (Number(m) / 1000).toFixed(2) : '–');
const tempo = (czas: any, dyst: any) => (Number(czas) > 0 && Number(dyst) > 0 ? `${tempoTekst(Number(czas) / (Number(dyst) / 1000))} /km` : '–');

function dzisWarszawa(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function plusDni(s: string, d: number): string {
  const x = new Date(`${s}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10);
}

const POLA = 'zrodlo_id, start_at, data, typ, nazwa, dystans_m, czas_s, czas_ruchu_s, tetno_sr, tetno_max, przewyzszenie_plus, przewyzszenie_minus, zwolnienie, pogoda, szczegoly_v, '
  + 'kcal:dane->calories, pot:dane->waterEstimated, temp_min:dane->minTemperature, temp_max:dane->maxTemperature, vo2:dane->vO2MaxValue, '
  + 'te:dane->aerobicTrainingEffect, te_b:dane->anaerobicTrainingEffect, load:dane->activityTrainingLoad, kadencja:dane->averageRunningCadenceInStepsPerMinute';

function opisPogody(p: any, b: any): string {
  const cz: string[] = [];
  if (p?.temp_c != null) cz.push(`${n(p.temp_c, 1)}°C${p.odczuwalna_c != null ? ` (odcz. ${n(p.odczuwalna_c, 1)})` : ''}`);
  if (p?.wilgotnosc_proc != null) cz.push(`wilg. ${n(p.wilgotnosc_proc)}%`);
  if (p?.wiatr_kmh != null) cz.push(`wiatr ${n(p.wiatr_kmh)} km/h`);
  if (p?.opis) cz.push(String(p.opis));
  if (b?.temp_min != null || b?.temp_max != null) cz.push(`zegarek ${n(b.temp_min)}–${n(b.temp_max)}°C`);
  return cz.length ? cz.join(', ') : '–';
}
function opisZwolnienia(z: any): string {
  if (!z) return '–';
  const pol = z.pierwsza_polowa_s ? `połowy ${czasTekst(z.pierwsza_polowa_s)} / ${czasTekst(z.druga_polowa_s)}` : '';
  return `${z.od_km ? `od ${z.od_km}. km` : 'bez wyraźnego'}${z.spadek_konc_proc != null ? `, końcówka ${z.spadek_konc_proc > 0 ? '+' : ''}${z.spadek_konc_proc}%` : ''}${pol ? `, ${pol}` : ''}`;
}

export async function sekcjaBiegu(klientId: number): Promise<string[]> {
  const db = supabaseSerwer();
  const [{ data: zaw }, { data: biegiD }, { data: dlugieD }, { data: prof }, { data: st }, { data: cyk }] = await Promise.all([
    db.from('hyrox_zawodnicy').select('cel_przygotowan, cykl_zgoda').eq('klient_id', klientId).maybeSingle(),
    db.from('hyrox_biegi').select(POLA).eq('klient_id', klientId).gte('data', plusDni(dzisWarszawa(), -365)).order('start_at', { ascending: false }).limit(1000),
    db.from('hyrox_biegi').select(POLA).eq('klient_id', klientId).gte('dystans_m', PROG_DLUGIEGO_BIEGU_M).order('start_at', { ascending: false }).limit(300),
    db.from('hyrox_profil').select('dane').eq('klient_id', klientId).maybeSingle(),
    db.from('hyrox_garmin').select('biegi_historia_ok, biegi_gotowe, biegi_pobrano_at, biegi_blad').eq('klient_id', klientId).maybeSingle(),
    db.from('hyrox_cykl').select('dane, pobrano_at').eq('klient_id', klientId).maybeSingle(),
  ]);
  const cel = (zaw as any)?.cel_przygotowan || 'hyrox';
  const biegi = (biegiD as any[]) || [];
  const dlugie = (dlugieD as any[]) || [];
  if (cel !== 'bieg' && !biegi.length && !dlugie.length) return [];
  const dzis = dzisWarszawa();
  const pd: any = (prof as any)?.dane || {};
  const s: any = st || {};
  const linie: string[] = ['', `## 9. Bieg (cel przygotowań: ${cel === 'bieg' ? '**bieg**' : 'HYROX'})`];
  linie.push(`Historia biegów z Garmina: ${biegi.length} biegów z 12 miesięcy, ${dlugie.length} biegów od 20 km z całej historii zegarka. ${s.biegi_historia_ok ? 'Cała historia zegarka przejrzana' : 'Historia zegarka jeszcze się dociąga (co 5 minut)'}${s.biegi_gotowe ? '' : ', część kilometrów jeszcze się liczy'}${s.biegi_blad ? ` (ostatni błąd: ${s.biegi_blad})` : ''}.`);

  // rekordy, VO2max, Hill Score
  const rek: any[] = Array.isArray(pd.rekordy) ? pd.rekordy : [];
  if (rek.length) linie.push(`Rekordy życiowe (Garmin): ${rek.map(r => `${r.nazwa} ${r.jedn === 'm' ? `${km(r.wartosc)} km` : czasTekst(r.wartosc)}${r.data ? ` (${r.data})` : ''}`).join(' • ')}`);
  else linie.push('Rekordy życiowe (Garmin): brak danych.');
  linie.push(`VO2max: ${n(pd.vo2max_running, 1)}${pd.vo2max_data ? ` (${pd.vo2max_data}${pd.vo2max_zrodlo === 'bieg' ? ', z ostatniego biegu' : ''})` : ''} • Hill Score: ${n(pd.hill_score)}${pd.hill_score_sila != null ? ` (siła ${n(pd.hill_score_sila)}, wytrzymałość ${n(pd.hill_score_wytrzymalosc)})` : ''}${pd.hill_score_data ? `, ${pd.hill_score_data}` : ''}`);
  // VO2max z biegów – ostatnia wartość w miesiącu
  const vo2m = new Map<string, number>();
  for (const b of [...biegi].reverse()) if (Number(b.vo2) > 0 && b.data) vo2m.set(String(b.data).slice(0, 7), Number(b.vo2));
  if (vo2m.size) linie.push(`VO2max z biegów (ostatnia wartość w miesiącu): ${[...vo2m.entries()].sort().map(([m, v]) => `${m} ${n(v, 1)}`).join(' • ')}`);
  const hist: any[] = Array.isArray(pd.prognozy_historia) ? pd.prognozy_historia : [];
  if (hist.length) {
    const co = Math.max(1, Math.ceil(hist.length / 26));
    linie.push('', 'Historia prognoz czasów (Garmin, co ' + (co === 1 ? 'tydzień' : `${co} tygodnie`) + '):', '| Data | 5 km | 10 km | Półmaraton | Maraton |', '|---|---|---|---|---|');
    for (let i = hist.length - 1; i >= 0; i -= co) { const h = hist[i]; linie.push(`| ${h.data} | ${czasTekst(h.k5)} | ${czasTekst(h.k10)} | ${czasTekst(h.hm)} | ${czasTekst(h.m)} |`); }
  }

  // tygodnie (6 miesięcy) i miesiące (12 miesięcy)
  const tyg = tygodnieBiegowe(biegi, plusDni(dzis, -182), dzis);
  linie.push('', '### Tygodnie biegowe – ostatnie 6 miesięcy (nd–sb)', '| Tydzień od | Biegi | km | Czas | Przewyższenie + (m) | Najdłuższy (km) |', '|---|---|---|---|---|---|');
  for (const t of tyg) linie.push(`| ${t.od} | ${t.biegi} | ${t.km} | ${czasTekst(t.czas_s)} | ${t.plus} | ${t.najdluzszy_km || '–'} |`);
  const mies = new Map<string, { b: number; km: number; t: number; plus: number; max: number }>();
  for (const b of biegi) {
    if (!b.data) continue;
    const k = String(b.data).slice(0, 7);
    const w = mies.get(k) || { b: 0, km: 0, t: 0, plus: 0, max: 0 };
    const d = Number(b.dystans_m || 0) / 1000;
    w.b++; w.km += d; w.t += Number(b.czas_s || 0); w.plus += Number(b.przewyzszenie_plus || 0); w.max = Math.max(w.max, d);
    mies.set(k, w);
  }
  if (mies.size) {
    linie.push('', '### Miesiące – ostatnie 12 miesięcy', '| Miesiąc | Biegi | km | Czas | Przewyższenie + (m) | Najdłuższy (km) |', '|---|---|---|---|---|---|');
    for (const [k, w] of [...mies.entries()].sort().reverse()) linie.push(`| ${k} | ${w.b} | ${w.km.toFixed(1)} | ${czasTekst(w.t)} | ${Math.round(w.plus)} | ${w.max.toFixed(1)} |`);
  }

  // długie biegi – cała historia
  linie.push('', '### Długie biegi (od 20 km) – cała historia zegarka',
    'Zwolnienie = szacunek: pierwszy km, od którego 3 km z rzędu są ≥10% wolniejsze od mediany pierwszej 1/3 biegu (tempo skorygowane o podbiegi: 1 m w górę ≈ 6 m po płaskim); „końcówka” = różnica tempa ostatniej 1/3 względem pierwszej. Pot = szacowana utrata płynów z Garmina. Kilometry: narzędzie `historia_biegow` z ID; wykresy i zapis tętna: `szczegoly_treningu` z ID.',
    '| ID | Data | Nazwa | Typ | km | Czas | Tempo | Przewyższenie +/− | Tętno śr/max | Kadencja | TE tl/beztl | Load | kcal | Pot (ml) | Pogoda | VO2max | Zwolnienie |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const b of dlugie) {
    linie.push(`| ${b.zrodlo_id} | ${b.data || '–'} | ${b.nazwa || ''} | ${b.typ || ''} | ${km(b.dystans_m)} | ${czasTekst(b.czas_s)} | ${tempo(b.czas_s, b.dystans_m)} | ${n(b.przewyzszenie_plus)}/${n(b.przewyzszenie_minus)} | ${n(b.tetno_sr)}/${n(b.tetno_max)} | ${n(b.kadencja)} | ${n(b.te, 1)}/${n(b.te_b, 1)} | ${n(b.load)} | ${n(b.kcal)} | ${n(b.pot)} | ${opisPogody(b.pogoda, b)} | ${n(b.vo2, 1)} | ${b.szczegoly_v ? opisZwolnienia(b.zwolnienie) : 'liczy się…'} |`);
  }
  if (!dlugie.length) linie.push('| – | – | brak biegów od 20 km (albo historia jeszcze się dociąga) | | | | | | | | | | | | | | |');

  // cykl – tylko za zgodą
  if ((zaw as any)?.cykl_zgoda) {
    const c: any = (cyk as any)?.dane;
    linie.push('', '### Cykl (Garmin Connect, za zgodą zawodniczki)');
    if (c) {
      const zwiezle = (v: any, max: number) => { const t = JSON.stringify(v ?? null); return t.length > max ? `${t.slice(0, max)}…` : t; };
      linie.push(`Pobrano: ${new Date((cyk as any).pobrano_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}. Dane w formacie Garmina (JSON):`,
        `- dzisiaj: ${zwiezle(c.dzis, 2500)}`, `- kalendarz (180 dni wstecz, 45 dni naprzód): ${zwiezle(c.kalendarz, 6000)}`);
    } else linie.push('Zgoda jest, dane cyklu jeszcze nie pobrane (albo Garmin Connect ich nie ma).');
  }
  return linie;
}

// Narzędzie trenera AI: jeden bieg z kilometrami albo lista biegów z filtrami
export async function historiaBiegow(klientId: number, arg: Record<string, unknown>): Promise<string> {
  const db = supabaseSerwer();
  const id = String(arg?.id || '').trim();
  if (id) {
    const { data: b } = await db.from('hyrox_biegi').select('*').eq('klient_id', klientId).eq('zrodlo_id', id).maybeSingle();
    if (!b) return `Nie znaleziono biegu o ID ${id} w historii biegów.`;
    const x: any = b;
    const linie = [
      `# ${x.nazwa || 'Bieg'} – ${x.data || ''} (ID ${x.zrodlo_id})`,
      `Typ: ${x.typ || '–'} • ${km(x.dystans_m)} km • czas ${czasTekst(x.czas_s)}${x.czas_ruchu_s ? ` (w ruchu ${czasTekst(x.czas_ruchu_s)})` : ''} • tempo ${tempo(x.czas_s, x.dystans_m)} • przewyższenie +${n(x.przewyzszenie_plus)} / −${n(x.przewyzszenie_minus)} m • tętno ${n(x.tetno_sr)}/${n(x.tetno_max)}`,
      `Pogoda: ${opisPogody(x.pogoda, { temp_min: x.dane?.minTemperature, temp_max: x.dane?.maxTemperature })} • Pot (szacunek Garmina): ${n(x.dane?.waterEstimated)} ml • kcal ${n(x.dane?.calories)}`,
      `Zwolnienie (szacunek): ${opisZwolnienia(x.zwolnienie)}${x.zwolnienie?.tempo_ref_s_km ? ` • tempo odniesienia (mediana 1/3) ${tempoTekst(x.zwolnienie.tempo_ref_s_km)} /km` : ''}${x.zwolnienie?.tetno_przed ? ` • tętno przed/po zwolnieniu ${x.zwolnienie.tetno_przed}/${x.zwolnienie.tetno_po}` : ''}`,
    ];
    const kml: KilometrBiegu[] = Array.isArray(x.kilometry) ? x.kilometry : [];
    if (kml.length) {
      linie.push('', '## Kilometry', '| km | Dystans (m) | Czas | Tempo | Tętno śr | Tętno max | Podbieg (m) | Zbieg (m) | Kadencja | Wysokość (m) |', '|---|---|---|---|---|---|---|---|---|---|');
      for (const k of kml) linie.push(`| ${k.km} | ${k.d} | ${czasTekst(k.t)} | ${tempoTekst(k.tempo)} | ${n(k.hr)} | ${n(k.hrMax)} | ${k.plus} | ${k.minus} | ${n(k.kad)} | ${n(k.wys)} |`);
    } else linie.push('', x.szczegoly_v ? 'Brak zapisu kilometrów (zegarek nie zapisał dystansu w czasie).' : 'Kilometry jeszcze się liczą (dociąganie co 5 minut).');
    const dane = JSON.stringify(x.dane || {});
    linie.push('', '## Wszystkie dane aktywności z Garmina (JSON)', dane.length > 12000 ? `${dane.slice(0, 12000)}…` : dane,
      '', 'Wykresy (tętno, tempo, wysokość co kilka sekund), okrążenia i strefy: narzędzie `szczegoly_treningu` z tym ID.');
    return linie.join('\n');
  }
  let q = db.from('hyrox_biegi').select(POLA).eq('klient_id', klientId);
  const od = String(arg?.od || ''), doD = String(arg?.do || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(od)) q = q.gte('data', od);
  if (/^\d{4}-\d{2}-\d{2}$/.test(doD)) q = q.lte('data', doD);
  const minKm = Number(arg?.min_km || 0);
  if (minKm > 0) q = q.gte('dystans_m', Math.round(minKm * 1000));
  const szukaj = String(arg?.szukaj || '').trim().slice(0, 60);
  if (szukaj) q = q.ilike('nazwa', `%${szukaj.replace(/[%_\\]/g, '')}%`);
  const { data } = await q.order('start_at', { ascending: false }).limit(150);
  const lista = (data as any[]) || [];
  const linie = [`# Historia biegów – ${lista.length} wyników${lista.length === 150 ? ' (pierwsze 150 – zawęź filtry)' : ''}`,
    '| ID | Data | Nazwa | km | Czas | Tempo | Przewyższenie +/− | Tętno śr/max | Pogoda | Pot (ml) | Zwolnienie |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const b of lista) linie.push(`| ${b.zrodlo_id} | ${b.data || '–'} | ${b.nazwa || ''} | ${km(b.dystans_m)} | ${czasTekst(b.czas_s)} | ${tempo(b.czas_s, b.dystans_m)} | ${n(b.przewyzszenie_plus)}/${n(b.przewyzszenie_minus)} | ${n(b.tetno_sr)}/${n(b.tetno_max)} | ${opisPogody(b.pogoda, b)} | ${n(b.pot)} | ${b.szczegoly_v ? opisZwolnienia(b.zwolnienie) : '–'} |`);
  if (!lista.length) linie.push('| – | – | brak biegów dla tych filtrów | | | | | | | | |');
  return linie.join('\n');
}
