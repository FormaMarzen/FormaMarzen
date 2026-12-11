"use client";

// Strona z linkiem do umowy obozu dla dodatkowej osoby (krok C) – bez logowania.
// Link (losowy, 64 znaki) dostaje osoba, która zapisała uczestnika i za niego płaci. Uczestnik (albo jego rodzic /
// opiekun prawny, gdy z PESEL-u wynika, że ma mniej niż 18 lat) uzupełnia dane, czyta umowę, zaznacza zgody i podpisuje.
// Wszystko sprawdza i zapisuje baza: wydarzenie_umowa_link (stan i podgląd) oraz wydarzenie_umowa_link_podpisz.
// Zasady: supabase/migrations/20261231230000_wydarzenia_linki_dodatkowych.sql
// Krok D: gdy znany jest dokładny termin, ten sam link pokazuje aneks do podpisu (wydarzenie_aneks_link_podpisz,
// supabase/migrations/20261231236000_wydarzenia_aneks.sql).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import {
  bladDanychDoUmowy,
  oczyscPesel,
  peselDataUrodzenia,
  peselPoprawny,
} from '@/lib/daneDoUmowy';
import { cenaPL, dataICzasPL, komunikatBledu } from '@/lib/umowy';
import { zapiszPlik } from '@/lib/umowaPdf';
import {
  OPIEKUN_ANEKS_OBOZU,
  OPIEKUN_OBOZU,
  OSWIADCZENIE_DANE_LINK,
  ZGODA_ANEKS_OBOZU,
  ZGODA_UMOWA_OBOZU,
  ZGODA_ZADATEK_OBOZU,
  dataAneksuPL,
  pdfAneksuObozu,
  pdfUmowyObozu,
  terminAneksuPL,
  type AneksObozu,
  type UmowaObozu,
} from '@/lib/umowaObozu';

// Osobny klient bez sesji: nawet gdy link otworzy ktoś zalogowany, podpis nie trafi na jego konto
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'fm-umowa-obozu-link' },
});

type StanLinku = {
  ok: boolean;
  powod?: string;
  stan?: 'do_podpisu' | 'podpisana' | 'wygasla' | 'aneks';
  tytul?: string | null;
  osoba?: { imie?: string; nazwisko?: string } | null;
  platnik?: string | null;
  wazny_do?: string | null;
  podpisano_at?: string | null;
  cena?: number | string | null;
  zadatek?: number | string | null;
  tresc?: string | null;
  // krok D: aneks z dokładnym terminem
  opiekun?: { imie?: string; nazwisko?: string } | null;
  aneks?: { id: number; numer: number; data_od: string; godz_od?: string | null; data_do: string; godz_do?: string | null;
    termin_doplaty?: string | null; reszta?: number | string | null } | null;
  aneks_podpisany?: number | null;
};

// Czy osoba z tą datą urodzenia (RRRR-MM-DD) ma dziś mniej niż 18 lat (czas polski)
function czyMaloletni(urodzenie: string | null): boolean {
  if (!urodzenie) return false;
  const dzis = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
  const granica = `${Number(dzis.slice(0, 4)) - 18}${dzis.slice(4)}`;
  return urodzenie > granica;
}

