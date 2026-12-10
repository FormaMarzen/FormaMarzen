"use client";

// Okno „Umowa do podpisu” u klubowicza: dane do umowy → treść umowy → 3 zgody → „Zawieram umowę z obowiązkiem zapłaty”.
// Podpis zapisuje baza (umowa_podpisz): treść z danymi, skrót SHA-256, czas z serwera, konto, IP i urządzenie.
// Po podpisie: pobranie PDF.

import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import DaneDoUmowy from './DaneDoUmowy';
import { daneKompletne, type DaneDoUmowy as Dane } from '@/lib/daneDoUmowy';
import {
  NAZWA_RODZAJU,
  NAZWA_TYPU,
  OSWIADCZENIE_DANE,
  ZGODA_START,
  ZGODA_UMOWA,
  cenaPL,
  czekaNaPodpis,
  dataICzasPL,
  dataPL,
  komunikatBledu,
  type Umowa,
} from '@/lib/umowy';
import { pdfUmowy, zapiszPlik } from '@/lib/umowaPdf';
import { umowaZZakupu, zaplacDo } from '@/lib/zakupUmowy';
import { pierwszaPlatnoscUmowy, terminPierwszejPlatnosci, umowaPrzedluzenia } from '@/lib/przedluzenieUmowy';
import { powiadomAdministratorow } from '@/lib/powiadomAdministratorow';

type Props = {
  supabase: SupabaseClient;
  umowa: Umowa;
  urodziny?: string | null;
  onZamknij: () => void;
  onPodpisana?: (u: Umowa) => void;
};

