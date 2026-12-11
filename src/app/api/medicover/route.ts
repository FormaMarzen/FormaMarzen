// Medicover – powiadomienie push po automatycznym usunięciu karnetu (funkcja medicover_usun, pg_cron codziennie rano).
// Karnet, wypisanie z zajęć i wiadomość w czacie zrobiła już baza; tu wysyłamy tylko push. Wymaga klucza harmonogramu.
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
  try {
    const b = await request.json();
    ids = Array.isArray(b?.klienci) ? b.klienci.map(Number).filter((n: number) => Number.isFinite(n) && n > 0).slice(0, 500) : [];
  } catch { /* puste */ }
  if (!ids.length) return NextResponse.json({ ok: false, blad: 'brak klubowiczów' }, { status: 400 });

  // push tylko do tych, którym baza w ostatniej dobie naprawdę usunęła karnet Medicover
  const odKiedy = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: wpisy, error } = await supabaseSerwer()
    .from('transakcje').select('klient_id')
    .in('klient_id', ids).eq('typ_operacji', 'medicover_usuniety').gte('created_at', odKiedy);
  if (error) return NextResponse.json({ ok: false, blad: error.message }, { status: 502 });
  const doWyslania = [...new Set((wpisy || []).map((w: { klient_id: number }) => Number(w.klient_id)))];
  const dostarczone = await wyslijPushDoKlientow(doWyslania, {
    title: 'Forma Marzeń',
    body: 'Twój karnet Medicover został usunięty z powodu braku zapisów lub obecności na treningach. Szczegóły w czacie.',
    url: '/karnet',
    typ: 'MEDICOVER',
  });
  return NextResponse.json({ ok: true, klubowicze: doWyslania.length, dostarczone });
}
