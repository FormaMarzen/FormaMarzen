// Lista klubowiczów bez pełnych profili innych osób (funkcja w bazie klienci_lista).
// Administrator dostaje pełne profile, każdy – pełny własny profil, a o innych tylko: numer, imię, nazwisko,
// zdjęcie, „ostatnio online”, dzień i miesiąc urodzin (trener dodatkowo karnety, portfel i blokadę – lista uczestników).
// Zwraca null, gdy funkcji jeszcze nie ma w bazie – wtedy strona pobiera listę po staremu.
import type { SupabaseClient } from '@supabase/supabase-js';

export async function pobierzListeKlientow(
  supabase: SupabaseClient,
  ids?: Array<number | string>,
  maxStron: number = 100
): Promise<any[] | null> {
  const wynik: any[] = [];
  const argumenty = ids ? { p_ids: ids.map(Number).filter(n => !isNaN(n)) } : {};
  for (let i = 0; i < maxStron; i++) {
    const { data, error } = await supabase.rpc('klienci_lista', argumenty).range(i * 1000, (i + 1) * 1000 - 1);
    if (error) {
      if (error.code !== 'PGRST202') console.error('Błąd pobierania listy klubowiczów:', error.message);
      return i === 0 ? null : wynik;
    }
    const wiersze = (data || []) as any[];
    wynik.push(...wiersze);
    if (wiersze.length < 1000) break;
  }
  return wynik;
}
