"use client";

// HYROX – pobranie pliku z tygodnia (niedziela–sobota) do Excela albo PDF

import React, { useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ostatniTydzien } from '@/lib/hyrox';
import { tygodnieDoWyboru, pobierzTydzien, eksportExcel, eksportPdf } from '@/lib/hyroxEksport';

function zapiszPlik(blob: Blob, nazwa: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nazwa;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export default function EksportTygodnia({ supabase, klientId, zawodnik }: { supabase: SupabaseClient; klientId: number; zawodnik: string }) {
  const tygodnie = useMemo(() => tygodnieDoWyboru(), []);
  const [od, setOd] = useState(() => ostatniTydzien().od);
  const [trwa, setTrwa] = useState<'xlsx' | 'pdf' | null>(null);
  const [komunikat, setKomunikat] = useState<string | null>(null);

  const pobierz = async (format: 'xlsx' | 'pdf') => {
    const t = tygodnie.find(x => x.od === od) || tygodnie[0];
    setTrwa(format);
    setKomunikat(null);
    try {
      const dane = await pobierzTydzien(supabase, klientId, zawodnik, t.od, t.do);
      if (format === 'xlsx') {
        const { nazwa, bajty } = eksportExcel(dane);
        zapiszPlik(new Blob([bajty as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nazwa);
        setKomunikat(`Pobrano plik Excel: ${nazwa}`);
      } else {
        const { nazwa, blob } = await eksportPdf(dane);
        zapiszPlik(blob, nazwa);
        setKomunikat(`Pobrano plik PDF: ${nazwa}`);
      }
    } catch (e: unknown) {
      setKomunikat(`Nie udało się przygotować pliku: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTrwa(null);
    }
  };

  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-2" data-testid="hyrox-eksport">
      <div className="flex flex-col md:flex-row md:items-center gap-2 justify-between">
        <h3 className="text-xs font-black uppercase tracking-wider text-sky-950">📥 Plik z tygodnia (niedziela–sobota)</h3>
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <select value={od} onChange={e => setOd(e.target.value)} data-testid="hyrox-eksport-tydzien"
            className="bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700">
            {tygodnie.map(t => <option key={t.od} value={t.od}>{t.opis}</option>)}
          </select>
          <div className="flex gap-2">
            <button onClick={() => pobierz('xlsx')} disabled={!!trwa} data-testid="hyrox-eksport-excel"
              className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-xs px-4 py-2 rounded-xl cursor-pointer whitespace-nowrap">
              {trwa === 'xlsx' ? 'Przygotowuję…' : '⬇ Excel'}
            </button>
            <button onClick={() => pobierz('pdf')} disabled={!!trwa} data-testid="hyrox-eksport-pdf"
              className="flex-1 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-black text-xs px-4 py-2 rounded-xl cursor-pointer whitespace-nowrap">
              {trwa === 'pdf' ? 'Przygotowuję…' : '⬇ PDF'}
            </button>
          </div>
        </div>
      </div>
      <p className="text-[11px] text-slate-500">Dane dzień po dniu, średnia tygodnia i 30 dni, strefy tętna, treningi z okrążeniami, waga i notatki. Plik możesz też wgrać trenerowi AI.</p>
      {komunikat && <p className="text-[11px] font-bold text-sky-800" data-testid="hyrox-eksport-komunikat">{komunikat}</p>}
    </section>
  );
}
