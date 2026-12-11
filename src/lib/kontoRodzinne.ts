// Konto rodzinne – część 1: zaproszenia, akceptacja, zakończenie, rejestr decyzji (funkcje w bazie konto_rodzinne_*).
// Klubowicz prosi o dostęp do konta innej osoby; ta osoba akceptuje (z oświadczeniem) albo odrzuca.
// Część 2: przełączanie na konto tej osoby (funkcja Supabase „konto-rodzinne-przelacz” tworzy prawdziwą sesję logowania
// właściciela konta; własna sesja czeka w pamięci przeglądarki na „Wróć na swoje konto”).

import type { SupabaseClient } from '@supabase/supabase-js';

export type KontoRodzinneStatus =
  | 'zaproszenie' | 'aktywne' | 'odrzucone' | 'anulowane' | 'wygasle' | 'wycofane' | 'zrezygnowano' | 'usuniete';

export type KontoRodzinneOsoba = { id: number; imie?: string | null; nazwisko?: string | null; avatarUrl?: string | null };

export type KontoRodzinnePowiazanie = {
  id: number;
  status: KontoRodzinneStatus;
  utworzono_at: string;
  wygasa_at: string;
  zaakceptowano_at?: string | null;
  zakonczono_at?: string | null;
  osoba: KontoRodzinneOsoba | null;
};

export type KontoRodzinneListy = {
  ok: boolean;
  powod?: string;
  moje_konto: KontoRodzinnePowiazanie[]; // kto ma dostęp (albo prosi o dostęp) do mojego konta
  zarzadzam: KontoRodzinnePowiazanie[];  // do czyich kont mam dostęp (albo o niego proszę)
  sluzbowe?: boolean;                    // konto administratora albo trenera – nie można dać do niego dostępu
};

export type KontoRodzinneWpis = { id: number; powiazanie_id: number; akcja: string; opis: string; kto: string; utworzono_at: string };

type Wynik = { ok: boolean; powod?: string; status?: string; id?: number };

export const OSWIADCZENIE_KONTA_RODZINNEGO =
  'Oświadczam, że przekazuję tej osobie decydowanie moim kontem w aplikacji Forma Marzeń i odpowiadam za jej działania na moim koncie. Mogę w każdej chwili wycofać dostęp.';

export const NAZWA_STATUSU: Record<KontoRodzinneStatus, string> = {
  zaproszenie: 'czeka na odpowiedź',
  aktywne: 'aktywny dostęp',
  odrzucone: 'odrzucone',
  anulowane: 'prośba anulowana',
  wygasle: 'prośba wygasła',
  wycofane: 'dostęp wycofany',
  zrezygnowano: 'rezygnacja z dostępu',
  usuniete: 'usunięte przez administratora',
};

export function nazwaOsoby(o: KontoRodzinneOsoba | null | undefined): string {
  if (!o) return 'Usunięte konto';
  const n = [o.imie, o.nazwisko].map(x => String(x || '').trim()).filter(Boolean).join(' ');
  return n || `Klubowicz #${o.id}`;
}

export const otwarte = (p: KontoRodzinnePowiazanie) => p.status === 'zaproszenie' || p.status === 'aktywne';

function blad(error: { message?: string } | null, data: unknown): Wynik {
  if (error) return { ok: false, powod: error.message || 'Nie udało się. Spróbuj ponownie.' };
  const w = (data || {}) as Wynik;
  return w.ok ? w : { ok: false, powod: w.powod || 'Nie udało się. Spróbuj ponownie.' };
}

/** Moje powiązania; null, gdy baza jeszcze nie ma konta rodzinnego (np. nowa strona przed zmianą w bazie). */
export async function pobierzMoje(supabase: SupabaseClient): Promise<KontoRodzinneListy | null> {
  const { data, error } = await supabase.rpc('konto_rodzinne_moje');
  if (error || !data || !(data as KontoRodzinneListy).ok) return null;
  const d = data as KontoRodzinneListy;
  return { ...d, moje_konto: d.moje_konto || [], zarzadzam: d.zarzadzam || [] };
}

