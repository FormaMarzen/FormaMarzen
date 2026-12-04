"use client";

// HYROX – Apple Watch przez Skrót na iPhonie (aplikacja Skróty czyta aplikację Zdrowie i wysyła dane do klubu).
// Bezpłatne: bez Stravy i bez dodatkowych aplikacji. Każdy zawodnik ma własny klucz (widać go raz, przy tworzeniu).
// Na razie testowo: administrator włącza Skrót wybranemu zawodnikowi; zawodnik widzi panel dopiero po włączeniu.
import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Przeslanie = { at: string; podsumowanie: Record<string, unknown> | null; surowe: string | null };
type Status = {
  aktywny: boolean;
  utworzono_at?: string;
  ostatnie_dane_at?: string | null;
  ostatnie_podsumowanie?: Record<string, unknown> | null;
  przeslania?: Przeslanie[] | null;
};

const czas = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const LINK_SKROTU = process.env.NEXT_PUBLIC_SKROT_APPLE_LINK || '';

export default function PanelSkrot({ supabase, klientId, czyAdmin, onZapisano }: {
  supabase: SupabaseClient; klientId: number; czyAdmin: boolean; onZapisano?: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [klucz, setKlucz] = useState<string | null>(null);
  const [skopiowano, setSkopiowano] = useState(false);
  const [praca, setPraca] = useState(false);
  const [blad, setBlad] = useState<string | null>(null);
  const [licznik, setLicznik] = useState(0);

  useEffect(() => {
    let anulowano = false;
    supabase.rpc('hyrox_skrot_status', { p_klient_id: klientId }).then(({ data, error }) => {
      // błąd = baza jeszcze bez Skrótu – panel ukryty
      if (!anulowano) setStatus(error ? null : ((data as Status) || null));
    });
    return () => { anulowano = true; };
  }, [supabase, klientId, licznik]);

  const utworz = async () => {
    if (status?.aktywny && !window.confirm('Utworzyć nowy klucz? Stary przestanie działać – trzeba będzie wkleić nowy do Skrótu na iPhonie.')) return;
    setPraca(true); setBlad(null); setSkopiowano(false);
    const { data, error } = await supabase.rpc('hyrox_skrot_utworz', { p_klient_id: klientId });
    setPraca(false);
    if (error || typeof data !== 'string') { setBlad('Nie udało się utworzyć klucza.'); return; }
    setKlucz(data);
    setStatus(s => ({ ...(s || {}), aktywny: true, utworzono_at: new Date().toISOString() }));
    setLicznik(x => x + 1);
  };

  const wylacz = async () => {
    if (!window.confirm('Wyłączyć Skrót? Telefon przestanie wysyłać dane (zapisane dane zostaną).')) return;
    setPraca(true); setBlad(null);
    const { error } = await supabase.rpc('hyrox_skrot_wylacz', { p_klient_id: klientId });
    setPraca(false);
    if (error) { setBlad('Nie udało się wyłączyć.'); return; }
    setKlucz(null);
    setLicznik(x => x + 1);
    onZapisano?.();
  };

  const kopiuj = async () => {
    if (!klucz) return;
    try { await navigator.clipboard.writeText(klucz); setSkopiowano(true); } catch { setSkopiowano(false); }
  };

  if (!status || (!status.aktywny && !czyAdmin)) return null;
  const pods = (status.ostatnie_podsumowanie || {}) as Record<string, unknown>;
  const adres = typeof window !== 'undefined' ? `${window.location.origin}/api/hyrox/skrot/dane` : '/api/hyrox/skrot/dane';

  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3 text-xs" data-testid="hyrox-skrot">
      <h3 className="font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full ${status.aktywny ? (status.ostatnie_dane_at ? 'bg-emerald-500' : 'bg-amber-500') : 'bg-slate-300'}`} />
        ⌚ Apple Watch – Skrót na iPhonie <span className="text-[9px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">test</span>
      </h3>

      {blad && <div className="rounded-xl px-3 py-2 font-bold border bg-rose-50 text-rose-800 border-rose-200">{blad}</div>}

      {klucz && (
        <div className="rounded-xl p-3 bg-emerald-50 border border-emerald-200 space-y-2" data-testid="hyrox-skrot-nowy-klucz">
          <div className="font-bold text-emerald-900">Klucz do Skrótu – widać go tylko teraz. Skopiuj i wklej do Skrótu na iPhonie zawodnika:</div>
          <code className="block break-all bg-white border border-emerald-200 rounded-lg px-2 py-1.5 text-[11px] text-slate-800 select-all" data-testid="hyrox-skrot-klucz">{klucz}</code>
          <button onClick={kopiuj} data-testid="hyrox-skrot-kopiuj" className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-3 py-1.5 rounded-lg cursor-pointer">
            {skopiowano ? '✓ Skopiowano' : 'Kopiuj klucz'}
          </button>
        </div>
      )}

      {status.aktywny ? (
        <div className="space-y-2" data-testid="hyrox-skrot-aktywny">
          <div className="text-slate-600">
            Włączony od {czas(status.utworzono_at)} • ostatnie dane z telefonu: <strong data-testid="hyrox-skrot-ostatnie">{czas(status.ostatnie_dane_at)}</strong>
            {status.ostatnie_dane_at && pods.dni != null && <span className="text-slate-400"> • dni: {String(pods.dni)}{pods.od ? ` (${String(pods.od)} – ${String(pods.do)})` : ''}</span>}
          </div>
          {!status.ostatnie_dane_at && <div className="text-amber-700 font-bold">Telefon jeszcze nic nie wysłał – uruchom Skrót raz ręcznie na iPhonie.</div>}
          <ol className="list-decimal pl-4 text-slate-600 space-y-0.5">
            <li>{LINK_SKROTU ? <>Na iPhonie otwórz <a href={LINK_SKROTU} target="_blank" rel="noreferrer" className="text-sky-700 underline font-bold" data-testid="hyrox-skrot-link">Skrót „Forma Marzeń – Zdrowie”</a> i kliknij „Dodaj skrót”.</> : <>Dodaj na iPhonie Skrót „Forma Marzeń – Zdrowie” (link wysyła trener).</>} Przy dodawaniu wklej swój klucz.</li>
            <li>Uruchom Skrót raz ręcznie i zezwól na dostęp do danych w aplikacji Zdrowie.</li>
            <li>Skróty → Automatyzacja → „Aplikacja” → wybierz aplikację, którą otwierasz codziennie → „Jest otwarta” → „Uruchom natychmiast” → Skrót „Forma Marzeń – Zdrowie”.</li>
          </ol>
          <div className="flex gap-2 flex-wrap">
            <button onClick={utworz} disabled={praca} data-testid="hyrox-skrot-utworz"
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-black px-3 py-2 rounded-xl cursor-pointer disabled:opacity-50">Nowy klucz</button>
            <button onClick={wylacz} disabled={praca} data-testid="hyrox-skrot-wylacz" className="text-slate-500 hover:text-rose-700 font-bold px-3 py-2 cursor-pointer">Wyłącz</button>
          </div>
          <p className="text-[10px] text-slate-400">Z telefonu przychodzą: tętno spoczynkowe, HRV (Apple mierzy SDNN – inaczej niż Garmin), sen z fazami, kroki, kalorie i VO2max – z ostatnich 7 dni, przy każdym uruchomieniu Skrótu.</p>
          {czyAdmin && !!status.przeslania?.length && (
            <details className="text-[10px] text-slate-500" data-testid="hyrox-skrot-diagnostyka">
              <summary className="cursor-pointer font-bold">Ostatnie przesłania z telefonu (diagnostyka)</summary>
              <div className="space-y-2 mt-2">
                {status.przeslania.map((p, i) => (
                  <div key={i} className="border border-slate-200 rounded-lg p-2 space-y-1">
                    <div className="font-bold">{czas(p.at)}</div>
                    <pre className="whitespace-pre-wrap break-all">{JSON.stringify(p.podsumowanie)}</pre>
                    {p.surowe && <pre className="whitespace-pre-wrap break-all max-h-40 overflow-auto bg-slate-50 p-1 rounded">{p.surowe}</pre>}
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      ) : (
        <div className="space-y-2" data-testid="hyrox-skrot-wylaczony">
          <p className="text-slate-600">Dla zawodników z Apple Watch: Skrót na iPhonie wysyła z aplikacji Zdrowie tętno spoczynkowe, HRV, sen, kroki, kalorie i VO2max.
            Bezpłatnie, bez Stravy. Po włączeniu pojawi się klucz do wklejenia w Skrócie – zawodnik zobaczy ten panel u siebie.</p>
          <p className="text-[10px] text-slate-400">Adres dla Skrótu: <code>{adres}</code></p>
          <button onClick={utworz} disabled={praca} data-testid="hyrox-skrot-utworz"
            className="bg-sky-700 hover:bg-sky-800 text-white font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">Włącz i utwórz klucz</button>
        </div>
      )}
    </section>
  );
}
