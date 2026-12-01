// Automaty grafiku uruchamiane przez serwer (co 5 minut przez harmonogram w Supabase).
// ETAP 1 – OBSERWACJA: planujemy decyzje i zapisujemy je w dzienniku (automaty_decyzje).
// Nic nie jest zmieniane w zapisach, karnetach ani grafiku – automaty w przeglądarkach działają jak dotąd.

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { zaplanuj, type DaneGrafiku } from '@/lib/automaty/planer';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || '',
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
);

const TRYB = 'obserwacja';

export async function POST(request: Request) {
  const token = request.headers.get('x-automaty-token') || '';
  if (!token) return NextResponse.json({ ok: false, error: 'Brak uprawnień' }, { status: 401 });

  const start = Date.now();
  const { data, error } = await supabase.rpc('automaty_dane', { p_token: token });
  if (error || !data) {
    // zły klucz albo błąd bazy – nie ujawniamy szczegółów
    return NextResponse.json({ ok: false, error: 'Brak uprawnień' }, { status: 401 });
  }

  let decyzje: unknown[] = [];
  let blad: string | null = null;
  try {
    decyzje = zaplanuj(data as DaneGrafiku, new Date());
  } catch (e: any) {
    blad = String(e?.message || e).slice(0, 500);
  }

  const { error: zapisErr } = await supabase.rpc('automaty_zapisz', {
    p_token: token,
    p_tryb: TRYB,
    p_decyzje: decyzje,
    p_czas_ms: Date.now() - start,
    p_blad: blad,
  });

  return NextResponse.json({ ok: !blad && !zapisErr, tryb: TRYB, decyzji: decyzje.length });
}
