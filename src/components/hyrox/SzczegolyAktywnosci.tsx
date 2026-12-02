"use client";

// HYROX – okno „Szczegóły” jednej aktywności: podsumowanie, wykresy (tętno, tempo, wysokość, kadencja, moc),
// czas w strefach tętna, okrążenia i serie siłowe. Dane pobierane z Garmina na żądanie.
import React, { useEffect, useMemo, useState } from 'react';
import { authFetch } from '@/lib/authFetch';
import { formatCzasu } from '@/lib/hyrox';
import type { SzczegolyAktywnosci as Dane } from '@/lib/garmin/szczegoly';

// biegi i chodzenie: tempo min/km; rower, wiosłowanie, inne: prędkość km/h (tak samo jak na serwerze)
const czyTempo = (typ: string) => /run|walk|hik|treadmill/i.test(typ || '');

const KOLORY_STREF = ['#94a3b8', '#38bdf8', '#22c55e', '#f59e0b', '#e11d48'];
const tempoTxt = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(Math.min(59, Math.round(s % 60))).padStart(2, '0')}` : '–');

type Wykres = { tytul: string; wartosci: (number | null)[]; kolor: string; jedn: string; format?: (v: number) => string; odwroc?: boolean; progi?: { od: number; kolor: string }[] };

function WykresLinii({ t, w }: { t: number[]; w: Wykres }) {
  const [kursor, setKursor] = useState<number | null>(null);
  const W = 800, H = 180, L = 44, P = 8, G = 10, D = 22;
  const pkt = w.wartosci.map((v, i) => ({ i, v })).filter(p => p.v !== null && Number.isFinite(p.v)) as { i: number; v: number }[];
  if (pkt.length < 2) return null;
  // zakres bez skrajnych 1% (np. przystanki przy tempie)
  const posort = pkt.map(p => p.v).sort((a, b) => a - b);
  let min = posort[Math.floor(posort.length * 0.01)], max = posort[Math.ceil(posort.length * 0.99) - 1];
  if (w.progi) for (const p of w.progi) if (p.od > min - 15 && p.od < max + 15) { min = Math.min(min, p.od); max = Math.max(max, p.od); }
  if (max - min < 1) { max += 1; min -= 1; }
  const zapas = (max - min) * 0.05; min -= zapas; max += zapas;
  const tMax = t[t.length - 1] || t.length;
  const x = (i: number) => L + ((t[i] ?? i) / tMax) * (W - L - P);
  const y = (v: number) => {
    const c = Math.min(max, Math.max(min, v));
    const u = (c - min) / (max - min);
    return G + (w.odwroc ? u : 1 - u) * (H - G - D);
  };
  let sciezka = '';
  let poprz = -2;
  for (const p of pkt) { sciezka += `${p.i === poprz + 1 ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)} `; poprz = p.i; }
  const fmt = w.format || ((v: number) => String(Math.round(v)));
  const osY = [0, 0.5, 1].map(u => min + u * (max - min));
  const osX = [0, 0.25, 0.5, 0.75, 1].map(u => u * tMax);
  const ruch = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const xs = ((e.clientX - r.left) / r.width) * W;
    const tt = ((xs - L) / (W - L - P)) * tMax;
    let best = pkt[0];
    for (const p of pkt) if (Math.abs((t[p.i] ?? p.i) - tt) < Math.abs((t[best.i] ?? best.i) - tt)) best = p;
    setKursor(best.i);
  };
  const wsk = kursor !== null ? w.wartosci[kursor] : null;
  return (
    <div className="bg-white border border-sky-200 rounded-2xl p-3 shadow-sm">
      <div className="flex justify-between text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
        <span>{w.tytul}</span>
        {kursor !== null && wsk !== null && <span className="normal-case text-slate-700">{formatCzasu(t[kursor] || 0)} • <strong>{fmt(wsk)}</strong> {w.jedn}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto touch-none" onPointerMove={ruch} onPointerLeave={() => setKursor(null)} role="img" aria-label={w.tytul}>
        {w.progi?.map((p, i) => p.od > min && p.od < max && (
          <g key={i}>
            <line x1={L} x2={W - P} y1={y(p.od)} y2={y(p.od)} stroke={p.kolor} strokeDasharray="4 4" strokeWidth={1} />
            <text x={W - P} y={y(p.od) - 2} fontSize={9} textAnchor="end" fill={p.kolor}>Z{i + 2}</text>
          </g>
        ))}
        {osY.map((v, i) => (
          <g key={i}>
            <line x1={L} x2={W - P} y1={y(v)} y2={y(v)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={L - 4} y={y(v) + 3} fontSize={10} textAnchor="end" fill="#64748b">{fmt(v)}</text>
          </g>
        ))}
        {osX.map((tt, i) => <text key={i} x={L + (tt / tMax) * (W - L - P)} y={H - 6} fontSize={10} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'} fill="#64748b">{formatCzasu(Math.round(tt)) === '–' ? '0:00' : formatCzasu(Math.round(tt))}</text>)}
        <path d={sciezka} fill="none" stroke={w.kolor} strokeWidth={1.6} strokeLinejoin="round" />
        {kursor !== null && <line x1={x(kursor)} x2={x(kursor)} y1={G} y2={H - D} stroke="#0f172a" strokeWidth={1} opacity={0.4} />}
      </svg>
    </div>
  );
}

export default function SzczegolyAktywnosci({ klientId, zrodloId, onZamknij }: { klientId: number; zrodloId: string; onZamknij: () => void }) {
  const [dane, setDane] = useState<Dane | null>(null);
  const [blad, setBlad] = useState<string | null>(null);

  useEffect(() => {
    let anulowano = false;
    (async () => {
      const res = await authFetch('/api/hyrox/aktywnosc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ klient_id: klientId, id: zrodloId }) });
      const w = await res.json().catch(() => ({ ok: false }));
      if (anulowano) return;
      if (w.ok) setDane(w.szczegoly); else setBlad(w.blad || 'Nie udało się wczytać szczegółów.');
    })();
    return () => { anulowano = true; };
  }, [klientId, zrodloId]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onZamknij(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onZamknij]);

  const wykresy = useMemo<Wykres[]>(() => {
    const s = dane?.seria;
    if (!s) return [];
    const progi = dane?.strefy.filter(z => z.strefa >= 2 && z.od_bpm).map(z => ({ od: z.od_bpm as number, kolor: KOLORY_STREF[z.strefa - 1] }));
    return [
      { tytul: 'Tętno', wartosci: s.tetno, kolor: '#e11d48', jedn: 'bpm', progi },
      czyTempo(dane?.typ || '')
        ? { tytul: 'Tempo', wartosci: s.tempo.map(v => (v && v < 1200 ? v : null)), kolor: '#0369a1', jedn: '/km', format: tempoTxt, odwroc: true }
        : { tytul: 'Prędkość', wartosci: (s.predkosc || []).map(v => (v && v > 0 ? v : null)), kolor: '#0369a1', jedn: 'km/h', format: (v: number) => v.toFixed(1).replace('.', ',') },
      { tytul: 'Wysokość', wartosci: s.wysokosc, kolor: '#65a30d', jedn: 'm' },
      { tytul: 'Kadencja', wartosci: s.kadencja, kolor: '#7c3aed', jedn: 'kr/min' },
      { tytul: 'Moc', wartosci: s.moc, kolor: '#d97706', jedn: 'W' },
    ].filter(w => w.wartosci.filter(v => v !== null && v > 0).length > 5);
  }, [dane]);

  const sumaStref = dane?.strefy.reduce((a, z) => a + z.czas_s, 0) || 0;

  return (
    <div className="fixed inset-0 z-[150] bg-slate-950/60 flex items-start justify-center p-2 sm:p-6 overflow-y-auto" onClick={onZamknij} data-testid="hyrox-szczegoly">
      <div className="bg-slate-50 rounded-2xl shadow-xl w-full max-w-4xl p-4 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-sky-950">{dane?.nazwa || 'Szczegóły aktywności'}</h3>
            {dane && <div className="text-xs text-slate-500">{dane.start ? new Date(dane.start).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'full', timeStyle: 'short' }) : ''}{dane.typ ? ` • ${dane.typ.replace(/_/g, ' ')}` : ''}</div>}
          </div>
          <button onClick={onZamknij} className="bg-white border border-slate-300 font-black px-3 py-1.5 rounded-xl text-xs cursor-pointer">Zamknij ✕</button>
        </div>

        {!dane && !blad && <div className="p-8 text-center text-sm text-slate-500">Pobieram szczegóły z Garmina…</div>}
        {blad && <div className="bg-rose-50 border border-rose-200 text-rose-800 font-bold rounded-xl px-3 py-2 text-xs">{blad}</div>}
        {dane?.uwaga && <div className="bg-amber-50 border border-amber-200 text-amber-900 font-bold rounded-xl px-3 py-2 text-xs">{dane.uwaga}</div>}
        {dane?.opis && <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-700 whitespace-pre-wrap">{dane.opis}</div>}

        {dane && dane.podsumowanie.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2" data-testid="hyrox-szczegoly-podsumowanie">
            {dane.podsumowanie.map(p => (
              <div key={p.etykieta} className="bg-white border border-sky-200 rounded-xl px-3 py-2">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">{p.etykieta}</div>
                <div className="text-sm font-black text-sky-950">{p.wartosc}</div>
              </div>
            ))}
          </div>
        )}

        {dane?.seria && wykresy.map(w => <WykresLinii key={w.tytul} t={dane.seria!.t} w={w} />)}
        {dane && !dane.seria && dane.zrodlo === 'garmin' && <div className="text-xs text-slate-500">Garmin nie udostępnił przebiegu w czasie dla tego treningu.</div>}

        {dane && sumaStref > 0 && (
          <div className="bg-white border border-sky-200 rounded-2xl p-3 shadow-sm space-y-2">
            <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">Czas w strefach tętna</div>
            {dane.strefy.map(z => (
              <div key={z.strefa} className="flex items-center gap-2 text-xs">
                <span className="w-24 font-bold text-slate-700">Z{z.strefa}{z.od_bpm ? ` (od ${z.od_bpm})` : ''}</span>
                <div className="flex-1 bg-slate-100 rounded h-3 overflow-hidden"><div className="h-3" style={{ width: `${(z.czas_s / sumaStref) * 100}%`, background: KOLORY_STREF[z.strefa - 1] }} /></div>
                <span className="w-24 text-right font-mono">{formatCzasu(z.czas_s)} ({Math.round((z.czas_s / sumaStref) * 100)}%)</span>
              </div>
            ))}
          </div>
        )}

        {dane && dane.okrazenia.length > 0 && (
          <div className="bg-white border border-sky-200 rounded-2xl shadow-sm overflow-x-auto">
            <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 px-3 pt-3">Okrążenia</div>
            <table className="w-full text-xs min-w-[620px]" data-testid="hyrox-szczegoly-okrazenia">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-slate-500 text-left border-b border-slate-200">
                  <th className="py-2 px-3">#</th><th className="py-2 px-3">Dystans</th><th className="py-2 px-3">Czas</th><th className="py-2 px-3">{czyTempo(dane.typ) ? 'Tempo' : 'Prędkość'}</th>
                  <th className="py-2 px-3">Tętno śr / max</th><th className="py-2 px-3">Podejście</th><th className="py-2 px-3">Kadencja</th><th className="py-2 px-3">Moc</th><th className="py-2 px-3">kcal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dane.okrazenia.map(l => (
                  <tr key={l.nr}>
                    <td className="py-1.5 px-3 font-bold">{l.nr}</td>
                    <td className="py-1.5 px-3 font-mono">{l.dystans_m ? `${(l.dystans_m / 1000).toFixed(2).replace('.', ',')} km` : '–'}</td>
                    <td className="py-1.5 px-3 font-mono">{formatCzasu(l.czas_s)}</td>
                    <td className="py-1.5 px-3 font-mono">{czyTempo(dane.typ)
                      ? (l.tempo_s_km && l.tempo_s_km < 1200 ? `${tempoTxt(l.tempo_s_km)} /km` : '–')
                      : (l.predkosc_kmh ? `${String(l.predkosc_kmh).replace('.', ',')} km/h` : '–')}</td>
                    <td className="py-1.5 px-3 font-mono">{l.tetno_sr ?? '–'} / {l.tetno_max ?? '–'}</td>
                    <td className="py-1.5 px-3 font-mono">{l.przewyzszenie_m != null ? `${l.przewyzszenie_m} m` : '–'}</td>
                    <td className="py-1.5 px-3 font-mono">{l.kadencja ?? '–'}</td>
                    <td className="py-1.5 px-3 font-mono">{l.moc ?? '–'}</td>
                    <td className="py-1.5 px-3 font-mono">{l.kcal ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {dane && dane.serie_silowe.length > 0 && (
          <div className="bg-white border border-sky-200 rounded-2xl shadow-sm overflow-x-auto">
            <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 px-3 pt-3">Serie (trening siłowy)</div>
            <table className="w-full text-xs min-w-[420px]">
              <thead><tr className="text-[10px] uppercase tracking-wider text-slate-500 text-left border-b border-slate-200"><th className="py-2 px-3">#</th><th className="py-2 px-3">Ćwiczenie</th><th className="py-2 px-3">Powt.</th><th className="py-2 px-3">Ciężar</th><th className="py-2 px-3">Czas</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {dane.serie_silowe.map(s => (
                  <tr key={s.nr}><td className="py-1.5 px-3 font-bold">{s.nr}</td><td className="py-1.5 px-3">{s.cwiczenie}</td><td className="py-1.5 px-3 font-mono">{s.powtorzenia ?? '–'}</td><td className="py-1.5 px-3 font-mono">{s.ciezar_kg != null ? `${String(s.ciezar_kg).replace('.', ',')} kg` : '–'}</td><td className="py-1.5 px-3 font-mono">{formatCzasu(s.czas_s)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
