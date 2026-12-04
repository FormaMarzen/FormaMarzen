"use client";

// HYROX – panel połączenia ze Stravą w oknie zawodnika (treningi z każdego zegarka: Apple, Polar, Coros, Suunto…).
// Zawodnik loguje się NA STRONIE STRAVY i klika „Zezwól” – hasło do Stravy nie trafia do aplikacji.
import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authFetch } from '@/lib/authFetch';

type Status = {
  polaczono: boolean;
  athlete_nazwa?: string;
  polaczono_at?: string;
  ostatnie_pobranie_at?: string | null;
  ostatnia_proba_at?: string | null;
  ostatni_blad?: string | null;
  uzupelniono?: boolean;
};

const czas = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '–');

// wynik powrotu ze Stravy (adres /hyrox?strava=…&zawodnik=…)
const POWROTY: Record<string, { tekst: string; blad: boolean }> = {
  polaczono: { tekst: 'Połączono ze Stravą! Treningi z ostatnich 30 dni pobierają się – pierwsze już są, resztę aplikacja dociągnie sama w ciągu kilkunastu minut.', blad: false },
  odmowa: { tekst: 'W Stravie nie kliknięto „Zezwól” – konto nie zostało połączone.', blad: true },
  brak_zgody: { tekst: 'W Stravie trzeba zostawić zaznaczoną zgodę na dostęp do treningów (także tych „tylko dla mnie”). Spróbuj ponownie.', blad: true },
  konto_zajete: { tekst: 'To konto Strava jest już połączone z innym zawodnikiem. Zaloguj się w Stravie właściwym kontem.', blad: true },
  zly_stan: { tekst: 'Link do połączenia wygasł albo jest nieprawidłowy – kliknij „Połącz ze Stravą” jeszcze raz.', blad: true },
  brak_uprawnien: { tekst: 'Brak uprawnień do połączenia Stravy dla tego zawodnika.', blad: true },
  blad: { tekst: 'Nie udało się połączyć ze Stravą – spróbuj ponownie za chwilę.', blad: true },
};

function komunikatZAdresu(klientId: number): { tekst: string; blad: boolean } | null {
  if (typeof window === 'undefined') return null;
  const p = new URLSearchParams(window.location.search);
  const wynik = p.get('strava');
  if (!wynik || Number(p.get('zawodnik') || 0) !== klientId) return null;
  return POWROTY[wynik] || POWROTY.blad;
}

