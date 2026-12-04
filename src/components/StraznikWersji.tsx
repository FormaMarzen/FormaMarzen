"use client";

// Ochrona przed starą wersją aplikacji: telefon potrafi trzymać otwartą aplikację całymi dniami bez przeładowania
// i wtedy działa stary kod (04.12.2026 stara wersja wypisała uczestników Tabaty). Po nowym wdrożeniu:
//  – gdy ktoś wraca do aplikacji (karta/aplikacja znów widoczna) – od razu przeładowanie,
//  – gdy aplikacja jest otwarta na ekranie – pasek „Jest nowa wersja – odśwież” (bez przerywania tego, co ktoś robi).
// Jedno przeładowanie na wersję (sessionStorage) – bez ryzyka pętli.
import { useEffect, useRef, useState } from 'react';

const MOJA = process.env.WERSJA_APLIKACJI || 'lokalna';
const CO_ILE_MS = 10 * 60 * 1000;

async function wersjaSerwera(): Promise<string | null> {
  try {
    const r = await fetch('/api/wersja', { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return typeof j?.wersja === 'string' ? j.wersja : null;
  } catch {
    return null;
  }
}

function przeladuj(wersja: string): boolean {
  try {
    if (sessionStorage.getItem('fm_przeladowano_dla') === wersja) return false;
    sessionStorage.setItem('fm_przeladowano_dla', wersja);
  } catch {
    // bez sessionStorage – przeładowujemy raz (po przeładowaniu wersje będą równe)
  }
  window.location.reload();
  return true;
}

export default function StraznikWersji() {
  const [nowa, setNowa] = useState<string | null>(null);
  const sprawdzam = useRef(false);

  useEffect(() => {
    if (MOJA === 'lokalna') return;
    const sprawdz = async (przyPowrocie: boolean) => {
      if (sprawdzam.current) return;
      sprawdzam.current = true;
      const w = await wersjaSerwera();
      sprawdzam.current = false;
      if (!w || w === 'lokalna' || w === MOJA) return;
      if (przyPowrocie && przeladuj(w)) return;
      setNowa(w);
    };
    const naWidocznosc = () => { if (document.visibilityState === 'visible') void sprawdz(true); };
    document.addEventListener('visibilitychange', naWidocznosc);
    window.addEventListener('pageshow', naWidocznosc);
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void sprawdz(false); }, CO_ILE_MS);
    return () => {
      document.removeEventListener('visibilitychange', naWidocznosc);
      window.removeEventListener('pageshow', naWidocznosc);
      window.clearInterval(t);
    };
  }, []);

  if (!nowa) return null;
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] max-w-[calc(100vw-32px)]" data-testid="nowa-wersja">
      <button
        onClick={() => { try { sessionStorage.setItem('fm_przeladowano_dla', nowa); } catch { /* brak */ } window.location.reload(); }}
        className="flex items-center gap-2 bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-full shadow-lg cursor-pointer hover:bg-slate-800"
      >
        <span aria-hidden="true">🔄</span> Jest nowa wersja aplikacji – dotknij, aby odświeżyć
      </button>
    </div>
  );
}
