"use client";

// Strona główna: kafelek sprzedaży miejsc na wydarzenie z pulami cenowymi (np. obóz).
// 14 dni przed startem sprzedaży – „Sprzedaż startuje za …”, a w czasie sprzedaży – „Zostało X miejsc”,
// zawsze z przyciskiem do zakładki Wydarzenia. Znika po zamknięciu zapisów, po wyprzedaniu miejsc
// i po rozpoczęciu wydarzenia. Etap sprzedaży liczy baza (wydarzenia_ceny_dnia, czas polski).

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';

const DNI_PRZED_STARTEM = 14;

type Wydarzenie = { id: number; tytul: string | null; data_od: string | null; data_do: string | null; zadatek_do: string | null };
type Pula = { wydarzenie_id: number; liczba_miejsc: number | null };
type CenaDnia = { etap?: string; sprzedaz_start?: string };

export type KafelekSprzedazy = {
  id: number;
  tytul: string;
  rodzaj: 'przed' | 'trwa';
  startSprzedazy?: string;
  dniDoStartu?: number;
  wolneMiejsca?: number;
};

const dzisWarszawa = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });

const dniMiedzy = (od: string, doDnia: string) =>
  Math.round((Date.UTC(+doDnia.slice(0, 4), +doDnia.slice(5, 7) - 1, +doDnia.slice(8, 10))
    - Date.UTC(+od.slice(0, 4), +od.slice(5, 7) - 1, +od.slice(8, 10))) / 86400000);

const formatData = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

// Które wydarzenia pokazać i z jaką informacją (osobno, żeby dało się to sprawdzić bez ekranu)
export function kafelkiSprzedazy(wydarzenia: Wydarzenie[], pule: Pula[], ceny: Record<number, CenaDnia | null>, dzis: string): KafelekSprzedazy[] {
  const wynik: KafelekSprzedazy[] = [];
  for (const w of wydarzenia) {
    const pulaW = pule.filter(p => p.wydarzenie_id === w.id);
    const c = ceny[w.id];
    if (pulaW.length === 0 || !c) continue;
    if ((w.data_od || '') !== '' && String(w.data_od).slice(0, 10) <= dzis) continue; // wydarzenie już trwa albo minęło
    if (w.zadatek_do && String(w.zadatek_do).slice(0, 10) < dzis) continue; // zapisy zamknięte
    const tytul = (w.tytul || '').trim() || 'Wydarzenie';
    if (c.etap === 'przed' && c.sprzedaz_start) {
      const dni = dniMiedzy(dzis, c.sprzedaz_start);
      if (dni >= 1 && dni <= DNI_PRZED_STARTEM) {
        wynik.push({ id: w.id, tytul, rodzaj: 'przed', startSprzedazy: c.sprzedaz_start, dniDoStartu: dni });
      }
    } else if (c.etap === 'trwa') {
      // wolne miejsca: wszystkie pule wydarzenia (niesprzedane miejsca minionej puli przechodzą do następnej)
      const wolne = pulaW.reduce((s, p) => s + Math.max(0, Number(p.liczba_miejsc) || 0), 0);
      if (wolne > 0) wynik.push({ id: w.id, tytul, rodzaj: 'trwa', wolneMiejsca: wolne });
    }
  }
  return wynik;
}

const slowoMiejsc = (n: number) => {
  if (n === 1) return 'miejsce';
  const r10 = n % 10, r100 = n % 100;
  return r10 >= 2 && r10 <= 4 && (r100 < 12 || r100 > 14) ? 'miejsca' : 'miejsc';
};

export default function SprzedazWydarzeniaBaner({ supabase, zalogowany }: { supabase: SupabaseClient; zalogowany: boolean }) {
  const [kafelki, setKafelki] = useState<KafelekSprzedazy[]>([]);

  useEffect(() => {
    let anulowano = false;
    if (!zalogowany) return;
    const dzis = dzisWarszawa();
    (async () => {
      const [wRes, pRes, cRes] = await Promise.all([
        supabase.from('wydarzenia').select('id, tytul, data_od, data_do, zadatek_do').gt('data_od', dzis),
        supabase.from('wydarzenia_progi_cenowe').select('wydarzenie_id, liczba_miejsc'),
        supabase.rpc('wydarzenia_ceny_dnia')
      ]);
      if (anulowano || wRes.error || pRes.error || cRes.error) return;
      const ceny: Record<number, CenaDnia | null> = {};
      (Array.isArray(cRes.data) ? cRes.data : []).forEach((r: { wydarzenie_id: number; dzis: CenaDnia | null }) => {
        ceny[Number(r.wydarzenie_id)] = r.dzis;
      });
      setKafelki(kafelkiSprzedazy((wRes.data || []) as Wydarzenie[], (pRes.data || []) as Pula[], ceny, dzis));
    })().catch(() => {});
    return () => { anulowano = true; };
  }, [supabase, zalogowany]);

  if (kafelki.length === 0) return null;

  return (
    <>
      {kafelki.map(k => (
        <section key={k.id} data-testid="sprzedaz-wydarzenia"
          className="bg-gradient-to-r from-amber-500 via-amber-400 to-orange-400 border-2 border-amber-300 rounded-2xl px-4 py-3 sm:px-5 sm:py-4 shadow-md text-slate-950">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-full bg-white/80 border border-amber-200 flex items-center justify-center text-2xl shrink-0">
                {k.rodzaj === 'przed' ? '🚀' : '🔥'}
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-black uppercase tracking-widest text-amber-950/80">
                  {k.rodzaj === 'przed' ? 'Wkrótce start sprzedaży' : 'Sprzedaż trwa'}
                </div>
                <div className="font-black text-sm sm:text-base leading-tight">{k.tytul}</div>
                <div className="text-xs sm:text-sm font-bold mt-0.5" data-testid="sprzedaz-wydarzenia-opis">
                  {k.rodzaj === 'przed'
                    ? <>Sprzedaż miejsc startuje {k.dniDoStartu === 1 ? 'jutro' : `za ${k.dniDoStartu} dni`} – {formatData(k.startSprzedazy || '')}.</>
                    : <>Na wydarzenie {slowoMiejsc(k.wolneMiejsca || 0) === 'miejsca' ? 'zostały' : 'zostało'} <strong className="font-black">{k.wolneMiejsca} {slowoMiejsc(k.wolneMiejsca || 0)}</strong> {slowoMiejsc(k.wolneMiejsca || 0) === 'miejsc' ? 'dostępnych' : 'dostępne'}.</>}
                </div>
              </div>
            </div>
            <Link href="/wydarzenia" data-testid="sprzedaz-wydarzenia-link"
              className="shrink-0 text-center bg-slate-950 hover:bg-slate-800 text-white font-black text-xs sm:text-sm px-4 py-2.5 rounded-xl shadow-sm">
              Szczegóły w zakładce Wydarzenia ›
            </Link>
          </div>
        </section>
      ))}
    </>
  );
}
