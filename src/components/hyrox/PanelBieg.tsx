"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- dane z zegarka to dowolny JSON z bazy */

// HYROX – cel przygotowań (HYROX / Bieg). Przy „Bieg”: historia biegów z Garmina (długie biegi z całej historii,
// tygodnie z 6 miesięcy), rekordy, VO2max, Hill Score i zgoda zawodniczki na dane cyklu.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PROG_DLUGIEGO_BIEGU_M, tygodnieBiegowe, tempoTekst, czasTekst, type KilometrBiegu } from '@/lib/biegi';
import { dzisWarszawa, dodajDni } from '@/lib/hyrox';

type Props = { supabase: SupabaseClient; klientId: number; czyAdmin: boolean; onSzczegoly: (id: string) => void };

const POLA = 'zrodlo_id, data, typ, nazwa, dystans_m, czas_s, tetno_sr, tetno_max, przewyzszenie_plus, przewyzszenie_minus, kilometry, zwolnienie, pogoda, szczegoly_v, pot:dane->waterEstimated, temp_min:dane->minTemperature, temp_max:dane->maxTemperature';
const POLA_KROTKIE = 'data, dystans_m, czas_s, przewyzszenie_plus';
const n = (v: any, m = 0) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? '–' : String(Math.round(Number(v) * 10 ** m) / 10 ** m).replace('.', ','));
const km = (m: any) => (Number(m) > 0 ? (Number(m) / 1000).toFixed(2).replace('.', ',') : '–');
const dataPL = (d: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '–');

function pogodaTekst(b: any): string {
  const p = b.pogoda || {};
  const cz: string[] = [];
  if (p.temp_c != null) cz.push(`${n(p.temp_c, 1)}°C`);
  if (p.wilgotnosc_proc != null) cz.push(`${n(p.wilgotnosc_proc)}%`);
  if (p.wiatr_kmh != null) cz.push(`wiatr ${n(p.wiatr_kmh)} km/h`);
  if (!cz.length && (b.temp_min != null || b.temp_max != null)) cz.push(`zegarek ${n(b.temp_min)}–${n(b.temp_max)}°C`);
  return cz.length ? cz.join(', ') : '–';
}

