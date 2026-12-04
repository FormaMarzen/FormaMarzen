// HYROX – dane z iPhone'a (aplikacja Skróty czyta aplikację Zdrowie / Apple Watch i wysyła je tutaj).
// Telefon podaje tylko klucz zawodnika (nagłówek „x-klucz” albo pole „klucz”); klucz sprawdza baza
// (funkcja hyrox_skrot_zapisz), więc trasa działa kluczem publicznym – bez klucza serwera.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { daneZeSkrotu, komunikatSkrotu } from '@/lib/skrot/parsowanie';

export const dynamic = 'force-dynamic';

const MAKS_BAJTOW = 1_500_000;

const odpowiedz = (status: number, komunikat: string, dodatki: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: status === 200, komunikat, ...dodatki }, { status });

export async function POST(request: Request) {
  const tekst = await request.text().catch(() => '');
  if (tekst.length > MAKS_BAJTOW) return odpowiedz(413, 'Forma Marzeń: za dużo danych naraz – ustaw w Skrócie „ostatnie 7 dni”.');
  let tresc: Record<string, unknown> = {};
  try {
    const j = tekst ? JSON.parse(tekst) : {};
    if (j && typeof j === 'object' && !Array.isArray(j)) tresc = j;
  } catch {
    tresc = {};
  }
  const klucz = String(request.headers.get('x-klucz') || tresc.klucz || '').trim();
  if (!klucz) return odpowiedz(401, 'Forma Marzeń: brak klucza w Skrócie.');

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!url || !anon) return odpowiedz(503, 'Forma Marzeń: serwer chwilowo niedostępny.');
  const db = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });

  const wynik = daneZeSkrotu(tresc);
  const surowe = JSON.stringify({ ...tresc, klucz: undefined }).slice(0, 20000);
  const profil = wynik.vo2max ? { vo2max_apple: wynik.vo2max.wartosc, vo2max_apple_data: wynik.vo2max.data } : null;
  const { data, error } = await db.rpc('hyrox_skrot_zapisz', {
    p_klucz: klucz, p_dni: wynik.dni, p_profil: profil, p_podsumowanie: wynik.podsumowanie, p_surowe: surowe,
  });
  if (error) return odpowiedz(502, 'Forma Marzeń: błąd zapisu – spróbuj później.');
  if (!data?.ok) return odpowiedz(401, 'Forma Marzeń: klucz nie działa – utwórz nowy w aplikacji (zakładka HYROX) i wklej go do Skrótu.');
  return odpowiedz(200, komunikatSkrotu(wynik.podsumowanie), { dni: data.dni ?? 0, podsumowanie: wynik.podsumowanie });
}
