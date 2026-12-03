"use client";

// HYROX – panel połączenia z Fitatu (dziennik posiłków) w oknie zawodnika
import React, { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authFetch } from '@/lib/authFetch';
import type { DzienHyrox } from '@/lib/hyrox';

type Status = {
  polaczono: boolean;
  fitatu_email?: string;
  polaczono_at?: string;
  ostatnie_pobranie_at?: string | null;
  ostatnia_proba_at?: string | null;
  ostatni_blad?: string | null;
};

const czas = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const n = (v: unknown) => (typeof v === 'number' ? String(Math.round(v)) : '–');

export default function PanelFitatu({ supabase, klientId, dni, onPobrano }: {
  supabase: SupabaseClient; klientId: number; dni: DzienHyrox[]; onPobrano: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [email, setEmail] = useState('');
  const [haslo, setHaslo] = useState('');
  const [zgoda, setZgoda] = useState(false);
  const [praca, setPraca] = useState<string | null>(null);
  const [komunikat, setKomunikat] = useState<{ tekst: string; blad: boolean } | null>(null);
  const [licznik, setLicznik] = useState(0);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data, error } = await supabase.rpc('hyrox_fitatu_status', { p_klient_id: klientId });
      if (!anulowano) setStatus(error ? { polaczono: false } : ((data as Status) || { polaczono: false }));
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId, licznik]);

  // 7 ostatnich dni z posiłkami widoczne od razu, starsze – rozwijana lista
  const zPosilkami = useMemo(() => [...dni].filter(d => typeof d.dane?.fitatu_kcal === 'number').sort((a, b) => b.data.localeCompare(a.data)), [dni]);
  const ostatnie = zPosilkami.slice(0, 7);
  const starsze = zPosilkami.slice(7);
  const [pokazStarsze, setPokazStarsze] = useState(false);
  const wiersz = (d: DzienHyrox) => (
    <tr key={d.data}>
      <td className="py-1 pr-3 font-mono">{d.data}</td>
      <td className="py-1 pr-3 font-bold">{n(d.dane.fitatu_kcal)}</td>
      <td className="py-1 pr-3">{n(d.dane.fitatu_bialko_g)}</td>
      <td className="py-1 pr-3">{n(d.dane.fitatu_wegle_g)}</td>
      <td className="py-1 pr-3">{n(d.dane.fitatu_tluszcz_g)}</td>
    </tr>
  );

  const wyslij = async (cialo: Record<string, unknown>, opisPracy: string) => {
    setPraca(opisPracy);
    setKomunikat(null);
    try {
      const res = await authFetch('/api/hyrox/fitatu', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...cialo, klient_id: klientId }),
      });
      const wynik = await res.json().catch(() => ({ ok: false, blad: 'Błąd odpowiedzi serwera.' }));
      if (!wynik.ok) { setKomunikat({ tekst: wynik.blad || 'Nie udało się.', blad: true }); return null; }
      return wynik;
    } catch {
      setKomunikat({ tekst: 'Brak połączenia z serwerem.', blad: true });
      return null;
    } finally {
      setPraca(null);
    }
  };

  const polacz = async (e: React.FormEvent) => {
    e.preventDefault();
    const w = await wyslij({ akcja: 'polacz', email, haslo, zgoda }, 'Łączenie z Fitatu…');
    setHaslo('');
    if (!w) return;
    setKomunikat({ tekst: w.pobrano?.blad ? `Połączono, ale pierwsze pobranie nie udało się: ${w.pobrano.blad}` : `Połączono! Pobrano posiłki z ${w.pobrano?.dni ?? 0} dni (ostatnie 30 dni).`, blad: !!w.pobrano?.blad });
    setLicznik(x => x + 1); onPobrano();
  };

  const pobierzTeraz = async () => {
    const w = await wyslij({ akcja: 'pobierz' }, 'Pobieranie posiłków z Fitatu…');
    setLicznik(x => x + 1);
    if (!w) return;
    setKomunikat({ tekst: `Pobrano posiłki (${w.pobrano?.zakres || 'ostatnie dni'}).`, blad: false });
    onPobrano();
  };

  const rozlacz = async () => {
    if (!window.confirm('Odłączyć konto Fitatu? Pobrane dane zostaną, ale nowe nie będą pobierane.')) return;
    const w = await wyslij({ akcja: 'rozlacz' }, 'Odłączanie…');
    if (w) { setKomunikat({ tekst: 'Odłączono konto Fitatu.', blad: false }); setLicznik(x => x + 1); }
  };

  if (!status) return null;

  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3 text-xs" data-testid="hyrox-fitatu">
      <h3 className="font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full ${status.polaczono ? (status.ostatni_blad ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-slate-300'}`} />
        🥗 Fitatu (posiłki)
      </h3>

      {komunikat && (
        <div className={`rounded-xl px-3 py-2 font-bold border ${komunikat.blad ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}`} data-testid="hyrox-fitatu-komunikat">
          {komunikat.tekst}
        </div>
      )}
      {praca && <div className="text-sky-700 font-bold animate-pulse">{praca}</div>}

      {status.polaczono ? (
        <div className="space-y-2">
          <div className="text-slate-600">
            Połączono: <strong>{status.fitatu_email}</strong> • od {czas(status.polaczono_at)} • ostatnie pobranie: <strong>{czas(status.ostatnie_pobranie_at)}</strong>
            <span className="text-slate-400"> • pobiera się razem z Garminem</span>
          </div>
          {status.ostatni_blad && <div className="text-amber-700 font-bold">⚠️ Ostatnia próba ({czas(status.ostatnia_proba_at)}): {status.ostatni_blad}</div>}
          <div className="flex gap-2 flex-wrap">
            <button onClick={pobierzTeraz} disabled={!!praca} data-testid="hyrox-fitatu-pobierz"
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">↻ Pobierz teraz</button>
            <button onClick={rozlacz} disabled={!!praca} className="text-slate-500 hover:text-rose-700 font-bold px-3 py-2 cursor-pointer">Odłącz</button>
          </div>
          {ostatnie.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px]" data-testid="hyrox-fitatu-dni">
                <thead><tr className="text-[10px] uppercase tracking-wider text-slate-500 text-left"><th className="py-1 pr-3">Dzień</th><th className="py-1 pr-3">kcal</th><th className="py-1 pr-3">Białko (g)</th><th className="py-1 pr-3">Węglowodany (g)</th><th className="py-1 pr-3">Tłuszcz (g)</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {ostatnie.map(wiersz)}
                  {pokazStarsze && starsze.map(wiersz)}
                </tbody>
              </table>
              {starsze.length > 0 && (
                <button onClick={() => setPokazStarsze(p => !p)} data-testid="hyrox-fitatu-starsze"
                  className="mt-2 text-sky-800 font-bold underline cursor-pointer">
                  {pokazStarsze ? 'Zwiń starsze dni' : `Starsze dni (${starsze.length}) ▾`}
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={polacz} className="space-y-2" data-testid="hyrox-fitatu-formularz">
          <p className="text-slate-600">Połącz konto Fitatu, aby zjedzone kalorie, białko, węglowodany i tłuszcz pobierały się automatycznie (razem z danymi z Garmina).
            Hasło jest użyte tylko do zalogowania i <strong>nie jest zapisywane</strong>. Konto założone przez Apple, Google lub Facebook wymaga ustawienia hasła w Fitatu.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="E-mail konta Fitatu" autoComplete="off"
              className="bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2" />
            <input type="password" value={haslo} onChange={e => setHaslo(e.target.value)} placeholder="Hasło Fitatu" autoComplete="off"
              className="bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2" />
          </div>
          <label className="flex items-start gap-2 text-slate-600">
            <input type="checkbox" checked={zgoda} onChange={e => setZgoda(e.target.checked)} className="mt-0.5" data-testid="hyrox-fitatu-zgoda" />
            <span>Zgadzam się na pobieranie i przechowywanie przez klub Forma Marzeń sumy dziennych kalorii i makroskładników z mojego dziennika Fitatu
              w celu przygotowania do zawodów. Dane widzi tylko trener (administrator) i ja. Zgodę mogę wycofać, odłączając konto.</span>
          </label>
          <button type="submit" disabled={!!praca || !email || !haslo || !zgoda} data-testid="hyrox-fitatu-polacz"
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">Połącz z Fitatu</button>
        </form>
      )}
    </section>
  );
}
