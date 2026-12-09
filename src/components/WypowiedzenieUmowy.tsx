'use client';

// Wypowiedzenie umowy 12M (wzór umowy § 3–4).
//  * klubowicz (zakładka Karnet): „Wypowiedz umowę” – 3-miesięczny okres liczony od 1. dnia następnego miesiąca;
//  * administrator (profil klubowicza): trzy tryby (3 miesiące, ważne powody – 1 miesiąc, natychmiast) i cofnięcie.
// Zasady i obliczenia są w bazie (umowa_wypowiedzenie_stan / umowa_wypowiedz / umowa_wypowiedzenie_cofnij).

import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cenaPL, dataICzasPL, komunikatBledu } from '@/lib/umowy';
import { dataKrotko } from '@/lib/przedluzenieUmowy';
import {
  NAZWA_TRYBU,
  cofnijWypowiedzenie,
  wczytajStanWypowiedzenia,
  zlozWypowiedzenie,
  type KarnetWypowiedzenia,
  type PlanWypowiedzenia,
  type StanWypowiedzenia,
  type TrybWypowiedzenia,
} from '@/lib/wypowiedzenieUmowy';

type Props = {
  supabase: SupabaseClient;
  klientId: number | string | null | undefined;
  tryb: 'klubowicz' | 'admin';
  /** po złożeniu albo cofnięciu wypowiedzenia (np. odświeżenie listy karnetów) */
  onZmiana?: () => void;
  /** zmienia się, gdy zmienią się karnety na stronie – stan wczytuje się od nowa */
  wersjaKarnetow?: string;
};

const TRYBY: TrybWypowiedzenia[] = ['zwykle', 'wazne_powody', 'natychmiast'];

/** Ostatni dzień na cofnięcie wypowiedzenia: koniec miesiąca, w którym je złożono (RRRR-MM-DD). */
function terminCofniecia(zlozono?: string | null): string {
  const m = String(zlozono || '').match(/^(\d{4})-(\d{2})/);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0));
  return d.toISOString().slice(0, 10);
}

function Wiersz({ etykieta, wartosc, testid }: { etykieta: string; wartosc: React.ReactNode; testid?: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 border-b border-slate-100 last:border-0" data-testid={testid}>
      <span className="text-slate-600">{etykieta}</span>
      <span className="font-bold text-slate-900 text-right">{wartosc}</span>
    </div>
  );
}

function PlanTabela({ p }: { p: PlanWypowiedzenia }) {
  const natychmiast = p.tryb === 'natychmiast';
  return (
    <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs" data-testid="wypowiedzenie-plan">
      <Wiersz etykieta="Data złożenia" wartosc={dataKrotko(p.zlozono)} />
      {!natychmiast && p.okres_od && <Wiersz etykieta="Okres wypowiedzenia od" wartosc={dataKrotko(p.okres_od)} />}
      <Wiersz etykieta={natychmiast ? 'Karnet zostanie usunięty' : 'Umowa kończy się'} wartosc={natychmiast ? 'od razu' : dataKrotko(p.koniec)}
        testid="wypowiedzenie-koniec" />
      {!natychmiast && p.przedluzenie && (
        <>
          {(p.prorata_do_zaplaty || 0) > 0 && (
            <Wiersz etykieta="Prorata do zapłaty" testid="wypowiedzenie-prorata" wartosc={cenaPL(p.prorata_do_zaplaty)} />
          )}
          <Wiersz etykieta="Nowa umowa od" wartosc={dataKrotko(p.nowa_od)} />
        </>
      )}
      {!natychmiast && (
        <Wiersz etykieta={p.przedluzenie ? 'Raty nowej umowy' : 'Raty do zapłaty'} testid="wypowiedzenie-raty"
          wartosc={(p.raty_do_zaplaty || 0) > 0
            ? `${p.raty_do_zaplaty} × ${cenaPL(p.cena)} = ${cenaPL(p.kwota_do_zaplaty)} (ostatnia: ${p.rata_po})`
            : `brak (rata ${p.rata_po})`} />
      )}
      {(p.bonus_dni_przepada || 0) > 0 && (
        <Wiersz etykieta="Bonus za zawieszenie" wartosc={`${p.bonus_dni_przepada} dni – przepada`} />
      )}
    </div>
  );
}

