"use client";

// HYROX – zawody, na które przygotowuje się zawodnik: odliczanie do najbliższych (głównych), start zawodnika,
// pozostałe nadchodzące i historia. Dodaje i zmienia tylko administrator (zawody z hyroxpoland.com albo wpisane ręcznie).

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authFetch } from '@/lib/authFetch';
import { dzisWarszawa } from '@/lib/hyrox';
import {
  RODZAJE_ZAWODOW, ikonaZawodow, opisDat, opisDniTygodnia, opisDnia, podzielZawody, stanOdliczania, tekstOdliczania,
  tekstDni, tekstTygodni, kategorieHarmonogramu, oknaKategorii, poprawneZawody, opisStartu, godzina, koniecZawodow, dniDo,
  type Zawody, type ZawodyHyroxPoland, type RodzajZawodow, type StartZListy,
} from '@/lib/hyroxZawody';

const POLA = 'id, klient_id, rodzaj, zrodlo, zrodlo_id, nazwa, data_od, data_do, miejsce, link, kategoria, dzien_startu, godzina_startu, harmonogram, notatka';
const POLA_STARTU = 'start_lista, start_kandydaci, start_sprawdzono_at, start_komunikat';
let bazaMaListeStartowa = true; // false = baza jeszcze bez kolumn listy startowej

/** Odczyt zawodów zawodnika (null = baza jeszcze bez tabeli). */
export async function wczytajZawody(supabase: SupabaseClient, klientId: number): Promise<Zawody[] | null> {
  const pelne = await supabase.from('hyrox_zawody').select(`${POLA}, ${POLA_STARTU}`).eq('klient_id', klientId).order('data_od');
  bazaMaListeStartowa = !pelne.error;
  const { data, error }: { data: unknown[] | null; error: unknown } = pelne.error
    ? await supabase.from('hyrox_zawody').select(POLA).eq('klient_id', klientId).order('data_od')
    : pelne;
  if (error) return null;
  return (data || []).map(poprawneZawody).filter((z): z is Zawody => !!z);
}

const dniZawodow = (z: Zawody) => {
  const wynik: string[] = [];
  let d = z.data_od;
  for (let i = 0; i < 10; i++) {
    wynik.push(d);
    if (d >= koniecZawodow(z)) break;
    const x = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1));
    d = x.toISOString().slice(0, 10);
  }
  return wynik;
};

const pole = 'bg-sky-50/60 border border-sky-200 rounded-lg px-2 py-1.5 text-xs font-semibold';

function EdycjaStartu({ z, onZapisz, onAnuluj, zapis }: {
  z: Zawody; zapis: boolean; onAnuluj: () => void;
  onZapisz: (zmiany: { kategoria: string | null; dzien_startu: string | null; godzina_startu: string | null }) => void;
}) {
  const kategorie = kategorieHarmonogramu(z.harmonogram);
  const [kategoria, setKategoria] = useState(z.kategoria || '');
  const [dzien, setDzien] = useState(z.dzien_startu || '');
  const [godz, setGodz] = useState(godzina(z.godzina_startu));
  const okna = oknaKategorii(z.harmonogram, kategoria);
  return (
    <div className="bg-white border border-sky-200 rounded-xl p-3 space-y-2" data-testid="hyrox-zawody-start-edycja">
      <div className="text-[11px] font-black text-slate-600">Start zawodnika</div>
      <div className="flex flex-wrap items-center gap-2">
        {kategorie.length > 0 ? (
          <select value={kategoria} onChange={e => setKategoria(e.target.value)} className={pole} data-testid="hyrox-zawody-kategoria">
            <option value="">– kategoria –</option>
            {kategorie.map(k => <option key={k} value={k}>{k}</option>)}
            {kategoria && !kategorie.includes(kategoria) && <option value={kategoria}>{kategoria}</option>}
          </select>
        ) : (
          <input value={kategoria} onChange={e => setKategoria(e.target.value)} placeholder="Kategoria / dystans" className={pole} data-testid="hyrox-zawody-kategoria" />
        )}
        <select value={dzien} onChange={e => setDzien(e.target.value)} className={pole} data-testid="hyrox-zawody-dzien">
          <option value="">– dzień startu –</option>
          {dniZawodow(z).map(d => <option key={d} value={d}>{opisDnia(d)}</option>)}
        </select>
        <input type="time" value={godz} onChange={e => setGodz(e.target.value)} className={pole} data-testid="hyrox-zawody-godzina" />
      </div>
      {okna.length > 0 && (
        <div className="text-[11px] text-slate-500">
          Planowo ({kategoria}): {okna.map(o => `${opisDnia(o.dzien)} ${o.od}${o.do ? `–${o.do}` : ''}`).join(' • ')}.
          {' '}Kliknij dzień, żeby go wybrać:{' '}
          {okna.map(o => (
            <button key={o.dzien} type="button" onClick={() => setDzien(o.dzien)} className="underline font-bold text-sky-800 mr-2 cursor-pointer">{opisDnia(o.dzien)}</button>
          ))}
        </div>
      )}
      <p className="text-[10px] text-slate-400">
        Godzina startu jest znana po ogłoszeniu listy startowej (HYROX zwykle w poniedziałek w tygodniu zawodów).
        {z.zrodlo === 'hyroxpoland' && ' Gdy godzina jest pusta, aplikacja sama sprawdza listę startową od 8 dni przed zawodami. Godzina wpisana ręcznie wyłącza to sprawdzanie (wyczyść ją, aby włączyć).'}
      </p>
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onAnuluj} disabled={zapis} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 border border-slate-200 cursor-pointer">Anuluj</button>
        <button type="button" disabled={zapis} data-testid="hyrox-zawody-start-zapisz"
          onClick={() => onZapisz({ kategoria: kategoria.trim() || null, dzien_startu: dzien || null, godzina_startu: godz || null })}
          className="px-3 py-1.5 rounded-lg text-xs font-black bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer disabled:opacity-50">
          {zapis ? 'Zapisuję…' : 'Zapisz start'}
        </button>
      </div>
    </div>
  );
}

