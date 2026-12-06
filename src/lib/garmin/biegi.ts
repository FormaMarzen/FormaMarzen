/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Garmina to dowolny JSON */
// Cel przygotowań „Bieg”: historia biegów z Garmina porcjami (limit serwera 60 s na jedno wywołanie).
//  1. lista aktywności – cała historia zegarka, od najnowszych; zapisujemy biegi z 12 miesięcy i biegi od 20 km z każdego okresu,
//  2. szczegóły biegów (najpierw najdłuższe): kilometry z pełnego zapisu, moment zwolnienia, pogoda,
//  3. rekordy życiowe, historia prognoz czasów, Hill Score,
//  4. dane cyklu – tylko za zgodą zawodniczki.
// Uruchamiane przez harmonogram w bazie (co 5 minut) i z łącznika trenera AI.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { odszyfruj, zaszyfruj } from './szyfrowanie';
import { garminGet, garminGetZeStatusem, wazneTokeny, type GarminTokeny } from './klient';
import {
  PROG_DLUGIEGO_BIEGU_M, WERSJA_SZCZEGOLOW_BIEGU, czyBiegTyp, kilometryZSerii, zwolnienieZKilometrow,
  pogodaZGarmina, oczyscWpisAktywnosci, rekordyZGarmina, prognozyHistoria,
} from '@/lib/biegi';

const STRONA = 100;
const MIN_DYSTANS_SZCZEGOLOW_M = 3000;

