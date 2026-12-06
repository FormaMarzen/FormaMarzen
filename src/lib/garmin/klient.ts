// Garmin Connect – logowanie i zapytania (przeniesione 1:1 z aplikacji Hybrid Coach, FormaMarzen/hyrox).
// Nieoficjalna metoda: logowanie tak jak aplikacja Garmin Connect na iPhone (SSO + OAuth1 -> OAuth2).
// Hasło zawodnika jest używane tylko w chwili logowania i NIGDZIE nie jest zapisywane.
import 'server-only';
import crypto from 'node:crypto';

export type GarminOAuth1 = { oauth_token: string; oauth_token_secret: string; mfa_token?: string };
export type GarminOAuth2 = {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expires_in: number;
  refresh_token_expires_in?: number;
  expires_at: number;
  refresh_token_expires_at?: number;
  scope?: string;
  jti?: string;
};
export type GarminTokeny = { oauth1: GarminOAuth1; oauth2: GarminOAuth2 };
export type StanMfa = { cookies: Record<string, string>; csrf: string; signinQuery: string; email: string };

const USER_AGENT = 'GCM-iOS-5.7.2.1';
const SSO_BASE = 'https://sso.garmin.com/sso';
const SSO_EMBED = 'https://sso.garmin.com/sso/embed';
const CONNECT_API = 'https://connectapi.garmin.com';

function zapiszCiasteczka(sloik: Record<string, string>, res: Response) {
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const surowe = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
  if (surowe.length === 0) {
    const jeden = res.headers.get('set-cookie');
    if (jeden) surowe.push(...jeden.split(/,(?=\s*[A-Za-z0-9_\-]+=)/));
  }
  for (const c of surowe) {
    const pierwszy = c.split(';')[0]?.trim();
    if (!pierwszy) continue;
    const i = pierwszy.indexOf('=');
    if (i > 0) sloik[pierwszy.slice(0, i).trim()] = pierwszy.slice(i + 1).trim();
  }
}

const ciasteczka = (sloik: Record<string, string>) => Object.entries(sloik).map(([k, v]) => `${k}=${v}`).join('; ');

function oauthEnc(s: string): string {
  return encodeURIComponent(s).replace(/!/g, '%21').replace(/\*/g, '%2A').replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29');
}

function naglowekOAuth1(metoda: 'GET' | 'POST', pelnyUrl: string, ck: string, cs: string, tk?: string, ts?: string, cialo?: Record<string, string>): string {
  const u = new URL(pelnyUrl);
  const bazowy = `${u.origin}${u.pathname}`;
  const par: Record<string, string> = {
    oauth_consumer_key: ck,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_version: '1.0',
  };
  if (tk) par.oauth_token = tk;
  const pary: Array<[string, string]> = [];
  u.searchParams.forEach((v, k) => pary.push([oauthEnc(k), oauthEnc(v)]));
  for (const [k, v] of Object.entries(par)) pary.push([oauthEnc(k), oauthEnc(v)]);
  if (cialo) for (const [k, v] of Object.entries(cialo)) pary.push([oauthEnc(k), oauthEnc(v)]);
  pary.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const baza = `${metoda}&${oauthEnc(bazowy)}&${oauthEnc(pary.map(([k, v]) => `${k}=${v}`).join('&'))}`;
  const podpis = crypto.createHmac('sha1', `${oauthEnc(cs)}&${oauthEnc(ts || '')}`).update(baza).digest('base64');
  const h: Record<string, string> = { ...par, oauth_signature: podpis };
  return 'OAuth ' + Object.entries(h).map(([k, v]) => `${oauthEnc(k)}="${oauthEnc(v)}"`).join(', ');
}