function TabelaKilometrow({ kml }: { kml: KilometrBiegu[] }) {
  return (
    <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
      <table className="w-full text-[11px] min-w-[640px]" data-testid="bieg-kilometry">
        <thead className="bg-slate-50 text-slate-500 text-left">
          <tr><th className="py-1.5 px-2">km</th><th className="py-1.5 px-2">Czas</th><th className="py-1.5 px-2">Tempo</th><th className="py-1.5 px-2">Tętno śr/max</th><th className="py-1.5 px-2">Podbieg / zbieg (m)</th><th className="py-1.5 px-2">Kadencja</th><th className="py-1.5 px-2">Wysokość</th></tr>
        </thead>
        <tbody>
          {kml.map(k => (
            <tr key={k.km} className="border-t border-slate-100" data-testid="bieg-km-wiersz">
              <td className="py-1 px-2 font-bold">{k.km}{k.d < 950 ? ` (${k.d} m)` : ''}</td>
              <td className="py-1 px-2 font-mono">{czasTekst(k.t)}</td>
              <td className="py-1 px-2 font-mono">{tempoTekst(k.tempo)}</td>
              <td className="py-1 px-2 font-mono">{n(k.hr)}/{n(k.hrMax)}</td>
              <td className="py-1 px-2 font-mono">+{k.plus} / −{k.minus}</td>
              <td className="py-1 px-2 font-mono">{n(k.kad)}</td>
              <td className="py-1 px-2 font-mono">{n(k.wys)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const NA_WIERZCHU_DLUGICH = 5; // ostatnie długie biegi na wierzchu, reszta po „Pokaż wszystkie”

export default function PanelBieg({ supabase, klientId, czyAdmin, onSzczegoly }: Props) {
  const [wczytano, setWczytano] = useState(false);
  const [brakKolumn, setBrakKolumn] = useState(false);
  const [cel, setCel] = useState<'hyrox' | 'bieg'>('hyrox');
  const [zgoda, setZgoda] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const [dlugie, setDlugie] = useState<any[]>([]);
  const [krotkie, setKrotkie] = useState<any[]>([]);
  const [profil, setProfil] = useState<any>({});
  const [otwarty, setOtwarty] = useState<string | null>(null);
  const [wszystkieTyg, setWszystkieTyg] = useState(false);
  const [dlugieOtwarte, setDlugieOtwarte] = useState(true);
  const [wszystkieDlugie, setWszystkieDlugie] = useState(false);
  const [zapis, setZapis] = useState(false);
  const [komunikat, setKomunikat] = useState<string | null>(null);
  const [odswiez, setOdswiez] = useState(0);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const { data, error } = await supabase.from('hyrox_zawodnicy').select('cel_przygotowan, cykl_zgoda').eq('klient_id', klientId).maybeSingle();
      if (anulowano) return;
      if (error) { setBrakKolumn(true); setWczytano(true); return; }
      const c = data?.cel_przygotowan === 'bieg' ? 'bieg' : 'hyrox';
      setCel(c);
      setZgoda(!!data?.cykl_zgoda);
      if (c === 'bieg') {
        const [st, dl, kr, pr] = await Promise.all([
          supabase.rpc('hyrox_biegi_status', { p_klient_id: klientId }),
          supabase.from('hyrox_biegi').select(POLA).eq('klient_id', klientId).gte('dystans_m', PROG_DLUGIEGO_BIEGU_M).order('start_at', { ascending: false }).limit(300),
          supabase.from('hyrox_biegi').select(POLA_KROTKIE).eq('klient_id', klientId).gte('data', dodajDni(dzisWarszawa(), -190)).limit(1000),
          supabase.from('hyrox_profil').select('dane').eq('klient_id', klientId).maybeSingle(),
        ]);
        if (anulowano) return;
        setStatus(st.data || null);
        setDlugie((dl.data as any[]) || []);
        setKrotkie((kr.data as any[]) || []);
        setProfil((pr.data as any)?.dane || {});
      }
      setWczytano(true);
    })();
    return () => { anulowano = true; };
  }, [supabase, klientId, odswiez]);

  const wybierzCel = async (c: 'hyrox' | 'bieg') => {
    if (c === cel || zapis) return;
    setZapis(true); setKomunikat(null);
    const { error } = await supabase.from('hyrox_zawodnicy').update({ cel_przygotowan: c, updated_at: new Date().toISOString() }).eq('klient_id', klientId);
    setZapis(false);
    if (error) { setKomunikat(`Nie udało się zapisać: ${error.message}`); return; }
    setCel(c);
    setKomunikat(c === 'bieg' ? 'Zapisano: przygotowania do biegu. Historia biegów z Garmina dociąga się automatycznie co 5 minut.' : 'Zapisano: przygotowania do HYROX.');
    setOdswiez(x => x + 1);
  };

  const zmienZgode = async (z: boolean) => {
    if (zapis) return;
    if (z && !confirm('Włączyć pobieranie danych cyklu z Garmin Connect? Zobaczy je tylko trener (administrator) i trener AI w Twoim łączniku. Możesz to wyłączyć w każdej chwili – wtedy dane zostaną usunięte z aplikacji.')) return;
    if (!z && !confirm('Wyłączyć dane cyklu? Pobrane dane cyklu zostaną usunięte z aplikacji.')) return;
    setZapis(true); setKomunikat(null);
    const { error } = await supabase.rpc('hyrox_cykl_zgoda', { p_klient_id: klientId, p_zgoda: z });
    setZapis(false);
    if (error) { setKomunikat(`Nie udało się zapisać: ${error.message}`); return; }
    setZgoda(z);
    setKomunikat(z ? 'Zgoda zapisana – dane cyklu pobiorą się przy najbliższym pobieraniu biegów.' : 'Dane cyklu wyłączone i usunięte.');
  };

  const tygodnie = useMemo(() => tygodnieBiegowe(krotkie, dodajDni(dzisWarszawa(), -182), dzisWarszawa()), [krotkie]);
  const rekordy: any[] = Array.isArray(profil.rekordy) ? profil.rekordy : [];
  const otworz = useCallback((id: string) => setOtwarty(o => (o === id ? null : id)), []);

  if (!wczytano || brakKolumn) return null;
  if (!czyAdmin && cel !== 'bieg') return null;

  return (
    <section className="bg-white border border-emerald-200 rounded-2xl p-4 shadow-sm space-y-4" data-testid="hyrox-bieg">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-black uppercase tracking-wider text-emerald-900">🏃 Cel przygotowań{cel === 'bieg' ? ' – bieg' : ''}</h3>
          <p className="text-[11px] text-slate-500">{cel === 'bieg' ? 'Historia biegów z Garmina: wszystkie biegi z 12 miesięcy i biegi od 20 km z całej historii zegarka.' : 'Przy „Bieg” aplikacja pobiera z Garmina historię biegów (kilometry, przewyższenia, pogoda) dla trenera AI.'}</p>
        </div>
        {czyAdmin && (
          <div className="inline-flex bg-slate-100 border border-slate-200 rounded-xl p-1 text-[11px] font-black" data-testid="hyrox-cel-przelacznik">
            {(['hyrox', 'bieg'] as const).map(c => (
              <button key={c} onClick={() => wybierzCel(c)} disabled={zapis} data-testid={`hyrox-cel-${c}`}
                className={`px-3 py-1.5 rounded-lg cursor-pointer ${cel === c ? 'bg-emerald-700 text-white' : 'text-slate-600'}`}>{c === 'hyrox' ? 'HYROX' : 'Bieg'}</button>
            ))}
          </div>
        )}
      </div>
      {komunikat && <div className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2" data-testid="hyrox-bieg-komunikat">{komunikat}</div>}

      {cel === 'bieg' && (
        <>
          <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2" data-testid="bieg-status">
            {!status?.polaczono ? 'Połącz konto Garmin (wyżej), żeby pobrać historię biegów.' : (
              <>Biegów w aplikacji: <b>{status.liczba ?? 0}</b> (od 20 km: <b>{status.dlugich ?? 0}</b>, z kilometrami: {status.z_kilometrami ?? 0})
                {status.najstarszy ? ` • najstarszy: ${dataPL(status.najstarszy)}` : ''} • {status.gotowe ? 'historia kompletna' : status.historia_ok ? 'liczę kilometry…' : 'dociągam historię zegarka (co 5 minut)…'}
                {status.blad ? <span className="text-rose-700"> • ostatni błąd: {status.blad}</span> : null}</>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]" data-testid="bieg-wydolnosc">
            <div className="border border-slate-200 rounded-xl p-2"><div className="font-black text-slate-500 uppercase">VO2max</div><div className="text-lg font-black text-sky-950">{n(profil.vo2max_running, 1)}</div>{profil.vo2max_data && <div className="text-slate-400">{dataPL(profil.vo2max_data)}</div>}</div>
            <div className="border border-slate-200 rounded-xl p-2"><div className="font-black text-slate-500 uppercase">Hill Score</div><div className="text-lg font-black text-sky-950">{n(profil.hill_score)}</div>{profil.hill_score_sila != null && <div className="text-slate-400">siła {n(profil.hill_score_sila)} • wytrz. {n(profil.hill_score_wytrzymalosc)}</div>}</div>
            {rekordy.slice(0, 6).map(r => (
              <div key={r.typ} className="border border-slate-200 rounded-xl p-2" data-testid="bieg-rekord"><div className="font-black text-slate-500 uppercase">Rekord: {r.nazwa}</div><div className="text-lg font-black text-sky-950">{r.jedn === 'm' ? `${km(r.wartosc)} km` : czasTekst(r.wartosc)}</div>{r.data && <div className="text-slate-400">{dataPL(r.data)}</div>}</div>
            ))}
          </div>

          <div className="space-y-2">
            <button onClick={() => setDlugieOtwarte(o => !o)} data-testid="bieg-dlugie-zwin"
              className="w-full flex items-center justify-between gap-2 text-left cursor-pointer">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-600">Długie biegi (od 20 km) – cała historia{dlugie.length ? ` (${dlugie.length})` : ''}</h4>
              <span className="text-[11px] font-bold text-sky-800">{dlugieOtwarte ? '▲ Zwiń' : '▼ Rozwiń'}</span>
            </button>
            {!dlugieOtwarte ? null : dlugie.length === 0 ? (
              <div className="text-[11px] text-slate-500" data-testid="bieg-dlugie-brak">Brak biegów od 20 km (albo historia jeszcze się dociąga).</div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs min-w-[900px]" data-testid="bieg-dlugie">
                  <thead className="bg-slate-50 text-slate-500 text-left text-[11px]">
                    <tr><th className="py-2 px-2">Data</th><th className="py-2 px-2">Bieg</th><th className="py-2 px-2">km</th><th className="py-2 px-2">Czas</th><th className="py-2 px-2">Tempo</th><th className="py-2 px-2">Przewyższenie +/−</th><th className="py-2 px-2">Tętno</th><th className="py-2 px-2">Pogoda</th><th className="py-2 px-2">Pot</th><th className="py-2 px-2">Zwolnienie</th><th className="py-2 px-2"></th></tr>
                  </thead>
                  <tbody>
                    {(wszystkieDlugie ? dlugie : dlugie.slice(0, NA_WIERZCHU_DLUGICH)).map(b => {
                      const z = b.zwolnienie || null;
                      const kml: KilometrBiegu[] = Array.isArray(b.kilometry) ? b.kilometry : [];
                      return (
                        <React.Fragment key={b.zrodlo_id}>
                          <tr className="border-t border-slate-100" data-testid="bieg-dlugi-wiersz">
                            <td className="py-1.5 px-2 whitespace-nowrap">{dataPL(b.data)}</td>
                            <td className="py-1.5 px-2 font-bold">{b.nazwa}</td>
                            <td className="py-1.5 px-2 font-mono">{km(b.dystans_m)}</td>
                            <td className="py-1.5 px-2 font-mono">{czasTekst(b.czas_s)}</td>
                            <td className="py-1.5 px-2 font-mono">{b.czas_s && b.dystans_m ? tempoTekst(b.czas_s / (b.dystans_m / 1000)) : '–'}</td>
                            <td className="py-1.5 px-2 font-mono">+{n(b.przewyzszenie_plus)} / −{n(b.przewyzszenie_minus)}</td>
                            <td className="py-1.5 px-2 font-mono">{n(b.tetno_sr)}/{n(b.tetno_max)}</td>
                            <td className="py-1.5 px-2">{pogodaTekst(b)}</td>
                            <td className="py-1.5 px-2 font-mono">{b.pot != null ? `${n(b.pot)} ml` : '–'}</td>
                            <td className="py-1.5 px-2" data-testid="bieg-zwolnienie">{!b.szczegoly_v ? 'liczy się…' : z ? (z.od_km ? `od ${z.od_km}. km` : 'bez wyraźnego') : '–'}</td>
                            <td className="py-1.5 px-2 whitespace-nowrap space-x-1">
                              <button onClick={() => otworz(b.zrodlo_id)} disabled={!kml.length} data-testid="bieg-kilometry-przycisk" className="bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold px-2 py-1 rounded-lg cursor-pointer disabled:opacity-40">Kilometry</button>
                              <button onClick={() => onSzczegoly(b.zrodlo_id)} data-testid="bieg-szczegoly" className="bg-sky-900 hover:bg-sky-950 text-white font-bold px-2 py-1 rounded-lg cursor-pointer">Wykresy</button>
                            </td>
                          </tr>
                          {otwarty === b.zrodlo_id && kml.length > 0 && (
                            <tr><td colSpan={11} className="p-2 bg-slate-50 space-y-2">
                              {z && <div className="text-[11px] text-slate-600">Tempo na początku (mediana 1/3): <b>{tempoTekst(z.tempo_ref_s_km)} /km</b>{z.spadek_konc_proc != null ? ` • końcówka ${z.spadek_konc_proc > 0 ? '+' : ''}${n(z.spadek_konc_proc, 1)}% (tempo skorygowane o podbiegi)` : ''}{z.pierwsza_polowa_s ? ` • połowy: ${czasTekst(z.pierwsza_polowa_s)} / ${czasTekst(z.druga_polowa_s)}` : ''}{z.tetno_przed ? ` • tętno przed/po zwolnieniu: ${z.tetno_przed}/${z.tetno_po}` : ''}</div>}
                              <TabelaKilometrow kml={kml} />
                            </td></tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {dlugieOtwarte && dlugie.length > NA_WIERZCHU_DLUGICH && (
              <button onClick={() => setWszystkieDlugie(w => !w)} data-testid="bieg-dlugie-wszystkie" className="text-[11px] font-bold text-sky-800 underline cursor-pointer">
                {wszystkieDlugie ? `Pokaż tylko ${NA_WIERZCHU_DLUGICH} ostatnich` : `Pokaż wszystkie (${dlugie.length})`}
              </button>
            )}
          </div>

          <div className="space-y-2">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-600">Tygodnie biegowe – ostatnie 6 miesięcy (nd–sb)</h4>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs min-w-[520px]" data-testid="bieg-tygodnie">
                <thead className="bg-slate-50 text-slate-500 text-left text-[11px]">
                  <tr><th className="py-2 px-2">Tydzień od</th><th className="py-2 px-2">Biegi</th><th className="py-2 px-2">km</th><th className="py-2 px-2">Czas</th><th className="py-2 px-2">Przewyższenie +</th><th className="py-2 px-2">Najdłuższy</th></tr>
                </thead>
                <tbody>
                  {(wszystkieTyg ? tygodnie : tygodnie.slice(0, 8)).map(t => (
                    <tr key={t.od} className="border-t border-slate-100" data-testid="bieg-tydzien">
                      <td className="py-1.5 px-2">{dataPL(t.od)}</td><td className="py-1.5 px-2">{t.biegi}</td><td className="py-1.5 px-2 font-mono">{n(t.km, 1)}</td>
                      <td className="py-1.5 px-2 font-mono">{czasTekst(t.czas_s)}</td><td className="py-1.5 px-2 font-mono">{t.plus} m</td><td className="py-1.5 px-2 font-mono">{t.najdluzszy_km ? `${n(t.najdluzszy_km, 1)} km` : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {tygodnie.length > 8 && (
              <button onClick={() => setWszystkieTyg(w => !w)} data-testid="bieg-tygodnie-rozwin" className="text-[11px] font-bold text-sky-800 underline cursor-pointer">
                {wszystkieTyg ? 'Zwiń' : `Pokaż wszystkie (${tygodnie.length})`}
              </button>
            )}
          </div>

          <div className="border border-rose-200 bg-rose-50/40 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2" data-testid="bieg-cykl">
            <div className="text-[11px] text-slate-600">
              <div className="font-black text-rose-900 uppercase tracking-wider">Dane cyklu (Garmin Connect)</div>
              {czyAdmin
                ? (zgoda ? 'Zawodniczka wyraziła zgodę – dane cyklu trafiają do trenera AI.' : 'Brak zgody. Zgodę może włączyć tylko sama zawodniczka w swojej zakładce HYROX.')
                : 'Opcjonalnie: pomagają rozkładać mocniejsze tygodnie. Widzi je tylko trener i trener AI w Twoim łączniku.'}
            </div>
            {(!czyAdmin || zgoda) && (
              <button onClick={() => zmienZgode(!zgoda)} disabled={zapis} data-testid="bieg-cykl-przelacz"
                className={`font-bold text-[11px] px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap border ${zgoda ? 'bg-white border-rose-300 text-rose-800' : 'bg-rose-700 border-rose-700 text-white'}`}>
                {zgoda ? 'Wyłącz dane cyklu' : 'Zgadzam się – włącz'}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
