"use client";

// Strona główna: „X prosi o dostęp do Twojego konta” – odpowiedź od razu (oświadczenie + „Daj dostęp” / „Odrzuć”).
// Pasek znika po odpowiedzi albo gdy prośba wygaśnie (7 dni). Bez zmiany w bazie (stara baza) – nic się nie pokazuje.

import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { pobierzMoje, type KontoRodzinnePowiazanie } from '@/lib/kontoRodzinne';
import { ProsbaDoMnie } from './KontoRodzinne';

type Props = { supabase: SupabaseClient; klientId: number | string | null | undefined };

export default function KontoRodzinneBaner({ supabase, klientId }: Props) {
  const id = Number(klientId) || 0;
  const [wynik, setWynik] = useState<{ id: number; prosby: KontoRodzinnePowiazanie[] } | null>(null);
  const [wersja, setWersja] = useState(0);

  useEffect(() => {
    if (!id) return;
    let anulowano = false;
    pobierzMoje(supabase).then(l => {
      if (!anulowano) setWynik({ id, prosby: (l?.moje_konto || []).filter(p => p.status === 'zaproszenie') });
    });
    return () => { anulowano = true; };
  }, [supabase, id, wersja]);

  const prosby = wynik && wynik.id === id ? wynik.prosby : [];
  if (prosby.length === 0) return null;

  return (
    <section data-testid="kr-baner" className="bg-gradient-to-r from-amber-50 to-sky-50 border-2 border-amber-400 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-amber-100 border border-amber-300 flex items-center justify-center text-xl shrink-0">👨‍👩‍👧</div>
        <div>
          <h2 className="text-sm sm:text-base font-black text-amber-950 uppercase tracking-wide">Prośba o dostęp do Twojego konta</h2>
          <p className="text-[11px] sm:text-xs text-amber-900/90 font-medium">
            Konto rodzinne: osoba z dostępem może zarządzać Twoim kontem w aplikacji. Dostęp możesz w każdej chwili wycofać w profilu.
          </p>
        </div>
      </div>
      <div className="space-y-2">
        {prosby.map(p => <ProsbaDoMnie key={p.id} supabase={supabase} p={p} onZmiana={() => setWersja(v => v + 1)} />)}
      </div>
    </section>
  );
}
