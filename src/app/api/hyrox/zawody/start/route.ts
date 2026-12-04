// HYROX – sprawdzenie listy startowej dla jednych zawodów na zlecenie harmonogramu w bazie (pg_cron co godzinę).
// Wymaga klucza harmonogramu (ten sam sejf co automaty grafiku i Garmin).
import { NextResponse } from 'next/server';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { sprawdzStartZawodow } from '@/lib/hyroxStartZawodow';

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
  let id = 0;
  try { id = Number((await request.json())?.zawody_id || 0); } catch { /* puste */ }
  if (!id) return NextResponse.json({ ok: false, blad: 'brak zawodów' }, { status: 400 });
  try {
    return NextResponse.json(await sprawdzStartZawodow(supabaseSerwer(), id));
  } catch (e) {
    return NextResponse.json({ ok: false, blad: e instanceof Error ? e.message : 'błąd' }, { status: 502 });
  }
}
