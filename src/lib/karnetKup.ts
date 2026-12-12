// Kupno karnetu opłaconego w całości z portfela (albo bezpłatnego) przez bazę – funkcja karnet_kup_portfelem
// (etap 3e ochrony klientów). Strona liczy cenę i rabaty jak dotąd, a baza sprawdza cenę z ofertą i rabatami,
// do których klubowicz ma prawo, pobiera portfel, dopisuje karnet do aktualnej listy z bazy, zapisuje historię
// i użycie kodu rabatowego – w jednym kroku.
// Zwraca null, gdy funkcji jeszcze nie ma w bazie (chwila między wdrożeniem strony a migracją) – wtedy strona
// robi to po staremu.
import type { SupabaseClient } from '@supabase/supabase-js';

export type WynikKupnaKarnetu = {
  ok: boolean;
  powod?: string;
  karnet?: Record<string, unknown>;
  karnety?: Record<string, unknown>[];
  wygasa?: string;
  transakcja_id?: number;
  kod_zapisany?: boolean;
  portfel?: number;
  zmiany?: Record<string, unknown>;
};

export async function kupKarnetPrzezBaze(
  supabase: SupabaseClient,
  dane: { nazwa: string; cena: number; karnet: unknown; profil: Record<string, unknown>; kodId?: string | null }
): Promise<WynikKupnaKarnetu | null> {
  const { data, error } = await supabase.rpc('karnet_kup_portfelem', {
    p_nazwa: dane.nazwa,
    p_cena: Math.round((Number(dane.cena) || 0) * 100) / 100,
    p_karnet: dane.karnet,
    p_profil: dane.profil,
    p_kod_id: dane.kodId || null,
  });
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) return null;
    return { ok: false, powod: error.message };
  }
  return (data as WynikKupnaKarnetu) || { ok: false, powod: 'brak odpowiedzi' };
}

// Przedłużenie karnetu / opłacenie raty umowy (albo bonus za zawieszenie) w całości z portfela lub bezpłatnie –
// funkcja karnet_przedluz_portfelem (etap 3e2). Baza bierze karnet z aktualnej listy po id, sama ustala ratę,
// ważność umowy i opłacenie; dla innych karnetów sprawdza ważność od strony. null = brak funkcji w bazie.
export type WynikPrzedluzenia = WynikKupnaKarnetu & { rata?: string; bonus?: boolean; waznyDo?: string; cena?: number };

export async function przedluzKarnetPrzezBaze(
  supabase: SupabaseClient,
  dane: { karnetId: string | number; cena: number; karnet: unknown; profil: Record<string, unknown>; kodId?: string | null }
): Promise<WynikPrzedluzenia | null> {
  const { data, error } = await supabase.rpc('karnet_przedluz_portfelem', {
    p_karnet_id: String(dane.karnetId),
    p_cena: Math.round((Number(dane.cena) || 0) * 100) / 100,
    p_karnet: dane.karnet || {},
    p_profil: dane.profil,
    p_kod_id: dane.kodId || null,
  });
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) return null;
    return { ok: false, powod: error.message };
  }
  return (data as WynikPrzedluzenia) || { ok: false, powod: 'brak odpowiedzi' };
}
