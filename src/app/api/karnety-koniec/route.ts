// Koniec karnetu, rata umowy i dopłata za wydarzenie – powiadomienie push na zlecenie bazy (funkcje
// karnety_powiadomienia_wyslij, umowy_raty_przypomnij i wydarzenia_przypomnij_reszte, pg_cron co godzinę 9:00–21:59).
// Wpis w dzienniku i wiadomość w czacie zrobiła już baza; tu wysyłamy tylko push z treścią z dziennika
// (każdy wpis raz – znacznik push_at). Wymaga klucza harmonogramu.
import { NextResponse } from 'next/server';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { wyslijPushDoKlientow } from '@/lib/push/doKlientow';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Wpis = { id: number; klient_id: number; rodzaj: string; tresc: string };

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
    ids = Array.isArray(b?.wpisy) ? b.wpisy.map(Number).filter((n: number) => Number.isFinite(n) && n > 0).slice(0, 500) : [];
  } catch { /* puste */ }
  if (!ids.length) return NextResponse.json({ ok: false, blad: 'brak wpisów' }, { status: 400 });

  // tylko świeże wpisy z dziennika, którym push jeszcze nie poszedł
  const odKiedy = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabaseSerwer()
    .from('karnety_powiadomienia').select('id, klient_id, rodzaj, tresc')
    .in('id', ids).is('push_at', null).gte('created_at', odKiedy);
  if (error) return NextResponse.json({ ok: false, blad: error.message }, { status: 502 });
  const wpisy = (data || []) as Wpis[];
  if (!wpisy.length) return NextResponse.json({ ok: true, wpisy: 0, dostarczone: 0 });

  // znacznik przed wysyłką – drugie wywołanie z tymi samymi numerami nic nie wyśle
  const { error: e2 } = await supabaseSerwer()
    .from('karnety_powiadomienia').update({ push_at: new Date().toISOString() })
    .in('id', wpisy.map(w => w.id)).is('push_at', null);
  if (e2) return NextResponse.json({ ok: false, blad: e2.message }, { status: 502 });

  let dostarczone = 0;
  for (const w of wpisy) {
    dostarczone += await wyslijPushDoKlientow([w.klient_id], {
      title: 'Forma Marzeń',
      body: w.tresc,
      url: w.rodzaj?.startsWith('wydarzenie_') ? '/wydarzenia' : '/karnet',
      typ: w.rodzaj?.startsWith('wydarzenie_') ? 'WYDARZENIE_DOPLATA' : w.rodzaj?.startsWith('rata_') ? 'RATA_UMOWY' : 'KONIEC_KARNETU',
    });
  }
  return NextResponse.json({ ok: true, wpisy: wpisy.length, dostarczone });
}
