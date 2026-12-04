// Automaty grafiku uruchamiane przez serwer (co 5 minut przez harmonogram w Supabase).
// Przy okazji: umowy z nieopłaconą ratą (funkcja umowy_nieoplacone w bazie – blokada 4. dnia, wypisanie 6. dnia).
// Planujemy decyzje (zwolnienie krzesełka, awans z rezerwy, auto-odwołanie zajęć) i zapisujemy je w dzienniku (automaty_decyzje).
// Tryb ustawiany w bazie (automaty_ustawienia.tryb – zmiana bez wdrażania aplikacji):
//   'obserwacja' – tylko dziennik; automaty działają w przeglądarkach jak dotąd,
//   'wykonanie'  – serwer wykonuje decyzje funkcjami w bazie (automat_*), które same jeszcze raz sprawdzają warunki,
//                  i wysyła powiadomienia push; przeglądarki automatów już nie uruchamiają.

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { zaplanuj, type DaneGrafiku, type Decyzja } from '@/lib/automaty/planer';
import { wyslijPushDoKlientow } from '@/lib/push/doKlientow';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || '',
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
);

type Push = { ids: number[]; title: string; body: string };

async function wykonaj(d: Decyzja, token: string): Promise<{ ok: boolean; powod?: string; push?: Push[] }> {
  const wspolne = { p_id: d.zajecia_id, p_data: d.data_iso, p_token: token };
  let wynik;
  if (d.typ === 'ZWOLNIENIE_KRZESELKA') {
    wynik = await supabase.rpc('automat_zwolnij_krzeselko', { ...wspolne, p_klient_id: d.klient_id });
  } else if (d.typ === 'AWANS_Z_REZERWY') {
    wynik = await supabase.rpc('automat_awansuj', { ...wspolne, p_klient_id: d.klient_id, p_w_tle: true });
  } else {
    wynik = await supabase.rpc('automat_odwolaj', { ...wspolne, p_po_wypisie: false });
  }
  if (wynik.error) return { ok: false, powod: wynik.error.message.slice(0, 200) };
  return (wynik.data || { ok: false }) as any;
}

export async function POST(request: Request) {
  const token = request.headers.get('x-automaty-token') || '';
  if (!token) return NextResponse.json({ ok: false, error: 'Brak uprawnień' }, { status: 401 });

  const start = Date.now();
  const { data, error } = await supabase.rpc('automaty_dane', { p_token: token });
  if (error || !data) {
    // zły klucz albo błąd bazy – nie ujawniamy szczegółów
    return NextResponse.json({ ok: false, error: 'Brak uprawnień' }, { status: 401 });
  }

  const { data: trybBazy } = await supabase.rpc('automaty_tryb');
  const tryb = trybBazy === 'wykonanie' ? 'wykonanie' : 'obserwacja';

  let decyzje: Decyzja[] = [];
  let blad: string | null = null;
  try {
    decyzje = zaplanuj(data as DaneGrafiku, new Date());
  } catch (e: any) {
    blad = String(e?.message || e).slice(0, 500);
  }

  // Wykonanie po kolei (jak w przeglądarce): zwolnienia krzesełek, awanse z rezerwy, odwołania zajęć.
  const wpisy: any[] = decyzje.map(d => ({ ...d }));
  if (tryb === 'wykonanie' && !blad) {
    const powiadomienia: Push[] = [];
    for (const w of wpisy) {
      try {
        const r = await wykonaj(w as Decyzja, token);
        w.wykonano = !!r.ok;
        if (!r.ok && r.powod) w.powod = r.powod;
        if (r.ok && Array.isArray(r.push)) powiadomienia.push(...r.push);
      } catch (e: any) {
        w.wykonano = false;
        w.powod = String(e?.message || e).slice(0, 200);
      }
    }
    for (const p of powiadomienia) {
      await wyslijPushDoKlientow(p.ids || [], { title: p.title, body: p.body, url: '/' });
    }
  }

  // Umowy z nieopłaconą ratą: blokada od 4. dnia, wypisanie z przyszłych zajęć od 6. dnia (zawsze, niezależnie od trybu).
  type WynikUmow = { ok: boolean; blad?: string; zablokowani?: unknown[]; wypisani?: unknown[] };
  let umowy: WynikUmow | null = null;
  try {
    const { data: u, error: uErr } = await supabase.rpc('umowy_nieoplacone', { p_token: token });
    umowy = uErr ? { ok: false, blad: uErr.message.slice(0, 200) } : (u as WynikUmow);
  } catch (e) {
    umowy = { ok: false, blad: String(e instanceof Error ? e.message : e).slice(0, 200) };
  }

  const { error: zapisErr } = await supabase.rpc('automaty_zapisz', {
    p_token: token,
    p_tryb: tryb,
    p_decyzje: wpisy,
    p_czas_ms: Date.now() - start,
    p_blad: blad ?? (umowy && !umowy.ok ? `umowy: ${umowy.blad || 'błąd'}` : null),
  });

  return NextResponse.json({
    ok: !blad && !zapisErr,
    tryb,
    decyzji: decyzje.length,
    wykonanych: wpisy.filter(w => w.wykonano).length,
    umowy: umowy ? { ok: !!umowy.ok, zablokowani: umowy.zablokowani?.length ?? 0, wypisani: umowy.wypisani?.length ?? 0 } : null,
  });
}