/** Powiązania klienta – tylko administrator. */
export async function pobierzAdmin(supabase: SupabaseClient, klientId: number): Promise<KontoRodzinneListy | null> {
  const { data, error } = await supabase.rpc('konto_rodzinne_admin', { p_klient_id: klientId });
  if (error || !data || !(data as KontoRodzinneListy).ok) return null;
  const d = data as KontoRodzinneListy;
  return { ...d, moje_konto: d.moje_konto || [], zarzadzam: d.zarzadzam || [] };
}

export async function szukajOsob(supabase: SupabaseClient, tekst: string): Promise<KontoRodzinneOsoba[]> {
  const { data, error } = await supabase.rpc('konto_rodzinne_szukaj', { p_tekst: tekst });
  if (error || !Array.isArray(data)) return [];
  return data as KontoRodzinneOsoba[];
}

export async function popros(supabase: SupabaseClient, wlascicielId: number): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_popros', { p_wlasciciel_id: wlascicielId });
  return blad(error, data);
}

export async function odpowiedz(supabase: SupabaseClient, id: number, akceptuj: boolean, oswiadczenie: boolean): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_odpowiedz', { p_id: id, p_akceptuj: akceptuj, p_oswiadczenie: oswiadczenie });
  return blad(error, data);
}

export async function zakoncz(supabase: SupabaseClient, id: number): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_zakoncz', { p_id: id });
  return blad(error, data);
}

export async function usunAdmin(supabase: SupabaseClient, id: number): Promise<Wynik> {
  const { data, error } = await supabase.rpc('konto_rodzinne_admin_usun', { p_id: id });
  return blad(error, data);
}

export async function pobierzRejestr(supabase: SupabaseClient, klientId?: number): Promise<KontoRodzinneWpis[]> {
  const { data, error } = await supabase.rpc('konto_rodzinne_rejestr', klientId ? { p_klient_id: klientId } : {});
  if (error || !Array.isArray(data)) return [];
  return data as KontoRodzinneWpis[];
}

// ===== Część 2: przełączanie kont =====

const KLUCZ_POWROTU = 'fm_konto_rodzinne_powrot';

/** Własna sesja zapamiętana na czas przełączenia na cudze konto. */
type Powrot = { access_token: string; refresh_token: string; nazwa?: string; ts?: number };

function czytajPowrot(): Powrot | null {
  try {
    const p = JSON.parse(localStorage.getItem(KLUCZ_POWROTU) || 'null');
    return p && typeof p.access_token === 'string' && typeof p.refresh_token === 'string' ? p : null;
  } catch {
    return null;
  }
}

function usunPowrot() {
  try { localStorage.removeItem(KLUCZ_POWROTU); } catch { /* bez pamięci przeglądarki */ }
}

/** Sprzątanie: zapamiętana własna sesja, gdy baza mówi, że to nie jest przełączenie (np. ponowne logowanie). */
export const zapomnijPowrot = usunPowrot;

/** Czy na tym urządzeniu trwa przełączenie na cudze konto (szybkie sprawdzenie bez bazy). */
export function jestPrzelaczony(): boolean {
  if (typeof window === 'undefined') return false;
  return czytajPowrot() !== null;
}

export type StanPrzelaczenia =
  | { stan: 'brak' }
  | { stan: 'niedostepne' }   // baza bez części 2 albo chwilowy błąd – nic nie zmieniamy
  | { stan: 'zakonczona' }    // dostęp wycofany / sesja zakończona – trzeba wrócić na swoje konto
  | { stan: 'aktywna'; wlasciciel: KontoRodzinneOsoba | null; zarzadzajacy: KontoRodzinneOsoba | null; powiazanieId: number };

/** Stan bieżącej sesji według bazy (czy to przełączenie na cudze konto). */
export async function stanPrzelaczenia(supabase: SupabaseClient): Promise<StanPrzelaczenia> {
  const { data, error } = await supabase.rpc('konto_rodzinne_sesja');
  if (error) {
    const e = error as { code?: string; hint?: string };
    if (e.code === 'PT401' || e.hint === 'konto_rodzinne_zakonczone') return { stan: 'zakonczona' };
    return { stan: 'niedostepne' };
  }
  const d = (data || {}) as { ok?: boolean; przelaczony?: boolean; aktywna?: boolean; powiazanie_id?: number;
    wlasciciel?: KontoRodzinneOsoba | null; zarzadzajacy?: KontoRodzinneOsoba | null };
  if (!d.ok) return { stan: 'niedostepne' };
  if (!d.przelaczony) return { stan: 'brak' };
  if (!d.aktywna) return { stan: 'zakonczona' };
  return { stan: 'aktywna', wlasciciel: d.wlasciciel || null, zarzadzajacy: d.zarzadzajacy || null, powiazanieId: Number(d.powiazanie_id) };
}

