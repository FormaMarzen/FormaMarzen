'use client';

// Okno „Opłać ratę umowy” w profilu klubowicza (panel administratora): wpłata gotówką albo przelewem.
// Cena raty – z karnetu klubowicza (promocyjna albo z cennika); zmienia się ją w „Edytuj karnet”.
import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { oplacRateUmowyAdmin, rataUmowy, type KarnetUmowy, type MetodaWplaty, type WynikRaty } from '@/lib/rataUmowy';

type Props = {
  supabase: SupabaseClient;
  klientId: number | string;
  imieNazwisko: string;
  karnet: KarnetUmowy;
  cenaCennik?: number | null;
  onClose: () => void;
  onOplacono: (wynik: WynikRaty) => void;
};

export default function OplacRateUmowy({ supabase, klientId, imieNazwisko, karnet, cenaCennik, onClose, onOplacono }: Props) {
  const [zapis, setZapis] = useState(false);
  const [blad, setBlad] = useState('');
  const r = rataUmowy(karnet, cenaCennik);

  const oplac = async (metoda: MetodaWplaty) => {
    if (zapis) return;
    const nazwaMetody = metoda === 'przelew' ? 'przelewem na konto' : 'gotówką';
    if (!confirm(`Potwierdzasz wpłatę ${r.cena.toFixed(2)} PLN ${nazwaMetody} za ratę ${r.nastepna}?`)) return;
    setZapis(true);
    setBlad('');
    try {
      const wynik = await oplacRateUmowyAdmin(supabase, { klientId, karnetId: karnet.id, metoda, cenaCennik });
      if (!wynik.ok) {
        setBlad(wynik.powod || 'Nie udało się zapisać wpłaty.');
        return;
      }
      onOplacono(wynik);
    } finally {
      setZapis(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-emerald-200" data-testid="okno-oplac-rate">
        <div className="flex items-center justify-between border-b border-emerald-100 pb-3">
          <h3 className="font-black text-sm text-emerald-950 uppercase tracking-wider">💳 Opłać ratę umowy – {imieNazwisko}</h3>
          <button onClick={onClose} className="text-slate-400 font-bold cursor-pointer" aria-label="Zamknij">✕</button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1">
            <div className="font-bold text-slate-900 text-sm">{String(karnet.nazwa ?? '')}</div>
            <div className="text-slate-600">Obecna rata: <span className="font-bold">{String(karnet.rata ?? '0 / 12')}</span> • ważna do <span className="font-mono">{String(karnet.waznyDo ?? '-')}</span></div>
          </div>

          {r.oplaconaCalosc ? (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 font-bold text-amber-900">
              Umowa jest w całości opłacona – nie ma kolejnej raty do zapłaty.
            </div>
          ) : (
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3 space-y-1.5">
              <div className="flex justify-between"><span className="text-slate-600">Opłacana rata:</span><span className="font-black">{r.nastepna}</span></div>
              <div className="flex justify-between"><span className="text-slate-600">Ważna do:</span><span className="font-black font-mono">{r.nowaWaznosc}</span></div>
              <div className="flex justify-between pt-1 border-t border-emerald-200">
                <span className="text-slate-900 font-black">Kwota raty:</span>
                <span className="font-black text-emerald-700" data-testid="kwota-raty">{r.cena.toFixed(2)} PLN</span>
              </div>
              {r.opisPrzedluzenia && (
                <div className="text-[11px] font-bold text-violet-800" data-testid="oplac-rate-przedluzenie">{r.opisPrzedluzenia}</div>
              )}
              <div className="text-[11px] text-slate-500">
                {r.opisPrzedluzenia ? 'Kwota z podpisanego przedłużenia umowy. ' : ''}{r.promocyjna
                  ? `Cena promocyjna z karnetu klubowicza (w cenniku ${r.cenaCennik?.toFixed(2)} PLN).`
                  : 'Cena z karnetu klubowicza.'}{' '}
                Zmienisz ją w „Edytuj karnet”.
              </div>
            </div>
          )}

          {blad && <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 font-bold text-rose-800">{blad}</div>}
        </div>

        <div className="pt-3 flex justify-between items-center gap-2 border-t border-emerald-100">
          <button type="button" onClick={onClose} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer text-xs">
            {r.oplaconaCalosc ? 'Zamknij' : 'Anuluj'}
          </button>
          {!r.oplaconaCalosc && (
            <div className="flex gap-2">
              <button type="button" disabled={zapis} onClick={() => oplac('przelew')} className="bg-sky-100 hover:bg-sky-200 text-sky-900 font-black px-4 py-2.5 rounded-xl cursor-pointer text-xs disabled:opacity-50">
                🏦 Przelew
              </button>
              <button type="button" disabled={zapis} onClick={() => oplac('gotowka')} className="bg-emerald-700 hover:bg-emerald-800 text-white font-black px-4 py-2.5 rounded-xl cursor-pointer text-xs disabled:opacity-50">
                💵 Gotówka
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
