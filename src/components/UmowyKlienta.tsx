"use client";

// Lista umów 12M zawartych w aplikacji.
//  * klubowicz („Mój Karnet”): swoje umowy, „Podpisz umowę”, „Pobierz PDF”, korekty danych.
//    Gdy nie ma żadnej umowy – nic się nie pokazuje.
//  * administrator (profil klienta): to samo + „Przygotuj umowę do podpisu” i „Anuluj”.

import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import UmowaPodpis from './UmowaPodpis';
import {
  NAZWA_RODZAJU,
  NAZWA_TYPU,
  cenaPL,
  czekaNaPodpis,
  dataICzasPL,
  dataPL,
  karnetUmowyKlienta,
  opisKorekty,
  opisStanu,
  pierwszyDzienNastepnegoMiesiaca,
  wczytajUmowyKlienta,
  type KorektaUmowy,
  type RodzajUmowy,
  type TypUmowy,
  komunikatBledu,
  type Umowa,
} from '@/lib/umowy';
import { pdfUmowy, zapiszPlik } from '@/lib/umowaPdf';
import { umowaZZakupu, zakupBezSkutku } from '@/lib/zakupUmowy';

type Props = {
  supabase: SupabaseClient;
  klientId: number | string | null | undefined;
  urodziny?: string | null;
  tryb: 'klubowicz' | 'admin';
  /** karnetyKlubowicza – do podpowiedzi ceny i rodzaju nowej umowy (administrator). */
  karnety?: unknown;
};

const pole = 'w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-sky-500';

const kolorStanu: Record<string, string> = {
  podpisana: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  do_podpisu: 'text-amber-800 bg-amber-50 border-amber-200',
  przepadla: 'text-slate-600 bg-slate-100 border-slate-200',
  anulowana: 'text-slate-600 bg-slate-100 border-slate-200',
};

