/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Stravy to dowolny JSON */
// Strava – oficjalne łączenie kont (OAuth) i zapytania do API.
// Klucze aplikacji klubu są tylko w Vercelu: STRAVA_CLIENT_ID i STRAVA_CLIENT_SECRET.
// „stan” (state) w adresie logowania jest podpisany sekretem aplikacji: wskazuje zawodnika i wygasa po 20 minutach,
// więc nikt nie podłączy swojego konta Strava do cudzego zawodnika.
import 'server-only';
import crypto from 'node:crypto';

const STRONA = 'https://www.strava.com';
const API = 'https://www.strava.com/api/v3';
export const ZAKRES = 'read,activity:read_all';
const WAZNOSC_STANU_MS = 20 * 60 * 1000;

export type StravaTokeny = { access_token: string; refresh_token: string; expires_at: number };

export class BladStravy extends Error {
  kod: 'limit' | 'dostep' | 'inny';
  constructor(tekst: string, kod: 'limit' | 'dostep' | 'inny' = 'inny') { super(tekst); this.kod = kod; }
}

function ustawienia() {
  const id = (process.env.STRAVA_CLIENT_ID || '').trim();
  const sekret = (process.env.STRAVA_CLIENT_SECRET || '').trim();
  return { id, sekret, gotowe: !!id && !!sekret };
}
export const stravaSkonfigurowana = () => ustawienia().gotowe;

// ---------- podpisany stan ----------
const b64 = (b: Buffer) => b.toString('base64url');
const podpis = (tresc: string) => b64(crypto.createHmac('sha256', ustawienia().sekret).update(`strava-stan.${tresc}`).digest());

export function utworzStan(klientId: number, email: string): string {
  const tresc = b64(Buffer.from(JSON.stringify({ k: klientId, e: email, w: Date.now() + WAZNOSC_STANU_MS, n: b64(crypto.randomBytes(9)) })));
  return `${tresc}.${podpis(tresc)}`;
}

export function sprawdzStan(stan: string): { klientId: number; email: string } | null {
  const [tresc, pod] = String(stan || '').split('.');
  if (!tresc || !pod || !ustawienia().sekret) return null;
  const oczekiwany = Buffer.from(podpis(tresc));
  const podany = Buffer.from(pod);
  if (oczekiwany.length !== podany.length || !crypto.timingSafeEqual(oczekiwany, podany)) return null;
  try {
    const d = JSON.parse(Buffer.from(tresc, 'base64url').toString('utf8'));
    if (!d || typeof d.w !== 'number' || d.w < Date.now() || !Number(d.k) || typeof d.e !== 'string') return null;
    return { klientId: Number(d.k), email: d.e };
  } catch {
    return null;
  }
}

// ---------- logowanie ----------
export function adresLogowania(powrot: string, stan: string): string {
  const u = new URL(`${STRONA}/oauth/authorize`);
  u.searchParams.set('client_id', ustawienia().id);
  u.searchParams.set('redirect_uri', powrot);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('approval_prompt', 'auto');
  u.searchParams.set('scope', ZAKRES);
  u.searchParams.set('state', stan);
  return u.toString();
}

async function zapytanieTokenu(pola: Record<string, string>): Promise<any> {
  const { id, sekret } = ustawienia();
  const res = await fetch(`${STRONA}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: sekret, ...pola }).toString(),
    cache: 'no-store',
  });
  const dane = await res.json().catch(() => null);
  if (res.status === 429) throw new BladStravy('Strava chwilowo ogranicza liczbę zapytań – spróbuj za kwadrans.', 'limit');
  if (!res.ok || !dane?.access_token) throw new BladStravy('Strava odrzuciła połączenie – połącz konto ponownie.', 'dostep');
  return dane;
}

const naTokeny = (d: any): StravaTokeny => ({ access_token: String(d.access_token), refresh_token: String(d.refresh_token), expires_at: Number(d.expires_at) || 0 });

/** Wymiana jednorazowego kodu z powrotu na przepustkę + dane konta Strava. */
export async function wymienKod(kod: string): Promise<{ tokeny: StravaTokeny; sportowiec: { id: number; nazwa: string } }> {
  const d = await zapytanieTokenu({ code: kod, grant_type: 'authorization_code' });
  const a = d.athlete || {};
  if (!Number(a.id)) throw new BladStravy('Strava nie zwróciła konta zawodnika.', 'dostep');
  return { tokeny: naTokeny(d), sportowiec: { id: Number(a.id), nazwa: [a.firstname, a.lastname].filter(Boolean).join(' ').trim() || `Strava ${a.id}` } };
}

/** Przepustka ważna jeszcze co najmniej 5 minut (inaczej odświeżenie). */
export async function waznaPrzepustka(t: StravaTokeny): Promise<{ tokeny: StravaTokeny; zmienione: boolean }> {
  if (t.access_token && t.expires_at * 1000 > Date.now() + 5 * 60 * 1000) return { tokeny: t, zmienione: false };
  const d = await zapytanieTokenu({ refresh_token: t.refresh_token, grant_type: 'refresh_token' });
  return { tokeny: naTokeny(d), zmienione: true };
}

/** Odłączenie aplikacji klubu w Stravie (gdy się nie uda – trudno, i tak usuwamy przepustkę u nas). */
export async function odlaczWStravie(t: StravaTokeny): Promise<void> {
  await fetch(`${STRONA}/oauth/deauthorize`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access_token: t.access_token }).toString(),
    cache: 'no-store',
  }).catch(() => null);
}

/** GET do API Stravy; null = brak (404). Limit zapytań i brak dostępu jako BladStravy. */
export async function stravaGet<T = any>(sciezka: string, at: string): Promise<T | null> {
  const res = await fetch(`${API}${sciezka}`, { headers: { Authorization: `Bearer ${at}` }, cache: 'no-store' });
  if (res.status === 429) throw new BladStravy('Strava chwilowo ogranicza liczbę zapytań – reszta pobierze się przy następnym pobraniu.', 'limit');
  if (res.status === 401 || res.status === 403) throw new BladStravy('Strava nie daje dostępu do treningów – połącz konto ponownie (zaznacz zgodę na treningi).', 'dostep');
  if (res.status === 404) return null;
  if (!res.ok) throw new BladStravy(`Strava odpowiedziała błędem (${res.status}).`);
  return (await res.json()) as T;
}
