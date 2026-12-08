// Karnet Medicover – zasady przedłużania (tak samo liczy baza: klienci_medicover_zasady).
// Przedłużenie ważnego karnetu od 20. dnia miesiąca, zawsze do końca kolejnego miesiąca.
// Przed 20. dniem przedłużyć można tylko karnet, który już wygasł (wtedy do końca bieżącego miesiąca).

export function czyMedicover(nazwa?: string | null): boolean {
  return /medicover/i.test(nazwa || '');
}

/** Dzisiejsza data w Polsce (RRRR-MM-DD). */
export function dzisPolska(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
}

/** Ostatni dzień miesiąca: przesuniecie 0 = bieżący, 1 = kolejny (RRRR-MM-DD). */
function koniecMiesiaca(dzis: string, przesuniecie: number): string {
  const [r, m] = dzis.split('-').map(Number);
  const d = new Date(Date.UTC(r, m + przesuniecie, 0));
  return d.toISOString().slice(0, 10);
}

/** Czy klubowicz może teraz przedłużyć karnet Medicover; jeśli nie – krótki powód do pokazania. */
export function medicoverPrzedluzenie(waznyDo: string | null | undefined, dzis: string = dzisPolska()): { mozna: boolean; powod?: string } {
  const wazny = (waznyDo || '').slice(0, 10);
  if (wazny && wazny >= koniecMiesiaca(dzis, 1)) {
    return { mozna: false, powod: `Karnet jest już ważny do końca kolejnego miesiąca (${wazny}).` };
  }
  const dzien = Number(dzis.slice(8, 10));
  if (dzien < 20 && wazny && wazny >= dzis) {
    return { mozna: false, powod: 'Karnet Medicover przedłużysz od 20. dnia miesiąca – do końca kolejnego miesiąca.' };
  }
  return { mozna: true };
}
