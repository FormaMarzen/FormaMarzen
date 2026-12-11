"use client";

// Okno „Umowa obozu” przy zapisie na wydarzenie: dane do umowy → treść umowy → 3 zgody →
// „Zawieram umowę z obowiązkiem zapłaty” → (online) przejście do zapłaty / (gotówka) informacja o wpłacie w klubie.
// Umowę tworzy i wypełnia baza (wydarzenie_umowa_przygotuj), podpis zapisuje baza (wydarzenie_umowa_podpisz):
// treść z danymi, skrót SHA-256, czas z serwera, konto, IP i urządzenie. Bez podpisu baza nie przyjmie pierwszej wpłaty.

import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import DaneDoUmowy from './DaneDoUmowy';
import AneksObozuPodpis from './AneksObozuPodpis';
import { daneKompletne, type DaneDoUmowy as Dane } from '@/lib/daneDoUmowy';
import { cenaPL, dataICzasPL, komunikatBledu } from '@/lib/umowy';
import { zapiszPlik } from '@/lib/umowaPdf';
import {
  OSWIADCZENIE_DANE,
  ZGODA_UMOWA_OBOZU,
  ZGODA_ZADATEK_OBOZU,
  pdfUmowyObozu,
  type PrzygotowanieUmowyObozu,
  type UmowaObozu,
} from '@/lib/umowaObozu';
import { powiadomAdministratorow } from '@/lib/powiadomAdministratorow';

type Props = {
  supabase: SupabaseClient;
  wydarzenieId: number;
  tytul?: string;
  /** Tekst przycisku po podpisie, np. „Przejdź do zapłaty 400,00 zł” albo „Gotowe”. */
  dalejTekst?: string;
  /** Informacja pod podpisaną umową (np. o wpłacie gotówką w klubie). */
  dalejInfo?: string;
  onZamknij: () => void;
  onDalej?: (u: UmowaObozu) => void;
};