export default function UmowyKlienta({ supabase, klientId, urodziny, tryb, karnety }: Props) {
  const id = Number(klientId);
  const [umowy, setUmowy] = useState<Umowa[]>([]);
  const [korekty, setKorekty] = useState<KorektaUmowy[]>([]);
  const [wczytane, setWczytane] = useState(false);
  const [blad, setBlad] = useState('');
  const [podpisywana, setPodpisywana] = useState<Umowa | null>(null);
  const [formularz, setFormularz] = useState(false);
  const [praca, setPraca] = useState(false);

  const podpowiedz = karnetUmowyKlienta(karnety);
  const [rodzaj, setRodzaj] = useState<RodzajUmowy>(podpowiedz?.rodzaj || 'open');
  const [cena, setCena] = useState(podpowiedz?.cena ? String(podpowiedz.cena) : '');
  const [dataOd, setDataOd] = useState(pierwszyDzienNastepnegoMiesiaca());
  const [typ, setTyp] = useState<TypUmowy>('nowa');
  const [dni, setDni] = useState('3');

  const wczytaj = useCallback(async () => {
    if (!id) return;
    try {
      const w = await wczytajUmowyKlienta(supabase, id);
      setUmowy(w.umowy);
      setKorekty(w.korekty);
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się wczytać umów.'));
    }
    setWczytane(true);
  }, [supabase, id]);

  useEffect(() => {
    let anulowano = false;
    if (!id) return;
    wczytajUmowyKlienta(supabase, id)
      .then(w => { if (!anulowano) { setUmowy(w.umowy); setKorekty(w.korekty); setWczytane(true); } })
      .catch(e => { if (!anulowano) { setBlad(komunikatBledu(e, 'Nie udało się wczytać umów.')); setWczytane(true); } });
    return () => { anulowano = true; };
  }, [supabase, id]);

  if (!id) return null;
  // klubowicz nie widzi niedokończonych zakupów (umowa z zakładki Karnet bez podpisu albo przepadła)
  const widoczne = tryb === 'klubowicz' ? umowy.filter(u => !zakupBezSkutku(u)) : umowy;
  if (tryb === 'klubowicz' && (!wczytane || widoczne.length === 0)) return null;

  const przygotuj = async () => {
    setBlad('');
    const c = Number(String(cena).replace(',', '.'));
    if (!(c > 0)) { setBlad('Podaj cenę miesięczną większą niż 0 zł.'); return; }
    if (!dataOd) { setBlad('Podaj datę rozpoczęcia umowy.'); return; }
    setPraca(true);
    const { error } = await supabase.rpc('umowa_przygotuj', {
      p_klient_id: id, p_rodzaj: rodzaj, p_cena: c, p_data_od: dataOd, p_typ: typ, p_dni_na_podpis: Math.max(1, Number(dni) || 3),
    });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się przygotować umowy.'); return; }
    setFormularz(false);
    await wczytaj();
  };

  const anuluj = async (u: Umowa) => {
    if (!window.confirm('Anulować umowę czekającą na podpis?')) return;
    setBlad('');
    setPraca(true);
    const { error } = await supabase.rpc('umowa_anuluj', { p_umowa_id: u.id });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się anulować umowy.'); return; }
    await wczytaj();
  };

  const pobierz = async (u: Umowa) => {
    setBlad('');
    try {
      const { nazwa, blob } = await pdfUmowy(u, korekty.filter(k => k.umowa_id === u.id));
      zapiszPlik(nazwa, blob);
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się przygotować PDF.'));
    }
  };

  const maCzekajaca = umowy.some(u => czekaNaPodpis(u));

  return (
    <div data-testid="umowy-klienta" className={tryb === 'klubowicz' ? 'bg-white border border-sky-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 text-xs' : 'space-y-3 text-xs'}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="font-black text-xs text-slate-500 uppercase tracking-wider">📄 {tryb === 'admin' ? 'Umowy online' : 'Moje umowy'}</h4>
        {tryb === 'admin' && !formularz && !maCzekajaca && (
          <button type="button" data-testid="umowa-przygotuj-otworz" onClick={() => { setBlad(''); setFormularz(true); }}
            className="bg-white hover:bg-sky-50 text-sky-900 border border-sky-300 font-bold px-3 py-1.5 rounded-xl cursor-pointer">
            + Przygotuj umowę do podpisu
          </button>
        )}
      </div>

      {tryb === 'admin' && formularz && (
        <div data-testid="umowa-przygotuj" className="bg-sky-50/40 border border-sky-200 rounded-2xl p-3 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">Rodzaj umowy</span>
              <select data-testid="umowa-rodzaj" value={rodzaj} onChange={e => setRodzaj(e.target.value as RodzajUmowy)} className={pole}>
                <option value="open">{NAZWA_RODZAJU.open}</option>
                <option value="ogolnorozwojowe">{NAZWA_RODZAJU.ogolnorozwojowe}</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">Typ</span>
              <select data-testid="umowa-typ" value={typ} onChange={e => setTyp(e.target.value as TypUmowy)} className={pole}>
                <option value="nowa">{NAZWA_TYPU.nowa}</option>
                <option value="przedluzenie">{NAZWA_TYPU.przedluzenie}</option>
                <option value="zmiana">{NAZWA_TYPU.zmiana}</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">Opłata miesięczna (zł)</span>
              <input data-testid="umowa-cena" inputMode="decimal" value={cena} onChange={e => setCena(e.target.value)} className={pole} placeholder="np. 289" />
              {podpowiedz?.cena ? <span className="text-[10px] text-slate-500">Cena z obecnego karnetu: {cenaPL(podpowiedz.cena)}</span> : null}
            </label>
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">Umowa od</span>
              <input data-testid="umowa-data-od" type="date" value={dataOd} onChange={e => setDataOd(e.target.value)} className={pole} />
            </label>
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">Dni na podpis</span>
              <input data-testid="umowa-dni" type="number" min={1} max={30} value={dni} onChange={e => setDni(e.target.value)} className={pole} />
            </label>
          </div>
          <p className="text-[10.5px] text-slate-500">Klubowicz zobaczy umowę na stronie głównej i podpisze ją w aplikacji. Bez podpisu w tym czasie umowa przepada. Karnet nie zmienia się sam – na razie dodajesz go jak dotąd.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setFormularz(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-3 py-1.5 rounded-xl cursor-pointer">Anuluj</button>
            <button type="button" data-testid="umowa-przygotuj-zapisz" disabled={praca} onClick={przygotuj}
              className="bg-sky-800 hover:bg-sky-900 disabled:opacity-60 text-white font-black px-3 py-1.5 rounded-xl cursor-pointer">
              {praca ? 'Zapisywanie…' : 'Przygotuj umowę'}
            </button>
          </div>
        </div>
      )}

      {!wczytane ? (
        <div className="text-slate-400 italic">Wczytywanie…</div>
      ) : widoczne.length === 0 ? (
        <div className="text-slate-500">Brak umów zawartych w aplikacji.</div>
      ) : (
        <div className="space-y-2">
          {widoczne.map(u => {
            const s = opisStanu(u);
            const kor = korekty.filter(k => k.umowa_id === u.id);
            return (
              <div key={u.id} data-testid="umowa-wiersz" data-stan={s.stan} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="font-black text-slate-900">{NAZWA_RODZAJU[u.rodzaj] || u.rodzaj}</div>
                    <div className="text-[11px] text-slate-500">{NAZWA_TYPU[u.typ] || u.typ}{umowaZZakupu(u) ? ' (zakup w aplikacji)' : ''} • {dataPL(u.data_od)} – {dataPL(u.data_do)} • {cenaPL(u.cena_miesieczna)} / mies.</div>
                  </div>
                  <span data-testid="umowa-stan" className={`text-[11px] font-black border rounded-lg px-2 py-1 ${kolorStanu[s.stan]}`}>{s.tekst}</span>
                </div>
                {kor.length > 0 && (
                  <details data-testid="umowa-korekty" className="text-[11px]">
                    <summary className="cursor-pointer font-bold text-amber-800">✏️ Korekty danych po podpisie ({kor.length})</summary>
                    <div className="mt-1 space-y-1 pl-3">
                      {kor.map(k => (
                        <div key={k.id}>
                          <div className="font-bold text-slate-700">{dataICzasPL(k.zmieniono_at)}{tryb === 'admin' && k.zmienil ? ` – ${k.zmienil}` : ''}</div>
                          {opisKorekty(k).map(t => <div key={t} className="text-slate-600">{t}</div>)}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  {u.status === 'podpisana' && (
                    <button type="button" data-testid="umowa-pdf" onClick={() => pobierz(u)}
                      className="bg-sky-800 hover:bg-sky-900 text-white font-black px-3 py-1.5 rounded-xl cursor-pointer">📄 Pobierz PDF</button>
                  )}
                  {tryb === 'klubowicz' && czekaNaPodpis(u) && (
                    <button type="button" data-testid="umowa-podpisz-otworz" onClick={() => setPodpisywana(u)}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-3 py-1.5 rounded-xl cursor-pointer">✍️ Przeczytaj i podpisz</button>
                  )}
                  {tryb === 'admin' && u.status === 'do_podpisu' && (
                    <button type="button" data-testid="umowa-anuluj" disabled={praca} onClick={() => anuluj(u)}
                      className="bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold px-3 py-1.5 rounded-xl cursor-pointer">Anuluj</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {blad && <div data-testid="umowy-blad" className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{blad}</div>}

      {podpisywana && (
        <UmowaPodpis supabase={supabase} umowa={podpisywana} urodziny={urodziny}
          onZamknij={() => { setPodpisywana(null); wczytaj(); }}
          onPodpisana={() => wczytaj()} />
      )}
    </div>
  );
}
