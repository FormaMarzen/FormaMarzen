// Konto rodzinne – część 1: zaproszenia, akceptacja, zakończenie, rejestr decyzji (funkcje w bazie konto_rodzinne_*).
// Klubowicz prosi o dostęp do konta innej osoby; ta osoba akceptuje (z oświadczeniem) albo odrzuca.
// Przełączanie kont – część 2 (osobna zmiana).

import type { SupabaseClient } from '@supabase/supabase-js';

export type KontoRodzinneStatus =
  | 'zaproszenie' | 'aktywne' | 'odrzucone' | 'anulowane' | 'wygasle' | 'wycofane' | 'zrezygnowano' | 'usuniete';

export type KontoRodzinneOsoba = { id: number; imie?: string | null; nazwisko?: string | null; avatarUrl?: string | null };

export type KontoRodzinnePowiazanie = {
  id: number;
  status: KontoRodzinneStatus;
  utworzono_at: string;
  wygasa_at: string;
  zaakceptowano_at?: string | null;
  zakonczono_at?: string | null;
  osoba: KontoRodzinneOsoba | null;
};

export type KontoRodzinneListy = {
  ok: boolean;
  powod?: string;
  moje_konto: KontoRodzinnePowiazanie[]; // kto ma dostęp (albo prosi o dostęp) do mojego konta
  zarzadzam: KontoRodzinnePowiazanie[];  // do czyich kont mam dostęp (albo o niego proszę)
  sluzbowe?: boolean;                    // konto administratora albo trenera – nie można dać do niego dostępu
};

export type KontoRodzinneWpis = { id: number; powiazanie_id: number; akcja: string; opis: string; kto: string; utworzono_at: string };

type Wynik = { ok: boolean; powod?: string; status?: string; id?: number };

export const OSWIADCZENIE_KONTA_RODZINNEGO =
  'Oświadczam, że przekazuję tej osobie decydowanie moim kontem w aplikacji Forma Marzeń i odpowiadam za jej działania na moim koncie. Mogę w każdej chwili wycofać dostęp.';

export const NAZWA_STATUSU: Record<KontoRodzinneStatus, string> = {
  zaproszenie: 'czeka na odpowiedź',
  aktywne: 'aktywny dostęp',
  odrzucone: 'odrzucone',
  anulowane: 'prośba anulowana',
  wygasle: 'prośba wygasła',
  wycofane: 'dostęp wycofany',
  zrezygnowano: 'rezygnacja z dostępu',
  usuniete: 'usunięte przez administratora',
};

export function nazwaOsoby(o: KontoRodzinneOsoba | null | undefined): string {
  if (!o) return 'Usunięte konto';
  const n = [o.imie, o.nazwisko].map(x => String(x || '').trim()).filter(Boolean).join(' ');
  return n || `Klubowicz #${o.id}`;
}

export const otwarte = (p: KontoRodzinnePowiazanie) => p.status === 'zaproszenie' || p.status === 'aktywne';

function blad(error: { message?: string } | null, data: unknown): Wynik {
  if (error) return { ok: false, powod: error.message || 'Nie udało się. Spróbuj ponownie.' };
  const w = (data || {}) as Wynik;
  return w.ok ? w : { ok: false, powod: w.powod || 'Nie udało się. Spróbuj ponownie.' };
}

/** Moje powiązania; null, gdy baza jeszcze nie ma konta rodzinnego (np. nowa strona przed zmianą w bazie). */
export async function pobierzMoje(supabase: SupabaseClient): Promise<KontoRodzinneListy | null> {
  const { data, error } = await supabase.rpc('konto_rodzinne_moje');
  if (error || !data || !(data as KontoRodzinneListy).ok) return null;
  const d = data as KontoRodzinneListy;
  return { ...d, moje_konto: d.moje_konto || [], zarzadzam: d.zarzadzam || [] };
}

/** Powiązania klienta – tylko administrator. */
export async function pobierzAdmin(supabase: SupabaseClient, klientId: number): Promise<KontoRodzinneListy | null> {
  const { data, error } = await supabase.rpc('konto_rodzinne_admin', { p_klient_id: klientId });
  if (error || !data || !(data as KontoRodzinneListy).ok) return null;
  const d = data as KontoRodzinneListy;
  return { ...d, moje_konto: d.moje_konto || [], zarzadzam: d.zarzadzam || [] };
}

export async function szukajOsob(supabase: SupabaseClient, tekst: string): Promise<KontoRodzinneOsoba[]> {
  const { data, error } = await supabase.rpc('konto_rodzinne_szukaj', { p_tekst: tekst });
  if (error || !Array.isArray(data)) return [];
  return data as KontoRodzinneOsoba[];
}

export async function popros(supabase: SupabaseClient, wlascicielId: number): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_popros', { p_wlasciciel_id: wlascicielId });
  return blad(error, data);
}

export async function odpowiedz(supabase: SupabaseClient, id: number, akceptuj: boolean, oswiadczenie: boolean): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_odpowiedz', { p_id: id, p_akceptuj: akceptuj, p_oswiadczenie: oswiadczenie });
  return blad(error, data);
}

export async function zakoncz(supabase: SupabaseClient, id: number): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_zakoncz', { p_id: id });
  return blad(error, data);
}

export async function usunAdmin(supabase: SupabaseClient, id: number): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_admin_usun', { p_id: id });
  return blad(error, data);
}

export async function pobierzRejestr(supabase: SupabaseClient, klientId?: number): Promise<KontoRodzinneWpis[]> {
  const { data, error } = await supabase.rpc('konto_rodzinne_rejestr', klientId ? { p_klient_id: klientId } : {});
  if (error || !Array.isArray(data)) return [];
  return data as KontoRodzinneWpis[];
}