export default function UmowaObozuPodpis({ supabase, wydarzenieId, tytul, dalejTekst, dalejInfo, onZamknij, onDalej }: Props) {
  const [umowa, setUmowa] = useState<UmowaObozu | null>(null);
  const [podpisana, setPodpisana] = useState(false);
  const [tresc, setTresc] = useState('');
  const [rezerwacjaDo, setRezerwacjaDo] = useState<string | null>(null);
  const [bladWczytania, setBladWczytania] = useState('');
  const [wczytano, setWczytano] = useState(false);
  const [dane, setDane] = useState<Dane | null>(null);
  const [daneWczytane, setDaneWczytane] = useState(false);
  const [zgoda1, setZgoda1] = useState(false);
  const [zgoda2, setZgoda2] = useState(false);
  const [zgoda3, setZgoda3] = useState(false);
  const [praca, setPraca] = useState(false);
  const [blad, setBlad] = useState('');
  // krok D: aneks z dokładnym terminem – gdy termin jest już ogłoszony, baza tworzy go zaraz po podpisie umowy
  const [aneksId, setAneksId] = useState<number | null>(null);

  // Baza tworzy (albo odświeża) umowę do podpisu i zwraca treść wypełnioną aktualnymi danymi
  const przygotuj = useCallback(async (): Promise<void> => {
    const { data, error } = await supabase.rpc('wydarzenie_umowa_przygotuj', { p_wydarzenie_id: wydarzenieId });
    setWczytano(true);
    const wynik = data as PrzygotowanieUmowyObozu | null;
    if (error || !wynik?.ok) { setBladWczytania(error?.message || wynik?.powod || 'Nie udało się przygotować umowy.'); return; }
    setBladWczytania('');
    if (wynik.umowa) setUmowa(wynik.umowa);
    setPodpisana(!!wynik.podpisana);
    setTresc(String(wynik.tresc || ''));
    setRezerwacjaDo(wynik.rezerwacja_do || null);
  }, [supabase, wydarzenieId]);

  useEffect(() => {
    let anulowano = false;
    supabase.rpc('wydarzenie_umowa_przygotuj', { p_wydarzenie_id: wydarzenieId }).then(({ data, error }) => {
      if (anulowano) return;
      setWczytano(true);
      const wynik = data as PrzygotowanieUmowyObozu | null;
      if (error || !wynik?.ok) { setBladWczytania(error?.message || wynik?.powod || 'Nie udało się przygotować umowy.'); return; }
      if (wynik.umowa) setUmowa(wynik.umowa);
      setPodpisana(!!wynik.podpisana);
      setTresc(String(wynik.tresc || ''));
      setRezerwacjaDo(wynik.rezerwacja_do || null);
    });
    return () => { anulowano = true; };
  }, [supabase, wydarzenieId]);

  const umowaId = umowa?.id ?? null;
  useEffect(() => {
    if (!podpisana || !umowaId) return;
    let anulowano = false;
    supabase.from('wydarzenia_aneksy').select('id').eq('umowa_id', umowaId).eq('status', 'do_podpisu')
      .order('id', { ascending: false }).limit(1)
      .then(({ data, error }) => {
        // baza bez aneksów (przed wgraniem zmiany) – okno działa jak dotąd
        if (anulowano || error || !Array.isArray(data) || !data[0]) return;
        setAneksId(Number(data[0].id));
      });
    return () => { anulowano = true; };
  }, [supabase, podpisana, umowaId]);

  // Dane do umowy zmienione w oknie → odśwież treść (PESEL, dowód i adres w umowie)
  const poZmianieDanych = useCallback((d: Dane | null) => {
    setDane(d);
    setDaneWczytane(true);
    przygotuj();
  }, [przygotuj]);

  const mozna = !!umowa && !podpisana && daneKompletne(dane) && zgoda1 && zgoda2 && zgoda3 && !praca;

  const podpisz = async () => {
    if (!umowa) return;
    setBlad('');
    setPraca(true);
    const { data, error } = await supabase.rpc('wydarzenie_umowa_podpisz', {
      p_umowa_id: umowa.id,
      p_zgoda_umowa: zgoda1,
      p_zgoda_zadatek: zgoda2,
      p_oswiadczenie: zgoda3,
      p_urzadzenie: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się zawrzeć umowy.'); return; }
    const nowa = data as UmowaObozu;
    setUmowa(nowa);
    setPodpisana(true);
    setTresc(nowa.tresc || '');
    const osoba = [nowa.dane_uczestnika?.imie, nowa.dane_uczestnika?.nazwisko].filter(Boolean).join(' ').trim() || 'Klubowicz';
    powiadomAdministratorow(
      '✍️ Podpisana umowa obozu',
      `${osoba} podpisał(a) umowę: ${nowa.szczegoly?.tytul || tytul || 'wydarzenie'} – cena ${cenaPL(nowa.cena)}.`,
      '/wydarzenia',
    );
  };

  const pobierzPdf = async () => {
    if (!umowa) return;
    setBlad('');
    try {
      // pełny wiersz (z treścią i danymi podpisu) – pobierany dopiero do PDF
      const { data, error } = await supabase.from('wydarzenia_umowy').select('*').eq('id', umowa.id).single();
      if (error || !data) throw new Error(error?.message || 'Nie znaleziono umowy.');
      const { nazwa, blob } = await pdfUmowyObozu(data as UmowaObozu);
      zapiszPlik(nazwa, blob);
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się przygotować PDF.'));
    }
  };

  const zgoda = (id: string, wartosc: boolean, ustaw: (v: boolean) => void, tekst: string) => (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <input type="checkbox" data-testid={id} checked={wartosc} onChange={e => ustaw(e.target.checked)}
        className="mt-0.5 w-4 h-4 accent-sky-700 shrink-0" />
      <span className="text-[12px] text-slate-800 leading-snug">{tekst}</span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[90] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4" data-testid="umowa-obozu">
      <div className="bg-white w-full sm:max-w-2xl max-h-[95vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-2xl">
        <div className="sticky top-0 bg-white border-b border-sky-100 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 z-10">
          <div className="min-w-0">
            <div className="text-[10px] font-black uppercase tracking-widest text-sky-700">{podpisana ? 'Umowa zawarta' : 'Umowa do podpisu'}</div>
            <div className="font-black text-sm sm:text-base text-slate-900 truncate">{umowa?.szczegoly?.tytul || tytul || 'Umowa obozu'}</div>
          </div>
          <button type="button" data-testid="umowa-obozu-zamknij" onClick={onZamknij}
            className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold w-9 h-9 rounded-full cursor-pointer shrink-0" aria-label="Zamknij">✕</button>
        </div>

        <div className="px-4 sm:px-6 py-4 space-y-4">
          {!wczytano ? (
            <div className="text-xs font-bold text-slate-500">Przygotowujemy umowę…</div>
          ) : bladWczytania ? (
            <div data-testid="umowa-obozu-blad-wczytania" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs font-bold text-rose-800">{bladWczytania}</div>
          ) : umowa && (
            <>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5"><div className="text-slate-500">Cena udziału</div><div className="font-bold text-slate-900" data-testid="umowa-obozu-cena">{cenaPL(umowa.cena)}</div></div>
                <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5"><div className="text-slate-500">Zadatek</div><div className="font-bold text-slate-900" data-testid="umowa-obozu-zadatek">{umowa.zadatek != null ? cenaPL(umowa.zadatek) : '—'}</div></div>
                {umowa.szczegoly?.koszulka?.cena != null && (
                  <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5 col-span-2"><div className="text-slate-500">Koszulka wyjazdowa (bonus, doliczana do ceny)</div><div className="font-bold text-slate-900">{umowa.szczegoly.koszulka.rozmiar} – {cenaPL(umowa.szczegoly.koszulka.cena)}</div></div>
                )}
                <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5 col-span-2">
                  <div className="text-slate-500">{podpisana ? 'Zawarta' : 'Miejsce zarezerwowane do'}</div>
                  <div className="font-bold text-slate-900">{podpisana ? dataICzasPL(umowa.podpisano_at) : (rezerwacjaDo ? dataICzasPL(rezerwacjaDo) : '—')}</div>
                </div>
              </div>

              {podpisana ? (
                <>
                <div data-testid="umowa-obozu-gotowe" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-2">
                  <div className="font-black text-emerald-800">✅ Umowa zawarta</div>
                  <p className="text-xs text-emerald-900">Dziękujemy! Umowa jest zapisana w Twoim koncie (zakładka Wydarzenia, przy tym wydarzeniu). Możesz ją pobrać jako PDF.</p>
                  {dalejInfo && <p className="text-xs font-bold text-emerald-950" data-testid="umowa-obozu-dalej-info">{dalejInfo}</p>}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button type="button" data-testid="umowa-obozu-pdf" onClick={pobierzPdf}
                      className="bg-sky-800 hover:bg-sky-900 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
                      📄 Pobierz umowę (PDF)
                    </button>
                    {onDalej && (
                      <button type="button" data-testid="umowa-obozu-dalej" onClick={() => onDalej(umowa)}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
                        {dalejTekst || 'Dalej'}
                      </button>
                    )}
                  </div>
                </div>
                {aneksId != null && (
                  <AneksObozuPodpis supabase={supabase} aneksId={aneksId} tryb="wbudowany" tytul={umowa.szczegoly?.tytul || tytul} />
                )}
                </>
              ) : (
                <>
                  <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4">
                    <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">Krok 1 – Twoje dane</div>
                    {umowa.klient_id != null && (
                      <DaneDoUmowy supabase={supabase} klientId={umowa.klient_id} tryb="klubowicz" onZmiana={poZmianieDanych} />
                    )}
                    {daneWczytane && !daneKompletne(dane) && (
                      <p className="text-[11px] font-bold text-amber-800 mt-2">Wpisz i zapisz dane do umowy (z kodem pocztowym i miejscowością) – bez nich nie można jej zawrzeć.</p>
                    )}
                  </div>

                  <div>
                    <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">Krok 2 – Przeczytaj umowę</div>
                    <div data-testid="umowa-obozu-tresc" className="border border-slate-200 bg-slate-50 rounded-2xl p-3 sm:p-4 max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-slate-800">
                      {tresc || 'Wczytywanie…'}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">Krok 3 – Zgody</div>
                    {zgoda('umowa-obozu-zgoda-umowa', zgoda1, setZgoda1, ZGODA_UMOWA_OBOZU)}
                    {zgoda('umowa-obozu-zgoda-zadatek', zgoda2, setZgoda2, ZGODA_ZADATEK_OBOZU)}
                    {zgoda('umowa-obozu-zgoda-dane', zgoda3, setZgoda3, OSWIADCZENIE_DANE)}
                  </div>

                  <button type="button" data-testid="umowa-obozu-podpisz" disabled={!mozna} onClick={podpisz}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black px-4 py-3 rounded-2xl cursor-pointer uppercase tracking-wider text-sm">
                    {praca ? 'Zapisywanie…' : 'Zawieram umowę z obowiązkiem zapłaty'}
                  </button>
                  <p className="text-[10.5px] text-slate-500 leading-snug">
                    Kliknięcie przycisku oznacza zawarcie umowy. Zapiszemy treść umowy, czas, Twoje konto, adres IP i urządzenie jako potwierdzenie.
                    Bez podpisanej umowy nie można zapłacić zadatku ani całości.
                  </p>
                </>
              )}
            </>
          )}

          {blad && <div data-testid="umowa-obozu-blad" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{blad}</div>}
        </div>
      </div>
    </div>
  );
}
