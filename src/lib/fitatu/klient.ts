/* eslint-disable @typescript-eslint/no-explicit-any -- odpowiedzi Fitatu to dowolny JSON */
// Nieoficjalny klient Fitatu (to samo API, którego używa aplikacja webowa Fitatu).
// Fitatu nie ma publicznego API – adresy i nagłówki pochodzą z otwartych bibliotek (fitatu_library, fitatu-cli, fitatu-sdk)
// i mogą się zmienić bez ostrzeżenia. Hasło służy tylko do zalogowania i NIE jest zapisywane – zapisujemy „przepustkę” (tokeny).
import 'server-only';

const BAZA = 'https://pl-pl.fitatu.com/api';

const NAGLOWKI: Record<string, string> = {
  'API-Key': 'FITATU-MOBILE-APP',
  'API-Secret': 'PYRXtfs88UDJMuCCrNpLV',
  'APP-UUID': '64c2d1b0-c8ad-11e8-8956-0242ac120008',
  'APP-OS': 'FITATU-WEB',
  'APP-Version': '4.13.1',
  'APP-Locale': 'pl_PL',
  'APP-SearchLocale': 'pl_PL',
  'APP-StorageLocale': 'pl_PL',
  'APP-Timezone': 'Europe/Warsaw',
  'APP-Location-Country': 'PL',
  Accept: 'application/json; version=v3',
  'Accept-Language': 'pl-PL,pl;q=0.9',
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

export type FitatuTokeny = {
  token: string;
  refresh_token: string;
  uid: string;
  klaster?: string | null; // wariant nagłówka API-Cluster, który zadziałał (zapamiętany po pierwszym pobraniu)
};

export class BladFitatu extends Error {
  constructor(message: string, public status = 0) { super(message); }
}

// Zawartość tokenu JWT (bez sprawdzania podpisu – potrzebujemy tylko id użytkownika i czasu ważności)
function trescJwt(token: string): Record<string, any> {
  try {
    const czesc = token.split('.')[1] || '';
    return JSON.parse(Buffer.from(czesc.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return {};
  }
}
const idUzytkownika = (token: string): string => {
  const t = trescJwt(token);
  const id = t.user_id ?? t.uid ?? t.id ?? t.sub;
  return id === undefined || id === null ? '' : String(id);
};
export const tokenWazny = (token: string, zapasSek = 300): boolean => {
  const exp = Number(trescJwt(token).exp || 0);
  return exp > 0 && exp * 1000 - Date.now() > zapasSek * 1000;
};

async function zapytanie(metoda: 'GET' | 'POST', sciezka: string, opcje: { cialo?: unknown; token?: string; klaster?: string | null } = {}) {
  const naglowki: Record<string, string> = { ...NAGLOWKI };
  if (opcje.cialo !== undefined) naglowki['Content-Type'] = 'application/json';
  if (opcje.token) naglowki.Authorization = `Bearer ${opcje.token}`;
  if (opcje.klaster) naglowki['API-Cluster'] = opcje.klaster;
  let res: Response;
  try {
    res = await fetch(`${BAZA}${sciezka}`, {
      method: metoda, headers: naglowki, redirect: 'manual', cache: 'no-store',
      body: opcje.cialo !== undefined ? JSON.stringify(opcje.cialo) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new BladFitatu('Brak połączenia z Fitatu – spróbuj później.');
  }
  const tekst = await res.text();
  let json: any = null;
  try { json = tekst ? JSON.parse(tekst) : null; } catch { json = null; }
  return { status: res.status, json, html: !json && /<html/i.test(tekst) };
}

export async function zalogujFitatu(email: string, haslo: string): Promise<FitatuTokeny> {
  const r = await zapytanie('POST', '/login', { cialo: { _username: email, _password: haslo } });
  if (r.status === 401 || r.status === 422 || r.status === 400) throw new BladFitatu('Nieprawidłowy e-mail lub hasło do Fitatu. (Konto założone przez Apple, Google lub Facebook nie ma hasła – ustaw je w Fitatu opcją „Nie pamiętam hasła”.)', r.status);
  if (r.status === 403 && r.html) throw new BladFitatu('Fitatu zablokowało logowanie z serwera (zabezpieczenie przed robotami). Spróbuj ponownie później.', 403);
  if (r.status === 429) throw new BladFitatu('Fitatu chwilowo ogranicza liczbę logowań – spróbuj za kilka minut.', 429);
  const token = r.json?.token, refresh = r.json?.refresh_token;
  if (r.status >= 300 || !token || !refresh) throw new BladFitatu(`Fitatu nie zalogowało (kod ${r.status}).`, r.status);
  const uid = idUzytkownika(token);
  if (!uid) throw new BladFitatu('Fitatu nie zwróciło identyfikatora użytkownika.');
  return { token, refresh_token: refresh, uid, klaster: null };
}

// Odnowienie przepustki (token ważny ok. 1 godziny; refresh_token Fitatu nie zmienia)
export async function waznaPrzepustka(t: FitatuTokeny): Promise<{ tokeny: FitatuTokeny; zmienione: boolean }> {
  if (tokenWazny(t.token)) return { tokeny: t, zmienione: false };
  const r = await zapytanie('POST', '/token/refresh', { cialo: { refresh_token: t.refresh_token } });
  if (r.status === 401 || r.status === 400 || r.status === 422) throw new BladFitatu('Połączenie z Fitatu wygasło – połącz konto ponownie.', r.status);
  if (r.status >= 300 || !r.json?.token) throw new BladFitatu(`Nie udało się odnowić połączenia z Fitatu (kod ${r.status}).`, r.status);
  return { tokeny: { ...t, token: r.json.token, refresh_token: r.json.refresh_token || t.refresh_token }, zmienione: true };
}

export type DzienFitatu = { kcal: number; bialko: number; wegle: number; tluszcz: number; blonnik: number; pozycji: number };

const liczba = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// Suma wszystkich posiłków dnia (dietPlan -> posiłek -> items[]: energy, protein, carbohydrate, fat, fiber)
export function sumaDnia(json: any): DzienFitatu {
  const s: DzienFitatu = { kcal: 0, bialko: 0, wegle: 0, tluszcz: 0, blonnik: 0, pozycji: 0 };
  const plan = json?.dietPlan && typeof json.dietPlan === 'object' ? json.dietPlan : {};
  for (const posilek of Object.values<any>(plan)) {
    const pozycje: any[] = Array.isArray(posilek?.items) ? posilek.items : [];
    for (const p of pozycje) {
      if (p?.deletedAt) continue;
      s.kcal += liczba(p?.energy);
      s.bialko += liczba(p?.protein);
      s.wegle += liczba(p?.carbohydrate);
      s.tluszcz += liczba(p?.fat);
      s.blonnik += liczba(p?.fiber);
      s.pozycji++;
    }
  }
  return s;
}

// Jeden dzień dziennika. Nagłówek API-Cluster różni się między wersjami aplikacji – próbujemy znanych wariantów
// i zapamiętujemy ten, który działa.
export async function dzienDziennika(t: FitatuTokeny, data: string): Promise<{ dzien: DzienFitatu | null; klaster: string | null }> {
  const warianty = t.klaster !== undefined && t.klaster !== null ? [t.klaster] : [`pl-pl${t.uid}`, '', 'pl-pl0'];
  let ostatni = 0;
  for (const k of warianty) {
    const r = await zapytanie('GET', `/diet-and-activity-plan/${encodeURIComponent(t.uid)}/day/${data}`, { token: t.token, klaster: k || null });
    if (r.status === 200 && r.json) return { dzien: sumaDnia(r.json), klaster: k };
    if (r.status === 404) return { dzien: null, klaster: k };
    if (r.status === 401) throw new BladFitatu('Połączenie z Fitatu wygasło – połącz konto ponownie.', 401);
    if (r.status === 403 && r.html) throw new BladFitatu('Fitatu zablokowało pobieranie z serwera (zabezpieczenie przed robotami).', 403);
    if (r.status === 429) throw new BladFitatu('Fitatu chwilowo ogranicza liczbę zapytań – dokończymy przy następnym pobraniu.', 429);
    ostatni = r.status;
  }
  throw new BladFitatu(`Fitatu nie oddało dziennika posiłków (kod ${ostatni}).`, ostatni);
}
