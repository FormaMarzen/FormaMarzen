"use client";

// Edytor wzorów umów obozów i aneksów (tylko administrator, zakładka Wydarzenia → „📄 Wzory umów”).
//  * rodzaj „umowa” – podpis przy zapisie; rodzaj „aneks” – dokładny termin („📝 Przygotuj aneks” w wydarzeniu),
//  * lista wzorów: gdzie są wybrane, ile umów podpisano / czeka na podpis,
//  * „Edytuj” – tylko wzór bez podpisanych umów; „Skopiuj” – nowa wersja do poprawienia; „Usuń” – tylko nieużywany,
//  * „Podgląd” – treść z przykładowymi danymi (ta sama funkcja wypełniania co przy podpisie).
// Zapis i sprawdzanie treści robi baza (wydarzenie_umowa_wzor_zapisz / _usun / _podglad, wydarzenie_umowy_wzory_lista).

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { dataICzasPL, komunikatBledu } from '@/lib/umowy';

type RodzajWzoru = 'umowa' | 'aneks';

type WzorUmowy = {
  id: number;
  rodzaj?: RodzajWzoru | null; // brak – baza sprzed aneksów (same umowy)
  tytul: string;
  tresc: string;
  utworzono_at: string | null;
  zmieniono_at: string | null;
  wydarzenia: { id: number; tytul: string }[];
  podpisane: number;
  do_podpisu: number;
  wszystkie_umowy: number;
};

type Edycja = { id: number | null; rodzaj: RodzajWzoru; tytul: string; tresc: string; doPodpisu: number };

type Props = {
  supabase: SupabaseClient;
  onZamknij: () => void;
  /** po zapisie / usunięciu – odświeżenie listy wzorów w formularzu wydarzenia */
  onZmiana?: () => void;
};

const POLA: { pole: string; opis: string; wymagane?: boolean }[] = [
  { pole: 'UCZESTNIK', opis: 'imię i nazwisko (u osoby niepełnoletniej także opiekun)', wymagane: true },
  { pole: 'PESEL', opis: 'PESEL uczestnika', wymagane: true },
  { pole: 'DOWOD', opis: 'numer dowodu osobistego', wymagane: true },
  { pole: 'ADRES', opis: 'adres z kodem i miejscowością', wymagane: true },
  { pole: 'CENA', opis: 'cena udziału, np. 1000,00', wymagane: true },
  { pole: 'CENA_SLOWNIE', opis: 'cena słownie' },
  { pole: 'ZADATEK', opis: 'zadatek, np. 400,00', wymagane: true },
  { pole: 'ZADATEK_SLOWNIE', opis: 'zadatek słownie' },
  { pole: 'RESZTA', opis: 'cena minus zadatek' },
  { pole: 'BONUS', opis: 'zdanie o bonusie za opłacenie całości (np. koszulka)' },
  { pole: 'DATA_ZAWARCIA', opis: 'data podpisania umowy' },
];

const POLA_ANEKSU: { pole: string; opis: string; wymagane?: boolean }[] = [
  { pole: 'NUMER', opis: 'numer aneksu (1, 2, …)' },
  { pole: 'DATA_UMOWY', opis: 'data podpisania umowy' },
  { pole: 'DATA_ANEKSU', opis: 'data podpisania aneksu' },
  { pole: 'UCZESTNIK', opis: 'imię i nazwisko (u osoby niepełnoletniej także opiekun)', wymagane: true },
  { pole: 'PESEL', opis: 'PESEL uczestnika', wymagane: true },
  { pole: 'ADRES', opis: 'adres z kodem i miejscowością' },
  { pole: 'DOWOD', opis: 'numer dowodu osobistego' },
  { pole: 'DATA_OD', opis: 'dzień rozpoczęcia, np. 29.06.2027', wymagane: true },
  { pole: 'GODZ_OD', opis: 'godzina rozpoczęcia, np. 15:00' },
  { pole: 'DATA_DO', opis: 'dzień zakończenia', wymagane: true },
  { pole: 'GODZ_DO', opis: 'godzina zakończenia' },
  { pole: 'TERMIN_DOPLATY', opis: 'termin dopłaty reszty ceny' },
  { pole: 'DOPLATA', opis: 'zdanie o dopłacie: kwota, słownie i termin (albo „całość opłacona”)' },
];

