"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- dane z zegarka to dowolny JSON z bazy */

// HYROX – okno jednego zawodnika (widok administratora i samego zawodnika)

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  WSKAZNIKI_DZIENNE, LEGENDA_DZIENNA, LEGENDA_MODEL,
  ostatniTydzien, ostatnie30Dni, dzisWarszawa, dodajDni, najblizszyTydzien,
  polaczDni, wOkresie, sredniaPol, formatWartosci, zmiana,
  procentStref, procentZSekund, aktywnosci14Dni, tempoNaKm, formatCzasu, ZRODLA_PROGOW,
  POLA_SKLADU, czyPoleSkladu, pomiarySkladu, zmianaSkladu,
  type DzienHyrox, type SamopoczucieHyrox, type AktywnoscHyrox, type PozycjaLegendy,
} from '@/lib/hyrox';
import { authFetch } from '@/lib/authFetch';
import PanelGarmin from './PanelGarmin';
import PanelFitatu from './PanelFitatu';
import PanelStrava from './PanelStrava';
import PanelSkrot from './PanelSkrot';
import PlikiZawodnika from './PlikiZawodnika';
import PanelLacznik from './PanelLacznik';
import RodzajTreningu from './RodzajTreningu';
import PanelBieg from './PanelBieg';
import ZawodyZawodnika from './ZawodyZawodnika';
import SzczegolyAktywnosci from './SzczegolyAktywnosci';
import EksportTygodnia from './EksportTygodnia';

type Zawodnik = { id: number; imie: string; nazwisko: string; email?: string | null; avatarUrl?: string | null };
type Plan = { id: number; rodzaj: string | null; nazwa: string | null; sciezka: string; typ_pliku: string | null; opis: string | null; created_at: string; url?: string | null };
type RodzajPlanu = 'makrocykl' | 'tydzien';

const NA_WIERZCHU_SKLADU = 5; // waga i skład ciała: 5 ostatnich pomiarów na wierzchu, starsze (do 90 dni) po rozwinięciu
const dzienMiesiac = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

const BUCKET = 'hyrox-plany';

function Karta({ tytul, wartosc, dopisek, linia2, kolor }: { tytul: string; wartosc: string; dopisek?: string | null; linia2?: React.ReactNode; kolor?: string }) {
  return (
    <div className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-1.5" data-testid="hyrox-karta">
      <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">{tytul}</div>
      <div className={`text-2xl font-black ${kolor || 'text-sky-950'}`}>
        {wartosc}{dopisek && <span className="text-xs font-bold text-slate-400 ml-1">{dopisek}</span>}
      </div>
      {linia2 && <div className="text-[11px] text-slate-500 leading-snug">{linia2}</div>}
    </div>
  );
}

function PlanTygodnia({ p, czyAdmin, onUsun, duzy }: { p: Plan; czyAdmin: boolean; onUsun: (p: Plan) => void; duzy?: boolean }) {
  const obraz = (p.typ_pliku || '').startsWith('image/');
  return (
    <div className="space-y-2" data-testid="hyrox-plan-tygodnia-pozycja">
      {obraz && p.url && (
        <a href={p.url} target="_blank" rel="noreferrer">
          <img src={p.url} alt={p.opis || 'Plan na tydzień'} className={`w-full object-contain rounded-xl bg-slate-50 ${duzy ? 'max-h-[80vh]' : 'max-h-60'}`} />
        </a>
      )}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="min-w-0">
          <div className={`font-black text-slate-800 ${duzy ? 'text-sm' : ''}`}>{p.opis || 'Plan na tydzień'}</div>
          <div className="text-[10px] text-slate-400">Dodano: {new Date(p.created_at).toLocaleDateString('pl-PL')}{!obraz && p.nazwa ? ` • ${p.nazwa}` : ''}</div>
        </div>
        <div className="flex gap-1.5 shrink-0">
          {p.url && <a href={p.url} target="_blank" rel="noreferrer" className="bg-sky-50 border border-sky-200 text-sky-800 font-bold px-2.5 py-1 rounded-lg">{obraz ? 'Powiększ' : 'Otwórz'}</a>}
          {czyAdmin && <button onClick={() => onUsun(p)} className="bg-rose-50 border border-rose-200 text-rose-700 font-bold px-2.5 py-1 rounded-lg cursor-pointer">Usuń</button>}
        </div>
      </div>
    </div>
  );
}

