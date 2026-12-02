"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- dane karnetów to dowolny JSON z bazy */

// ZAKŁADKA "HISTORIA KARNETÓW" w profilu klubowicza (panel administratora)

import React, { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isAdminEmail } from '@/lib/admin';
import {
  zbudujHistorieKarnetow,
  operacjeKarnetowe,
  czasWarszawa,
  type ZdarzenieDziennika,
  type ZdjeciePlatnosci,
  type HistoriaKarnetu,
} from '@/lib/historiaKarnetow';

const STATUS: Record<HistoriaKarnetu['status'], { tekst: string; klasa: string }> = {
  aktywny: { tekst: 'AKTYWNY', klasa: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  oczekujacy: { tekst: 'OCZEKUJĄCY', klasa: 'bg-amber-100 text-amber-800 border-amber-200' },
  nieoplacona_rata: { tekst: 'UMOWA – RATA NIEOPŁACONA', klasa: 'bg-rose-100 text-rose-800 border-rose-200' },
  zakonczony: { tekst: 'ZAKOŃCZONY', klasa: 'bg-slate-100 text-slate-700 border-slate-200' },
  usuniety: { tekst: 'USUNIĘTY Z PROFILU', klasa: 'bg-rose-50 text-rose-800 border-rose-200' },
};

export default function HistoriaKarnetow({ supabase, klient }: { supabase: SupabaseClient; klient: any }) {
  const [dziennik, setDziennik] = useState<ZdarzenieDziennika[]>([]);
  const [platnosci, setPlatnosci] = useState<ZdjeciePlatnosci[]>([]);
  const [ladowanie, setLadowanie] = useState(true);
  const [blad, setBlad] = useState<string | null>(null);
  const [rozwiniete, setRozwiniete] = useState<Record<string, boolean>>({});
  const [pokazOperacje, setPokazOperacje] = useState(false);

  const klientId = klient?.id;

  useEffect(() => {
    let anulowano = false;
    if (!klientId) return;
    (async () => {
      setLadowanie(true);
      setBlad(null);
      try {
        const [dz, pl] = await Promise.all([
          supabase
            .from('karnety_historia_zmiany')
            .select('id, karnet_id, czas, zdarzenie, nazwa, wazny_do_przed, wazny_do_po, zawieszony_od, zawieszony_do, rata, karnet, kto')
            .eq('klient_id', klientId)
            .order('czas', { ascending: true })
            .limit(2000),
          supabase
            .from('autopay_transakcje')
            .select('created_at, type, karnety:gateway_response->metadata->updatedKarnetyList')
            .eq('user_id', klientId)
            .eq('status', 'success')
            .in('type', ['pass_purchase', 'pass_extend', 'contract_installment'])
            .order('created_at', { ascending: true })
            .limit(500),
        ]);
        if (anulowano) return;
        if (dz.error) setBlad('Nie udało się pobrać dziennika karnetów.');
        setDziennik((dz.data as any[]) || []);
        setPlatnosci(((pl.data as any[]) || []).map((p: any) => ({ czas: p.created_at, typ: p.type, karnety: Array.isArray(p.karnety) ? p.karnety : [] })));
      } catch {
        if (!anulowano) setBlad('Nie udało się pobrać historii karnetów.');
      } finally {
        if (!anulowano) setLadowanie(false);
      }
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId]);

  const historia = useMemo(() => zbudujHistorieKarnetow({
    obecneKarnety: klient?.karnetyKlubowicza || [],
    dziennik,
    platnosci,
    historiaZawieszenKlienta: klient?.historiaZawieszen || [],
    transakcje: klient?.transakcje || [],
    emailKlienta: klient?.email || klient?.['E-mail'] || null,
    czyAdmin: isAdminEmail,
  }), [klient, dziennik, platnosci]);

  const operacje = useMemo(() => operacjeKarnetowe(klient?.transakcje || []), [klient]);
  const startDziennika = useMemo(() => {
    const p = dziennik.find(z => z.zdarzenie === 'stan_poczatkowy') || dziennik[0];
    return p ? czasWarszawa(p.czas).slice(0, 10) : null;
  }, [dziennik]);

  if (ladowanie) {
    return <div className="p-8 text-center text-slate-400 text-xs">Wczytywanie historii karnetów…</div>;
  }

  return (
    <div className="p-4 space-y-4 text-xs" data-testid="historia-karnetow">
      <div className="bg-sky-50 border border-sky-200 text-sky-900 rounded-xl p-3 leading-relaxed">
        <strong>Karnety z ostatnich 24 miesięcy (nie wcześniej niż od 1 września 2026 – wcześniej trwały testy aplikacji).</strong>{' '}
        {startDziennika
          ? <>Od <strong>{startDziennika}</strong> każda zmiana karnetu jest zapisywana automatycznie (dane pewne). </>
          : <>Dziennik zmian karnetów nie ma jeszcze wpisów dla tego klubowicza. </>}
        Wcześniejsze okresy są odtworzone z płatności Autopay oraz z historii zapisanej w karnetach – karnety dodane ręcznie
        (gotówka) i usunięte wcześniej mogą być niepełne; dla nich sprawdź listę operacji na dole.
        {blad && <span className="block mt-1 text-rose-700 font-bold">{blad}</span>}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left min-w-[760px]">
          <thead>
            <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
              <th className="py-2.5 px-3">Karnet</th>
              <th className="py-2.5 px-3 whitespace-nowrap">Ważny od</th>
              <th className="py-2.5 px-3 whitespace-nowrap">Ważny do</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3">Zawieszenia</th>
              <th className="py-2.5 px-3">Źródło</th>
              <th className="py-2.5 px-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-700">
            {historia.length === 0 && (
              <tr><td colSpan={7} className="p-8 text-center text-slate-400">Brak karnetów od 1 września 2026 (w ostatnich 24 miesiącach).</td></tr>
            )}
            {historia.map((h) => {
              const otwarty = !!rozwiniete[h.klucz];
              const ostrzezen = h.zawieszenia.reduce((n, z) => n + z.ostrzezenia.length, 0);
              return (
                <React.Fragment key={h.klucz}>
                  <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => setRozwiniete(r => ({ ...r, [h.klucz]: !r[h.klucz] }))}>
                    <td className="py-3 px-3">
                      <div className="font-black text-slate-900">{h.nazwa}</div>
                      <div className="text-[10px] text-slate-500">
                        {h.umowa12M && h.rata ? `Umowa 12M • Rata ${h.rata}` : (h.cena ? `Cena: ${h.cena}` : '')}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono font-bold whitespace-nowrap" title={h.odOpis}>{h.od || '?'}</td>
                    <td className="py-3 px-3 font-mono font-bold whitespace-nowrap">{h.do || '?'}</td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-black border ${STATUS[h.status].klasa}`}>{STATUS[h.status].tekst}</span>
                      {h.usunietoDnia && <div className="text-[10px] text-slate-500 mt-0.5">usunięto {h.usunietoDnia}</div>}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {h.zawieszenia.length === 0 ? <span className="text-slate-400">brak</span> : (
                        <span className="font-bold">
                          {h.zawieszenia.length}×{ostrzezen > 0 && <span className="ml-1 text-rose-700">⚠️ do sprawdzenia</span>}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-[10px] whitespace-nowrap">
                      {h.zDziennika ? <span className="text-emerald-700 font-bold">dziennik</span> : <span className="text-amber-700 font-bold">odtworzone</span>}
                      {h.zDziennika && startDziennika && h.od && h.od < startDziennika && (
                        <span className="block text-amber-700">(wcześniej odtworzone)</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-sky-700 font-bold whitespace-nowrap">{otwarty ? '▲ zwiń' : '▼ szczegóły'}</td>
                  </tr>
                  {otwarty && (
                    <tr className="bg-slate-50/60">
                      <td colSpan={7} className="px-4 py-3 space-y-3">
                        <div className="text-[11px] text-slate-600">
                          „Ważny od” = {h.odOpis || 'brak danych'}.
                          {h.waznoscPrzyZakupie && <> Ważność ustawiona przy zakupie: <strong className="font-mono">{h.waznoscPrzyZakupie}</strong>.</>}
                          {h.ostatnioWidziany && (h.status === 'zakonczony' || h.status === 'usuniety') && <> Ostatni zapis o karnecie: {h.ostatnioWidziany}.</>}
                        </div>

                        <div>
                          <div className="font-black text-[10px] uppercase text-slate-500 mb-1">Zawieszenia</div>
                          {h.zawieszenia.length === 0 ? <div className="text-slate-400">Brak zawieszeń.</div> : (
                            <table className="w-full text-left">
                              <thead><tr className="text-[10px] text-slate-500 uppercase"><th className="py-1 pr-3">Od</th><th className="py-1 pr-3">Do</th><th className="py-1 pr-3">Dni</th><th className="py-1 pr-3">Kto</th><th className="py-1 pr-3">Status</th><th className="py-1 pr-3">Ważność po</th><th className="py-1">Uwagi</th></tr></thead>
                              <tbody>
                                {h.zawieszenia.map((z, i) => (
                                  <tr key={i} className="border-t border-slate-100">
                                    <td className="py-1 pr-3 font-mono whitespace-nowrap">{z.od}</td>
                                    <td className="py-1 pr-3 font-mono whitespace-nowrap">{z.do || 'do odwołania'}</td>
                                    <td className="py-1 pr-3">{z.dni ?? z.dniZDat ?? '?'}</td>
                                    <td className="py-1 pr-3">{z.kto || '–'}</td>
                                    <td className="py-1 pr-3">{z.status || '–'}</td>
                                    <td className="py-1 pr-3 font-mono whitespace-nowrap">{z.waznoscPo || '–'}</td>
                                    <td className="py-1 text-rose-700 font-bold">{z.ostrzezenia.length ? `⚠️ ${z.ostrzezenia.join('; ')}` : ''}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>

                        {h.przedluzenia.length > 0 && (
                          <div>
                            <div className="font-black text-[10px] uppercase text-slate-500 mb-1">Przedłużenia / opłacone raty</div>
                            <table className="w-full text-left">
                              <thead><tr className="text-[10px] text-slate-500 uppercase"><th className="py-1 pr-3">Dzień zapłaty</th><th className="py-1 pr-3">Ważność przed</th><th className="py-1 pr-3">Ważność po</th><th className="py-1 pr-3">Rata</th><th className="py-1">Cena</th></tr></thead>
                              <tbody>
                                {h.przedluzenia.map((p, i) => (
                                  <tr key={i} className="border-t border-slate-100">
                                    <td className="py-1 pr-3 font-mono whitespace-nowrap">{p.data || '?'}</td>
                                    <td className="py-1 pr-3 font-mono whitespace-nowrap">{p.z || '–'}</td>
                                    <td className="py-1 pr-3 font-mono whitespace-nowrap">{p.na || '–'}</td>
                                    <td className="py-1 pr-3">{p.rata || '–'}</td>
                                    <td className="py-1">{p.cena || '–'} {p.rabat || ''}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {h.zmiany.length > 0 && (
                          <div>
                            <div className="font-black text-[10px] uppercase text-slate-500 mb-1">Zmiany zapisane w dzienniku</div>
                            <ul className="space-y-1">
                              {[...h.zmiany].reverse().map((z, i) => (
                                <li key={i} className="flex flex-wrap gap-2">
                                  <span className="font-mono text-slate-500 whitespace-nowrap">{czasWarszawa(z.czas)}</span>
                                  <span className="text-slate-800">{z.opis.join(' • ')}</span>
                                  {z.kto && <span className="text-[10px] bg-slate-100 border border-slate-200 rounded px-1.5">{z.kto}</span>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="border-t border-slate-200 pt-3">
        <button onClick={() => setPokazOperacje(v => !v)} className="text-sky-700 font-bold cursor-pointer">
          {pokazOperacje ? '▲' : '▼'} Operacje na karnetach z historii transakcji ({operacje.length})
        </button>
        {pokazOperacje && (
          <ul className="mt-2 space-y-1">
            {operacje.length === 0 && <li className="text-slate-400">Brak operacji.</li>}
            {operacje.map((o, i) => (
              <li key={i} className="flex gap-2">
                <span className="font-mono text-slate-500 whitespace-nowrap">{czasWarszawa(o.czas)}</span>
                <span className="text-slate-800">{o.opis}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
