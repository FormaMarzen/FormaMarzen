/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Stravy i dane z bazy to dowolny JSON */
// Pobranie treningów ze Stravy do hyrox_aktywnosci (jeden zawodnik na raz).
// Pierwsze pobranie: 30 dni wstecz; później ostatnie 7 dni (nazwy i opisy bywają poprawiane po treningu).
// Nowe treningi dostają szczegóły (kalorie, urządzenie), okrążenia i czas w strefach z zapisu tętna –
// najwyżej kilka na raz (limit zapytań Stravy), reszta przy następnym pobraniu.
// Treningi, które przyszły już z Garmina (ten sam start), są pomijane – bez podwójnego liczenia.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { zaszyfruj, odszyfruj } from '@/lib/garmin/szyfrowanie';
import { graniceDlaTypu, type Progi } from '@/lib/garmin/strefy';
import { stravaGet, waznaPrzepustka, BladStravy, type StravaTokeny } from './klient';
import { wierszZeStravy, duplikatGarmina, czyZeStravy, typZeStravy, PRZEDROSTEK } from './mapowanie';

const DNI_PIERWSZE = 30;
const DNI_ZWYKLE = 7;
const MAKS_NOWYCH_NA_RAZ = 5; // 3 zapytania na nowy trening; limit Stravy: 100 zapytań na 15 minut dla całej aplikacji
const WERSJA_SZCZEGOLOW = 1;

const dataWarszawa = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(d);
const liczba = (v: any) => (v === null || v === undefined || isNaN(Number(v)) ? 0 : Number(v));

export type WynikStravy = { treningi: number; nowe: number; pominieteGarmin: number; zakres: string; dokonczono: boolean };

/** Usuwa treningi ze Stravy, które są też z Garmina (ten sam start ±2 min). Zwraca usunięte zrodlo_id. */
export async function usunDuplikatyStravy(db: SupabaseClient, klientId: number, odIso: string): Promise<string[]> {
  const { data } = await db.from('hyrox_aktywnosci').select('zrodlo_id, start_at').eq('klient_id', klientId).gte('start_at', odIso);
  const wiersze = (data || []) as { zrodlo_id: string; start_at: string | null }[];
  const startyGarmina = wiersze.filter(w => !czyZeStravy(w.zrodlo_id) && w.start_at).map(w => w.start_at as string);
  if (!startyGarmina.length) return [];
  const doUsuniecia = wiersze.filter(w => czyZeStravy(w.zrodlo_id) && duplikatGarmina(w.start_at, startyGarmina)).map(w => w.zrodlo_id);
  if (doUsuniecia.length) await db.from('hyrox_aktywnosci').delete().eq('klient_id', klientId).in('zrodlo_id', doUsuniecia);
  return doUsuniecia;
}

/** Czas w strefach dzień po dniu (suma ze wszystkich treningów danego dnia – Garmin i Strava) -> hyrox_dane_dzienne. */
async function przeliczStrefyDni(db: SupabaseClient, klientId: number, dni: string[]) {
  if (!dni.length) return;
  const min = [...dni].sort()[0];
  const { data: akt } = await db.from('hyrox_aktywnosci').select('dane').eq('klient_id', klientId).gte('start_at', `${min}T00:00:00Z`).limit(500);
  const sumy = new Map<string, number[]>();
  for (const r of (akt || []) as any[]) {
    const d = r.dane || {};
    if (!dni.includes(d.data_lokalna) || !Array.isArray(d.zones_sec)) continue;
    const s = sumy.get(d.data_lokalna) || [0, 0, 0, 0, 0];
    for (let i = 0; i < 5; i++) s[i] += liczba(d.zones_sec[i]);
    sumy.set(d.data_lokalna, s);
  }
  if (!sumy.size) return;
  const { data: istn } = await db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).in('data', [...sumy.keys()]);
  const mapa = new Map<string, any>((istn || []).map((r: any) => [r.data, r.dane || {}]));
  const wiersze = [...sumy.entries()].map(([d, z]) => ({ klient_id: klientId, data: d, dane: { ...(mapa.get(d) || {}), zones_sec: z } }));
  const { error } = await db.from('hyrox_dane_dzienne').upsert(wiersze, { onConflict: 'klient_id,data' });
  if (error) throw new Error(`Błąd zapisu stref: ${error.message}`);
}

