// Wypis z zajęć i zwrot wejścia przez bazę (funkcja zapis_wypisz, etap 3c ochrony klientów):
// baza usuwa zapis i TYLKO gdy zapis naprawdę był – zwraca 1 wejście na wskazany karnet
// (nigdy ponad liczbę wejść z zakupu). Strona wybiera karnet jak dotąd (numer na liście).
// Zwraca null, gdy funkcji jeszcze nie ma w bazie (chwila między wdrożeniem strony a migracją) –
// wtedy strona robi to po staremu.
import type { SupabaseClient } from '@supabase/supabase-js';

export type WynikWypisu = { ok: boolean; usunieto?: number; zwrocono?: boolean; powod?: string };

export async function wypiszZZajecPrzezBaze(
  supabase: SupabaseClient,
  klientId: number | string,
  klucze: string[],
  zapisId: number | string | null | undefined,
  zwrot: boolean,
  karnety: Array<{ id?: unknown; nazwa?: string }>,
  passIndex: number
): Promise<WynikWypisu | null> {
  const k = passIndex >= 0 ? karnety[passIndex] || {} : {};
  const { data, error } = await supabase.rpc('zapis_wypisz', {
    p_klient_id: Number(klientId),
    p_klucze: klucze,
    p_zapis_id: zapisId !== null && zapisId !== undefined && !isNaN(Number(zapisId)) ? Number(zapisId) : null,
    p_zwrot: zwrot && passIndex >= 0,
    p_indeks: passIndex >= 0 ? passIndex : null,
    p_karnet_id: k.id !== null && k.id !== undefined ? String(k.id) : null,
    p_nazwa: k.nazwa ?? null,
  });
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) return null;
    return { ok: false, powod: error.message };
  }
  return (data as WynikWypisu) || { ok: false, powod: 'brak odpowiedzi' };
}
