// HYROX – połączenie ze Stravą (wywołuje przeglądarka zawodnika albo administratora).
// Akcje: adres (adres logowania w Stravie – zawodnik loguje się U STRAVY, hasło nie trafia do aplikacji),
//        pobierz (teraz), rozlacz (odłączenie w Stravie i usunięcie przepustki; pobrane treningi zostają).
import { NextResponse } from 'next/server';
import { isAdminEmail } from '@/lib/admin';
import { wywolujacy } from '@/lib/wywolujacy';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { odszyfruj } from '@/lib/garmin/szyfrowanie';
import { adresLogowania, utworzStan, stravaSkonfigurowana, odlaczWStravie, type StravaTokeny } from '@/lib/strava/klient';
import { pobierzStrava } from '@/lib/strava/pobieranie';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const blad = (tekst: string, status = 400) => NextResponse.json({ ok: false, blad: tekst }, { status });

export async function POST(request: Request) {
  const kto = await wywolujacy(request);
  if (!kto) return blad('Zaloguj się ponownie.', 401);
  let cialo: Record<string, unknown> = {};
  try { cialo = await request.json(); } catch { return blad('Nieprawidłowe zapytanie.'); }
  const akcja = String(cialo.akcja || '');
  const klientId = Number(cialo.klient_id || 0);
  if (!klientId) return blad('Brak zawodnika.');
  // administrator albo sam zawodnik z dostępem HYROX (sprawdza baza: czy_moj_hyrox)
  let moze = isAdminEmail(kto.email);
  if (!moze) {
    const { data } = await kto.db.rpc('czy_moj_hyrox', { p_klient_id: klientId });
    moze = data === true;
  }
  if (!moze) return blad('Brak uprawnień.', 403);

  try {
    if (akcja === 'adres') {
      if (cialo.zgoda !== true) return blad('Zaznacz zgodę na pobieranie treningów ze Stravy.');
      if (!stravaSkonfigurowana()) return blad('Połączenie ze Stravą nie jest jeszcze włączone (brak kluczy aplikacji Strava w Vercelu).', 503);
      const powrot = `${new URL(request.url).origin}/api/hyrox/strava/powrot`;
      return NextResponse.json({ ok: true, adres: adresLogowania(powrot, utworzStan(klientId, kto.email)) }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (akcja === 'pobierz') {
      const pobrano = await pobierzStrava(klientId);
      return NextResponse.json({ ok: true, pobrano });
    }

    if (akcja === 'rozlacz') {
      const db = supabaseSerwer();
      const { data: pol } = await db.from('hyrox_strava').select('tokeny').eq('klient_id', klientId).maybeSingle();
      if (pol) {
        try { await odlaczWStravie(odszyfruj<StravaTokeny>(pol.tokeny)); } catch { /* i tak usuwamy u nas */ }
        await db.from('hyrox_strava').delete().eq('klient_id', klientId);
      }
      return NextResponse.json({ ok: true, rozlaczono: true });
    }

    return blad('Nieznana akcja.');
  } catch (e) {
    return blad(e instanceof Error ? e.message : 'Błąd połączenia ze Stravą.', 502);
  }
}
