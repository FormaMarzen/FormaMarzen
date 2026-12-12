// Umowy 12M zawierane w aplikacji (tabela umowy, wzory w umowy_wzory, korekty w umowy_korekty).
// Zasady i zapis są w bazie: supabase/migrations/20261218090000_umowy_podpis.sql.
// Tu tylko odczyt, opisy po polsku i drobne pomocnicze obliczenia dla ekranów.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { WImieniu } from './kontoRodzinne';

export type RodzajUmowy = 'open' | 'ogolnorozwojowe';
export type TypUmowy = 'nowa' | 'przedluzenie' | 'zmiana';
export type StatusUmowy = 'do_podpisu' | 'podpisana' | 'anulowana';

export type Umowa = {
  id: number;
  klient_id: number | null;
  rodzaj: RodzajUmowy;
  typ: TypUmowy;
  status: StatusUmowy;
  wzor_id: number;
  cena_miesieczna: number | string;
  data_od: string;
  data_do: string;
  podpisz_do: string | null;
  utworzyl: string | null;
  utworzono_at: string;
  dane_uczestnika: { imie?: string; nazwisko?: string; email?: string; pesel?: string; nr_dowodu?: string; adres?: string } | null;
  tresc: string | null;
  tresc_sha256: string | null;
  zgoda_umowa: boolean | null;
  zgoda_start_przed_14_dni: boolean | null;
  oswiadczenie_dane_prawdziwe: boolean | null;
  podpisano_at: string | null;
  podpis_email: string | null;
  podpis_ip: string | null;
  podpis_urzadzenie: string | null;
  anulowano_at: string | null;
  anulowal: string | null;
  szczegoly?: Record<string, unknown> | null;
  /** konto rodzinne: kto podpisał, będąc przełączonym na konto właściciela (ustawia baza) */
  w_imieniu?: WImieniu | null;
};

export type KorektaUmowy = {
  id: number;
  umowa_id: number;
  zmieniono_at: string;
  zmienil: string | null;
  stare: { pesel?: string | null; nr_dowodu?: string | null; adres?: string | null; kod_pocztowy?: string | null; miejscowosc?: string | null };
  nowe: { pesel?: string | null; nr_dowodu?: string | null; adres?: string | null; kod_pocztowy?: string | null; miejscowosc?: string | null };
};

export const NAZWA_RODZAJU: Record<RodzajUmowy, string> = {
  open: 'Umowa 12M – OPEN',
  ogolnorozwojowe: 'Umowa 12M – Ogólnorozwojowe, Tabata, Rozciąganie',
};

export const NAZWA_TYPU: Record<TypUmowy, string> = {
  nowa: 'Nowa umowa',
  przedluzenie: 'Przedłużenie',
  zmiana: 'Zmiana rodzaju (nowa umowa)',
};

// Treść trzech zgód – ta sama na ekranie i w PDF.
export const ZGODA_UMOWA = 'Zapoznałem(-am) się z treścią umowy i Regulaminem klubu Forma Marzeń i akceptuję je.';
export const ZGODA_START = 'Żądam rozpoczęcia usług przed upływem 14 dni od zawarcia umowy. Wiem, że jeśli odstąpię od umowy w tym czasie, zapłacę za usługi wykonane do chwili odstąpienia.';
export const OSWIADCZENIE_DANE = 'Oświadczam, że podane przeze mnie dane (imię i nazwisko, PESEL, numer dowodu osobistego, adres) są prawdziwe i dotyczą mnie.';

const STREFA = 'Europe/Warsaw';

