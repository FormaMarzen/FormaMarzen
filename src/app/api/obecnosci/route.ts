// Obecności – powiadomienie push dla trenera na zlecenie bazy (funkcja obecnosci_przypomnienia_wyslij, pg_cron co minutę):
// 15 minut po zajęciach z niesprawdzoną obecnością. Wiadomość w czacie i wpis w dzienniku zrobiła już baza;
// tu wysyłamy tylko push – każde przypomnienie najwyżej raz. Wymaga klucza harmonogramu.
import { NextResponse } from 'next/server';
import { supabaseSerwer } from '@/lib/supabaseSerwer';
import { wyslijPushDoKlientow } from '@/lib/push/doKlientow';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Przypomnienie = { klucz: string; trener_klient_id: number; tytul: string; tresc: string };

export async function POST(request: Request) {
  const token = request.headers.get('x-automaty-token') || '';
  if (!token) return NextResponse.json({ ok: false }, { status: 401 });
  let ok = false;
  try {
    const { data } = await supabaseSerwer().rpc('automaty_token_ok', { p_token: token });
    ok = data === true;
  } catch { ok = false; }
  if (!ok) return NextResponse.json({ ok: false }, { status: 401 });

  let klucze: string[] = [];
  try {
    const b = await request.json();
    klucze = Array.isArray(b?.klucze) ? b.klucze.map(String).filter((k: string) => /^(j_)?\d+_\d{4}-\d{2}-\d{2}$/.test(k)).slice(0, 200) : [];
  } catch { /* puste */ }
  if (!klucze.length) return NextResponse.json({ ok: false, blad: 'brak przypomnień' }, { status: 400 });

  // oznaczenie przed wysyłką: drugie wywołanie z tymi samymi kluczami nic już nie wyśle
  const odKiedy = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data, error } = await supabaseSerwer()
    .from('obecnosci_przypomnienia')
    .update({ push_at: new Date().toISOString() })
    .in('klucz', klucze).is('push_at', null).gte('created_at', odKiedy)
    .select('klucz, trener_klient_id, tytul, tresc');
  if (error) return NextResponse.json({ ok: false, blad: error.message }, { status: 502 });

  let dostarczone = 0;
  for (const p of (data || []) as Przypomnienie[]) {
    dostarczone += await wyslijPushDoKlientow([p.trener_klient_id], {
      title: p.tytul,
      body: p.tresc,
      url: '/',
      typ: 'TRAINER_ATTENDANCE_UNCHECKED',
    });
  }
  return NextResponse.json({ ok: true, przypomnien: (data || []).length, dostarczone });
}
