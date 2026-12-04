// HYROX – lista zawodów w Polsce z hyroxpoland.com (daty, miejsce, planowy harmonogram kategorii).
// Tylko dla administratora (wybór zawodów dla zawodnika w oknie HYROX).
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isAdminEmail } from '@/lib/admin';
import { zawodyHyroxPoland } from '@/lib/hyroxPoland';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const blad = (tekst: string, status = 400) => NextResponse.json({ ok: false, blad: tekst }, { status });

// Kto wywołuje – sprawdzenie tokenu logowania kluczem publicznym (dane z hyroxpoland.com są publiczne,
// a ta trasa nie sięga do bazy, więc nie potrzebuje klucza serwera).
async function emailWywolujacego(request: Request): Promise<string | null> {
  const naglowek = request.headers.get('authorization') || '';
  const token = naglowek.toLowerCase().startsWith('bearer ') ? naglowek.slice(7).trim() : '';
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const klucz = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!token || !url || !klucz) return null;
  try {
    const { data, error } = await createClient(url, klucz, { auth: { persistSession: false, autoRefreshToken: false } }).auth.getUser(token);
    return error || !data?.user?.email ? null : data.user.email.trim().toLowerCase();
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const email = await emailWywolujacego(request);
  if (!email) return blad('Zaloguj się ponownie.', 401);
  if (!isAdminEmail(email)) return blad('Brak uprawnień.', 403);
  let cialo: Record<string, unknown> = {};
  try { cialo = await request.json(); } catch { cialo = {}; }
  try {
    const zawody = await zawodyHyroxPoland(cialo.odswiez === true);
    return NextResponse.json({ ok: true, zawody }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return blad(`Nie udało się pobrać listy zawodów z hyroxpoland.com: ${e instanceof Error ? e.message : 'błąd'}`, 502);
  }
}
