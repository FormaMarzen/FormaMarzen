"use client";

// Strona główna administratora: „Umowy z niesprawdzonymi danymi”.
// Podpisane umowy, w których dane klubowicza (PESEL, dowód, adres) nie są jeszcze potwierdzone z dowodem
// (brak „Dane sprawdzone z dowodem” albo dane zmieniono po sprawdzeniu). Umowa obowiązuje – to tylko przypomnienie.

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NAZWA_RODZAJU, dataICzasPL, type Umowa } from '@/lib/umowy';

type Wiersz = { klientId: number; kto: string; rodzaj: string; podpisano: string | null; korekta: boolean };

export default function UmowyNiesprawdzone({ supabase }: { supabase: SupabaseClient }) {
  const [wiersze, setWiersze] = useState<Wiersz[]>([]);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data: umowy } = await supabase.from('umowy')
        .select('id, klient_id, rodzaj, podpisano_at, dane_uczestnika')
        .eq('status', 'podpisana').not('klient_id', 'is', null).order('podpisano_at', { ascending: false });
      const lista = (umowy || []) as Pick<Umowa, 'id' | 'klient_id' | 'rodzaj' | 'podpisano_at' | 'dane_uczestnika'>[];
      if (lista.length === 0) { if (!anulowano) setWiersze([]); return; }
      const ids = Array.from(new Set(lista.map(u => Number(u.klient_id))));
      const { data: dane } = await supabase.from('dane_do_umowy').select('klient_id, sprawdzone_at, zmieniono_at').in('klient_id', ids);
      const sprawdzone = new Set(((dane || []) as { klient_id: number; sprawdzone_at: string | null }[]).filter(d => d.sprawdzone_at).map(d => Number(d.klient_id)));
      const { data: kor } = await supabase.from('umowy_korekty').select('umowa_id').in('umowa_id', lista.map(u => u.id));
      const zKorekta = new Set(((kor || []) as { umowa_id: number }[]).map(k => Number(k.umowa_id)));
      const widziani = new Set<number>();
      const wynik: Wiersz[] = [];
      for (const u of lista) {
        const kid = Number(u.klient_id);
        if (sprawdzone.has(kid) || widziani.has(kid)) continue;
        widziani.add(kid);
        wynik.push({
          klientId: kid,
          kto: [u.dane_uczestnika?.imie, u.dane_uczestnika?.nazwisko].filter(Boolean).join(' ') || `Klient ${kid}`,
          rodzaj: NAZWA_RODZAJU[u.rodzaj] || u.rodzaj,
          podpisano: u.podpisano_at,
          korekta: lista.some(x => Number(x.klient_id) === kid && zKorekta.has(x.id)),
        });
      }
      if (!anulowano) setWiersze(wynik);
    })().catch(() => {});
    return () => { anulowano = true; };
  }, [supabase]);

  if (wiersze.length === 0) return null;

  return (
    <section data-testid="umowy-niesprawdzone" className="bg-amber-50 border border-amber-300 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-full bg-amber-100 border border-amber-300 flex items-center justify-center text-xl shrink-0">🪪</div>
        <div>
          <h2 className="text-sm sm:text-base font-black text-amber-950 uppercase tracking-wide">Umowy z niesprawdzonymi danymi ({wiersze.length})</h2>
          <p className="text-[11px] sm:text-xs text-amber-900/80 font-medium">
            Umowy są zawarte. Przy najbliższej wizycie porównaj PESEL, numer dowodu i adres z dowodem osobistym i kliknij w profilu „Dane sprawdzone z dowodem”.
          </p>
        </div>
      </div>
      <div className="bg-white border border-amber-200 rounded-xl divide-y divide-amber-100 overflow-hidden">
        {wiersze.map(w => (
          <Link key={w.klientId} href={`/raporty/klienci?klient=${w.klientId}`} data-testid="umowy-niesprawdzone-wiersz"
            className="px-3 sm:px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 hover:bg-amber-50 transition-colors">
            <span className="text-xs font-black text-slate-900 flex-1 min-w-[8rem] truncate">{w.kto}</span>
            <span className="text-[11px] font-semibold text-slate-600 truncate">{w.rodzaj}</span>
            <span className="text-[11px] text-slate-500 shrink-0">podpisana {dataICzasPL(w.podpisano)}</span>
            {w.korekta && <span className="text-[11px] font-black text-amber-800 bg-amber-100 border border-amber-200 rounded-md px-2 py-0.5 shrink-0">po korekcie</span>}
            <span className="text-[11px] font-black text-sky-700 shrink-0">Sprawdź →</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
