"use client";

// HYROX – łącznik dla trenera AI (Claude): tworzenie, adres do skopiowania, instrukcja, wyłączanie
import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authFetch } from '@/lib/authFetch';

type Status = { aktywny: boolean; utworzono_at?: string; ostatnie_uzycie_at?: string | null };
const czas = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '–');

const INSTRUKCJA_PROJEKTU = 'Zawsze, gdy potrzebujesz moich danych treningowych, regeneracji lub formy, najpierw użyj narzędzia „pobierz_dane_hyrox” z łącznika Forma Marzeń HYROX. Jeśli dane są starsze niż kilka godzin, użyj „odswiez_dane_garmin”, a potem ponownie „pobierz_dane_hyrox”.';

export default function PanelLacznik({ supabase, klientId }: { supabase: SupabaseClient; klientId: number }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [licznik, setLicznik] = useState(0);
  const [adres, setAdres] = useState<string | null>(null);
  const [praca, setPraca] = useState(false);
  const [komunikat, setKomunikat] = useState<string | null>(null);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data } = await supabase.rpc('hyrox_lacznik_status', { p_klient_id: klientId });
      if (!anulowano) setStatus((data as Status) || { aktywny: false });
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId, licznik]);

  const wyslij = async (akcja: 'utworz' | 'wylacz') => {
    if (akcja === 'utworz' && status?.aktywny && !window.confirm('Utworzyć nowy łącznik? Dotychczasowy adres przestanie działać – trzeba będzie wkleić nowy w ustawieniach Claude.')) return;
    if (akcja === 'wylacz' && !window.confirm('Wyłączyć łącznik? Trener AI straci dostęp do danych.')) return;
    setPraca(true); setKomunikat(null);
    try {
      const res = await authFetch('/api/hyrox/lacznik', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ akcja, klient_id: klientId }) });
      const w = await res.json().catch(() => ({ ok: false }));
      if (!w.ok) { setKomunikat(w.blad || 'Nie udało się.'); return; }
      setAdres(akcja === 'utworz' ? w.adres : null);
      setKomunikat(akcja === 'utworz' ? 'Łącznik utworzony – skopiuj adres poniżej (pokazujemy go tylko teraz).' : 'Łącznik wyłączony.');
      setLicznik(n => n + 1);
    } finally { setPraca(false); }
  };

  const kopiuj = async (t: string) => {
    try { await navigator.clipboard.writeText(t); setKomunikat('Skopiowano.'); } catch { setKomunikat('Zaznacz i skopiuj tekst ręcznie.'); }
  };

  if (!status) return null;
  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3 text-xs" data-testid="hyrox-lacznik">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${status.aktywny ? 'bg-emerald-500' : 'bg-slate-300'}`} /> 🤖 Łącznik dla trenera AI (Claude)
        </h3>
        <div className="flex gap-2">
          <button onClick={() => wyslij('utworz')} disabled={praca} data-testid="hyrox-lacznik-utworz"
            className="bg-sky-900 hover:bg-sky-950 text-white font-black px-3 py-1.5 rounded-xl cursor-pointer disabled:opacity-50">
            {status.aktywny ? 'Utwórz nowy adres' : 'Utwórz łącznik'}
          </button>
          {status.aktywny && <button onClick={() => wyslij('wylacz')} disabled={praca} className="text-slate-500 hover:text-rose-700 font-bold px-2 cursor-pointer">Wyłącz</button>}
        </div>
      </div>
      <p className="text-slate-600">
        {status.aktywny
          ? <>Łącznik włączony od {czas(status.utworzono_at)} • ostatnie użycie przez trenera AI: <strong>{czas(status.ostatnie_uzycie_at)}</strong>.</>
          : 'Łącznik pozwala trenerowi AI w Claude samodzielnie pobierać Twoje dane (tylko odczyt + odświeżenie z Garmina).'}
      </p>
      {komunikat && <div className="bg-amber-50 border border-amber-200 text-amber-900 font-bold rounded-xl px-3 py-2">{komunikat}</div>}
      {adres && (
        <div className="space-y-3 bg-sky-50 border border-sky-200 rounded-xl p-3">
          <div className="font-bold text-slate-700">Adres łącznika (traktuj jak hasło – nie publikuj go):</div>
          <div className="flex gap-2 items-center">
            <code className="flex-1 break-all bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-[11px]" data-testid="hyrox-lacznik-adres">{adres}</code>
            <button onClick={() => kopiuj(adres)} className="bg-amber-500 text-slate-950 font-black px-3 py-1.5 rounded-lg cursor-pointer shrink-0">Kopiuj</button>
          </div>
          <ol className="list-decimal pl-5 space-y-1 text-slate-700">
            <li>W Claude (aplikacja albo claude.ai): <strong>Ustawienia → Łączniki (Connectors) → „Dodaj własny łącznik” (Add custom connector)</strong>.</li>
            <li>Nazwa: <strong>Forma Marzeń HYROX</strong>, adres: wklej skopiowany adres, logowanie: <strong>bez logowania</strong> („No sign in”). Zapisz.</li>
            <li>W rozmowie lub projekcie z trenerem włącz ten łącznik i dodaj do instrukcji projektu:</li>
          </ol>
          <div className="flex gap-2 items-start">
            <div className="flex-1 bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-[11px] text-slate-700">{INSTRUKCJA_PROJEKTU}</div>
            <button onClick={() => kopiuj(INSTRUKCJA_PROJEKTU)} className="bg-white border border-slate-300 font-bold px-3 py-1.5 rounded-lg cursor-pointer shrink-0">Kopiuj</button>
          </div>
        </div>
      )}
    </section>
  );
}
