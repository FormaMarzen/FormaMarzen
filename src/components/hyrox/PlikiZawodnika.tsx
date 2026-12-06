"use client";

// HYROX – pliki i zrzuty ekranu od zawodnika, pogrupowane dniami (każdy dzień = osobne okienko)
import React, { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

const BUCKET = 'hyrox-pliki';

type Plik = { id: number; data: string; nazwa: string | null; sciezka: string; typ_pliku: string | null; rozmiar: number | null; created_at: string };
type Linki = { url: string | null; pobierz: string | null };

const DNI_NA_WIERZCHU = 7; // dzisiaj + 6 dni wstecz; starsze dni – w „Historii plików”

const dzisPL = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
const rozmiarTxt = (b: number | null) => (!b ? '' : b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} kB`);
const minusDni = (d: string, ile: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ile); return x.toISOString().slice(0, 10); };
const dzienTxt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export default function PlikiZawodnika({ supabase, klientId, czyAdmin }: { supabase: SupabaseClient; klientId: number; czyAdmin: boolean }) {
  const [pliki, setPliki] = useState<Plik[]>([]);
  const [licznik, setLicznik] = useState(0);
  const [wysylanie, setWysylanie] = useState(false);
  const [komunikat, setKomunikat] = useState<string | null>(null);
  const [linki, setLinki] = useState<Record<number, Linki>>({});
  const [historia, setHistoria] = useState(false);
  const [szukaj, setSzukaj] = useState('');

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data } = await supabase.from('hyrox_pliki').select('id, data, nazwa, sciezka, typ_pliku, rozmiar, created_at')
        .eq('klient_id', klientId).order('data', { ascending: false }).order('created_at', { ascending: true });
      if (!anulowano) setPliki((data as Plik[]) || []);
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId, licznik]);

  const dni = useMemo(() => {
    const mapa = new Map<string, Plik[]>();
    for (const p of pliki) mapa.set(p.data, [...(mapa.get(p.data) || []), p]);
    return [...mapa.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [pliki]);
  const granica = minusDni(dzisPL(), DNI_NA_WIERZCHU - 1);
  const biezace = useMemo(() => dni.filter(([d]) => d >= granica), [dni, granica]);
  const starsze = useMemo(() => dni.filter(([d]) => d < granica), [dni, granica]);
  const fraza = szukaj.trim().toLowerCase();
  const znalezione = useMemo(() => {
    if (!fraza) return starsze;
    return starsze
      .map(([d, lista]) => [d, d.includes(fraza) || dzienTxt(d).toLowerCase().includes(fraza) ? lista : lista.filter(p => (p.nazwa || '').toLowerCase().includes(fraza))] as [string, Plik[]])
      .filter(([, lista]) => lista.length > 0);
  }, [starsze, fraza]);
  const widoczne = useMemo(() => [...biezace, ...(historia ? znalezione : [])].flatMap(([, l]) => l), [biezace, znalezione, historia]);

  // linki (podgląd + pobieranie) tylko dla plików na ekranie – historia może być długa
  useEffect(() => {
    const brak = widoczne.filter(p => !(p.id in linki));
    if (!brak.length) return;
    let anulowano = false;
    (async () => {
      const nowe: Record<number, Linki> = {};
      await Promise.all(brak.map(async p => {
        const [podglad, pobierz] = await Promise.all([
          supabase.storage.from(BUCKET).createSignedUrl(p.sciezka, 3600),
          supabase.storage.from(BUCKET).createSignedUrl(p.sciezka, 3600, { download: p.nazwa || true }),
        ]);
        nowe[p.id] = { url: podglad.data?.signedUrl || null, pobierz: pobierz.data?.signedUrl || null };
      }));
      if (!anulowano) setLinki(l => ({ ...l, ...nowe }));
    })();
    return () => { anulowano = true; };
  }, [widoczne, linki, supabase]);

  const wyslij = async (lista: FileList) => {
    setWysylanie(true);
    setKomunikat(null);
    const dzien = dzisPL();
    let ok = 0;
    for (const plik of Array.from(lista)) {
      const czysta = plik.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_');
      const sciezka = `${klientId}/${dzien}/${Date.now()}_${czysta}`;
      const { error: e1 } = await supabase.storage.from(BUCKET).upload(sciezka, plik, { contentType: plik.type || undefined });
      if (e1) { setKomunikat(`Nie udało się wysłać „${plik.name}”: ${e1.message}`); continue; }
      const { error: e2 } = await supabase.from('hyrox_pliki').insert([{ klient_id: klientId, nazwa: plik.name, sciezka, typ_pliku: plik.type || null, rozmiar: plik.size }]);
      if (e2) { setKomunikat(`Nie udało się zapisać „${plik.name}”: ${e2.message}`); continue; }
      ok++;
    }
    if (ok) setKomunikat(`Dodano ${ok} ${ok === 1 ? 'plik' : 'pliki/plików'}.`);
    setWysylanie(false);
    setLicznik(n => n + 1);
  };

  const usunDzien = async (dzien: string, lista: Plik[]) => {
    if (!window.confirm(`Usunąć całe okienko z dnia ${dzien} (${lista.length} ${lista.length === 1 ? 'plik' : 'plików'})? Tej operacji nie można cofnąć.`)) return;
    await supabase.storage.from(BUCKET).remove(lista.map(p => p.sciezka));
    const { error } = await supabase.from('hyrox_pliki').delete().eq('klient_id', klientId).eq('data', dzien);
    setKomunikat(error ? `Nie udało się usunąć: ${error.message}` : `Usunięto okienko z dnia ${dzien}.`);
    setLicznik(n => n + 1);
  };

  const okienko = (dzien: string, lista: Plik[]) => (
    <div key={dzien} className="border border-slate-200 rounded-2xl p-3 space-y-2" data-testid="hyrox-pliki-dzien">
      <div className="flex items-center justify-between gap-2">
        <div className="font-black text-slate-800 capitalize">{dzienTxt(dzien)} <span className="font-bold text-slate-400 normal-case">({lista.length})</span></div>
        {czyAdmin && (
          <button onClick={() => usunDzien(dzien, lista)} data-testid="hyrox-pliki-usun-dzien"
            className="bg-rose-50 border border-rose-200 text-rose-700 font-bold px-2.5 py-1 rounded-lg cursor-pointer">🗑 Usuń okienko</button>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {lista.map(p => {
          const obraz = (p.typ_pliku || '').startsWith('image/');
          const ln = linki[p.id];
          return (
            <div key={p.id} className="border border-slate-100 rounded-xl p-2 space-y-1.5 bg-slate-50/50">
              {obraz && ln?.url
                ? <a href={ln.url} target="_blank" rel="noreferrer"><img src={ln.url} alt={p.nazwa || 'Zrzut'} className="w-full h-28 object-cover rounded-lg bg-white" /></a>
                : <div className="w-full h-28 rounded-lg bg-white border border-slate-100 flex items-center justify-center text-3xl">📄</div>}
              <div className="truncate font-bold text-slate-700" title={p.nazwa || ''}>{p.nazwa}</div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-slate-400">{new Date(p.created_at).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })} • {rozmiarTxt(p.rozmiar)}</span>
                {ln?.pobierz && <a href={ln.pobierz} className="text-sky-700 font-black">⬇ Pobierz</a>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3 text-xs" data-testid="hyrox-pliki">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-black uppercase tracking-wider text-sky-950">📎 Pliki i zrzuty ekranu od zawodnika</h3>
        {!czyAdmin && (
          <label className={`bg-sky-900 hover:bg-sky-950 text-white font-black px-4 py-2 rounded-xl cursor-pointer ${wysylanie ? 'opacity-50 pointer-events-none' : ''}`}>
            {wysylanie ? 'Wysyłanie…' : '+ Dodaj zrzuty / pliki (dzisiaj)'}
            <input type="file" multiple className="hidden" data-testid="hyrox-pliki-input"
              onChange={e => { if (e.target.files?.length) wyslij(e.target.files); e.target.value = ''; }} />
          </label>
        )}
      </div>
      {komunikat && <div className="bg-amber-50 border border-amber-200 text-amber-900 font-bold rounded-xl px-3 py-2">{komunikat}</div>}
      {dni.length === 0 && <p className="text-slate-400">{czyAdmin ? 'Zawodnik nie dodał jeszcze żadnych plików.' : 'Dodaj zrzuty ekranu z zegarka lub pliki z treningów – każdego dnia powstaje osobne okienko.'}</p>}
      <div className="space-y-3" data-testid="hyrox-pliki-biezace">
        {biezace.map(([dzien, lista]) => okienko(dzien, lista))}
        {dni.length > 0 && biezace.length === 0 && <p className="text-slate-400">Brak plików z ostatnich {DNI_NA_WIERZCHU} dni.</p>}
      </div>
      {starsze.length > 0 && (
        <div className="border border-slate-200 rounded-2xl p-3 space-y-3 bg-slate-50/60" data-testid="hyrox-pliki-historia">
          <button onClick={() => setHistoria(h => !h)} data-testid="hyrox-pliki-historia-przycisk"
            className="w-full flex items-center justify-between gap-2 font-black text-slate-700 cursor-pointer">
            <span>🗂 Historia plików – starsze niż {DNI_NA_WIERZCHU} dni ({starsze.length} {starsze.length === 1 ? 'dzień' : 'dni'}, {starsze.reduce((s, [, l]) => s + l.length, 0)} plików)</span>
            <span className="text-sky-700">{historia ? '▲ Zwiń' : '▼ Rozwiń'}</span>
          </button>
          {historia && (
            <>
              <input value={szukaj} onChange={e => setSzukaj(e.target.value)} data-testid="hyrox-pliki-szukaj"
                placeholder="Szukaj po nazwie pliku albo dacie (np. gpx, 2026-11, listopad)"
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs bg-white" />
              {znalezione.length === 0
                ? <p className="text-slate-400" data-testid="hyrox-pliki-brak-wynikow">Nic nie znaleziono.</p>
                : <div className="space-y-3">{znalezione.map(([dzien, lista]) => okienko(dzien, lista))}</div>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