function dataWarszawa(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function plusDni(s: string, n: number): string {
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const liczba = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const calk = (v: any): number | null => { const n = liczba(v); return n === null ? null : Math.round(n); };

export type WynikBiegow = { nowe: number; szczegoly: number; historiaOk: boolean; gotowe: boolean; zostalo: number; cykl: boolean };

function wierszZListy(klientId: number, a: any) {
  const startLok = String(a.startTimeLocal || '');
  return {
    klient_id: klientId,
    zrodlo_id: String(a.activityId),
    start_at: a.startTimeGMT ? `${String(a.startTimeGMT).replace(' ', 'T')}Z` : null,
    data: startLok ? startLok.slice(0, 10) : null,
    typ: String(a.activityType?.typeKey || ''),
    nazwa: String(a.activityName || 'Bieg'),
    dystans_m: liczba(a.distance) !== null ? Math.round(Number(a.distance)) : null,
    czas_s: calk(a.duration),
    czas_ruchu_s: calk(a.movingDuration),
    tetno_sr: calk(a.averageHR),
    tetno_max: a.maxHR && Number(a.maxHR) <= 230 ? calk(a.maxHR) : null,
    przewyzszenie_plus: calk(a.elevationGain),
    przewyzszenie_minus: calk(a.elevationLoss),
    dane: oczyscWpisAktywnosci(a),
    pobrano_at: new Date().toISOString(),
  };
}

export async function pobierzBiegi(klientId: number, opcje: { limitMs?: number } = {}): Promise<WynikBiegow> {
  const db = supabaseSerwer();
  const start = Date.now();
  const limit = opcje.limitMs ?? 48000;
  const zostaloCzasu = (ms: number) => Date.now() - start < limit - ms;

  const { data: pol, error } = await db.from('hyrox_garmin').select('*').eq('klient_id', klientId).maybeSingle();
  if (error) throw new Error('Błąd odczytu połączenia z Garminem.');
  if (!pol) throw new Error('Zawodnik nie ma połączonego konta Garmin.');
  const { data: zaw } = await db.from('hyrox_zawodnicy').select('cel_przygotowan, cykl_zgoda').eq('klient_id', klientId).maybeSingle();
  await db.from('hyrox_garmin').update({ biegi_proba_at: new Date().toISOString() }).eq('klient_id', klientId);

  try {
    const { tokeny, zmienione } = await wazneTokeny(odszyfruj<GarminTokeny>(pol.tokeny));
    if (zmienione) await db.from('hyrox_garmin').update({ tokeny: zaszyfruj(tokeny) }).eq('klient_id', klientId);
    const at = tokeny.oauth2.access_token;
    const displayName: string = pol.display_name || '';
    const dzis = dataWarszawa();
    const rokTemu = plusDni(dzis, -365);
    const pasuje = (a: any) => {
      if (!a?.activityId || !czyBiegTyp(String(a.activityType?.typeKey || ''), String(a.activityName || ''))) return false;
      const data = String(a.startTimeLocal || '').slice(0, 10);
      return data >= rokTemu || Number(a.distance || 0) >= PROG_DLUGIEGO_BIEGU_M;
    };

    // 1. lista aktywności: zawsze najnowsza strona (nowe biegi), potem dalsza historia od zapamiętanego miejsca
    let offset: number = Number(pol.biegi_offset || 0);
    let historiaOk: boolean = !!pol.biegi_historia_ok;
    let nowe = 0;
    const zapisz = async (lista: any[]) => {
      const wiersze = lista.filter(pasuje).map(a => wierszZListy(klientId, a));
      if (!wiersze.length) return;
      const { error: e } = await db.from('hyrox_biegi').upsert(wiersze, { onConflict: 'klient_id,zrodlo_id' });
      if (e) throw new Error(`Błąd zapisu biegów: ${e.message}`);
      nowe += wiersze.length;
    };
    const pierwsza = await garminGetZeStatusem<any[]>(`/activitylist-service/activities/search/activities?start=0&limit=${STRONA}`, at);
    if (pierwsza.status === 429) throw new Error('Garmin chwilowo ogranicza liczbę zapytań – kolejna próba za kilka minut.');
    if (Array.isArray(pierwsza.dane)) {
      await zapisz(pierwsza.dane);
      if (offset === 0) { offset = pierwsza.dane.length; if (pierwsza.dane.length < STRONA) historiaOk = true; }
    }
    while (!historiaOk && zostaloCzasu(35000)) {
      const s = await garminGetZeStatusem<any[]>(`/activitylist-service/activities/search/activities?start=${offset}&limit=${STRONA}`, at);
      if (s.status === 429 || s.status === 0 || s.status >= 500) break;
      const lista = Array.isArray(s.dane) ? s.dane : [];
      await zapisz(lista);
      offset += lista.length;
      if (lista.length < STRONA) historiaOk = true;
    }

    // 2. szczegóły: najpierw biegi od 20 km, potem najnowsze
    let szczegoly = 0;
    const { data: doUzup } = await db.from('hyrox_biegi').select('zrodlo_id, dystans_m')
      .eq('klient_id', klientId).lt('szczegoly_v', WERSJA_SZCZEGOLOW_BIEGU).gte('dystans_m', MIN_DYSTANS_SZCZEGOLOW_M)
      .order('dystans_m', { ascending: false }).limit(200);
    const kolejka = [...(doUzup || [])].sort((a: any, b: any) => {
      const dl = (x: any) => (Number(x.dystans_m) >= PROG_DLUGIEGO_BIEGU_M ? 1 : 0);
      return dl(b) - dl(a) || Number(b.zrodlo_id) - Number(a.zrodlo_id);
    });
    let przerwano = false;
    for (const b of kolejka as any[]) {
      if (!zostaloCzasu(12000)) break;
      const [det, pog] = await Promise.all([
        garminGetZeStatusem<any>(`/activity-service/activity/${b.zrodlo_id}/details?maxChartSize=6000&maxPolylineSize=0`, at),
        garminGetZeStatusem<any>(`/weather-service/weather/${b.zrodlo_id}`, at),
      ]);
      if (det.status === 429 || det.status === 0 || det.status >= 500) { przerwano = true; break; }
      const km = kilometryZSerii(det.dane);
      const { error: e } = await db.from('hyrox_biegi').update({
        kilometry: km, zwolnienie: zwolnienieZKilometrow(km), pogoda: pogodaZGarmina(pog.dane),
        szczegoly_v: WERSJA_SZCZEGOLOW_BIEGU, pobrano_at: new Date().toISOString(),
      }).eq('klient_id', klientId).eq('zrodlo_id', b.zrodlo_id);
      if (e) throw new Error(`Błąd zapisu kilometrów: ${e.message}`);
      szczegoly++;
    }
    const zostalo = Math.max(0, kolejka.length - szczegoly);

    // 3. rekordy, historia prognoz, Hill Score (raz na porcję, gdy starcza czasu)
    if (displayName && zostaloCzasu(10000)) {
      const okresy: Array<[string, string]> = [];
      for (let i = 0; i < 4; i++) okresy.push([plusDni(dzis, -(i + 1) * 91 + 1), plusDni(dzis, -i * 91)]);
      const [pr, wzg, ...prog] = await Promise.all([
        garminGet<any[]>(`/personalrecord-service/personalrecord/prs/${displayName}`, at),
        garminGet<any>(`/metrics-service/metrics/hillscore/stats?startDate=${plusDni(dzis, -89)}&endDate=${dzis}&aggregation=daily`, at),
        ...okresy.map(([od, doD]) => garminGet<any[]>(`/metrics-service/metrics/racepredictions/daily/${displayName}?fromCalendarDate=${od}&toCalendarDate=${doD}`, at)),
      ]);
      const pola: Record<string, any> = {};
      const rekordy = rekordyZGarmina(pr);
      if (rekordy.length) pola.rekordy = rekordy;
      const historia = prognozyHistoria(prog);
      if (historia.length) pola.prognozy_historia = historia;
      const hill = (Array.isArray(wzg?.hillScoreDTOList) ? wzg.hillScoreDTOList : []).filter((h: any) => liczba(h?.overallScore) !== null);
      const ostHill = hill[hill.length - 1];
      if (ostHill) {
        pola.hill_score = calk(ostHill.overallScore);
        pola.hill_score_sila = calk(ostHill.strengthScore);
        pola.hill_score_wytrzymalosc = calk(ostHill.enduranceScore);
        pola.hill_score_data = String(ostHill.calendarDate || '').slice(0, 10) || null;
      }
      pola.biegi_dodatki_at = new Date().toISOString();
      await db.rpc('hyrox_profil_dopisz', { p_klient_id: klientId, p_pola: pola });
    }

    // 4. dane cyklu – tylko za zgodą zawodniczki (raz na dobę)
    let cykl = false;
    if ((zaw as any)?.cykl_zgoda && zostaloCzasu(6000)) {
      const { data: c } = await db.from('hyrox_cykl').select('pobrano_at').eq('klient_id', klientId).maybeSingle();
      const stare = !c || Date.now() - new Date((c as any).pobrano_at).getTime() > 20 * 3600 * 1000;
      if (stare) {
        const [kal, dzien] = await Promise.all([
          garminGet<any>(`/periodichealth-service/menstrualcycle/calendar/${plusDni(dzis, -180)}/${plusDni(dzis, 45)}`, at),
          garminGet<any>(`/periodichealth-service/menstrualcycle/dayview/${dzis}`, at),
        ]);
        if (kal || dzien) {
          await db.from('hyrox_cykl').upsert([{ klient_id: klientId, dane: { kalendarz: kal, dzis: dzien, data: dzis }, pobrano_at: new Date().toISOString() }], { onConflict: 'klient_id' });
          cykl = true;
        }
      }
    }

    const gotowe = historiaOk && zostalo === 0 && !przerwano;
    await db.from('hyrox_garmin').update({
      biegi_offset: offset, biegi_historia_ok: historiaOk, biegi_gotowe: gotowe,
      biegi_pobrano_at: new Date().toISOString(), biegi_blad: null,
    }).eq('klient_id', klientId);
    return { nowe, szczegoly, historiaOk, gotowe, zostalo, cykl };
  } catch (e: any) {
    const opis = String(e?.message || e).slice(0, 300);
    await db.from('hyrox_garmin').update({ biegi_blad: opis }).eq('klient_id', klientId);
    throw e;
  }
}