function FormularzRecznych({ onDodaj, onAnuluj, zapis }: {
  zapis: boolean; onAnuluj: () => void;
  onDodaj: (z: { rodzaj: RodzajZawodow; nazwa: string; data_od: string; data_do: string | null; miejsce: string | null; link: string | null; kategoria: string | null }) => void;
}) {
  const [rodzaj, setRodzaj] = useState<RodzajZawodow>('bieg');
  const [nazwa, setNazwa] = useState('');
  const [od, setOd] = useState('');
  const [doDnia, setDoDnia] = useState('');
  const [miejsce, setMiejsce] = useState('');
  const [link, setLink] = useState('');
  const [kategoria, setKategoria] = useState('');
  const dodaj = () => {
    if (!nazwa.trim()) { alert('Podaj nazwę wydarzenia.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(od)) { alert('Podaj datę wydarzenia.'); return; }
    if (doDnia && doDnia < od) { alert('Data końca nie może być wcześniejsza niż data początku.'); return; }
    const l = link.trim();
    if (l && !/^https?:\/\//i.test(l)) { alert('Link musi zaczynać się od https://'); return; }
    onDodaj({ rodzaj, nazwa: nazwa.trim(), data_od: od, data_do: doDnia && doDnia !== od ? doDnia : null, miejsce: miejsce.trim() || null, link: l || null, kategoria: kategoria.trim() || null });
  };
  return (
    <div className="bg-white border border-sky-200 rounded-xl p-3 space-y-2" data-testid="hyrox-zawody-formularz">
      <div className="text-[11px] font-black text-slate-600">Inne wydarzenie (wpisane ręcznie)</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <select value={rodzaj} onChange={e => setRodzaj(e.target.value as RodzajZawodow)} className={pole} data-testid="hyrox-zawody-rodzaj">
          {RODZAJE_ZAWODOW.map(r => <option key={r.klucz} value={r.klucz}>{r.ikona} {r.nazwa}</option>)}
        </select>
        <input value={nazwa} onChange={e => setNazwa(e.target.value)} placeholder="Nazwa, np. Cracovia Maraton" className={pole} data-testid="hyrox-zawody-nazwa" />
        <label className="text-[11px] text-slate-500">Data (pierwszy dzień)
          <input type="date" value={od} onChange={e => setOd(e.target.value)} className={`${pole} w-full mt-0.5`} data-testid="hyrox-zawody-od" />
        </label>
        <label className="text-[11px] text-slate-500">Ostatni dzień (gdy kilka dni)
          <input type="date" value={doDnia} min={od || undefined} onChange={e => setDoDnia(e.target.value)} className={`${pole} w-full mt-0.5`} data-testid="hyrox-zawody-do" />
        </label>
        <input value={miejsce} onChange={e => setMiejsce(e.target.value)} placeholder="Miejsce (opcjonalnie)" className={pole} data-testid="hyrox-zawody-miejsce" />
        <input value={kategoria} onChange={e => setKategoria(e.target.value)} placeholder="Dystans / kategoria (opcjonalnie)" className={pole} />
        <input value={link} onChange={e => setLink(e.target.value)} placeholder="Link do strony (opcjonalnie)" className={`${pole} sm:col-span-2`} />
      </div>
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onAnuluj} disabled={zapis} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 border border-slate-200 cursor-pointer">Anuluj</button>
        <button type="button" onClick={dodaj} disabled={zapis} data-testid="hyrox-zawody-dodaj-zapisz"
          className="px-3 py-1.5 rounded-lg text-xs font-black bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer disabled:opacity-50">
          {zapis ? 'Zapisuję…' : 'Dodaj wydarzenie'}
        </button>
      </div>
    </div>
  );
}

function Odliczanie({ z, dzis }: { z: Zawody; dzis: string }) {
  const s = stanOdliczania(z, dzis);
  if (s.stan === 'przed') {
    return (
      <div className="text-right" data-testid="hyrox-zawody-odliczanie">
        <div className="text-4xl font-black text-amber-400 leading-none">{s.dni}</div>
        <div className="text-[11px] font-black uppercase tracking-wider text-sky-100">{s.dni === 1 ? 'dzień – jutro!' : 'dni do startu'}</div>
        {s.tygodnie > 0 && <div className="text-[10px] text-sky-300">{tekstTygodni(s.tygodnie)}{s.resztaDni ? ` i ${tekstDni(s.resztaDni)}` : ''}</div>}
      </div>
    );
  }
  return (
    <div className="text-right" data-testid="hyrox-zawody-odliczanie">
      <div className="text-2xl font-black text-emerald-300">{s.stan === 'dzis' ? '🔥 DZIŚ START!' : s.stan === 'trwa' ? 'TRWAJĄ' : 'ZAKOŃCZONE'}</div>
    </div>
  );
}

export default function ZawodyZawodnika({ supabase, klientId, czyAdmin }: { supabase: SupabaseClient; klientId: number; czyAdmin: boolean }) {
  const [lista, setLista] = useState<Zawody[] | null>(null);
  const [brakTabeli, setBrakTabeli] = useState(false);
  const [zapis, setZapis] = useState(false);
  const [komunikat, setKomunikat] = useState<string | null>(null);
  const [tryb, setTryb] = useState<null | 'hyrox' | 'reczne'>(null);
  const [edycjaStartu, setEdycjaStartu] = useState<number | null>(null);
  const [pokazHistorie, setPokazHistorie] = useState(false);
  const [listaHyrox, setListaHyrox] = useState<ZawodyHyroxPoland[] | null>(null);
  const [pobieranie, setPobieranie] = useState(false);
  const dzis = dzisWarszawa();

  const ustaw = (w: Zawody[] | null) => {
    if (w === null) { setBrakTabeli(true); setLista([]); return; }
    setLista(w);
  };
  const wczytaj = useCallback(async () => ustaw(await wczytajZawody(supabase, klientId)), [supabase, klientId]);

  useEffect(() => {
    let anulowano = false;
    wczytajZawody(supabase, klientId).then(w => { if (!anulowano) ustaw(w); }).catch(() => {});
    return () => { anulowano = true; };
  }, [supabase, klientId]);

  const { glowne, nadchodzace, historia } = useMemo(() => podzielZawody(lista || [], dzis), [lista, dzis]);

  const pobierzListeHyrox = async (odswiez = false) => {
    setPobieranie(true);
    setKomunikat(null);
    try {
      const res = await authFetch('/api/hyrox/zawody', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ odswiez }) });
      const w = await res.json().catch(() => ({ ok: false }));
      if (!w.ok) { setKomunikat(w.blad || 'Nie udało się pobrać listy zawodów.'); return null; }
      setListaHyrox(w.zawody);
      return w.zawody as ZawodyHyroxPoland[];
    } finally {
      setPobieranie(false);
    }
  };

  const dodaj = async (wiersz: Record<string, unknown>) => {
    setZapis(true);
    const { error } = await supabase.from('hyrox_zawody').insert({ ...wiersz, klient_id: klientId });
    setZapis(false);
    if (error) { setKomunikat(`Nie udało się zapisać: ${error.message}`); return false; }
    await wczytaj();
    return true;
  };

  const zmien = async (id: number, zmiany: Record<string, unknown>) => {
    setZapis(true);
    const { error } = await supabase.from('hyrox_zawody').update({ ...zmiany, updated_at: new Date().toISOString() }).eq('id', id);
    setZapis(false);
    if (error) { setKomunikat(`Nie udało się zapisać: ${error.message}`); return false; }
    await wczytaj();
    return true;
  };

  const dodajHyrox = async (h: ZawodyHyroxPoland) => {
    if ((lista || []).some(z => z.zrodlo_id === h.zrodlo_id)) { setKomunikat('Te zawody są już dodane.'); return; }
    if (await dodaj({
      rodzaj: 'hyrox', zrodlo: 'hyroxpoland', zrodlo_id: h.zrodlo_id, nazwa: h.nazwa, data_od: h.data_od, data_do: h.data_do,
      miejsce: h.miejsce, link: h.zrodlo_id, harmonogram: h.harmonogram,
    })) {
      setTryb(null);
      setKomunikat(`Dodano: ${h.nazwa}. Ustaw start zawodnika (kategoria i dzień), gdy będzie znany.`);
    }
  };

  const aktualizuj = async (z: Zawody) => {
    const nowa = await pobierzListeHyrox(true);
    if (!nowa) return;
    const h = nowa.find(x => x.zrodlo_id === z.zrodlo_id);
    if (!h) { setKomunikat('Tych zawodów nie ma już na liście hyroxpoland.com – dane zostają bez zmian.'); return; }
    const dzienStartu = z.dzien_startu && z.dzien_startu >= h.data_od && z.dzien_startu <= (h.data_do || h.data_od) ? z.dzien_startu : null;
    if (await zmien(z.id, { nazwa: h.nazwa, data_od: h.data_od, data_do: h.data_do, miejsce: h.miejsce || z.miejsce, harmonogram: h.harmonogram.length ? h.harmonogram : z.harmonogram, dzien_startu: dzienStartu })) {
      setKomunikat(`Zaktualizowano z hyroxpoland.com: ${h.nazwa}, ${opisDat(h.data_od, h.data_do)}.`);
    }
  };

  const sprawdzListe = async (z: Zawody) => {
    setPobieranie(true);
    setKomunikat('Sprawdzam listę startową HYROX… (do minuty)');
    try {
      const res = await authFetch('/api/hyrox/zawody', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ akcja: 'sprawdz_start', id: z.id }) });
      const w = await res.json().catch(() => ({ ok: false }));
      setKomunikat(w.komunikat || w.blad || 'Nie udało się sprawdzić listy startowej.');
      await wczytaj();
    } finally {
      setPobieranie(false);
    }
  };

  const wybierzKandydata = async (z: Zawody, k: StartZListy) => {
    const dzienOk = k.dzien && k.dzien >= z.data_od && k.dzien <= koniecZawodow(z);
    if (await zmien(z.id, {
      godzina_startu: k.godzina, dzien_startu: dzienOk ? k.dzien : z.dzien_startu, kategoria: k.kategoria || z.kategoria,
      start_lista: { ...k, znaleziono: new Date().toISOString() }, start_kandydaci: null,
      start_komunikat: `Wybrano z listy startowej: ${k.fala}${k.numer ? `, nr ${k.numer}` : ''}.`,
    })) setKomunikat(`Wybrano start: ${k.fala}.`);
  };

  const usun = async (z: Zawody) => {
    if (!confirm(`Usunąć „${z.nazwa}” z listy zawodów zawodnika?`)) return;
    setZapis(true);
    const { error } = await supabase.from('hyrox_zawody').delete().eq('id', z.id);
    setZapis(false);
    if (error) { setKomunikat(`Nie udało się usunąć: ${error.message}`); return; }
    await wczytaj();
  };

  if (lista === null) return null;
  if (brakTabeli) {
    return czyAdmin ? (
      <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm" data-testid="hyrox-zawody">
        <h3 className="text-xs font-black uppercase tracking-wider text-sky-950">🏁 Zawody</h3>
        <p className="text-xs text-slate-500" data-testid="hyrox-zawody-niedostepne">Ta funkcja zacznie działać po aktualizacji bazy danych.</p>
      </section>
    ) : null;
  }
  if (!czyAdmin && lista.length === 0) return null;

  const przyciskiAdmina = (z: Zawody) => czyAdmin && (
    <div className="flex flex-wrap gap-1.5">
      <button onClick={() => setEdycjaStartu(edycjaStartu === z.id ? null : z.id)} data-testid="hyrox-zawody-start"
        className="bg-white/90 border border-sky-200 text-sky-900 font-bold text-[11px] px-2.5 py-1 rounded-lg cursor-pointer">⏱️ Start</button>
      {z.zrodlo === 'hyroxpoland' && bazaMaListeStartowa && (
        <button onClick={() => sprawdzListe(z)} disabled={pobieranie || zapis} data-testid="hyrox-zawody-sprawdz-liste"
          className="bg-white/90 border border-sky-200 text-sky-900 font-bold text-[11px] px-2.5 py-1 rounded-lg cursor-pointer disabled:opacity-50">🔎 Sprawdź listę startową</button>
      )}
      {z.zrodlo === 'hyroxpoland' && (
        <button onClick={() => aktualizuj(z)} disabled={pobieranie || zapis} data-testid="hyrox-zawody-aktualizuj"
          className="bg-white/90 border border-sky-200 text-sky-900 font-bold text-[11px] px-2.5 py-1 rounded-lg cursor-pointer disabled:opacity-50">↻ Aktualizuj z HYROX</button>
      )}
      <button onClick={() => usun(z)} disabled={zapis} data-testid="hyrox-zawody-usun"
        className="bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[11px] px-2.5 py-1 rounded-lg cursor-pointer">Usuń</button>
    </div>
  );

  const edycja = (z: Zawody) => edycjaStartu === z.id && (
    <EdycjaStartu z={z} zapis={zapis} onAnuluj={() => setEdycjaStartu(null)}
      onZapisz={async zm => {
        // godzina zmieniona ręcznie = koniec automatu (start_lista = null); ta sama godzina z listy zostaje z listy
        const zListy = !!z.start_lista && !!zm.godzina_startu && zm.godzina_startu === godzina(z.godzina_startu);
        const zmiany = bazaMaListeStartowa ? { ...zm, ...(zListy ? {} : { start_lista: null }), start_kandydaci: null } : zm;
        if (await zmien(z.id, zmiany)) { setEdycjaStartu(null); setKomunikat('Zapisano start zawodnika.'); }
      }} />
  );

  const opisStartuZ = (z: Zawody) => {
    const start = opisStartu(z);
    const okna = oknaKategorii(z.harmonogram, z.kategoria, z.dzien_startu);
    return (
      <div className="text-[11px] space-y-0.5" data-testid="hyrox-zawody-start-opis">
        {z.kategoria && <div><span className="text-slate-400">Kategoria:</span> <b>{z.kategoria}</b></div>}
        {start
          ? <div><span className="text-slate-400">Start:</span> <b>{start}</b>{!z.godzina_startu && z.rodzaj === 'hyrox' && <span className="text-slate-400"> (godzina – po ogłoszeniu listy startowej)</span>}</div>
          : z.rodzaj === 'hyrox' && <div className="text-slate-400">Dzień i godzina startu – po ogłoszeniu listy startowej (zwykle w poniedziałek w tygodniu zawodów).</div>}
        {!z.godzina_startu && okna.length > 0 && (
          <div className="text-slate-400">Planowo: {okna.map(o => `${opisDnia(o.dzien)} ${o.od}${o.do ? `–${o.do}` : ''}`).join(' • ')}</div>
        )}
        {z.godzina_startu && z.start_lista && (
          <div className="font-bold text-emerald-600" data-testid="hyrox-zawody-z-listy">
            ✅ Z oficjalnej listy startowej{z.start_lista.numer ? ` • nr startowy ${z.start_lista.numer}` : ''}{z.start_lista.fala ? ` • fala ${z.start_lista.fala}` : ''}
          </div>
        )}
        {czyAdmin && z.godzina_startu && !z.start_lista && z.zrodlo === 'hyroxpoland' && <div className="text-slate-400">Godzina wpisana ręcznie.</div>}
        {czyAdmin && z.start_komunikat && (
          <div className="text-slate-400" data-testid="hyrox-zawody-lista-komunikat">
            Lista startowa{z.start_sprawdzono_at ? ` (sprawdzono ${new Date(z.start_sprawdzono_at).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}: {z.start_komunikat}
          </div>
        )}
        {czyAdmin && (z.start_kandydaci || []).length > 0 && (
          <div className="space-y-1 pt-1" data-testid="hyrox-zawody-kandydaci">
            {(z.start_kandydaci || []).map((k, i) => (
              <div key={`${k.numer}-${i}`} className="flex items-center justify-between gap-2 bg-white/80 text-slate-800 border border-sky-200 rounded-lg px-2 py-1">
                <span>{k.dzien ? `${opisDnia(k.dzien)}, ` : ''}<b>{k.fala}</b>{k.numer ? ` • nr ${k.numer}` : ''} • {k.zawodnicy}</span>
                <button onClick={() => wybierzKandydata(z, k)} disabled={zapis} data-testid="hyrox-zawody-kandydat-wybierz"
                  className="shrink-0 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-2 py-0.5 rounded cursor-pointer">Wybierz</button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="space-y-3" data-testid="hyrox-zawody">
      {glowne ? (
        <div className="bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 border-2 border-amber-400 rounded-2xl p-4 text-white shadow-md space-y-3" data-testid="hyrox-zawody-glowne">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="text-[10px] font-black uppercase tracking-widest text-amber-300">{ikonaZawodow(glowne.rodzaj)} Najbliższe zawody</div>
              <div className="text-lg font-black leading-tight" data-testid="hyrox-zawody-nazwa-glowne">{glowne.nazwa}</div>
              <div className="text-xs text-sky-100 font-bold">{opisDniTygodnia(glowne.data_od, glowne.data_do)}, {opisDat(glowne.data_od, glowne.data_do)}</div>
              {glowne.miejsce && <div className="text-[11px] text-sky-200">📍 {glowne.miejsce}</div>}
            </div>
            <Odliczanie z={glowne} dzis={dzis} />
          </div>
          <div className="bg-white/[0.07] border border-white/10 rounded-xl px-3 py-2 text-sky-50 [&_.text-slate-400]:text-sky-300">
            {opisStartuZ(glowne)}
            {!glowne.kategoria && !opisStartu(glowne) && glowne.rodzaj !== 'hyrox' && <div className="text-[11px] text-sky-300">Start: {opisDnia(glowne.data_od)}</div>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {glowne.link ? <a href={glowne.link} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-amber-300 underline">Strona zawodów ↗</a> : <span />}
            {przyciskiAdmina(glowne)}
          </div>
          {edycja(glowne)}
        </div>
      ) : (
        <div className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm">
          <h3 className="text-xs font-black uppercase tracking-wider text-sky-950">🏁 Zawody</h3>
          <p className="text-xs text-slate-400" data-testid="hyrox-zawody-brak">Brak zaplanowanych zawodów{czyAdmin ? ' – dodaj je poniżej.' : '.'}</p>
        </div>
      )}

      {(nadchodzace.length > 1 || historia.length > 0 || czyAdmin) && (
        <div className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3">
          {nadchodzace.length > 1 && (
            <div className="space-y-2">
              <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">Kolejne zawody</div>
              {nadchodzace.slice(1).map(z => (
                <div key={z.id} className="border border-slate-200 rounded-xl p-3 space-y-2" data-testid="hyrox-zawody-pozycja">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-slate-900">{ikonaZawodow(z.rodzaj)} {z.nazwa}</div>
                      <div className="text-[11px] text-slate-600">{opisDniTygodnia(z.data_od, z.data_do)}, {opisDat(z.data_od, z.data_do)}{z.miejsce ? ` • ${z.miejsce}` : ''}</div>
                      {opisStartuZ(z)}
                    </div>
                    <span className="shrink-0 bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-black px-2 py-1 rounded-lg">{tekstOdliczania(stanOdliczania(z, dzis))}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {z.link ? <a href={z.link} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-sky-800 underline">Strona zawodów ↗</a> : <span />}
                    {przyciskiAdmina(z)}
                  </div>
                  {edycja(z)}
                </div>
              ))}
            </div>
          )}

          {historia.length > 0 && (
            <div className="space-y-2">
              <button onClick={() => setPokazHistorie(v => !v)} data-testid="hyrox-zawody-historia-przycisk" className="text-[11px] font-bold text-sky-800 underline cursor-pointer">
                {pokazHistorie ? 'Ukryj historię zawodów' : `Historia zawodów (${historia.length})`}
              </button>
              {pokazHistorie && historia.map(z => (
                <div key={z.id} className="flex items-start justify-between gap-2 border border-slate-200 bg-slate-50 rounded-xl p-3 text-[11px]" data-testid="hyrox-zawody-historia">
                  <div className="min-w-0">
                    <div className="font-black text-slate-700">{ikonaZawodow(z.rodzaj)} {z.nazwa}</div>
                    <div className="text-slate-500">{opisDat(z.data_od, z.data_do)}{z.miejsce ? ` • ${z.miejsce}` : ''}{z.kategoria ? ` • ${z.kategoria}` : ''}{z.godzina_startu ? ` • start ${godzina(z.godzina_startu)}` : ''}</div>
                  </div>
                  {czyAdmin && <button onClick={() => usun(z)} disabled={zapis} className="shrink-0 text-rose-700 font-bold cursor-pointer">Usuń</button>}
                </div>
              ))}
            </div>
          )}

          {czyAdmin && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap gap-2">
                <button onClick={() => { setTryb(tryb === 'hyrox' ? null : 'hyrox'); if (!listaHyrox) pobierzListeHyrox(); }} data-testid="hyrox-zawody-dodaj-hyrox"
                  className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-3 py-1.5 rounded-lg cursor-pointer">+ Zawody HYROX (hyroxpoland.com)</button>
                <button onClick={() => setTryb(tryb === 'reczne' ? null : 'reczne')} data-testid="hyrox-zawody-dodaj-reczne"
                  className="bg-sky-50 border border-sky-200 text-sky-900 font-bold text-xs px-3 py-1.5 rounded-lg cursor-pointer">+ Inne wydarzenie (np. bieg)</button>
              </div>
              {tryb === 'hyrox' && (
                <div className="bg-sky-50/50 border border-sky-200 rounded-xl p-3 space-y-2" data-testid="hyrox-zawody-lista-hyrox">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-black text-slate-600">Zawody HYROX w Polsce (hyroxpoland.com)</div>
                    <button onClick={() => pobierzListeHyrox(true)} disabled={pobieranie} className="text-[11px] font-bold text-sky-800 underline cursor-pointer disabled:opacity-50">↻ Odśwież</button>
                  </div>
                  {pobieranie && <p className="text-xs text-slate-500">Pobieram listę zawodów…</p>}
                  {!pobieranie && listaHyrox?.length === 0 && <p className="text-xs text-slate-500">Brak zawodów na liście.</p>}
                  {!pobieranie && (listaHyrox || []).filter(h => dniDo(h.data_do || h.data_od, dzis) >= 0).map(h => {
                    const dodane = (lista || []).some(z => z.zrodlo_id === h.zrodlo_id);
                    return (
                      <div key={h.zrodlo_id} className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg p-2" data-testid="hyrox-zawody-propozycja">
                        <div className="min-w-0 text-[11px]">
                          <div className="font-black text-slate-900 text-xs">{h.nazwa}</div>
                          <div className="text-slate-600">{opisDniTygodnia(h.data_od, h.data_do)}, {opisDat(h.data_od, h.data_do)}</div>
                          {h.miejsce && <div className="text-slate-400 truncate">📍 {h.miejsce}</div>}
                        </div>
                        <button onClick={() => dodajHyrox(h)} disabled={dodane || zapis} data-testid="hyrox-zawody-wybierz"
                          className={`shrink-0 text-xs font-black px-3 py-1.5 rounded-lg ${dodane ? 'bg-slate-100 text-slate-400' : 'bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer'}`}>
                          {dodane ? 'Dodane' : 'Wybierz'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              {tryb === 'reczne' && (
                <FormularzRecznych zapis={zapis} onAnuluj={() => setTryb(null)}
                  onDodaj={async w => { if (await dodaj({ ...w, zrodlo: 'reczne' })) { setTryb(null); setKomunikat(`Dodano: ${w.nazwa}.`); } }} />
              )}
            </div>
          )}
        </div>
      )}

      {komunikat && <div className="text-xs font-bold text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-3 py-1.5" data-testid="hyrox-zawody-komunikat">{komunikat}</div>}
    </section>
  );
}