export default function UmowaObozuLink() {
  const params = useParams();
  const token = String((Array.isArray(params?.token) ? params.token[0] : params?.token) || '').toLowerCase();

  const [info, setInfo] = useState<StanLinku | null>(null);
  const [tresc, setTresc] = useState('');
  const [pesel, setPesel] = useState('');
  const [dowod, setDowod] = useState('');
  const [adres, setAdres] = useState('');
  const [kod, setKod] = useState('');
  const [miejscowosc, setMiejscowosc] = useState('');
  const [opImie, setOpImie] = useState('');
  const [opNazwisko, setOpNazwisko] = useState('');
  const [opiekun, setOpiekun] = useState(false);
  const [zgoda1, setZgoda1] = useState(false);
  const [zgoda2, setZgoda2] = useState(false);
  const [zgoda3, setZgoda3] = useState(false);
  const [praca, setPraca] = useState(false);
  const [blad, setBlad] = useState('');
  const [podpisana, setPodpisana] = useState<UmowaObozu | null>(null);
  // krok D: aneks (stan linku 'aneks' – od razu albo zaraz po podpisaniu umowy)
  const [aneksInfo, setAneksInfo] = useState<StanLinku | null>(null);
  const [aneksZgoda, setAneksZgoda] = useState(false);
  const [aneksOpiekun, setAneksOpiekun] = useState(false);
  const [aneksPodpisany, setAneksPodpisany] = useState<AneksObozu | null>(null);
  const licznik = useRef(0);

  const urodzenie = useMemo(() => (peselPoprawny(pesel) ? peselDataUrodzenia(pesel) : null), [pesel]);
  const maloletni = czyMaloletni(urodzenie);

  // Stan linku przy wejściu
  useEffect(() => {
    let anulowano = false;
    supabase.rpc('wydarzenie_umowa_link', { p_token: token, p_dane: null }).then(({ data, error }) => {
      if (anulowano) return;
      const wynik = (data || null) as StanLinku | null;
      if (error || !wynik) { setInfo({ ok: false, powod: 'Nie udało się wczytać umowy. Sprawdź internet i odśwież stronę.' }); return; }
      setInfo(wynik);
      if (wynik.stan === 'aneks') setAneksInfo(wynik);
      else setTresc(String(wynik.tresc || ''));
    });
    return () => { anulowano = true; };
  }, [token]);

  // Podgląd treści z wpisanymi danymi (baza wypełnia wzór; nic nie zapisuje)
  useEffect(() => {
    if (info?.stan !== 'do_podpisu' || podpisana) return;
    const nr = ++licznik.current;
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('wydarzenie_umowa_link', {
        p_token: token,
        p_dane: {
          pesel: oczyscPesel(pesel), nr_dowodu: dowod, adres, kod_pocztowy: kod, miejscowosc,
          opiekun: maloletni ? { imie: opImie, nazwisko: opNazwisko } : null,
        },
      });
      const wynik = (data || null) as StanLinku | null;
      if (nr !== licznik.current || !wynik) return;
      if (wynik.stan && wynik.stan !== 'do_podpisu') { setInfo(wynik); return; }
      if (wynik.tresc) setTresc(wynik.tresc);
    }, 600);
    return () => clearTimeout(t);
  }, [token, info?.stan, podpisana, pesel, dowod, adres, kod, miejscowosc, opImie, opNazwisko, maloletni]);

  const bladDanych = bladDanychDoUmowy(pesel, dowod, adres, null, kod, miejscowosc);
  const bladOpiekuna = !maloletni ? null
    : (opImie.trim().length < 2 || opNazwisko.trim().length < 2) ? 'Podaj imię i nazwisko rodzica lub opiekuna prawnego.'
    : !opiekun ? 'Zaznacz, że podpisujesz jako rodzic lub opiekun prawny.' : null;
  const mozna = !bladDanych && !bladOpiekuna && zgoda1 && zgoda2 && zgoda3 && !praca;

  const podpisz = async () => {
    setBlad('');
    if (bladDanych || bladOpiekuna) { setBlad(bladDanych || bladOpiekuna || ''); return; }
    setPraca(true);
    const { data, error } = await supabase.rpc('wydarzenie_umowa_link_podpisz', {
      p_token: token,
      p_pesel: oczyscPesel(pesel),
      p_nr_dowodu: dowod,
      p_adres: adres,
      p_kod_pocztowy: kod,
      p_miejscowosc: miejscowosc,
      p_opiekun_imie: maloletni ? opImie : null,
      p_opiekun_nazwisko: maloletni ? opNazwisko : null,
      p_opiekun: maloletni && opiekun,
      p_zgoda_umowa: zgoda1,
      p_zgoda_zadatek: zgoda2,
      p_oswiadczenie: zgoda3,
      p_urzadzenie: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    setPraca(false);
    const wynik = data as { ok?: boolean; umowa?: UmowaObozu } | null;
    if (error || !wynik?.ok || !wynik.umowa) { setBlad(error?.message || 'Nie udało się zawrzeć umowy. Spróbuj jeszcze raz.'); return; }
    setPodpisana(wynik.umowa);
    // znany już dokładny termin – zaraz po umowie podpisuje się aneks (baza przygotowała go przy podpisie umowy)
    const { data: poUmowie } = await supabase.rpc('wydarzenie_umowa_link', { p_token: token, p_dane: null });
    const stanPo = (poUmowie || null) as StanLinku | null;
    if (stanPo?.ok && stanPo.stan === 'aneks') setAneksInfo(stanPo);
  };

  const podpiszAneks = async () => {
    if (!aneksInfo?.aneks) return;
    setBlad('');
    setPraca(true);
    const { data, error } = await supabase.rpc('wydarzenie_aneks_link_podpisz', {
      p_token: token,
      p_zgoda: aneksZgoda,
      p_opiekun: aneksOpiekun,
      p_urzadzenie: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });
    setPraca(false);
    const wynik = data as { ok?: boolean; aneks?: AneksObozu } | null;
    if (error || !wynik?.ok || !wynik.aneks) { setBlad(error?.message || 'Nie udało się podpisać aneksu. Spróbuj jeszcze raz.'); return; }
    setAneksPodpisany(wynik.aneks);
  };

  const pobierzPdfAneksu = async () => {
    if (!aneksPodpisany) return;
    setBlad('');
    try {
      const { nazwa, blob } = await pdfAneksuObozu(aneksPodpisany);
      zapiszPlik(nazwa, blob);
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się przygotować PDF.'));
    }
  };

  const pobierzPdf = async () => {
    if (!podpisana) return;
    setBlad('');
    try {
      const { nazwa, blob } = await pdfUmowyObozu(podpisana);
      zapiszPlik(nazwa, blob);
    } catch (e) {
      setBlad(komunikatBledu(e, 'Nie udało się przygotować PDF.'));
    }
  };

  const osoba = [info?.osoba?.imie, info?.osoba?.nazwisko].filter(Boolean).join(' ');
  const pole = (id: string, etykieta: string, wartosc: string, ustaw: (v: string) => void, opcje: { placeholder?: string; inputMode?: 'numeric' | 'text'; maxLength?: number; podpowiedz?: string } = {}) => (
    <label className="block">
      <span className="text-[11px] font-bold text-slate-600">{etykieta}</span>
      <input data-testid={id} value={wartosc} onChange={e => ustaw(e.target.value)} placeholder={opcje.placeholder}
        inputMode={opcje.inputMode} maxLength={opcje.maxLength} autoComplete="off"
        className="mt-0.5 w-full border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400" />
      {opcje.podpowiedz && <span className="block text-[10.5px] text-slate-500 mt-0.5 leading-snug">{opcje.podpowiedz}</span>}
    </label>
  );
  const zgoda = (id: string, wartosc: boolean, ustaw: (v: boolean) => void, tekst: string) => (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <input type="checkbox" data-testid={id} checked={wartosc} onChange={e => ustaw(e.target.checked)}
        className="mt-0.5 w-4 h-4 accent-sky-700 shrink-0" />
      <span className="text-[12px] text-slate-800 leading-snug">{tekst}</span>
    </label>
  );

  const aneksOpiekunNazwa = [aneksInfo?.opiekun?.imie, aneksInfo?.opiekun?.nazwisko].filter(Boolean).join(' ');
  const renderAneks = () => {
    if (aneksPodpisany) {
      return (
        <div data-testid="umowa-link-aneks-gotowe" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-2">
          <div className="font-black text-emerald-800">✅ Aneks nr {aneksPodpisany.numer} podpisany</div>
          <p className="text-xs text-emerald-900">
            Termin: <strong>{terminAneksuPL(aneksPodpisany)}</strong>. Podpisano {dataICzasPL(aneksPodpisany.podpisano_at)}.
            Pobierz aneks jako PDF i zachowaj razem z umową.
          </p>
          <button type="button" data-testid="umowa-link-aneks-pdf" onClick={pobierzPdfAneksu}
            className="bg-violet-700 hover:bg-violet-800 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
            📝 Pobierz aneks (PDF)
          </button>
        </div>
      );
    }
    const a = aneksInfo?.aneks;
    if (!a) return null;
    const mozeAneks = aneksZgoda && (!aneksOpiekunNazwa || aneksOpiekun) && !praca;
    const reszta = Number(a.reszta ?? 0);
    return (
      <div data-testid="umowa-link-aneks" className="bg-white border-2 border-violet-300 rounded-2xl p-3 sm:p-4 space-y-3">
        <div className="font-black text-violet-900">📝 Aneks nr {a.numer} – dokładny termin</div>
        <div className="text-xs space-y-1">
          <div data-testid="umowa-link-aneks-termin"><span className="text-slate-500">Termin:</span> <strong className="text-slate-900">{terminAneksuPL(a)}</strong></div>
          <div><span className="text-slate-500">Pozostało do zapłaty:</span> <strong className="text-slate-900">{reszta > 0 ? cenaPL(reszta) : 'nic – całość opłacona'}</strong>
            {reszta > 0 && a.termin_doplaty ? <> do <strong>{dataAneksuPL(a.termin_doplaty)}</strong></> : null}</div>
        </div>
        <div data-testid="umowa-link-aneks-tresc" className="border border-slate-200 bg-slate-50 rounded-xl p-3 max-h-[45vh] overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-slate-800">
          {aneksInfo?.tresc || 'Wczytywanie…'}
        </div>
        {aneksOpiekunNazwa && (
          <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 space-y-2">
            <p className="text-xs font-bold text-sky-950">Umowę w imieniu niepełnoletniego uczestnika zawarł(a) {aneksOpiekunNazwa} – aneks podpisuje rodzic lub opiekun prawny.</p>
            {zgoda('umowa-link-aneks-opiekun', aneksOpiekun, setAneksOpiekun, OPIEKUN_ANEKS_OBOZU)}
          </div>
        )}
        {zgoda('umowa-link-aneks-zgoda', aneksZgoda, setAneksZgoda, ZGODA_ANEKS_OBOZU)}
        <button type="button" data-testid="umowa-link-aneks-podpisz" disabled={!mozeAneks} onClick={podpiszAneks}
          className="w-full bg-violet-700 hover:bg-violet-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black px-4 py-3 rounded-2xl cursor-pointer uppercase tracking-wider text-sm">
          {praca ? 'Zapisywanie…' : `Podpisuję Aneks nr ${a.numer}`}
        </button>
        <p className="text-[10.5px] text-slate-500 leading-snug">
          Kliknięcie przycisku oznacza podpisanie aneksu. Zapiszemy jego treść, czas, adres IP i urządzenie jako potwierdzenie.
          Bez podpisu aneksu umowa i zapis zostają ważne.
        </p>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-sky-50 py-6 px-4">
      <div className="max-w-2xl mx-auto space-y-4" data-testid="umowa-link" data-stan={aneksPodpisany ? 'aneks-podpisany' : podpisana ? 'podpisana-teraz' : info ? (info.ok ? info.stan : 'blad') : 'wczytywanie'}>
        <div className="text-center">
          <div className="text-[11px] font-black uppercase tracking-widest text-sky-700">Forma Marzeń</div>
          <h1 className="text-xl sm:text-2xl font-black text-sky-950">Umowa udziału w wydarzeniu</h1>
          {info?.tytul && <div className="text-sm font-bold text-slate-700 mt-1">{info.tytul}</div>}
        </div>

        {!info ? (
          <div className="bg-white rounded-2xl p-4 text-xs font-bold text-slate-500">Wczytywanie umowy…</div>
        ) : !info.ok ? (
          <div data-testid="umowa-link-nieprawidlowy" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-sm font-bold text-rose-800">{info.powod}</div>
        ) : podpisana ? (
          <div data-testid="umowa-link-gotowe" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-2">
            <div className="font-black text-emerald-800">✅ Umowa zawarta</div>
            <p className="text-xs text-emerald-900">
              Dziękujemy! Umowa dla: <strong>{osoba || 'uczestnik'}</strong> została zawarta {dataICzasPL(podpisana.podpisano_at)}.
              Pobierz ją teraz jako PDF i zachowaj – po zamknięciu tej strony link pokaże już tylko informację, że umowa jest podpisana.
            </p>
            <button type="button" data-testid="umowa-link-pdf" onClick={pobierzPdf}
              className="bg-sky-800 hover:bg-sky-900 text-white font-black px-4 py-2 rounded-xl cursor-pointer text-xs uppercase tracking-wider">
              📄 Pobierz umowę (PDF)
            </button>
            {aneksInfo?.aneks && !aneksPodpisany && (
              <p data-testid="umowa-link-teraz-aneks" className="text-xs font-bold text-violet-900">Znamy już dokładny termin – teraz podpisz aneks poniżej.</p>
            )}
          </div>
        ) : info.stan === 'aneks' ? (
          <div data-testid="umowa-link-podpisana" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-sm text-emerald-900">
            <div className="font-black">✅ Umowa jest podpisana</div>
            <p className="text-xs mt-1">Uczestnik: <strong>{osoba}</strong>. Podpisano: {dataICzasPL(info.podpisano_at)}.{aneksPodpisany ? '' : ' Znamy już dokładny termin – podpisz aneks poniżej.'}</p>
          </div>
        ) : info.stan === 'podpisana' ? (
          <div data-testid="umowa-link-podpisana" className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-sm text-emerald-900">
            <div className="font-black">✅ Umowa jest już podpisana</div>
            <p className="text-xs mt-1">Uczestnik: <strong>{osoba}</strong>. Podpisano: {dataICzasPL(info.podpisano_at)}. Kopię umowy przekaże Ci klub albo osoba, która Cię zapisała.</p>
            {info.aneks_podpisany ? <p data-testid="umowa-link-aneks-juz" className="text-xs mt-1">📝 Aneks nr {info.aneks_podpisany} (dokładny termin) też jest podpisany.</p> : null}
          </div>
        ) : info.stan === 'wygasla' ? (
          <div data-testid="umowa-link-wygasla" className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-sm font-bold text-amber-900">
            ⌛ {info.powod}
          </div>
        ) : (
          <>
            <div className="bg-white border border-sky-100 rounded-2xl p-3 sm:p-4 text-xs space-y-1.5">
              <div><span className="text-slate-500">Uczestnik:</span> <strong className="text-slate-900" data-testid="umowa-link-osoba">{osoba}</strong></div>
              {info.platnik && <div><span className="text-slate-500">Zapisał(a) i płaci:</span> <strong className="text-slate-900">{info.platnik}</strong></div>}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5"><div className="text-slate-500">Cena udziału</div><div className="font-bold text-slate-900">{info.cena != null ? cenaPL(info.cena) : '—'}</div></div>
                <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5"><div className="text-slate-500">Zadatek</div><div className="font-bold text-slate-900">{info.zadatek != null ? cenaPL(info.zadatek) : '—'}</div></div>
              </div>
              {info.wazny_do && (
                <div data-testid="umowa-link-termin" className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 font-bold text-amber-900">
                  ⏳ Podpisz do {dataICzasPL(info.wazny_do)}. Bez podpisu w terminie zapis wygaśnie, a miejsce wróci do puli.
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-2.5">
              <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">Krok 1 – Dane uczestnika</div>
              {pole('umowa-link-pesel', 'PESEL uczestnika', pesel, setPesel, { inputMode: 'numeric', maxLength: 13, placeholder: '11 cyfr' })}
              {maloletni && (
                <div data-testid="umowa-link-maloletni" className="bg-sky-50 border border-sky-200 rounded-xl p-3 space-y-2">
                  <p className="text-xs font-bold text-sky-950">Z numeru PESEL wynika, że uczestnik ma mniej niż 18 lat – umowę w jego imieniu zawiera rodzic lub opiekun prawny.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {pole('umowa-link-opiekun-imie', 'Imię rodzica / opiekuna', opImie, setOpImie, { maxLength: 60 })}
                    {pole('umowa-link-opiekun-nazwisko', 'Nazwisko rodzica / opiekuna', opNazwisko, setOpNazwisko, { maxLength: 80 })}
                  </div>
                  {zgoda('umowa-link-opiekun', opiekun, setOpiekun, OPIEKUN_OBOZU)}
                </div>
              )}
              {pole('umowa-link-dowod', 'Numer dowodu osobistego', dowod, setDowod, {
                maxLength: 12, placeholder: 'np. ABC123456',
                podpowiedz: maloletni ? 'Jeśli uczestnik nie ma dowodu osobistego, wpisz numer dowodu rodzica / opiekuna.' : undefined,
              })}
              {pole('umowa-link-adres', 'Ulica i numer domu', adres, setAdres, { maxLength: 200, placeholder: 'np. ul. Przykładowa 1/2' })}
              <div className="grid grid-cols-[7rem_1fr] gap-2">
                {pole('umowa-link-kod', 'Kod pocztowy', kod, setKod, { maxLength: 6, placeholder: '00-000', inputMode: 'numeric' })}
                {pole('umowa-link-miejscowosc', 'Miejscowość', miejscowosc, setMiejscowosc, { maxLength: 80 })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">Krok 2 – Przeczytaj umowę</div>
              <div data-testid="umowa-link-tresc" className="border border-slate-200 bg-white rounded-2xl p-3 sm:p-4 max-h-[50vh] overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-slate-800">
                {tresc || 'Wczytywanie…'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-2.5">
              <div className="text-[11px] font-black uppercase tracking-wider text-slate-500">Krok 3 – Zgody</div>
              {zgoda('umowa-link-zgoda-umowa', zgoda1, setZgoda1, ZGODA_UMOWA_OBOZU)}
              {zgoda('umowa-link-zgoda-zadatek', zgoda2, setZgoda2, ZGODA_ZADATEK_OBOZU)}
              {zgoda('umowa-link-zgoda-dane', zgoda3, setZgoda3, OSWIADCZENIE_DANE_LINK)}
            </div>

            {(bladDanych || bladOpiekuna) && (pesel || dowod || adres) && (
              <div data-testid="umowa-link-podpowiedz" className="text-[11px] font-bold text-amber-800">{bladDanych || bladOpiekuna}</div>
            )}
            <button type="button" data-testid="umowa-link-podpisz" disabled={!mozna} onClick={podpisz}
              className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black px-4 py-3 rounded-2xl cursor-pointer uppercase tracking-wider text-sm">
              {praca ? 'Zapisywanie…' : 'Zawieram umowę z obowiązkiem zapłaty'}
            </button>
            <p className="text-[10.5px] text-slate-500 leading-snug">
              Kliknięcie przycisku oznacza zawarcie umowy. Zapiszemy treść umowy z danymi, czas, adres IP i urządzenie jako potwierdzenie.
              Dane uczestnika są tylko w tej umowie – nie zakładamy konta.
            </p>
          </>
        )}

        {info?.ok && (aneksInfo?.aneks || aneksPodpisany) && renderAneks()}

        {blad && <div data-testid="umowa-link-blad" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{blad}</div>}
      </div>
    </div>
  );
}
