'use client';

// Strona główna klubowicza:
//  * 14 dni przed końcem umowy 12M (i w czasie bonusu za zawieszenie) – informacja, że można przedłużyć umowę
//    z tą samą ceną w zakładce Karnet; znika po podpisaniu przedłużenia,
//  * po podpisaniu przedłużenia – czerwony kafelek z pierwszą płatnością (prorata albo rata 1 / 12), kwotą i terminem
//    (3 dni od podpisu); znika po zapłacie. Bez zapłaty w terminie przedłużenie wygasa (baza: umowy_przedluzenie_wygas).
// Umowę przygotowaną przez klub pokazuje osobny pasek „Masz umowę do podpisania”.

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cenaPL, dataICzasPL } from '@/lib/umowy';
import {
  dataKrotko, krokPrzedluzenia, pierwszaPlatnoscCzeka, terminPierwszejPlatnosci, wczytajStanPrzedluzenia,
  type KarnetPrzedluzenia,
} from '@/lib/przedluzenieUmowy';

type Props = { supabase: SupabaseClient; klientId: number | string | null | undefined };

type DoZaplaty = { karnet: KarnetPrzedluzenia; podpisanoAt: string | null };

export default function PrzedluzenieUmowyBaner({ supabase, klientId }: Props) {
  const id = Number(klientId) || null;
  const [wynik, setWynik] = useState<{ id: number; karnet: KarnetPrzedluzenia | null; doZaplaty: DoZaplaty | null } | null>(null);

  useEffect(() => {
    let anulowano = false;
    if (!id) return;
    wczytajStanPrzedluzenia(supabase)
      .then(async s => {
        if (anulowano) return;
        const dzis = String(s.dzis || '');
        const k = s.karnety.find(x => x.plan?.mozna && !x.do_podpisu && !x.przedluzenie
          && (!x.plan.info_od || !dzis || dzis >= x.plan.info_od)) || null;
        // podpisane przedłużenie czekające na pierwszą płatność
        const kz = s.karnety.find(x => !!x.przedluzenie && pierwszaPlatnoscCzeka(x.przedluzenie)
          && !!krokPrzedluzenia({ przedluzenie: x.przedluzenie })) || null;
        let podpisanoAt: string | null = null;
        if (kz?.przedluzenie?.umowa_id) {
          const { data } = await supabase.from('umowy').select('podpisano_at').eq('id', kz.przedluzenie.umowa_id).maybeSingle();
          podpisanoAt = (data as { podpisano_at?: string | null } | null)?.podpisano_at ?? null;
        }
        if (anulowano) return;
        setWynik({ id, karnet: k, doZaplaty: kz ? { karnet: kz, podpisanoAt } : null });
      })
      .catch(() => { if (!anulowano) setWynik({ id, karnet: null, doZaplaty: null }); });
    return () => { anulowano = true; };
  }, [supabase, id]);

  const k = wynik && wynik.id === id ? wynik.karnet : null;
  const dz = wynik && wynik.id === id ? wynik.doZaplaty : null;
  if (!k && !dz) return null;
  const koniec = k ? (k.plan.koniec_umowy || k.plan.pokryte_do) : null;
  const p = dz?.karnet.przedluzenie || null;
  const krok = p ? krokPrzedluzenia({ przedluzenie: p }) : null;
  const termin = dz ? terminPierwszejPlatnosci(dz.podpisanoAt) : null;
  const nowa = p?.typ === 'nowa';

  return (
    <>
      {dz && p && krok && (
        <section data-testid="przedluzenie-zaplata-baner" className="bg-gradient-to-r from-rose-50 to-amber-50 border-2 border-rose-400 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-rose-100 border border-rose-300 flex items-center justify-center text-xl shrink-0">⏳</div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-rose-950 uppercase tracking-wide">
                {nowa ? 'Zapłać za nową umowę' : 'Zapłać za przedłużenie umowy'}
              </h2>
              <p className="text-[11px] sm:text-xs text-rose-900/90 font-medium">
                {krok.opis}: <strong className="font-black">{cenaPL(krok.cena)}</strong>.{' '}
                {termin ? <>Zapłać do <strong className="font-black">{dataICzasPL(termin)}</strong></> : 'Zapłać w ciągu 3 dni od podpisania'}
                {' '}– bez tej płatności {nowa ? 'nowa umowa wygaśnie' : 'przedłużenie wygaśnie'}.
              </p>
            </div>
          </div>
          <Link href="/karnet" data-testid="przedluzenie-zaplata-baner-otworz"
            className="bg-rose-600 hover:bg-rose-700 text-white font-black px-4 py-2.5 rounded-xl text-xs uppercase tracking-wider shrink-0 text-center">
            Zapłać w zakładce Karnet
          </Link>
        </section>
      )}
      {k && (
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
      )}
    </>
  );
}
