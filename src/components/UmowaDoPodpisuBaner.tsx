"use client";

// Strona główna klubowicza: „Masz umowę do podpisania” → okno z danymi, treścią, zgodami i podpisem.
// Widać tylko własne umowy (zasady w bazie); pasek znika po podpisie albo gdy minie czas na podpis.
// Umowy z zakupu w zakładce Karnet się tu nie pokazują – klubowicz podpisuje je w oknie zakupu.

import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import UmowaPodpis from './UmowaPodpis';
import { NAZWA_RODZAJU, dataICzasPL, dataPL, czekaNaPodpis, type Umowa } from '@/lib/umowy';
import { umowaZZakupu } from '@/lib/zakupUmowy';

type Props = { supabase: SupabaseClient; klientId: number | string | null | undefined; urodziny?: string | null };

export default function UmowaDoPodpisuBaner({ supabase, klientId, urodziny }: Props) {
  const id = Number(klientId);
  const [wynik, setWynik] = useState<{ id: number; umowa: Umowa | null } | null>(null);
  const [otwarta, setOtwarta] = useState<Umowa | null>(null);

  useEffect(() => {
    let anulowano = false;
    if (!id) return;
    supabase.from('umowy').select('*').eq('klient_id', id).eq('status', 'do_podpisu')
      .gt('podpisz_do', new Date().toISOString()).order('utworzono_at', { ascending: false }).limit(5)
      .then(({ data }) => {
        if (!anulowano) setWynik({ id, umowa: ((data || []) as Umowa[]).find(u => !umowaZZakupu(u)) || null });
      });
    return () => { anulowano = true; };
  }, [supabase, id]);

  const umowa = wynik && wynik.id === id ? wynik.umowa : null;

  return (
    <>
      {umowa && czekaNaPodpis(umowa) && (
        <section data-testid="umowa-baner" className="bg-gradient-to-r from-emerald-50 to-sky-50 border-2 border-emerald-400 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-100 border border-emerald-300 flex items-center justify-center text-xl shrink-0">✍️</div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-emerald-950 uppercase tracking-wide">Masz umowę do podpisania</h2>
              <p className="text-[11px] sm:text-xs text-emerald-900/90 font-medium">
                {NAZWA_RODZAJU[umowa.rodzaj] || umowa.rodzaj}, od {dataPL(umowa.data_od)}.
                {umowa.podpisz_do ? ` Podpisz do ${dataICzasPL(umowa.podpisz_do)}.` : ''}
              </p>
            </div>
          </div>
          <button type="button" data-testid="umowa-baner-otworz" onClick={() => setOtwarta(umowa)}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2.5 rounded-xl cursor-pointer text-xs uppercase tracking-wider shrink-0">
            Przeczytaj i podpisz
          </button>
        </section>
      )}
      {otwarta && (
        <UmowaPodpis supabase={supabase} umowa={otwarta} urodziny={urodziny}
          onZamknij={() => setOtwarta(null)}
          onPodpisana={u => setWynik({ id, umowa: u })} />
      )}
    </>
  );
}
