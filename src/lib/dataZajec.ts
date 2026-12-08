// Data zajęć z klucza zapisu – jedna zasada dla całej aplikacji, taka sama jak w bazie (karnet_data_zajec).
//
// Klucz zapisu: „{id}_{DD/MM}” (grafik) albo „j_{id}_{DD/MM}” (zajęcia jednorazowe); starsze warianty:
// „{id}_{RRRR-MM-DD}”, „{id}_{DD/MM/RRRR}”, „{id}_{DD.MM}”. Data jest zawsze po ostatnim „_”.
//
// Gdy klucz nie ma roku („DD/MM”), rok wybieramy tak, żeby data leżała najbliżej dnia odniesienia –
// najwyżej pół roku przed nim albo po nim (np. 28.12 → „02/01” to styczeń następnego roku,
// a 05.01 → „30/12” to grudzień poprzedniego roku).

export type KluczZajec = { classId: string; jednorazowe: boolean; datePart: string };

export function rozbijKluczZajec(classKey?: string | null): KluczZajec {
  const k = classKey ? String(classKey) : '';
  const jednorazowe = k.startsWith('j_');
  const reszta = jednorazowe ? k.slice(2) : k;
  const i = reszta.lastIndexOf('_');
  if (i < 0) return { classId: reszta, jednorazowe, datePart: '' };
  return { classId: reszta.slice(0, i), jednorazowe, datePart: reszta.slice(i + 1) };
}

const DZIEN_MS = 24 * 60 * 60 * 1000;

function naDate(wzgledem?: Date | string | null): Date {
  if (wzgledem instanceof Date && !isNaN(wzgledem.getTime())) return wzgledem;
  if (typeof wzgledem === 'string' && wzgledem) {
    const d = new Date(wzgledem);
    if (!isNaN(d.getTime())) return d;
  }
  return new Date();
}

// Rok dla dnia „d/m” bez roku – najbliżej dnia odniesienia (domyślnie dziś).
export function rokDlaDnia(d: number, m: number, wzgledem?: Date | string | null): number {
  const ref = naDate(wzgledem);
  const dzien = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const rok = ref.getFullYear();
  const kand = new Date(rok, m - 1, d);
  if (kand.getTime() > dzien.getTime() + 183 * DZIEN_MS) return rok - 1;
  if (kand.getTime() < dzien.getTime() - 182 * DZIEN_MS) return rok + 1;
  return rok;
}

// Data zajęć (północ) z klucza zapisu albo z samej części z datą; null, gdy nie da się jej odczytać.
export function dataZajecZKlucza(classKeyLubData?: string | null, wzgledem?: Date | string | null): Date | null {
  const tekst = classKeyLubData ? String(classKeyLubData) : '';
  const s = tekst.includes('_') ? tekst.slice(tekst.lastIndexOf('_') + 1) : tekst;
  let r: RegExpMatchArray | null;
  if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    return new Date(Number(r[1]), Number(r[2]) - 1, Number(r[3]));
  }
  if ((r = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    const y = Number(r[3]);
    return new Date(y < 100 ? 2000 + y : y, Number(r[2]) - 1, Number(r[1]));
  }
  if ((r = s.match(/^(\d{1,2})[/.](\d{1,2})$/))) {
    const d = Number(r[1]), m = Number(r[2]);
    if (d < 1 || d > 31 || m < 1 || m > 12) return null;
    return new Date(rokDlaDnia(d, m, wzgledem), m - 1, d);
  }
  return null;
}
