"use client";

// Profil klienta: „Dostępy dodatkowe” (np. HYROX Kraków) – osobno od karnetów.
// Bez ceny, rabatu, ciągłości i bufora. Daje prawo zapisu na wybrane zajęcia do podanej daty,
// ale tylko obok aktywnego karnetu; zapis na takie zajęcia nie zabiera wejścia.

import React, { useMemo, useState } from 'react';
import { odczytajDostepy, type DostepDodatkowy, type KlientZDostepami } from '@/lib/dostepyDodatkowe';

type Props = {
  klient: KlientZDostepami;
  zajeciaGrafiku: { title?: unknown; nazwa?: unknown }[]; // wiersze grafiku i zajęć jednorazowych
  edycja: boolean;
  onZapisz: (lista: DostepDodatkowy[]) => Promise<boolean>;
};

const dzisISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function DostepyDodatkowe({ klient, zajeciaGrafiku, edycja, onZapisz }: Props) {
  // Po zapisie pokazujemy listę, którą właśnie zapisaliśmy – odświeżenie profilu w tle może przyjść ze starszymi danymi.
  const [zapisane, setZapisane] = useState<DostepDodatkowy[] | null>(null);
  const dostepy = zapisane ?? odczytajDostepy(klient);
  const [formularz, setFormularz] = useState(false);
  const [nazwa, setNazwa] = useState('');
  const [wybrane, setWybrane] = useState<string[]>([]);
  const [inne, setInne] = useState('');
  const [waznyDo, setWaznyDo] = useState('');
  const [zapis, setZapis] = useState(false);

  const tytuly = useMemo(() => {
    const zbior = new Set<string>();
    (zajeciaGrafiku || []).forEach(z => {
      const t = String(z?.title || z?.nazwa || '').trim();
      if (t) zbior.add(t);
    });
    return Array.from(zbior).sort((a, b) => a.localeCompare(b, 'pl'));
  }, [zajeciaGrafiku]);

  const dzis = dzisISO();

  const wyczysc = () => {
    setFormularz(false);
    setNazwa('');
    setWybrane([]);
    setInne('');
    setWaznyDo('');
  };

  const dodaj = async () => {
    const zajecia = Array.from(new Set([...wybrane, ...inne.split(',').map(t => t.trim()).filter(Boolean)]));
    const nazwaDostepu = nazwa.trim() || zajecia[0] || '';
    if (!nazwaDostepu) { alert('Podaj nazwę dostępu.'); return; }
    if (zajecia.length === 0) { alert('Wybierz co najmniej jedne zajęcia.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(waznyDo)) { alert('Podaj datę „ważny do”.'); return; }
    if (waznyDo < dzis) { alert('Data „ważny do” nie może być w przeszłości.'); return; }
    setZapis(true);
    const zajete = new Set(dostepy.map(d => d.id));
    let nr = dostepy.length + 1;
    while (zajete.has(`${dzis}-${nr}`)) nr++;
    const nowy: DostepDodatkowy = {
      id: `${dzis}-${nr}`,
      nazwa: nazwaDostepu,
      zajecia,
      waznyDo,
      dodano: dzis,
    };
    const lista = [...dostepy, nowy];
    const ok = await onZapisz(lista);
    setZapis(false);
    if (ok) { setZapisane(lista); wyczysc(); }
  };

  const usun = async (d: DostepDodatkowy) => {
    if (!confirm(`Usunąć dostęp „${d.nazwa}”? Klubowicz nie będzie mógł zapisywać się na te zajęcia (istniejące zapisy zostają).`)) return;
    setZapis(true);
    const lista = dostepy.filter(x => x.id !== d.id);
    const ok = await onZapisz(lista);
    setZapis(false);
    if (ok) setZapisane(lista);
  };

  return (
    <div className="space-y-3" data-testid="dostepy-dodatkowe">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-black text-xs text-slate-500 uppercase tracking-wider whitespace-nowrap">Dostępy dodatkowe</h3>
        {edycja && !formularz && (
          <button
            onClick={() => { setFormularz(true); setWaznyDo(''); }}
            data-testid="dostep-dodaj"
            className="bg-white hover:bg-violet-50 text-violet-900 px-3 py-1.5 rounded-xl text-xs font-bold border border-violet-200 shadow-sm cursor-pointer transition-all whitespace-nowrap"
          >
            ➕ Dodaj dostęp
          </button>
        )}
      </div>
      <p className="text-[11px] text-slate-500 leading-snug">
        Prawo zapisu na wybrane zajęcia do podanej daty – obok aktywnego karnetu. Bez ceny, rabatu i ciągłości; zapis nie zabiera wejścia.
      </p>

      {dostepy.length === 0 && !formularz && (
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center text-slate-400 text-xs">Brak dostępów dodatkowych.</div>
      )}

      {dostepy.length > 0 && (
        <div className="space-y-2">
          {dostepy.map(d => {
            const wygasl = !d.waznyDo || d.waznyDo < dzis;
            return (
              <div key={d.id || d.nazwa} data-testid="dostep-pozycja"
                className={`flex items-start justify-between gap-3 rounded-2xl border p-3 ${wygasl ? 'bg-slate-50 border-slate-200 opacity-70' : 'bg-violet-50 border-violet-200'}`}>
                <div className="min-w-0">
                  <div className="font-black text-sm text-slate-900 truncate">🎫 {d.nazwa}</div>
                  <div className="text-[11px] text-slate-600 break-words">Zajęcia: {d.zajecia.join(', ') || '—'}</div>
                  <div className={`text-[11px] font-bold ${wygasl ? 'text-slate-500' : 'text-violet-800'}`}>
                    {wygasl ? `Wygasł ${d.waznyDo || ''}` : `Ważny do ${d.waznyDo}`}
                  </div>
                </div>
                {edycja && (
                  <button onClick={() => usun(d)} disabled={zapis} data-testid="dostep-usun"
                    className="shrink-0 bg-white hover:bg-rose-50 text-rose-700 px-2.5 py-1.5 rounded-xl text-xs font-bold border border-rose-200 cursor-pointer disabled:opacity-50">
                    Usuń
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {edycja && formularz && (
        <div className="bg-white border border-violet-200 rounded-2xl p-4 space-y-3 shadow-sm" data-testid="dostep-formularz">
          <label className="block text-[11px] font-bold text-slate-600">
            Nazwa
            <input value={nazwa} onChange={e => setNazwa(e.target.value)} placeholder="np. HYROX Kraków" data-testid="dostep-nazwa"
              className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-violet-500" />
          </label>
          <div className="text-[11px] font-bold text-slate-600">Zajęcia z grafiku</div>
          {tytuly.length > 0 ? (
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
              {tytuly.map(t => {
                const zaznaczone = wybrane.includes(t);
                return (
                  <button key={t} type="button" data-testid="dostep-zajecia"
                    onClick={() => setWybrane(prev => zaznaczone ? prev.filter(x => x !== t) : [...prev, t])}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${zaznaczone ? 'bg-violet-600 text-white border-violet-600' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`}>
                    {zaznaczone ? '✓ ' : ''}{t}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-slate-400">Brak zajęć w grafiku.</div>
          )}
          <label className="block text-[11px] font-bold text-slate-600">
            Inne zajęcia (nazwa jak w grafiku, kilka – po przecinku)
            <input value={inne} onChange={e => setInne(e.target.value)} placeholder="np. HYROX Kraków" data-testid="dostep-inne"
              className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-violet-500" />
          </label>
          <label className="block text-[11px] font-bold text-slate-600">
            Ważny do (włącznie)
            <input type="date" value={waznyDo} min={dzis} onChange={e => setWaznyDo(e.target.value)} data-testid="dostep-wazny-do"
              className="mt-1 w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-violet-500" />
          </label>
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={wyczysc} disabled={zapis}
              className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer">Anuluj</button>
            <button type="button" onClick={dodaj} disabled={zapis} data-testid="dostep-zapisz"
              className="px-3 py-2 rounded-xl text-xs font-bold bg-violet-600 text-white hover:bg-violet-700 cursor-pointer disabled:opacity-50">
              {zapis ? 'Zapisuję…' : 'Zapisz dostęp'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
