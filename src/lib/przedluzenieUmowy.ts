// Przedłużenie umowy 12M online (krok 3 umów). Wszystkie zasady i obliczenia są w bazie:
// supabase/migrations/20261219090000_umowy_przedluzenie.sql. Tu tylko odczyt, wywołania i opisy po polsku.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { RodzajUmowy, Umowa } from './umowy';

export type PlanPrzedluzenia = {
  mozna: boolean;
  powod?: string | null;
  trwa?: boolean;
  podpisane?: boolean;
  w_oknie?: boolean;
  rodzaj?: RodzajUmowy | null;
  cena?: number;
  koniec_umowy?: string | null;
  bonus_trwa?: boolean;
  bonus_dni?: number;
  /** dni zawieszenia są, a bonus nie był włączony – klubowicz najpierw „AKTYWUJ BONUS” */
  bonus_do_aktywacji?: boolean;
  bonus_od?: string | null;
  bonus_do?: string | null;
  pokryte_do?: string | null;
  prorata_od?: string | null;
  prorata_do?: string | null;
  prorata_dni?: number;
  prorata_kwota?: number;
  start?: string | null;
  okno_od?: string | null;
  info_od?: string | null;
};

/** Podpisane przedłużenie zapisane w karnecie (pole „przedluzenie”). */
export type PodpisanePrzedluzenie = {
  umowa_id: number;
  typ: 'przedluzenie' | 'nowa';
  rodzaj: RodzajUmowy;
  nazwa: string;
  cena: number | string;
  start: string;
  koniec: string;
  ciaglosc: boolean;
  bonus_dni: number;
  prorata_od: string | null;
  prorata_do: string | null;
  prorata_kwota: number | string;
  prorata_oplacona: boolean;
  podpisano: string;
  /** nowa umowa wypowiedziana przed startem – liczba rat (domyślnie 12) */
  raty?: number | null;
  koniec_wypowiedzenia?: string | null;
};

export type KarnetPrzedluzenia = {
  karnet_id: string;
  nazwa: string;
  rata: string | null;
  waznyDo: string | null;
  plan: PlanPrzedluzenia;
  przedluzenie: PodpisanePrzedluzenie | null;
  do_podpisu: Umowa | null;
};

export type StanPrzedluzenia = {
  dzis?: string;
  karnety: KarnetPrzedluzenia[];
  cennik?: Partial<Record<RodzajUmowy, { nazwa: string; cena: number } | null>>;
};

export async function wczytajStanPrzedluzenia(supabase: SupabaseClient, klientId?: number | null): Promise<StanPrzedluzenia> {
  const { data, error } = await supabase.rpc('umowa_przedluzenie_stan', klientId ? { p_klient_id: klientId } : {});
  if (error) throw error;
  const s = (data || {}) as StanPrzedluzenia;
  return { ...s, karnety: Array.isArray(s.karnety) ? s.karnety : [] };
}

/** Tworzy umowę do podpisu: „przedluzenie” (ta sama cena i rodzaj) albo „nowa” (cena z cennika). */
export async function przygotujPrzedluzenie(
  supabase: SupabaseClient,
  dane: { karnetId: string; typ: 'przedluzenie' | 'nowa'; rodzaj?: RodzajUmowy | null; klientId?: number | null }
): Promise<Umowa> {
  const { data, error } = await supabase.rpc('umowa_przedluz', {
    p_karnet_id: dane.karnetId,
    p_typ: dane.typ,
    p_rodzaj: dane.rodzaj ?? null,
    p_klient_id: dane.klientId ?? null,
  });
  if (error) throw error;
  return data as Umowa;
}

