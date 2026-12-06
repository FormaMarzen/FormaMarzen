/* eslint-disable @typescript-eslint/no-explicit-any -- wiersze z bazy */
// Narzędzie pliki_zawodnika dla trenera AI: lista plików dodanych przez zawodnika i odczyt jednego pliku
// (FIT/GPX/TCX – analiza treningu, zdjęcia – obraz, pliki tekstowe – tekst). Tylko pliki tego zawodnika.
import 'server-only';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { analizujFit, analizujGpx, analizujTcx, opisPlikuTreningowego, rozszerzenie } from '@/lib/plikiTreningowe';

const BUCKET = 'hyrox-pliki';
const MAX_OBRAZ_B = 3_700_000; // po zakodowaniu (base64) poniżej 5 MB – limit obrazu dla Claude
const MAX_TEKST_ZN = 40_000;
const OBRAZY: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
const TEKSTOWE = new Set(['txt', 'csv', 'tsv', 'json', 'md', 'xml', 'log']);

type Tresc = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type WynikNarzedzia = { content: Tresc[]; isError?: boolean };

const tekst = (t: string, isError = false): WynikNarzedzia => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const rozmiarTxt = (b: any) => (!Number(b) ? '–' : Number(b) > 1048576 ? `${(Number(b) / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(Number(b) / 1024))} kB`);

function rodzajPliku(nazwa: string, typ: string | null): string {
  const r = rozszerzenie(nazwa);
  if (r === 'fit') return 'trening (FIT)';
  if (r === 'gpx') return 'trasa / trening (GPX)';
  if (r === 'tcx') return 'trening (TCX)';
  if (OBRAZY[r] || (typ || '').startsWith('image/')) return r === 'heic' || r === 'heif' ? 'zdjęcie HEIC (nieczytelne dla AI)' : 'zdjęcie / zrzut ekranu';
  if (r === 'pdf') return 'PDF';
  if (TEKSTOWE.has(r)) return 'tekst';
  return r ? `plik .${r}` : 'plik';
}