export default function UmowaPodpis({ supabase, umowa, urodziny, onZamknij, onPodpisana }: Props) {
  const [u, setU] = useState<Umowa>(umowa);
  const [dane, setDane] = useState<Dane | null>(null);
  const [daneWczytane, setDaneWczytane] = useState(false);
  const [tresc, setTresc] = useState('');
  const [bladTresci, setBladTresci] = useState('');
  const [zgoda1, setZgoda1] = useState(false);
  const [zgoda2, setZgoda2] = useState(false);
  const [zgoda3, setZgoda3] = useState(false);
  const [praca, setPraca] = useState(false);
  const [blad, setBlad] = useState('');

  const wczytajTresc = useCallback(async () => {
    const { data, error } = await supabase.rpc('umowa_podglad', { p_umowa_id: u.id });
    if (error) { setBladTresci(error.message || 'Nie udało się wczytać treści umowy.'); return; }
    setBladTresci('');
    setTresc(String(data || ''));
  }, [supabase, u.id]);

  useEffect(() => {
    let anulowano = false;
    supabase.rpc('umowa_podglad', { p_umowa_id: u.id }).then(({ data, error }) => {
      if (anulowano) return;
      if (error) { setBladTresci(error.message || 'Nie udało się wczytać treści umowy.'); return; }
      setBladTresci('');
      setTresc(String(data || ''));
    });
    return () => { anulowano = true; };
  }, [supabase, u.id]);

  // Dane do umowy zmienione w oknie → odśwież treść (PESEL, dowód i adres w umowie).
  const poZmianieDanych = useCallback((d: Dane | null) => {
    setDane(d);
    setDaneWczytane(true);
    wczytajTresc();
  }, [wczytajTresc]);

  const podpisana = u.status === 'podpisana';
  const mozna = czekaNaPodpis(u) && daneKompletne(dane) && zgoda1 && zgoda2 && zgoda3 && !praca;

  const podpisz = async () => {
    setBlad('');
    setPraca(true);
    const { data, error } = await supabase.rpc('umowa_podpisz', {
      p_umowa_id: u.id,
      p_zgoda_umowa: zgoda1,
      p_zgoda_start: zgoda2,
      p_oswiadczenie: zgoda3,
      p_urzadzenie: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się zawrzeć umowy.'); return; }
    const nowa = data as Umowa;
    setU(nowa);
    setTresc(nowa.tresc || '');
    // powiadomienie push do administratora o podpisanej umowie (decyzja właściciela 09.12.2026)
    const osoba = [nowa.dane_uczestnika?.imie, nowa.dane_uczestnika?.nazwisko].filter(Boolean).join(' ').trim() || 'Klubowicz';
    powiadomAdministratorow(
      '✍️ Podpisana umowa',
      `${osoba} podpisał(a) umowę: ${NAZWA_RODZAJU[nowa.rodzaj] || 'Umowa 12M'} – ${(NAZWA_TYPU[nowa.typ] || '').toLowerCase()}, `
        + `${cenaPL(nowa.cena_miesieczna)} / mies., od ${dataPL(nowa.data_od)}.`,
      nowa.klient_id ? `/raporty/klienci?klient=${nowa.klient_id}` : '/raporty/klienci',
    );
    onPodpisana?.(nowa);
  };

  const pobierzPdf = async () => {
    setBlad('');
    try {
      const { nazwa, blob } = await pdfUmowy(u, []);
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
    <div className="fixed inset-0 z-[90] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4" data-testid="umowa-podpis">
      <div className="bg-white w-full sm:max-w-2xl max-h-[95vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-2xl">
        <div className="sticky top-0 bg-white border-b border-sky-100 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 z-10">
          <div className="min-w-0">
            <div className="text-[10px] font-black uppercase tracking-widest text-sky-700">{podpisana ? 'Umowa zawarta' : 'Umowa do podpisu'}</div>
            <div className="font-black text-sm sm:text-base text-slate-900 truncate">{NAZWA_RODZAJU[u.rodzaj] || u.rodzaj}</div>
          </div>
          <button type="button" data-testid="umowa-podpis-zamknij" onClick={onZamknij}
            className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold w-9 h-9 rounded-full cursor-pointer shrink-0" aria-label="Zamknij">✕</button>
        </div>

        <div className="px-4 sm:px-6 py-4 space-y-4">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5"><div className="text-slate-500">Rodzaj</div><div className="font-bold text-slate-900">{NAZWA_TYPU[u.typ] || u.typ}</div></div>
            <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5"><div className="text-slate-500">Opłata miesięczna</div><div className="font-bold text-slate-900" data-testid="umowa-podpis-cena">{cenaPL(u.cena_miesieczna)}</div></div>
            <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5"><div className="text-slate-500">Okres</div><div className="font-bold text-slate-900">{dataPL(u.data_od)} – {dataPL(u.data_do)}</div></div>
            <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5">
              <div className="text-slate-500">{podpisana ? 'Zawarta' : 'Podpisz do'}</div>
              <div className="font-bold text-slate-900">{podpisana ? dataICzasPL(u.podpisano_at) : (u.podpisz_do ? dataICzasPL(u.podpisz_do) : '—')}</div>
            </div>
          </div>

          {podpisana ? (
            <div data-testid="umowa-podpis-gotowe" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-2">
              <div className="font-black text-emerald-800">✅ Umowa zawarta</div>
              <p className="text-xs text-emerald-900">Dziękujemy! Umowa jest zapisana w Twoim koncie (zakładka „Mój Karnet” → „Moje umowy”). Możesz ją teraz pobrać jako PDF.</p>
              <button type="button" data-testid="umowa-podpis-pdf" onClick={pobierzPdf}
                className="bg-sky-800 hover:bg-sky-900 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
                📄 Pobierz umowę (PDF)
              </button>
              {umowaZZakupu(u) && (
                <div data-testid="umowa-podpis-krok2" className="border-t border-emerald-200 pt-2 space-y-2">
                  <p className="text-xs font-bold text-emerald-950">
                    Krok 2 z 2: zapłać za pierwszy miesiąc{zaplacDo(u) ? ` do ${dataICzasPL(zaplacDo(u))}` : ''}. Karnet pojawi się po zapłacie.
                  </p>
                  <button type="button" data-testid="umowa-podpis-do-zaplaty" onClick={onZamknij}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
                    Przejdź do zapłaty
                  </button>
                </div>
              )}
              {umowa.status !== 'podpisana' && umowaPrzedluzenia(u) && (
                <div data-testid="umowa-podpis-przedluzenie-zaplata" className="border-t border-emerald-200 pt-2 space-y-2">
                  <p className="text-xs font-bold text-emerald-950">
                    Teraz zapłać pierwszą płatność ({pierwszaPlatnoscUmowy(u).opis} – {cenaPL(pierwszaPlatnoscUmowy(u).cena)})
                    {terminPierwszejPlatnosci(u.podpisano_at) ? ` do ${dataICzasPL(terminPierwszejPlatnosci(u.podpisano_at))}` : ' w ciągu 3 dni'}.
                    Bez tej płatności przedłużenie wygaśnie. Przycisk zapłaty jest przy karnecie w zakładce Karnet.
                  </p>
                  <button type="button" data-testid="umowa-podpis-przedluzenie-do-zaplaty" onClick={onZamknij}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
                    Przejdź do zapłaty
                  </button>
                </div>
              )}
            </div>
          ) : !czekaNaPodpis(u) ? (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs font-bold text-rose-800">
              Czas na podpisanie tej umowy minął – skontaktuj się z klubem.
            </div>
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4">
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">Krok 1 – Twoje dane</div>
                <DaneDoUmowy supabase={supabase} klientId={u.klient_id} urodziny={urodziny} tryb="klubowicz" onZmiana={poZmianieDanych} />
                {daneWczytane && !daneKompletne(dane) && (
                  <p className="text-[11px] font-bold text-amber-800 mt-2">Wpisz i zapisz dane do umowy (z kodem pocztowym i miejscowością) – bez nich nie można jej zawrzeć.</p>
                )}
              </div>

              <div>
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">Krok 2 – Przeczytaj umowę</div>
                {bladTresci ? (
                  <div className="text-xs font-bold text-rose-700">{bladTresci}</div>
                ) : (
                  <div data-testid="umowa-podpis-tresc" className="border border-slate-200 bg-slate-50 rounded-2xl p-3 sm:p-4 max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-slate-800">
                    {tresc || 'Wczytywanie…'}
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">Krok 3 – Zgody</div>
                {zgoda('umowa-zgoda-umowa', zgoda1, setZgoda1, ZGODA_UMOWA)}
                {zgoda('umowa-zgoda-start', zgoda2, setZgoda2, ZGODA_START)}
                {zgoda('umowa-zgoda-dane', zgoda3, setZgoda3, OSWIADCZENIE_DANE)}
              </div>

              <button type="button" data-testid="umowa-podpisz" disabled={!mozna} onClick={podpisz}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black px-4 py-3 rounded-2xl cursor-pointer uppercase tracking-wider text-sm">
                {praca ? 'Zapisywanie…' : 'Zawieram umowę z obowiązkiem zapłaty'}
              </button>
              <p className="text-[10.5px] text-slate-500 leading-snug">
                Kliknięcie przycisku oznacza zawarcie umowy. Zapiszemy treść umowy, czas, Twoje konto, adres IP i urządzenie jako potwierdzenie.
              </p>
            </>
          )}

          {blad && <div data-testid="umowa-podpis-blad" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{blad}</div>}
        </div>
      </div>
    </div>
  );
}