async function daneKonsumenta(): Promise<{ ck: string; cs: string }> {
  try {
    const res = await fetch('https://thegarth.s3.amazonaws.com/oauth_consumer.json', { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      if (d?.consumer_key && d?.consumer_secret) return { ck: String(d.consumer_key), cs: String(d.consumer_secret) };
    }
  } catch { /* zapasowe niżej */ }
  return { ck: 'fc3e99d2-118c-44b8-8ae3-03370dde24c0', cs: 'E08WAR897WEy2knn7aFBrvegVAf0AFdWBBF' };
}

export async function odswiezOAuth2(oauth1: GarminOAuth1): Promise<GarminOAuth2> {
  const { ck, cs } = await daneKonsumenta();
  const url = `${CONNECT_API}/oauth-service/oauth/exchange/user/2.0`;
  const cialo: Record<string, string> = {};
  if (oauth1.mfa_token) cialo.mfa_token = oauth1.mfa_token;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: naglowekOAuth1('POST', url, ck, cs, oauth1.oauth_token, oauth1.oauth_token_secret, cialo),
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams(cialo).toString(),
  });
  if (!res.ok) throw new Error(`Garmin odrzucił odświeżenie dostępu (${res.status}). Połącz konto ponownie.`);
  const t = (await res.json()) as Record<string, unknown>;
  const teraz = Math.floor(Date.now() / 1000);
  const wygasa = Number(t.expires_in || 3600);
  const wygasaOdsw = Number(t.refresh_token_expires_in || 2592000);
  return {
    access_token: String(t.access_token || ''),
    refresh_token: t.refresh_token ? String(t.refresh_token) : undefined,
    token_type: String(t.token_type || 'Bearer'),
    expires_in: wygasa,
    refresh_token_expires_in: wygasaOdsw,
    expires_at: teraz + wygasa,
    refresh_token_expires_at: teraz + wygasaOdsw,
    scope: t.scope ? String(t.scope) : undefined,
    jti: t.jti ? String(t.jti) : undefined,
  };
}