function SekcjaLegendy({ tytul, pozycje }: { tytul: string; pozycje: PozycjaLegendy[] }) {
  return (
    <div className="space-y-3">
      <div className="inline-block text-[11px] font-black uppercase tracking-wider text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-1">{tytul}</div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {pozycje.map(p => (
          <div key={p.skrot} className="border border-slate-200 rounded-2xl p-4 space-y-2 bg-white">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <span className="bg-amber-400 text-slate-950 text-[11px] font-black px-2 py-0.5 rounded-lg">{p.skrot}</span>
              <span className="text-xs font-black text-slate-800 text-right">{p.tytul}</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{p.opis}</p>
            <p className="text-[11px] text-emerald-900 bg-emerald-50 border-l-4 border-emerald-400 rounded px-3 py-2"><strong>Norma / Cel:</strong> {p.norma}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Legenda({ onZamknij }: { onZamknij: () => void }) {
  return (
    <div className="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-3 backdrop-blur-sm" onClick={onZamknij}>
      <div className="bg-slate-50 rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl" onClick={e => e.stopPropagation()} data-testid="hyrox-legenda">
        <div className="p-5 border-b border-slate-200 flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-black uppercase tracking-wider text-amber-600">Przewodnik po danych z zegarka</div>
            <h3 className="text-lg font-black text-slate-900">Legenda wskaźników fizjologicznych i telemetrii</h3>
          </div>
          <button onClick={onZamknij} className="w-9 h-9 rounded-full bg-white border border-slate-200 font-black cursor-pointer">✕</button>
        </div>
        <div className="p-5 space-y-6 overflow-y-auto">
          <SekcjaLegendy tytul="A. Model obciążeń i wydolność (baza 100 dni)" pozycje={LEGENDA_MODEL} />
          <SekcjaLegendy tytul="B. Telemetria dzienna i regeneracja" pozycje={LEGENDA_DZIENNA} />
        </div>
        <div className="p-4 border-t border-slate-200 flex justify-end">
          <button onClick={onZamknij} className="bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs px-5 py-2.5 rounded-xl cursor-pointer">Zamknij legendę</button>
        </div>
      </div>
    </div>
  );
}

export default function OknoZawodnika({ supabase, zawodnik, czyAdmin }: { supabase: SupabaseClient; zawodnik: Zawodnik; czyAdmin: boolean }) {
  const [dni, setDni] = useState<DzienHyrox[]>([]);
  const [samopoczucie, setSamopoczucie] = useState<SamopoczucieHyrox[]>([]);
  const [aktywnosci, setAktywnosci] = useState<AktywnoscHyrox[]>([]);
  const [profil, setProfil] = useState<{ dane: Record<string, any>; pobrano_at: string } | null>(null);
  const [plany, setPlany] = useState<Plan[]>([]);
  const [ladowanie, setLadowanie] = useState(true);
  const [pokazLegende, setPokazLegende] = useState(false);
  const [wysylanie, setWysylanie] = useState<RodzajPlanu | null>(null);
  const [opisPlanu, setOpisPlanu] = useState('');
  const [opisTygodnia, setOpisTygodnia] = useState(() => { const t = najblizszyTydzien(); return `Tydzień ${dzienMiesiac(t.od)} – ${dzienMiesiac(t.do)}`; });
  const [pokazStareTygodnie, setPokazStareTygodnie] = useState(false);
  const [wszystkieSklad, setWszystkieSklad] = useState(false);
  const [formData, setFormData] = useState(dzisWarszawa());
  const [formDoms, setFormDoms] = useState(3);
  const [formRpe, setFormRpe] = useState(5);
  const [formNotatka, setFormNotatka] = useState('');
  const [komunikat, setKomunikat] = useState<string | null>(null);
  const [odswiez, setOdswiez] = useState(0);
  const [szczegolyId, setSzczegolyId] = useState<string | null>(null);
  const zamknijSzczegoly = useCallback(() => setSzczegolyId(null), []);
  const [sklad, setSklad] = useState<{ data: string; dane: Record<string, any> }[]>([]);
  const [tryb, setTryb] = useState<'dzis' | 'tydzien' | 'miesiac'>('dzis');
  // sekcja DOMS/RPE: administrator może ją wyłączyć zawodnikowi (np. gdy rozmawia z trenerem AI)
  const [pokazSamopoczucie, setPokazSamopoczucie] = useState(true);
  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data, error } = await supabase.from('hyrox_zawodnicy').select('pokaz_samopoczucie').eq('klient_id', zawodnik.id).maybeSingle();
      if (!anulowano && !error && data && data.pokaz_samopoczucie === false) setPokazSamopoczucie(false);
    })();
    return () => { anulowano = true; };
  }, [supabase, zawodnik.id]);
  const przelaczSamopoczucie = async () => {
    const nowa = !pokazSamopoczucie;
    const { error } = await supabase.from('hyrox_zawodnicy').update({ pokaz_samopoczucie: nowa, updated_at: new Date().toISOString() }).eq('klient_id', zawodnik.id);
    if (error) setKomunikat(`Nie udało się zmienić ustawienia: ${error.message}`);
    else setPokazSamopoczucie(nowa);
  };

  // zapamiętany okres: osobno wybór administratora i wybór zawodnika
  const wybranoRecznie = useRef(false);
  useEffect(() => {
    let anulowano = false;
    wybranoRecznie.current = false; // inny zawodnik -> wczytujemy jego zapamiętany wybór
    (async () => {
      const { data } = await supabase.from('hyrox_zawodnicy').select('widok_admin, widok_zawodnik').eq('klient_id', zawodnik.id).maybeSingle();
      const w = data ? (czyAdmin ? data.widok_admin : data.widok_zawodnik) : null;
      // nie nadpisujemy wyboru, jeśli ktoś zdążył już kliknąć przed wczytaniem
      if (!anulowano && !wybranoRecznie.current && (w === 'dzis' || w === 'tydzien' || w === 'miesiac')) setTryb(w);
    })();
    return () => { anulowano = true; };
  }, [supabase, zawodnik.id, czyAdmin]);

  // zapisy wyboru idą do bazy po kolei – przy szybkim klikaniu ostatnie kliknięcie zawsze wygrywa
  const kolejkaZapisu = useRef<Promise<unknown>>(Promise.resolve());
  const zmienTryb = (k: 'dzis' | 'tydzien' | 'miesiac') => {
    wybranoRecznie.current = true;
    setTryb(k);
    kolejkaZapisu.current = kolejkaZapisu.current
      .then(() => supabase.rpc('hyrox_ustaw_widok', { p_klient_id: zawodnik.id, p_rola: czyAdmin ? 'admin' : 'zawodnik', p_widok: k }))
      .catch(() => null);
  };

  const tydzien = useMemo(() => ostatniTydzien(), []);

  // administrator otworzył okno zawodnika -> znika czerwona kropka
  useEffect(() => {
    if (!czyAdmin) return;
    (async () => {
      await supabase.from('hyrox_zawodnicy').update({ obejrzane_at: new Date().toISOString() }).eq('klient_id', zawodnik.id);
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('hyrox-obejrzane'));
    })();
  }, [supabase, zawodnik.id, czyAdmin]);
  const miesiac = useMemo(() => ostatnie30Dni(), []);

  const wczytajPlany = useCallback(async () => {
    const { data } = await supabase.from('hyrox_plany').select('id, rodzaj, nazwa, sciezka, typ_pliku, opis, created_at')
      .eq('klient_id', zawodnik.id).order('created_at', { ascending: false });
    const lista = (data as Plan[]) || [];
    const zLinkami = await Promise.all(lista.map(async p => {
      const { data: link } = await supabase.storage.from(BUCKET).createSignedUrl(p.sciezka, 3600);
      return { ...p, url: link?.signedUrl || null };
    }));
    setPlany(zLinkami);
  }, [supabase, zawodnik.id]);

  const wczytajSamopoczucie = useCallback(async () => {
    const { data } = await supabase.from('hyrox_samopoczucie').select('data, doms, rpe, notatka')
      .eq('klient_id', zawodnik.id).gte('data', dodajDni(miesiac.od, -14)).order('data', { ascending: false });
    setSamopoczucie((data as SamopoczucieHyrox[]) || []);
  }, [supabase, zawodnik.id, miesiac.od]);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      if (odswiez === 0) setLadowanie(true);
      const odDaty = dodajDni(miesiac.od, -1);
      const [d, a, p, sk] = await Promise.all([
        supabase.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', zawodnik.id).gte('data', odDaty).order('data'),
        supabase.from('hyrox_aktywnosci').select('id, zrodlo_id, start_at, typ, nazwa, czas_s, dystans_m, tetno_sr, tetno_max, kalorie')
          .eq('klient_id', zawodnik.id).gte('start_at', `${dodajDni(dzisWarszawa(), -15)}T00:00:00Z`).order('start_at', { ascending: false }),
        supabase.from('hyrox_profil').select('dane, pobrano_at').eq('klient_id', zawodnik.id).maybeSingle(),
        supabase.from('hyrox_dane_dzienne').select('data, dane').eq('klient_id', zawodnik.id)
          .gte('data', dodajDni(dzisWarszawa(), -90)).not('dane->sklad_waga_kg', 'is', null).order('data', { ascending: false }),
      ]);
      if (anulowano) return;
      setDni((d.data as DzienHyrox[]) || []);
      setAktywnosci((a.data as AktywnoscHyrox[]) || []);
      setProfil((p.data as any) || null);
      setSklad(pomiarySkladu((sk.data as DzienHyrox[]) || []));
      await Promise.all([wczytajPlany(), wczytajSamopoczucie()]);
      if (!anulowano) setLadowanie(false);
    })();
    return () => { anulowano = true; };
  }, [supabase, zawodnik.id, miesiac.od, wczytajPlany, wczytajSamopoczucie, odswiez]);

  const wszystkieDni = useMemo(() => polaczDni(dni, samopoczucie), [dni, samopoczucie]);
  const srTydzien = useMemo(() => sredniaPol(wOkresie(wszystkieDni, tydzien)), [wszystkieDni, tydzien]);
  const sr30 = useMemo(() => sredniaPol(wOkresie(wszystkieDni, miesiac)), [wszystkieDni, miesiac]);
  // „Dziś” = najnowszy dzień z danymi z zegarka (zwykle dzisiejszy; sen i HRV dotyczą ostatniej nocy)
  const ostatniDzien = useMemo(() => {
    const dzis = dzisWarszawa();
    const zDanymi = wszystkieDni.filter(d => d.data <= dzis && Object.keys(d.dane || {}).some(k => k !== 'zones_sec' && k !== 'doms' && k !== 'rpe' && !czyPoleSkladu(k) && d.dane[k] !== null));
    const ost = zDanymi[zDanymi.length - 1];
    if (!ost) return null;
    const dzisiejsze = wszystkieDni.find(d => d.data === ost.data);
    return dzisiejsze || ost;
  }, [wszystkieDni]);
  const srDzis = useMemo(() => sredniaPol(ostatniDzien ? [ostatniDzien] : []), [ostatniDzien]);
  const strefyTydz = useMemo(() => procentStref(wOkresie(dni, tydzien)), [dni, tydzien]);
  const strefy30 = useMemo(() => procentStref(wOkresie(dni, miesiac)), [dni, miesiac]);
  const strefy6tyg = useMemo(() => procentZSekund(profil?.dane?.zone_distribution_6w), [profil]);
  const lista14 = useMemo(() => aktywnosci14Dni(aktywnosci), [aktywnosci]);
  const maDane = dni.length > 0;

  const wyslijPlan = async (plik: File, rodzaj: RodzajPlanu) => {
    setWysylanie(rodzaj);
    setKomunikat(null);
    try {
      const czysta = plik.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_');
      const sciezka = `${zawodnik.id}/${Date.now()}_${czysta}`;
      const { error: errPlik } = await supabase.storage.from(BUCKET).upload(sciezka, plik, { contentType: plik.type || undefined });
      if (errPlik) throw errPlik;
      const { error: errWpis } = await supabase.from('hyrox_plany').insert([{
        klient_id: zawodnik.id, rodzaj, nazwa: plik.name, sciezka, typ_pliku: plik.type || null,
        opis: (rodzaj === 'tydzien' ? opisTygodnia : opisPlanu).trim() || null,
      }]);
      if (errWpis) throw errWpis;
      if (rodzaj === 'makrocykl') setOpisPlanu('');
      await wczytajPlany();
      setKomunikat(rodzaj === 'tydzien' ? 'Plan na tydzień został dodany.' : 'Plan został dodany.');
    } catch (e: any) {
      setKomunikat(`Nie udało się dodać planu: ${e?.message || e}`);
    } finally {
      setWysylanie(null);
    }
  };

  const usunPlan = async (p: Plan) => {
    if (!window.confirm(`Usunąć plan „${p.nazwa || 'plik'}”?`)) return;
    await supabase.storage.from(BUCKET).remove([p.sciezka]);
    await supabase.from('hyrox_plany').delete().eq('id', p.id);
    await wczytajPlany();
  };

  const zapiszSamopoczucie = async (e: React.FormEvent) => {
    e.preventDefault();
    setKomunikat(null);
    const { error } = await supabase.from('hyrox_samopoczucie').upsert([{
      klient_id: zawodnik.id, data: formData, doms: formDoms, rpe: formRpe, notatka: formNotatka.trim() || null, updated_at: new Date().toISOString(),
    }], { onConflict: 'klient_id,data' });
    if (error) { setKomunikat(`Nie udało się zapisać: ${error.message}`); return; }
    setFormNotatka('');
    await wczytajSamopoczucie();
    setKomunikat('Zapisano DOMS i RPE.');
  };

  if (ladowanie) return <div className="p-8 text-center text-xs text-slate-400">Wczytywanie danych zawodnika…</div>;

  const planyMakro = plany.filter(p => (p.rodzaj || 'makrocykl') !== 'tydzien');
  const planyTyg = plany.filter(p => p.rodzaj === 'tydzien');
  const profilD = profil?.dane || {};
  const fmt = (v: any, m = 0) => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? '–' : String(Math.round(Number(v) * Math.pow(10, m)) / Math.pow(10, m)).replace('.', ',');
  const zrodloProgow = (k: 'hr_max' | 'lthr') => ZRODLA_PROGOW[profilD.progi_zrodlo?.[k]] || 'brak informacji';

  // administrator: ręczne HRmax / LTHR (puste pole = znowu wartość z zegarka)
  const ustawProgi = async () => {
    const hr = window.prompt('HRmax (tętno maksymalne). Zostaw puste, aby brać wartość z zegarka:', profilD.reczne_hr_max ? String(profilD.reczne_hr_max) : '');
    if (hr === null) return;
    const lt = window.prompt('LTHR (próg mleczanowy). Zostaw puste, aby brać wartość z zegarka:', profilD.reczne_lthr ? String(profilD.reczne_lthr) : '');
    if (lt === null) return;
    setKomunikat('Zapisuję progi i przeliczam strefy…');
    const res = await authFetch('/api/hyrox/garmin', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ akcja: 'progi', klient_id: zawodnik.id, hr_max: hr.trim() || null, lthr: lt.trim() || null }) });
    const w = await res.json().catch(() => ({ ok: false }));
    setKomunikat(w.ok ? 'Progi zapisane.' : (w.blad || 'Nie udało się zapisać progów.'));
    if (w.ok) setOdswiez(n => n + 1);
  };

  return (
    <div className="space-y-6" data-testid="hyrox-okno">
      {/* NAGŁÓWEK */}
      <div className="bg-gradient-to-r from-sky-950 to-slate-900 p-4 rounded-2xl text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-full overflow-hidden border-2 border-amber-400 bg-sky-900 flex items-center justify-center text-amber-300 font-black text-sm shrink-0">
            {zawodnik.avatarUrl
              ? <img src={zawodnik.avatarUrl} alt="Profil" className="w-full h-full object-cover" />
              : <span className="uppercase">{zawodnik.imie?.[0] || ''}{zawodnik.nazwisko?.[0] || ''}</span>}
          </div>
          <div>
            <div className="text-sm font-black tracking-wide text-amber-400 uppercase">{zawodnik.imie} {zawodnik.nazwisko}</div>
            <div className="text-[11px] text-sky-200">
              Ostatni tydzień: {tydzien.od} – {tydzien.do} • 30 dni: {miesiac.od} – {miesiac.do}
            </div>
          </div>
        </div>
        <button onClick={() => setPokazLegende(true)} className="bg-white/10 hover:bg-white/20 border border-amber-400 text-amber-300 font-black text-xs px-4 py-2 rounded-xl cursor-pointer">
          ? Co oznaczają te wskaźniki
        </button>
      </div>

      {komunikat && <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold rounded-xl px-4 py-2" data-testid="hyrox-komunikat">{komunikat}</div>}

      {/* ZAWODY: ODLICZANIE DO NAJBLIŻSZYCH, START, HISTORIA */}
      <ZawodyZawodnika supabase={supabase} klientId={zawodnik.id} czyAdmin={czyAdmin} />

      {/* PLAN NA NAJBLIŻSZY TYDZIEŃ */}
      <section className="bg-white border-2 border-amber-300 rounded-2xl p-4 shadow-sm space-y-3" data-testid="hyrox-plan-tygodnia">
        <h3 className="text-xs font-black uppercase tracking-wider text-sky-950">🗓️ Plan na najbliższy tydzień</h3>
        {planyTyg.length === 0 ? (
          <p className="text-xs text-slate-400">{czyAdmin ? 'Brak planu na tydzień. Dodaj zdjęcie planu poniżej.' : 'Trener nie dodał jeszcze planu na ten tydzień.'}</p>
        ) : (
          <PlanTygodnia p={planyTyg[0]} czyAdmin={czyAdmin} onUsun={usunPlan} duzy />
        )}
        {planyTyg.length > 1 && (
          <div className="border-t border-slate-100 pt-2">
            <button onClick={() => setPokazStareTygodnie(v => !v)} data-testid="hyrox-plan-tygodnia-poprzednie"
              className="text-[11px] font-bold text-sky-800 underline cursor-pointer">
              {pokazStareTygodnie ? 'Ukryj poprzednie tygodnie' : `Pokaż poprzednie tygodnie (${planyTyg.length - 1})`}
            </button>
            {pokazStareTygodnie && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
                {planyTyg.slice(1).map(p => <PlanTygodnia key={p.id} p={p} czyAdmin={czyAdmin} onUsun={usunPlan} />)}
              </div>
            )}
          </div>
        )}
        {czyAdmin && (
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center border-t border-slate-100 pt-3">
            <input value={opisTygodnia} onChange={e => setOpisTygodnia(e.target.value)} placeholder="Opis, np. Tydzień 06.12 – 12.12" data-testid="hyrox-plan-tygodnia-opis"
              className="flex-1 bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2 text-xs" />
            <label className={`bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-4 py-2 rounded-xl cursor-pointer text-center ${wysylanie ? 'opacity-50 pointer-events-none' : ''}`}>
              {wysylanie === 'tydzien' ? 'Wysyłanie…' : '+ Dodaj zdjęcie planu tygodnia'}
              <input type="file" accept="image/*,application/pdf" className="hidden" data-testid="hyrox-plan-tygodnia-plik"
                onChange={e => { const f = e.target.files?.[0]; if (f) wyslijPlan(f, 'tydzien'); e.target.value = ''; }} />
            </label>
          </div>
        )}
      </section>

      {/* PLIK Z TYGODNIA (EXCEL / PDF) */}
      <EksportTygodnia supabase={supabase} klientId={zawodnik.id} zawodnik={`${zawodnik.imie} ${zawodnik.nazwisko}`.trim()} />

      {/* POŁĄCZENIE Z ZEGARKIEM */}
      <PanelGarmin supabase={supabase} klientId={zawodnik.id} czyAdmin={czyAdmin} onPobrano={() => setOdswiez(n => n + 1)} />
      <PanelFitatu supabase={supabase} klientId={zawodnik.id} dni={dni} onPobrano={() => setOdswiez(n => n + 1)} />
      {/* Strava wyłączona: API Stravy wymaga płatnej subskrypcji. Włączenie: NEXT_PUBLIC_STRAVA_WLACZONA=tak + klucze STRAVA_* w Vercelu */}
      {process.env.NEXT_PUBLIC_STRAVA_WLACZONA === 'tak' && (
        <PanelStrava supabase={supabase} klientId={zawodnik.id} czyAdmin={czyAdmin} onPobrano={() => setOdswiez(n => n + 1)} />
      )}
      <PanelSkrot supabase={supabase} klientId={zawodnik.id} czyAdmin={czyAdmin} onZapisano={() => setOdswiez(n => n + 1)} />

      {/* RODZAJ TRENINGU (personalny / grupowy) – informacja dla trenera AI */}
      {czyAdmin && <RodzajTreningu supabase={supabase} klientId={zawodnik.id} />}

      {/* CEL PRZYGOTOWAŃ (HYROX / BIEG) – przy „Bieg”: historia biegów, rekordy, dane cyklu za zgodą */}
      <PanelBieg supabase={supabase} klientId={zawodnik.id} czyAdmin={czyAdmin} onSzczegoly={setSzczegolyId} />

      {/* ŁĄCZNIK DLA TRENERA AI */}
      {czyAdmin && <PanelLacznik supabase={supabase} klientId={zawodnik.id} />}

      {/* PLAN MAKROCYKLU */}
      <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3" data-testid="hyrox-plany">
        <h3 className="text-xs font-black uppercase tracking-wider text-sky-950">📅 Plan treningowy – makrocykl</h3>
        {planyMakro.length === 0 ? (
          <p className="text-xs text-slate-400">Brak dodanych planów.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {planyMakro.map(p => {
              const obraz = (p.typ_pliku || '').startsWith('image/');
              return (
                <div key={p.id} className="border border-slate-200 rounded-xl p-3 space-y-2">
                  {obraz && p.url && (
                    <a href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt={p.nazwa || 'Plan'} className="w-full max-h-72 object-contain rounded-lg bg-slate-50" /></a>
                  )}
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 truncate">{obraz ? '🖼️' : '📄'} {p.nazwa || 'Plan'}</div>
                      <div className="text-[10px] text-slate-400">Dodano: {new Date(p.created_at).toLocaleDateString('pl-PL')}{p.opis ? ` • ${p.opis}` : ''}</div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {p.url && <a href={p.url} target="_blank" rel="noreferrer" className="bg-sky-50 border border-sky-200 text-sky-800 font-bold px-2.5 py-1 rounded-lg">Otwórz</a>}
                      {czyAdmin && <button onClick={() => usunPlan(p)} className="bg-rose-50 border border-rose-200 text-rose-700 font-bold px-2.5 py-1 rounded-lg cursor-pointer">Usuń</button>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {czyAdmin && (
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center border-t border-slate-100 pt-3">
            <input value={opisPlanu} onChange={e => setOpisPlanu(e.target.value)} placeholder="Opis (opcjonalnie), np. Makrocykl XII–III"
              className="flex-1 bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2 text-xs" />
            <label className={`bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-4 py-2 rounded-xl cursor-pointer text-center ${wysylanie ? 'opacity-50 pointer-events-none' : ''}`}>
              {wysylanie === 'makrocykl' ? 'Wysyłanie…' : '+ Dodaj plan (PDF lub obrazek)'}
              <input type="file" accept="application/pdf,image/*" className="hidden" data-testid="hyrox-plik"
                onChange={e => { const f = e.target.files?.[0]; if (f) wyslijPlan(f, 'makrocykl'); e.target.value = ''; }} />
            </label>
          </div>
        )}
      </section>

      {/* 1. REGENERACJA I TELEMETRIA */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">1. Regeneracja i telemetria dobowa</h3>
          <div className="inline-flex bg-slate-100 border border-slate-200 rounded-xl p-1 text-[11px] font-black" data-testid="hyrox-przelacznik">
            {([['dzis', ostatniDzien ? `Dziś (${ostatniDzien.data.slice(8, 10)}.${ostatniDzien.data.slice(5, 7)})` : 'Dziś'], ['tydzien', 'Średnia tygodnia'], ['miesiac', 'Średnia 30 dni']] as const).map(([k, opis]) => (
              <button key={k} onClick={() => zmienTryb(k)} data-testid={`hyrox-tryb-${k}`}
                className={`px-3 py-1.5 rounded-lg cursor-pointer ${tryb === k ? 'bg-sky-900 text-white shadow' : 'text-slate-600 hover:bg-white'}`}>{opis}</button>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-slate-500 -mt-1">
          {tryb === 'dzis' ? 'Duża liczba: ostatni dzień z zegarka (sen i HRV z ostatniej nocy).' : tryb === 'tydzien' ? `Duża liczba: średnia z ostatniego tygodnia (${tydzien.od} – ${tydzien.do}).` : `Duża liczba: średnia z 30 dni (${miesiac.od} – ${miesiac.do}).`}
          {' '}Pod nią pozostałe okresy; strzałka porównuje z 30 dniami.
        </p>
        {!maDane && <p className="text-xs text-slate-400">Brak danych z zegarka – pojawią się po pierwszym pobraniu z Garmin Connect. DOMS i RPE możesz wpisywać już teraz.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {WSKAZNIKI_DZIENNE.map(w => {
            const zestawy = { dzis: srDzis, tydzien: srTydzien, miesiac: sr30 } as const;
            const glowny = zestawy[tryb];
            const g = glowny[w.klucz] ?? null;
            const m = sr30[w.klucz] ?? null;
            const z = tryb !== 'miesiac' ? zmiana(w, g, m) : null;
            const kolorZmiany = z?.kolor === 'dobry' ? 'text-emerald-600' : z?.kolor === 'zly' ? 'text-rose-600' : 'text-slate-500';
            const pod = w.podpis ? w.podpis(glowny) : null;
            const pozostale = ([['dzis', 'Dziś'], ['tydzien', 'Tydzień'], ['miesiac', '30 dni']] as const).filter(([k]) => k !== tryb);
            return (
              <Karta key={w.klucz} tytul={w.nazwa} wartosc={formatWartosci(w, g)}
                linia2={<>
                  <div>
                    {pozostale.map(([k, opis], i) => (
                      <span key={k}>{i > 0 && ' • '}{opis}: <strong>{formatWartosci(w, zestawy[k][w.klucz] ?? null)}</strong></span>
                    ))}
                  </div>
                  {z && <div className={`font-bold ${kolorZmiany}`}>{z.tekst}</div>}
                  {pod && <div>{pod}</div>}
                </>} />
            );
          })}
        </div>
      </section>

      {/* 2. MODEL OBCIĄŻEŃ */}
      <section className="space-y-3">
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">2. Model obciążeń i wydolność (baza 100 dni)</h3>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <Karta tytul="CTL (forma 42d)" wartosc={fmt(profilD.ctl_42d)} kolor="text-indigo-600" />
          <Karta tytul="ATL (zmęczenie 7d)" wartosc={fmt(profilD.atl_7d)} kolor="text-amber-600" />
          <Karta tytul="TSB (świeżość)" wartosc={profilD.tsb_form != null ? `${Number(profilD.tsb_form) > 0 ? '+' : ''}${fmt(profilD.tsb_form)}` : '–'} kolor="text-emerald-600" />
          <Karta tytul="VO2max / Endurance" wartosc={fmt(profilD.vo2max_running, 1)} dopisek={profilD.endurance_score != null ? `/ ${fmt(profilD.endurance_score)}` : null} />
          <Karta tytul="LTHR / HRmax" wartosc={`${fmt(profilD.lthr_bpm)} / ${fmt(profilD.hr_max)}`}
            linia2={<>
              <div data-testid="hyrox-progi-zrodlo">LTHR: {zrodloProgow('lthr')} • HRmax: {zrodloProgow('hr_max')}</div>
              {czyAdmin && <button onClick={ustawProgi} data-testid="hyrox-progi-ustaw" className="font-bold text-sky-800 underline cursor-pointer">Ustaw ręcznie</button>}
            </>} />
          <Karta tytul="EF & dryf tętna" wartosc={fmt(profilD.avg_running_economy, 3)} dopisek={profilD.avg_cardiac_drift_pct != null ? `(${fmt(profilD.avg_cardiac_drift_pct, 1)}%)` : null} />
        </div>
        <div className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm overflow-x-auto">
          <table className="w-full text-xs min-w-[520px]">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-slate-500 text-left">
                <th className="py-1.5 pr-3">Rozkład intensywności w strefach tętna</th>
                {['Z1', 'Z2', 'Z3', 'Z4', 'Z5'].map(z => <th key={z} className="py-1.5 pr-3 text-amber-600">{z}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[['Ostatni tydzień', strefyTydz], ['Ostatnie 30 dni', strefy30], ['Ostatnie 6 tygodni (profil)', strefy6tyg]].map(([etykieta, wart]) => (
                <tr key={etykieta as string}>
                  <td className="py-1.5 pr-3 font-bold text-slate-700">{etykieta as string}</td>
                  {[0, 1, 2, 3, 4].map(i => <td key={i} className="py-1.5 pr-3 font-mono">{wart ? `${String((wart as number[])[i]).replace('.', ',')}%` : '–'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. AKTYWNOŚCI – 14 DNI */}
      <section className="space-y-3">
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">3. Aktywności – ostatnie 14 dni <span className="normal-case font-bold text-amber-700">(podświetlone: ostatni tydzień)</span></h3>
        <div className="bg-white border border-sky-200 rounded-2xl shadow-sm overflow-x-auto">
          <table className="w-full text-xs min-w-[720px]" data-testid="hyrox-aktywnosci">
            <thead>
              <tr className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 text-left border-b border-slate-200">
                <th className="py-2 px-3">Data</th><th className="py-2 px-3">Aktywność</th><th className="py-2 px-3">Czas</th>
                <th className="py-2 px-3">Dystans</th><th className="py-2 px-3">Tempo</th><th className="py-2 px-3">Tętno śr. / max</th><th className="py-2 px-3">kcal</th><th className="py-2 px-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lista14.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-400">Brak aktywności z ostatnich 14 dni.</td></tr>}
              {lista14.map(a => (
                <tr key={a.zrodlo_id} className={a.ostatniTydzien ? 'bg-amber-50' : ''}>
                  <td className="py-2 px-3 font-mono whitespace-nowrap">{a.data}</td>
                  <td className="py-2 px-3 font-bold text-slate-800">{a.nazwa || a.typ || 'Trening'}{String(a.zrodlo_id || '').startsWith('strava_') && <span className="ml-1.5 text-[9px] font-black uppercase text-[#FC4C02]" data-testid="hyrox-aktywnosc-strava">Strava</span>}</td>
                  <td className="py-2 px-3 font-mono">{formatCzasu(a.czas_s)}</td>
                  <td className="py-2 px-3 font-mono">{a.dystans_m ? `${(a.dystans_m / 1000).toFixed(2).replace('.', ',')} km` : '–'}</td>
                  <td className="py-2 px-3 font-mono">{tempoNaKm(a.czas_s, a.dystans_m)}</td>
                  <td className="py-2 px-3 font-mono">{a.tetno_sr ?? '–'} / {a.tetno_max ?? '–'}</td>
                  <td className="py-2 px-3 font-mono">{a.kalorie ?? '–'}</td>
                  <td className="py-2 px-3"><button onClick={() => setSzczegolyId(a.zrodlo_id)} data-testid="hyrox-aktywnosc-szczegoly" className="bg-sky-900 hover:bg-sky-950 text-white font-bold px-2.5 py-1 rounded-lg cursor-pointer whitespace-nowrap">Szczegóły</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* SKŁAD CIAŁA */}
      <section className="space-y-3" data-testid="hyrox-sklad">
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">4. Waga i skład ciała (Garmin) <span className="normal-case font-bold text-slate-400">– ostatni pomiar i zmiana w ciągu ok. 30 dni</span></h3>
        {sklad.length === 0 ? (
          <div className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm text-xs text-slate-400">Brak pomiarów z ostatnich 90 dni (waga Garmin Index albo wpis wagi w Garmin Connect).</div>
        ) : (<>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {POLA_SKLADU.filter(pole => typeof sklad[0].dane[pole.klucz] === 'number').map(pole => {
              const z = zmianaSkladu(sklad, pole.klucz);
              const kolor = z === null || z === 0 || pole.lepiejWiecej == null ? 'text-slate-500' : (z > 0) === pole.lepiejWiecej ? 'text-emerald-600' : 'text-rose-600';
              return (
                <Karta key={pole.klucz} tytul={pole.nazwa} wartosc={`${fmt(sklad[0].dane[pole.klucz], pole.m)}${pole.jedn ? ` ${pole.jedn}` : ''}`}
                  linia2={<>
                    <div>pomiar: {sklad[0].data}</div>
                    {z !== null && <div className={`font-bold ${kolor}`}>{z > 0 ? '+' : ''}{fmt(z, 1)}{pole.jedn ? ` ${pole.jedn}` : ''} w ok. 30 dni</div>}
                  </>} />
              );
            })}
          </div>
          <div className="bg-white border border-sky-200 rounded-2xl shadow-sm overflow-x-auto">
            <table className="w-full text-xs min-w-[620px]" data-testid="hyrox-sklad-tabela">
              <thead>
                <tr className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 text-left border-b border-slate-200">
                  <th className="py-2 px-3">Data</th>
                  {POLA_SKLADU.filter(pole => sklad.some(x => typeof x.dane[pole.klucz] === 'number')).map(pole => <th key={pole.klucz} className="py-2 px-3">{pole.nazwa}{pole.jedn ? ` (${pole.jedn})` : ''}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(wszystkieSklad ? sklad : sklad.slice(0, NA_WIERZCHU_SKLADU)).map(x => (
                  <tr key={x.data} data-testid="hyrox-sklad-wiersz">
                    <td className="py-1.5 px-3 font-mono whitespace-nowrap">{x.data}</td>
                    {POLA_SKLADU.filter(pole => sklad.some(y => typeof y.dane[pole.klucz] === 'number')).map(pole => <td key={pole.klucz} className="py-1.5 px-3 font-mono">{fmt(x.dane[pole.klucz], pole.m)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sklad.length > NA_WIERZCHU_SKLADU && (
            <button onClick={() => setWszystkieSklad(w => !w)} data-testid="hyrox-sklad-rozwin"
              className="text-[11px] font-bold text-sky-800 underline cursor-pointer">
              {wszystkieSklad ? `▲ Zwiń do ${NA_WIERZCHU_SKLADU} ostatnich pomiarów` : `▼ Pokaż starsze pomiary (${sklad.length - NA_WIERZCHU_SKLADU})`}
            </button>
          )}
        </>)}
      </section>

      {/* PLIKI I ZRZUTY OD ZAWODNIKA */}
      <PlikiZawodnika supabase={supabase} klientId={zawodnik.id} czyAdmin={czyAdmin} />

      {/* DOMS / RPE – zawodnik widzi tylko, gdy administrator nie wyłączył; administrator zawsze widzi przełącznik */}
      {czyAdmin && !pokazSamopoczucie && (
        <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2" data-testid="hyrox-samopoczucie-wylaczone">
          <p className="text-xs text-slate-500"><strong className="text-sky-950">💪 DOMS i RPE dnia</strong> – sekcja wyłączona dla zawodnika (zawodnik opisuje samopoczucie trenerowi AI).</p>
          <button onClick={przelaczSamopoczucie} data-testid="hyrox-samopoczucie-przelacz" className="bg-sky-50 border border-sky-200 text-sky-900 font-bold text-xs px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap">Włącz zawodnikowi</button>
        </section>
      )}
      {pokazSamopoczucie && (
      <section className="bg-white border border-sky-200 rounded-2xl p-4 shadow-sm space-y-3" data-testid="hyrox-samopoczucie">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-black uppercase tracking-wider text-sky-950">💪 DOMS i RPE dnia (wpisuje zawodnik)</h3>
          {czyAdmin && <button onClick={przelaczSamopoczucie} data-testid="hyrox-samopoczucie-przelacz" className="bg-sky-50 border border-sky-200 text-sky-900 font-bold text-[11px] px-3 py-1 rounded-lg cursor-pointer whitespace-nowrap">Wyłącz zawodnikowi</button>}
        </div>
        <form onSubmit={zapiszSamopoczucie} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end text-xs">
          <label className="space-y-1"><span className="font-bold text-slate-600">Dzień</span>
            <input type="date" value={formData} max={dzisWarszawa()} onChange={e => setFormData(e.target.value)} className="w-full bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2" />
          </label>
          <label className="space-y-1"><span className="font-bold text-slate-600">DOMS (zakwasy): <strong>{formDoms}</strong></span>
            <input type="range" min={1} max={10} value={formDoms} onChange={e => setFormDoms(Number(e.target.value))} className="w-full accent-amber-500" data-testid="hyrox-doms" />
          </label>
          <label className="space-y-1"><span className="font-bold text-slate-600">RPE (ciężkość dnia): <strong>{formRpe}</strong></span>
            <input type="range" min={1} max={10} value={formRpe} onChange={e => setFormRpe(Number(e.target.value))} className="w-full accent-amber-500" />
          </label>
          <label className="space-y-1"><span className="font-bold text-slate-600">Notatka</span>
            <input value={formNotatka} onChange={e => setFormNotatka(e.target.value)} placeholder="np. plecy po drążku" className="w-full bg-sky-50/60 border border-sky-200 rounded-xl px-3 py-2" />
          </label>
          <button type="submit" className="bg-sky-900 hover:bg-sky-950 text-white font-black px-4 py-2.5 rounded-xl cursor-pointer">Zapisz</button>
        </form>
        {samopoczucie.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[420px]">
              <thead><tr className="text-[10px] uppercase tracking-wider text-slate-500 text-left"><th className="py-1 pr-3">Dzień</th><th className="py-1 pr-3">DOMS</th><th className="py-1 pr-3">RPE</th><th className="py-1">Notatka</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {samopoczucie.slice(0, 14).map(s => (
                  <tr key={s.data} className={s.data >= tydzien.od && s.data <= tydzien.do ? 'bg-amber-50' : ''}>
                    <td className="py-1 pr-3 font-mono">{s.data}</td>
                    <td className={`py-1 pr-3 font-bold ${(s.doms ?? 0) >= 7 ? 'text-rose-600' : ''}`}>{s.doms ?? '–'}</td>
                    <td className="py-1 pr-3 font-bold">{s.rpe ?? '–'}</td>
                    <td className="py-1 text-slate-600">{s.notatka || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {szczegolyId && <SzczegolyAktywnosci klientId={zawodnik.id} zrodloId={szczegolyId} onZamknij={zamknijSzczegoly} />}
      {pokazLegende && <Legenda onZamknij={() => setPokazLegende(false)} />}
    </div>
  );
}
