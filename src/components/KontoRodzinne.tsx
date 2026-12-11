"use client";

// Konto rodzinne – część 1 (profil klubowicza i profil klienta u administratora).
// Klubowicz prosi o dostęp do konta innej osoby; ta osoba w swoim profilu (albo na stronie głównej)
// akceptuje z oświadczeniem albo odrzuca. Każda strona może w każdej chwili zakończyć powiązanie.
// Administrator widzi powiązania klienta i może je usunąć. Rejestr decyzji zapisuje baza.
// Część 2: „Przełącz na to konto” przy aktywnym dostępie; po przełączeniu ustawienia konta rodzinnego są zablokowane.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { dataICzasPL } from '@/lib/umowy';
import {
  NAZWA_STATUSU, OSWIADCZENIE_KONTA_RODZINNEGO, nazwaOsoby, otwarte,
  jestPrzelaczony, odpowiedz, pobierzAdmin, pobierzMoje, pobierzRejestr, popros, przelaczNaKonto, stanPrzelaczenia,
  szukajOsob, usunAdmin, zakoncz,
  type KontoRodzinneListy, type KontoRodzinneOsoba, type KontoRodzinnePowiazanie, type KontoRodzinneWpis,
} from '@/lib/kontoRodzinne';

function Awatar({ osoba }: { osoba: KontoRodzinneOsoba | null }) {
  const n = nazwaOsoby(osoba);
  const inicjaly = n.split(' ').map(x => x[0]).filter(Boolean).join('').substring(0, 2).toUpperCase();
  return (
    <div className="w-9 h-9 rounded-full overflow-hidden bg-sky-100 border border-sky-200 flex items-center justify-center text-[11px] font-black text-sky-800 shrink-0">
      {osoba?.avatarUrl ? <img src={osoba.avatarUrl} alt="" className="w-full h-full object-cover" /> : inicjaly}
    </div>
  );
}

/** Prośba o dostęp do mojego konta: oświadczenie + „Daj dostęp” / „Odrzuć” (profil i strona główna). */
export function ProsbaDoMnie({ supabase, p, onZmiana }: { supabase: SupabaseClient; p: KontoRodzinnePowiazanie; onZmiana: () => void }) {
  const [oswiadczenie, setOswiadczenie] = useState(false);
  const [trwa, setTrwa] = useState(false);
  const kto = nazwaOsoby(p.osoba);

  const odpowiedzNa = async (akceptuj: boolean) => {
    if (akceptuj && !oswiadczenie) { alert('Aby dać dostęp, zaznacz oświadczenie.'); return; }
    if (!akceptuj && !confirm(`Odrzucić prośbę osoby ${kto}?`)) return;
    setTrwa(true);
    const w = await odpowiedz(supabase, p.id, akceptuj, akceptuj && oswiadczenie);
    setTrwa(false);
    if (!w.ok) { alert(w.powod); onZmiana(); return; }
    alert(akceptuj ? `${kto} ma teraz dostęp do Twojego konta. Możesz go w każdej chwili wycofać w profilu (Konto rodzinne).` : 'Prośba odrzucona.');
    onZmiana();
  };

  return (
    <div data-testid={`kr-prosba-${p.id}`} className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3 space-y-2">
      <div className="flex items-center gap-2">
        <Awatar osoba={p.osoba} />
        <div className="text-xs text-amber-950">
          <b>{kto}</b> prosi o dostęp do Twojego konta.
          <div className="text-[11px] text-amber-800">Odpowiedz do {dataICzasPL(p.wygasa_at)} – potem prośba wygaśnie.</div>
        </div>
      </div>
      <label className="flex items-start gap-2 text-[11px] text-amber-950 cursor-pointer">
        <input type="checkbox" data-testid={`kr-oswiadczenie-${p.id}`} className="mt-0.5" checked={oswiadczenie}
          onChange={e => setOswiadczenie(e.target.checked)} />
        <span>{OSWIADCZENIE_KONTA_RODZINNEGO}</span>
      </label>
      <div className="flex flex-wrap gap-2 justify-end">
        <button type="button" data-testid={`kr-odrzuc-${p.id}`} disabled={trwa} onClick={() => odpowiedzNa(false)}
          className="bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold px-3 py-2 rounded-lg text-[11px] cursor-pointer disabled:opacity-50">
          Odrzuć
        </button>
        <button type="button" data-testid={`kr-akceptuj-${p.id}`} disabled={trwa || !oswiadczenie} onClick={() => odpowiedzNa(true)}
          className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-3 py-2 rounded-lg text-[11px] cursor-pointer disabled:opacity-50">
          Daj dostęp
        </button>
      </div>
    </div>
  );
}