const SZKIELET_ANEKSU = `ANEKS NR {{NUMER}}
do Umowy zawartej w dniu {{DATA_UMOWY}} r.

zawarty w dniu {{DATA_ANEKSU}} r. pomiędzy Organizatorem: … a Uczestnikiem: {{UCZESTNIK}} (PESEL: {{PESEL}}).

§ 1. Termin
Strony ustalają, że Zgrupowanie odbędzie się od dnia {{DATA_OD}} r. (godz. {{GODZ_OD}}) do dnia {{DATA_DO}} r. (godz. {{GODZ_DO}}).

§ 2. Dopłata
1. {{DOPLATA}}
2. Wpłaty można dokonać gotówką w klubie lub online w aplikacji „Forma Marzeń” (zakładka „Wydarzenia”).

§ 3. Postanowienia końcowe
1. Pozostałe postanowienia Umowy pozostają bez zmian.`;

const SZKIELET = `UMOWA O UCZESTNICTWO W WYDARZENIU „…”

zawarta w dniu {{DATA_ZAWARCIA}} pomiędzy Organizatorem: … a Uczestnikiem:
{{UCZESTNIK}}, zamieszkałym/ą: {{ADRES}}, PESEL: {{PESEL}}, nr dowodu osobistego: {{DOWOD}}.

§ 1. Przedmiot umowy
1. …

§ 2. Cena i płatności
1. Cena udziału wynosi {{CENA}} zł (słownie: {{CENA_SLOWNIE}}).
2. Zadatek wynosi {{ZADATEK}} zł (słownie: {{ZADATEK_SLOWNIE}}). Pozostała kwota: {{RESZTA}} zł.
3. {{BONUS}}

§ 3. Postanowienia końcowe
1. …`;

const przycisk = 'font-bold px-3 py-1.5 rounded-xl cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';

