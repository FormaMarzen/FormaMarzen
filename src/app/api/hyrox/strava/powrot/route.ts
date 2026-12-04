// HYROX – powrót ze Stravy po zgodzie zawodnika (adres podany Stravie jako „redirect_uri”).
// Sprawdza podpisany stan (który zawodnik, kto kliknął, ważność 20 min), wymienia kod na przepustkę,
// zapisuje ją zaszyfrowaną (tylko serwer), pobiera pierwsze treningi i wraca do zakładki HYROX.
import { NextResponse } from 'next/server';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { mozeZarzadzac } from '@/lib/garmin/uprawnienia';
import { zaszyfruj } from '@/lib/garmin/szyfrowanie';
import { sprawdzStan, wymienKod } from '@/lib/strava/klient';
import { pobierzStrava } from '@/lib/strava/pobieranie';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const u = new URL(request.url);
  const wroc = (wynik: string, klientId?: number) =>
    NextResponse.redirect(new URL(`/hyrox?strava=${wynik}${klientId ? `&zawodnik=${klientId}` : ''}`, u.origin), 303);

  const stan = sprawdzStan(u.searchParams.get('state') || '');
  if (!stan) return wroc('zly_stan');
  const { klientId, email } = stan;
  if (u.searchParams.get('error')) return wroc('odmowa', klientId);
  const kod = u.searchParams.get('code') || '';
  const zakres = (u.searchParams.get('scope') || '').split(',');
  if (!kod) return wroc('zly_stan', klientId);
  if (!zakres.includes('activity:read_all') && !zakres.includes('activity:read')) return wroc('brak_zgody', klientId);

  try {
    if (!(await mozeZarzadzac(email, klientId))) return wroc('brak_uprawnien', klientId);
    const { tokeny, sportowiec } = await wymienKod(kod);
    const db = supabaseSerwer();
    // jedno konto Strava = jeden zawodnik (np. administrator przez pomyłkę zalogowany swoim kontem)
    const { data: zajete } = await db.from('hyrox_strava').select('klient_id').eq('athlete_id', sportowiec.id).neq('klient_id', klientId).maybeSingle();
    if (zajete) return wroc('konto_zajete', klientId);
    const { error } = await db.from('hyrox_strava').upsert([{
      klient_id: klientId, athlete_id: sportowiec.id, athlete_nazwa: sportowiec.nazwa, tokeny: zaszyfruj(tokeny), zakres: zakres.join(','),
      polaczono_at: new Date().toISOString(), ostatnie_pobranie_at: null, ostatni_blad: null, uzupelniono: false,
    }], { onConflict: 'klient_id' });
    if (error) return wroc('blad', klientId);
    await pobierzStrava(klientId, { limitMs: 25000 }).catch(() => null); // resztę dociągnie harmonogram
    return wroc('polaczono', klientId);
  } catch {
    return wroc('blad', klientId);
  }
}
