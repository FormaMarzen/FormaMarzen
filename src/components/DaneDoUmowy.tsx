"use client";

// „Dane do umowy”: PESEL, numer dowodu osobistego, adres zamieszkania (ulica i numer, kod pocztowy, miejscowość).
// Kod pocztowy i miejscowość są obowiązkowe od 10.12.2026 – gdy ich brakuje, klubowicz widzi od razu formularz do uzupełnienia.
// Klubowicz wpisuje swoje (w „Mój profil”), administrator widzi je w profilu klienta,
// może je poprawić i potwierdza w klubie: „Dane sprawdzone z dowodem”.
// Widzi je tylko sam klubowicz i administrator. Zapis i sprawdzenie – w bazie (dane_do_umowy_zapisz).

import React, { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  adresPelny,
  bladDanychDoUmowy,
  dataICzas,
  daneKompletne,
  oczyscAdres,
  oczyscDowod,
  oczyscKod,
  oczyscPesel,
  peselDataUrodzenia,
  peselZgodnyZUrodzinami,
  type DaneDoUmowy as Dane,
} from '@/lib/daneDoUmowy';

type Props = {
  supabase: SupabaseClient;
  klientId: number | string | null | undefined;
  urodziny?: string | null;
  tryb: 'klubowicz' | 'admin';
  /** Wywoływane po wczytaniu i po każdej zmianie danych (np. okno podpisu umowy odświeża podgląd). */
  onZmiana?: (dane: Dane | null) => void;
};

const pole = 'w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500';

