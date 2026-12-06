// Furtka dla starszych rozmów z trenerem AI: Claude zapamiętuje listę narzędzi łącznika z chwili rozpoczęcia rozmowy,
// więc narzędzia dodane później są w niej niewidoczne. Narzędzie szczegoly_treningu (jest od początku) przyjmuje
// w polu id wywołanie innego narzędzia: „@nazwa {json}” albo skrót „plik-7” / „pliki”.

export type WywolaniePosrednie = { nazwa: string; arg: Record<string, unknown> } | { blad: string };

export function rozpoznajWywolanie(idSurowe: string): WywolaniePosrednie | null {
  const id = String(idSurowe || '').trim();
  const plik = id.match(/^plik[\s:_-]*(\d+)$/i);
  if (plik) return { nazwa: 'pliki_zawodnika', arg: { id: Number(plik[1]) } };
  if (/^pliki$/i.test(id)) return { nazwa: 'pliki_zawodnika', arg: {} };
  if (!id.startsWith('@')) return null;
  const m = id.match(/^@([a-z_][a-z0-9_]*)\s*([\s\S]*)$/i);
  if (!m) return { blad: 'Nieprawidłowe wywołanie. Wzór: @nazwa_narzedzia {"parametr": wartość}, np. @pliki_zawodnika {"id": 7}.' };
  const reszta = m[2].trim();
  if (!reszta) return { nazwa: m[1], arg: {} };
  try {
    const arg = JSON.parse(reszta);
    if (!arg || typeof arg !== 'object' || Array.isArray(arg)) throw new Error('to nie obiekt');
    return { nazwa: m[1], arg: arg as Record<string, unknown> };
  } catch {
    return { blad: `Parametry po nazwie narzędzia muszą być obiektem JSON, np. @${m[1]} {"id": 7}.` };
  }
}

type OpisNarzedzia = { name: string; description: string; inputSchema?: { properties?: Record<string, { type?: string } | undefined> } };

// Sekcja na końcu raportu (pobierz_dane_hyrox): aktualna lista narzędzi i jak wywołać te, których rozmowa nie widzi.
export function sekcjaNarzedzi(narzedzia: OpisNarzedzia[]): string {
  const L = ['', '## Narzędzia łącznika (aktualna lista)',
    'Jeśli któregoś z nich nie masz na swojej liście narzędzi (rozmowa zaczęła się, zanim je dodano), wywołaj **szczegoly_treningu** '
    + 'z parametrem id = `@nazwa_narzedzia {"parametr": wartość}` – np. `@pliki_zawodnika {"id": 7}`, `@historia_biegow {"min_km": 25}`, '
    + '`@pliki_zawodnika` (lista). Skrót do pliku: id = `plik-7`. Wynik jest taki sam jak z samego narzędzia.'];
  for (const n of narzedzia) {
    const pola = Object.entries(n.inputSchema?.properties || {}).filter(([, v]) => v).map(([k, v]) => `${k}${v?.type ? ` (${v.type})` : ''}`);
    const zdanie = n.description.split(/(?<=\.)\s/)[0];
    L.push(`- **${n.name}**${pola.length ? ` – parametry: ${pola.join(', ')}` : ''}. ${zdanie}`);
  }
  return L.join('\n');
}
