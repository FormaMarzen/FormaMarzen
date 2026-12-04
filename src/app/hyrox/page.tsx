"use client";

// ZAKŁADKA HYROX
// Administrator: wyszukiwarka klubowiczów, lista zawodników z dostępem, nadawanie dostępu, okno zawodnika.
// Klubowicz / trener: własne okno – tylko jeśli administrator nadał mu dostęp.

import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../raporty/klienci/supabase';
import { isAdminEmail, exactEmailPattern } from '@/lib/admin';
import OknoZawodnika from '@/components/hyrox/OknoZawodnika';

type Osoba = { id: number; imie: string; nazwisko: string; email: string | null; telefon: string | null; avatarUrl: string | null };

const naOsobe = (k: Record<string, unknown>): Osoba => ({
  id: Number(k.id),
  imie: String(k['Imię'] || ''),
  nazwisko: String(k['Nazwisko'] || ''),
  email: (k['E-mail'] as string) || null,
  telefon: (k['Numer tel.'] as string) || null,
  avatarUrl: (k.avatarUrl as string) || null,
});

const KOLUMNY_ADMIN = 'id, "Imię", "Nazwisko", "E-mail", "Numer tel.", "avatarUrl"';

export default function HyroxPage() {
  const [ladowanie, setLadowanie] = useState(true);
  const [czyAdmin, setCzyAdmin] = useState(false);
  const [ja, setJa] = useState<Osoba | null>(null);
  const [mamDostep, setMamDostep] = useState(false);
  const [zawodnicy, setZawodnicy] = useState<Osoba[]>([]);
  const [noweOd, setNoweOd] = useState<Set<number>>(new Set());
  const [szukaj, setSzukaj] = useState('');
  const [wyniki, setWyniki] = useState<Osoba[]>([]);
  const [wybrany, setWybrany] = useState<Osoba | null>(null);
  const [zmienianie, setZmienianie] = useState(false);

  const wczytajZawodnikow = async () => {
    const { data: z } = await supabase.from('hyrox_zawodnicy').select('klient_id, nowe_dane_at, obejrzane_at').eq('aktywny', true);
    const ids = (z || []).map(r => r.klient_id);
    setNoweOd(new Set((z || []).filter(r => r.nowe_dane_at && (!r.obejrzane_at || r.nowe_dane_at > r.obejrzane_at)).map(r => Number(r.klient_id))));
    if (ids.length === 0) { setZawodnicy([]); return []; }
    const { data: k } = await supabase.from('klienci').select(KOLUMNY_ADMIN).in('id', ids);
    const lista = ((k || []) as Record<string, unknown>[]).map(naOsobe).sort((a, b) => a.nazwisko.localeCompare(b.nazwisko, 'pl'));
    setZawodnicy(lista);
    return lista;
  };

  useEffect(() => {
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const email = (session?.user?.email || '').trim().toLowerCase();
        if (!email) return;
        const admin = isAdminEmail(email);
        setCzyAdmin(admin);
        const { data: mojWiersz } = await supabase.from('klienci').select('id, "Imię", "Nazwisko", "E-mail", "avatarUrl"')
          .ilike('E-mail', exactEmailPattern(email)).order('id').limit(1);
        const moj = mojWiersz && mojWiersz[0] ? naOsobe(mojWiersz[0] as Record<string, unknown>) : null;
        setJa(moj);
        if (admin) {
          const lista = await wczytajZawodnikow();
          // powrót ze Stravy (połączenie konta zawodnika) – od razu okno tego zawodnika
          const wskazany = Number(new URLSearchParams(window.location.search).get('zawodnik') || 0);
          const doWyboru = wskazany ? lista.find(o => o.id === wskazany) : undefined;
          if (doWyboru) setWybrany(doWyboru);
        } else if (moj) {
          const { data: dostep } = await supabase.from('hyrox_zawodnicy').select('aktywny').eq('klient_id', moj.id).maybeSingle();
          setMamDostep(!!dostep?.aktywny);
        }
      } finally {
        setLadowanie(false);
      }
    })();
  }, []);

  // wyszukiwarka (tylko administrator)
  useEffect(() => {
    if (!czyAdmin) return;
    const q = szukaj.trim();
    let anulowano = false;
    const t = setTimeout(async () => {
      if (q.length < 2) { if (!anulowano) setWyniki([]); return; }
      const bezp = q.replace(/[%,()]/g, ' ');
      const { data } = await supabase.from('klienci').select(KOLUMNY_ADMIN)
        .or(`"Imię".ilike.%${bezp}%,"Nazwisko".ilike.%${bezp}%,"E-mail".ilike.%${bezp}%,"Numer tel.".ilike.%${bezp}%`)
        .limit(10);
      if (!anulowano) setWyniki(((data || []) as Record<string, unknown>[]).map(naOsobe));
    }, 250);
    return () => { anulowano = true; clearTimeout(t); };
  }, [szukaj, czyAdmin]);

  const idZawodnikow = useMemo(() => new Set(zawodnicy.map(z => z.id)), [zawodnicy]);

  const ustawDostep = async (osoba: Osoba, wlacz: boolean) => {
    setZmienianie(true);
    const { error } = await supabase.from('hyrox_zawodnicy')
      .upsert([{ klient_id: osoba.id, aktywny: wlacz, updated_at: new Date().toISOString() }], { onConflict: 'klient_id' });
    if (error) alert(`Nie udało się zmienić dostępu: ${error.message}`);
    await wczytajZawodnikow();
    setZmienianie(false);
  };

  if (ladowanie) return <div className="p-10 text-center text-xs text-slate-400">Ładowanie…</div>;

  return (
    <div className="max-w-[1500px] mx-auto space-y-6 pb-24" data-testid="hyrox-strona">
      <div>
        <h1 className="text-xl font-black text-sky-950 uppercase tracking-wide flex items-center gap-2">🏁 HYROX</h1>
        <p className="text-xs text-slate-500 mt-1">
          {czyAdmin
            ? 'Panel trenera: wyszukaj zawodnika, nadaj dostęp, dodaj plan na tydzień i makrocykl, przeglądaj dane z zegarka.'
            : 'Twoje przygotowanie do HYROX: plan treningowy, dane z zegarka i samopoczucie.'}
        </p>
      </div>

      {!czyAdmin && !mamDostep && (
        <div className="bg-white border border-sky-200 rounded-2xl p-8 text-center space-y-2 shadow-sm" data-testid="hyrox-brak-dostepu">
          <div className="text-4xl">🔒</div>
          <h2 className="font-black text-slate-800">Ta sekcja jest dla zawodników przygotowujących się do HYROX</h2>
          <p className="text-xs text-slate-500">Jeśli trenujesz do zawodów HYROX, poproś trenera o nadanie dostępu.</p>
        </div>
      )}

      {!czyAdmin && mamDostep && ja && (
        <OknoZawodnika supabase={supabase} zawodnik={ja} czyAdmin={false} />
      )}

      {czyAdmin && (
        <>
          {/* WYSZUKIWARKA */}
          <div className="bg-white p-5 rounded-2xl border border-sky-200 shadow-sm space-y-3 relative">
            <label className="text-xs font-black text-sky-950 uppercase tracking-wider flex items-center gap-2"><span>🔍</span> Wyszukaj zawodnika</label>
            <div className="relative">
              <input type="text" value={szukaj} onChange={e => setSzukaj(e.target.value)} data-testid="hyrox-szukaj"
                placeholder="Wpisz imię, nazwisko, e-mail lub telefon (min. 2 znaki)…"
                className="w-full bg-sky-50/60 border border-sky-200 rounded-xl px-4 py-2.5 text-xs text-slate-800 focus:outline-none focus:border-sky-500 font-semibold" />
              {szukaj && <button onClick={() => { setSzukaj(''); setWyniki([]); }} className="absolute right-3 top-2.5 text-slate-400 font-bold text-xs cursor-pointer">✕</button>}
              {wyniki.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-sky-200 rounded-2xl shadow-xl z-30 max-h-72 overflow-y-auto divide-y divide-sky-100">
                  {wyniki.map(o => (
                    <div key={o.id} onClick={() => { setWybrany(o); setSzukaj(''); setWyniki([]); }}
                      className="p-3 hover:bg-sky-50 cursor-pointer flex items-center justify-between text-xs" data-testid="hyrox-wynik">
                      <div>
                        <div className="font-bold text-sky-950">{o.imie} {o.nazwisko}</div>
                        <div className="text-[10px] text-slate-500">{o.email}{o.telefon ? ` • ${o.telefon}` : ''}</div>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-1 rounded-lg border ${idZawodnikow.has(o.id) ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-slate-500 bg-slate-50 border-slate-200'}`}>
                        {idZawodnikow.has(o.id) ? 'HYROX ✓' : 'bez dostępu'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* LISTA ZAWODNIKÓW */}
          <div className="bg-white p-4 rounded-2xl border border-sky-200 shadow-sm space-y-2">
            <div className="text-xs font-black uppercase tracking-wider text-slate-600">Zawodnicy z dostępem HYROX ({zawodnicy.length})</div>
            {zawodnicy.length === 0
              ? <p className="text-xs text-slate-400">Nikt nie ma jeszcze dostępu. Wyszukaj klubowicza i kliknij „Nadaj dostęp HYROX”.</p>
              : (
                <div className="flex flex-wrap gap-2">
                  {zawodnicy.map(z => (
                    <button key={z.id} onClick={() => { setWybrany(z); setNoweOd(prev => { const n = new Set(prev); n.delete(z.id); return n; }); }} data-testid="hyrox-zawodnik"
                      className={`text-xs font-bold px-3 py-1.5 rounded-xl border cursor-pointer ${wybrany?.id === z.id ? 'bg-sky-900 text-white border-sky-900' : 'bg-sky-50 text-sky-900 border-sky-200 hover:bg-sky-100'}`}>
                      {z.imie} {z.nazwisko}
                      {noweOd.has(z.id) && wybrany?.id !== z.id && <span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-500 ml-1.5 align-middle" data-testid="hyrox-kropka" title="Nowe dane od zawodnika" />}
                    </button>
                  ))}
                </div>
              )}
          </div>

          {wybrany && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">Dostęp HYROX dla {wybrany.imie} {wybrany.nazwisko}:</span>
                {idZawodnikow.has(wybrany.id) ? (
                  <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 font-black px-2.5 py-1 rounded-lg">✓ włączony <span className="font-bold text-emerald-600">(odebrać można w Klienci → profil)</span></span>
                ) : (
                  <button disabled={zmienianie} onClick={() => ustawDostep(wybrany, true)} data-testid="hyrox-nadaj"
                    className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-3 py-1.5 rounded-lg cursor-pointer">+ Nadaj dostęp HYROX</button>
                )}
              </div>
              <OknoZawodnika key={wybrany.id} supabase={supabase} zawodnik={wybrany} czyAdmin />
            </div>
          )}
        </>
      )}
    </div>
  );
}