const liczba = (v: unknown): number => {
  const n = parseFloat(String(v ?? '').replace(',', '.').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const koniecMiesiaca = (iso: string): string => {
  const [r, m] = iso.split('-').map(Number);
  const d = new Date(r, m, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Podpisane przedłużenie z karnetu (albo null). */
export function przedluzenieKarnetu(karnet: unknown): PodpisanePrzedluzenie | null {
  const p = (karnet as { przedluzenie?: unknown } | null)?.przedluzenie;
  return p && typeof p === 'object' && !Array.isArray(p) ? (p as PodpisanePrzedluzenie) : null;
}

/**
 * Następna płatność karnetu z podpisanym przedłużeniem – tak samo jak w bazie (umowa_przedluzenie_krok):
 * najpierw prorata (jeśli jest i nie jest opłacona), potem rata 1 / 12 nowej umowy
 * (1 / N, gdy nowa umowa została wypowiedziana przed startem i ma N rat).
 */
export function krokPrzedluzenia(karnet: unknown): { etap: 'prorata' | 'start'; rata: string; waznyDo: string; cena: number; opis: string } | null {
  const p = przedluzenieKarnetu(karnet);
  if (!p) return null;
  const prorata = liczba(p.prorata_kwota);
  if (prorata > 0 && !p.prorata_oplacona && p.prorata_do) {
    return {
      etap: 'prorata', rata: 'Prorata', waznyDo: String(p.prorata_do), cena: prorata,
      opis: `Prorata za dni ${dataKrotko(p.prorata_od)}–${dataKrotko(p.prorata_do)} (przed nową umową od ${dataKrotko(p.start)})`,
    };
  }
  const start = String(p.start || '');
  if (!/^\d{4}-\d{2}-\d{2}/.test(start)) return null;
  const raty = Math.trunc(liczba(p.raty)) > 0 ? Math.trunc(liczba(p.raty)) : 12;
  return {
    etap: 'start', rata: `1 / ${raty}`, waznyDo: koniecMiesiaca(start.slice(0, 10)), cena: liczba(p.cena),
    opis: `Rata 1 / ${raty} nowej umowy (od ${dataKrotko(start)})`,
  };
}

/** Dni na pierwszą płatność po podpisaniu przedłużenia (baza: umowy_przedluzenie_wygas, migracja 20261228090000). */
export const DNI_NA_PIERWSZA_PLATNOSC = 3;

/**
 * Czy podpisane przedłużenie czeka jeszcze na pierwszą płatność (prorata albo – bez proraty – rata 1 / 12),
 * czyli czy grozi mu wygaśnięcie po 3 dniach. Przedłużenia z wypowiedzeniem nie wygasają.
 */
export function pierwszaPlatnoscCzeka(p: PodpisanePrzedluzenie | null | undefined): boolean {
  if (!p || p.koniec_wypowiedzenia) return false;
  return !(liczba(p.prorata_kwota) > 0 && p.prorata_oplacona);
}

/** Termin pierwszej płatności: 3 dni od podpisu umowy przedłużenia. */
export function terminPierwszejPlatnosci(podpisanoAt?: string | null): string | null {
  const t = Date.parse(String(podpisanoAt || ''));
  return Number.isFinite(t) ? new Date(t + DNI_NA_PIERWSZA_PLATNOSC * 86400000).toISOString() : null;
}

/** Umowa przedłużenia (albo nowa umowa przy przedłużeniu) – ma wskazany karnet i nie jest zakupem w zakładce Karnet. */
export function umowaPrzedluzenia(u: Pick<Umowa, 'szczegoly'> | null | undefined): boolean {
  const s = u?.szczegoly;
  return !!s && !!s.karnet_id && s.zakup !== 'tak';
}

/** Kwota pierwszej płatności zapisana w planie umowy przedłużenia: prorata albo rata 1 / 12. */
export function pierwszaPlatnoscUmowy(u: Pick<Umowa, 'szczegoly' | 'cena_miesieczna'>): { opis: string; cena: number } {
  const plan = (u.szczegoly?.plan || {}) as { prorata_kwota?: unknown };
  const prorata = liczba(plan.prorata_kwota);
  return prorata > 0 ? { opis: 'prorata', cena: prorata } : { opis: 'rata 1 / 12 nowej umowy', cena: liczba(u.cena_miesieczna) };
}

export function dataKrotko(iso?: string | null): string {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/** Czy w stanie jest coś do pokazania klubowiczowi (wybór, umowa do podpisu albo podpisane przedłużenie). */
export function doPokazania(k: KarnetPrzedluzenia): boolean {
  return !!k.przedluzenie || !!k.do_podpisu || !!k.plan?.mozna;
}