async function biletNaTokeny(bilet: string): Promise<GarminTokeny> {
  const { ck, cs } = await daneKonsumenta();
  const par = new URLSearchParams({ ticket: bilet, 'login-url': SSO_EMBED, 'accepts-mfa-tokens': 'true' });
  const url = `${CONNECT_API}/oauth-service/oauth/preauthorized?${par.toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: naglowekOAuth1('GET', url, ck, cs), 'User-Agent': USER_AGENT, Accept: 'application/x-www-form-urlencoded, text/plain, */*' },
  });
  if (!res.ok) throw new Error(`Garmin nie potwierdził logowania (${res.status}).`);
  const p = new URLSearchParams((await res.text()).trim());
  const oauth1: GarminOAuth1 = {
    oauth_token: p.get('oauth_token') || '',
    oauth_token_secret: p.get('oauth_token_secret') || '',
    ...(p.get('mfa_token') ? { mfa_token: p.get('mfa_token') as string } : {}),
  };
  if (!oauth1.oauth_token || !oauth1.oauth_token_secret) throw new Error('Garmin nie wydał dostępu.');
  return { oauth1, oauth2: await odswiezOAuth2(oauth1) };
}

const csrf = (html: string) => (html.match(/name="_csrf"\s+value="([^"]+)"/i) || html.match(/value="([^"]+)"\s+name="_csrf"/i) || [])[1] || '';
const bilet = (html: string) => (html.match(/embed\?ticket=([A-Za-z0-9\-]+)/i) || html.match(/ticket=([A-Za-z0-9\-]+)/i) || [])[1] || null;

export async function zaloguj(email: string, haslo: string): Promise<{ status: 'ok'; tokeny: GarminTokeny } | { status: 'mfa'; stan: StanMfa }> {
  const sloik: Record<string, string> = {};
  const embed = await fetch(`${SSO_EMBED}?${new URLSearchParams({ id: 'gauth-widget', embedWidget: 'true', gauthHost: SSO_BASE })}`, { headers: { 'User-Agent': USER_AGENT } });
  zapiszCiasteczka(sloik, embed);
  const signinPar = new URLSearchParams({
    id: 'gauth-widget', embedWidget: 'true', gauthHost: SSO_EMBED, service: SSO_EMBED, source: SSO_EMBED,
    redirectAfterAccountLoginUrl: SSO_EMBED, redirectAfterAccountCreationUrl: SSO_EMBED,
  });
  const signinUrl = `${SSO_BASE}/signin?${signinPar.toString()}`;
  const get = await fetch(signinUrl, { headers: { 'User-Agent': USER_AGENT, Cookie: ciasteczka(sloik) } });
  zapiszCiasteczka(sloik, get);
  const token = csrf(await get.text());
  if (!token) throw new Error('Nie udało się otworzyć logowania Garmin. Spróbuj ponownie za chwilę.');
  const post = await fetch(signinUrl, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://sso.garmin.com', Referer: signinUrl, Cookie: ciasteczka(sloik) },
    body: new URLSearchParams({ username: email, password: haslo, embed: 'true', _csrf: token }).toString(),
  });
  zapiszCiasteczka(sloik, post);
  const html = await post.text();
  const b = bilet(html);
  if (b) return { status: 'ok', tokeny: await biletNaTokeny(b) };
  const tytul = ((html.match(/<title>([^<]+)<\/title>/i) || [])[1] || '').toLowerCase();
  if (tytul.includes('mfa') || /verifyMFA|loginEnterMfaCode|mfa-code/i.test(html)) {
    return { status: 'mfa', stan: { cookies: sloik, csrf: csrf(html) || token, signinQuery: signinPar.toString(), email } };
  }
  throw new Error('Nieprawidłowy e-mail lub hasło do Garmin Connect.');
}

export async function potwierdzMfa(kod: string, stan: StanMfa): Promise<GarminTokeny> {
  const sloik = { ...(stan.cookies || {}) };
  const url = `${SSO_BASE}/verifyMFA/loginEnterMfaCode?${stan.signinQuery}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://sso.garmin.com', Referer: url, Cookie: ciasteczka(sloik) },
    body: new URLSearchParams({ 'mfa-code': kod.trim(), embed: 'true', _csrf: stan.csrf, fromPage: 'setupEnterMfaCode' }).toString(),
  });
  const b = bilet(await res.text());
  if (!b) throw new Error('Nieprawidłowy lub wygasły kod. Sprawdź kod i spróbuj ponownie.');
  return biletNaTokeny(b);
}

export async function garminGet<T>(sciezka: string, accessToken: string): Promise<T | null> {
  try {
    const res = await fetch(sciezka.startsWith('http') ? sciezka : `${CONNECT_API}${sciezka}`, {
      headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': USER_AGENT, 'DI-Backend': 'connectapi.garmin.com', Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

// Jak garminGet, ale z kodem odpowiedzi (0 = brak połączenia) – żeby odróżnić „brak danych” od „za dużo zapytań / awaria”
export async function garminGetZeStatusem<T>(sciezka: string, accessToken: string): Promise<{ status: number; dane: T | null }> {
  try {
    const res = await fetch(sciezka.startsWith('http') ? sciezka : `${CONNECT_API}${sciezka}`, {
      headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': USER_AGENT, 'DI-Backend': 'connectapi.garmin.com', Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return { status: res.status, dane: null };
    const tekst = await res.text();
    return { status: res.status, dane: tekst ? (JSON.parse(tekst) as T) : null };
  } catch {
    return { status: 0, dane: null };
  }
}

// Ważny dostęp (odświeża, gdy wygasa za mniej niż 90 s)
export async function wazneTokeny(t: GarminTokeny): Promise<{ tokeny: GarminTokeny; zmienione: boolean }> {
  const teraz = Math.floor(Date.now() / 1000);
  if (t.oauth2?.access_token && t.oauth2.expires_at && t.oauth2.expires_at - 90 > teraz) return { tokeny: t, zmienione: false };
  return { tokeny: { oauth1: t.oauth1, oauth2: await odswiezOAuth2(t.oauth1) }, zmienione: true };
}