/** Przełączenie na konto osoby, do której mam aktywny dostęp. Po sukcesie trzeba przeładować aplikację. */
export async function przelaczNaKonto(supabase: SupabaseClient, id: number): Promise<Wynik> {
  if (czytajPowrot()) return { ok: false, powod: 'Najpierw wróć na swoje konto.' };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token || !session?.refresh_token) return { ok: false, powod: 'Zaloguj się ponownie.' };

  const { data, error } = await supabase.functions.invoke('konto-rodzinne-przelacz', { body: { id } });
  const d = (data || {}) as { ok?: boolean; powod?: string; access_token?: string; refresh_token?: string; nazwa?: string };
  if (error || !d.ok || !d.access_token || !d.refresh_token) {
    let powod = d.powod;
    const kontekst = (error as { context?: Response } | null)?.context;
    if (!powod && kontekst && typeof kontekst.json === 'function') {
      try { powod = (await kontekst.json())?.powod; } catch { /* odpowiedź bez treści */ }
    }
    return { ok: false, powod: powod || 'Nie udało się przełączyć konta. Spróbuj ponownie.' };
  }

  try {
    localStorage.setItem(KLUCZ_POWROTU, JSON.stringify({
      access_token: session.access_token, refresh_token: session.refresh_token, nazwa: d.nazwa || '', ts: Date.now(),
    } satisfies Powrot));
  } catch {
    // bez pamięci przeglądarki nie da się bezpiecznie wrócić – nie przełączamy
    return { ok: false, powod: 'Przeglądarka nie pozwala zapamiętać Twojego konta. Przełączenie jest niemożliwe.' };
  }
  const { error: bladSesji } = await supabase.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token });
  if (bladSesji) {
    usunPowrot();
    await supabase.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token }).catch(() => undefined);
    return { ok: false, powod: 'Nie udało się przełączyć konta. Spróbuj ponownie.' };
  }
  return { ok: true };
}

/**
 * „Wróć na swoje konto”: kończy przełączenie (rejestr, sesja skasowana) i przywraca własną sesję.
 * false = własnej sesji nie dało się przywrócić – trzeba zalogować się ponownie.
 */
export async function wrocNaSwojeKonto(supabase: SupabaseClient): Promise<boolean> {
  const powrot = czytajPowrot();
  try { await supabase.rpc('konto_rodzinne_powrot'); } catch { /* zakończona sesja – i tak wracamy */ }
  usunPowrot();
  if (powrot) {
    const { error } = await supabase.auth.setSession({ access_token: powrot.access_token, refresh_token: powrot.refresh_token });
    if (!error) return true;
  }
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
  return false;
}

// ===================== Część 3: ślad „X w imieniu Y” (płatności, umowy) =====================
// Kolumnę w_imieniu ustawia wyłącznie baza – gdy działała osoba przełączona na cudze konto.
export type WImieniu = {
  kto?: string | null;
  kto_id?: number | null;
  wlasciciel?: string | null;
  wlasciciel_id?: number | null;
  powiazanie_id?: number | null;
};

// „Jan Kowalski w imieniu Anny Nowak (konto rodzinne)” albo null, gdy działał sam właściciel konta
export function opisWImieniu(w: unknown): string | null {
  if (!w || typeof w !== 'object') return null;
  const x = w as WImieniu;
  const kto = String(x.kto || '').trim();
  if (!kto) return null;
  const wlasciciel = String(x.wlasciciel || '').trim();
  return wlasciciel ? `${kto} w imieniu ${wlasciciel} (konto rodzinne)` : `${kto} (konto rodzinne)`;
}
