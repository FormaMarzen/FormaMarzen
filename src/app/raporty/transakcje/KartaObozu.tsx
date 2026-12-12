"use client";

// Zakładka „Obozy / wydarzenia” w Transakcjach (tylko administrator):
// karta rozliczenia turnusu dla księgowości (VAT marża: sprzedaż brutto – koszty = marża brutto; VAT = marża × 23/123).
// Wpłaty i zwroty zapisuje baza (tabela wydarzenia_ksiega – wyzwalacze), administrator dopisuje paragony,
// raporty z kasy fiskalnej, koszty (faktury, KSeF) i ręczne wpisy (np. gotówka przyjęta poza aplikacją).

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

interface Wydarzenie { id: number; tytul: string | null; data_od: string | null; data_do: string | null; cena: string | null }
interface Uczestnik {
  id: number; imie: string | null; nazwisko: string | null; klient_id: number | null; platnik_id: number | null;
  cena: number | string | null; zadatek: number | string | null; wplacono: number | string | null;
  wplacono_online: number | string | null; wplacono_gotowka: number | string | null; status_platnosci: string | null;
  koszulka_cena: number | string | null; koszulka_rozmiar: string | null; nadplata: number | string | null;
}
interface Rezygnacja {
  id: number; uczestnik_id: number | null; imie: string | null; nazwisko: string | null; cena: number | string | null;
  wplacono: number | string | null; zwrot: number | string | null; zwrot_at: string | null; utworzono_at: string | null; przez: string | null;
}
interface Wpis {
  id: number; uczestnik_id: number | null; imie: string | null; nazwisko: string | null; rodzaj: 'wplata' | 'zwrot' | 'korekta';
  forma: string; kwota: number | string; data: string | null; opis: string | null; paragon_nr: string | null;
  zrodlo: 'automat' | 'admin' | 'przeniesienie'; przez: string | null;
}
interface Koszt {
  id: number; rodzaj: string; kontrahent: string | null; nr_dokumentu: string; ksef_nr: string | null;
  data_wystawienia: string; kwota: number | string; opis: string | null;
}
interface Raport { id: number; data: string; nr_raportu: string; kwota: number | string; opis: string | null }

const FORMY: Record<string, string> = {
  online: 'Online (Autopay)', gotowka: 'Gotówka', przelew: 'Przelew', karta: 'Karta (terminal)', inna: 'Inna',
  przeniesione: 'Brak danych – uzupełnij',
};
const RODZAJE: Record<string, string> = { wplata: 'Wpłata', zwrot: 'Zwrot', korekta: 'Korekta' };
const RODZAJE_KOSZTU: Record<string, string> = {
  hotel: 'Hotel / nocleg', wyzywienie: 'Wyżywienie', transport: 'Transport', ubezpieczenie: 'Ubezpieczenie', inne: 'Inne',
};

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const zl = (v: number) => `${v.toFixed(2).replace('.', ',')} zł`;
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dataPL = (d: string | null | undefined) => {
  if (!d) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { const [r, m, dz] = d.split('-'); return `${dz}.${m}.${r}`; }
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const osoba = (o: { imie: string | null; nazwisko: string | null }) => `${o.imie || ''} ${o.nazwisko || ''}`.trim() || '—';
const dzisiaj = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });

