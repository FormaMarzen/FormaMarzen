// HYROX – lista zawodów w Polsce z hyroxpoland.com (daty, miejsce, planowy harmonogram kategorii).
// Tylko dla administratora (wybór zawodów dla zawodnika w oknie HYROX).
// akcja = 'sprawdz_start' – sprawdzenie listy startowej teraz (zapis z uprawnieniami zalogowanego administratora).
import { NextResponse } from 'next/server';
import { isAdminEmail } from '@/lib/admin';
import { wywolujacy } from '@/lib/wywolujacy';
import { zawodyHyroxPoland } from '@/lib/hyroxPoland';
import { sprawdzStartZawodow } from '@/lib/hyroxStartZawodow';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const blad = (tekst: string, status = 400) => NextResponse.json({ ok: false, blad: tekst }, { status });

export async function POST(request: Request) {
  // logowanie sprawdzane kluczem publicznym; zapis wyniku listy startowej przechodzi przez zasady bazy (tylko administrator)
  const kto = await wywolujacy(request);
  if (!kto) return blad('Zaloguj się ponownie.', 401);
  if (!isAdminEmail(kto.email)) return blad('Brak uprawnień.', 403);
  let cialo: Record<string, unknown> = {};
  try { cialo = await request.json(); } catch { cialo = {}; }
  if (cialo.akcja === 'sprawdz_start') {
    const id = Number(cialo.id || 0);
    if (!id) return blad('Brak zawodów.');
    try {
      return NextResponse.json(await sprawdzStartZawodow(kto.db, id), { headers: { 'Cache-Control': 'no-store' } });
    } catch (e) {
      return blad(`Nie udało się sprawdzić listy startowej: ${e instanceof Error ? e.message : 'błąd'}`, 502);
    }
  }
  try {
    const zawody = await zawodyHyroxPoland(cialo.odswiez === true);
    return NextResponse.json({ ok: true, zawody }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return blad(`Nie udało się pobrać listy zawodów z hyroxpoland.com: ${e instanceof Error ? e.message : 'błąd'}`, 502);
  }
}
