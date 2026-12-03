// HYROX – połączenie z Fitatu (wywołuje przeglądarka zawodnika albo administratora).
// Akcje: polacz (e-mail + hasło, hasło NIE jest zapisywane), rozlacz, pobierz (teraz).
import { NextResponse } from 'next/server';
import { supabaseSerwer, ktoWywoluje } from '@/lib/supabaseSerwer';
import { mozeZarzadzac } from '@/lib/garmin/uprawnienia';
import { zaszyfruj } from '@/lib/garmin/szyfrowanie';
import { zalogujFitatu } from '@/lib/fitatu/klient';
import { pobierzFitatu } from '@/lib/fitatu/pobieranie';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const blad = (tekst: string, status = 400) => NextResponse.json({ ok: false, blad: tekst }, { status });

export async function POST(request: Request) {
  const kto = await ktoWywoluje(request);
  if (!kto) return blad('Zaloguj się ponownie.', 401);
  let cialo: Record<string, unknown> = {};
  try { cialo = await request.json(); } catch { return blad('Nieprawidłowe zapytanie.'); }
  const akcja = String(cialo.akcja || '');
  const klientId = Number(cialo.klient_id || 0);
  if (!(await mozeZarzadzac(kto.email, klientId))) return blad('Brak uprawnień.', 403);
  const db = supabaseSerwer();

  try {
    if (akcja === 'polacz') {
      const email = String(cialo.email || '').trim();
      const haslo = String(cialo.haslo || '');
      if (cialo.zgoda !== true) return blad('Zaznacz zgodę na pobieranie danych z Fitatu.');
      if (!email || !haslo) return blad('Podaj e-mail i hasło do Fitatu.');
      const tokeny = await zalogujFitatu(email, haslo);
      const { error } = await db.from('hyrox_fitatu').upsert([{
        klient_id: klientId, fitatu_email: email, tokeny: zaszyfruj(tokeny),
        polaczono_at: new Date().toISOString(), ostatnie_pobranie_at: null, ostatni_blad: null,
      }], { onConflict: 'klient_id' });
      if (error) return blad('Nie udało się zapisać połączenia.', 500);
      const pobrano = await pobierzFitatu(klientId, { pierwsze: true }).catch((e: Error) => ({ blad: e.message }));
      return NextResponse.json({ ok: true, polaczono: true, pobrano });
    }

    if (akcja === 'rozlacz') {
      await db.from('hyrox_fitatu').delete().eq('klient_id', klientId);
      return NextResponse.json({ ok: true, rozlaczono: true });
    }

    if (akcja === 'pobierz') {
      const pobrano = await pobierzFitatu(klientId);
      return NextResponse.json({ ok: true, pobrano });
    }

    return blad('Nieznana akcja.');
  } catch (e) {
    return blad(e instanceof Error ? e.message : 'Błąd połączenia z Fitatu.', 502);
  }
}