export async function plikiZawodnika(klientId: number, arg: Record<string, unknown>): Promise<WynikNarzedzia> {
  const db = supabaseSerwer();
  const id = Number(arg?.id);
  if (!arg?.id || !Number.isFinite(id)) {
    let q = db.from('hyrox_pliki').select('id, data, nazwa, typ_pliku, rozmiar').eq('klient_id', klientId);
    if (typeof arg?.od === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(arg.od)) q = q.gte('data', arg.od);
    if (typeof arg?.do === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(arg.do)) q = q.lte('data', arg.do);
    if (typeof arg?.szukaj === 'string' && arg.szukaj.trim()) q = q.ilike('nazwa', `%${arg.szukaj.trim().replace(/[%_\\]/g, m => `\\${m}`)}%`);
    const { data, error } = await q.order('data', { ascending: false }).order('id', { ascending: false }).limit(300);
    if (error) return tekst(`Nie udało się pobrać listy plików: ${error.message}`, true);
    const lista = (data as any[]) || [];
    if (!lista.length) return tekst('Zawodnik nie dodał (w tym zakresie) żadnych plików.');
    const L = [`# Pliki dodane przez zawodnika – ${lista.length}${lista.length === 300 ? ' (pierwsze 300, zawęź od/do/szukaj)' : ''}`,
      'Otwórz plik: pliki_zawodnika z parametrem id. Pliki FIT/GPX/TCX są analizowane (podsumowanie, kilometry, tętno, okrążenia, serie, zapis w czasie); zdjęcia przychodzą jako obraz.',
      '', '| ID | Dzień dodania | Nazwa | Rodzaj | Rozmiar |', '|---|---|---|---|---|'];
    for (const p of lista) L.push(`| ${p.id} | ${p.data} | ${String(p.nazwa || '').replace(/\|/g, '/')} | ${rodzajPliku(p.nazwa, p.typ_pliku)} | ${rozmiarTxt(p.rozmiar)} |`);
    return tekst(L.join('\n'));
  }

  const { data: p, error } = await db.from('hyrox_pliki').select('id, data, nazwa, sciezka, typ_pliku, rozmiar').eq('klient_id', klientId).eq('id', id).maybeSingle();
  if (error) return tekst(`Błąd odczytu: ${error.message}`, true);
  if (!p) return tekst(`Nie ma pliku o ID ${id} u tego zawodnika. Listę plików zwraca pliki_zawodnika bez parametrów.`, true);
  const nazwa = String(p.nazwa || p.sciezka);
  const r = rozszerzenie(nazwa) || rozszerzenie(p.sciezka);
  const naglowek = `Plik ID ${p.id}, dodany ${p.data}, ${rozmiarTxt(p.rozmiar)}.`;

  if (r === 'heic' || r === 'heif') return tekst(`${naglowek}\n„${nazwa}” to zdjęcie w formacie HEIC (iPhone) – nie da się go pokazać trenerowi AI. Poproś zawodnika o zrzut ekranu (PNG/JPG).`);
  if (r === 'pdf') return tekst(`${naglowek}\n„${nazwa}” to PDF – łącznik nie odczytuje jeszcze treści PDF. Poproś zawodnika o zrzut ekranu albo wklej treść w rozmowie.`);
  const obrazMime = OBRAZY[r] || (String(p.typ_pliku || '').match(/^image\/(jpeg|png|gif|webp)$/) ? p.typ_pliku : null);
  if (obrazMime && Number(p.rozmiar) > MAX_OBRAZ_B) return tekst(`${naglowek}\nZdjęcie „${nazwa}” jest za duże dla trenera AI (${rozmiarTxt(p.rozmiar)}, limit ok. 3,7 MB).`);
  if (!obrazMime && !['fit', 'gpx', 'tcx'].includes(r) && !TEKSTOWE.has(r)) return tekst(`${naglowek}\nNie umiem odczytać pliku „${nazwa}” (${rodzajPliku(nazwa, p.typ_pliku)}). Obsługiwane: FIT, GPX, TCX, zdjęcia JPG/PNG/GIF/WEBP i pliki tekstowe (TXT, CSV, JSON).`);

  const { data: blob, error: e2 } = await db.storage.from(BUCKET).download(p.sciezka);
  if (e2 || !blob) return tekst(`${naglowek}\nNie udało się pobrać pliku z magazynu: ${e2?.message || 'brak pliku'}.`, true);
  const bajty = new Uint8Array(await blob.arrayBuffer());

  if (obrazMime) {
    if (bajty.length > MAX_OBRAZ_B) return tekst(`${naglowek}\nZdjęcie „${nazwa}” jest za duże dla trenera AI.`);
    return { content: [{ type: 'text', text: `${naglowek} Zdjęcie / zrzut ekranu „${nazwa}”:` }, { type: 'image', data: Buffer.from(bajty).toString('base64'), mimeType: obrazMime }] };
  }
  if (TEKSTOWE.has(r)) {
    const t = new TextDecoder().decode(bajty);
    return tekst(`${naglowek}\n# „${nazwa}”\n\n${t.length > MAX_TEKST_ZN ? `${t.slice(0, MAX_TEKST_ZN)}\n… (ucięto, plik ma ${t.length} znaków)` : t}`);
  }
  try {
    const plik = r === 'fit' ? analizujFit(bajty) : r === 'gpx' ? analizujGpx(new TextDecoder().decode(bajty)) : analizujTcx(new TextDecoder().decode(bajty));
    return tekst(`${naglowek}\n${opisPlikuTreningowego(plik, nazwa)}`);
  } catch (e) {
    return tekst(`${naglowek}\nNie udało się odczytać „${nazwa}”: ${e instanceof Error ? e.message : 'błąd'}`, true);
  }
}
