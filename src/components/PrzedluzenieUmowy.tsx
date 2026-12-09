'use client';

// Przedłużenie umowy 12M online (krok 3 umów).
//  * klubowicz (zakładka Karnet): w ostatnim miesiącu umowy i w czasie bonusu za zawieszenie – „Przedłuż umowę”
//    (ta sama cena) albo „Nowa umowa” (cena z cennika, traci ciągłość) → podpis online → bonus / prorata / 1 / 12;
//  * administrator (profil klubowicza): przygotowuje to samo za klubowicza – klubowicz ma 3 dni na podpis.
// Zasady i obliczenia są w bazie (umowa_przedluzenie_stan / umowa_przedluz).

import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import UmowaPodpis from './UmowaPodpis';
import { NAZWA_RODZAJU, cenaPL, dataICzasPL, komunikatBledu, type RodzajUmowy, type Umowa } from '@/lib/umowy';
import {
  dataKrotko,
  krokPrzedluzenia,
  pierwszaPlatnoscCzeka,
  przygotujPrzedluzenie,
  terminPierwszejPlatnosci,
  wczytajStanPrzedluzenia,
  type KarnetPrzedluzenia,
  type StanPrzedluzenia,
} from '@/lib/przedluzenieUmowy';

type Props = {
  supabase: SupabaseClient;
  klientId: number | string | null | undefined;
  tryb: 'klubowicz' | 'admin';
  urodziny?: string | null;
  /** po podpisie albo przygotowaniu umowy (np. odświeżenie listy karnetów) */
  onZmiana?: () => void;
  /** zmienia się, gdy zmienią się karnety na stronie (np. po „AKTYWUJ BONUS”) – stan przedłużenia wczytuje się od nowa */
  wersjaKarnetow?: string;
};

const RODZAJE: RodzajUmowy[] = ['open', 'ogolnorozwojowe'];

function Wiersz({ etykieta, wartosc, testid }: { etykieta: string; wartosc: React.ReactNode; testid?: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 border-b border-slate-100 last:border-0" data-testid={testid}>
      <span className="text-slate-600">{etykieta}</span>
      <span className="font-bold text-slate-900 text-right">{wartosc}</span>
    </div>
  );
}

function PlanTabela({ k }: { k: KarnetPrzedluzenia }) {
  const p = k.plan;
  return (
    <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs" data-testid="przedluzenie-plan">
      {p.koniec_umowy && <Wiersz etykieta="Koniec obecnej umowy" wartosc={dataKrotko(p.koniec_umowy)} />}
      {p.bonus_trwa && <Wiersz etykieta="Bonus za zawieszenie (trwa)" wartosc={`do ${dataKrotko(p.pokryte_do)}`} testid="przedluzenie-bonus" />}
      {!p.bonus_trwa && (p.bonus_dni || 0) > 0 && (
        <Wiersz etykieta={`Bonus za zawieszenie (${p.bonus_dni} dni)`} testid="przedluzenie-bonus"
          wartosc={`${dataKrotko(p.bonus_od)}–${dataKrotko(p.bonus_do)}, bezpłatnie${p.bonus_do_aktywacji ? ' – najpierw aktywuj' : ''}`} />
      )}
      {(p.prorata_kwota || 0) > 0 && (
        <Wiersz etykieta={`Prorata (${p.prorata_dni} dni)`} testid="przedluzenie-prorata"
          wartosc={`${dataKrotko(p.prorata_od)}–${dataKrotko(p.prorata_do)}: ${cenaPL(p.prorata_kwota)}`} />
      )}
      <Wiersz etykieta="Nowa umowa od" wartosc={dataKrotko(p.start)} testid="przedluzenie-start" />
      <Wiersz etykieta="Raty nowej umowy" wartosc="od 1 / 12, płatne do 3. dnia miesiąca" />
    </div>
  );
}

