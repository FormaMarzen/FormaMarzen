// HYROX – pełne szczegóły jednej aktywności (administrator albo sam zawodnik z dostępem HYROX).
import { NextResponse } from 'next/server';
import { ktoWywoluje } from '@/lib/supabaseSerwer';
import { mozeZarzadzac } from '@/lib/garmin/uprawnienia';
import { szczegolyAktywnosci } from '@/lib/garmin/szczegoly';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const blad = (tekst: string, status = 400) => NextResponse.json({ ok: false, blad: tekst }, { status });

export async function POST(request: Request) {
  const kto = await ktoWywoluje(request);
  if (!kto) return blad('Zaloguj się ponownie.', 401);
  let cialo: Record<string, unknown> = {};
  try { cialo = await request.json(); } catch { return blad('Nieprawidłowe zapytanie.'); }
  const klientId = Number(cialo.klient_id || 0);
  const id = String(cialo.id || '').trim();
  if (!id || id.length > 40) return blad('Brak treningu.');
  if (!(await mozeZarzadzac(kto.email, klientId))) return blad('Brak uprawnień.', 403);
  try {
    const sz = await szczegolyAktywnosci(klientId, id);
    if (!sz) return blad('Nie znaleziono treningu.', 404);
    return NextResponse.json({ ok: true, szczegoly: sz }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return blad('Nie udało się wczytać szczegółów.', 500);
  }
}