export default function DaneDoUmowy({ supabase, klientId, urodziny, tryb, onZmiana }: Props) {
  const id = Number(klientId);
  const [dane, setDaneStan] = useState<Dane | null>(null);
  const onZmianaRef = useRef(onZmiana);
  useEffect(() => { onZmianaRef.current = onZmiana; }, [onZmiana]);
  const setDane = (d: Dane | null) => { setDaneStan(d); onZmianaRef.current?.(d); };
  const [wczytane, setWczytane] = useState(false);
  const [edycja, setEdycja] = useState(false);
  const [pesel, setPesel] = useState('');
  const [dowod, setDowod] = useState('');
  const [adres, setAdres] = useState('');
  const [kod, setKod] = useState('');
  const [miejscowosc, setMiejscowosc] = useState('');
  const [blad, setBlad] = useState('');
  const [info, setInfo] = useState('');
  const [praca, setPraca] = useState(false);

  useEffect(() => {
    let aktywne = true;
    if (!id) return;
    (async () => {
      const { data } = await supabase.from('dane_do_umowy').select('*').eq('klient_id', id).maybeSingle();
      if (!aktywne) return;
      const d = (data as Dane) || null;
      setDane(d);
      if (d && !daneKompletne(d)) {
        // brak kodu pocztowego lub miejscowości (dane sprzed 10.12.2026) – formularz z tym, co już jest
        setPesel(d.pesel || '');
        setDowod(d.nr_dowodu || '');
        setAdres(d.adres || '');
        setKod(d.kod_pocztowy || '');
        setMiejscowosc(d.miejscowosc || '');
      }
      setWczytane(true);
    })();
    return () => { aktywne = false; };
  }, [supabase, id]);

  const otworzEdycje = () => {
    setPesel(dane?.pesel || '');
    setDowod(dane?.nr_dowodu || '');
    setAdres(dane?.adres || '');
    setKod(dane?.kod_pocztowy || '');
    setMiejscowosc(dane?.miejscowosc || '');
    setBlad('');
    setInfo('');
    setEdycja(true);
  };

  const zapisz = async () => {
    setInfo('');
    const problem = bladDanychDoUmowy(pesel, dowod, adres, urodziny, kod, miejscowosc);
    if (problem) { setBlad(problem); return; }
    setBlad('');
    setPraca(true);
    const { data, error } = await supabase.rpc('dane_do_umowy_zapisz', {
      p_klient_id: id,
      p_pesel: oczyscPesel(pesel),
      p_nr_dowodu: oczyscDowod(dowod),
      p_adres: oczyscAdres(adres),
      p_kod_pocztowy: oczyscKod(kod),
      p_miejscowosc: oczyscAdres(miejscowosc),
    });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się zapisać danych.'); return; }
    setDane(data as Dane);
    setEdycja(false);
    setInfo('Dane zapisane.');
  };

  const potwierdz = async (tak: boolean) => {
    setPraca(true);
    const { data, error } = await supabase.rpc('dane_do_umowy_potwierdz', { p_klient_id: id, p_potwierdzone: tak });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się zapisać potwierdzenia.'); return; }
    setBlad('');
    setDane(data as Dane);
  };

  const usun = async () => {
    if (!window.confirm('Usunąć dane do umowy tego klubowicza (PESEL, dowód, adres)?')) return;
    setPraca(true);
    const { error } = await supabase.rpc('dane_do_umowy_usun', { p_klient_id: id });
    setPraca(false);
    if (error) { setBlad(error.message || 'Nie udało się usunąć danych.'); return; }
    setBlad('');
    setDane(null);
    setInfo('Dane usunięte.');
  };

  if (!id) return null;

  const kompletne = daneKompletne(dane);
  const zgodnosc = dane ? peselZgodnyZUrodzinami(dane.pesel, urodziny) : null;
  const zPesel = dane ? peselDataUrodzenia(dane.pesel) : null;

  const status = !dane ? (
    <span data-testid="dane-umowy-status" data-stan="brak" className="text-[11px] font-bold text-slate-500">
      {tryb === 'admin' ? 'Brak danych do umowy' : 'Nie wpisano jeszcze danych'}
    </span>
  ) : dane.sprawdzone_at ? (
    <span data-testid="dane-umowy-status" data-stan="sprawdzone" className="text-[11px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1">
      ✅ Sprawdzone z dowodem {dataICzas(dane.sprawdzone_at)}
    </span>
  ) : (
    <span data-testid="dane-umowy-status" data-stan="niesprawdzone" className="text-[11px] font-black text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
      ⚠️ {tryb === 'admin' ? 'Dane niesprawdzone z dowodem' : 'Czeka na sprawdzenie w klubie'}
    </span>
  );

  const formularz = (
    <div className="space-y-3">
      <div className="space-y-1">
        <label className="font-bold text-slate-700 block">PESEL</label>
        <input data-testid="dane-umowy-pesel" inputMode="numeric" maxLength={13} value={pesel}
          onChange={e => setPesel(e.target.value)} className={pole} placeholder="11 cyfr" autoComplete="off" />
      </div>
      <div className="space-y-1">
        <label className="font-bold text-slate-700 block">Numer dowodu osobistego</label>
        <input data-testid="dane-umowy-dowod" maxLength={12} value={dowod}
          onChange={e => setDowod(e.target.value.toUpperCase())} className={pole} placeholder="np. ABC123456" autoComplete="off" />
      </div>
      <div className="space-y-1">
        <label className="font-bold text-slate-700 block">Adres zamieszkania – ulica i numer</label>
        <input data-testid="dane-umowy-adres" maxLength={200} value={adres}
          onChange={e => setAdres(e.target.value)} className={pole} placeholder="np. ul. Grunwaldzka 88/4" autoComplete="address-line1" />
      </div>
      <div className="grid grid-cols-[7.5rem_1fr] gap-2">
        <div className="space-y-1">
          <label className="font-bold text-slate-700 block">Kod pocztowy</label>
          <input data-testid="dane-umowy-kod" inputMode="numeric" maxLength={7} value={kod}
            onChange={e => setKod(e.target.value)} className={pole} placeholder="00-000" autoComplete="postal-code" />
        </div>
        <div className="space-y-1">
          <label className="font-bold text-slate-700 block">Miejscowość</label>
          <input data-testid="dane-umowy-miejscowosc" maxLength={80} value={miejscowosc}
            onChange={e => setMiejscowosc(e.target.value)} className={pole} placeholder="np. Świnoujście" autoComplete="address-level2" />
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        {dane && kompletne && (
          <button type="button" onClick={() => { setEdycja(false); setBlad(''); }}
            className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl cursor-pointer">Anuluj</button>
        )}
        <button type="button" data-testid="dane-umowy-zapisz" disabled={praca} onClick={zapisz}
          className="bg-sky-800 hover:bg-sky-900 disabled:opacity-60 text-white font-black px-4 py-2 rounded-xl cursor-pointer uppercase tracking-wider">
          {praca ? 'Zapisywanie…' : 'Zapisz dane do umowy'}
        </button>
      </div>
    </div>
  );

  return (
    <div data-testid="dane-umowy" className="space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="font-black text-xs text-slate-500 uppercase tracking-wider">🪪 Dane do umowy</h4>
        {wczytane && status}
      </div>

      {tryb === 'klubowicz' && (
        <p className="text-[11px] text-slate-500 leading-snug">
          Potrzebne do zawarcia umowy 12M. Widzisz je tylko Ty i klub (administrator).
          {dane && !dane.sprawdzone_at ? ' Przy najbliższej wizycie pokaż w klubie dowód osobisty – potwierdzimy dane.' : ''}
          {' '}Zmiana danych wymaga ponownego sprawdzenia z dowodem.
        </p>
      )}

      {!wczytane ? (
        <div className="text-slate-400 italic">Wczytywanie…</div>
      ) : edycja || !dane || (tryb === 'klubowicz' && !kompletne) ? (
        tryb === 'admin' && !edycja ? (
          <button type="button" data-testid="dane-umowy-edytuj" onClick={otworzEdycje}
            className="bg-white hover:bg-sky-50 text-sky-900 border border-sky-300 font-bold px-3 py-1.5 rounded-xl cursor-pointer">
            + Wpisz dane do umowy
          </button>
        ) : (
          <>
            {dane && !kompletne && (
              <p data-testid="dane-umowy-uzupelnij" className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                ⚠️ Uzupełnij kod pocztowy i miejscowość – bez pełnego adresu nie można zawrzeć umowy.
              </p>
            )}
            {formularz}
          </>
        )
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1.5">
          <div className="flex justify-between gap-2"><span className="text-slate-500">PESEL</span><span data-testid="dane-umowy-pesel-wartosc" className="font-mono font-bold text-slate-900">{dane.pesel}</span></div>
          <div className="flex justify-between gap-2"><span className="text-slate-500">Dowód osobisty</span><span data-testid="dane-umowy-dowod-wartosc" className="font-mono font-bold text-slate-900">{dane.nr_dowodu}</span></div>
          <div className="flex justify-between gap-2"><span className="text-slate-500">Adres</span><span data-testid="dane-umowy-adres-wartosc" className="font-bold text-slate-900 text-right">{adresPelny(dane)}</span></div>
          {!kompletne && (
            <div data-testid="dane-umowy-brak-miejscowosci" className="text-[11px] font-bold text-amber-800">⚠️ Brak kodu pocztowego lub miejscowości – klubowicz uzupełni je przy następnej umowie (albo wpisz je przyciskiem „Zmień”).</div>
          )}
          {tryb === 'admin' && (
            <div data-testid="dane-umowy-zgodnosc" className={`text-[11px] font-bold ${zgodnosc === false ? 'text-rose-700' : 'text-slate-500'}`}>
              {zgodnosc === true && '✓ PESEL zgodny z datą urodzenia w profilu'}
              {zgodnosc === false && `⚠️ PESEL (${zPesel}) nie zgadza się z datą urodzenia w profilu (${String(urodziny).slice(0, 10)})`}
              {zgodnosc === null && `Brak daty urodzenia w profilu (z PESEL: ${zPesel})`}
            </div>
          )}
          {tryb === 'admin' && dane.sprawdzone_przez && dane.sprawdzone_at && (
            <div className="text-[10px] text-slate-400">Sprawdził: {dane.sprawdzone_przez}</div>
          )}
          <div className="text-[10px] text-slate-400">Ostatnia zmiana: {dataICzas(dane.zmieniono_at)}{dane.zmienil ? ` (${dane.zmienil})` : ''}</div>
          <div className="flex flex-wrap gap-2 justify-end pt-1">
            <button type="button" data-testid="dane-umowy-edytuj" onClick={otworzEdycje}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-3 py-1.5 rounded-xl cursor-pointer">Zmień</button>
            {tryb === 'admin' && (
              <button type="button" data-testid="dane-umowy-usun" disabled={praca} onClick={usun}
                className="bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold px-3 py-1.5 rounded-xl cursor-pointer">
                Usuń
              </button>
            )}
            {tryb === 'admin' && !dane.sprawdzone_at && (
              <button type="button" data-testid="dane-umowy-potwierdz" disabled={praca} onClick={() => potwierdz(true)}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black px-3 py-1.5 rounded-xl cursor-pointer">
                ✅ Dane sprawdzone z dowodem
              </button>
            )}
            {tryb === 'admin' && dane.sprawdzone_at && (
              <button type="button" data-testid="dane-umowy-cofnij" disabled={praca} onClick={() => potwierdz(false)}
                className="bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold px-3 py-1.5 rounded-xl cursor-pointer">
                Cofnij potwierdzenie
              </button>
            )}
          </div>
        </div>
      )}

      {blad && <div data-testid="dane-umowy-blad" className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{blad}</div>}
      {info && !blad && <div data-testid="dane-umowy-info" className="text-[11px] font-bold text-emerald-700">{info}</div>}
    </div>
  );
}
