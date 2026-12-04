"use client";

// HYROX – rodzaj treningu zawodnika (tylko administrator): personalny (stałe dni i godziny) albo grupowy (grafik klubu).
// Trener AI dostaje tę informację przez łącznik; przy grupowych sam sprawdza grafik (narzędzie sprawdz_grafik).

import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DNI_TYGODNIA, czyRodzajTreningu, poprawneTreningi, opisTreningow,
  type RodzajTreningu as Rodzaj, type TreningPersonalny, type KluczDnia,
} from '@/lib/hyroxTreningi';

export default function RodzajTreningu({ supabase, klientId }: { supabase: SupabaseClient; klientId: number }) {
  const [wczytano, setWczytano] = useState(false);
  const [brakKolumn, setBrakKolumn] = useState(false);
  const [rodzaj, setRodzaj] = useState<Rodzaj | null>(null);
  const [treningi, setTreningi] = useState<TreningPersonalny[]>([]);
  const [zapisane, setZapisane] = useState<TreningPersonalny[]>([]);
  const [zapis, setZapis] = useState(false);
  const [komunikat, setKomunikat] = useState<string | null>(null);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data, error } = await supabase.from('hyrox_zawodnicy').select('rodzaj_treningu, treningi_personalne').eq('klient_id', klientId).maybeSingle();
      if (anulowano) return;
      if (error) { setBrakKolumn(true); setWczytano(true); return; }
      const r = data?.rodzaj_treningu;
      const t = poprawneTreningi(data?.treningi_personalne);
      setRodzaj(czyRodzajTreningu(r) ? r : null);
      setTreningi(t);
      setZapisane(t);
      setWczytano(true);
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId]);

  const zapiszDoBazy = async (zmiany: Record<string, unknown>) => {
    setZapis(true);
    const { error } = await supabase.from('hyrox_zawodnicy').update({ ...zmiany, updated_at: new Date().toISOString() }).eq('klient_id', klientId);
    setZapis(false);
    if (error) { setKomunikat(`Nie udało się zapisać: ${error.message}`); return false; }
    return true;
  };

  const wybierz = async (r: Rodzaj) => {
    if (r === rodzaj || zapis) return;
    setKomunikat(null);
    if (await zapiszDoBazy({ rodzaj_treningu: r })) {
      setRodzaj(r);
      setKomunikat(r === 'grupowy' ? 'Zapisano: treningi grupowe – trener AI sprawdzi grafik klubu.' : 'Zapisano: trening personalny – wpisz dni i godziny.');
    }
  };

  const zapiszTreningi = async () => {
    const czyste = poprawneTreningi(treningi);
    if (czyste.length !== treningi.length) { setKomunikat('Uzupełnij dzień i godzinę rozpoczęcia w każdym wierszu (albo usuń pusty wiersz).'); return; }
    if (await zapiszDoBazy({ treningi_personalne: czyste })) {
      setTreningi(czyste);
      setZapisane(czyste);
      setKomunikat(czyste.length ? `Zapisano treningi: ${opisTreningow(czyste)}.` : 'Zapisano: brak stałych treningów personalnych.');
    }
  };

  const zmien = (i: number, pole: keyof TreningPersonalny, wartosc: string) =>
    setTreningi(lista => lista.map((t, j) => (j === i ? { ...t, [pole]: pole === 'koniec' ? (wartosc || null) : wartosc } as TreningPersonalny : t)));

  const zmieniono = JSON.stringify(treningi) !== JSON.stringify(zapisane);

  if (!wczytano) return null;

  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3" data-testid="hyrox-rodzaj-treningu">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-black uppercase tracking-wider text-sky-950">🏋️ Rodzaj treningu</h3>
          <p className="text-[11px] text-slate-500">Informacja dla trenera AI: kiedy zawodnik trenuje w klubie.</p>
        </div>
        {!brakKolumn && (
          <div className="inline-flex bg-slate-100 border border-slate-200 rounded-xl p-1 text-[11px] font-black" data-testid="hyrox-rodzaj-przelacznik">
            {(['personalny', 'grupowy'] as Rodzaj[]).map(r => (
              <button key={r} disabled={zapis} onClick={() => wybierz(r)} data-testid={`hyrox-rodzaj-${r}`}
                className={`px-3 py-1.5 rounded-lg cursor-pointer ${rodzaj === r ? 'bg-sky-900 text-white shadow' : 'text-slate-600 hover:text-sky-900'}`}>
                {r === 'personalny' ? '👤 Personalny' : '👥 Grupowy'}
              </button>
            ))}
          </div>
        )}
      </div>

      {brakKolumn && (
        <p className="text-xs text-slate-500" data-testid="hyrox-rodzaj-niedostepne">Ta funkcja zacznie działać po aktualizacji bazy danych.</p>
      )}

      {!brakKolumn && rodzaj === null && (
        <p className="text-xs text-amber-700 font-bold" data-testid="hyrox-rodzaj-brak">Nie ustawiono – wybierz, czy zawodnik ćwiczy personalnie, czy na zajęciach grupowych.</p>
      )}

      {rodzaj === 'grupowy' && (
        <p className="text-xs text-slate-600" data-testid="hyrox-rodzaj-grupowy-opis">
          Zajęcia grupowe – trener AI sam sprawdza grafik klubu (cały tydzień i zajęcia, na które zawodnik jest zapisany).
        </p>
      )}

      {rodzaj === 'personalny' && (
        <div className="space-y-2" data-testid="hyrox-treningi-personalne">
          <p className="text-[11px] text-slate-500">Stałe treningi w tygodniu (powtarzają się co tydzień).</p>
          {treningi.length === 0 && <p className="text-xs text-slate-400">Brak wpisanych treningów.</p>}
          {treningi.map((t, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-xs" data-testid="hyrox-trening-wiersz">
              <select value={t.dzien} onChange={e => zmien(i, 'dzien', e.target.value as KluczDnia)} data-testid="hyrox-trening-dzien"
                className="bg-sky-50/60 border border-sky-200 rounded-lg px-2 py-1.5 font-semibold">
                {DNI_TYGODNIA.map(d => <option key={d.klucz} value={d.klucz}>{d.nazwa}</option>)}
              </select>
              <span className="text-slate-500">od</span>
              <input type="time" value={t.start} onChange={e => zmien(i, 'start', e.target.value)} data-testid="hyrox-trening-start"
                className="bg-sky-50/60 border border-sky-200 rounded-lg px-2 py-1 font-semibold" />
              <span className="text-slate-500">do</span>
              <input type="time" value={t.koniec || ''} onChange={e => zmien(i, 'koniec', e.target.value)} data-testid="hyrox-trening-koniec"
                className="bg-sky-50/60 border border-sky-200 rounded-lg px-2 py-1 font-semibold" />
              <button onClick={() => setTreningi(lista => lista.filter((_, j) => j !== i))} data-testid="hyrox-trening-usun"
                className="text-rose-600 font-bold px-2 py-1 rounded-lg hover:bg-rose-50 cursor-pointer">✕ Usuń</button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <button onClick={() => setTreningi(lista => [...lista, { dzien: 'pon', start: '', koniec: null }])} data-testid="hyrox-trening-dodaj"
              className="bg-sky-50 border border-sky-200 text-sky-900 font-bold text-xs px-3 py-1.5 rounded-lg cursor-pointer">+ Dodaj trening</button>
            <button onClick={zapiszTreningi} disabled={zapis || !zmieniono} data-testid="hyrox-trening-zapisz"
              className={`font-black text-xs px-3 py-1.5 rounded-lg ${zmieniono ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer' : 'bg-slate-100 text-slate-400'}`}>
              {zapis ? 'Zapisuję…' : 'Zapisz treningi'}
            </button>
          </div>
        </div>
      )}

      {komunikat && <div className="text-xs font-bold text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-3 py-1.5" data-testid="hyrox-rodzaj-komunikat">{komunikat}</div>}
    </section>
  );
}
