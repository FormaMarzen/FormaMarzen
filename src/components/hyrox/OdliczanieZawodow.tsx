"use client";

// Strona główna: odliczanie do najbliższych zawodów zawodnika HYROX (tylko do odczytu).
// Widać je tylko u zawodnika z dostępem HYROX, który ma wpisane zawody (zasady w bazie).

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { dzisWarszawa } from '@/lib/hyrox';
import { ikonaZawodow, opisDat, opisDniTygodnia, opisStartu, podzielZawody, stanOdliczania, type Zawody } from '@/lib/hyroxZawody';
import { wczytajZawody } from './ZawodyZawodnika';

export default function OdliczanieZawodow({ supabase, klientId }: { supabase: SupabaseClient; klientId: number | null | undefined }) {
  const [wynik, setWynik] = useState<{ klientId: number; glowne: Zawody | null } | null>(null);
  const dzis = dzisWarszawa();

  useEffect(() => {
    let anulowano = false;
    if (!klientId) return;
    wczytajZawody(supabase, klientId).then(lista => {
      if (!anulowano) setWynik({ klientId, glowne: podzielZawody(lista || [], dzisWarszawa()).glowne });
    }).catch(() => {});
    return () => { anulowano = true; };
  }, [supabase, klientId]);

  const glowne = wynik && wynik.klientId === klientId ? wynik.glowne : null;
  if (!glowne) return null;
  const s = stanOdliczania(glowne, dzis);
  const start = opisStartu(glowne);

  return (
    <section className="bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 border-2 border-amber-400 rounded-2xl px-4 py-3 shadow-sm text-white" data-testid="odliczanie-zawodow">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-black uppercase tracking-widest text-amber-300">{ikonaZawodow(glowne.rodzaj)} Moje zawody</div>
          <div className="font-black text-sm sm:text-base truncate">{glowne.nazwa}</div>
          <div className="text-[11px] text-sky-200 truncate">
            {opisDniTygodnia(glowne.data_od, glowne.data_do)}, {opisDat(glowne.data_od, glowne.data_do)}{glowne.miejsce ? ` • ${glowne.miejsce}` : ''}
          </div>
          {start && <div className="text-[11px] text-amber-200 font-bold">⏱️ Start: {start}</div>}
        </div>
        <div className="shrink-0 text-right">
          {s.stan === 'przed' ? (
            <>
              <div className="text-3xl font-black text-amber-400 leading-none" data-testid="odliczanie-zawodow-dni">{s.dni}</div>
              <div className="text-[10px] font-black uppercase tracking-wider text-sky-100">{s.dni === 1 ? 'dzień' : 'dni'}</div>
            </>
          ) : (
            <div className="text-sm font-black text-emerald-300">{s.stan === 'dzis' ? '🔥 DZIŚ!' : 'TRWAJĄ'}</div>
          )}
          <Link href="/hyrox" className="text-[10px] font-bold text-amber-300 underline">HYROX ›</Link>
        </div>
      </div>
    </section>
  );
}