/** „Przełącz na to konto” – po sukcesie aplikacja otwiera się od nowa na koncie tej osoby. */
export function PrzyciskPrzelacz({ supabase, p, testId, duzy }: { supabase: SupabaseClient; p: KontoRodzinnePowiazanie; testId: string; duzy?: boolean }) {
  const [trwa, setTrwa] = useState(false);
  const kto = nazwaOsoby(p.osoba);
  const przelacz = async () => {
    setTrwa(true);
    const w = await przelaczNaKonto(supabase, p.id);
    if (!w.ok) { setTrwa(false); alert(w.powod); return; }
    window.location.href = '/';
  };
  return (
    <button type="button" data-testid={testId} disabled={trwa} onClick={przelacz}
      className={duzy
        ? 'w-full sm:w-auto bg-sky-700 hover:bg-sky-800 text-white font-black px-4 py-2.5 rounded-xl text-xs cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2'
        : 'bg-sky-600 hover:bg-sky-700 text-white font-black px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-50 shrink-0'}>
      {trwa ? 'Przełączanie…' : duzy ? <>🔄 Przełącz na konto: {kto}</> : 'Przełącz na to konto'}
    </button>
  );
}

function Rejestr({ supabase, klientId, wersja }: { supabase: SupabaseClient; klientId?: number; wersja: number }) {
  const [otwarty, setOtwarty] = useState(false);
  const [wpisy, setWpisy] = useState<KontoRodzinneWpis[] | null>(null);

  useEffect(() => {
    if (!otwarty) return;
    let anulowano = false;
    pobierzRejestr(supabase, klientId).then(w => { if (!anulowano) setWpisy(w); });
    return () => { anulowano = true; };
  }, [supabase, klientId, otwarty, wersja]);

  return (
    <details data-testid="kr-rejestr" className="group" onToggle={e => setOtwarty((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer list-none text-[11px] font-bold text-slate-500 hover:text-slate-700">
        📜 Rejestr decyzji i działań <span className="group-open:hidden">▸</span><span className="hidden group-open:inline">▾</span>
      </summary>
      <div className="pt-2 space-y-1">
        {wpisy === null ? (
          <div className="text-[11px] text-slate-400">Ładowanie…</div>
        ) : wpisy.length === 0 ? (
          <div className="text-[11px] text-slate-400">Brak wpisów.</div>
        ) : wpisy.map(w => (
          <div key={w.id} data-testid="kr-rejestr-wpis" data-akcja={w.akcja}
            className={`text-[11px] text-slate-600 border-l-2 pl-2 ${w.akcja === 'w_imieniu' ? 'border-amber-400' : 'border-slate-200'}`}>
            <span className="text-slate-400">{dataICzasPL(w.utworzono_at)}</span> – {w.opis}
          </div>
        ))}
        <div className="text-[10px] text-slate-400 pt-1">Rejestru nie można zmienić ani usunąć. Widzą go obie osoby i administrator.</div>
      </div>
    </details>
  );
}

type Props = {
  supabase: SupabaseClient;
  tryb: 'klubowicz' | 'admin';
  klientId?: number | string | null; // tylko tryb „admin”
};

export default function KontoRodzinne({ supabase, tryb, klientId }: Props) {
  const admin = tryb === 'admin';
  const idKlienta = Number(klientId) || 0;
  const [listy, setListy] = useState<KontoRodzinneListy | null | undefined>(undefined);
  const [wersja, setWersja] = useState(0);
  const [tekst, setTekst] = useState('');
  const [szukane, setSzukane] = useState<{ tekst: string; lista: KontoRodzinneOsoba[] } | null>(null);
  const [trwa, setTrwa] = useState(false);
  const numerSzukania = useRef(0);
  // po przełączeniu na cudze konto ustawienia konta rodzinnego są zablokowane (sprawdza też baza)
  const [przelaczony] = useState(() => !admin && jestPrzelaczony());
  // przełączanie dostępne, gdy baza ma część 2 (nowa strona przed zmianą w bazie – bez przycisku)
  const [przelaczanie, setPrzelaczanie] = useState(false);

  useEffect(() => {
    if (admin || przelaczony) return;
    let anulowano = false;
    stanPrzelaczenia(supabase).then(s => { if (!anulowano) setPrzelaczanie(s.stan === 'brak'); });
    return () => { anulowano = true; };
  }, [supabase, admin, przelaczony]);

  const odswiez = useCallback(() => setWersja(v => v + 1), []);

  useEffect(() => {
    let anulowano = false;
    if ((admin && !idKlienta) || przelaczony) return;
    (admin ? pobierzAdmin(supabase, idKlienta) : pobierzMoje(supabase)).then(l => { if (!anulowano) setListy(l); });
    return () => { anulowano = true; };
  }, [supabase, admin, idKlienta, wersja, przelaczony]);

  useEffect(() => {
    if (admin || przelaczony) return;
    const t = tekst.trim();
    const nr = ++numerSzukania.current;
    if (t.length < 3) return;
    const czas = setTimeout(() => {
      szukajOsob(supabase, t).then(w => { if (nr === numerSzukania.current) setSzukane({ tekst: t, lista: w }); });
    }, 300);
    return () => clearTimeout(czas);
  }, [supabase, admin, tekst, przelaczony]);

  if (przelaczony) {
    return (
      <div data-testid="kr-zablokowane" className="pt-4 border-t border-sky-100 space-y-1 text-xs">
        <div className="font-black text-xs text-slate-500 uppercase tracking-wider">👨‍👩‍👧 Konto rodzinne</div>
        <p className="text-[11px] text-slate-500">
          Jesteś przełączony(-a) na konto innej osoby. Ustawień konta rodzinnego nie można tu zmieniać – wróć na swoje konto (przycisk na górze ekranu).
        </p>
      </div>
    );
  }

  // baza bez konta rodzinnego (nowa strona przed zmianą w bazie) – nic nie pokazujemy
  if (listy === undefined || listy === null) return null;

  const wyniki = szukane && szukane.tekst === tekst.trim() && tekst.trim().length >= 3 ? szukane.lista : null;
  const prosbyDoMnie = listy.moje_konto.filter(p => p.status === 'zaproszenie');
  const dostepDoMnie = listy.moje_konto.filter(p => p.status === 'aktywne');
  const mojeDostepy = listy.zarzadzam.filter(otwarte);

  const zakonczPowiazanie = async (p: KontoRodzinnePowiazanie, pytanie: string, gotowe: string) => {
    if (!confirm(pytanie)) return;
    setTrwa(true);
    const w = admin ? await usunAdmin(supabase, p.id) : await zakoncz(supabase, p.id);
    setTrwa(false);
    if (!w.ok) alert(w.powod); else alert(gotowe);
    odswiez();
  };

  const poprosO = async (o: KontoRodzinneOsoba) => {
    const kto = nazwaOsoby(o);
    if (!confirm(`Poprosić o dostęp do konta osoby ${kto}?\n\nTa osoba zobaczy prośbę u siebie i musi ją zaakceptować w ciągu 7 dni.`)) return;
    setTrwa(true);
    const w = await popros(supabase, o.id);
    setTrwa(false);
    if (!w.ok) { alert(w.powod); return; }
    alert(`Prośba wysłana. ${kto} zobaczy ją w aplikacji (na stronie głównej i w profilu).`);
    setTekst('');
    setSzukane(null);
    odswiez();
  };

  if (admin) {
    const wszystkie = [
      ...listy.moje_konto.map(p => ({ p, opis: `${nazwaOsoby(p.osoba)} → konto tego klienta` })),
      ...listy.zarzadzam.map(p => ({ p, opis: `ten klient → konto ${nazwaOsoby(p.osoba)}` })),
    ];
    return (
      <div data-testid="kr-admin" className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
        <h4 className="font-black text-xs text-slate-700 uppercase tracking-wider">👨‍👩‍👧 Konto rodzinne</h4>
        {wszystkie.length === 0 ? (
          <div className="text-xs text-slate-400">Brak powiązań.</div>
        ) : (
          <div className="space-y-2">
            {wszystkie.map(({ p, opis }) => (
              <div key={p.id} data-testid={`kr-admin-${p.id}`} className="flex items-center justify-between gap-2 text-xs border border-slate-100 rounded-xl px-3 py-2">
                <div>
                  <div className="font-bold text-slate-800">{opis}</div>
                  <div className="text-[11px] text-slate-500">
                    {NAZWA_STATUSU[p.status] || p.status}
                    {p.status === 'zaproszenie' ? ` (do ${dataICzasPL(p.wygasa_at)})` : ''}
                    {p.status === 'aktywne' && p.zaakceptowano_at ? ` od ${dataICzasPL(p.zaakceptowano_at)}` : ''}
                    {!otwarte(p) && p.zakonczono_at ? ` – ${dataICzasPL(p.zakonczono_at)}` : ''}
                  </div>
                </div>
                {otwarte(p) && (
                  <button type="button" data-testid={`kr-admin-usun-${p.id}`} disabled={trwa}
                    onClick={() => zakonczPowiazanie(p, `Usunąć powiązanie: ${opis}?\n\nDostęp zostanie od razu zakończony, a w rejestrze zostanie wpis.`, 'Powiązanie usunięte.')}
                    className="bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 font-bold px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-50 shrink-0">
                    Usuń
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <Rejestr supabase={supabase} klientId={idKlienta} wersja={wersja} />
      </div>
    );
  }

  return (
    <div data-testid="kr-sekcja" className="pt-4 border-t border-sky-100 space-y-3 text-xs">
      <div>
        <div className="font-black text-xs text-slate-500 uppercase tracking-wider">👨‍👩‍👧 Konto rodzinne</div>
        <p className="text-[11px] text-slate-500 mt-1">
          Możesz poprosić o dostęp do konta innej osoby (np. dziecka albo partnera), żeby zarządzać jej kontem. Ta osoba musi się zgodzić i może w każdej chwili wycofać dostęp.
        </p>
      </div>

      {prosbyDoMnie.length > 0 && (
        <div className="space-y-2">
          {prosbyDoMnie.map(p => <ProsbaDoMnie key={p.id} supabase={supabase} p={p} onZmiana={odswiez} />)}
        </div>
      )}

      {dostepDoMnie.length > 0 && (
        <div className="space-y-2">
          <div className="font-bold text-slate-700">Dostęp do Twojego konta mają:</div>
          {dostepDoMnie.map(p => (
            <div key={p.id} data-testid={`kr-dostep-do-mnie-${p.id}`} className="flex items-center justify-between gap-2 border border-slate-200 rounded-xl px-3 py-2">
              <div className="flex items-center gap-2">
                <Awatar osoba={p.osoba} />
                <div>
                  <div className="font-bold text-slate-800">{nazwaOsoby(p.osoba)}</div>
                  {p.zaakceptowano_at && <div className="text-[11px] text-slate-500">od {dataICzasPL(p.zaakceptowano_at)}</div>}
                </div>
              </div>
              <button type="button" data-testid={`kr-wycofaj-${p.id}`} disabled={trwa}
                onClick={() => zakonczPowiazanie(p, `Wycofać dostęp do Twojego konta osobie ${nazwaOsoby(p.osoba)}?`, 'Dostęp wycofany.')}
                className="bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 font-bold px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-50 shrink-0">
                Wycofaj dostęp
              </button>
            </div>
          ))}
        </div>
      )}

      {mojeDostepy.length > 0 && (
        <div className="space-y-2">
          <div className="font-bold text-slate-700">Twój dostęp do kont innych osób:</div>
          {mojeDostepy.map(p => (
            <div key={p.id} data-testid={`kr-zarzadzam-${p.id}`} className="flex items-center justify-between gap-2 border border-slate-200 rounded-xl px-3 py-2">
              <div className="flex items-center gap-2">
                <Awatar osoba={p.osoba} />
                <div>
                  <div className="font-bold text-slate-800">{nazwaOsoby(p.osoba)}</div>
                  <div className="text-[11px] text-slate-500">
                    {p.status === 'aktywne'
                      ? `aktywny dostęp${p.zaakceptowano_at ? ` od ${dataICzasPL(p.zaakceptowano_at)}` : ''}`
                      : `czeka na zgodę (do ${dataICzasPL(p.wygasa_at)})`}
                  </div>
                </div>
              </div>
              {p.status === 'aktywne' ? (
                <div className="flex flex-wrap gap-1.5 justify-end">
                  {przelaczanie && <PrzyciskPrzelacz supabase={supabase} p={p} testId={`kr-przelacz-${p.id}`} />}
                  <button type="button" data-testid={`kr-zrezygnuj-${p.id}`} disabled={trwa}
                    onClick={() => zakonczPowiazanie(p, `Zrezygnować z dostępu do konta osoby ${nazwaOsoby(p.osoba)}?`, 'Zrezygnowano z dostępu.')}
                    className="bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-50 shrink-0">
                    Zrezygnuj
                  </button>
                </div>
              ) : (
                <button type="button" data-testid={`kr-anuluj-${p.id}`} disabled={trwa}
                  onClick={() => zakonczPowiazanie(p, `Anulować prośbę o dostęp do konta osoby ${nazwaOsoby(p.osoba)}?`, 'Prośba anulowana.')}
                  className="bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-50 shrink-0">
                  Anuluj prośbę
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <label className="font-bold text-slate-700 block">Poproś o dostęp do konta innej osoby</label>
        <input type="text" data-testid="kr-szukaj" value={tekst} onChange={e => setTekst(e.target.value)}
          placeholder="Wpisz imię lub nazwisko (min. 3 litery)"
          className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500" />
        {wyniki !== null && (
          wyniki.length === 0 ? (
            <div className="text-[11px] text-slate-400">Nie znaleziono nikogo o takim imieniu lub nazwisku.</div>
          ) : (
            <div className="space-y-1">
              {wyniki.map(o => (
                <div key={o.id} data-testid={`kr-wynik-${o.id}`} className="flex items-center justify-between gap-2 border border-slate-100 rounded-xl px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Awatar osoba={o} />
                    <span className="font-bold text-slate-800">{nazwaOsoby(o)}</span>
                  </div>
                  <button type="button" data-testid={`kr-popros-${o.id}`} disabled={trwa} onClick={() => poprosO(o)}
                    className="bg-sky-600 hover:bg-sky-700 text-white font-black px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-50 shrink-0">
                    Poproś o dostęp
                  </button>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      <Rejestr supabase={supabase} wersja={wersja} />
    </div>
  );
}
