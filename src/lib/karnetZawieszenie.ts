// Zawieszenie i odwieszenie karnetu przez bazę – funkcje karnet_zawies / karnet_odwies (etap 3f ochrony klientów).
// Baza sprawdza zasady zawieszeń (te same co dotąd na stronie), zapisuje karnet i historię zawieszeń, wypisuje
// z zajęć w okresie zawieszenia i zwraca wejścia – w jednym kroku, na aktualnych danych z bazy.
// Koniec zawieszenia po terminie robi serwer (bez drugiego wydłużenia ważności).
// Zwraca null, gdy funkcji jeszcze nie ma w bazie (chwila między wdrożeniem strony a migracją) – wtedy strona
// robi to po staremu.
import type { SupabaseClient } from '@supabase/supabase-js';

export type WynikZawieszenia = {
  ok: boolean;
  powod?: string;
  karnet?: Record<string, unknown>;
  karnety?: Record<string, unknown>[];
  historiaZawieszenGlobalna?: Record<string, unknown>[];
  wygasa?: string;
  umowa?: boolean;
  dni?: number;
  dni_kalendarzowe?: number;
  waznyDo?: string;
  wypisano?: number;
  zwrocono?: number;
  zwrot_dni?: number;
};

const brakFunkcji = (error: { code?: string; message?: string }) =>
  error.code === 'PGRST202' || /could not find the function/i.test(error.message || '');

export async function zawiesKarnetPrzezBaze(
  supabase: SupabaseClient,
  dane: { karnetId: string | number; od: string; do: string }
): Promise<WynikZawieszenia | null> {
  const { data, error } = await supabase.rpc('karnet_zawies', {
    p_karnet_id: String(dane.karnetId),
    p_od: dane.od,
    p_do: dane.do,
  });
  if (error) {
    if (brakFunkcji(error)) return null;
    return { ok: false, powod: error.message };
  }
  return (data as WynikZawieszenia) || { ok: false, powod: 'brak odpowiedzi' };
}

export async function odwiesKarnetPrzezBaze(
  supabase: SupabaseClient,
  karnetId: string | number
): Promise<WynikZawieszenia | null> {
  const { data, error } = await supabase.rpc('karnet_odwies', { p_karnet_id: String(karnetId) });
  if (error) {
    if (brakFunkcji(error)) return null;
    return { ok: false, powod: error.message };
  }
  return (data as WynikZawieszenia) || { ok: false, powod: 'brak odpowiedzi' };
}