export default function WzoryUmowObozu({ supabase, onZamknij, onZmiana }: Props) {
  const [lista, setLista] = useState<WzorUmowy[]>([]);
  const [wczytane, setWczytane] = useState(false);
  const [blad, setBlad] = useState('');
  const [komunikat, setKomunikat] = useState('');
  const [edycja, setEdycja] = useState<Edycja | null>(null);
  const [podglad, setPodglad] = useState<{ tresc: string; blad: string | null } | null>(null);
  const [praca, setPraca] = useState(false);
  const trescRef = useRef<HTMLTextAreaElement | null>(null);

  const wczytaj = useCallback(async () => {
    const { data, error } = await supabase.rpc('wydarzenie_umowy_wzory_lista');
    if (error) {
      setBlad(komunikatBledu(error, 'Nie udało się wczytać wzorów umów.'));
    } else {
      setLista(Array.isArray(data) ? data as WzorUmowy[] : []);
    }
    setWczytane(true);
  }, [supabase]);

  useEffect(() => {
    let anulowano = false;
    supabase.rpc('wydarzenie_umowy_wzory_lista').then(({ data, error }) => {
      if (anulowano) return;
      if (error) setBlad(komunikatBledu(error, 'Nie udało się wczytać wzorów umów.'));
      else setLista(Array.isArray(data) ? data as WzorUmowy[] : []);
      setWczytane(true);
    });
    return () => { anulowano = true; };
  }, [supabase]);

  const otworz = (e: Edycja) => {
    setBlad('');
    setKomunikat('');
    setPodglad(null);
    setEdycja(e);
  };

  const wstawPole = (pole: string) => {
    if (!edycja) return;
    const znacznik = `{{${pole}}}`;
    const el = trescRef.current;
    const start = el ? el.selectionStart : edycja.tresc.length;
    const koniec = el ? el.selectionEnd : edycja.tresc.length;
    const nowa = edycja.tresc.slice(0, start) + znacznik + edycja.tresc.slice(koniec);
    setEdycja({ ...edycja, tresc: nowa });
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.selectionStart = el.selectionEnd = start + znacznik.length;
    });
  };

  const pokazPodglad = async () => {
    if (!edycja) return;
    setPraca(true);
    setBlad('');
    // rodzaj podajemy tylko dla aneksu (baza sprzed aneksów zna tylko umowy)
    const { data, error } = await supabase.rpc('wydarzenie_umowa_wzor_podglad',
      edycja.rodzaj === 'aneks' ? { p_tresc: edycja.tresc, p_rodzaj: 'aneks' } : { p_tresc: edycja.tresc });
    setPraca(false);
    if (error) {
      setBlad(komunikatBledu(error, 'Nie udało się przygotować podglądu.'));
      return;
    }
    const w = (data || {}) as { tresc?: string; blad?: string | null };
    setPodglad({ tresc: w.tresc || '', blad: w.blad || null });
  };

  const zapisz = async () => {
    if (!edycja || praca) return;
    setPraca(true);
    setBlad('');
    setKomunikat('');
    // rodzaj ustala się przy dodaniu wzoru (przy poprawce wzór zostaje umową albo aneksem)
    const { data, error } = await supabase.rpc('wydarzenie_umowa_wzor_zapisz',
      edycja.id == null && edycja.rodzaj === 'aneks'
        ? { p_id: null, p_tytul: edycja.tytul, p_tresc: edycja.tresc, p_rodzaj: 'aneks' }
        : { p_id: edycja.id, p_tytul: edycja.tytul, p_tresc: edycja.tresc });
    setPraca(false);
    const w = (data || {}) as { ok?: boolean; powod?: string; nowy?: boolean; do_podpisu?: number };
    if (error || !w.ok) {
      setBlad(error ? komunikatBledu(error, 'Nie udało się zapisać wzoru.') : (w.powod || 'Nie udało się zapisać wzoru.'));
      return;
    }
    await wczytaj();
    setEdycja(null);
    setPodglad(null);
    setKomunikat(w.nowy
      ? (edycja.rodzaj === 'aneks'
        ? `Dodano wzór aneksu „${edycja.tytul.trim()}”. Wybierzesz go w wydarzeniu przyciskiem „📝 Przygotuj aneks”.`
        : `Dodano wzór „${edycja.tytul.trim()}”. Wybierz go w edycji wydarzenia („📄 Umowa przy zapisie”).`)
      : `Zapisano zmiany we wzorze „${edycja.tytul.trim()}”.` + (w.do_podpisu ? ` ${w.do_podpisu} os. podpisze już nową treść.` : ''));
    onZmiana?.();
  };

  const usun = async (w: WzorUmowy) => {
    if (praca) return;
    if (typeof window !== 'undefined' && !window.confirm(`Usunąć wzór „${w.tytul}”? Tego nie da się cofnąć.`)) return;
    setPraca(true);
    setBlad('');
    setKomunikat('');
    const { data, error } = await supabase.rpc('wydarzenie_umowa_wzor_usun', { p_id: w.id });
    setPraca(false);
    const r = (data || {}) as { ok?: boolean; powod?: string };
    if (error || !r.ok) {
      setBlad(error ? komunikatBledu(error, 'Nie udało się usunąć wzoru.') : (r.powod || 'Nie udało się usunąć wzoru.'));
      return;
    }
    await wczytaj();
    setKomunikat(`Usunięto wzór „${w.tytul}”.`);
    onZmiana?.();
  };

  return (
    <div className="fixed inset-0 bg-slate-950/75 z-[60] flex items-start justify-center p-2 sm:p-4 backdrop-blur-sm overflow-y-auto">
      <div data-testid="wzory-umow" className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl my-4 p-4 sm:p-6 space-y-4 text-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-black text-sky-950">📄 Wzory umów i aneksów obozów</h2>
            <p className="text-xs text-slate-500 mt-1">
              Tu dodajesz i poprawiasz treść umów. Wzór wybierasz potem w edycji wydarzenia („📄 Umowa przy zapisie”).
              Dane uczestnika, cenę i zadatek system wstawia sam w miejsca pól w podwójnych nawiasach, np. {'{{CENA}}'}.
              Aneks (dokładny termin i dopłata) wybierasz w wydarzeniu przyciskiem „📝 Przygotuj aneks”.
            </p>
          </div>
          <button type="button" data-testid="wzory-zamknij" onClick={onZamknij}
            className="shrink-0 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black w-9 h-9 rounded-xl cursor-pointer" title="Zamknij">✕</button>
        </div>

        {blad && <div data-testid="wzor-blad" className="bg-rose-50 border border-rose-200 text-rose-800 font-semibold rounded-xl px-3 py-2 text-xs">{blad}</div>}
        {komunikat && <div data-testid="wzor-komunikat" className="bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold rounded-xl px-3 py-2 text-xs">{komunikat}</div>}

        {edycja ? (
          <div data-testid="wzor-edytor" className="space-y-3">
            <div className="font-black text-slate-800">
              {edycja.rodzaj === 'aneks'
                ? (edycja.id ? 'Edycja wzoru aneksu' : 'Nowy wzór aneksu')
                : (edycja.id ? 'Edycja wzoru umowy' : 'Nowy wzór umowy')}
            </div>
            {edycja.doPodpisu > 0 && (
              <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3 py-2 text-xs font-semibold">
                ⚠️ {edycja.doPodpisu} os. jeszcze nie podpisało {edycja.rodzaj === 'aneks' ? 'aneksu' : 'umowy'} według tego wzoru – przy podpisie zobaczy nową treść.
              </div>
            )}
            <label className="block space-y-1">
              <span className="font-bold text-slate-700 text-xs uppercase">Nazwa wzoru</span>
              <input data-testid="wzor-tytul" value={edycja.tytul} maxLength={200}
                onChange={e => setEdycja({ ...edycja, tytul: e.target.value })}
                placeholder={edycja.rodzaj === 'aneks' ? 'np. Aneks nr 1 – Świeradów-Zdrój 2027' : 'np. Umowa obozu – Świeradów-Zdrój 2027'}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" />
            </label>
            <div className="space-y-1">
              <span className="font-bold text-slate-700 text-xs uppercase block">Pola wstawiane przez system (kliknij, żeby wstawić w miejscu kursora)</span>
              <div className="flex flex-wrap gap-1.5">
                {(edycja.rodzaj === 'aneks' ? POLA_ANEKSU : POLA).map(p => (
                  <button key={p.pole} type="button" data-wzor-pole={p.pole} onClick={() => wstawPole(p.pole)} title={p.opis}
                    className={`text-[11px] font-mono font-bold px-2 py-1 rounded-lg border cursor-pointer ${p.wymagane ? 'bg-sky-50 border-sky-300 text-sky-900' : 'bg-slate-50 border-slate-300 text-slate-700'}`}>
                    {`{{${p.pole}}}`}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Niebieskie pola są obowiązkowe. Najedź na pole (albo przytrzymaj palcem), żeby zobaczyć, co system w nie wstawi.
              </p>
            </div>
            <label className="block space-y-1">
              <span className="font-bold text-slate-700 text-xs uppercase">{edycja.rodzaj === 'aneks' ? 'Treść aneksu' : 'Treść umowy'}</span>
              <textarea data-testid="wzor-tresc" ref={trescRef} value={edycja.tresc} rows={18}
                onChange={e => setEdycja({ ...edycja, tresc: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs leading-relaxed text-slate-800 focus:outline-none focus:border-sky-500" />
              <span className="text-[11px] text-slate-400">{edycja.tresc.length} znaków</span>
            </label>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" data-testid="wzor-anuluj" onClick={() => { setEdycja(null); setPodglad(null); setBlad(''); }}
                className={`${przycisk} bg-slate-100 hover:bg-slate-200 text-slate-700`}>Anuluj</button>
              <button type="button" data-testid="wzor-podglad" disabled={praca} onClick={pokazPodglad}
                className={`${przycisk} bg-white hover:bg-sky-50 text-sky-900 border border-sky-300`}>👁️ Podgląd</button>
              <button type="button" data-testid="wzor-zapisz" disabled={praca} onClick={zapisz}
                className={`${przycisk} bg-sky-800 hover:bg-sky-900 text-white font-black`}>{praca ? 'Zapisywanie…' : 'Zapisz wzór'}</button>
            </div>
            {podglad && (
              <div className="space-y-2">
                <div className="font-black text-slate-800 text-xs uppercase">Podgląd z przykładowymi danymi</div>
                {podglad.blad && (
                  <div data-testid="wzor-podglad-blad" className="bg-rose-50 border border-rose-200 text-rose-800 font-semibold rounded-xl px-3 py-2 text-xs">
                    Tego wzoru nie da się jeszcze zapisać: {podglad.blad}
                  </div>
                )}
                <div data-testid="wzor-podglad-tresc" className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs leading-relaxed text-slate-800 whitespace-pre-wrap max-h-[50vh] overflow-y-auto">
                  {podglad.tresc}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" data-testid="wzor-nowy" onClick={() => otworz({ id: null, rodzaj: 'umowa', tytul: '', tresc: SZKIELET, doPodpisu: 0 })}
                className={`${przycisk} bg-sky-800 hover:bg-sky-900 text-white font-black`}>+ Nowa umowa</button>
              <button type="button" data-testid="wzor-nowy-aneks" onClick={() => otworz({ id: null, rodzaj: 'aneks', tytul: '', tresc: SZKIELET_ANEKSU, doPodpisu: 0 })}
                className={`${przycisk} bg-violet-700 hover:bg-violet-800 text-white font-black`}>+ Nowy aneks</button>
            </div>
            {!wczytane ? (
              <div className="text-slate-400 italic text-xs">Wczytywanie…</div>
            ) : lista.length === 0 ? (
              <div className="text-slate-500 text-xs">Nie ma jeszcze żadnego wzoru umowy ani aneksu.</div>
            ) : (
              // najpierw umowy, potem aneksy
              [...lista].sort((a, b) => Number(a.rodzaj === 'aneks') - Number(b.rodzaj === 'aneks') || a.id - b.id).map(w => {
                const aneks = w.rodzaj === 'aneks';
                const zablokowany = w.podpisane > 0;
                const mozeUsunac = w.wydarzenia.length === 0 && w.wszystkie_umowy === 0;
                return (
                  <div key={w.id} data-wzor-wiersz={w.id} className="border border-slate-200 rounded-2xl p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span data-wzor-rodzaj={aneks ? 'aneks' : 'umowa'}
                            className={`text-[10px] font-black uppercase px-1.5 py-0.5 rounded-md ${aneks ? 'bg-violet-100 text-violet-800' : 'bg-sky-100 text-sky-800'}`}>
                            {aneks ? '📝 Aneks' : '📄 Umowa'}
                          </span>
                          <span data-wzor-nazwa className="font-black text-slate-900">{w.tytul}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {w.wydarzenia.length > 0
                            ? <>Wybrany w: {w.wydarzenia.map(e => `„${e.tytul}”`).join(', ')}</>
                            : 'Nie jest wybrany w żadnym wydarzeniu'}
                          {' • '}Podpisane: {w.podpisane} • Do podpisu: {w.do_podpisu}
                          {w.zmieniono_at ? <> • Zmieniono: {dataICzasPL(w.zmieniono_at)}</> : null}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {zablokowany ? (
                          <span data-wzor-zablokowany className="text-[11px] font-bold bg-slate-100 text-slate-600 px-2 py-1.5 rounded-xl"
                            title={aneks ? 'Ten aneks już ktoś podpisał – jego treść zostaje bez zmian. Zrób kopię i popraw kopię.' : 'Tę umowę już ktoś podpisał – jej treść zostaje bez zmian. Zrób kopię i popraw kopię.'}>
                            🔒 {aneks ? 'Podpisany' : 'Podpisana'} – tylko kopia</span>
                        ) : (
                          <button type="button" data-wzor-edytuj={w.id}
                            onClick={() => otworz({ id: w.id, rodzaj: aneks ? 'aneks' : 'umowa', tytul: w.tytul, tresc: w.tresc, doPodpisu: w.do_podpisu })}
                            className={`${przycisk} text-xs bg-white hover:bg-sky-50 text-sky-900 border border-sky-300`}>✏️ Edytuj</button>
                        )}
                        <button type="button" data-wzor-kopiuj={w.id}
                          onClick={() => otworz({ id: null, rodzaj: aneks ? 'aneks' : 'umowa', tytul: `${w.tytul} (kopia)`.slice(0, 200), tresc: w.tresc, doPodpisu: 0 })}
                          className={`${przycisk} text-xs bg-white hover:bg-sky-50 text-sky-900 border border-sky-300`}>📑 Skopiuj</button>
                        {mozeUsunac && (
                          <button type="button" data-wzor-usun={w.id} disabled={praca} onClick={() => usun(w)}
                            className={`${przycisk} text-xs bg-white hover:bg-rose-50 text-rose-700 border border-rose-300`}>🗑️ Usuń</button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