export default function PanelStrava({ supabase, klientId, czyAdmin, onPobrano }: {
  supabase: SupabaseClient; klientId: number; czyAdmin: boolean; onPobrano: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [zgoda, setZgoda] = useState(false);
  const [praca, setPraca] = useState<string | null>(null);
  const [komunikat, setKomunikat] = useState<{ tekst: string; blad: boolean } | null>(() => komunikatZAdresu(klientId));
  const [licznik, setLicznik] = useState(0);

  // po powrocie ze Stravy: komunikat pokazany, adres bez parametrów (odświeżenie strony nie pokaże go drugi raz)
  useEffect(() => {
    if (typeof window === 'undefined' || !new URLSearchParams(window.location.search).get('strava')) return;
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  useEffect(() => {
    let anulowano = false;
    supabase.rpc('hyrox_strava_status', { p_klient_id: klientId }).then(({ data, error }) => {
      // błąd = baza jeszcze bez połączenia ze Stravą – panel ukryty
      if (!anulowano) setStatus(error ? null : ((data as Status) || { polaczono: false }));
    });
    return () => { anulowano = true; };
  }, [supabase, klientId, licznik]);

  const wyslij = async (cialo: Record<string, unknown>, opisPracy: string) => {
    setPraca(opisPracy);
    setKomunikat(null);
    try {
      const res = await authFetch('/api/hyrox/strava', {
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

  const polacz = async () => {
    const w = await wyslij({ akcja: 'adres', zgoda }, 'Otwieram Stravę…');
    if (w?.adres) window.location.assign(w.adres);
  };

  const pobierzTeraz = async () => {
    const w = await wyslij({ akcja: 'pobierz' }, 'Pobieranie treningów ze Stravy…');
    setLicznik(x => x + 1);
    if (!w) return;
    const p = w.pobrano || {};
    setKomunikat({
      tekst: `Pobrano treningi ze Stravy (${p.zakres || 'ostatnie dni'}): ${p.treningi ?? 0}, w tym nowe ze szczegółami: ${p.nowe ?? 0}`
        + `${p.pominieteGarmin ? `, pominięte (są już z Garmina): ${p.pominieteGarmin}` : ''}.${p.dokonczono === false ? ' Resztę aplikacja dociągnie sama.' : ''}`,
      blad: false,
    });
    onPobrano();
  };

  const rozlacz = async () => {
    if (!window.confirm('Odłączyć konto Strava? Pobrane treningi zostaną, ale nowe nie będą pobierane.')) return;
    const w = await wyslij({ akcja: 'rozlacz' }, 'Odłączanie…');
    if (w) { setKomunikat({ tekst: 'Odłączono konto Strava.', blad: false }); setLicznik(x => x + 1); }
  };

  if (!status) return null;

  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3 text-xs" data-testid="hyrox-strava">
      <h3 className="font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full ${status.polaczono ? (status.ostatni_blad ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-slate-300'}`} />
        🟠 Strava (treningi)
      </h3>

      {komunikat && (
        <div className={`rounded-xl px-3 py-2 font-bold border ${komunikat.blad ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}`} data-testid="hyrox-strava-komunikat">
          {komunikat.tekst}
        </div>
      )}
      {praca && <div className="text-sky-700 font-bold animate-pulse">{praca}</div>}

      {status.polaczono ? (
        <div className="space-y-2" data-testid="hyrox-strava-polaczono">
          <div className="text-slate-600">
            Połączono: <strong>{status.athlete_nazwa}</strong> • od {czas(status.polaczono_at)} • ostatnie pobranie: <strong>{czas(status.ostatnie_pobranie_at)}</strong>
            <span className="text-slate-400"> • pobiera się w tych samych godzinach co Garmin</span>
          </div>
          {!status.uzupelniono && !status.ostatni_blad && <div className="text-sky-700">Pierwsze pobranie (30 dni) jeszcze trwa – aplikacja dociąga resztę sama co kwadrans.</div>}
          {status.ostatni_blad && <div className="text-amber-700 font-bold">⚠️ Ostatnia próba ({czas(status.ostatnia_proba_at)}): {status.ostatni_blad}</div>}
          <div className="flex gap-2 flex-wrap">
            <button onClick={pobierzTeraz} disabled={!!praca} data-testid="hyrox-strava-pobierz"
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">↻ Pobierz teraz</button>
            <button onClick={rozlacz} disabled={!!praca} data-testid="hyrox-strava-rozlacz" className="text-slate-500 hover:text-rose-700 font-bold px-3 py-2 cursor-pointer">Odłącz</button>
          </div>
          <p className="text-[10px] text-slate-400">Treningi ze Stravy są w tabeli aktywności z dopiskiem „Strava”. Te, które przyszły już z Garmina, nie dublują się. Dane: Strava.</p>
        </div>
      ) : (
        <div className="space-y-2" data-testid="hyrox-strava-formularz">
          <p className="text-slate-600">Połącz konto Strava, aby treningi z zegarka (Apple Watch, Polar, Coros, Suunto i inne) pobierały się automatycznie: rodzaj, czas, dystans, tempo, tętno, okrążenia i czas w strefach.
            Logujesz się <strong>na stronie Stravy</strong> – hasło do Stravy nie trafia do aplikacji klubu.</p>
          {czyAdmin && (
            <p className="text-amber-700 font-bold" data-testid="hyrox-strava-uwaga-admin">Najlepiej, aby zawodnik połączył konto sam, u siebie w zakładce HYROX.
              Jeśli łączysz za niego, w tej przeglądarce musisz być zalogowany w Stravie jego kontem.</p>
          )}
          <label className="flex items-start gap-2 text-slate-600">
            <input type="checkbox" checked={zgoda} onChange={e => setZgoda(e.target.checked)} className="mt-0.5" data-testid="hyrox-strava-zgoda" />
            <span>Zgadzam się na pobieranie i przechowywanie przez klub Forma Marzeń moich treningów ze Stravy (w tym tętna) w celu przygotowania do zawodów.
              Dane widzi tylko trener (administrator) i ja; trener może korzystać z nich także z pomocą asystenta AI. Zgodę mogę wycofać, odłączając konto.</span>
          </label>
          <button onClick={polacz} disabled={!!praca || !zgoda} data-testid="hyrox-strava-polacz"
            className="bg-[#FC4C02] hover:bg-[#e24402] text-white font-black px-4 py-2 rounded-xl cursor-pointer disabled:opacity-50">Połącz ze Stravą</button>
        </div>
      )}
    </section>
  );
}
