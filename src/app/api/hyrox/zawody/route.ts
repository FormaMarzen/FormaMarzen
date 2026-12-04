// HYROX – lista zawodów w Polsce z hyroxpoland.com (daty, miejsce, planowy harmonogram kategorii).
// Tylko dla administratora (wybór zawodów dla zawodnika w oknie HYROX).
// akcja = 'sprawdz_start' – sprawdzenie listy startowej teraz (zapis z uprawnieniami zalogowanego administratora).
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isAdminEmail } from '@/lib/admin';
import { zawodyHyroxPoland } from '@/lib/hyroxPoland';
import { sprawdzStartZawodow } from '@/lib/hyroxStartZawodow';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const blad = (tekst: string, status = 400) => NextResponse.json({ ok: false, blad: tekst }, { status });

// Połączenie z bazą jako zalogowana osoba (klucz publiczny + jej token) – bez klucza serwera:
// sprawdza, kto wywołuje, a zapis wyniku listy startowej przechodzi przez zasady bazy (tylko administrator).
function polaczenieWywolujacego(request: Request) {
  const naglowek = request.headers.get('authorization') || '';
  const token = naglowek.toLowerCase().startsWith('bearer ') ? naglowek.slice(7).trim() : '';
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const klucz = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!token || !url || !klucz) return null;
  const db = createClient(url, klucz, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { db, token };
}

async function emailWywolujacego(p: ReturnType<typeof polaczenieWywolujacego>): Promise<string | null> {
  if (!p) return null;
  try {
    const { data, error } = await p.db.auth.getUser(p.token);
    return error || !data?.user?.email ? null : data.user.email.trim().toLowerCase();
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const polaczenie = polaczenieWywolujacego(request);
  const email = await emailWywolujacego(polaczenie);
  if (!email) return blad('Zaloguj się ponownie.', 401);
  if (!isAdminEmail(email)) return blad('Brak uprawnień.', 403);
  let cialo: Record<string, unknown> = {};
  try { cialo = await request.json(); } catch { cialo = {}; }
  if (cialo.akcja === 'sprawdz_start') {
    const id = Number(cialo.id || 0);
    if (!id || !polaczenie) return blad('Brak zawodów.');
    try {
      return NextResponse.json(await sprawdzStartZawodow(polaczenie.db, id), { headers: { 'Cache-Control': 'no-store' } });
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
