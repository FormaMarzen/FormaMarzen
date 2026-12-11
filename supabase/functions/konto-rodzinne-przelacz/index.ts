// Konto rodzinne – część 2: przełączenie na konto innej osoby (funkcja Supabase, Deno).
// Tylko tu jest klucz serwera (Supabase dodaje go sam do każdej funkcji – nikt go nie wpisuje ani nie przesyła).
// Kroki: kto wywołuje (token) → czy ma aktywny dostęp do konta (baza) → nowa sesja logowania właściciela konta
// (link logowania bez wysyłania e-maila, od razu zamieniony na sesję) → zapis sesji i wpis do rejestru (baza).
// Wdrożenie: narzędzie Supabase „deploy_edge_function” (nazwa: konto-rodzinne-przelacz, verify_jwt: true).
import { createClient } from 'npm:@supabase/supabase-js@2';

const ADRES = Deno.env.get('SUPABASE_URL') ?? '';
const KLUCZ_SERWERA = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const KLUCZ_PUBLICZNY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function odpowiedz(dane: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(dane), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

// dane z tokenu (bez sprawdzania podpisu – podpis sprawdza Supabase przed wywołaniem funkcji i getUser poniżej)
function daneTokenu(token: string): Record<string, unknown> {
  try {
    const czesc = token.split('.')[1] ?? '';
    const tekst = atob(czesc.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((czesc.length + 3) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(tekst, (z) => z.charCodeAt(0))));
  } catch {
    return {};
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return odpowiedz({ ok: false, powod: 'Niedozwolona metoda.' }, 405);
  if (!ADRES || !KLUCZ_SERWERA || !KLUCZ_PUBLICZNY) return odpowiedz({ ok: false, powod: 'Brak konfiguracji serwera.' }, 500);

  const naglowek = req.headers.get('authorization') ?? '';
  const token = naglowek.toLowerCase().startsWith('bearer ') ? naglowek.slice(7).trim() : '';
  if (!token) return odpowiedz({ ok: false, powod: 'Zaloguj się ponownie.' }, 401);

  const opcje = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const serwer = createClient(ADRES, KLUCZ_SERWERA, opcje);

  try {
    // 1. kto wywołuje (sesja musi istnieć – getUser sprawdza ją w Supabase Auth)
    const { data: kto, error: bladKto } = await serwer.auth.getUser(token);
    const email = kto?.user?.email?.trim().toLowerCase() ?? '';
    if (bladKto || !email) return odpowiedz({ ok: false, powod: 'Zaloguj się ponownie.' }, 401);
    const sesjaWywolujacego = String(daneTokenu(token).session_id ?? '');

    let id = 0;
    try {
      id = Number((await req.json())?.id);
    } catch {
      id = 0;
    }
    if (!Number.isInteger(id) || id <= 0) return odpowiedz({ ok: false, powod: 'Nie wybrano konta.' }, 400);

    // 2. czy wolno przełączyć (baza: aktywny dostęp, nie konto służbowe, nie przełączenie w przełączeniu)
    const { data: start, error: bladStart } = await serwer.rpc('konto_rodzinne_przelacz_start', {
      p_id: id, p_email: email, p_sesja: sesjaWywolujacego || null,
    });
    if (bladStart) return odpowiedz({ ok: false, powod: 'Nie udało się sprawdzić dostępu. Spróbuj ponownie.' }, 500);
    if (!start?.ok) return odpowiedz({ ok: false, powod: start?.powod ?? 'Brak dostępu do tego konta.' });

    // 3. nowa sesja logowania właściciela konta (link logowania nie jest wysyłany e-mailem)
    const { data: link, error: bladLink } = await serwer.auth.admin.generateLink({ type: 'magiclink', email: start.email });
    const hash = link?.properties?.hashed_token;
    if (bladLink || !hash) return odpowiedz({ ok: false, powod: 'Nie udało się przełączyć konta. Spróbuj ponownie.' }, 500);
    const publiczny = createClient(ADRES, KLUCZ_PUBLICZNY, opcje);
    const { data: wej, error: bladWej } = await publiczny.auth.verifyOtp({ type: 'magiclink', token_hash: hash });
    const sesja = wej?.session;
    if (bladWej || !sesja?.access_token || !sesja?.refresh_token) {
      return odpowiedz({ ok: false, powod: 'Nie udało się przełączyć konta. Spróbuj ponownie.' }, 500);
    }
    const nowaSesja = String(daneTokenu(sesja.access_token).session_id ?? '');

    // 4. zapis sesji przełączenia + rejestr; gdy się nie uda – nowa sesja jest od razu wylogowana
    const { data: zapis, error: bladZapis } = await serwer.rpc('konto_rodzinne_przelacz_zapisz', {
      p_id: id, p_email: email, p_sesja: nowaSesja || null, p_sesja_zarzadzajacego: sesjaWywolujacego || null,
    });
    if (bladZapis || !zapis?.ok) {
      await serwer.auth.admin.signOut(sesja.access_token, 'local').catch(() => undefined);
      return odpowiedz({ ok: false, powod: zapis?.powod ?? 'Nie udało się przełączyć konta. Spróbuj ponownie.' });
    }

    return odpowiedz({
      ok: true,
      access_token: sesja.access_token,
      refresh_token: sesja.refresh_token,
      wlasciciel_id: start.wlasciciel_id,
      nazwa: start.nazwa,
    });
  } catch {
    return odpowiedz({ ok: false, powod: 'Nie udało się przełączyć konta. Spróbuj ponownie.' }, 500);
  }
});
