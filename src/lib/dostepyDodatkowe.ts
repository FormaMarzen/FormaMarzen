// Dostępy dodatkowe klubowicza (kolumna klienci.dostepy_dodatkowe), np. „HYROX Kraków”.
// To NIE jest karnet: bez ceny, rabatu, ciągłości i bufora. Daje prawo zapisu na wybrane zajęcia
// do podanej daty (włącznie), ale tylko obok aktywnego karnetu. Zapis na takie zajęcia nie zabiera wejścia,
// więc wypisanie z nich też go nie zwraca.

export type DostepDodatkowy = {
  id: string;
  nazwa: string;
  zajecia: string[];
  waznyDo: string; // RRRR-MM-DD
  dodano?: string;
};

const normalizuj = (tekst: string): string =>
  (tekst || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[\/\-\_\,\.\+\&\(\)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const tenSamTytul = (a: string, b: string): boolean => {
  const na = normalizuj(a);
  const nb = normalizuj(b);
  if (!na || !nb) return false;
  return na === nb || na.replace(/\s+/g, '') === nb.replace(/\s+/g, '');
};

export type KlientZDostepami = { dostepy_dodatkowe?: unknown; dostepyDodatkowe?: unknown } | null | undefined;

export function odczytajDostepy(klient: KlientZDostepami): DostepDodatkowy[] {
  let lista: unknown = klient?.dostepy_dodatkowe ?? klient?.dostepyDodatkowe ?? [];
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch { lista = []; }
  }
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object')
    .map(d => ({
      id: String(d.id || ''),
      nazwa: String(d.nazwa || ''),
      zajecia: Array.isArray(d.zajecia) ? d.zajecia.map(z => String(z)).filter(Boolean) : [],
      waznyDo: String(d.waznyDo || ''),
      dodano: d.dodano ? String(d.dodano) : undefined,
    }));
}

// Data zajęć w formacie RRRR-MM-DD (dla porównania z „ważny do”).
export function dostepObejmujeZajecia(klient: KlientZDostepami, tytulZajec: string, dataZajecISO: string): DostepDodatkowy | null {
  if (!tytulZajec || !dataZajecISO) return null;
  const data = dataZajecISO.slice(0, 10);
  return (
    odczytajDostepy(klient).find(
      d => !!d.waznyDo && data <= d.waznyDo && d.zajecia.some(z => tenSamTytul(z, tytulZajec))
    ) || null
  );
}

// Data zajęć z klucza „id_DD/MM” lub „id_RRRR-MM-DD” (rok z podanego, gdy klucz go nie ma).
export function dataZKluczaZajec(classKey: string, rok: number): string {
  const ostatni = String(classKey || '').lastIndexOf('_');
  const czesc = ostatni !== -1 ? String(classKey).substring(ostatni + 1) : String(classKey || '');
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(czesc)) {
    const [r, m, d] = czesc.split('-').map(Number);
    return `${r}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  if (czesc.includes('/')) {
    const [d, m] = czesc.split('/').map(Number);
    if (d && m) return `${rok}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return '';
}
