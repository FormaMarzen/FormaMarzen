"use client";

// Strona główna: „X prosi o dostęp do Twojego konta” – odpowiedź od razu (oświadczenie + „Daj dostęp” / „Odrzuć”).
// Pasek znika po odpowiedzi albo gdy prośba wygaśnie (7 dni). Bez zmiany w bazie (stara baza) – nic się nie pokazuje.
// Część 2: „Przełącz użytkownika” – przyciski przełączenia na konta, do których mam aktywny dostęp.
// Po przełączeniu na cudze konto nic z tego się nie pokazuje (ustawienia konta rodzinnego są zablokowane).

import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { jestPrzelaczony, pobierzMoje, stanPrzelaczenia, type KontoRodzinnePowiazanie } from '@/lib/kontoRodzinne';
import { PrzyciskPrzelacz, ProsbaDoMnie } from './KontoRodzinne';

type Props = { supabase: SupabaseClient; klientId: number | string | null | undefined };

export default function KontoRodzinneBaner({ supabase, klientId }: Props) {
  const id = Number(klientId) || 0;
  const [wynik, setWynik] = useState<{ id: number; prosby: KontoRodzinnePowiazanie[]; dostepy: KontoRodzinnePowiazanie[] } | null>(null);
  const [wersja, setWersja] = useState(0);
  const [przelaczony] = useState(() => jestPrzelaczony());

  useEffect(() => {
    if (!id || przelaczony) return;
    let anulowano = false;
    Promise.all([pobierzMoje(supabase), stanPrzelaczenia(supabase)]).then(([l, stan]) => {
      if (anulowano) return;
      setWynik({
        id,
        prosby: (l?.moje_konto || []).filter(p => p.status === 'zaproszenie'),
        // przełączanie tylko na swoim koncie i gdy baza ma część 2
        dostepy: stan.stan === 'brak' ? (l?.zarzadzam || []).filter(p => p.status === 'aktywne') : [],
      });
    });
    return () => { anulowano = true; };
  }, [supabase, id, wersja, przelaczony]);

  const prosby = wynik && wynik.id === id ? wynik.prosby : [];
  const dostepy = wynik && wynik.id === id ? wynik.dostepy : [];
  if (prosby.length === 0 && dostepy.length === 0) return null;

  return (
    <>
    {dostepy.length > 0 && (
      <section data-testid="kr-przelacz-uzytkownika" className="bg-white border-2 border-sky-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-full bg-sky-100 border border-sky-200 flex items-center justify-center text-xl shrink-0">🔄</div>
          <div>
            <h2 className="text-sm sm:text-base font-black text-sky-950 uppercase tracking-wide">Przełącz użytkownika</h2>
            <p className="text-[11px] sm:text-xs text-slate-600 font-medium">
              Konto rodzinne: możesz przejść na konto osoby, która dała Ci dostęp, i działać w jej imieniu. Na górze ekranu zobaczysz, na czyim koncie jesteś.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {dostepy.map(p => <PrzyciskPrzelacz key={p.id} supabase={supabase} p={p} testId={`kr-przelacz-glowna-${p.id}`} duzy />)}
        </div>
      </section>
    )}
    {prosby.length > 0 && (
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
    )}
    </>
  );
}
