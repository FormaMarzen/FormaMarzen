"use client";

// Aneks do umowy obozu (krok D): dokładny termin i dopłata reszty. Treść wypełnia baza (wydarzenie_aneks_tresc),
// podpis zapisuje baza (wydarzenie_aneks_podpisz): treść, skrót SHA-256, czas z serwera, konto, IP i urządzenie.
// Brak podpisu aneksu niczego nie blokuje (decyzja właściciela 11.12.2026) – czerwony wykrzyknik zostaje do podpisu.
// Tryb „wbudowany” – pod podpisaną umową w oknie umowy; „okno” – osobne okno z zakładki Wydarzenia.

import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cenaPL, dataICzasPL, komunikatBledu } from '@/lib/umowy';
import { zapiszPlik } from '@/lib/umowaPdf';
import { ZGODA_ANEKS_OBOZU, dataAneksuPL, pdfAneksuObozu, terminAneksuPL, type AneksObozu } from '@/lib/umowaObozu';
import { powiadomAdministratorow } from '@/lib/powiadomAdministratorow';

type Props = {
  supabase: SupabaseClient;
  aneksId: number;
  tytul?: string;
  tryb?: 'okno' | 'wbudowany';
  onZamknij?: () => void;
  onPodpisany?: (a: AneksObozu) => void;
};

type WynikTresci = { ok: boolean; powod?: string; aneks?: AneksObozu; tresc?: string | null; reszta?: number | string | null };

