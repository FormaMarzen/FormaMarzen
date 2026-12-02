"use client";

// HYROX – panel połączenia z Garmin Connect w oknie zawodnika
import React, { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authFetch } from '@/lib/authFetch';

type Status = {
  polaczono: boolean;
  garmin_email?: string;
  polaczono_at?: string;
  ostatnie_pobranie_at?: string | null;
  ostatnia_proba_at?: string | null;
  ostatni_blad?: string | null;
  zaladowano_od?: string | null;
  harmonogram: 'sobota_20' | 'codziennie_0730_2100';
};

const HARMONOGRAMY = [
  { wartosc: 'sobota_20', opis: 'Raz w tygodniu – sobota 20:00' },
  { wartosc: 'codziennie_0730_2100', opis: 'Codziennie – 7:30 i 21:00' },
];

const czas = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '–');

export default function PanelGarmin({ supabase, klientId, czyAdmin, onPobrano }: {
  supabase: SupabaseClient; klientId: number; czyAdmin: boolean; onPobrano: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [email, setEmail] = useState('');
  const [haslo, setHaslo] = useState('');
  const [zgoda, setZgoda] = useState(false);
  const [kodMfa, setKodMfa] = useState('');
  const [czekaNaKod, setCzekaNaKod] = useState(false);
  const [praca, setPraca] = useState<string | null>(null);
  const [komunikat, setKomunikat] = useState<{ tekst: string; blad: boolean } | null>(null);

  const [licznik, setLicznik] = useState(0);
  const wczytaj = useCallback(async () => { setLicznik(n => n + 1); }, []);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data } = await supabase.rpc('hyrox_garmin_status', { p_klient_id: klientId });
      if (!anulowano) setStatus((data as Status) || { polaczono: false, harmonogram: 'sobota_20' });
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId, licznik]);

  const wyslij = async (cialo: Record<string, unknown>, opisPracy: string) => {
    setPraca(opisPracy);
    setKomunikat(null);
    try {
      const res = await authFetch('/api/hyrox/garmin', {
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
    const w = await wyslij({ akcja: 'polacz', email, haslo, zgoda }, 'Łączenie z Garmin Connect…');
    setHaslo('');
    if (!w) return;
    if (w.mfa) { setCzekaNaKod(true); setKomunikat({ tekst: 'Garmin wysłał kod (SMS lub e-mail). Wpisz go poniżej.', blad: false }); return; }
    setKomunikat({ tekst: w.pobrano?.blad ? `Połączono, ale pierwsze pobranie nie udało się: ${w.pobrano.blad}` : 'Połączono! Pobrano dane z ostatnich dni – reszta z 30 dni dociągnie się automatycznie.', blad: !!w.pobrano?.blad });
    await wczytaj(); onPobrano();
  };

  const potwierdz = async (e: React.FormEvent) => {
    e.preventDefault();
    const w = await wyslij({ akcja: 'mfa', kod: kodMfa }, 'Sprawdzanie kodu…');
    if (!w) return;
    setCzekaNaKod(false); setKodMfa('');
    setKomunikat({ tekst: w.pobrano?.blad ? `Połączono, ale pierwsze pobranie nie udało się: ${w.pobrano.blad}` : 'Połączono! Pobrano dane z ostatnich dni – reszta z 30 dni dociągnie się automatycznie.', blad: !!w.pobrano?.blad });
    await wczytaj(); onPobrano();
  };

  const pobierzTeraz = async () => {
    const w = await wyslij({ akcja: 'pobierz' }, 'Pobieranie danych z Garmina…');
    await wczytaj();
    if (!w) return;
    setKomunikat({ tekst: `Pobrano dane (${w.pobrano?.zakres || 'ostatnie dni'}).`, blad: false });
    onPobrano();
  };

  const rozlacz = async () => {
    if (!window.confirm('Odłączyć konto Garmin? Pobrane dane zostaną, ale nowe nie będą pobierane.')) return;
    const w = await wyslij({ akcja: 'rozlacz' }, 'Odłączanie…');
    if (w) { setKomunikat({ tekst: 'Odłączono konto Garmin.', blad: false }); await wczytaj(); }
  };

  const zmienHarmonogram = async (h: string) => {
    const { error } = await supabase.from('hyrox_zawodnicy').update({ harmonogram: h, updated_at: new Date().toISOString() }).eq('klient_id', klientId);
    if (error) setKomunikat({ tekst: `Nie udało się zmienić harmonogramu: ${error.message}`, blad: true });
    await wczytaj();
  };

  if (!status) return <div className="text-xs text-slate-400 p-4">Sprawdzanie połączenia z Garminem…</div>;

  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3 text-xs" data-testid="hyrox-garmin">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${status.polaczono ? (status.ostatni_blad ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-slate-300'}`} />
          ⌚ Garmin Connect
        </h3>
        <div className="flex items-center gap-2 flex-wrap">
          {czyAdmin ? (
            <label className="flex items-center gap-1.5">
              <span className="font-bold text-slate-500">Pobieranie:</span>
              <select value={status.harmonogram} onChange={e => zmienHarmonogram(e.target.value)} data-testid="hyrox-harmonogram"
                className="bg-sky-50 border border-sky-200 rounded-lg px-2 py-1 font-bold text-sky-900">
                {HARMONOGRAMY.map(h => <option key={h.wartosc} value={h.wartosc}>{h.opis}</option>)}
              </select>
            </label>
          ) : (
            <span className="text-slate-500">Pobieranie: <strong>{HARMONOGRAMY.find(h => h.wartosc === status.harmonogram)?.opis}</strong></span>
          )}
        </div>
      </div>

      {komunikat && (
        <div className={`rounded-xl px-3 py-2 font-bold border ${komunikat.blad ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}`} data-testid="hyrox-garmin-komunikat">
          {komunikat.tekst}
        </div>
      )}
      {praca && <div className="text-sky-700 font-bold animate-pulse">{praca}</div>}

      {status.polaczono ? (
        <div className="space-y-2">
          <div className="text-slate-600">
            Połączono: <strong>{status.garmin_email}</strong> • od {czas(status.polaczono_at)} • ostatnie pobranie: <strong>{czas(status.ostatnie_pobranie_at)}</strong>
            {status.zaladowano_od && <> • dane od {status.zaladowano_od}</>}
          </div>
          {status.ostatni_blad && <div className="text-amber-700 font-bold">⚠️ Ostatnia próba ({czas(status.ostatnia_proba_at)}): {status.ostatni_blad}</div>}
          <div className="flex gap-2 flex-wrap">
            <button onClick={pobierzTeraz} disabled={!!praca} data-testid="hyrox-pobierz-teraz"
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">↻ Pobierz teraz</button>
            <button onClick={rozlacz} disabled={!!praca} className="text-slate-500 hover:text-rose-700 font-bold px-3 py-2 cursor-pointer">Odłącz</button>
          </div>
        </div>
      ) : czekaNaKod ? (
        <form onSubmit={potwierdz} className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <input value={kodMfa} onChange={e => setKodMfa(e.target.value)} placeholder="Kod od Garmina (6 cyfr)" inputMode="numeric" autoComplete="one-time-code"
            className="bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2 font-mono tracking-widest" />
          <button type="submit" disabled={!!praca || !kodMfa.trim()} className="bg-sky-900 text-white font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">Potwierdź kod</button>
          <button type="button" onClick={() => { setCzekaNaKod(false); setKodMfa(''); }} className="text-slate-500 font-bold px-2 cursor-pointer">Anuluj</button>
        </form>
      ) : (
        <form onSubmit={polacz} className="space-y-2" data-testid="hyrox-garmin-formularz">
          <p className="text-slate-600">Połącz konto Garmin Connect, aby dane z zegarka (sen, HRV, tętno, obciążenie, treningi) pobierały się automatycznie.
            Hasło jest użyte tylko do zalogowania i <strong>nie jest zapisywane</strong>.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="E-mail konta Garmin" autoComplete="off"
              className="bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2" />
            <input type="password" value={haslo} onChange={e => setHaslo(e.target.value)} placeholder="Hasło Garmin" autoComplete="off"
              className="bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2" />
          </div>
          <label className="flex items-start gap-2 text-slate-600">
            <input type="checkbox" checked={zgoda} onChange={e => setZgoda(e.target.checked)} className="mt-0.5" data-testid="hyrox-zgoda" />
            <span>Zgadzam się na pobieranie i przechowywanie przez klub Forma Marzeń danych z mojego zegarka (w tym danych o zdrowiu: tętno, HRV, sen)
              w celu przygotowania do zawodów. Dane widzi tylko trener (administrator) i ja. Zgodę mogę wycofać, odłączając konto.</span>
          </label>
          <button type="submit" disabled={!!praca || !email || !haslo || !zgoda}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">Połącz z Garmin Connect</button>
        </form>
      )}
    </section>
  );
}
