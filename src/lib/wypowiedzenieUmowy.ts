// Wypowiedzenie umowy 12M. Wszystkie zasady i obliczenia są w bazie:
// supabase/migrations/20261221090000_umowy_wypowiedzenie.sql. Tu tylko odczyt, wywołania i opisy po polsku.

import type { SupabaseClient } from '@supabase/supabase-js';

export type TrybWypowiedzenia = 'zwykle' | 'wazne_powody' | 'natychmiast';

export const NAZWA_TRYBU: Record<TrybWypowiedzenia, string> = {
  zwykle: '3-miesięczny okres wypowiedzenia',
  wazne_powody: 'ważne powody – 1 miesiąc (za zgodą klubu)',
  natychmiast: 'ze skutkiem natychmiastowym (rażące naruszenie regulaminu)',
};

export type PlanWypowiedzenia = {
  mozna: boolean;
  powod?: string | null;
  nie_trzeba?: boolean;
  wypowiedziana?: boolean;
  tryb?: TrybWypowiedzenia;
  zlozono?: string;
  okres_od?: string | null;
  koniec?: string | null;
  koniec_umowy?: string | null;
  rata_przed?: string | null;
  rata_po?: string | null;
  raty_do_zaplaty?: number;
  cena?: number;
  kwota_do_zaplaty?: number;
  bonus_dni_przepada?: number | null;
  /** podpisane przedłużenie: prorata to 1. miesiąc okresu, reszta to raty nowej umowy */
  przedluzenie?: boolean;
  prorata_do_zaplaty?: number;
  nowa_od?: string | null;
  nowa_raty?: number | null;
};

/** Wypowiedzenie zapisane w karnecie (pole „wypowiedzenie”). */
export type WypowiedzenieKarnetu = {
  id: number;
  tryb: TrybWypowiedzenia;
  zlozono: string;
  koniec: string;
  rata_przed?: string | null;
  /** wypowiedzenie przy podpisanym przedłużeniu – nowa umowa skrócona do „nowa_raty” rat */
  nowa_od?: string | null;
  nowa_raty?: number | null;
};

export type KarnetWypowiedzenia = {
  karnet_id: string;
  nazwa: string;
  rata: string | null;
  waznyDo: string | null;
  wypowiedzenie: WypowiedzenieKarnetu | null;
  plany: Partial<Record<TrybWypowiedzenia, PlanWypowiedzenia>>;
};

export type WpisWypowiedzenia = {
  id: number;
  created_at: string;
  karnet_id: string;
  nazwa_karnetu: string | null;
  tryb: TrybWypowiedzenia;
  zlozono: string;
  koniec: string;
  rata_przed: string | null;
  rata_po: string | null;
  powod: string | null;
  zlozyl: 'klubowicz' | 'administrator';
  email: string | null;
  anulowano_at: string | null;
  anulowal: string | null;
};

export type StanWypowiedzenia = {
  dzis?: string;
  karnety: KarnetWypowiedzenia[];
  historia: WpisWypowiedzenia[];
};

export async function wczytajStanWypowiedzenia(supabase: SupabaseClient, klientId?: number | null): Promise<StanWypowiedzenia> {
  const { data, error } = await supabase.rpc('umowa_wypowiedzenie_stan', klientId ? { p_klient_id: klientId } : {});
  if (error) throw error;
  const s = (data || {}) as StanWypowiedzenia;
  return {
    ...s,
    karnety: Array.isArray(s.karnety) ? s.karnety : [],
    historia: Array.isArray(s.historia) ? s.historia : [],
  };
}

export async function zlozWypowiedzenie(
  supabase: SupabaseClient,
  dane: { karnetId: string; tryb: TrybWypowiedzenia; powod?: string | null; klientId?: number | null }
): Promise<PlanWypowiedzenia & { ok: boolean; id: number }> {
  const { data, error } = await supabase.rpc('umowa_wypowiedz', {
    p_karnet_id: dane.karnetId,
    p_tryb: dane.tryb,
    p_potwierdzam: true,
    p_powod: dane.powod || null,
    p_klient_id: dane.klientId ?? null,
    p_urzadzenie: typeof navigator !== 'undefined' ? navigator.userAgent : null,
  });
  if (error) throw error;
  return data as PlanWypowiedzenia & { ok: boolean; id: number };
}

export async function cofnijWypowiedzenie(supabase: SupabaseClient, id: number): Promise<void> {
  const { error } = await supabase.rpc('umowa_wypowiedzenie_cofnij', { p_id: id });
  if (error) throw error;
}

/** Karnet umowy z trwającym wypowiedzeniem (np. bez zawieszania w okresie wypowiedzenia). */
export function umowaWypowiedziana(karnet: unknown): boolean {
  const w = (karnet as { wypowiedzenie?: unknown } | null)?.wypowiedzenie;
  return !!w && typeof w === 'object';
}