export default function KartaObozu({ supabase }: { supabase: SupabaseClient }) {
  const [wydarzenia, setWydarzenia] = useState<Wydarzenie[]>([]);
  const [wybrane, setWybrane] = useState<number | null>(null);
  const [ladowanie, setLadowanie] = useState(false);
  const [blad, setBlad] = useState('');
  const [uczestnicy, setUczestnicy] = useState<Uczestnik[]>([]);
  const [rezygnacje, setRezygnacje] = useState<Rezygnacja[]>([]);
  const [ksiega, setKsiega] = useState<Wpis[]>([]);
  const [koszty, setKoszty] = useState<Koszt[]>([]);
  const [raporty, setRaporty] = useState<Raport[]>([]);
  const [miejsce, setMiejsce] = useState('');
  const [uwagi, setUwagi] = useState('');
  const [odejmijKoszulki, setOdejmijKoszulki] = useState(false);
  const [paragony, setParagony] = useState<Record<number, string>>({});

  const [nowyWpis, setNowyWpis] = useState({ rodzaj: 'wplata', forma: 'gotowka', kwota: '', data: dzisiaj(), uczestnik: '', opis: '', paragon: '' });
  const [nowyKoszt, setNowyKoszt] = useState({ rodzaj: 'hotel', kontrahent: '', nr: '', ksef: '', data: dzisiaj(), kwota: '', opis: '' });
  const [nowyRaport, setNowyRaport] = useState({ data: dzisiaj(), nr: '', kwota: '', opis: '' });

  const wydarzenie = useMemo(() => wydarzenia.find(w => w.id === wybrane) || null, [wydarzenia, wybrane]);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from('wydarzenia').select('id, tytul, data_od, data_do, cena').order('data_od', { ascending: false, nullsFirst: false });
      if (error) { setBlad('Nie udało się pobrać wydarzeń: ' + error.message); return; }
      const lista = (data || []) as Wydarzenie[];
      setWydarzenia(lista);
      if (lista.length > 0) setWybrane(w => w ?? lista[0].id);
    })();
  }, [supabase]);

  const wczytaj = useCallback(async () => {
    if (!wybrane) return;
    setLadowanie(true); setBlad('');
    const [u, r, k, ko, ra, ro] = await Promise.all([
      supabase.from('wydarzenia_uczestnicy').select('id, imie, nazwisko, klient_id, platnik_id, cena, zadatek, wplacono, wplacono_online, wplacono_gotowka, status_platnosci, koszulka_cena, koszulka_rozmiar, nadplata').eq('wydarzenie_id', wybrane).order('nazwisko'),
      supabase.from('wydarzenia_rezygnacje').select('id, uczestnik_id, imie, nazwisko, cena, wplacono, zwrot, zwrot_at, utworzono_at, przez').eq('wydarzenie_id', wybrane).order('utworzono_at'),
      supabase.from('wydarzenia_ksiega').select('id, uczestnik_id, imie, nazwisko, rodzaj, forma, kwota, data, opis, paragon_nr, zrodlo, przez').eq('wydarzenie_id', wybrane).order('data', { ascending: true, nullsFirst: true }).order('id'),
      supabase.from('wydarzenia_koszty').select('id, rodzaj, kontrahent, nr_dokumentu, ksef_nr, data_wystawienia, kwota, opis').eq('wydarzenie_id', wybrane).order('data_wystawienia'),
      supabase.from('wydarzenia_raporty_kasy').select('id, data, nr_raportu, kwota, opis').eq('wydarzenie_id', wybrane).order('data'),
      supabase.from('wydarzenia_rozliczenia').select('miejsce, uwagi').eq('wydarzenie_id', wybrane).maybeSingle(),
    ]);
    const pierwszyBlad = [u, r, k, ko, ra, ro].find(x => x.error)?.error;
    if (pierwszyBlad) setBlad('Nie udało się pobrać danych karty: ' + pierwszyBlad.message);
    setUczestnicy((u.data || []) as Uczestnik[]);
    setRezygnacje((r.data || []) as Rezygnacja[]);
    const wpisy = (k.data || []) as Wpis[];
    setKsiega(wpisy);
    setParagony(Object.fromEntries(wpisy.map(w => [w.id, w.paragon_nr || ''])));
    setKoszty((ko.data || []) as Koszt[]);
    setRaporty((ra.data || []) as Raport[]);
    setMiejsce(ro.data?.miejsce || '');
    setUwagi(ro.data?.uwagi || '');
    setLadowanie(false);
  }, [supabase, wybrane]);

  useEffect(() => { void Promise.resolve().then(wczytaj); }, [wczytaj]);

  const wykonaj = async (akcja: () => PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    const { error } = await akcja();
    if (error) { alert('Nie udało się zapisać: ' + error.message); return false; }
    if (ok) alert(ok);
    await wczytaj();
    return true;
  };

  // ---- podsumowanie ----
  const p = useMemo(() => {
    const wplaty = ksiega.filter(w => n(w.kwota) > 0).reduce((a, w) => a + n(w.kwota), 0);
    const ujemne = ksiega.filter(w => n(w.kwota) < 0).reduce((a, w) => a + n(w.kwota), 0);
    const sprzedaz = wplaty + ujemne;
    const koszulki = uczestnicy.filter(u => n(u.koszulka_cena) > 0 && n(u.cena) > 0 && n(u.wplacono) >= n(u.cena)).reduce((a, u) => a + n(u.koszulka_cena), 0);
    const sprzedazObozu = sprzedaz - (odejmijKoszulki ? koszulki : 0);
    const kosztySuma = koszty.reduce((a, k) => a + n(k.kwota), 0);
    const marza = sprzedazObozu - kosztySuma;
    const vat = marza > 0 ? Math.round(marza * 23 / 123 * 100) / 100 : 0;
    const gotowka = ksiega.filter(w => w.forma === 'gotowka').reduce((a, w) => a + n(w.kwota), 0);
    const raportySuma = raporty.reduce((a, r) => a + n(r.kwota), 0);
    const naleznosci = uczestnicy.reduce((a, u) => a + n(u.cena), 0);
    const otrzymane = uczestnicy.reduce((a, u) => a + n(u.wplacono), 0);
    const doZaplaty = uczestnicy.reduce((a, u) => a + Math.max(n(u.cena) - n(u.wplacono), 0), 0);
    const bezDanych = ksiega.filter(w => w.forma === 'przeniesione' || !w.data).length;
    const bezParagonu = ksiega.filter(w => n(w.kwota) > 0 && !(w.paragon_nr || '').trim()).length;
    return { wplaty, ujemne, sprzedaz, koszulki, sprzedazObozu, kosztySuma, marza, vat, gotowka, raportySuma, naleznosci, otrzymane, doZaplaty, bezDanych, bezParagonu };
  }, [ksiega, uczestnicy, koszty, raporty, odejmijKoszulki]);

  const zwrotyIKorekty = ksiega.filter(w => w.rodzaj !== 'wplata' || n(w.kwota) < 0);
  const termin = wydarzenie ? [wydarzenie.data_od, wydarzenie.data_do].filter(Boolean).map(d => dataPL(d)).join(' – ') : '';

  // ---- akcje ----
  const zapiszDaneKarty = () => wybrane && wykonaj(
    () => supabase.from('wydarzenia_rozliczenia').upsert({ wydarzenie_id: wybrane, miejsce: miejsce.trim() || null, uwagi: uwagi.trim() || null, zmieniono_at: new Date().toISOString() }),
    'Zapisano dane turnusu.');

  const zapiszParagon = (w: Wpis) => {
    const nr = (paragony[w.id] || '').trim();
    if (nr === (w.paragon_nr || '')) return;
    wykonaj(() => supabase.from('wydarzenia_ksiega').update({ paragon_nr: nr || null }).eq('id', w.id));
  };

  const uzupelnijPrzeniesiony = (w: Wpis, pole: 'data' | 'forma', wartosc: string) => {
    if (!wartosc) return;
    const zmiana = pole === 'data' ? { data: new Date(`${wartosc}T12:00:00`).toISOString() } : { forma: wartosc };
    wykonaj(() => supabase.from('wydarzenia_ksiega').update(zmiana).eq('id', w.id));
  };

  const dodajWpis = async () => {
    if (!wybrane || !wydarzenie) return;
    const kwota = Math.round(n(nowyWpis.kwota.replace(',', '.')) * 100) / 100;
    if (!(kwota > 0)) { alert('Wpisz kwotę większą od zera.'); return; }
    if (!nowyWpis.opis.trim()) { alert('Wpisz opis (np. „gotówka przyjęta poza aplikacją”).'); return; }
    if (!nowyWpis.data) { alert('Wybierz datę.'); return; }
    const u = uczestnicy.find(x => String(x.id) === nowyWpis.uczestnik);
    const r = !u ? rezygnacje.find(x => `r${x.id}` === nowyWpis.uczestnik) : undefined;
    const znak = nowyWpis.rodzaj === 'zwrot' ? -1 : nowyWpis.rodzaj === 'korekta-minus' ? -1 : 1;
    const ok = await wykonaj(() => supabase.from('wydarzenia_ksiega').insert({
      wydarzenie_id: wybrane, tytul: wydarzenie.tytul, uczestnik_id: u?.id ?? r?.uczestnik_id ?? null,
      klient_id: u?.klient_id ?? null, platnik_id: u?.platnik_id ?? null,
      imie: u?.imie ?? r?.imie ?? null, nazwisko: u?.nazwisko ?? r?.nazwisko ?? null,
      rodzaj: nowyWpis.rodzaj.startsWith('korekta') ? 'korekta' : nowyWpis.rodzaj, forma: nowyWpis.forma,
      kwota: znak * kwota, data: new Date(`${nowyWpis.data}T12:00:00`).toISOString(),
      opis: nowyWpis.opis.trim(), paragon_nr: nowyWpis.paragon.trim() || null, zrodlo: 'admin',
    }), 'Dodano wpis do karty.');
    if (ok) setNowyWpis(s => ({ ...s, kwota: '', opis: '', paragon: '', uczestnik: '' }));
  };

  const usunWpis = (w: Wpis) => {
    if (!confirm(`Usunąć ręczny wpis ${zl(n(w.kwota))} (${w.opis || ''})?`)) return;
    wykonaj(() => supabase.from('wydarzenia_ksiega').delete().eq('id', w.id));
  };

  const dodajKoszt = async () => {
    if (!wybrane) return;
    const kwota = Math.round(n(nowyKoszt.kwota.replace(',', '.')) * 100) / 100;
    if (!nowyKoszt.nr.trim()) { alert('Wpisz numer dokumentu (faktury).'); return; }
    if (!(kwota > 0)) { alert('Wpisz kwotę brutto większą od zera.'); return; }
    if (!nowyKoszt.data) { alert('Wybierz datę wystawienia.'); return; }
    const ok = await wykonaj(() => supabase.from('wydarzenia_koszty').insert({
      wydarzenie_id: wybrane, rodzaj: nowyKoszt.rodzaj, kontrahent: nowyKoszt.kontrahent.trim() || null,
      nr_dokumentu: nowyKoszt.nr.trim(), ksef_nr: nowyKoszt.ksef.trim() || null, data_wystawienia: nowyKoszt.data,
      kwota, opis: nowyKoszt.opis.trim() || null,
    }), 'Dodano koszt.');
    if (ok) setNowyKoszt(s => ({ ...s, kontrahent: '', nr: '', ksef: '', kwota: '', opis: '' }));
  };

  const usunKoszt = (k: Koszt) => {
    if (!confirm(`Usunąć koszt ${k.nr_dokumentu} (${zl(n(k.kwota))})?`)) return;
    wykonaj(() => supabase.from('wydarzenia_koszty').delete().eq('id', k.id));
  };

  const dodajRaport = async () => {
    if (!wybrane) return;
    const kwota = Math.round(n(nowyRaport.kwota.replace(',', '.')) * 100) / 100;
    if (!nowyRaport.nr.trim()) { alert('Wpisz numer raportu z kasy fiskalnej.'); return; }
    if (!nowyRaport.data) { alert('Wybierz datę raportu.'); return; }
    if (kwota < 0 || nowyRaport.kwota.trim() === '') { alert('Wpisz kwotę z raportu.'); return; }
    const ok = await wykonaj(() => supabase.from('wydarzenia_raporty_kasy').insert({
      wydarzenie_id: wybrane, data: nowyRaport.data, nr_raportu: nowyRaport.nr.trim(), kwota, opis: nowyRaport.opis.trim() || null,
    }), 'Dodano raport z kasy.');
    if (ok) setNowyRaport(s => ({ ...s, nr: '', kwota: '', opis: '' }));
  };

  const usunRaport = (r: Raport) => {
    if (!confirm(`Usunąć raport ${r.nr_raportu}?`)) return;
    wykonaj(() => supabase.from('wydarzenia_raporty_kasy').delete().eq('id', r.id));
  };

  // ---- wydruk ----
  const drukuj = () => {
    if (!wydarzenie) return;
    const okno = window.open('', '_blank');
    if (!okno) { alert('Przeglądarka zablokowała nowe okno – zezwól na wyskakujące okna dla tej strony.'); return; }
    const teraz = new Date().toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const tUcz = uczestnicy.map((u, i) => `<tr><td class="lp">${i + 1}</td><td>${esc(osoba(u))}</td><td class="kw">${u.cena != null ? esc(zl(n(u.cena))) : '–'}</td><td class="kw">${n(u.koszulka_cena) > 0 ? esc(zl(n(u.koszulka_cena))) : '–'}</td><td class="kw">${esc(zl(n(u.wplacono)))}</td><td class="kw">${esc(zl(Math.max(n(u.cena) - n(u.wplacono), 0)))}</td></tr>`).join('');
    const tKsiega = ksiega.map((w, i) => `<tr><td class="lp">${i + 1}</td><td>${esc(w.data ? dataPL(w.data) : 'brak daty')}</td><td>${esc(osoba(w))}</td><td>${esc(RODZAJE[w.rodzaj])}</td><td>${esc(FORMY[w.forma] || w.forma)}</td><td class="kw">${esc(zl(n(w.kwota)))}</td><td>${esc(w.paragon_nr || '')}</td><td>${esc(w.opis || '')}${w.zrodlo === 'admin' ? ' <small>(wpis ręczny)</small>' : ''}</td></tr>`).join('');
    const tRaporty = raporty.map((r, i) => `<tr><td class="lp">${i + 1}</td><td>${esc(dataPL(r.data))}</td><td>${esc(r.nr_raportu)}</td><td class="kw">${esc(zl(n(r.kwota)))}</td><td>${esc(r.opis || '')}</td></tr>`).join('');
    const tKoszty = koszty.map((k, i) => `<tr><td class="lp">${i + 1}</td><td>${esc(RODZAJE_KOSZTU[k.rodzaj] || k.rodzaj)}</td><td>${esc(k.kontrahent || '')}</td><td>${esc(k.nr_dokumentu)}</td><td>${esc(k.ksef_nr || '')}</td><td>${esc(dataPL(k.data_wystawienia))}</td><td class="kw">${esc(zl(n(k.kwota)))}</td><td>${esc(k.opis || '')}</td></tr>`).join('');
    const tZwroty = zwrotyIKorekty.map((w, i) => `<tr><td class="lp">${i + 1}</td><td>${esc(w.data ? dataPL(w.data) : 'brak daty')}</td><td>${esc(osoba(w))}</td><td>${esc(RODZAJE[w.rodzaj])}</td><td>${esc(FORMY[w.forma] || w.forma)}</td><td class="kw">${esc(zl(n(w.kwota)))}</td><td>${esc(w.opis || '')}</td></tr>`).join('');
    const tRez = rezygnacje.map((r, i) => `<tr><td class="lp">${i + 1}</td><td>${esc(osoba(r))}</td><td>${esc(dataPL(r.utworzono_at))}</td><td class="kw">${esc(zl(n(r.wplacono)))}</td><td class="kw">${esc(zl(n(r.zwrot)))}</td><td>${n(r.zwrot) > 0 ? (r.zwrot_at ? 'zwrócono ' + esc(dataPL(r.zwrot_at)) : 'do zwrotu') : '–'}</td><td class="kw">${esc(zl(Math.max(n(r.wplacono) - n(r.zwrot), 0)))}</td></tr>`).join('');
    const brak = (k: number) => `<tr><td colspan="${k}">Brak</td></tr>`;
    const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Karta rozliczenia obozu – ${esc(wydarzenie.tytul)}</title>
<style>
@page { size: A4 portrait; margin: 12mm; }
body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 16px; font-size: 11px; }
h1 { font-size: 17px; margin: 0 0 6px; } h2 { font-size: 13px; margin: 16px 0 6px; border-bottom: 1px solid #999; padding-bottom: 2px; }
table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; vertical-align: top; }
th { background: #eee; font-size: 10px; } td.lp { text-align: center; width: 24px; } td.kw { white-space: nowrap; text-align: right; }
tfoot td { font-weight: bold; background: #f6f6f6; } small { color: #555; }
.dane td:first-child { width: 160px; font-weight: bold; background: #f6f6f6; }
.wynik td:first-child { width: 70%; } .wynik tr.mocno td { font-weight: bold; font-size: 12px; background: #eef6ee; }
.pasek { margin: 0 0 12px; } .pasek button { font-size: 14px; padding: 8px 14px; cursor: pointer; }
.stopka { margin-top: 14px; color: #666; font-size: 9px; } tr { page-break-inside: avoid; }
@media print { .pasek { display: none; } body { margin: 0; } }
</style></head><body>
<div class="pasek"><button onclick="window.print()">🖨️ Drukuj / zapisz jako PDF</button></div>
<h1>Karta rozliczenia obozu (procedura VAT marża)</h1>
<h2>1. Dane turnusu</h2>
<table class="dane"><tr><td>Nazwa</td><td>${esc(wydarzenie.tytul)}</td></tr><tr><td>Miejsce</td><td>${esc(miejsce) || '<i>nie wpisano</i>'}</td></tr><tr><td>Termin</td><td>${esc(termin) || '<i>nie wpisano</i>'}</td></tr><tr><td>Liczba uczestników</td><td>${uczestnicy.length}${rezygnacje.length ? ` (rezygnacje: ${rezygnacje.length})` : ''}</td></tr>${uwagi ? `<tr><td>Uwagi</td><td>${esc(uwagi)}</td></tr>` : ''}</table>
<h2>2. Uczestnicy – kwoty należne i otrzymane</h2>
<table><thead><tr><th>Lp.</th><th>Uczestnik</th><th>Należne</th><th>w tym koszulka</th><th>Otrzymane</th><th>Pozostało</th></tr></thead><tbody>${tUcz || brak(6)}</tbody>
<tfoot><tr><td></td><td>Razem</td><td class="kw">${esc(zl(p.naleznosci))}</td><td></td><td class="kw">${esc(zl(p.otrzymane))}</td><td class="kw">${esc(zl(p.doZaplaty))}</td></tr></tfoot></table>
<h2>3. Wpłaty i zwroty – daty, formy płatności, numery paragonów</h2>
<table><thead><tr><th>Lp.</th><th>Data</th><th>Uczestnik</th><th>Rodzaj</th><th>Forma</th><th>Kwota</th><th>Nr paragonu</th><th>Opis</th></tr></thead><tbody>${tKsiega || brak(8)}</tbody>
<tfoot><tr><td></td><td colspan="4">Saldo wpłat i zwrotów</td><td class="kw">${esc(zl(p.sprzedaz))}</td><td colspan="2"></td></tr></tfoot></table>
<h2>4. Raporty z kasy fiskalnej</h2>
<table><thead><tr><th>Lp.</th><th>Data</th><th>Nr raportu</th><th>Kwota</th><th>Opis</th></tr></thead><tbody>${tRaporty || brak(5)}</tbody>
<tfoot><tr><td></td><td colspan="2">Razem raporty (wpłaty gotówką w karcie: ${esc(zl(p.gotowka))})</td><td class="kw">${esc(zl(p.raportySuma))}</td><td></td></tr></tfoot></table>
<h2>5. Koszty pomniejszające marżę (usługi nabyte dla bezpośredniej korzyści uczestników)</h2>
<table><thead><tr><th>Lp.</th><th>Rodzaj</th><th>Kontrahent</th><th>Nr dokumentu</th><th>Nr KSeF</th><th>Data wystawienia</th><th>Kwota brutto</th><th>Opis</th></tr></thead><tbody>${tKoszty || brak(8)}</tbody>
<tfoot><tr><td></td><td colspan="5">Razem koszty</td><td class="kw">${esc(zl(p.kosztySuma))}</td><td></td></tr></tfoot></table>
<h2>6. Zwroty, rezygnacje i korekty</h2>
<table><thead><tr><th>Lp.</th><th>Data</th><th>Osoba</th><th>Rodzaj</th><th>Forma</th><th>Kwota</th><th>Opis</th></tr></thead><tbody>${tZwroty || brak(7)}</tbody></table>
${rezygnacje.length ? `<table style="margin-top:6px"><thead><tr><th>Lp.</th><th>Rezygnacja – osoba</th><th>Data rezygnacji</th><th>Wpłacono</th><th>Zwrot</th><th>Status zwrotu</th><th>Zatrzymano</th></tr></thead><tbody>${tRez}</tbody></table>` : ''}
<h2>7. Wyliczenie marży i VAT</h2>
<table class="wynik">
<tr><td>Wpłaty uczestników (brutto)</td><td class="kw">${esc(zl(p.wplaty))}</td></tr>
<tr><td>Zwroty i korekty</td><td class="kw">${esc(zl(p.ujemne))}</td></tr>
${odejmijKoszulki && p.koszulki > 0 ? `<tr><td>Koszulki – sprzedaż towaru poza marżą (odjęte)</td><td class="kw">${esc(zl(-p.koszulki))}</td></tr>` : ''}
<tr class="mocno"><td>Sprzedaż brutto uczestnikom</td><td class="kw">${esc(zl(p.sprzedazObozu))}</td></tr>
<tr><td>Koszty usług nabytych dla bezpośredniej korzyści uczestników</td><td class="kw">${esc(zl(-p.kosztySuma))}</td></tr>
<tr class="mocno"><td>Marża brutto</td><td class="kw">${esc(zl(p.marza))}</td></tr>
<tr class="mocno"><td>VAT 23% zawarty w marży (marża brutto × 23/123)</td><td class="kw">${esc(zl(p.vat))}</td></tr>
<tr><td>Marża netto</td><td class="kw">${esc(zl(p.marza - p.vat))}</td></tr>
</table>
${!odejmijKoszulki && p.koszulki > 0 ? `<p><small>Sprzedaż zawiera koszulki w cenie zapisów: ${esc(zl(p.koszulki))}.</small></p>` : ''}
${p.bezDanych > 0 ? `<p><small>Uwaga: ${p.bezDanych} wpis(y) bez daty lub formy płatności (dane sprzed karty rozliczenia).</small></p>` : ''}
<div class="stopka">Wydrukowano ${esc(teraz)} · Forma Marzeń · Dokument zawiera dane osobowe – przechowuj zgodnie z RODO.</div>
<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 300); });</script>
</body></html>`;
    okno.document.open();
    okno.document.write(html);
    okno.document.close();
  };

  // ---- widok ----
  const pole = 'bg-sky-50 border border-sky-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-sky-500';
  const przycisk = 'px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer';
  const sekcja = 'bg-white border border-sky-200 rounded-3xl p-5 shadow-sm space-y-3';
  const naglowek = 'font-black text-sm text-sky-950 uppercase tracking-wider';
  const th = 'px-3 py-2 text-left text-[10px] font-black text-slate-500 uppercase tracking-wider';
  const td = 'px-3 py-2 align-top';

  return (
    <div className="space-y-6" data-karta-obozu>
      <div className={sekcja}>
        <div className="flex flex-col md:flex-row gap-3 md:items-end justify-between">
          <div className="space-y-1.5 flex-1">
            <label className="font-bold text-slate-500 block uppercase tracking-wider text-[10px]">Turnus / wydarzenie</label>
            <select value={wybrane ?? ''} onChange={e => setWybrane(Number(e.target.value) || null)} className={`${pole} w-full`} data-karta-wybor>
              {wydarzenia.map(w => (
                <option key={w.id} value={w.id}>{w.tytul || 'Bez nazwy'}{w.data_od ? ` (${dataPL(w.data_od)}${w.data_do ? ' – ' + dataPL(w.data_do) : ''})` : ''}</option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <button onClick={wczytaj} className={`${przycisk} bg-white border border-sky-200 text-sky-700 hover:bg-sky-50`}>🔄 Odśwież</button>
            <button onClick={drukuj} disabled={!wydarzenie} className={`${przycisk} bg-sky-900 hover:bg-sky-800 text-white disabled:opacity-50`} data-karta-drukuj>🖨️ Drukuj kartę / PDF</button>
          </div>
        </div>
        {blad && <div className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{blad}</div>}
        {wydarzenia.length === 0 && !blad && <div className="text-xs text-slate-500">Brak wydarzeń.</div>}
      </div>

      {wydarzenie && (
        <>
          {/* Podsumowanie */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4" data-karta-podsumowanie>
            {[
              { t: 'Sprzedaż brutto uczestnikom', v: p.sprzedazObozu, k: 'text-emerald-600', a: 'sprzedaz' },
              { t: 'Koszty (faktury)', v: p.kosztySuma, k: 'text-rose-600', a: 'koszty' },
              { t: 'Marża brutto', v: p.marza, k: 'text-sky-950', a: 'marza' },
              { t: 'VAT w marży (× 23/123)', v: p.vat, k: 'text-amber-600', a: 'vat' },
            ].map(x => (
              <div key={x.a} className="bg-white border border-sky-200 rounded-3xl p-5 shadow-sm space-y-1" data-karta-kwota={x.a}>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">{x.t}</span>
                <div className={`text-2xl font-black ${x.k}`}>{zl(x.v)}</div>
              </div>
            ))}
          </div>
          {(p.bezDanych > 0 || p.koszulki > 0 || Math.abs(p.gotowka - p.raportySuma) > 0.005) && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 space-y-1.5" data-karta-uwagi>
              {p.bezDanych > 0 && <div>⚠️ {p.bezDanych} wpis(y) bez daty lub formy płatności (dane sprzed karty) – uzupełnij je w tabeli wpłat.</div>}
              {Math.abs(p.gotowka - p.raportySuma) > 0.005 && <div>ℹ️ Wpłaty gotówką w karcie: <b>{zl(p.gotowka)}</b>, raporty z kasy fiskalnej: <b>{zl(p.raportySuma)}</b>.</div>}
              {p.koszulki > 0 && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={odejmijKoszulki} onChange={e => setOdejmijKoszulki(e.target.checked)} data-karta-koszulki />
                  <span>W sprzedaży są koszulki w cenie zapisów (<b>{zl(p.koszulki)}</b>). Zaznacz, jeśli księgowa każe je wyłączyć z marży (sprzedaż towaru).</span>
                </label>
              )}
            </div>
          )}

          {/* 1. Dane turnusu */}
          <div className={sekcja}>
            <h2 className={naglowek}>1. Dane turnusu</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div><span className="text-slate-400 font-bold uppercase text-[10px] block">Nazwa</span><b>{wydarzenie.tytul}</b></div>
              <div><span className="text-slate-400 font-bold uppercase text-[10px] block">Termin</span><b>{termin || '—'}</b></div>
              <div><span className="text-slate-400 font-bold uppercase text-[10px] block">Uczestników</span><b>{uczestnicy.length}</b>{rezygnacje.length > 0 && <> (rezygnacje: {rezygnacje.length})</>}</div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input value={miejsce} onChange={e => setMiejsce(e.target.value)} placeholder="Miejsce obozu (np. Hotel …, Wałcz)" className={pole} data-karta-miejsce />
              <input value={uwagi} onChange={e => setUwagi(e.target.value)} placeholder="Uwagi do karty (opcjonalnie)" className={pole} />
            </div>
            <button onClick={zapiszDaneKarty} className={`${przycisk} bg-sky-900 text-white hover:bg-sky-800`} data-karta-zapisz-dane>💾 Zapisz dane turnusu</button>
          </div>

          {/* 2. Uczestnicy */}
          <div className={sekcja}>
            <h2 className={naglowek}>2. Uczestnicy – należne i otrzymane</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50"><tr><th className={th}>Lp.</th><th className={th}>Uczestnik</th><th className={th}>Należne</th><th className={th}>w tym koszulka</th><th className={th}>Otrzymane</th><th className={th}>Pozostało</th><th className={th}>Gotówka / online</th></tr></thead>
                <tbody>
                  {uczestnicy.map((u, i) => (
                    <tr key={u.id} className="border-t border-slate-100">
                      <td className={td}>{i + 1}</td><td className={`${td} font-bold`}>{osoba(u)}</td>
                      <td className={td}>{u.cena != null ? zl(n(u.cena)) : '–'}</td>
                      <td className={td}>{n(u.koszulka_cena) > 0 ? zl(n(u.koszulka_cena)) : '–'}</td>
                      <td className={`${td} font-bold text-emerald-700`}>{zl(n(u.wplacono))}</td>
                      <td className={td}>{zl(Math.max(n(u.cena) - n(u.wplacono), 0))}</td>
                      <td className={`${td} text-slate-500`}>{zl(n(u.wplacono_gotowka))} / {zl(n(u.wplacono_online))}</td>
                    </tr>
                  ))}
                  {uczestnicy.length === 0 && <tr><td className={td} colSpan={7}>Brak uczestników.</td></tr>}
                </tbody>
                <tfoot className="bg-slate-50 font-black"><tr><td className={td}></td><td className={td}>Razem</td><td className={td}>{zl(p.naleznosci)}</td><td className={td}></td><td className={td}>{zl(p.otrzymane)}</td><td className={td}>{zl(p.doZaplaty)}</td><td className={td}></td></tr></tfoot>
              </table>
            </div>
          </div>

          {/* 3. Wpłaty i zwroty */}
          <div className={sekcja}>
            <h2 className={naglowek}>3. Wpłaty i zwroty – daty, formy, paragony</h2>
            <p className="text-[11px] text-slate-500">Wpłaty online i gotówką zapisuje aplikacja automatycznie. Numer paragonu wpisz w polu i kliknij poza nim – zapisze się sam.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs" data-karta-ksiega>
                <thead className="bg-slate-50"><tr><th className={th}>Data</th><th className={th}>Uczestnik</th><th className={th}>Rodzaj</th><th className={th}>Forma</th><th className={th}>Kwota</th><th className={th}>Nr paragonu</th><th className={th}>Opis</th><th className={th}></th></tr></thead>
                <tbody>
                  {ksiega.map(w => (
                    <tr key={w.id} className="border-t border-slate-100" data-karta-wpis={w.id}>
                      <td className={td}>
                        {w.zrodlo === 'przeniesienie'
                          ? <input type="date" defaultValue={w.data ? new Date(w.data).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }) : ''} onBlur={e => e.target.value && uzupelnijPrzeniesiony(w, 'data', e.target.value)} className={pole} />
                          : (w.data ? dataPL(w.data) : 'brak daty')}
                      </td>
                      <td className={`${td} font-bold`}>{osoba(w)}</td>
                      <td className={td}>{RODZAJE[w.rodzaj]}{w.zrodlo === 'admin' && <span className="ml-1 text-[10px] text-slate-400">(ręczny)</span>}</td>
                      <td className={td}>
                        {w.zrodlo === 'przeniesienie'
                          ? <select value={w.forma} onChange={e => uzupelnijPrzeniesiony(w, 'forma', e.target.value)} className={pole}>
                              {Object.entries(FORMY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          : (FORMY[w.forma] || w.forma)}
                      </td>
                      <td className={`${td} font-black whitespace-nowrap ${n(w.kwota) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{zl(n(w.kwota))}</td>
                      <td className={td}>
                        <input value={paragony[w.id] ?? ''} onChange={e => setParagony(s => ({ ...s, [w.id]: e.target.value }))} onBlur={() => zapiszParagon(w)} placeholder="nr paragonu" className={`${pole} w-32`} data-karta-paragon={w.id} />
                      </td>
                      <td className={`${td} text-slate-500`}>{w.opis}</td>
                      <td className={td}>{w.zrodlo === 'admin' && <button onClick={() => usunWpis(w)} className="text-rose-600 font-black cursor-pointer" title="Usuń ręczny wpis">✕</button>}</td>
                    </tr>
                  ))}
                  {ksiega.length === 0 && <tr><td className={td} colSpan={8}>{ladowanie ? 'Ładowanie…' : 'Brak wpłat.'}</td></tr>}
                </tbody>
                <tfoot className="bg-slate-50 font-black"><tr><td className={td} colSpan={4}>Saldo wpłat i zwrotów</td><td className={td}>{zl(p.sprzedaz)}</td><td className={td} colSpan={3}></td></tr></tfoot>
              </table>
            </div>
            <div className="border-t border-sky-100 pt-3 space-y-2" data-karta-nowy-wpis>
              <div className="text-[10px] font-black text-slate-500 uppercase tracking-wider">➕ Dodaj wpis ręcznie (np. gotówka przyjęta poza aplikacją, przelew, korekta pomyłki)</div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <select value={nowyWpis.rodzaj} onChange={e => setNowyWpis(s => ({ ...s, rodzaj: e.target.value }))} className={pole}>
                  <option value="wplata">Wpłata (+)</option><option value="zwrot">Zwrot (−)</option>
                  <option value="korekta-plus">Korekta (+)</option><option value="korekta-minus">Korekta (−)</option>
                </select>
                <select value={nowyWpis.forma} onChange={e => setNowyWpis(s => ({ ...s, forma: e.target.value }))} className={pole}>
                  {Object.entries(FORMY).filter(([k]) => k !== 'przeniesione').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <input value={nowyWpis.kwota} onChange={e => setNowyWpis(s => ({ ...s, kwota: e.target.value }))} placeholder="Kwota zł" inputMode="decimal" className={pole} />
                <input type="date" value={nowyWpis.data} onChange={e => setNowyWpis(s => ({ ...s, data: e.target.value }))} className={pole} />
                <select value={nowyWpis.uczestnik} onChange={e => setNowyWpis(s => ({ ...s, uczestnik: e.target.value }))} className={`${pole} col-span-2`}>
                  <option value="">— uczestnik (opcjonalnie) —</option>
                  {uczestnicy.map(u => <option key={u.id} value={String(u.id)}>{osoba(u)}</option>)}
                  {rezygnacje.map(r => <option key={`r${r.id}`} value={`r${r.id}`}>{osoba(r)} (rezygnacja)</option>)}
                </select>
                <input value={nowyWpis.paragon} onChange={e => setNowyWpis(s => ({ ...s, paragon: e.target.value }))} placeholder="Nr paragonu (opcjonalnie)" className={pole} />
                <input value={nowyWpis.opis} onChange={e => setNowyWpis(s => ({ ...s, opis: e.target.value }))} placeholder="Opis (wymagany)" className={pole} />
              </div>
              <button onClick={dodajWpis} className={`${przycisk} bg-emerald-600 text-white hover:bg-emerald-700`} data-karta-dodaj-wpis>Dodaj wpis</button>
            </div>
          </div>

          {/* 4. Raporty z kasy */}
          <div className={sekcja}>
            <h2 className={naglowek}>4. Raporty z kasy fiskalnej</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50"><tr><th className={th}>Data</th><th className={th}>Nr raportu</th><th className={th}>Kwota</th><th className={th}>Opis</th><th className={th}></th></tr></thead>
                <tbody>
                  {raporty.map(r => (
                    <tr key={r.id} className="border-t border-slate-100"><td className={td}>{dataPL(r.data)}</td><td className={`${td} font-bold`}>{r.nr_raportu}</td><td className={td}>{zl(n(r.kwota))}</td><td className={`${td} text-slate-500`}>{r.opis}</td>
                      <td className={td}><button onClick={() => usunRaport(r)} className="text-rose-600 font-black cursor-pointer" title="Usuń">✕</button></td></tr>
                  ))}
                  {raporty.length === 0 && <tr><td className={td} colSpan={5}>Brak raportów.</td></tr>}
                </tbody>
                <tfoot className="bg-slate-50 font-black"><tr><td className={td} colSpan={2}>Razem</td><td className={td}>{zl(p.raportySuma)}</td><td className={td} colSpan={2}></td></tr></tfoot>
              </table>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              <input type="date" value={nowyRaport.data} onChange={e => setNowyRaport(s => ({ ...s, data: e.target.value }))} className={pole} />
              <input value={nowyRaport.nr} onChange={e => setNowyRaport(s => ({ ...s, nr: e.target.value }))} placeholder="Nr raportu" className={pole} />
              <input value={nowyRaport.kwota} onChange={e => setNowyRaport(s => ({ ...s, kwota: e.target.value }))} placeholder="Kwota zł" inputMode="decimal" className={pole} />
              <input value={nowyRaport.opis} onChange={e => setNowyRaport(s => ({ ...s, opis: e.target.value }))} placeholder="Opis (opcjonalnie)" className={pole} />
              <button onClick={dodajRaport} className={`${przycisk} bg-emerald-600 text-white hover:bg-emerald-700`} data-karta-dodaj-raport>Dodaj raport</button>
            </div>
          </div>

          {/* 5. Koszty */}
          <div className={sekcja}>
            <h2 className={naglowek}>5. Koszty pomniejszające marżę</h2>
            <p className="text-[11px] text-slate-500">Faktury za usługi dla uczestników (hotel, wyżywienie, transport, ubezpieczenie). Dla faktur z KSeF wystarczy numer dokumentu, data wystawienia i kwota brutto.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs" data-karta-koszty>
                <thead className="bg-slate-50"><tr><th className={th}>Rodzaj</th><th className={th}>Kontrahent</th><th className={th}>Nr dokumentu</th><th className={th}>Nr KSeF</th><th className={th}>Data wystawienia</th><th className={th}>Kwota brutto</th><th className={th}>Opis</th><th className={th}></th></tr></thead>
                <tbody>
                  {koszty.map(k => (
                    <tr key={k.id} className="border-t border-slate-100"><td className={td}>{RODZAJE_KOSZTU[k.rodzaj] || k.rodzaj}</td><td className={td}>{k.kontrahent}</td><td className={`${td} font-bold`}>{k.nr_dokumentu}</td><td className={td}>{k.ksef_nr}</td><td className={td}>{dataPL(k.data_wystawienia)}</td><td className={`${td} font-black text-rose-600`}>{zl(n(k.kwota))}</td><td className={`${td} text-slate-500`}>{k.opis}</td>
                      <td className={td}><button onClick={() => usunKoszt(k)} className="text-rose-600 font-black cursor-pointer" title="Usuń">✕</button></td></tr>
                  ))}
                  {koszty.length === 0 && <tr><td className={td} colSpan={8}>Brak kosztów.</td></tr>}
                </tbody>
                <tfoot className="bg-slate-50 font-black"><tr><td className={td} colSpan={5}>Razem</td><td className={td}>{zl(p.kosztySuma)}</td><td className={td} colSpan={2}></td></tr></tfoot>
              </table>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <select value={nowyKoszt.rodzaj} onChange={e => setNowyKoszt(s => ({ ...s, rodzaj: e.target.value }))} className={pole}>
                {Object.entries(RODZAJE_KOSZTU).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input value={nowyKoszt.kontrahent} onChange={e => setNowyKoszt(s => ({ ...s, kontrahent: e.target.value }))} placeholder="Kontrahent (opcjonalnie)" className={pole} />
              <input value={nowyKoszt.nr} onChange={e => setNowyKoszt(s => ({ ...s, nr: e.target.value }))} placeholder="Nr dokumentu" className={pole} />
              <input value={nowyKoszt.ksef} onChange={e => setNowyKoszt(s => ({ ...s, ksef: e.target.value }))} placeholder="Nr KSeF (opcjonalnie)" className={pole} />
              <input type="date" value={nowyKoszt.data} onChange={e => setNowyKoszt(s => ({ ...s, data: e.target.value }))} className={pole} />
              <input value={nowyKoszt.kwota} onChange={e => setNowyKoszt(s => ({ ...s, kwota: e.target.value }))} placeholder="Kwota brutto zł" inputMode="decimal" className={pole} />
              <input value={nowyKoszt.opis} onChange={e => setNowyKoszt(s => ({ ...s, opis: e.target.value }))} placeholder="Opis (opcjonalnie)" className={pole} />
              <button onClick={dodajKoszt} className={`${przycisk} bg-emerald-600 text-white hover:bg-emerald-700`} data-karta-dodaj-koszt>Dodaj koszt</button>
            </div>
          </div>

          {/* 6. Zwroty, rezygnacje i korekty */}
          <div className={sekcja}>
            <h2 className={naglowek}>6. Zwroty, rezygnacje i korekty</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50"><tr><th className={th}>Data</th><th className={th}>Osoba</th><th className={th}>Rodzaj</th><th className={th}>Kwota</th><th className={th}>Opis</th></tr></thead>
                <tbody>
                  {zwrotyIKorekty.map(w => (
                    <tr key={w.id} className="border-t border-slate-100"><td className={td}>{w.data ? dataPL(w.data) : 'brak daty'}</td><td className={`${td} font-bold`}>{osoba(w)}</td><td className={td}>{RODZAJE[w.rodzaj]}</td><td className={`${td} font-black`}>{zl(n(w.kwota))}</td><td className={`${td} text-slate-500`}>{w.opis}</td></tr>
                  ))}
                  {zwrotyIKorekty.length === 0 && <tr><td className={td} colSpan={5}>Brak zwrotów i korekt.</td></tr>}
                </tbody>
              </table>
            </div>
            {rezygnacje.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50"><tr><th className={th}>Rezygnacja – osoba</th><th className={th}>Data</th><th className={th}>Wpłacono</th><th className={th}>Zwrot</th><th className={th}>Status zwrotu</th><th className={th}>Zatrzymano</th></tr></thead>
                  <tbody>
                    {rezygnacje.map(r => (
                      <tr key={r.id} className="border-t border-slate-100"><td className={`${td} font-bold`}>{osoba(r)}</td><td className={td}>{dataPL(r.utworzono_at)}</td><td className={td}>{zl(n(r.wplacono))}</td><td className={td}>{zl(n(r.zwrot))}</td>
                        <td className={td}>{n(r.zwrot) > 0 ? (r.zwrot_at ? `zwrócono ${dataPL(r.zwrot_at)}` : 'do zwrotu') : '–'}</td><td className={td}>{zl(Math.max(n(r.wplacono) - n(r.zwrot), 0))}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
