// Urodziny – powiadomienie push z życzeniami na zlecenie bazy (funkcja urodziny_wyslij, pg_cron co godzinę od 5:00).
// Wiadomość w czacie i znacznik roku wpisuje już baza; tu wysyłamy tylko push. Wymaga klucza harmonogramu.
import { NextResponse } from 'next/server';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { wyslijPushDoKlientow } from '@/lib/push/doKlientow';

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

  let ids: number[] = [];
  let rok = 0;
  try {
    const b = await request.json();
    ids = Array.isArray(b?.klienci) ? b.klienci.map(Number).filter((n: number) => Number.isFinite(n) && n > 0).slice(0, 500) : [];
    rok = Number(b?.rok) || 0;
  } catch { /* puste */ }
  if (!ids.length || !rok) return NextResponse.json({ ok: false, blad: 'brak klubowiczów' }, { status: 400 });

  // push tylko do tych, którym baza właśnie zapisała tegoroczne życzenia
  const { data: klienci, error } = await supabaseSerwer().from('klienci').select('id').in('id', ids).eq('ostatnie_zyczenia_rok', rok);
  if (error) return NextResponse.json({ ok: false, blad: error.message }, { status: 502 });
  const doWyslania = (klienci || []).map((k: { id: number }) => Number(k.id));
  const dostarczone = await wyslijPushDoKlientow(doWyslania, {
    title: 'Forma Marzeń',
    body: '🎂 Wszystkiego najlepszego z okazji urodzin! Odbierz swój prezent: 20% rabatu na karnet 🎉',
    url: '/karnet',
    typ: 'URODZINY',
  });
  return NextResponse.json({ ok: true, klubowicze: doWyslania.length, dostarczone });
}