export default function WypowiedzenieUmowy({ supabase, klientId, tryb, onZmiana, wersjaKarnetow }: Props) {
  const id = Number(klientId) || null;
  const admin = tryb === 'admin';
  const [stan, setStan] = useState<StanWypowiedzenia | null>(null);
  const [blad, setBlad] = useState('');
  const [zapis, setZapis] = useState(false);
  const [otwarty, setOtwarty] = useState<string | null>(null);
  const [wybranyTryb, setWybranyTryb] = useState<TrybWypowiedzenia>('zwykle');
  const [powod, setPowod] = useState('');
  const [zgoda, setZgoda] = useState(false);
  const [wersja, setWersja] = useState(0);
  const [info, setInfo] = useState('');

  useEffect(() => {
    let anulowano = false;
    if (!id) return;
    wczytajStanWypowiedzenia(supabase, admin ? id : null)
      .then(s => { if (!anulowano) setStan(s); })
      .catch(e => { if (!anulowano) setBlad(komunikatBledu(e, 'Nie udało się wczytać wypowiedzenia umowy.')); });
    return () => { anulowano = true; };
  }, [supabase, id, admin, wersja, wersjaKarnetow]);

  const odswiez = useCallback(() => {
    setWersja(v => v + 1);
    onZmiana?.();
  }, [onZmiana]);

  const otworz = (k: KarnetWypowiedzenia) => {
    setBlad('');
    setInfo('');
    setZgoda(false);
    setPowod('');
    setWybranyTryb('zwykle');
    setOtwarty(otwarty === k.karnet_id ? null : k.karnet_id);
  };

  const zloz = async (k: KarnetWypowiedzenia) => {
    if (zapis) return;
    const t: TrybWypowiedzenia = admin ? wybranyTryb : 'zwykle';
    const plan = k.plany?.[t];
    if (t === 'natychmiast'
      ? !confirm('Rozwiązać umowę ze skutkiem natychmiastowym? Karnet zniknie z profilu od razu i tego nie da się cofnąć.')
      : !confirm(`Czy na pewno chcesz wypowiedzieć umowę „${k.nazwa}”? Umowa zakończy się ${dataKrotko(plan?.koniec)}.`
          + ` Wypowiedzenie można cofnąć tylko do ${dataKrotko(terminCofniecia(plan?.zlozono))} (do końca tego miesiąca) – w obsłudze klubu.`)) return;
    setZapis(true);
    setBlad('');
    try {
      const w = await zlozWypowiedzenie(supabase, { karnetId: k.karnet_id, tryb: t, powod, klientId: admin ? id : null });
      setOtwarty(null);
      setInfo(w.tryb === 'natychmiast'
        ? 'Umowa rozwiązana – karnet został usunięty z profilu.'
        : `Wypowiedzenie przyjęte. Umowa kończy się ${dataKrotko(w.koniec)}.${admin ? '' : ' Potwierdzenie wysłaliśmy też na czacie.'}`);
      odswiez();
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się złożyć wypowiedzenia.'));
    } finally {
      setZapis(false);
    }
  };

  const cofnij = async (wid: number) => {
    if (zapis || !confirm('Cofnąć wypowiedzenie? Umowa wróci do dotychczasowej liczby rat, a klubowicz dostanie wiadomość na czacie.')) return;
    setZapis(true);
    setBlad('');
    try {
      await cofnijWypowiedzenie(supabase, wid);
      setInfo('Wypowiedzenie cofnięte – umowa trwa dalej.');
      odswiez();
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się cofnąć wypowiedzenia.'));
    } finally {
      setZapis(false);
    }
  };

  const karnety = (stan?.karnety || []).filter(k =>
    k.wypowiedzenie || admin || k.plany?.zwykle?.mozna || k.plany?.zwykle?.nie_trzeba);
  const historia = stan?.historia || [];
  if (!id || (!karnety.length && !(admin && historia.length) && !blad && !info)) return null;

  return (
    <section data-testid="wypowiedzenie-umowy" className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 shadow-sm">
      <h2 className="text-xs sm:text-sm font-black text-slate-700 uppercase tracking-wide">📝 Wypowiedzenie umowy</h2>

      {karnety.map(k => {
        const p = admin ? k.plany?.[wybranyTryb] : k.plany?.zwykle;
        const otw = otwarty === k.karnet_id;
        const cofnacDo = terminCofniecia(k.wypowiedzenie?.zlozono);
        return (
          <div key={k.karnet_id} data-testid="wypowiedzenie-karnet" data-karnet={k.karnet_id} className="space-y-2">
            <div className="text-xs text-slate-700">
              <span className="font-black text-slate-900">{k.nazwa}</span> • rata {k.rata || '-'} • ważny do {dataKrotko(k.waznyDo)}
            </div>

            {k.wypowiedzenie ? (
              <div data-testid="wypowiedzenie-info" className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs space-y-2">
                <div className="text-amber-950">
                  Umowa wypowiedziana <strong>{dataKrotko(k.wypowiedzenie.zlozono)}</strong> ({NAZWA_TRYBU[k.wypowiedzenie.tryb]}) –
                  kończy się <strong data-testid="wypowiedzenie-info-koniec">{dataKrotko(k.wypowiedzenie.koniec)}</strong>.
                  {k.wypowiedzenie.nowa_raty
                    ? <>Nowa umowa od {dataKrotko(k.wypowiedzenie.nowa_od)} ma {k.wypowiedzenie.nowa_raty} {k.wypowiedzenie.nowa_raty === 1 ? 'ratę' : k.wypowiedzenie.nowa_raty < 5 ? 'raty' : 'rat'} (ostatnia: {k.wypowiedzenie.nowa_raty} / {k.wypowiedzenie.nowa_raty}), płatne jak dotąd do 3. dnia miesiąca.</>
                    : <>Raty płacisz jak dotąd do ostatniej ({k.rata}).</>} W okresie wypowiedzenia nie można zawiesić karnetu, a bonus
                  za zawieszenie przepada.
                </div>
                {k.wypowiedzenie.tryb !== 'natychmiast' && (
                  <div data-testid="wypowiedzenie-termin-cofniecia" className="text-amber-900">
                    {cofnacDo && (!stan?.dzis || stan.dzis <= cofnacDo)
                      ? <>Zmiana decyzji? Wypowiedzenie można cofnąć do <strong>{dataKrotko(cofnacDo)}</strong> (do końca miesiąca, w którym je złożono) – tylko w obsłudze klubu.</>
                      : <>Termin na cofnięcie wypowiedzenia minął {dataKrotko(cofnacDo)}.</>}
                  </div>
                )}
                {admin && k.wypowiedzenie.tryb !== 'natychmiast' && (!stan?.dzis || !cofnacDo || stan.dzis <= cofnacDo) && (
                  <button type="button" data-testid="wypowiedzenie-cofnij" disabled={zapis} onClick={() => cofnij(k.wypowiedzenie!.id)}
                    className="bg-white border border-amber-400 text-amber-900 hover:bg-amber-100 disabled:opacity-50 font-black px-3 py-1.5 rounded-lg cursor-pointer uppercase tracking-wider">
                    Cofnij wypowiedzenie
                  </button>
                )}
              </div>
            ) : (
              <>
                <button type="button" data-testid="wypowiedzenie-otworz" onClick={() => otworz(k)}
                  className="text-xs font-bold text-slate-600 hover:text-rose-700 underline underline-offset-2 cursor-pointer">
                  {otw ? 'Zamknij' : admin ? 'Złóż wypowiedzenie za klubowicza' : 'Wypowiedz umowę'}
                </button>
                {otw && (
                  <div data-testid="wypowiedzenie-okno" className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
                    {admin && (
                      <label className="block font-bold text-slate-700">
                        Rodzaj
                        <select data-testid="wypowiedzenie-tryb" value={wybranyTryb}
                          onChange={e => { setWybranyTryb(e.target.value as TrybWypowiedzenia); setZgoda(false); }}
                          className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-medium bg-white">
                          {TRYBY.map(t => <option key={t} value={t}>{NAZWA_TRYBU[t]}</option>)}
                        </select>
                      </label>
                    )}
                    {!p?.mozna ? (
                      <div data-testid="wypowiedzenie-nie-trzeba" className="font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2">
                        {p?.powod || 'Tej umowy nie można teraz wypowiedzieć.'}
                      </div>
                    ) : (
                      <>
                        {!admin && (
                          <p className="text-slate-700">
                            Okres wypowiedzenia to 3 miesiące, liczone od 1. dnia miesiąca po złożeniu wypowiedzenia (umowa § 3).
                            Z ważnych powodów (zdrowie, przeprowadzka) skontaktuj się z klubem. Wypowiedzenie można cofnąć tylko
                            do końca miesiąca, w którym je składasz (do {dataKrotko(terminCofniecia(p.zlozono))}), i tylko w obsłudze klubu.
                          </p>
                        )}
                        <PlanTabela p={p} />
                        {admin && wybranyTryb !== 'zwykle' && (
                          <label className="block font-bold text-slate-700">
                            Powód (wymagany)
                            <textarea data-testid="wypowiedzenie-powod" value={powod} onChange={e => setPowod(e.target.value)} rows={2}
                              className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 font-medium bg-white" />
                          </label>
                        )}
                        <label className="flex items-start gap-2 text-slate-800">
                          <input type="checkbox" data-testid="wypowiedzenie-zgoda" checked={zgoda} onChange={e => setZgoda(e.target.checked)} className="mt-0.5" />
                          <span>
                            {wybranyTryb === 'natychmiast' && admin
                              ? 'Potwierdzam rozwiązanie umowy ze skutkiem natychmiastowym (karnet zniknie od razu, ciągłość w „Mój bonus” przepada).'
                              : `Rozumiem: umowa zakończy się ${dataKrotko(p.koniec)}, raty płacę do tego czasu, dni zawieszenia i bonus za zawieszenie przepadają, a staż w „Mój bonus” po końcu umowy liczy się od nowa.`}
                          </span>
                        </label>
                        <button type="button" data-testid="wypowiedzenie-zloz"
                          disabled={zapis || !zgoda || (admin && wybranyTryb !== 'zwykle' && !powod.trim())} onClick={() => zloz(k)}
                          className="bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-black px-4 py-2 rounded-xl cursor-pointer uppercase tracking-wider">
                          {admin ? (wybranyTryb === 'natychmiast' ? 'Rozwiąż umowę teraz' : 'Złóż wypowiedzenie') : 'Składam wypowiedzenie'}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}

      {admin && historia.length > 0 && (
        <div data-testid="wypowiedzenie-historia" className="space-y-1">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Historia wypowiedzeń</div>
          <div className="overflow-x-auto bg-white rounded-xl border border-slate-200">
            <table className="w-full text-left text-[11px] min-w-max">
              <thead className="bg-slate-50 text-slate-500">
                <tr><th className="px-2 py-1">Złożono</th><th className="px-2 py-1">Rodzaj</th><th className="px-2 py-1">Koniec</th>
                  <th className="px-2 py-1">Raty</th><th className="px-2 py-1">Kto</th><th className="px-2 py-1">Powód</th><th className="px-2 py-1">Stan</th></tr>
              </thead>
              <tbody>
                {historia.map(h => (
                  <tr key={h.id} className="border-t border-slate-100">
                    <td className="px-2 py-1">{dataICzasPL(h.created_at)}</td>
                    <td className="px-2 py-1">{NAZWA_TRYBU[h.tryb]?.split(' (')[0] || h.tryb}</td>
                    <td className="px-2 py-1">{dataKrotko(h.koniec)}</td>
                    <td className="px-2 py-1">{h.rata_przed} → {h.rata_po}</td>
                    <td className="px-2 py-1">{h.zlozyl === 'administrator' ? 'administrator' : 'klubowicz'}</td>
                    <td className="px-2 py-1">{h.powod || '–'}</td>
                    <td className="px-2 py-1">{h.anulowano_at ? `cofnięte ${dataICzasPL(h.anulowano_at)}` : 'aktywne'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {info && <div data-testid="wypowiedzenie-ok" className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs font-bold text-emerald-800">{info}</div>}
      {blad && <div data-testid="wypowiedzenie-blad" className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs font-bold text-rose-800">{blad}</div>}
    </section>
  );
}
