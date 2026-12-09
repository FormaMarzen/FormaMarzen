'use client';

// Strona główna klubowicza: 14 dni przed końcem umowy 12M (i w czasie bonusu za zawieszenie) – informacja,
// że można przedłużyć umowę z tą samą ceną w zakładce Karnet. Znika po podpisaniu przedłużenia.
// Umowę przygotowaną przez klub pokazuje osobny pasek „Masz umowę do podpisania”.

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cenaPL } from '@/lib/umowy';
import { dataKrotko, wczytajStanPrzedluzenia, type KarnetPrzedluzenia } from '@/lib/przedluzenieUmowy';

type Props = { supabase: SupabaseClient; klientId: number | string | null | undefined };

export default function PrzedluzenieUmowyBaner({ supabase, klientId }: Props) {
  const id = Number(klientId) || null;
  const [wynik, setWynik] = useState<{ id: number; karnet: KarnetPrzedluzenia | null } | null>(null);

  useEffect(() => {
    let anulowano = false;
    if (!id) return;
    wczytajStanPrzedluzenia(supabase)
      .then(s => {
        if (anulowano) return;
        const dzis = String(s.dzis || '');
        const k = s.karnety.find(x => x.plan?.mozna && !x.do_podpisu && !x.przedluzenie
          && (!x.plan.info_od || !dzis || dzis >= x.plan.info_od)) || null;
        setWynik({ id, karnet: k });
      })
      .catch(() => { if (!anulowano) setWynik({ id, karnet: null }); });
    return () => { anulowano = true; };
  }, [supabase, id]);

  const k = wynik && wynik.id === id ? wynik.karnet : null;
  if (!k) return null;
  const koniec = k.plan.koniec_umowy || k.plan.pokryte_do;

  return (
    <section data-testid="przedluzenie-baner" className="bg-gradient-to-r from-violet-50 to-sky-50 border-2 border-violet-300 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-violet-100 border border-violet-300 flex items-center justify-center text-xl shrink-0">🔁</div>
        <div>
          <h2 className="text-sm sm:text-base font-black text-violet-950 uppercase tracking-wide">
            {k.plan.bonus_trwa ? 'Trwa bonus za zawieszenie – przedłuż umowę' : `Twoja umowa kończy się ${dataKrotko(koniec)}`}
          </h2>
          <p className="text-[11px] sm:text-xs text-violet-900/90 font-medium">
            Przedłuż ją z tą samą ceną ({cenaPL(k.plan.cena)} / mies.) – nowa umowa od {dataKrotko(k.plan.start)}.
            {k.plan.pokryte_do ? ` Możesz to zrobić do ${dataKrotko(k.plan.pokryte_do)}.` : ''}
          </p>
        </div>
      </div>
      <Link href="/karnet" data-testid="przedluzenie-baner-otworz"
        className="bg-violet-600 hover:bg-violet-700 text-white font-black px-4 py-2.5 rounded-xl text-xs uppercase tracking-wider shrink-0 text-center">
        Przedłuż w zakładce Karnet
      </Link>
    </section>
  );
}
