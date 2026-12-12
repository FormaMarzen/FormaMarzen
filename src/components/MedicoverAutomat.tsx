"use client";

// Profil klubowicza (admin): ramka przy karnecie Medicover – daty liczone przez automat usuwania
// (medicover_stan) i ręczna ochrona tego karnetu do wybranej daty (medicover_ochrona_ustaw).
// Ochrona dotyczy tylko tego karnetu; nowy karnet Medicover jej nie dziedziczy.

import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Stan = {
  karnet_id: string;
  zakup: string | null;
  wazny_do: string | null;
  zawieszony: boolean;
  ostatnia_obecnosc: string | null;
  najblizszy_zapis: string | null;
  chroniony_do: string | null;
  usuniecie_dnia: string | null;
  powod: string | null;
  wygasnie_wczesniej: boolean;
};

type Props = {
  supabase: SupabaseClient;
  klientId: number | string;
  karnetId: string | number;
  wersja?: string; // zmienia się, gdy zmienią się karnety – wtedy wczytujemy ponownie
  onZmiana?: () => void;
};

const pl = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '—');
const dzisISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());

export default function MedicoverAutomat({ supabase, klientId, karnetId, wersja, onZmiana }: Props) {
  const [stan, setStan] = useState<Stan | null>(null);
  const [blad, setBlad] = useState('');
  const [edycja, setEdycja] = useState(false);
  const [data, setData] = useState('');
  const [zapis, setZapis] = useState(false);

  const pobierz = useCallback(async (): Promise<{ stan: Stan | null; blad: string }> => {
    const { data: wynik, error } = await supabase.rpc('medicover_stan', { p_klient_id: Number(klientId) });
    if (error) return { stan: null, blad: error.code === '42501' ? '' : 'Nie udało się wczytać dat Medicover.' };
    const lista: Stan[] = Array.isArray(wynik) ? wynik : [];
    return { stan: lista.find(s => String(s.karnet_id) === String(karnetId)) || null, blad: '' };
  }, [supabase, klientId, karnetId]);

  const wczytaj = useCallback(async () => {
    const w = await pobierz();
    setStan(w.stan);
    setBlad(w.blad);
  }, [pobierz]);

  useEffect(() => {
    let aktywny = true;
    pobierz().then(w => {
      if (!aktywny) return;
      setStan(w.stan);
      setBlad(w.blad);
    });
    return () => { aktywny = false; };
  }, [pobierz, wersja]);

  const zapisz = async (nowa: string | null) => {
    if (zapis) return;
    setZapis(true);
    setBlad('');
    const { data: w, error } = await supabase.rpc('medicover_ochrona_ustaw', {
      p_klient_id: Number(klientId), p_karnet_id: String(karnetId), p_chroniony_do: nowa,
    });
    setZapis(false);
    if (error || !w?.ok) { setBlad(w?.message || 'Nie udało się zapisać ochrony.'); return; }
    setEdycja(false);
    await wczytaj();
    onZmiana?.();
  };

  if (!stan) {
    return blad ? <div className="text-[11px] text-rose-700 font-bold">{blad}</div> : null;
  }

  return (
    <div data-medicover-automat={String(karnetId)} className="bg-teal-50 border border-teal-200 rounded-xl p-3 space-y-2">
      <div className="text-[11px] font-black text-teal-900 uppercase tracking-wider">🩺 Medicover – automat usuwania</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <div><div className="text-slate-500 font-bold">Zakup</div><div className="font-black text-slate-900">{pl(stan.zakup)}</div></div>
        <div><div className="text-slate-500 font-bold">Ostatni trening</div><div className="font-black text-slate-900" data-medicover-ostatni>{stan.ostatnia_obecnosc ? pl(stan.ostatnia_obecnosc) : 'brak'}</div></div>
        <div><div className="text-slate-500 font-bold">Najbliższy zapis</div><div className="font-black text-slate-900">{stan.najblizszy_zapis ? pl(stan.najblizszy_zapis) : 'brak'}</div></div>
        <div>
          <div className="text-slate-500 font-bold">Usunięcie przez automat</div>
          <div className="font-black text-rose-700" data-medicover-usuniecie>
            {stan.zawieszony ? 'nie – karnet zawieszony' : pl(stan.usuniecie_dnia)}
          </div>
        </div>
      </div>
      {!stan.zawieszony && stan.usuniecie_dnia && (
        <div className="text-[11px] text-slate-600">
          Jeśli do tego dnia nie będzie treningu (powód: {stan.powod}). Każdy trening przesuwa termin o 10 dni.
          {stan.wygasnie_wczesniej && <> Karnet i tak wygaśnie wcześniej – {pl(stan.wazny_do)}.</>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="text-[11px] font-bold text-slate-700" data-medicover-ochrona>
          🛡️ Ochrona: {stan.chroniony_do ? <span className="text-emerald-800 font-black">do {pl(stan.chroniony_do)} włącznie</span> : 'brak'}
        </span>
        {!edycja && (
          <button
            type="button"
            data-medicover-ochrona-zmien
            onClick={() => { setData(stan.chroniony_do || dzisISO()); setEdycja(true); setBlad(''); }}
            className="bg-white hover:bg-teal-100 text-teal-900 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-teal-300 cursor-pointer"
          >
            {stan.chroniony_do ? '✏️ Zmień ochronę' : '🛡️ Ustaw ochronę'}
          </button>
        )}
        {!edycja && stan.chroniony_do && (
          <button
            type="button"
            data-medicover-ochrona-zdejmij
            disabled={zapis}
            onClick={() => zapisz(null)}
            className="bg-white hover:bg-rose-50 text-rose-700 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-rose-200 cursor-pointer disabled:opacity-50"
          >
            Zdejmij ochronę
          </button>
        )}
      </div>

      {edycja && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[11px] font-bold text-slate-700">Nie usuwaj karnetu do (włącznie):</label>
          <input
            type="date"
            data-medicover-ochrona-data
            value={data}
            min={dzisISO()}
            onChange={e => setData(e.target.value)}
            className="border border-slate-300 rounded-lg px-2 py-1 text-xs"
          />
          <button
            type="button"
            data-medicover-ochrona-zapisz
            disabled={zapis || !data}
            onClick={() => zapisz(data)}
            className="bg-teal-600 hover:bg-teal-700 text-white px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50"
          >
            {zapis ? 'Zapisuję…' : 'Zapisz'}
          </button>
          <button type="button" onClick={() => setEdycja(false)} className="text-[11px] font-bold text-slate-500 cursor-pointer">Anuluj</button>
        </div>
      )}
      {blad && <div className="text-[11px] text-rose-700 font-bold">{blad}</div>}
    </div>
  );
}
