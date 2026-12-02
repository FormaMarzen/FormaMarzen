"use client";

// Przełącznik „Dostęp HYROX” w profilu klienta (panel administratora)

import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

export default function PrzelacznikHyrox({ supabase, klientId }: { supabase: SupabaseClient; klientId: number | string }) {
  const [dostep, setDostep] = useState<boolean | null>(null);
  const [zapis, setZapis] = useState(false);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data } = await supabase.from('hyrox_zawodnicy').select('aktywny').eq('klient_id', klientId).maybeSingle();
      if (!anulowano) setDostep(!!data?.aktywny);
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId]);

  const przelacz = async () => {
    if (dostep === null) return;
    setZapis(true);
    const nowy = !dostep;
    const { error } = await supabase.from('hyrox_zawodnicy')
      .upsert([{ klient_id: Number(klientId), aktywny: nowy, updated_at: new Date().toISOString() }], { onConflict: 'klient_id' });
    if (error) alert(`Nie udało się zmienić dostępu HYROX: ${error.message}`);
    else setDostep(nowy);
    setZapis(false);
  };

  return (
    <button onClick={przelacz} disabled={dostep === null || zapis} data-testid="przelacznik-hyrox"
      className={`px-3 sm:px-4 py-2 rounded-xl text-xs font-bold shadow-sm transition-all cursor-pointer flex items-center gap-2 max-w-full text-left ${
        dostep ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 hover:bg-emerald-200' : 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
      }`}>
      <span className="truncate">{dostep === null ? '🏁 HYROX…' : dostep ? '🏁 Dostęp HYROX: włączony (Odbierz)' : '🏁 Nadaj dostęp HYROX'}</span>
    </button>
  );
}
