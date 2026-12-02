// HYROX – pobranie danych z Garmina na zlecenie harmonogramu w bazie (pg_cron co 15 minut).
// Wymaga klucza harmonogramu (ten sam sejf co automaty grafiku).
import { NextResponse } from 'next/server';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { pobierzDlaZawodnika } from '@/lib/garmin/pobieranie';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  const token = request.headers.get('x-automaty-token') || '';
  if (!token) return NextResponse.json({ ok: false }, { status: 401 });
  let ok = false;
  try {
    const { data } = await supabaseSerwer().rpc('automaty_token_ok', { p_token: token });
    ok = data === true;
  } catch { ok = false; }
  if (!ok) return NextResponse.json({ ok: false }, { status: 401 });
  let klientId = 0;
  try { klientId = Number((await request.json())?.klient_id || 0); } catch { /* puste */ }
  if (!klientId) return NextResponse.json({ ok: false, blad: 'brak zawodnika' }, { status: 400 });
  try {
    const wynik = await pobierzDlaZawodnika(klientId);
    return NextResponse.json({ ok: true, wynik });
  } catch (e) {
    return NextResponse.json({ ok: false, blad: e instanceof Error ? e.message : 'błąd' }, { status: 502 });
  }
}
