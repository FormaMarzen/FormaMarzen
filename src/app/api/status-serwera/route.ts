// Strona kontrolna: czy serwer aplikacji ma własny (tajny) klucz do bazy i czy ten klucz działa.
// Nie zwraca żadnych danych ani samego klucza – tylko krótki stan:
//   "brak"                 – zmienna SUPABASE_SERVICE_ROLE_KEY nie jest ustawiona w Vercelu,
//   "dziala"               – klucz jest poprawny i ma pełny dostęp serwera,
//   "bledny"               – baza odrzuca klucz (np. literówka przy wklejaniu),
//   "to_nie_klucz_serwera" – wklejono zwykły klucz publiczny zamiast tajnego.

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const odpowiedz = (stan: string) =>
    NextResponse.json({ klucz_serwera: stan }, { headers: { 'Cache-Control': 'no-store' } });

  if (!key) return odpowiedz('brak');
  if (key === process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return odpowiedz('to_nie_klucz_serwera');

  try {
    const serwer = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    // tabela czytelna tylko dla administratora i serwera – zwykły klucz publiczny widzi 0 wierszy
    const { count, error } = await serwer
      .from('karnety_historia_zmiany')
      .select('id', { count: 'exact', head: true });
    if (error) return odpowiedz('bledny');
    return odpowiedz((count ?? 0) > 0 ? 'dziala' : 'to_nie_klucz_serwera');
  } catch {
    return odpowiedz('bledny');
  }
}