export default function PrzedluzenieUmowy({ supabase, klientId, tryb, urodziny, onZmiana, wersjaKarnetow }: Props) {
  const id = Number(klientId) || null;
  const admin = tryb === 'admin';
  const [stan, setStan] = useState<StanPrzedluzenia | null>(null);
  const [blad, setBlad] = useState('');
  const [zapis, setZapis] = useState(false);
  const [nowaDla, setNowaDla] = useState<string | null>(null);
  const [rodzajNowej, setRodzajNowej] = useState<RodzajUmowy>('open');
  const [doPodpisu, setDoPodpisu] = useState<Umowa | null>(null);
  const [wersja, setWersja] = useState(0);
  const [podpisano, setPodpisano] = useState(false);
  const [najpierwBonus, setNajpierwBonus] = useState(false);
  // czas podpisu umów przedłużenia (id umowy → podpisano_at) – termin pierwszej płatności to 3 dni od podpisu
  const [podpisanoAt, setPodpisanoAt] = useState<Record<string, string>>({});

  useEffect(() => {
    let anulowano = false;
    if (!id) return;
    wczytajStanPrzedluzenia(supabase, admin ? id : null)
      .then(async s => {
        if (anulowano) return;
        setStan(s);
        const ids = s.karnety.map(k => k.przedluzenie?.umowa_id).filter((x): x is number => !!x);
        if (!ids.length) return;
        const { data } = await supabase.from('umowy').select('id, podpisano_at').in('id', ids);
        if (anulowano) return;
        const mapa: Record<string, string> = {};
        for (const u of (data || []) as { id: number; podpisano_at: string | null }[]) {
          if (u.podpisano_at) mapa[String(u.id)] = u.podpisano_at;
        }
        setPodpisanoAt(mapa);
      })
      .catch(e => { if (!anulowano) setBlad(komunikatBledu(e, 'Nie udało się wczytać przedłużenia umowy.')); });
    return () => { anulowano = true; };
  }, [supabase, id, admin, wersja, wersjaKarnetow]);

  const odswiez = useCallback(() => {
    setWersja(v => v + 1);
    onZmiana?.();
  }, [onZmiana]);

  const przygotuj = async (k: KarnetPrzedluzenia, typ: 'przedluzenie' | 'nowa') => {
    if (zapis) return;
    // niewłączony bonus za zawieszenie: klubowicz najpierw go aktywuje, potem przedłuża (prorata liczy się od końca bonusu)
    if (!admin && k.plan?.bonus_do_aktywacji) {
      setNajpierwBonus(true);
      return;
    }
    if (typ === 'nowa' && !confirm('Nowa umowa: cena z aktualnego cennika, a staż w „Mój bonus” liczy się od nowa. Kontynuować?')) return;
    setZapis(true);
    setBlad('');
    try {
      const u = await przygotujPrzedluzenie(supabase, {
        karnetId: k.karnet_id, typ, rodzaj: typ === 'nowa' ? rodzajNowej : null, klientId: admin ? id : null,
      });
      setNowaDla(null);
      if (admin) {
        odswiez();
      } else {
        setDoPodpisu(u);
        setWersja(v => v + 1);
      }
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się przygotować umowy.'));
    } finally {
      setZapis(false);
    }
  };

  const lista = (stan?.karnety || []).filter(k =>
    k.przedluzenie || k.do_podpisu || k.plan?.mozna || (admin && !k.plan?.trwa && !k.plan?.podpisane && !!k.plan?.start));

  if (!id || (!lista.length && !blad && !doPodpisu)) return null;

  return (
    <section data-testid="przedluzenie-umowy" className="bg-gradient-to-br from-violet-50 to-sky-50 border-2 border-violet-300 rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
      <h2 className="text-sm sm:text-base font-black text-violet-950 uppercase tracking-wide">🔁 Przedłużenie umowy 12M</h2>

      {lista.map(k => {
        const p = k.plan;
        const krok = k.przedluzenie ? krokPrzedluzenia({ przedluzenie: k.przedluzenie }) : null;
        const cenaCennik = stan?.cennik?.[rodzajNowej]?.cena ?? 0;
        return (
          <div key={k.karnet_id} data-testid="przedluzenie-karnet" data-karnet={k.karnet_id} className="space-y-3">
            <div className="text-xs text-slate-700">
              <span className="font-black text-slate-900">{k.nazwa}</span> • rata {k.rata || '-'} • ważny do {dataKrotko(k.waznyDo)}
            </div>

            {k.przedluzenie ? (
              <div data-testid="przedluzenie-podpisane" className="bg-emerald-50 border border-emerald-300 rounded-xl p-3 text-xs space-y-1">
                <div className="font-black text-emerald-900">
                  ✅ {k.przedluzenie.typ === 'nowa' ? 'Nowa umowa podpisana' : 'Przedłużenie podpisane'}: {k.przedluzenie.nazwa},{' '}
                  {cenaPL(k.przedluzenie.cena)} / mies., od {dataKrotko(k.przedluzenie.start)}.
                </div>
                {krok && (
                  <div className="text-emerald-900" data-testid="przedluzenie-do-zaplaty">
                    Do zapłaty: <strong>{krok.opis} – {cenaPL(krok.cena)}</strong>.{' '}
                    {admin ? 'Wpłatę przyjmiesz przyciskiem „Opłać ratę” przy karnecie.' : 'Zapłacisz przyciskiem przy karnecie (portfel albo online).'}
                  </div>
                )}
                {krok && pierwszaPlatnoscCzeka(k.przedluzenie) && (
                  <div className="text-rose-800 font-bold" data-testid="przedluzenie-termin-zaplaty">
                    ⏳ {terminPierwszejPlatnosci(podpisanoAt[String(k.przedluzenie.umowa_id)])
                      ? `Zapłać do ${dataICzasPL(terminPierwszejPlatnosci(podpisanoAt[String(k.przedluzenie.umowa_id)]))}`
                      : 'Zapłać w ciągu 3 dni od podpisania'}
                    {' '}– bez tej płatności {k.przedluzenie.typ === 'nowa' ? 'nowa umowa wygaśnie' : 'przedłużenie wygaśnie'}.
                  </div>
                )}
              </div>
            ) : k.do_podpisu ? (
              <div data-testid="przedluzenie-czeka" className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-amber-950">
                  ✍️ {k.do_podpisu.typ === 'nowa' ? 'Nowa umowa' : 'Przedłużenie'} ({NAZWA_RODZAJU[k.do_podpisu.rodzaj]}, {cenaPL(k.do_podpisu.cena_miesieczna)} / mies.)
                  {' '}czeka na podpis{k.do_podpisu.podpisz_do ? ` do ${dataICzasPL(k.do_podpisu.podpisz_do)}` : ''}.
                </div>
                {!admin && (
                  <button type="button" data-testid="przedluzenie-podpisz" onClick={() => setDoPodpisu(k.do_podpisu)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2 rounded-xl cursor-pointer uppercase tracking-wider shrink-0">
                    Przeczytaj i podpisz
                  </button>
                )}
              </div>
            ) : (
              <>
                {p.powod && <div className="text-xs font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2">{p.powod}</div>}
                <PlanTabela k={k} />
                <div className="flex flex-col sm:flex-row gap-2">
                  <button type="button" data-testid="przedluzenie-przedluz" disabled={zapis} onClick={() => przygotuj(k, 'przedluzenie')}
                    className="bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white font-black text-xs px-4 py-2.5 rounded-xl cursor-pointer uppercase tracking-wider">
                    {admin ? 'Przygotuj przedłużenie' : 'Przedłuż umowę'} – {cenaPL(p.cena)} / mies.
                  </button>
                  <button type="button" data-testid="przedluzenie-nowa" disabled={zapis}
                    onClick={() => { if (!admin && p.bonus_do_aktywacji) { setNajpierwBonus(true); return; } setNowaDla(nowaDla === k.karnet_id ? null : k.karnet_id); setRodzajNowej(p.rodzaj || 'open'); }}
                    className="bg-white border border-violet-300 text-violet-800 hover:bg-violet-50 font-black text-xs px-4 py-2.5 rounded-xl cursor-pointer uppercase tracking-wider">
                    Nowa umowa
                  </button>
                </div>
                <p className="text-[11px] text-slate-600">
                  „Przedłuż umowę” – ta sama cena i rodzaj, staż w „Mój bonus” liczy się dalej. „Nowa umowa” – cena z cennika,
                  można zmienić rodzaj, ale staż w „Mój bonus” liczy się od nowa.
                  {admin ? ' Klubowicz ma 3 dni na podpis w swojej aplikacji.' : ''}
                </p>
                {nowaDla === k.karnet_id && (
                  <div data-testid="przedluzenie-nowa-okno" className="bg-white border border-violet-200 rounded-xl p-3 space-y-2 text-xs">
                    <label className="block font-bold text-slate-700">
                      Rodzaj nowej umowy
                      <select data-testid="przedluzenie-nowa-rodzaj" value={rodzajNowej}
                        onChange={e => setRodzajNowej(e.target.value as RodzajUmowy)}
                        className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-medium">
                        {RODZAJE.map(r => (
                          <option key={r} value={r}>{NAZWA_RODZAJU[r]} – {cenaPL(stan?.cennik?.[r]?.cena ?? 0)} / mies.</option>
                        ))}
                      </select>
                    </label>
                    <div className="text-rose-800 font-bold">⚠️ Nowa umowa: tracisz ciągłość (staż w „Mój bonus” od nowa).</div>
                    {cenaCennik > 0 ? (
                      <button type="button" data-testid="przedluzenie-nowa-zapisz" disabled={zapis} onClick={() => przygotuj(k, 'nowa')}
                        className="bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white font-black px-4 py-2 rounded-xl cursor-pointer uppercase tracking-wider">
                        {admin ? 'Przygotuj nową umowę' : 'Dalej – podpis umowy'} ({cenaPL(cenaCennik)} / mies.)
                      </button>
                    ) : (
                      <div className="text-amber-900 font-bold">Ta umowa nie ma jeszcze ceny w cenniku – skontaktuj się z klubem.</div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}

      {najpierwBonus && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div data-testid="przedluzenie-najpierw-bonus" className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-violet-200">
            <h3 className="font-black text-sm text-violet-950 uppercase tracking-wider">🎁 Najpierw aktywuj bonus</h3>
            <p className="text-sm text-slate-700">
              Masz niewykorzystany bonus za zawieszenie. Najpierw aktywuj go przyciskiem <strong>„AKTYWUJ BONUS”</strong> przy
              karnecie poniżej, a potem przedłuż umowę – wtedy system przeliczy proratę od końca bonusu.
            </p>
            <div className="flex justify-end">
              <button type="button" data-testid="przedluzenie-najpierw-bonus-ok" onClick={() => setNajpierwBonus(false)}
                className="bg-violet-600 hover:bg-violet-700 text-white font-black text-xs px-5 py-2.5 rounded-xl cursor-pointer uppercase tracking-wider">
                Rozumiem
              </button>
            </div>
          </div>
        </div>
      )}

      {blad && <div data-testid="przedluzenie-blad" className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs font-bold text-rose-800">{blad}</div>}

      {doPodpisu && (
        <UmowaPodpis supabase={supabase} umowa={doPodpisu} urodziny={urodziny}
          onZamknij={() => {
            setDoPodpisu(null);
            if (podpisano) { setPodpisano(false); odswiez(); } else setWersja(v => v + 1);
          }}
          onPodpisana={() => setPodpisano(true)} />
      )}
    </section>
  );
}
