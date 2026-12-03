/* eslint-disable @typescript-eslint/no-explicit-any -- dane dzienne to dowolny JSON z bazy */
// Pobranie dziennika posiłków z Fitatu -> hyrox_dane_dzienne (pola fitatu_*: kcal, białko, węglowodany, tłuszcz, błonnik).
// Wywoływane po połączeniu, przyciskiem „Pobierz teraz” i przy każdym pobraniu z Garmina (7:30 / 21:00).
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { zaszyfruj, odszyfruj } from '@/lib/garmin/szyfrowanie';
import { waznaPrzepustka, dzienDziennika, BladFitatu, type FitatuTokeny } from './klient';

const DNI_ZWYKLE = 7;      // przy każdym pobraniu: ostatni tydzień (wpisy bywają uzupełniane z opóźnieniem)
const DNI_PIERWSZE = 30;   // po połączeniu: 30 dni
const POLA_FITATU = ['fitatu_kcal', 'fitatu_bialko_g', 'fitatu_wegle_g', 'fitatu_tluszcz_g', 'fitatu_blonnik_g', 'fitatu_pozycji'];

const dataWarszawa = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(d);
function plusDni(s: string, n: number): string {
  const d = new Date(`${s}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const zaokr = (v: number, m = 0) => Number(v.toFixed(m));

export type WynikFitatu = { dni: number; zakres: string };

export async function pobierzFitatu(klientId: number, opcje: { pierwsze?: boolean; limitMs?: number } = {}): Promise<WynikFitatu> {
  const db = supabaseSerwer();
  const start = Date.now();
  const limit = opcje.limitMs ?? 40000;
  const { data: pol } = await db.from('hyrox_fitatu').select('tokeny').eq('klient_id', klientId).maybeSingle();
  if (!pol) throw new Error('Konto Fitatu nie jest połączone.');
  await db.from('hyrox_fitatu').update({ ostatnia_proba_at: new Date().toISOString() }).eq('klient_id', klientId);
  try {
    let { tokeny, zmienione } = await waznaPrzepustka(odszyfruj<FitatuTokeny>(pol.tokeny));
    const dzis = dataWarszawa();
    const ile = opcje.pierwsze ? DNI_PIERWSZE : DNI_ZWYKLE;
    const dni = Array.from({ length: ile }, (_, i) => plusDni(dzis, -i));
    const { data: istn } = await db.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', klientId).in('data', dni);
    const poprzednie = new Map<string, Record<string, any>>(((istn as any[]) || []).map(r => [r.data, r.dane || {}]));
    const wiersze: any[] = [];
    for (const d of dni) {
      if (Date.now() - start > limit) break; // resztę dociągnie następne pobranie
      const { dzien, klaster } = await dzienDziennika(tokeny, d);
      if (tokeny.klaster !== klaster) { tokeny = { ...tokeny, klaster }; zmienione = true; }
      const stare = poprzednie.get(d) || {};
      const mialFitatu = stare.fitatu_kcal != null;
      if (!dzien || dzien.pozycji === 0) {
        // dzień bez wpisów: usuwamy stare wartości Fitatu (np. ktoś skasował posiłki), inaczej nic nie zapisujemy
        if (!mialFitatu) continue;
        const reszta = { ...stare };
        for (const k of POLA_FITATU) delete reszta[k];
        wiersze.push({ klient_id: klientId, data: d, dane: reszta });
        continue;
      }
      wiersze.push({
        klient_id: klientId, data: d,
        dane: {
          ...stare,
          fitatu_kcal: Math.round(dzien.kcal),
          fitatu_bialko_g: zaokr(dzien.bialko),
          fitatu_wegle_g: zaokr(dzien.wegle),
          fitatu_tluszcz_g: zaokr(dzien.tluszcz),
          fitatu_blonnik_g: zaokr(dzien.blonnik),
          fitatu_pozycji: dzien.pozycji,
        },
      });
    }
    if (wiersze.length) {
      const { error } = await db.from('hyrox_dane_dzienne').upsert(wiersze, { onConflict: 'klient_id,data' });
      if (error) throw new Error(`Błąd zapisu danych z Fitatu: ${error.message}`);
    }
    await db.from('hyrox_fitatu').update({
      ...(zmienione ? { tokeny: zaszyfruj(tokeny) } : {}),
      ostatnie_pobranie_at: new Date().toISOString(), ostatni_blad: null,
    }).eq('klient_id', klientId);
    return { dni: wiersze.length, zakres: `${dni[dni.length - 1]} – ${dzis}` };
  } catch (e) {
    const tekst = e instanceof BladFitatu || e instanceof Error ? e.message : 'Błąd pobierania z Fitatu.';
    await db.from('hyrox_fitatu').update({ ostatni_blad: tekst.slice(0, 300) }).eq('klient_id', klientId);
    throw e;
  }
}
