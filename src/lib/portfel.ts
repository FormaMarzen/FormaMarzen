// Portfel klubowicza: własne środki + bonus (funkcja w bazie portfel_zmien_admin, migracja 20261204130000_portfel_bonus).
// Suma portfela jest w "Portfel"/portfel, a portfel_bonus mówi, jaka jej część to bonus od klubu.
// Bonus zużywa się jako pierwszy przy płaceniu portfelem i wygasa przy utracie ciągłości karnetu.
import type { SupabaseClient } from '@supabase/supabase-js';

export type RodzajPortfela = 'doladowanie' | 'bonus';

export type WynikZmianyPortfela =
  | { ok: true; portfel: number; bonus: number }
  | { ok: false; brakFunkcji: true }
  | { ok: false; brakFunkcji?: false; blad: string };

/** Zmiana portfela przez administratora z wyborem rodzaju (doładowanie / bonus). */
export async function zmienPortfelAdmin(
  supabase: SupabaseClient,
  klientId: number | string,
  kwota: number,
  rodzaj: RodzajPortfela,
  opis?: string
): Promise<WynikZmianyPortfela> {
  const { data, error } = await supabase.rpc('portfel_zmien_admin', {
    p_klient_id: Number(klientId),
    p_kwota: kwota,
    p_rodzaj: rodzaj,
    p_opis: opis || null,
  });
  if (error) {
    if (error.code === 'PGRST202') return { ok: false, brakFunkcji: true };
    return { ok: false, blad: error.message };
  }
  const d = (data || {}) as any;
  return { ok: true, portfel: Number(d.portfel) || 0, bonus: Number(d.bonus) || 0 };
}

/** Kwota bonusu w portfelu klubowicza (0, gdy brak). */
export function bonusPortfela(klient: any): number {
  const b = Number(klient?.portfel_bonus);
  return isNaN(b) || b <= 0 ? 0 : b;
}

export const OPIS_BONUSU = 'Bonus zużywa się jako pierwszy przy płaceniu portfelem i wygasa, gdy klubowicz straci ciągłość karnetu.';
