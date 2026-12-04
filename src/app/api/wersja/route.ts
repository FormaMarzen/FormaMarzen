// Wersja wdrożonej aplikacji – strona porównuje ją ze swoją (StraznikWersji) i po nowym wdrożeniu się odświeża.
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json(
    { wersja: process.env.WERSJA_APLIKACJI || 'lokalna' },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}
