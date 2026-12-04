// HYROX: rodzaj treningu zawodnika (personalny / grupowy) i stałe treningi personalne.
// Wspólne dla ekranu administratora i serwera (łącznik trenera AI). Migracja 20261204150000_hyrox_rodzaj_treningu.

export type RodzajTreningu = 'personalny' | 'grupowy';
export type KluczDnia = 'pon' | 'wt' | 'sr' | 'czw' | 'pt' | 'sb' | 'nd';
export type TreningPersonalny = { dzien: KluczDnia; start: string; koniec: string | null };

// kolejność od poniedziałku (tak jak w grafiku klubu)
export const DNI_TYGODNIA: { klucz: KluczDnia; nazwa: string; skrot: string }[] = [
  { klucz: 'pon', nazwa: 'poniedziałek', skrot: 'Pon' },
  { klucz: 'wt', nazwa: 'wtorek', skrot: 'Wt' },
  { klucz: 'sr', nazwa: 'środa', skrot: 'Śr' },
  { klucz: 'czw', nazwa: 'czwartek', skrot: 'Czw' },
  { klucz: 'pt', nazwa: 'piątek', skrot: 'Pt' },
  { klucz: 'sb', nazwa: 'sobota', skrot: 'Sob' },
  { klucz: 'nd', nazwa: 'niedziela', skrot: 'Nd' },
];

// numer dnia jak w Date.getUTCDay(): 0 = niedziela … 6 = sobota
export const KLUCZ_DNIA_Z_NUMERU: KluczDnia[] = ['nd', 'pon', 'wt', 'sr', 'czw', 'pt', 'sb'];

const GODZINA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function czyRodzajTreningu(x: unknown): x is RodzajTreningu {
  return x === 'personalny' || x === 'grupowy';
}

/** Poprawne wpisy treningów personalnych (odrzuca błędne), posortowane od poniedziałku i godziny. */
export function poprawneTreningi(x: unknown): TreningPersonalny[] {
  if (!Array.isArray(x)) return [];
  const kolejnosc = (k: KluczDnia) => DNI_TYGODNIA.findIndex(d => d.klucz === k);
  return x
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .map(t => ({
      dzien: String(t.dzien || '') as KluczDnia,
      start: String(t.start || ''),
      koniec: t.koniec && GODZINA.test(String(t.koniec)) ? String(t.koniec) : null,
    }))
    .filter(t => kolejnosc(t.dzien) >= 0 && GODZINA.test(t.start))
    .sort((a, b) => kolejnosc(a.dzien) - kolejnosc(b.dzien) || a.start.localeCompare(b.start));
}

/** Np. „poniedziałek 18:00–19:00, czwartek 07:00”. */
export function opisTreningow(lista: TreningPersonalny[]): string {
  return lista
    .map(t => `${DNI_TYGODNIA.find(d => d.klucz === t.dzien)?.nazwa || t.dzien} ${t.start}${t.koniec ? `–${t.koniec}` : ''}`)
    .join(', ');
}
