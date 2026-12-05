// Płatność portfelem za zakup przez bazę (funkcja portfel_zaplac_zakup, etap 3d ochrony klientów):
// sklep (id zamówienia), odzież klubowa (id zamówienia), wpisowe do wyzwania redukcji (id edycji).
// Cenę bierze baza, ona też odejmuje kwotę z portfela i zapisuje historię – strona nie wpisuje już stanu portfela.
// Zwraca null, gdy funkcji jeszcze nie ma w bazie (chwila między wdrożeniem strony a migracją) –
// wtedy strona robi to po staremu.
import type { SupabaseClient } from '@supabase/supabase-js';

export type WynikPlatnosciPortfelem = { ok: boolean; kwota?: number; portfel?: number; bonus?: number; powod?: string };

export async function zaplacPortfelemPrzezBaze(
  supabase: SupabaseClient,
  rodzaj: 'sklep' | 'odziez' | 'redukcja',
  id: string | number,
  klientId?: number | string | null
): Promise<WynikPlatnosciPortfelem | null> {
  const { data, error } = await supabase.rpc('portfel_zaplac_zakup', {
    p_rodzaj: rodzaj,
    p_id: String(id),
    p_klient_id: klientId !== null && klientId !== undefined && !isNaN(Number(klientId)) ? Number(klientId) : null,
  });
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) return null;
    return { ok: false, powod: error.message };
  }
  return (data as WynikPlatnosciPortfelem) || { ok: false, powod: 'brak odpowiedzi' };
}

export const kwotaPortfelaTekst = (n: number | undefined | null) => `${(Number(n) || 0).toFixed(2)} PLN`;