/** RRRR-MM-DD → DD.MM.RRRR */
export function dataPL(iso?: string | null): string {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/** Data i godzina w czasie polskim, np. 09.12.2026, 14:05 */
export function dataICzasPL(iso?: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pl-PL', { timeZone: STREFA, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 289 → „289,00 zł” */
export function cenaPL(cena: number | string | null | undefined): string {
  const n = Number(cena);
  return Number.isFinite(n) ? `${n.toFixed(2).replace('.', ',')} zł` : '';
}

/** Umowa czeka na podpis i czas na podpis jeszcze nie minął. */
export function czekaNaPodpis(u: Pick<Umowa, 'status' | 'podpisz_do'>, teraz: number = Date.now()): boolean {
  return u.status === 'do_podpisu' && (!u.podpisz_do || new Date(u.podpisz_do).getTime() > teraz);
}

/** Opis stanu umowy do plakietki. */
export function opisStanu(u: Umowa, teraz: number = Date.now()): { tekst: string; stan: 'podpisana' | 'do_podpisu' | 'przepadla' | 'anulowana' } {
  if (u.status === 'podpisana') return { tekst: `Podpisana ${dataICzasPL(u.podpisano_at)}`, stan: 'podpisana' };
  if (u.status === 'anulowana') return { tekst: 'Anulowana', stan: 'anulowana' };
  if (czekaNaPodpis(u, teraz)) return { tekst: `Czeka na podpis do ${dataICzasPL(u.podpisz_do)}`, stan: 'do_podpisu' };
  return { tekst: 'Czas na podpis minął', stan: 'przepadla' };
}

/** Pierwszy dzień następnego miesiąca (czas polski), RRRR-MM-DD – domyślny początek nowej umowy. */
export function pierwszyDzienNastepnegoMiesiaca(teraz: Date = new Date()): string {
  const [r, m] = teraz.toLocaleDateString('sv-SE', { timeZone: STREFA }).split('-').map(Number);
  const nr = m === 12 ? r + 1 : r;
  const nm = m === 12 ? 1 : m + 1;
  return `${nr}-${String(nm).padStart(2, '0')}-01`;
}

/** Rodzaj umowy rozpoznany z nazwy karnetu (OPEN albo Ogólnorozwojowe/Tabata/Rozciąganie). */
export function rodzajZNazwyKarnetu(nazwa?: string | null): RodzajUmowy {
  const n = String(nazwa || '').toLowerCase();
  return /og[oó]lno|tabata|rozci[aą]g/.test(n) ? 'ogolnorozwojowe' : 'open';
}

/** Karnet umowy klubowicza (z karnetyKlubowicza), żeby podpowiedzieć cenę i rodzaj nowej umowy. */
export function karnetUmowyKlienta(karnety: unknown): { nazwa: string; cena: number | null; rodzaj: RodzajUmowy } | null {
  const lista = Array.isArray(karnety) ? karnety : [];
  const k = (lista as Array<Record<string, unknown> | null>).find(x => !!x && (x.isContract12M === true || x.isContract12M === 'true' || /umowa/i.test(String(x.nazwa || ''))));
  if (!k) return null;
  const cena = Number(String(k.cena ?? '').replace(',', '.').replace(/[^0-9.]/g, ''));
  return { nazwa: String(k.nazwa || ''), cena: Number.isFinite(cena) && cena > 0 ? cena : null, rodzaj: rodzajZNazwyKarnetu(String(k.nazwa || '')) };
}

export async function wczytajUmowyKlienta(supabase: SupabaseClient, klientId: number): Promise<{ umowy: Umowa[]; korekty: KorektaUmowy[] }> {
  const { data, error } = await supabase.from('umowy').select('*').eq('klient_id', klientId).order('utworzono_at', { ascending: false });
  if (error) throw error;
  const umowy = (data || []) as Umowa[];
  const podpisane = umowy.filter(u => u.status === 'podpisana').map(u => u.id);
  if (podpisane.length === 0) return { umowy, korekty: [] };
  const { data: kor, error: e2 } = await supabase.from('umowy_korekty').select('*').in('umowa_id', podpisane).order('zmieniono_at', { ascending: true });
  if (e2) throw e2;
  return { umowy, korekty: (kor || []) as KorektaUmowy[] };
}

/** Opis jednej korekty: tylko pola, które się zmieniły. */
export function opisKorekty(k: KorektaUmowy): string[] {
  const nazwy: Record<string, string> = { pesel: 'PESEL', nr_dowodu: 'Nr dowodu osobistego', adres: 'Adres', kod_pocztowy: 'Kod pocztowy', miejscowosc: 'Miejscowość' };
  const wynik: string[] = [];
  for (const pole of ['pesel', 'nr_dowodu', 'adres', 'kod_pocztowy', 'miejscowosc'] as const) {
    const a = k.stare?.[pole] ?? '';
    const b = k.nowe?.[pole] ?? '';
    if (a !== b) wynik.push(`${nazwy[pole]}: ${a || '—'} → ${b || '—'}`);
  }
  return wynik;
}

/** Tekst błędu do pokazania na ekranie. */
export function komunikatBledu(e: unknown, domyslny: string): string {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') return (e as { message: string }).message || domyslny;
  return domyslny;
}

export function nazwaPlikuUmowy(u: Umowa): string {
  const kto = [u.dane_uczestnika?.nazwisko, u.dane_uczestnika?.imie].filter(Boolean).join('_') || `klient_${u.klient_id}`;
  const bez = kto.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/[^A-Za-z0-9_-]+/g, '_');
  return `Umowa_12M_${bez}_${u.data_od}.pdf`;
}
