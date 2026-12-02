// HYROX – połączenie z Garmin Connect (wywołuje przeglądarka zawodnika albo administratora).
// Akcje: polacz (e-mail + hasło, hasło NIE jest zapisywane), mfa (kod z SMS/e-maila), rozlacz, pobierz (teraz),
// progi (tylko administrator: ręczne HRmax / LTHR zamiast wartości z zegarka; puste = znowu z zegarka).
import { NextResponse } from 'next/server';
import { supabaseSerwer, ktoWywoluje } from '@/lib/supabaseSerwer';
import { mozeZarzadzac } from '@/lib/garmin/uprawnienia';
import { isAdminEmail } from '@/lib/admin';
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

    if (akcja === 'progi') {
      if (!isAdminEmail(kto.email)) return blad('Tylko administrator może zmieniać progi tętna.', 403);
      const wartosc = (v: unknown, min: number, max: number): number | null | 'zla' => {
        if (v === null || v === undefined || v === '') return null;
        const n = Math.round(Number(v));
        return Number.isFinite(n) && n >= min && n <= max ? n : 'zla';
      };
      const hrMax = wartosc(cialo.hr_max, 140, 215), lthr = wartosc(cialo.lthr, 120, 200);
      if (hrMax === 'zla') return blad('HRmax musi być liczbą od 140 do 215.');
      if (lthr === 'zla') return blad('LTHR musi być liczbą od 120 do 200.');
      if (hrMax && lthr && lthr >= hrMax) return blad('LTHR musi być niższe niż HRmax.');
      const { data: p } = await db.from('hyrox_profil').select('dane').eq('klient_id', klientId).maybeSingle();
      const dane: Record<string, unknown> = { ...((p?.dane as Record<string, unknown>) || {}) };
      const zrodlo = { ...((dane.progi_zrodlo as Record<string, string>) || {}) };
      dane.reczne_hr_max = hrMax; dane.reczne_lthr = lthr;
      if (hrMax) { dane.hr_max = hrMax; zrodlo.hr_max = 'reczne'; } else if (zrodlo.hr_max === 'reczne') zrodlo.hr_max = 'szacunek';
      if (lthr) { dane.lthr_bpm = lthr; zrodlo.lthr = 'reczne'; } else if (zrodlo.lthr === 'reczne') zrodlo.lthr = 'szacunek';
      dane.progi_zrodlo = zrodlo;
      const { error: e } = await db.from('hyrox_profil').upsert([{ klient_id: klientId, dane }], { onConflict: 'klient_id' });
      if (e) return blad('Nie udało się zapisać progów.', 500);
      // przeliczenie stref treningów od razu (gdy zegarek połączony)
      const { data: g } = await db.from('hyrox_garmin').select('klient_id').eq('klient_id', klientId).maybeSingle();
      const pobrano = g ? await pobierzDlaZawodnika(klientId).catch((er: Error) => ({ blad: er.message })) : null;
      return NextResponse.json({ ok: true, pobrano });
    }

    return blad('Nieznana akcja.');
  } catch (e) {
    return blad(e instanceof Error ? e.message : 'Błąd połączenia z Garminem.', 502);
  }
}
