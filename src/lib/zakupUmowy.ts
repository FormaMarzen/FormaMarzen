// Zakup nowej umowy 12M w zakładce Karnet (migracja 20261222090000_umowy_zakup):
//  krok 1 – umowa do podpisu (umowa_zakup_przygotuj) i podpis online (okno UmowaPodpis),
//  krok 2 – zapłata za dni do końca miesiąca (portfel albo AutoPay) – baza dodaje karnet „0 / 12”
//           tylko z podpisaną umową zakupu sprzed mniej niż 3 dni (potem umowa przepada).
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Umowa } from './umowy';

export const DNI_NA_ZAPLATE = 3;

/** Umowa z zakupu w zakładce Karnet (a nie przygotowana przez klub). */
export function umowaZZakupu(u: Pick<Umowa, 'szczegoly'>): boolean {
  return u.szczegoly?.zakup === 'tak';
}

/** Niedokończony zakup (niepodpisany, anulowany albo przepadły) – klubowicz go nie widzi na liście umów. */
export function zakupBezSkutku(u: Pick<Umowa, 'szczegoly' | 'status'>): boolean {
  return umowaZZakupu(u) && u.status !== 'podpisana';
}

/** Termin zapłaty podpisanej umowy zakupu (3 dni od podpisu). */
export function zaplacDo(u: Pick<Umowa, 'podpisano_at'>): string | null {
  if (!u.podpisano_at) return null;
  return new Date(Date.parse(u.podpisano_at) + DNI_NA_ZAPLATE * 86400000).toISOString();
}

/** Czy podpisaną umowę zakupu można jeszcze opłacić (nie minęły 3 dni od podpisu). */
export function moznaZaplacic(u: Pick<Umowa, 'podpisano_at'> | null | undefined, teraz: number = Date.now()): boolean {
  const termin = u ? zaplacDo(u) : null;
  return !!termin && Date.parse(termin) > teraz;
}

/** Podpisana, jeszcze niezapłacona umowa zakupu (opcjonalnie dla wskazanego karnetu z cennika). */
export async function podpisanaUmowaZakupu(
  supabase: SupabaseClient, klientId: number, nazwa?: string | null
): Promise<Umowa | null> {
  let q = supabase.from('umowy').select('*')
    .eq('klient_id', klientId).eq('status', 'podpisana')
    .eq('szczegoly->>zakup', 'tak').is('szczegoly->>karnet_nowy_id', null)
    .gt('podpisano_at', new Date(Date.now() - DNI_NA_ZAPLATE * 86400000).toISOString())
    .order('id', { ascending: false }).limit(1);
  if (nazwa) q = q.eq('szczegoly->>nazwa_karnetu', nazwa);
  const { data, error } = await q;
  if (error) return null;
  return ((data || [])[0] as Umowa) || null;
}

/** Umowa do podpisu dla karnetu umowy z cennika (poprzedni niedokończony zakup zostaje anulowany). */
export async function przygotujUmoweZakupu(supabase: SupabaseClient, nazwa: string): Promise<Umowa> {
  const { data, error } = await supabase.rpc('umowa_zakup_przygotuj', { p_nazwa: nazwa });
  if (error) throw error;
  return data as Umowa;
}
