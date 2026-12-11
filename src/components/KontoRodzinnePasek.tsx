"use client";

// Konto rodzinne – część 2: pasek na górze ekranu „Jesteś na koncie: …” + „Wróć na swoje konto”.
// Sprawdza w bazie, czy bieżąca sesja to przełączenie na cudze konto (przy starcie, co minutę i po powrocie do aplikacji).
// Gdy właściciel konta wycofa dostęp (albo administrator usunie powiązanie), baza od razu odrzuca sesję –
// pasek to wykrywa i wraca na własne konto z komunikatem.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { jestPrzelaczony, nazwaOsoby, stanPrzelaczenia, wrocNaSwojeKonto, zapomnijPowrot, type KontoRodzinneOsoba } from '@/lib/kontoRodzinne';

export default function KontoRodzinnePasek({ supabase }: { supabase: SupabaseClient }) {
  const [wlasciciel, setWlasciciel] = useState<KontoRodzinneOsoba | null | undefined>(undefined);
  const [trwa, setTrwa] = useState(false);
  const wraca = useRef(false);

  const wroc = useCallback(async (komunikat?: string) => {
    if (wraca.current) return;
    wraca.current = true;
    setTrwa(true);
    if (komunikat) alert(komunikat);
    const udalo = await wrocNaSwojeKonto(supabase);
    window.location.href = udalo ? '/' : '/login';
  }, [supabase]);

  const sprawdz = useCallback(async () => {
    if (wraca.current) return;
    const stan = await stanPrzelaczenia(supabase);
    if (stan.stan === 'aktywna') {
      setWlasciciel(stan.wlasciciel || null);
    } else if (stan.stan === 'zakonczona') {
      wroc('Dostęp do tego konta został zakończony (wycofany przez właściciela albo usunięty). Wracasz na swoje konto.');
    } else if (stan.stan === 'brak') {
      setWlasciciel(undefined);
      // zapamiętana własna sesja bez przełączenia (np. zalogowano się ponownie) – sprzątamy po cichu
      if (jestPrzelaczony()) zapomnijPowrot();
    }
    // „niedostepne” (np. brak internetu) – bez zmian
  }, [supabase, wroc]);

  useEffect(() => {
    const start = setTimeout(sprawdz, 0);
    const co = setInterval(() => { if (jestPrzelaczony()) sprawdz(); }, 60_000);
    const powrot = () => { if (jestPrzelaczony() && document.visibilityState === 'visible') sprawdz(); };
    document.addEventListener('visibilitychange', powrot);
    window.addEventListener('focus', powrot);
    return () => {
      clearTimeout(start);
      clearInterval(co);
      document.removeEventListener('visibilitychange', powrot);
      window.removeEventListener('focus', powrot);
    };
  }, [sprawdz]);

  if (wlasciciel === undefined) return null;

  return (
    <div data-testid="kr-pasek" className="bg-amber-400 text-amber-950 px-4 md:px-6 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 shadow-sm relative z-10">
      <div className="text-xs sm:text-sm font-black flex items-center gap-2">
        <span>👤</span>
        <span>Jesteś na koncie: <span data-testid="kr-pasek-nazwa">{nazwaOsoby(wlasciciel)}</span></span>
      </div>
      <button type="button" data-testid="kr-wroc" disabled={trwa} onClick={() => wroc()}
        className="bg-sky-950 hover:bg-sky-900 text-white font-black px-3 py-1.5 rounded-lg text-[11px] sm:text-xs cursor-pointer disabled:opacity-60">
        {trwa ? 'Wracanie…' : '↩️ Wróć na swoje konto'}
      </button>
    </div>
  );
}
