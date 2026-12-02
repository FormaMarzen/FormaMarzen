// HYROX – połączenie z Garmin Connect (wywołuje przeglądarka zawodnika albo administratora).
// Akcje: polacz (e-mail + hasło, hasło NIE jest zapisywane), mfa (kod z SMS/e-maila), rozlacz, pobierz (teraz).
import { NextResponse } from 'next/server';
import { supabaseSerwer, ktoWywoluje } from '@/lib/supabaseSerwer';
import { mozeZarzadzac } from '@/lib/garmin/uprawnienia';
import { zaloguj, potwierdzMfa, type StanMfa, type GarminTokeny } from '@/lib/garmin/klient';
import { zaszyfruj, odszyfruj } from '@/lib/garmin/szyfrowanie';
import { pobierzDlaZawodnika } from '@/lib/garmin/pobieranie';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const blad = (tekst: string, status = 400) => NextResponse.json({ ok: false, blad: tekst }, { status });

async function zapiszPolaczenie(klientId: number, email: string, tokeny: GarminTokeny) {
  const db = supabaseSerwer();
  await db.from('hyrox_garmin').upsert([{
    klient_id: klientId, garmin_email: email, tokeny: zaszyfruj(tokeny), display_name: null,
    polaczono_at: new Date().toISOString(), ostatni_blad: null, ostatnie_pobranie_at: null, zaladowano_od: null,
  }], { onConflict: 'klient_id' });
  await db.from('hyrox_garmin_mfa').delete().eq('klient_id', klientId);
}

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
      if (cialo.zgoda !== true) return blad('Zaznacz zgodę na przetwarzanie danych z zegarka.');
      if (!email || !haslo) return blad('Podaj e-mail i hasło do Garmin Connect.');
      const wynik = await zaloguj(email, haslo);
      if (wynik.status === 'mfa') {
        await db.from('hyrox_garmin_mfa').upsert([{
          klient_id: klientId, stan: zaszyfruj(wynik.stan), wygasa_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        }], { onConflict: 'klient_id' });
        return NextResponse.json({ ok: true, mfa: true });
      }
      await zapiszPolaczenie(klientId, email, wynik.tokeny);
      const pobrano = await pobierzDlaZawodnika(klientId).catch((e: Error) => ({ blad: e.message }));
      return NextResponse.json({ ok: true, polaczono: true, pobrano });
    }

    if (akcja === 'mfa') {
      const kod = String(cialo.kod || '').trim();
      if (!kod) return blad('Wpisz kod od Garmina.');
      const { data: m } = await db.from('hyrox_garmin_mfa').select('stan, wygasa_at').eq('klient_id', klientId).maybeSingle();
      if (!m || new Date(m.wygasa_at).getTime() < Date.now()) return blad('Kod wygasł – zacznij łączenie od nowa.');
      const stan = odszyfruj<StanMfa>(m.stan);
      const tokeny = await potwierdzMfa(kod, stan);
      await zapiszPolaczenie(klientId, stan.email, tokeny);
      const pobrano = await pobierzDlaZawodnika(klientId).catch((e: Error) => ({ blad: e.message }));
      return NextResponse.json({ ok: true, polaczono: true, pobrano });
    }

    if (akcja === 'rozlacz') {
      await db.from('hyrox_garmin').delete().eq('klient_id', klientId);
      await db.from('hyrox_garmin_mfa').delete().eq('klient_id', klientId);
      return NextResponse.json({ ok: true, rozlaczono: true });
    }

    if (akcja === 'pobierz') {
      const pobrano = await pobierzDlaZawodnika(klientId);
      return NextResponse.json({ ok: true, pobrano });
    }

    return blad('Nieznana akcja.');
  } catch (e) {
    return blad(e instanceof Error ? e.message : 'Błąd połączenia z Garminem.', 502);
  }
}
