// HYROX – tworzenie i wyłączanie łącznika dla trenera AI (tylko administrator; klubowicz nie widzi łącznika).
import { NextResponse } from 'next/server';
import { supabaseSerwer, ktoWywoluje } from '@/lib/supabaseSerwer';
import { mozeZarzadzac } from '@/lib/garmin/uprawnienia';
import { isAdminEmail } from '@/lib/admin';
import { nowyKlucz, odcisk } from '@/lib/hyroxAI/lacznik';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const kto = await ktoWywoluje(request);
  if (!kto) return NextResponse.json({ ok: false, blad: 'Zaloguj się ponownie.' }, { status: 401 });
  let cialo: Record<string, unknown> = {};
  try { cialo = await request.json(); } catch { /* puste */ }
  const klientId = Number(cialo.klient_id || 0);
  if (!isAdminEmail(kto.email) || !(await mozeZarzadzac(kto.email, klientId))) return NextResponse.json({ ok: false, blad: 'Brak uprawnień.' }, { status: 403 });
  const db = supabaseSerwer();
  if (cialo.akcja === 'utworz') {
    const klucz = nowyKlucz();
    const { error } = await db.from('hyrox_lacznik').upsert([{
      klient_id: klientId, klucz_hash: odcisk(klucz), utworzono_at: new Date().toISOString(), ostatnie_uzycie_at: null,
    }], { onConflict: 'klient_id' });
    if (error) return NextResponse.json({ ok: false, blad: 'Nie udało się utworzyć łącznika.' }, { status: 500 });
    const adres = `${new URL(request.url).origin}/api/mcp/${klucz}`;
    return NextResponse.json({ ok: true, adres });
  }
  if (cialo.akcja === 'wylacz') {
    await db.from('hyrox_lacznik').delete().eq('klient_id', klientId);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ ok: false, blad: 'Nieznana akcja.' }, { status: 400 });
}