export async function pobierzStrava(klientId: number, opcje: { limitMs?: number } = {}): Promise<WynikStravy> {
  const db = supabaseSerwer();
  const start = Date.now();
  const zostaloCzasu = () => Date.now() - start < (opcje.limitMs ?? 40000);
  const { data: pol } = await db.from('hyrox_strava').select('tokeny, uzupelniono, ostatnie_pobranie_at').eq('klient_id', klientId).maybeSingle();
  if (!pol) throw new Error('Konto Strava nie jest połączone.');
  await db.from('hyrox_strava').update({ ostatnia_proba_at: new Date().toISOString() }).eq('klient_id', klientId);
  try {
    const { tokeny, zmienione } = await waznaPrzepustka(odszyfruj<StravaTokeny>(pol.tokeny));
    if (zmienione) await db.from('hyrox_strava').update({ tokeny: zaszyfruj(tokeny) }).eq('klient_id', klientId);
    const at = tokeny.access_token;

    const ileDni = pol.uzupelniono ? DNI_ZWYKLE : DNI_PIERWSZE;
    const od = new Date(Date.now() - ileDni * 86400000);
    const lista: any[] = [];
    for (let strona = 1; strona <= 3; strona++) {
      const czesc = await stravaGet<any[]>(`/athlete/activities?after=${Math.floor(od.getTime() / 1000)}&per_page=100&page=${strona}`, at);
      if (!Array.isArray(czesc) || !czesc.length) break;
      lista.push(...czesc);
      if (czesc.length < 100) break;
    }
    lista.sort((a, b) => String(b.start_date).localeCompare(String(a.start_date))); // najnowsze najpierw

    const odIso = new Date(od.getTime() - 86400000).toISOString();
    const { data: zapisane } = await db.from('hyrox_aktywnosci').select('zrodlo_id, start_at, kalorie, dane, odcinki').eq('klient_id', klientId).gte('start_at', odIso);
    const wiersze = (zapisane || []) as any[];
    const startyGarmina = wiersze.filter(w => !czyZeStravy(w.zrodlo_id) && w.start_at).map(w => w.start_at as string);
    const znane = new Map<string, any>(wiersze.filter(w => czyZeStravy(w.zrodlo_id)).map(w => [w.zrodlo_id, w]));

    // progi tętna: z profilu zawodnika (Garmin albo ustawione ręcznie), inaczej z najwyższego tętna w treningach
    const { data: prof } = await db.from('hyrox_profil').select('dane').eq('klient_id', klientId).maybeSingle();
    const pd: any = prof?.dane || {};
    const maxObs = Math.max(0, ...lista.map(a => liczba(a.max_heartrate)).filter(v => v >= 140 && v <= 206));
    const hrMax = liczba(pd.reczne_hr_max) || liczba(pd.hr_max) || maxObs || 185;
    const lthr = liczba(pd.reczne_lthr) || liczba(pd.lthr_bpm) || Math.round(hrMax * 0.895);
    const progiDla = (typ: string): Progi => ({ hrMax, lthr, granice: graniceDlaTypu(pd.strefy_sporty, typ) });

    let nowe = 0, pominiete = 0, brakuje = false;
    const dniZeStrefami = new Set<string>();
    for (const a of lista) {
      const zid = `${PRZEDROSTEK}${a.id}`;
      const startIso = a.start_date ? new Date(a.start_date).toISOString() : null;
      if (duplikatGarmina(startIso, startyGarmina)) { pominiete++; continue; }
      const stary = znane.get(zid);
      const potrzebaSzczegolow = !stary || Number(stary.dane?.szczegoly_v || 0) < WERSJA_SZCZEGOLOW;
      let dodatki: { szczegoly?: any; laps?: any; strumienie?: any } = {};
      if (potrzebaSzczegolow && nowe < MAKS_NOWYCH_NA_RAZ && zostaloCzasu()) {
        nowe++;
        const [szczegoly, laps, strumienie] = await Promise.all([
          stravaGet<any>(`/activities/${a.id}`, at),
          stravaGet<any[]>(`/activities/${a.id}/laps`, at),
          a.has_heartrate ? stravaGet<any>(`/activities/${a.id}/streams?keys=time,heartrate&key_by_type=true`, at) : Promise.resolve(null),
        ]);
        dodatki = { szczegoly, laps: laps || [], strumienie };
      } else if (potrzebaSzczegolow) brakuje = true;
      const w = wierszZeStravy(a, {
        ...dodatki, progi: progiDla(typZeStravy(a)), poprzednie: stary?.dane || null, poprzednieOdcinki: Array.isArray(stary?.odcinki) ? stary.odcinki : null,
        poprzednieKalorie: stary?.kalorie ?? null,
      });
      if (dodatki.laps !== undefined) w.dane.szczegoly_v = WERSJA_SZCZEGOLOW;
      if (Array.isArray(w.dane.zones_sec) && w.dane.data_lokalna) dniZeStrefami.add(w.dane.data_lokalna);
      const { error } = await db.from('hyrox_aktywnosci').upsert([{ klient_id: klientId, ...w }], { onConflict: 'klient_id,zrodlo_id' });
      if (error) throw new Error(`Błąd zapisu treningu: ${error.message}`);
    }

    await usunDuplikatyStravy(db, klientId, odIso);
    await przeliczStrefyDni(db, klientId, [...dniZeStrefami]);
    await db.from('hyrox_strava').update({
      ostatnie_pobranie_at: new Date().toISOString(), ostatni_blad: null, uzupelniono: !!pol.uzupelniono || !brakuje,
    }).eq('klient_id', klientId);
    return { treningi: lista.length - pominiete, nowe, pominieteGarmin: pominiete, zakres: `${dataWarszawa(od)} – ${dataWarszawa()}`, dokonczono: !brakuje };
  } catch (e) {
    const tekst = e instanceof BladStravy || e instanceof Error ? e.message : 'Błąd pobierania ze Stravy.';
    await db.from('hyrox_strava').update({ ostatni_blad: tekst.slice(0, 300) }).eq('klient_id', klientId);
    throw e;
  }
}