export default function AneksObozuPodpis({ supabase, aneksId, tytul, tryb = 'okno', onZamknij, onPodpisany }: Props) {
  const [aneks, setAneks] = useState<AneksObozu | null>(null);
  const [tresc, setTresc] = useState('');
  const [reszta, setReszta] = useState<number | string | null>(null);
  const [wczytano, setWczytano] = useState(false);
  const [bladWczytania, setBladWczytania] = useState('');
  const [zgoda, setZgoda] = useState(false);
  const [praca, setPraca] = useState(false);
  const [blad, setBlad] = useState('');

  useEffect(() => {
    let anulowano = false;
    supabase.rpc('wydarzenie_aneks_tresc', { p_aneks_id: aneksId }).then(({ data, error }) => {
      if (anulowano) return;
      setWczytano(true);
      const w = data as WynikTresci | null;
      if (error || !w?.ok || !w.aneks) { setBladWczytania(error?.message || w?.powod || 'Nie udało się wczytać aneksu.'); return; }
      setAneks(w.aneks);
      setTresc(String(w.tresc || ''));
      setReszta(w.reszta ?? w.aneks.reszta ?? null);
    });
    return () => { anulowano = true; };
  }, [supabase, aneksId]);

  const podpisany = aneks?.status === 'podpisany';

  const podpisz = async () => {
    if (!aneks) return;
    setBlad('');
    setPraca(true);
    const { data, error } = await supabase.rpc('wydarzenie_aneks_podpisz', {
      p_aneks_id: aneks.id,
      p_zgoda: zgoda,
      p_urzadzenie: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się podpisać aneksu.'); return; }
    const nowy = data as AneksObozu;
    setAneks(nowy);
    setTresc(nowy.tresc || tresc);
    setReszta(nowy.reszta ?? reszta);
    const osoba = [nowy.dane_uczestnika?.imie, nowy.dane_uczestnika?.nazwisko].filter(Boolean).join(' ').trim() || 'Klubowicz';
    powiadomAdministratorow(
      '📝 Podpisany aneks do umowy obozu',
      `${osoba} podpisał(a) Aneks nr ${nowy.numer}: ${nowy.szczegoly?.tytul || tytul || 'wydarzenie'}.`,
      '/wydarzenia',
    );
    onPodpisany?.(nowy);
  };

  const pobierzPdf = async () => {
    if (!aneks) return;
    setBlad('');
    try {
      const { data, error } = await supabase.from('wydarzenia_aneksy').select('*').eq('id', aneks.id).single();
      if (error || !data) throw new Error(error?.message || 'Nie znaleziono aneksu.');
      const { nazwa, blob } = await pdfAneksuObozu(data as AneksObozu);
      zapiszPlik(nazwa, blob);
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się przygotować PDF.'));
    }
  };

  const zawartosc = (
    <div className="space-y-3">
      {!wczytano ? (
        <div className="text-xs font-bold text-slate-500">Wczytywanie aneksu…</div>
      ) : bladWczytania ? (
        <div data-testid="aneks-blad-wczytania" className="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-xs font-bold text-rose-800">{bladWczytania}</div>
      ) : aneks && (
        <>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-violet-50 border border-violet-100 rounded-xl p-2.5 col-span-2">
              <div className="text-slate-500">Dokładny termin</div>
              <div className="font-bold text-slate-900" data-testid="aneks-termin">{terminAneksuPL(aneks)}</div>
            </div>
            <div className="bg-violet-50 border border-violet-100 rounded-xl p-2.5">
              <div className="text-slate-500">Pozostało do zapłaty</div>
              <div className="font-bold text-slate-900" data-testid="aneks-reszta">{reszta != null && Number(reszta) > 0 ? cenaPL(reszta) : 'nic – całość opłacona'}</div>
            </div>
            <div className="bg-violet-50 border border-violet-100 rounded-xl p-2.5">
              <div className="text-slate-500">Termin dopłaty</div>
              <div className="font-bold text-slate-900">{reszta != null && Number(reszta) > 0 ? (dataAneksuPL(aneks.termin_doplaty) || '—') : '—'}</div>
            </div>
          </div>

          {podpisany ? (
            <div data-testid="aneks-gotowe" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 space-y-2">
              <div className="font-black text-emerald-800">✅ Aneks nr {aneks.numer} podpisany</div>
              <p className="text-xs text-emerald-900">Podpisany {dataICzasPL(aneks.podpisano_at)}. Aneks jest zapisany przy tym wydarzeniu – możesz go pobrać jako PDF.</p>
              <button type="button" data-testid="aneks-pdf" onClick={pobierzPdf}
                className="bg-sky-800 hover:bg-sky-900 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
                📄 Pobierz aneks (PDF)
              </button>
            </div>
          ) : (
            <>
              <div data-testid="aneks-tresc" className="border border-slate-200 bg-slate-50 rounded-2xl p-3 sm:p-4 max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-slate-800">
                {tresc || 'Wczytywanie…'}
              </div>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input type="checkbox" data-testid="aneks-zgoda" checked={zgoda} onChange={e => setZgoda(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-violet-700 shrink-0" />
                <span className="text-[12px] text-slate-800 leading-snug">{ZGODA_ANEKS_OBOZU}</span>
              </label>
              <button type="button" data-testid="aneks-podpisz" disabled={!zgoda || praca} onClick={podpisz}
                className="w-full bg-violet-700 hover:bg-violet-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black px-4 py-3 rounded-2xl cursor-pointer uppercase tracking-wider text-sm">
                {praca ? 'Zapisywanie…' : `Podpisuję Aneks nr ${aneks.numer}`}
              </button>
              <p className="text-[10.5px] text-slate-500 leading-snug">
                Kliknięcie przycisku oznacza podpisanie aneksu. Zapiszemy treść, czas, Twoje konto, adres IP i urządzenie jako potwierdzenie.
              </p>
            </>
          )}
        </>
      )}
      {blad && <div data-testid="aneks-blad" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{blad}</div>}
    </div>
  );

  if (tryb === 'wbudowany') {
    return (
      <div data-testid="aneks-wbudowany" className="border-2 border-violet-200 bg-white rounded-2xl p-3 sm:p-4 space-y-2">
        <div className="text-[11px] font-black uppercase tracking-wider text-violet-800">
          📝 {podpisany ? 'Aneks podpisany' : `Teraz podpisz Aneks nr ${aneks?.numer ?? 1} – dokładny termin`}
        </div>
        {!podpisany && <p className="text-[11px] text-slate-600">Termin wydarzenia jest już znany. Aneks dopisuje go do umowy razem z terminem dopłaty reszty.</p>}
        {zawartosc}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[90] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4" data-testid="aneks-okno">
      <div className="bg-white w-full sm:max-w-2xl max-h-[95vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-2xl">
        <div className="sticky top-0 bg-white border-b border-violet-100 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 z-10">
          <div className="min-w-0">
            <div className="text-[10px] font-black uppercase tracking-widest text-violet-700">{podpisany ? 'Aneks podpisany' : 'Aneks do podpisu'}</div>
            <div className="font-black text-sm sm:text-base text-slate-900 truncate">Aneks nr {aneks?.numer ?? '…'} – {aneks?.szczegoly?.tytul || tytul || 'wydarzenie'}</div>
          </div>
          <button type="button" data-testid="aneks-zamknij" onClick={onZamknij}
            className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold w-9 h-9 rounded-full cursor-pointer shrink-0" aria-label="Zamknij">✕</button>
        </div>
        <div className="px-4 sm:px-6 py-4">{zawartosc}</div>
      </div>
    </div>
  );
}
