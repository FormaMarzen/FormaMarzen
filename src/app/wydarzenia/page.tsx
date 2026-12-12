"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { supabase } from "../raporty/klienci/supabase";
import { isAdminEmail, exactEmailPattern } from '@/lib/admin';
import { authFetch } from '@/lib/authFetch';
import UmowaObozuPodpis from '@/components/UmowaObozuPodpis';
import AneksObozuPodpis from '@/components/AneksObozuPodpis';
import WzoryUmowObozu from '@/components/WzoryUmowObozu';
import { zapiszPlik } from '@/lib/umowaPdf';
import { KOLUMNY_UMOWY_OBOZU, KOLUMNY_ANEKSU_OBOZU, linkUmowyObozu, pdfUmowyObozu, pdfAneksuObozu, terminAneksuPL, type AneksObozu, type LinkUmowyObozu, type UmowaObozu } from '@/lib/umowaObozu';

export type PaymentStatus = "nieoplacone" | "zadatek" | "calosc";
export type KoszulkaPaymentStatus = "nieoplacone" | "calosc";

interface Uczestnik {
  id?: string | number; // numer konta klubowicza (brak – wpis ręczny)
  rowId?: number; // wiersz w tabeli wydarzenia_uczestnicy
  imie: string;
  nazwisko: string;
  email?: string;
  status_platnosci?: PaymentStatus;
  to_ja?: boolean;
  cena?: number | null;
  cena_opis?: string | null;
  zadatek_data?: string | null;
  calosc_data?: string | null;
  rezerwacja_do?: string | null; // zapis czekający na płatność (online 30 minut, gotówka 3 dni)
  wplacono?: number | null;
  zadatek?: number | null;
  zrodlo?: string | null;
  gotowka_kwota?: number | null; // kwota zadeklarowana do zapłaty gotówką
  platnik_id?: number | null; // dodatkowa osoba: klubowicz, który ją zapisał i za nią płaci
  platnik_ja?: boolean; // dodatkowa osoba zapisana przeze mnie (płacę za nią)
  koszulka_rozmiar?: string | null; // koszulka w bonusie za całość (cena doliczona do ceny osoby)
  koszulka_typ?: string | null;
  koszulka_cena?: number | null;
  nadplata?: number | null; // wpłata ponad cenę (np. dwie płatności naraz) – do zwrotu przez klub (administrator)
  nadplata_zwrocono?: number | null;
  nadplata_zwrot_at?: string | null;
  wplacono_online?: number | null; // część wpłaty zapłacona online (administrator) – takiej wpłaty nie da się cofnąć
}

// Wiersz z tabeli wydarzenia_uczestnicy (administrator) albo z funkcji wydarzenia_lista_uczestnikow (pozostali)
interface UczestnikWiersz {
  id: number;
  wydarzenie_id: number;
  klient_id?: number | null;
  imie: string;
  nazwisko: string;
  email?: string | null;
  status_platnosci?: PaymentStatus | null;
  to_ja?: boolean;
  cena?: number | string | null;
  cena_opis?: string | null;
  zadatek_data?: string | null;
  calosc_data?: string | null;
  rezerwacja_do?: string | null;
  wplacono?: number | string | null;
  zadatek?: number | string | null;
  zrodlo?: string | null;
  gotowka_kwota?: number | string | null;
  platnik_id?: number | null;
  platnik_ja?: boolean;
  koszulka_rozmiar?: string | null;
  koszulka_typ?: string | null;
  koszulka_cena?: number | string | null;
  nadplata?: number | string | null;
  nadplata_zwrocono?: number | string | null;
  nadplata_zwrot_at?: string | null;
  wplacono_online?: number | string | null;
}

// Kolumny wydarzenia (uczestnicy są w tabeli wydarzenia_uczestnicy; stara kolumna „uczestnicy” usunięta 10.12.2026)
// PRYWATNOŚĆ (11.12.2026): strefa uczestnika (WhatsApp, zbiórka, ekwipunek, opis, plan) i lista zamówień koszulek
// nie są pobierane wprost – podaje je funkcja wydarzenia_strefa() (uczestnik: strefa; każdy: tylko swoje zamówienie).
const WYDARZENIA_COLS = "id, created_at, tytul, cena, opis, grafika_url, data_od, data_do, zadatek, status, zadatek_do, reszta_do, " +
  "pokaz_whatsapp, pokaz_zbiorka, pokaz_ekwipunek, pokaz_opis_strefy, pokaz_plan_grafika, pokaz_koszulki, koszulki_cena, " +
  "koszulki_termin, koszulki_opis, koszulki_grafika_glowna, koszulki_grafiki, pokaz_bonus_calosc, bonus_calosc_opis, " +
  "bonus_calosc_od, bonus_calosc_do";
// baza bez funkcji wydarzenia_strefa (przed wgraniem zmiany) – te kolumny czytamy jak dotąd
const WYDARZENIA_STREFA_COLS = "id, plan_grafika_url, whatsapp_url, strefa_opis, zbiorka, google_maps_url, ekwipunek, " +
  "plan_grafiki, koszulki_zamowienia";
type StrefaWydarzenia = {
  wydarzenie_id?: number;
  id?: number;
  plan_grafika_url?: string | null;
  whatsapp_url?: string | null;
  strefa_opis?: string | null;
  zbiorka?: string | null;
  google_maps_url?: string | null;
  ekwipunek?: string | null;
  plan_grafiki?: string[] | null;
  koszulki_zamowienia?: ZamowienieKoszulki[] | null;
};
// + cena koszulki w bonusie (kolumna z 10.12.2026; gdy baza jej jeszcze nie ma – pobieramy bez niej)
const WYDARZENIA_COLS_KOSZULKA = WYDARZENIA_COLS + ", koszulka_bonus_cena";
// + wzór umowy obozu (kolumna z 10.12.2026, krok B; gdy baza jej jeszcze nie ma – pobieramy bez niej)
const WYDARZENIA_COLS_UMOWA = WYDARZENIA_COLS_KOSZULKA + ", umowa_wzor_id";
// + aneks z dokładnym terminem (kolumny z 11.12.2026, krok D; gdy baza ich jeszcze nie ma – pobieramy bez nich)
const WYDARZENIA_COLS_ANEKS = WYDARZENIA_COLS_UMOWA + ", aneks_wzor_id, aneks_data_od, aneks_godz_od, aneks_data_do, aneks_godz_do, " +
  "aneks_termin_doplaty, aneks_przygotowano_at";

const zWiersza = (r: UczestnikWiersz): Uczestnik => ({
  rowId: Number(r.id),
  id: r.klient_id ?? undefined,
  imie: r.imie || "",
  nazwisko: r.nazwisko || "",
  email: r.email || undefined,
  status_platnosci: (r.status_platnosci || "nieoplacone") as PaymentStatus,
  to_ja: !!r.to_ja,
  cena: r.cena === null || r.cena === undefined ? null : Number(r.cena),
  cena_opis: r.cena_opis ?? null,
  zadatek_data: r.zadatek_data ?? null,
  calosc_data: r.calosc_data ?? null,
  rezerwacja_do: r.rezerwacja_do ?? null,
  wplacono: r.wplacono === null || r.wplacono === undefined ? null : Number(r.wplacono),
  zadatek: r.zadatek === null || r.zadatek === undefined ? null : Number(r.zadatek),
  zrodlo: r.zrodlo ?? null,
  gotowka_kwota: r.gotowka_kwota === null || r.gotowka_kwota === undefined ? null : Number(r.gotowka_kwota),
  platnik_id: r.platnik_id ?? null,
  platnik_ja: !!r.platnik_ja,
  koszulka_rozmiar: r.koszulka_rozmiar ?? null,
  koszulka_typ: r.koszulka_typ ?? null,
  koszulka_cena: r.koszulka_cena === null || r.koszulka_cena === undefined ? null : Number(r.koszulka_cena),
  // kolumny nadpłaty (od 11.12.2026; baza bez nich – brak informacji o nadpłacie)
  nadplata: r.nadplata === null || r.nadplata === undefined ? null : Number(r.nadplata),
  nadplata_zwrocono: r.nadplata_zwrocono === null || r.nadplata_zwrocono === undefined ? null : Number(r.nadplata_zwrocono),
  nadplata_zwrot_at: r.nadplata_zwrot_at ?? null,
  // część wpłaty online (od W3; baza bez kolumny – nie wiadomo, sprawdza to funkcja cofania w bazie)
  wplacono_online: r.wplacono_online === null || r.wplacono_online === undefined ? null : Number(r.wplacono_online)
});

export interface OsobaDodatkowa {
  imie: string;
  nazwisko: string;
}

// Kwota do zapłaty za osoby zapisującego (jak w bazie): zadatek – osoby bez wpłaty; całość – reszta za wszystkich
export const kwotaGrupy = (osoby: Uczestnik[], rodzaj: "zadatek" | "calosc"): number => {
  const suma = osoby.reduce((acc, u) => {
    if (u.cena == null || u.status_platnosci === "calosc" || u.cena <= (u.wplacono ?? 0)) return acc;
    if (rodzaj === "zadatek") {
      if ((u.wplacono ?? 0) > 0) return acc;
      return acc + (u.zadatek != null && u.zadatek > 0 && u.zadatek < u.cena ? u.zadatek : u.cena);
    }
    return acc + (u.cena - (u.wplacono ?? 0));
  }, 0);
  return Math.round(suma * 100) / 100;
};

// Numer zamówienia Autopay dla zapisu na wydarzenie (najwyżej 32 znaki)
const numerZamowieniaZapisu = (wydarzenieId: number | string, klientId: number): string =>
  `WYD-${wydarzenieId}-${klientId}-${Date.now()}`.substring(0, 32);

// Zapis czekający na płatność (miejsce trzymane: online 30 minut, gotówka 3 dni)
export const czyRezerwacja = (u?: Uczestnik | null): boolean =>
  !!u && !!u.rezerwacja_do && (u.status_platnosci || "nieoplacone") === "nieoplacone";

// Zapis czekający na wpłatę gotówką w klubie (potwierdza administrator)
export const czyRezerwacjaGotowka = (u?: Uczestnik | null): boolean => czyRezerwacja(u) && u?.zrodlo === "gotowka";

const formatTerminPL = (iso: string) => new Date(iso).toLocaleString("pl-PL", {
  timeZone: "Europe/Warsaw", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"
});

// Rezygnacja uczestnika (administrator): ślad po usuniętym uczestniku i decyzja o zwrocie
type RezygnacjaUczestnika = {
  id: number;
  wydarzenie_id: number | null;
  imie: string | null;
  nazwisko: string | null;
  klient_id: number | null;
  platnik_id: number | null;
  wplacono: number | null;
  zwrot: number | null;
  zwrot_at: string | null;
  utworzono_at: string;
};

// Kwota z groszami, gdy nie jest pełna (np. 250 PLN, 249,50 PLN)
const kwotaPLN = (n: number): string => {
  const r = Math.round(Number(n) * 100) / 100;
  return Number.isInteger(r) ? `${r} PLN` : `${r.toFixed(2).replace(".", ",")} PLN`;
};

// Umowa dodatkowej osoby widziana przez administratora (krok C: podpis przez link, rozliczenie po wygaśnięciu)
type UmowaDodatkowejAdmin = {
  id: number;
  wydarzenie_id: number | null;
  uczestnik_id: number | null;
  status: string;
  szczegoly?: { osoba?: { imie?: string; nazwisko?: string } | null; brak_podpisu?: boolean; podpisal_opiekun?: string } | null;
  platnik_id: number | null;
  podpis_wazny_do?: string | null;
  przepadlo?: number | string | null;
  do_zwrotu?: number | string | null;
  zwrot_at?: string | null;
  status_zmiana_at?: string | null;
};
const nazwaOsobyUmowy = (o?: { imie?: string; nazwisko?: string } | null) => [o?.imie, o?.nazwisko].filter(Boolean).join(" ").trim() || "osoba";

export interface ZamowienieKoszulki {
  id?: string | number;
  imie: string;
  nazwisko: string;
  email?: string;
  rozmiar: string;
  typ?: string;
  status_platnosci?: KoszulkaPaymentStatus;
  data_zamowienia?: string;
  nr?: string; // własny numer zamówienia (11.12.2026) – dwie koszulki tej samej osoby się nie mylą
}

// numer nowego zamówienia koszulki (jak w bazie: losowy tekst)
const nowyNrKoszulki = (): string => {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {}
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
};

// „widziane” zamówienia koszulek u administratora: klucz po numerze zamówienia; stary klucz (osoba) wystarcza,
// gdy ta osoba ma w wydarzeniu tylko jedno zamówienie – żeby po dodaniu numerów nie wróciły stare „!”
const kluczOsobyKoszulki = (z: ZamowienieKoszulki) => String(z.id || z.email || z.imie);
const koszulkaWidziana = (wid: string | number, z: ZamowienieKoszulki, wszystkie: ZamowienieKoszulki[]): boolean => {
  try {
    if (z.nr && localStorage.getItem(`seen_koszulka_order_${wid}_nr_${z.nr}`)) return true;
    const osoba = kluczOsobyKoszulki(z);
    const ile = wszystkie.filter(x => kluczOsobyKoszulki(x) === osoba).length;
    return ile <= 1 && !!localStorage.getItem(`seen_koszulka_order_${wid}_${osoba}`);
  } catch { return true; }
};
const oznaczKoszulkiWidziane = (wid: string | number, lista: ZamowienieKoszulki[]) => {
  try {
    lista.forEach(z => {
      localStorage.setItem(`seen_koszulka_order_${wid}_${kluczOsobyKoszulki(z)}`, "true");
      if (z.nr) localStorage.setItem(`seen_koszulka_order_${wid}_nr_${z.nr}`, "true");
    });
  } catch {}
};

// Sprawdzenie dat w formularzu wydarzenia (luka 1, 11.12.2026).
// Błędy (zapis zablokowany) – daty niemożliwe: koniec przed początkiem, reszta przed zadatkiem, pule „od” po „do”
// albo nachodzące na siebie. Ostrzeżenia (pytanie „Zapisać mimo to?”) – daty nietypowe, ale możliwe.
type DatyFormularza = {
  data_od: string; data_do: string; zadatek_do: string; reszta_do: string;
  pokaz_koszulki: boolean; koszulki_termin: string;
  bonus_calosc_od: string; bonus_calosc_do: string;
  progi_cenowe: { cena: string; data_od?: string | null; data_do: string }[];
};
const dataPL = (d: string) => d.slice(0, 10).split("-").reverse().join(".");
const sprawdzDatyWydarzenia = (f: DatyFormularza, dzis: string, noweWydarzenie: boolean) => {
  const bledy: string[] = [];
  const ostrzezenia: string[] = [];
  const od = (f.data_od || "").slice(0, 10), doD = (f.data_do || "").slice(0, 10);
  if (!od || !doD) bledy.push("Podaj datę rozpoczęcia i zakończenia wydarzenia.");
  else if (doD < od) bledy.push(`Data zakończenia (${dataPL(doD)}) jest wcześniejsza niż data rozpoczęcia (${dataPL(od)}).`);
  const zad = (f.zadatek_do || "").slice(0, 10), reszta = (f.reszta_do || "").slice(0, 10);
  if (zad && reszta && reszta < zad) bledy.push(`Termin płatności reszty (${dataPL(reszta)}) jest wcześniejszy niż termin zadatku (${dataPL(zad)}).`);
  const bOd = (f.bonus_calosc_od || "").slice(0, 10), bDo = (f.bonus_calosc_do || "").slice(0, 10);
  if (bOd && bDo && bDo < bOd) bledy.push(`Bonus za całość: data „do” (${dataPL(bDo)}) jest wcześniejsza niż data „od” (${dataPL(bOd)}).`);
  // pule zapisywane do bazy (z ceną i datą „do”) – numer jak na liście w formularzu
  const pule = f.progi_cenowe
    .map((p, i) => ({ nr: i + 1, od: (p.data_od || "").slice(0, 10), do: (p.data_do || "").slice(0, 10), cena: (p.cena || "").trim() }))
    .filter(p => p.cena !== "" && p.do);
  pule.forEach(p => {
    if (p.od && p.od > p.do) bledy.push(`Pula ${p.nr}: data „od” (${dataPL(p.od)}) jest późniejsza niż data „do” (${dataPL(p.do)}).`);
  });
  const poKolei = [...pule].sort((a, b) => a.do.localeCompare(b.do) || a.nr - b.nr);
  for (let i = 1; i < poKolei.length; i++) {
    const poprz = poKolei[i - 1], ta = poKolei[i];
    if (ta.od && ta.od <= poprz.do) bledy.push(`Pule ${poprz.nr} i ${ta.nr} nakładają się terminami (pula ${ta.nr} zaczyna się ${dataPL(ta.od)}, a pula ${poprz.nr} trwa do ${dataPL(poprz.do)}).`);
  }
  if (od && zad && zad > od) ostrzezenia.push(`Termin zadatku (${dataPL(zad)}) jest po rozpoczęciu wydarzenia (${dataPL(od)}).`);
  if (doD && reszta && reszta > doD) ostrzezenia.push(`Termin płatności reszty (${dataPL(reszta)}) jest po zakończeniu wydarzenia (${dataPL(doD)}).`);
  const kosz = (f.koszulki_termin || "").slice(0, 10);
  if (f.pokaz_koszulki && doD && kosz && kosz > doD) ostrzezenia.push(`Termin zamawiania koszulek (${dataPL(kosz)}) jest po zakończeniu wydarzenia (${dataPL(doD)}).`);
  pule.forEach(p => {
    if (doD && p.do > doD) ostrzezenia.push(`Pula ${p.nr} trwa do ${dataPL(p.do)} – po zakończeniu wydarzenia (${dataPL(doD)}).`);
  });
  if (noweWydarzenie && doD && doD < dzis) ostrzezenia.push(`Nowe wydarzenie kończy się w przeszłości (${dataPL(doD)}) – sprawdź rok.`);
  return { bledy, ostrzezenia };
};

export interface ProgCenowy {
  id?: number;
  wydarzenie_id?: number;
  cena: string;
  data_od?: string | null;
  data_do: string;
  liczba_miejsc: number;
  miejsca_poczatkowe?: number | null;
  kolejnosc?: number;
  wyprzedana_dnia?: string | null;
}

// Cena na dany dzień liczona w bazie (wydarzenie_cena_dnia): cena rośnie codziennie do ceny następnej puli
export interface CenaDnia {
  etap: "trwa" | "przed" | "koniec" | "brak_pul";
  dzien?: string;
  pula_id?: number;
  cena?: number;
  sprzedaz_start?: string;
  pula_koniec?: string;
  miejsca_wolne?: number;
}

interface KlientBaza {
  id: string | number;
  imie: string;
  nazwisko: string;
  email?: string;
  camp_discount_type?: string | null;
  camp_discount_amount?: number | null;
  camp_discount_unit?: string | null;
  camp_discount_expiration?: string | null;
}

interface Wydarzenie {
  id: number;
  tytul: string;
  data_od: string;
  data_do: string;
  cena: string;
  zadatek: string;
  zadatek_do?: string | null;
  reszta_do?: string | null;
  opis: string;
  grafika_url: string | null;
  status: string;
  uczestnicy?: Uczestnik[];
  progi_cenowe?: ProgCenowy[];

  pokaz_bonus_calosc?: boolean;
  bonus_calosc_opis?: string | null;
  bonus_calosc_od?: string | null;
  bonus_calosc_do?: string | null;
  koszulka_bonus_cena?: number | string | null; // cena koszulki przy opłacie całości (bonus)
  umowa_wzor_id?: number | null; // wzór umowy obozu – podpis przy zapisie, przed zapłatą (krok B)
  aneks_wzor_id?: number | null; // aneks z dokładnym terminem (krok D) – ustawia „Przygotuj aneks”
  aneks_data_od?: string | null;
  aneks_godz_od?: string | null;
  aneks_data_do?: string | null;
  aneks_godz_do?: string | null;
  aneks_termin_doplaty?: string | null;
  aneks_przygotowano_at?: string | null;
  
  pokaz_whatsapp?: boolean;
  whatsapp_url?: string | null;
  
  pokaz_zbiorka?: boolean;
  zbiorka?: string | null;
  google_maps_url?: string | null;
  
  pokaz_ekwipunek?: boolean;
  ekwipunek?: string | null;
  
  pokaz_opis_strefy?: boolean;
  strefa_opis?: string | null;
  
  pokaz_plan_grafika?: boolean;
  plan_grafiki?: string[];

  pokaz_koszulki?: boolean;
  koszulki_cena?: string | null;
  koszulki_termin?: string | null;
  koszulki_opis?: string | null;
  koszulki_grafika_glowna?: string | null;
  koszulki_grafiki?: string[];
  koszulki_zamowienia?: ZamowienieKoszulki[];
}

export const parsePrice = (val?: string | null): number => {
  if (!val) return 0;
  const cleaned = val.replace(/[^0-9.,]/g, "").replace(",", ".");
  return parseFloat(cleaned) || 0;
};

export const obliczReszteKwoty = (cena?: string | null, zadatek?: string | null): string => {
  const c = parsePrice(cena);
  const z = parsePrice(zadatek);
  if (c <= 0) return "0 PLN";
  const roznica = Math.max(0, c - z);
  return kwotaPLN(roznica);
};

const formatDiscountAmount = (amount: number, unit: string) => {
  if (unit === '%') {
    return `${amount}%`;
  }
  return `${amount} PLN`;
};

export const getSortedProgi = (progi?: ProgCenowy[]): ProgCenowy[] => {
  if (!Array.isArray(progi) || progi.length === 0) return [];
  return [...progi].sort((a, b) => {
    const dateDoCompare = (a.data_do || "").localeCompare(b.data_do || "");
    if (dateDoCompare !== 0) return dateDoCompare;
    const dateOdCompare = (a.data_od || "").localeCompare(b.data_od || "");
    if (dateOdCompare !== 0) return dateOdCompare;
    return (a.kolejnosc || 0) - (b.kolejnosc || 0);
  });
};

export const isProgUnavailable = (prog: ProgCenowy, todayStr?: string): boolean => {
  const today = todayStr || new Date().toISOString().split("T")[0];
  const isExpired = Boolean(prog.data_do && prog.data_do < today);
  const isSoldOut = Number(prog.liczba_miejsc) <= 0;
  return isExpired || isSoldOut;
};

export const getActiveProgCenowy = (progi?: ProgCenowy[], todayStr?: string): ProgCenowy | null => {
  const sorted = getSortedProgi(progi);
  if (sorted.length === 0) return null;
  const today = todayStr || new Date().toISOString().split("T")[0];
  const available = sorted.filter((p) => !isProgUnavailable(p, today));
  if (available.length === 0) return null;
  const currentlyStarted = available.find((p) => !p.data_od || p.data_od <= today);
  return currentlyStarted || available[0];
};

export const getProgAvailabilityStats = (prog: ProgCenowy) => {
  const remaining = Math.max(0, Number(prog.liczba_miejsc) || 0);
  const initial = Number(prog.miejsca_poczatkowe) || 0;
  const total = Math.max(remaining, initial);
  const percent = total > 0 ? Math.min(100, Math.max(0, Math.round((remaining / total) * 100))) : 0;
  return { remaining, total, percent };
};

// Przesunięcie czasu polskiego względem UTC (w ms) w danej chwili – +1 h zimą, +2 h latem
const przesuniecieWarszawy = (ms: number): number => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Warsaw", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const jakoUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((jakoUtc - Math.floor(ms / 1000) * 1000) / 60000) * 60000;
};

// Północ w Polsce na początku dnia RRRR-MM-DD (+ przesunięcie o dni) jako chwila – niezależnie od strefy telefonu
const polnocWarszawa = (rok: number, miesiac: number, dzien: number): number => {
  const utc = Date.UTC(rok, miesiac - 1, dzien);
  const proba = utc - przesuniecieWarszawy(utc);
  return utc - przesuniecieWarszawy(proba);
};

// Odliczanie do końca dnia według czasu polskiego (np. „Koniec puli za…”)
export const formatCountdownToEndOfDay = (dateStr?: string | null, nowMs?: number): string | null => {
  if (!dateStr) return null;
  const cleanDate = dateStr.split("T")[0];
  const parts = cleanDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;

  const endOfDay = polnocWarszawa(parts[0], parts[1], parts[2] + 1) - 1;
  const current = nowMs ?? Date.now();
  const diffMs = endOfDay - current;
  if (diffMs <= 0) return null;

  const totalMinutes = Math.floor(diffMs / (1000 * 60));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return `${days} ${days === 1 ? "dzień" : "dni"} ${hours} godz. ${minutes} min`;
  }
  if (hours > 0) {
    return `${hours} godz. ${minutes} min`;
  }
  return `${Math.max(1, minutes)} min`;
};

// Odliczanie do początku dnia (np. „Sprzedaż startuje za…”)
export const formatCountdownToStartOfDay = (dateStr?: string | null, nowMs?: number): string | null => {
  if (!dateStr) return null;
  const parts = dateStr.split("T")[0].split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const dzienPrzed = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  const dzienPrzedStr = dzienPrzed.toISOString().slice(0, 10);
  return formatCountdownToEndOfDay(dzienPrzedStr, nowMs);
};

// Dzisiejsza data według czasu polskiego (RRRR-MM-DD)
export const dzisWarszawa = (nowMs?: number): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw" }).format(new Date(nowMs ?? Date.now()));

// odmiana: 1 miejsce, 2–4 miejsca (22–24…), 5+ miejsc (12–14 miejsc)
const slowoMiejsc = (n: number) => {
  if (n === 1) return "miejsce";
  const r10 = n % 10, r100 = n % 100;
  return r10 >= 2 && r10 <= 4 && (r100 < 12 || r100 > 14) ? "miejsca" : "miejsc";
};

// kwota na przyciskach i w opisach – z groszami, gdy nie jest pełna (tyle samo, ile pobierze bank)
export const formatCenaZl = (cena?: number | null): string => (cena == null ? "" : kwotaPLN(Number(cena)));

export type BonusCaloscStatus = "hidden" | "upcoming" | "active" | "expired";

// Koszulka w bonusie za całość: rozmiary i kroje (jak sprawdza baza)
export const ROZMIARY_KOSZULEK = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
export const KROJE_KOSZULEK = ["męska", "damska", "dziecięca", "inna"];
export type WyborKoszulki = { rozmiar: string; typ: string };

// Cena koszulki w bonusie na dziś (0, gdy bonus wyłączony, bez ceny albo poza datami) – jak liczy baza
export const cenaKoszulkiBonus = (w?: Wydarzenie | null, todayStr?: string): number => {
  if (!w || !w.pokaz_bonus_calosc) return 0;
  const cena = Number(w.koszulka_bonus_cena);
  if (!(cena > 0)) return 0;
  const today = todayStr || dzisWarszawa();
  if (w.bonus_calosc_od && w.bonus_calosc_od > today) return 0;
  if (w.bonus_calosc_do && w.bonus_calosc_do < today) return 0;
  return Math.round(cena * 100) / 100;
};

export const getBonusCaloscStatus = (w?: Wydarzenie | null, todayStr?: string): BonusCaloscStatus => {
  if (!w || !w.pokaz_bonus_calosc || ((!w.bonus_calosc_opis || !w.bonus_calosc_opis.trim()) && !(Number(w.koszulka_bonus_cena) > 0))) {
    return "hidden";
  }
  const today = todayStr || new Date().toISOString().split("T")[0];
  if (w.bonus_calosc_do && w.bonus_calosc_do < today) {
    return "expired";
  }
  if (w.bonus_calosc_od && w.bonus_calosc_od > today) {
    return "upcoming";
  }
  return "active";
};

export default function WydarzeniaPage() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [currentUserEmail, setCurrentUserEmail] = useState("");
  const [currentUserId, setCurrentUserId] = useState<number | string | null>(null);
  const [currentClientName, setCurrentClientName] = useState({ imie: "", nazwisko: "" });
  const [currentUserDiscount, setCurrentUserDiscount] = useState<{
    type: string | null;
    amount: number | null;
    unit: string | null;
    expiration: string | null;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isProcessingAutopay, setIsProcessingAutopay] = useState(false);
  // dodatkowe osoby zapisywane przez klubowicza (imię i nazwisko każdej)
  const [osobyDodatkowe, setOsobyDodatkowe] = useState<OsobaDodatkowa[]>([]);
  // wybór koszulki w bonusie: klucz "ja" | "u:<id zapisu>" | "n:<numer nowej osoby>"; null = bez koszulki
  const [koszulkiWybor, setKoszulkiWybor] = useState<Record<string, WyborKoszulki | null>>({});
  const [wydarzenia, setWydarzenia] = useState<Wydarzenie[]>([]);
  // umowy obozów: klubowicz – swoje, administrator – wszystkie (czekające na podpis i podpisane)
  const [umowyObozu, setUmowyObozu] = useState<UmowaObozu[]>([]);
  const [wzoryUmowObozu, setWzoryUmowObozu] = useState<{ id: number; tytul: string; rodzaj?: string | null }[]>([]);
  // edytor wzorów umów (administrator)
  const [pokazWzoryUmow, setPokazWzoryUmow] = useState(false);
  // krok C: umowy dodatkowych osób podpisywane przez link – zapisujący (moje osoby) i administrator (wszystkie)
  const [linkiMoje, setLinkiMoje] = useState<{ wydarzenieId: number; lista: LinkUmowyObozu[] } | null>(null);
  const [umowyDodatkowychAdmin, setUmowyDodatkowychAdmin] = useState<UmowaDodatkowejAdmin[]>([]);
  const [skopiowanyLink, setSkopiowanyLink] = useState<number | null>(null);
  // okno umowy obozu: co zrobić po podpisie (online – zapłata, gotówka – informacja)
  const [aneksyObozu, setAneksyObozu] = useState<AneksObozu[]>([]);
  const [aneksyDoPodpisu, setAneksyDoPodpisu] = useState<Record<number, number>>({});
  const [oknoAneksu, setOknoAneksu] = useState<{ id: number; tytul: string } | null>(null);
  const [oknoPrzygotujAneks, setOknoPrzygotujAneks] = useState<{ wzorId: string; dataOd: string; godzOd: string; dataDo: string; godzDo: string; terminDoplaty: string } | null>(null);
  const [przygotowujeAneks, setPrzygotowujeAneks] = useState(false);
  // rezygnacja uczestnika (administrator): lista rezygnacji, okno potwierdzenia; null = baza bez tej zmiany (funkcja ukryta)
  const [rezygnacje, setRezygnacje] = useState<RezygnacjaUczestnika[] | null>(null);
  const [oknoRezygnacji, setOknoRezygnacji] = useState<{ rowId: number; osoba: string; wplacono: number; wybor: "brak" | "calosc" | "inna"; kwota: string } | null>(null);
  const [zapisujeRezygnacje, setZapisujeRezygnacje] = useState(false);
  const [bladRezygnacji, setBladRezygnacji] = useState<string | null>(null);
  const [bladAneksu, setBladAneksu] = useState<string | null>(null);
  const [oknoUmowyObozu, setOknoUmowyObozu] = useState<{ dalejTekst?: string; dalejInfo?: string; onDalej?: () => void } | null>(null);
  const [klienciBaza, setKlienciBaza] = useState<KlientBaza[]>([]);
  const [hasUnreadEvents, setHasUnreadEvents] = useState(false);
  const [readVersion, setReadVersion] = useState(0);
  const [nowTimestamp, setNowTimestamp] = useState<number>(() => Date.now());

  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<Wydarzenie | null>(null);

  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const [isMemberKoszulkaModalOpen, setIsMemberKoszulkaModalOpen] = useState(false);
  const [memberKoszulkaRozmiar, setMemberKoszulkaRozmiar] = useState("L");
  const [memberKoszulkaTyp, setMemberKoszulkaTyp] = useState("męska");

  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  // tytuł wydarzenia, z którego admin skopiował treści do nowego wydarzenia (null = zwykłe dodawanie / edycja)
  const [kopiaZ, setKopiaZ] = useState<string | null>(null);
  
  const [form, setForm] = useState({
    tytul: "",
    data_od: new Date().toISOString().split("T")[0],
    data_do: new Date().toISOString().split("T")[0],
    cena: "",
    zadatek: "",
    zadatek_do: "",
    reszta_do: "",
    opis: "",
    grafika_url: "" as string | null,
    status: "wkrotce",
    uczestnicy: [] as Uczestnik[],
    progi_cenowe: [] as ProgCenowy[],

    pokaz_bonus_calosc: false,
    bonus_calosc_opis: "",
    bonus_calosc_od: "",
    bonus_calosc_do: "",
    koszulka_bonus_cena: "",
    umowa_wzor_id: "",
    
    pokaz_whatsapp: false,
    whatsapp_url: "",
    
    pokaz_zbiorka: false,
    zbiorka: "",
    google_maps_url: "",
    
    pokaz_ekwipunek: false,
    ekwipunek: "",
    
    pokaz_opis_strefy: false,
    strefa_opis: "",
    
    pokaz_plan_grafika: false,
    plan_grafiki: [] as string[],

    pokaz_koszulki: false,
    koszulki_cena: "",
    koszulki_termin: "",
    koszulki_opis: "",
    koszulki_grafika_glowna: "" as string | null,
    koszulki_grafiki: [] as string[],
    koszulki_zamowienia: [] as ZamowienieKoszulki[]
  });

  const [klientSearch, setKlientSearch] = useState("");
  const [manualImie, setManualImie] = useState("");
  const [manualNazwisko, setManualNazwisko] = useState("");
  // W8 (11.12.2026): cena dla osoby dopisywanej przez administratora – podpowiedź: dzisiejsza cena wydarzenia
  const [manualCena, setManualCena] = useState("");

  const [koszulkaKlientSearch, setKoszulkaKlientSearch] = useState("");
  const [koszulkaManualImie, setKoszulkaManualImie] = useState("");
  const [koszulkaManualNazwisko, setKoszulkaManualNazwisko] = useState("");
  const [koszulkaSelectedRozmiar, setKoszulkaSelectedRozmiar] = useState("L");
  const [koszulkaSelectedTyp, setKoszulkaSelectedTyp] = useState("męska");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const planFileInputRef = useRef<HTMLInputElement>(null);
  const koszulkaMainFileInputRef = useRef<HTMLInputElement>(null);
  const koszulkaExtraFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchData();
  }, []);

  // Linki do umów osób, za które płacę (baza przy okazji zamyka umowy po terminie podpisu)
  const idWydarzeniaZUmowa = selectedEvent?.umowa_wzor_id && !isAdmin ? selectedEvent.id : null;
  const wczytajLinkiMoje = (wydarzenieId: number) =>
    supabase.rpc("wydarzenie_linki_moje", { p_wydarzenie_id: wydarzenieId }).then(({ data, error }) => {
      // baza bez kroku C (przed wgraniem zmiany) – brak linków, reszta działa jak dotąd
      setLinkiMoje({ wydarzenieId, lista: !error && Array.isArray(data) ? data as LinkUmowyObozu[] : [] });
    });
  useEffect(() => {
    if (idWydarzeniaZUmowa) wczytajLinkiMoje(idWydarzeniaZUmowa);
  }, [idWydarzeniaZUmowa, selectedEvent]);

  // Cena dziś i jutro dla wydarzeń z pulami (liczona w bazie); odświeżana po zmianie dnia
  const [cenyDnia, setCenyDnia] = useState<Record<number, { dzis: CenaDnia | null; jutro: CenaDnia | null }>>({});
  const ustawCenyDnia = (data: unknown, error: unknown) => {
    if (error) {
      console.error("Błąd pobierania cen dnia:", error);
      return;
    }
    const mapa: Record<number, { dzis: CenaDnia | null; jutro: CenaDnia | null }> = {};
    (Array.isArray(data) ? data : []).forEach((r: { wydarzenie_id: number; dzis: CenaDnia | null; jutro: CenaDnia | null }) => {
      mapa[Number(r.wydarzenie_id)] = { dzis: r.dzis, jutro: r.jutro };
    });
    setCenyDnia(mapa);
  };
  const fetchCenyDnia = async () => {
    const { data, error } = await supabase.rpc("wydarzenia_ceny_dnia");
    ustawCenyDnia(data, error);
  };
  const dzienCenRef = useRef(dzisWarszawa());
  // formularz administratora: uczestnicy i liczby miejsc w pulach w chwili otwarcia (zapisy online w tym czasie zostają)
  const znaniUczestnicyRef = useRef<number[]>([]);
  // status płatności każdego uczestnika w chwili otwarcia formularza – baza zmienia status tylko wtedy, gdy zmienił go
  // administrator (wpłata online z czasu edycji nie zostanie cofnięta)
  const wczytaneStatusyRef = useRef<Record<number, string>>({});
  // lista zamówień koszulek z chwili otwarcia formularza – przy zapisie wysyłana tylko, gdy administrator ją zmienił
  // (wpłata z banku w czasie edycji nie zostanie nadpisana starą listą)
  const koszulkiPoczatkoweRef = useRef<string>("[]");
  // strefa uczestnika wczytana z bazy – bez niej edycja nie wysyła pól strefy (nie wymaże WhatsApp, zbiórki itd.)
  const [strefaWczytana, setStrefaWczytana] = useState(false);
  const wczytanePuleRef = useRef<Record<number, number>>({});

  useEffect(() => {
    const interval = setInterval(() => {
      setNowTimestamp(Date.now());
      // po północy (czas polski) – nowa cena dnia
      const dzien = dzisWarszawa();
      if (dzien !== dzienCenRef.current) {
        dzienCenRef.current = dzien;
        fetchCenyDnia();
      }
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (previewImage) setPreviewImage(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [previewImage]);

  // Otwarte wydarzenie zapisane w adresie strony (?wydarzenie=ID) – po odświeżeniu okno otwiera się ponownie
  const adresSprawdzonyRef = useRef(false);
  const ustawAdresWydarzenia = (id: number | string | null) => {
    if (typeof window === "undefined") return;
    const adres = id != null ? `${window.location.pathname}?wydarzenie=${encodeURIComponent(String(id))}` : window.location.pathname;
    if (`${window.location.pathname}${window.location.search}` !== adres) window.history.replaceState(window.history.state, "", adres);
  };

  // Dzień według czasu polskiego (ceny pul zmieniają się o północy w Polsce)
  const dzisiajStr = useMemo(() => dzisWarszawa(nowTimestamp), [nowTimestamp]);

  const checkUnreadEvents = (events: Wydarzenie[], adminCheck = isAdmin) => {
    if (typeof window === "undefined") return;
    const futureEvents = events.filter(w => {
      const dataKoniec = w.data_do || w.data_od;
      return dataKoniec >= dzisiajStr;
    });

    const hasAnyUnread = futureEvents.some(w => {
      const eventUnseen = !localStorage.getItem(`seen_event_${w.id}`);
      let hasNewKoszulkaOrders = false;
      if (adminCheck && w.koszulki_zamowienia) {
        const lista = w.koszulki_zamowienia;
        hasNewKoszulkaOrders = lista.some(z => !koszulkaWidziana(w.id, z, lista));
      }
      return eventUnseen || hasNewKoszulkaOrders;
    });
    setHasUnreadEvents(hasAnyUnread);
  };

  const markEventAsSeen = (eventId: number) => {
    if (typeof window === "undefined") return;
    localStorage.setItem(`seen_event_${eventId}`, "true");
    
    if (isAdmin) {
      const ev = wydarzenia.find(w => w.id === eventId);
      if (ev && ev.koszulki_zamowienia) oznaczKoszulkiWidziane(eventId, ev.koszulki_zamowienia);
    }

    setReadVersion(v => v + 1);
    checkUnreadEvents(wydarzenia);
  };

  // jakikolwiek aneks czeka na mój podpis (moje albo osób, za które płacę)
  const aneksCzeka = !isAdmin && Object.values(aneksyDoPodpisu).some(n => n > 0);

  const isEventUnread = (w: Wydarzenie) => {
    if (typeof window === "undefined") return false;
    const eventUnseen = !localStorage.getItem(`seen_event_${w.id}`);
    let newKoszulkaOrder = false;
    if (isAdmin && w.koszulki_zamowienia) {
      const lista = w.koszulki_zamowienia;
      newKoszulkaOrder = lista.some(z => !koszulkaWidziana(w.id, z, lista));
    }
    return eventUnseen || newKoszulkaOrder;
  };

  const handleMarkAllEventsAsSeen = () => {
    if (typeof window === "undefined") return;
    wydarzenia.forEach(w => {
      localStorage.setItem(`seen_event_${w.id}`, "true");
      if (w.koszulki_zamowienia) oznaczKoszulkiWidziane(w.id, w.koszulki_zamowienia);
    });
    setReadVersion(v => v + 1);
    setHasUnreadEvents(false);
  };

  // lista wzorów umów do wyboru w formularzu wydarzenia (administrator); odświeżana też po zmianach w edytorze wzorów
  const wczytajWzoryUmow = async () => {
    // rodzaj (umowa / aneks) – kolumna z 11.12.2026; gdy baza jej jeszcze nie ma – pobieramy bez niej
    const res = await supabase.from("wydarzenia_umowy_wzory").select("id, tytul, rodzaj").order("id", { ascending: true });
    let dane: unknown = res.data;
    if (res.error && res.error.code === "42703") {
      dane = (await supabase.from("wydarzenia_umowy_wzory").select("id, tytul").order("id", { ascending: true })).data;
    }
    setWzoryUmowObozu(Array.isArray(dane) ? dane as { id: number; tytul: string; rodzaj?: string | null }[] : []);
  };

  const fetchData = async () => {
    setIsLoading(true);

    try {
      const sessionRes = await supabase.auth.getSession();
      const email = sessionRes.data.session?.user?.email || "";
      const cleanEmail = email.toLowerCase().trim();

      // PRYWATNOŚĆ: lista wszystkich klientów potrzebna jest tylko administratorowi (dodawanie uczestników);
      // klubowicz pobiera wyłącznie swój profil (imię, nazwisko, rabat).
      const KLIENCI_COLS = 'id, "Imię", "Nazwisko", "E-mail", camp_discount_type, camp_discount_amount, camp_discount_unit, camp_discount_expiration';
      const [wydarzeniaPierwsze, klienciRes, progiRes, uczestnicyRes, cenyDniaRes, umowyObozuRes, aneksyObozuRes, aneksyDoPodpisuRes] = await Promise.all([
        supabase.from("wydarzenia").select(WYDARZENIA_COLS_ANEKS).order("data_od", { ascending: true }),
        isAdminEmail(cleanEmail)
          ? supabase.from("klienci").select(KLIENCI_COLS)
          : supabase.from("klienci").select(KLIENCI_COLS).ilike("E-mail", exactEmailPattern(cleanEmail)).order("id", { ascending: true }).limit(1),
        supabase.from("wydarzenia_progi_cenowe").select("*").order("data_do", { ascending: true }).order("kolejnosc", { ascending: true }),
        // Lista uczestników: administrator – pełne dane z tabeli; pozostali – imię i nazwisko (albo inicjał) bez e-maili
        isAdminEmail(cleanEmail)
          ? supabase.from("wydarzenia_uczestnicy")
              .select("*")
              .order("kolejnosc", { ascending: true }).order("id", { ascending: true })
          : supabase.rpc("wydarzenia_lista_uczestnikow"),
        // cena dziś i jutro (liczona w bazie według czasu polskiego)
        supabase.rpc("wydarzenia_ceny_dnia"),
        // umowy obozów (baza pokazuje klubowiczowi tylko jego umowy, administratorowi wszystkie)
        supabase.from("wydarzenia_umowy").select(KOLUMNY_UMOWY_OBOZU).in("status", ["do_podpisu", "podpisana"]),
        // aneksy do umów (dokładny termin) – baza pokazuje klubowiczowi tylko jego, administratorowi wszystkie
        supabase.from("wydarzenia_aneksy").select(KOLUMNY_ANEKSU_OBOZU).in("status", ["do_podpisu", "podpisany"])
          .order("numer", { ascending: true }),
        // aneksy czekające na mój podpis (moje i osób, za które płacę) – czerwony wykrzyknik
        isAdminEmail(cleanEmail) ? Promise.resolve({ data: [], error: null }) : supabase.rpc("wydarzenia_aneksy_do_podpisu")
      ]);
      // baza bez nowych kolumn (przed wgraniem zmiany) – wydarzenia bez nich, jak dotąd
      let wydarzeniaRes = wydarzeniaPierwsze;
      if (wydarzeniaRes.error && wydarzeniaRes.error.code === "42703") {
        wydarzeniaRes = await supabase.from("wydarzenia").select(WYDARZENIA_COLS_UMOWA).order("data_od", { ascending: true });
      }
      if (wydarzeniaRes.error && wydarzeniaRes.error.code === "42703") {
        wydarzeniaRes = await supabase.from("wydarzenia").select(WYDARZENIA_COLS_KOSZULKA).order("data_od", { ascending: true });
      }
      if (wydarzeniaRes.error && wydarzeniaRes.error.code === "42703") {
        wydarzeniaRes = await supabase.from("wydarzenia").select(WYDARZENIA_COLS).order("data_od", { ascending: true });
      }
      setUmowyObozu(!umowyObozuRes.error && Array.isArray(umowyObozuRes.data) ? umowyObozuRes.data as unknown as UmowaObozu[] : []);
      setAneksyObozu(!aneksyObozuRes.error && Array.isArray(aneksyObozuRes.data) ? aneksyObozuRes.data as unknown as AneksObozu[] : []);
      {
        const mapa: Record<number, number> = {};
        if (!aneksyDoPodpisuRes.error && Array.isArray(aneksyDoPodpisuRes.data)) {
          for (const r of aneksyDoPodpisuRes.data as { wydarzenie_id: number; ile: number }[]) {
            mapa[Number(r.wydarzenie_id)] = Number(r.ile) || 0;
          }
        }
        setAneksyDoPodpisu(mapa);
      }
      if (isAdminEmail(cleanEmail)) {
        await wczytajWzoryUmow();
        // umowy dodatkowych osób (link, termin podpisu, rozliczenie po wygaśnięciu); baza bez kroku C – pusta lista
        const { data: dodatkowe, error: bladDodatkowych } = await supabase.from("wydarzenia_umowy")
          .select("id, wydarzenie_id, uczestnik_id, status, szczegoly, platnik_id, podpis_wazny_do, przepadlo, do_zwrotu, zwrot_at, status_zmiana_at")
          .not("platnik_id", "is", null).order("id", { ascending: true });
        setUmowyDodatkowychAdmin(!bladDodatkowych && Array.isArray(dodatkowe) ? dodatkowe as unknown as UmowaDodatkowejAdmin[] : []);
        // rezygnacje uczestników; baza bez tej zmiany (błąd) – przycisk i lista ukryte
        const { data: rez, error: bladRez } = await supabase.from("wydarzenia_rezygnacje")
          .select("id, wydarzenie_id, imie, nazwisko, klient_id, platnik_id, wplacono, zwrot, zwrot_at, utworzono_at")
          .order("utworzono_at", { ascending: false });
        setRezygnacje(!bladRez && Array.isArray(rez) ? rez as unknown as RezygnacjaUczestnika[] : null);
      }
      setCurrentUserEmail(cleanEmail);
      
      const adminRole = cleanEmail === "maciejklaput@gmail.com" || cleanEmail === "maciejklaput@icloud.com";
      if (adminRole) {
        setIsAdmin(true);
      }

      let mappedKlienci: KlientBaza[] = [];
      if (!klienciRes.error && klienciRes.data) {
        mappedKlienci = klienciRes.data.map((k: any) => ({
          id: k.id,
          imie: (k["Imię"] || k.imie || "").trim(),
          nazwisko: (k["Nazwisko"] || k.nazwisko || "").trim(),
          email: (k["E-mail"] || k.email || "").trim(),
          camp_discount_type: k.camp_discount_type,
          camp_discount_amount: k.camp_discount_amount ? Number(k.camp_discount_amount) : null,
          camp_discount_unit: k.camp_discount_unit,
          camp_discount_expiration: k.camp_discount_expiration
        }));
        setKlienciBaza(mappedKlienci);

        const currentProfile = mappedKlienci.find(k => k.email && k.email.toLowerCase() === cleanEmail);
        if (currentProfile) {
          setCurrentUserId(currentProfile.id);
          setCurrentClientName({ imie: currentProfile.imie, nazwisko: currentProfile.nazwisko });
          
          if (currentProfile.camp_discount_type && currentProfile.camp_discount_amount) {
            setCurrentUserDiscount({
              type: currentProfile.camp_discount_type,
              amount: currentProfile.camp_discount_amount,
              unit: currentProfile.camp_discount_unit ?? null,
              expiration: currentProfile.camp_discount_expiration ?? null
            });
          }
        }
      }

      const allProgi: ProgCenowy[] = (!progiRes.error && Array.isArray(progiRes.data)) ? progiRes.data : [];
      if (uczestnicyRes.error) console.error("Błąd pobierania listy uczestników:", uczestnicyRes.error);
      const wszyscyUczestnicy: UczestnikWiersz[] = (!uczestnicyRes.error && Array.isArray(uczestnicyRes.data)) ? uczestnicyRes.data as UczestnikWiersz[] : [];

      if (!wydarzeniaRes.error && wydarzeniaRes.data) {
        // strefa uczestnika i zamówienia koszulek (baza decyduje, kto co widzi); baza bez tej funkcji – odczyt jak dotąd;
        // błąd – puste (moduły strefy ukryte, bez listy zamówień)
        let strefaRes = await supabase.rpc("wydarzenia_strefa");
        if (strefaRes.error && (strefaRes.error.code === "PGRST202" || strefaRes.error.code === "42883")) {
          strefaRes = await supabase.from("wydarzenia").select(WYDARZENIA_STREFA_COLS) as unknown as typeof strefaRes;
        }
        if (strefaRes.error) console.error("Błąd pobierania strefy uczestnika:", strefaRes.error);
        setStrefaWczytana(!strefaRes.error);
        const strefa: Record<number, StrefaWydarzenia> = {};
        if (!strefaRes.error && Array.isArray(strefaRes.data)) {
          for (const r of strefaRes.data as StrefaWydarzenia[]) {
            strefa[Number(r.wydarzenie_id ?? r.id)] = r;
          }
        }
        const enrichedEvents: Wydarzenie[] = (wydarzeniaRes.data as unknown as Wydarzenie[]).map((ev: Wydarzenie) => ({
          ...ev,
          whatsapp_url: strefa[Number(ev.id)]?.whatsapp_url ?? null,
          zbiorka: strefa[Number(ev.id)]?.zbiorka ?? null,
          google_maps_url: strefa[Number(ev.id)]?.google_maps_url ?? null,
          ekwipunek: strefa[Number(ev.id)]?.ekwipunek ?? null,
          strefa_opis: strefa[Number(ev.id)]?.strefa_opis ?? null,
          plan_grafiki: Array.isArray(strefa[Number(ev.id)]?.plan_grafiki) ? strefa[Number(ev.id)]?.plan_grafiki as string[] : [],
          koszulki_zamowienia: Array.isArray(strefa[Number(ev.id)]?.koszulki_zamowienia)
            ? strefa[Number(ev.id)]?.koszulki_zamowienia as ZamowienieKoszulki[] : [],
          uczestnicy: wszyscyUczestnicy.filter((u) => Number(u.wydarzenie_id) === Number(ev.id)).map(zWiersza),
          progi_cenowe: getSortedProgi(
            allProgi.filter((p) => Number(p.wydarzenie_id) === Number(ev.id))
          )
        }));

        ustawCenyDnia(cenyDniaRes.data, cenyDniaRes.error);
        setWydarzenia(enrichedEvents);
        checkUnreadEvents(enrichedEvents, adminRole);
        if (selectedEvent) {
          const refreshed = enrichedEvents.find((w: Wydarzenie) => w.id === selectedEvent.id);
          if (refreshed) setSelectedEvent(refreshed);
        } else if (!adresSprawdzonyRef.current) {
          // po odświeżeniu strony (albo z linku ?wydarzenie=ID) otwieramy to samo wydarzenie
          adresSprawdzonyRef.current = true;
          const zAdresu = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("wydarzenie") : null;
          const doOtwarcia = zAdresu ? enrichedEvents.find((w: Wydarzenie) => String(w.id) === zAdresu) : null;
          if (doOtwarcia) handleOpenEventModal(doOtwarcia);
          else if (zAdresu) ustawAdresWydarzenia(null);
        }
        // Przypomnienia o dopłacie reszty wysyła serwer (wydarzenia_przypomnij_reszte, 5 i 2 dni przed terminem, od 9:00).
      }
    } catch (err) {
      console.error("Błąd podczas pobierania danych:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const przeszle = useMemo(() => {
    return wydarzenia.filter(w => {
      const dataKoniec = w.data_do || w.data_od;
      return dataKoniec < dzisiajStr;
    }).sort((a, b) => new Date(b.data_od).getTime() - new Date(a.data_od).getTime());
  }, [wydarzenia, dzisiajStr]);

  const przyszle = useMemo(() => {
    return wydarzenia.filter(w => {
      const dataKoniec = w.data_do || w.data_od;
      return dataKoniec >= dzisiajStr;
    });
  }, [wydarzenia, dzisiajStr]);

  const wkrotce = useMemo(() => {
    return przyszle
      .filter(w => w.status !== "planowane")
      .sort((a, b) => new Date(a.data_od).getTime() - new Date(b.data_od).getTime());
  }, [przyszle]);

  const planowane = useMemo(() => {
    return przyszle
      .filter(w => w.status === "planowane")
      .sort((a, b) => new Date(a.data_od).getTime() - new Date(b.data_od).getTime());
  }, [przyszle]);

  const isZapisyZamkniete = (w: Wydarzenie) => {
    if (!w.zadatek_do) return false;
    return w.zadatek_do < dzisiajStr;
  };

  const isKoszulkiZamkniete = (w: Wydarzenie) => {
    if (!w.koszulki_termin) return false;
    return w.koszulki_termin < dzisiajStr;
  };

  const isUserZapisany = (w: Wydarzenie | null) => {
    if (!w || !w.uczestnicy) return false;
    if (isAdmin) return true;
    if (!currentUserEmail) return false;
    return w.uczestnicy.some(u => !czyRezerwacja(u) && (u.to_ja || (u.email && u.email.toLowerCase() === currentUserEmail.toLowerCase())));
  };

  // Własny wpis na liście (także rezerwacja w toku)
  const mojWpis = (w: Wydarzenie | null): Uczestnik | null => {
    if (!w || !w.uczestnicy || isAdmin) return null;
    return w.uczestnicy.find(u => u.to_ja || (!!currentUserEmail && !!u.email && u.email.toLowerCase() === currentUserEmail.toLowerCase())) || null;
  };

  // Koszulka w bonusie za całość: osoby, za które płacę całość teraz (ja, moje osoby jeszcze nieopłacone w całości, nowe osoby)
  type OsobaKoszulki = { klucz: string; etykieta: string; u: Uczestnik | null };
  const czyDoZaplatyCalosci = (u: Uczestnik): boolean =>
    u.status_platnosci !== "calosc" && (u.cena == null || u.cena > (u.wplacono ?? 0));
  const osobyDoKoszulki = (): OsobaKoszulki[] => {
    if (!selectedEvent || isAdmin) return [];
    const ja = mojWpis(selectedEvent);
    const lista: OsobaKoszulki[] = [];
    if (!ja || czyDoZaplatyCalosci(ja)) lista.push({ klucz: "ja", etykieta: "Ty", u: ja });
    (selectedEvent.uczestnicy || []).filter(u => u.platnik_ja && u.rowId && czyDoZaplatyCalosci(u)).forEach(u => {
      lista.push({ klucz: `u:${u.rowId}`, etykieta: `${u.imie} ${u.nazwisko}`.trim(), u });
    });
    osobyDodatkowe.forEach((o, i) => {
      lista.push({ klucz: `n:${i}`, etykieta: `${o.imie} ${o.nazwisko}`.trim() || `Osoba ${i + 1}`, u: null });
    });
    return lista;
  };
  // wybór osoby: zmieniony teraz albo zapisany wcześniej w bazie
  const wyborKoszulkiOsoby = (o: OsobaKoszulki): WyborKoszulki | null => {
    if (koszulkiWybor[o.klucz] !== undefined) return koszulkiWybor[o.klucz];
    return o.u?.koszulka_rozmiar ? { rozmiar: o.u.koszulka_rozmiar, typ: o.u.koszulka_typ || "" } : null;
  };
  // lista dla bazy (null – bonus nieaktywny, nic nie zmieniamy; false – brak rozmiaru albo kroju)
  const koszulkiDoWyslania = (liczbaNowych: number): { kto?: string; uczestnik_id?: number; nowa?: number; rozmiar: string; typ: string }[] | null | false => {
    if (cenaKoszulkiBonus(selectedEvent, dzisiajStr) <= 0) return null;
    const wynik: { kto?: string; uczestnik_id?: number; nowa?: number; rozmiar: string; typ: string }[] = [];
    for (const o of osobyDoKoszulki()) {
      const nowa = o.klucz.startsWith("n:") ? Number(o.klucz.slice(2)) : null;
      if (nowa !== null && nowa >= liczbaNowych) continue;
      const w = wyborKoszulkiOsoby(o);
      if (!w) continue;
      if (!w.rozmiar || !w.typ) return false;
      const kto = o.klucz === "ja" ? { kto: "ja" } : nowa !== null ? { nowa } : { uczestnik_id: Number(o.klucz.slice(2)) };
      wynik.push({ ...kto, rozmiar: w.rozmiar, typ: w.typ });
    }
    return wynik;
  };
  // pytanie przed płatnością całości (bonus z koszulką): kto bez koszulki – „na pewno?”, kto z koszulką – sprawdzenie rozmiaru
  const potwierdzKoszulki = (liczbaNowych: number): boolean => {
    const cena = cenaKoszulkiBonus(selectedEvent, dzisiajStr);
    if (cena <= 0) return true;
    const osoby = osobyDoKoszulki().filter(o => !o.klucz.startsWith("n:") || Number(o.klucz.slice(2)) < liczbaNowych);
    if (osoby.length === 0) return true;
    const zKoszulka = osoby.map(o => ({ o, w: wyborKoszulkiOsoby(o) })).filter(x => x.w);
    const bez = osoby.filter(o => !wyborKoszulkiOsoby(o));
    const czesci: string[] = [`🎁 Koszulka w bonusie za całość – ${formatCenaZl(cena)} za sztukę.`];
    if (zKoszulka.length > 0) {
      czesci.push(`Sprawdź, czy rozmiary są prawidłowe:\n${zKoszulka.map(x => `• ${x.o.etykieta} – ${x.w!.rozmiar} (${x.w!.typ})`).join("\n")}\nPo zapłacie zmianę rozmiaru trzeba zgłosić w klubie.`);
    }
    if (bez.length > 0) {
      czesci.push(`Bez koszulki: ${bez.map(o => o.etykieta).join(", ")}.\nCzy na pewno ${bez.length > 1 ? "te osoby nie chcą" : bez[0].klucz === "ja" ? "nie chcesz" : "ta osoba nie chce"} koszulki? Później koszulka nie będzie już w cenie bonusu.`);
    }
    czesci.push("OK – przechodzę dalej. Anuluj – wracam do wyboru koszulek.");
    return confirm(czesci.join("\n\n"));
  };
  // zmiana kwoty całości przez wybór koszulek (nowe koszulki +cena, odznaczone – minus ich cena)
  const doplataKoszulek = (liczbaNowych: number): number => {
    const cena = cenaKoszulkiBonus(selectedEvent, dzisiajStr);
    if (cena <= 0) return 0;
    let suma = 0;
    for (const o of osobyDoKoszulki()) {
      if (o.klucz.startsWith("n:") && Number(o.klucz.slice(2)) >= liczbaNowych) continue;
      const w = wyborKoszulkiOsoby(o);
      const byla = o.u?.koszulka_cena ?? null;
      if (w && byla == null) suma += cena;
      if (!w && byla != null) suma -= byla;
    }
    return Math.round(suma * 100) / 100;
  };
  
  const activeDiscountDetails = useMemo(() => {
    if (!currentUserDiscount || !currentUserDiscount.amount) return null;
    
    // rabat ważny do końca ostatniego dnia według czasu polskiego (jak w bazie), a nie do 1:00 w nocy
    if (currentUserDiscount.expiration) {
      const wygasaMs = new Date(currentUserDiscount.expiration).getTime();
      const wygasaDzien = Number.isFinite(wygasaMs) ? dzisWarszawa(wygasaMs) : currentUserDiscount.expiration.slice(0, 10);
      if (wygasaDzien < dzisiajStr) {
        return null;
      }
    }

    return currentUserDiscount;
  }, [currentUserDiscount, dzisiajStr]);

  const calculateDiscountedPrice = (originalPrice: string | null) => {
    if (!originalPrice) return null;
    const basePrice = parsePrice(originalPrice);
    if (basePrice <= 0) return null;
    
    if (!activeDiscountDetails) return { originalPrice, finalPriceStr: originalPrice, discountAmount: 0, discountText: "", isOneTime: false };
    
    let discountValue = 0;
    
    if (activeDiscountDetails.unit === '%') {
      discountValue = basePrice * (activeDiscountDetails.amount! / 100);
    } else {
      discountValue = activeDiscountDetails.amount!;
    }
    
    // rabat liczony od ceny dnia, zaokrąglony do pełnej złotówki
    const finalPrice = Math.max(0, Math.round(basePrice - discountValue));
    
    return {
      originalPrice,
      finalPriceStr: `${finalPrice} PLN`,
      discountAmount: discountValue,
      discountText: formatDiscountAmount(activeDiscountDetails.amount!, activeDiscountDetails.unit || 'PLN'),
      isOneTime: activeDiscountDetails.type === 'jednorazowy'
    };
  };

  // luka 1: sprawdzenie dat w formularzu wydarzenia (na bieżąco nad przyciskiem zapisu)
  const sprawdzenieDat = useMemo(() => sprawdzDatyWydarzenia(form, dzisiajStr, !editingId), [form, dzisiajStr, editingId]);

  const userKoszulkaZamowienie = useMemo(() => {
    if (!selectedEvent || !selectedEvent.koszulki_zamowienia || (!currentUserEmail && !currentUserId)) return null;
    // moje zamówienie: ten sam e-mail albo numer mojego profilu (jak w bazie); przy kilku koszulkach – ostatnia
    // nieopłacona (tę zmienia „Zapłać / zmień rozmiar” i tę oznacza wpłata online), a gdy wszystkie opłacone – ostatnia
    const moje = selectedEvent.koszulki_zamowienia.filter(
      z => (!!currentUserEmail && !!z.email && z.email.toLowerCase().trim() === currentUserEmail.toLowerCase())
        || (!!currentUserId && z.id !== undefined && z.id !== null && String(z.id) === String(currentUserId))
    );
    const nieoplacone = moje.filter(z => z.status_platnosci !== "calosc");
    return nieoplacone[nieoplacone.length - 1] || moje[moje.length - 1] || null;
  }, [selectedEvent, currentUserEmail, currentUserId]);

  const koszulkiSizeBreakdown = useMemo(() => {
    if (!selectedEvent) return [];
    const counts: Record<string, number> = {};
    (selectedEvent.koszulki_zamowienia || []).forEach(z => {
      const key = z.rozmiar ? z.rozmiar.toUpperCase() : 'B/D';
      counts[key] = (counts[key] || 0) + 1;
    });
    // + koszulki w bonusie za całość (zapisane przy uczestnikach)
    (selectedEvent.uczestnicy || []).forEach(u => {
      if (!u.koszulka_rozmiar) return;
      const key = u.koszulka_rozmiar.toUpperCase();
      counts[key] = (counts[key] || 0) + 1;
    });
    return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
  }, [selectedEvent]);

  const handleAddProgCenowy = () => {
    setForm(prev => ({
      ...prev,
      progi_cenowe: [
        ...prev.progi_cenowe,
        {
          cena: "",
          data_od: dzisiajStr,
          data_do: prev.zadatek_do || dzisiajStr,
          liczba_miejsc: 5,
          miejsca_poczatkowe: 5,
          kolejnosc: prev.progi_cenowe.length + 1
        }
      ]
    }));
  };

  const handleUpdateProgCenowy = (index: number, field: keyof ProgCenowy, value: string | number) => {
    setForm(prev => {
      const updated = [...prev.progi_cenowe];
      const current = updated[index];
      const nextItem: ProgCenowy = {
        ...current,
        [field]: value
      };

      if (field === "liczba_miejsc") {
        // zmiana liczby miejsc przesuwa o tyle samo liczbę wszystkich miejsc puli (sprzedane miejsca bez zmian)
        const numericVal = Math.max(0, Number(value) || 0);
        const prevPlaces = Math.max(0, Number(current.liczba_miejsc) || 0);
        const prevInitial = Math.max(prevPlaces, Number(current.miejsca_poczatkowe) || 0);
        nextItem.miejsca_poczatkowe = Math.max(numericVal, prevInitial + numericVal - prevPlaces);
      }

      updated[index] = nextItem;
      return { ...prev, progi_cenowe: updated };
    });
  };

  const handleRemoveProgCenowy = (indexToRemove: number) => {
    setForm(prev => ({
      ...prev,
      progi_cenowe: prev.progi_cenowe.filter((_, idx) => idx !== indexToRemove)
    }));
  };

  const handleOpenAdd = () => {
    setEditingId(null);
    setKopiaZ(null);
    setForm({
      tytul: "", 
      data_od: dzisiajStr, 
      data_do: dzisiajStr, 
      cena: "", 
      zadatek: "", 
      zadatek_do: "", 
      reszta_do: "",
      opis: "", 
      grafika_url: null, 
      status: "wkrotce", 
      uczestnicy: [], 
      progi_cenowe: [],
      pokaz_bonus_calosc: false,
      bonus_calosc_opis: "",
      bonus_calosc_od: "",
      bonus_calosc_do: "",
      koszulka_bonus_cena: "",
      umowa_wzor_id: "",
      pokaz_whatsapp: false, 
      whatsapp_url: "", 
      pokaz_zbiorka: false, 
      zbiorka: "", 
      google_maps_url: "", 
      pokaz_ekwipunek: false, 
      ekwipunek: "", 
      pokaz_opis_strefy: false, 
      strefa_opis: "", 
      pokaz_plan_grafika: false, 
      plan_grafiki: [], 
      pokaz_koszulki: false, 
      koszulki_cena: "", 
      koszulki_termin: "", 
      koszulki_opis: "", 
      koszulki_grafika_glowna: null, 
      koszulki_grafiki: [],
      koszulki_zamowienia: []
    });
    znaniUczestnicyRef.current = [];
    wczytaneStatusyRef.current = {};
    koszulkiPoczatkoweRef.current = "[]";
    wczytanePuleRef.current = {};
    setManualCena("");
    setKlientSearch("");
    setKoszulkaKlientSearch("");
    setIsAdminModalOpen(true);
  };

  // „Kopiuj” – kreator NOWEGO wydarzenia z treściami starego (np. z przeszłego wyjazdu). Stare wydarzenie się nie zmienia.
  // Nie kopiujemy: dat i terminów, pul cenowych, uczestników, zamówień koszulek, linku do grupy WhatsApp.
  // Bonus za całość i koszulki – teksty i grafiki są skopiowane, ale wyłączone, dopóki admin nie ustawi nowych terminów.
  const handleOpenCopy = (w: Wydarzenie, e: React.MouseEvent) => {
    e.stopPropagation();
    handleOpenAdd();
    setKopiaZ(w.tytul || "wydarzenie");
    setForm(prev => ({
      ...prev,
      tytul: w.tytul || "",
      cena: w.cena || "",
      zadatek: w.zadatek || "",
      opis: w.opis || "",
      grafika_url: w.grafika_url || null,
      bonus_calosc_opis: w.bonus_calosc_opis || "",
      koszulka_bonus_cena: w.koszulka_bonus_cena != null && Number(w.koszulka_bonus_cena) > 0 ? String(Number(w.koszulka_bonus_cena)) : "",
      umowa_wzor_id: w.umowa_wzor_id != null ? String(w.umowa_wzor_id) : "",
      pokaz_zbiorka: !!w.pokaz_zbiorka,
      zbiorka: w.zbiorka || "",
      google_maps_url: w.google_maps_url || "",
      pokaz_ekwipunek: !!w.pokaz_ekwipunek,
      ekwipunek: w.ekwipunek || "",
      pokaz_opis_strefy: !!w.pokaz_opis_strefy,
      strefa_opis: w.strefa_opis || "",
      pokaz_plan_grafika: !!w.pokaz_plan_grafika,
      plan_grafiki: Array.isArray(w.plan_grafiki) ? w.plan_grafiki : [],
      koszulki_cena: w.koszulki_cena || "",
      koszulki_opis: w.koszulki_opis || "",
      koszulki_grafika_glowna: w.koszulki_grafika_glowna || null,
      koszulki_grafiki: Array.isArray(w.koszulki_grafiki) ? w.koszulki_grafiki : [],
    }));
  };

  const handleOpenEdit = (w: Wydarzenie, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(w.id);
    setKopiaZ(null);
    znaniUczestnicyRef.current = (w.uczestnicy || []).map(u => Number(u.rowId)).filter(n => Number.isFinite(n) && n > 0);
    wczytaneStatusyRef.current = Object.fromEntries(
      (w.uczestnicy || []).filter(u => Number(u.rowId) > 0).map(u => [Number(u.rowId), u.status_platnosci || "nieoplacone"])
    );
    const koszulkiFormularza: ZamowienieKoszulki[] = Array.isArray(w.koszulki_zamowienia)
      ? w.koszulki_zamowienia.map(z => ({ ...z, status_platnosci: z.status_platnosci || "nieoplacone" })) : [];
    wczytanePuleRef.current = Object.fromEntries(
      (w.progi_cenowe || []).filter(p => p.id).map(p => [Number(p.id), Math.max(0, Number(p.liczba_miejsc) || 0)])
    );
    // W8: podpowiedź ceny dla dopisywanej osoby – cena z dzisiejszej puli, a bez pul – cena wydarzenia
    const cenaDzis = cenyDnia[Number(w.id)]?.dzis;
    const cenaPodpowiedz = cenaDzis && (cenaDzis.etap === "trwa" || cenaDzis.etap === "przed") && Number(cenaDzis.cena) > 0
      ? Math.round(Number(cenaDzis.cena))
      : Math.round(Number((String(w.cena || "").replace(/\s/g, "").match(/\d+(?:[.,]\d{1,2})?/)?.[0] || "0").replace(",", "."))) || 0;
    setManualCena(cenaPodpowiedz > 0 ? String(cenaPodpowiedz) : "");
    setForm({
      tytul: w.tytul || "",
      data_od: w.data_od || dzisiajStr,
      data_do: w.data_do || w.data_od || dzisiajStr,
      cena: w.cena || "",
      zadatek: w.zadatek || "",
      zadatek_do: w.zadatek_do || "",
      reszta_do: w.reszta_do || "",
      opis: w.opis || "",
      grafika_url: w.grafika_url || null,
      status: w.status || "wkrotce",
      uczestnicy: Array.isArray(w.uczestnicy) ? w.uczestnicy.map(u => ({ ...u, status_platnosci: u.status_platnosci || "nieoplacone" })) : [],
      progi_cenowe: Array.isArray(w.progi_cenowe)
        ? getSortedProgi(w.progi_cenowe).map((p) => ({
            ...p,
            miejsca_poczatkowe: Math.max(Number(p.liczba_miejsc) || 0, Number(p.miejsca_poczatkowe) || 0)
          }))
        : [],

      pokaz_bonus_calosc: !!w.pokaz_bonus_calosc,
      bonus_calosc_opis: w.bonus_calosc_opis || "",
      bonus_calosc_od: w.bonus_calosc_od || "",
      bonus_calosc_do: w.bonus_calosc_do || "",
      koszulka_bonus_cena: w.koszulka_bonus_cena != null && Number(w.koszulka_bonus_cena) > 0 ? String(Number(w.koszulka_bonus_cena)) : "",
      umowa_wzor_id: w.umowa_wzor_id != null ? String(w.umowa_wzor_id) : "",
      
      pokaz_whatsapp: !!w.pokaz_whatsapp,
      whatsapp_url: w.whatsapp_url || "",
      
      pokaz_zbiorka: !!w.pokaz_zbiorka,
      zbiorka: w.zbiorka || "",
      google_maps_url: w.google_maps_url || "",
      
      pokaz_ekwipunek: !!w.pokaz_ekwipunek,
      ekwipunek: w.ekwipunek || "",
      
      pokaz_opis_strefy: !!w.pokaz_opis_strefy,
      strefa_opis: w.strefa_opis || "",
      
      pokaz_plan_grafika: !!w.pokaz_plan_grafika,
      plan_grafiki: Array.isArray(w.plan_grafiki) ? w.plan_grafiki : [],

      pokaz_koszulki: !!w.pokaz_koszulki,
      koszulki_cena: w.koszulki_cena || "",
      koszulki_termin: w.koszulki_termin || "",
      koszulki_opis: w.koszulki_opis || "",
      koszulki_grafika_glowna: w.koszulki_grafika_glowna || null,
      koszulki_grafiki: Array.isArray(w.koszulki_grafiki) ? w.koszulki_grafiki : [],
      koszulki_zamowienia: koszulkiFormularza
    });
    koszulkiPoczatkoweRef.current = JSON.stringify(koszulkiFormularza);
    setKlientSearch("");
    setKoszulkaKlientSearch("");
    setIsAdminModalOpen(true);
  };

  const handleDelete = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    // W4: przed usunięciem – ilu uczestników, ile wpłacono (online / gotówką), ile podpisanych umów
    const tytul = wydarzenia.find(w => w.id === id)?.tytul || "to wydarzenie";
    const [ucz, um] = await Promise.all([
      supabase.from("wydarzenia_uczestnicy").select("*").eq("wydarzenie_id", id),
      supabase.from("wydarzenia_umowy").select("id", { count: "exact", head: true }).eq("wydarzenie_id", id).eq("status", "podpisana"),
    ]);
    if (ucz.error) {
      alert(`Nie udało się sprawdzić uczestników tego wydarzenia: ${ucz.error.message}\n\nNie usuwam – spróbuj ponownie.`);
      return;
    }
    const wiersze = (ucz.data || []) as UczestnikWiersz[];
    const zl = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
    const razem = Math.round(wiersze.reduce((s, r) => s + zl(r.wplacono), 0) * 100) / 100;
    const online = Math.round(wiersze.reduce((s, r) => s + Math.min(zl(r.wplacono_online), zl(r.wplacono)), 0) * 100) / 100;
    const zWplata = wiersze.filter(r => zl(r.wplacono) > 0).length;
    const umowy = um.error ? null : (um.count ?? 0);
    const opis = [
      `Uczestnicy: ${wiersze.length}${zWplata ? ` (z wpłatą: ${zWplata})` : ""}`,
      `Wpłacono: ${formatCenaZl(razem)}${razem > 0 ? ` (online ${formatCenaZl(online)}, gotówką ${formatCenaZl(Math.round((razem - online) * 100) / 100)})` : ""}`,
      ...(umowy ? [`Podpisane umowy: ${umowy}`] : []),
    ].join("\n");
    if (!window.confirm(`Usunąć wydarzenie „${tytul}”?\n\n${opis}\n\nUsunięte zostaną też lista uczestników i pule cenowe. Tej operacji nie można cofnąć.`)) return;
    if (razem > 0 && !window.confirm(
      `Na pewno? Uczestnicy wpłacili ${formatCenaZl(razem)}.\n\nPo usunięciu wydarzenia aplikacja nie będzie pamiętać, komu i ile trzeba oddać – ` +
      "zwroty trzeba zrobić ręcznie. Bezpieczniej: najpierw „🚪 Rezygnacja” przy każdej osobie z wpłatą.\n\nUsunąć mimo to?"
    )) return;

    const { data: usuniete, error } = await supabase.from("wydarzenia").delete().eq("id", id).select("id");
    if (error || !usuniete?.length) {
      alert(error?.code === "23503"
        ? "Nie można usunąć wydarzenia: ma wpisane koszty albo raporty z kasy w karcie rozliczenia (Transakcje → Obozy / wydarzenia). Najpierw usuń je tam."
        : error ? `Nie udało się usunąć wydarzenia: ${error.message}` : "Nie udało się usunąć wydarzenia – odśwież stronę i spróbuj ponownie.");
      await fetchData();
      return;
    }
    setWydarzenia(prev => prev.filter(w => w.id !== id));
    if (selectedEvent?.id === id) {
      setSelectedEvent(null);
      zamknijPodgladWydarzenia();
    }
  };

  const handleImageCompress = (file: File, callback: (compressed: string) => void) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const MAX_WIDTH = 1400;
        const MAX_HEIGHT = 1400;
        let width = img.width;
        let height = img.height;
        
        if (width > height) {
          if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; }
        } else {
          if (height > MAX_HEIGHT) { width *= MAX_HEIGHT / height; height = MAX_HEIGHT; }
        }
        
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d"); 
        ctx?.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL("image/jpeg", 0.8);
        callback(compressed);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleImageCompress(file, (compressed) => setForm(prev => ({ ...prev, grafika_url: compressed })));
    }
  };

  const handlePlanImagesUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file) => {
      handleImageCompress(file, (compressed) => {
        setForm(prev => ({
          ...prev,
          plan_grafiki: [...prev.plan_grafiki, compressed]
        }));
      });
    });
  };

  const handleRemovePlanImage = (indexToRemove: number) => {
    setForm(prev => ({
      ...prev,
      plan_grafiki: prev.plan_grafiki.filter((_, idx) => idx !== indexToRemove)
    }));
  };

  const handleKoszulkaMainUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleImageCompress(file, (compressed) => setForm(prev => ({ ...prev, koszulki_grafika_glowna: compressed })));
    }
  };

  const handleKoszulkaExtraUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file) => {
      handleImageCompress(file, (compressed) => {
        setForm(prev => ({
          ...prev,
          koszulki_grafiki: [...prev.koszulki_grafiki, compressed]
        }));
      });
    });
  };

  const handleRemoveKoszulkaExtraImage = (indexToRemove: number) => {
    setForm(prev => ({
      ...prev,
      koszulki_grafiki: prev.koszulki_grafiki.filter((_, idx) => idx !== indexToRemove)
    }));
  };

  // W8: cena z pola „Cena” (puste lub 0 = bez ceny)
  const cenaNowejOsoby = (): number | null => {
    const tekst = manualCena.trim().replace(",", ".");
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(tekst)) return null;
    const cena = Number(tekst);
    return cena > 0 ? cena : null;
  };

  const handleAddParticipantFromDB = (k: KlientBaza) => {
    if (form.uczestnicy.some(u => (u.id && u.id === k.id) || (u.email && u.email.toLowerCase() === k.email?.toLowerCase()))) {
      return;
    }
    setForm(prev => ({
      ...prev,
      uczestnicy: [...prev.uczestnicy, {
        id: k.id,
        imie: k.imie,
        nazwisko: k.nazwisko,
        email: k.email,
        status_platnosci: "nieoplacone",
        cena: cenaNowejOsoby()
      }]
    }));
    setKlientSearch("");
  };

  const handleAddManualParticipant = () => {
    if (!manualImie.trim()) return;
    setForm(prev => ({
      ...prev,
      uczestnicy: [...prev.uczestnicy, { 
        imie: manualImie.trim(), 
        nazwisko: manualNazwisko.trim(),
        status_platnosci: "nieoplacone",
        cena: cenaNowejOsoby()
      }]
    }));
    setManualImie("");
    setManualNazwisko("");
  };

  const handleRemoveParticipant = (indexToRemove: number) => {
    // W4: osoby z wpłatą nie usuwamy z formularza – zwrot pieniędzy zapisuje „Rezygnacja” (baza też ich nie usunie)
    const osoba = form.uczestnicy[indexToRemove];
    const wplacono = Math.round(Number(osoba?.wplacono ?? 0) * 100) / 100;
    if (osoba?.rowId && wplacono > 0) {
      alert(`${`${osoba.imie || ""} ${osoba.nazwisko || ""}`.trim() || "Ta osoba"} wpłaciła ${formatCenaZl(wplacono)} – nie usuwam jej z listy.\n\n` +
        "Zamknij formularz i przy tej osobie na liście uczestników kliknij „🚪 Rezygnacja” – zapisze ona, ile pieniędzy trzeba oddać.");
      return;
    }
    setForm(prev => ({
      ...prev,
      uczestnicy: prev.uczestnicy.filter((_, idx) => idx !== indexToRemove)
    }));
  };

  const handleUpdateParticipantPayment = (index: number, status: PaymentStatus) => {
    setForm(prev => {
      const updated = [...prev.uczestnicy];
      updated[index] = { ...updated[index], status_platnosci: status };
      return { ...prev, uczestnicy: updated };
    });
  };

  // W3 (11.12.2026): plakietka statusu wpłaty u administratora nie zmienia już statusu „po cichu”.
  // „W górę” (Oczekuje → Zadatek → Całość) = wpłata gotówką z pytaniem o kwotę (jak przycisk 💵: wiadomość
  // dla klubowicza i sprawdzenie umowy); na „Całości” kliknięcie pyta o cofnięcie wpłaty (bez wpłat online).
  const NAZWY_STATUSU: Record<PaymentStatus, string> = { nieoplacone: "Oczekuje", zadatek: "Zadatek", calosc: "Całość" };

  const handleQuickPaymentToggle = async (participantIndex: number) => {
    if (!isAdmin || !selectedEvent || !selectedEvent.uczestnicy) return;
    const u = selectedEvent.uczestnicy[participantIndex];
    if (!u) return;
    if (!u.rowId) {
      alert("Brak wiersza uczestnika – odśwież stronę.");
      return;
    }
    const status: PaymentStatus = u.status_platnosci || "nieoplacone";
    const osoba = `${u.imie || ""} ${u.nazwisko || ""}`.trim() || "uczestnik";
    if (status === "calosc") {
      await handleWplataCofnij(u);
      return;
    }

    // osoba bez ceny (np. wpisana ręcznie) – tylko status, bez kwoty i bez wiadomości
    if (u.cena == null) {
      const nastepny: PaymentStatus = status === "nieoplacone" ? "zadatek" : "calosc";
      if (!confirm(`${osoba} nie ma ceny. Zmienić status: ${NAZWY_STATUSU[status]} → ${NAZWY_STATUSU[nastepny]}?\n\nZapiszę tylko status – bez kwoty i bez wiadomości dla klubowicza.`)) return;
      const { error } = await supabase.from("wydarzenia_uczestnicy").update({ status_platnosci: nastepny }).eq("id", u.rowId);
      if (error) {
        console.error("Błąd aktualizacji statusu płatności:", error);
        alert(`Nie udało się zmienić statusu: ${error.message}`);
      }
      await fetchData();
      return;
    }

    const wplacono = Number(u.wplacono ?? 0);
    const doZaplaty = Math.round((u.cena - wplacono) * 100) / 100;
    if (doZaplaty <= 0) {
      alert("Ten zapis jest już opłacony – odśwież stronę.");
      await fetchData();
      return;
    }
    const zadatekOk = !wplacono && u.zadatek != null && u.zadatek > 0 && u.zadatek < u.cena;
    const kwota = zadatekOk ? Number(u.zadatek) : doZaplaty;
    const nastepny: PaymentStatus = zadatekOk ? "zadatek" : "calosc";
    const szczegoly = zadatekOk
      ? `zadatek, cena ${formatCenaZl(u.cena)}`
      : wplacono > 0
      ? `reszta – cena ${formatCenaZl(u.cena)}, wpłacono już ${formatCenaZl(wplacono)}`
      : `całość`;
    if (!confirm(`${osoba}: ${NAZWY_STATUSU[status]} → ${NAZWY_STATUSU[nastepny]}?\n\nZapiszę wpłatę gotówką: ${formatCenaZl(kwota)} (${szczegoly}).\nKlubowicz dostanie wiadomość na czacie.`)) return;
    await zapiszWplateGotowka(u, kwota);
  };

  // Administrator: cofnięcie wpłaty (pomyłka) – wpłaty online nie da się cofnąć (zwrot pieniędzy: „Rezygnacja”)
  const handleWplataCofnij = async (u: Uczestnik) => {
    if (!isAdmin || !u.rowId) return;
    const osoba = `${u.imie || ""} ${u.nazwisko || ""}`.trim() || "uczestnik";
    const wplacono = Math.round(Number(u.wplacono ?? 0) * 100) / 100;
    const online = Math.min(Number(u.wplacono_online ?? 0), wplacono);
    if (online > 0) {
      alert(`${osoba} zapłaciła online ${formatCenaZl(online)} – takiej wpłaty nie da się cofnąć.\n\nJeśli trzeba oddać pieniądze, użyj przycisku „Rezygnacja”.`);
      return;
    }
    const status: PaymentStatus = u.status_platnosci || "nieoplacone";
    if (!confirm(`Cofnąć wpłatę: ${osoba} – ${wplacono > 0 ? formatCenaZl(wplacono) : "sam status (bez kwoty)"}?\n\n` +
      `Status: ${NAZWY_STATUSU[status]} → Oczekuje. Klubowicz dostanie wiadomość na czacie` +
      `${wplacono > 0 ? ", a w transakcjach zostanie zapis o cofniętej wpłacie" : ""}.`)) return;
    const { data, error } = await supabase.rpc("wydarzenie_wplata_cofnij", { p_uczestnik_id: u.rowId });
    if (error || !data?.ok) {
      alert(error?.code === "PGRST202"
        ? "Cofanie wpłaty będzie dostępne za kilka minut – odśwież stronę później."
        : (error?.message || data?.powod || "Nie udało się cofnąć wpłaty."));
    }
    await fetchData();
  };

  const handleAddKoszulkaFromDB = (k: KlientBaza) => {
    setForm(prev => ({
      ...prev,
      koszulki_zamowienia: [
        ...(prev.koszulki_zamowienia || []),
        {
          id: k.id,
          imie: k.imie,
          nazwisko: k.nazwisko,
          email: k.email,
          rozmiar: koszulkaSelectedRozmiar,
          typ: koszulkaSelectedTyp,
          status_platnosci: "nieoplacone",
          data_zamowienia: new Date().toISOString(),
          nr: nowyNrKoszulki()
        }
      ]
    }));
    setKoszulkaKlientSearch("");
  };

  const handleAddManualKoszulka = () => {
    if (!koszulkaManualImie.trim()) return;
    setForm(prev => ({
      ...prev,
      koszulki_zamowienia: [
        ...(prev.koszulki_zamowienia || []),
        {
          id: Date.now(),
          imie: koszulkaManualImie.trim(),
          nazwisko: koszulkaManualNazwisko.trim(),
          rozmiar: koszulkaSelectedRozmiar,
          typ: koszulkaSelectedTyp,
          status_platnosci: "nieoplacone",
          data_zamowienia: new Date().toISOString(),
          nr: nowyNrKoszulki()
        }
      ]
    }));
    setKoszulkaManualImie("");
    setKoszulkaManualNazwisko("");
  };

  const handleRemoveKoszulkaZamowienie = (indexToRemove: number) => {
    setForm(prev => ({
      ...prev,
      koszulki_zamowienia: (prev.koszulki_zamowienia || []).filter((_, idx) => idx !== indexToRemove)
    }));
  };

  const handleQuickKoszulkaPaymentToggle = async (orderIndex: number) => {
    if (!isAdmin || !selectedEvent || !selectedEvent.koszulki_zamowienia) return;

    const currentOrders = [...selectedEvent.koszulki_zamowienia];
    const target = currentOrders[orderIndex];
    const nextStatus: KoszulkaPaymentStatus = target.status_platnosci === "calosc" ? "nieoplacone" : "calosc";
    
    const updatedOrders = currentOrders.map((z, idx) => 
      idx === orderIndex ? { ...z, status_platnosci: nextStatus } : z
    );

    setSelectedEvent({ ...selectedEvent, koszulki_zamowienia: updatedOrders });
    setWydarzenia(prev => prev.map(w => w.id === selectedEvent.id ? { ...w, koszulki_zamowienia: updatedOrders } : w));

    // zmiana jednego zamówienia w bazie (bez nadpisywania całej listy – wpłata z banku w tej samej chwili nie zginie);
    // baza bez tej funkcji (przed wgraniem zmiany) – jak dotąd
    // zamówienie z numerem – po numerze (dwie koszulki tej samej osoby); baza bez numerów (przed wgraniem zmiany) – jak dotąd
    const parametry = {
      p_wydarzenie_id: selectedEvent.id,
      p_id: target.id === undefined || target.id === null ? "" : String(target.id),
      p_email: target.email || "",
      p_status: nextStatus
    };
    let wynik = await supabase.rpc("wydarzenie_koszulka_status", target.nr ? { ...parametry, p_nr: target.nr } : parametry);
    if (target.nr && wynik.error && (wynik.error.code === "PGRST202" || wynik.error.code === "42883")) {
      wynik = await supabase.rpc("wydarzenie_koszulka_status", parametry);
    }
    let error: { message: string } | null = wynik.error;
    if (wynik.error && (wynik.error.code === "PGRST202" || wynik.error.code === "42883")) {
      ({ error } = await supabase
        .from("wydarzenia")
        .update({ koszulki_zamowienia: updatedOrders })
        .eq("id", selectedEvent.id));
    } else if (!wynik.error && !wynik.data?.ok) {
      error = { message: wynik.data?.powod || "Nie udało się zmienić statusu koszulki." };
      alert(error.message);
    }

    if (error) {
      console.error("Błąd aktualizacji statusu płatności koszulki:", error);
      setSelectedEvent({ ...selectedEvent, koszulki_zamowienia: currentOrders });
      setWydarzenia(prev => prev.map(w => w.id === selectedEvent.id ? { ...w, koszulki_zamowienia: currentOrders } : w));
    }
  };

  const handleMemberSubmitKoszulkaOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;

    if (isKoszulkiZamkniete(selectedEvent)) {
      alert("Zapisy na oficjalne koszulki treningowe do tego wydarzenia zostały już zakończone!");
      return;
    }

    if (parsePrice(selectedEvent.koszulki_cena) <= 0) {
      alert("Nie podano prawidłowej ceny koszulki.");
      return;
    }

    setIsProcessingAutopay(true);

    try {
      // Zamówienie zapisuje baza: tylko swoje, cena z wydarzenia, bez nadpisania opłaconego zamówienia.
      const { data: zamowienie, error } = await supabase.rpc("wydarzenie_koszulka_zamow", {
        p_wydarzenie_id: selectedEvent.id,
        p_rozmiar: memberKoszulkaRozmiar,
        p_typ: memberKoszulkaTyp
      });

      if (error) throw new Error(error.message);
      if (!zamowienie?.ok) throw new Error(zamowienie?.powod || "Nie udało się zapisać zamówienia koszulki.");

      const cenaKwota = Number(zamowienie.kwota);
      const uId = Number(zamowienie.klient_id);

      const orderId = `TSH-${selectedEvent.id}-${uId}-${Date.now()}`.substring(0, 32);
      const opisOperacji = `Koszulka: ${selectedEvent.tytul} (${memberKoszulkaRozmiar}, ${memberKoszulkaTyp})`;

      const response = await authFetch('/api/autopay/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: cenaKwota,
          orderId: orderId,
          userId: uId,
          description: opisOperacji,
          email: currentUserEmail,
          type: 'koszulka_fee',
          wydarzenie_id: selectedEvent.id
        })
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Nie udało się zainicjalizować płatności Autopay.');
      }

      const payForm = document.createElement('form');
      payForm.method = 'POST';
      payForm.action = data.gatewayUrl;
      payForm.setAttribute('accept-charset', 'UTF-8');

      Object.keys(data.payload).forEach((key) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = key;
        input.value = data.payload[key];
        payForm.appendChild(input);
      });

      document.body.appendChild(payForm);
      payForm.submit();

    } catch (err: any) {
      console.error("Błąd podczas zamawiania koszulki:", err);
      alert(`Wystąpił błąd: ${err.message}`);
      setIsProcessingAutopay(false);
    }
  };

  // Zapis na wydarzenie online: płatność w Autopay (kwotę i zapis sprawdza baza przed bankiem).
  // Zwraca true, gdy przeglądarka przechodzi do banku; false – klubowicz zrezygnował (ostrzeżenie o rozpoczętej płatności).
  const zaplacZaZapis = async (uczestnikId: number, klientId: number, rodzaj: "zadatek" | "calosc", kwota: number): Promise<boolean> => {
    if (!selectedEvent) return false;
    // W1: płatność za to wydarzenie rozpoczęta w ostatnich 30 minutach i jeszcze nierozliczona – ostrzeżenie przed drugą
    // (błąd odczytu nie blokuje płatności)
    const { data: rozpoczete, error: bladRozpoczetych } = await supabase.from("autopay_transakcje")
      .select("id")
      .eq("user_id", klientId)
      .eq("type", "wydarzenie_zapis")
      .eq("status", "pending")
      .eq("gateway_response->>wydarzenie_id", String(selectedEvent.id))
      .gte("created_at", new Date(Date.now() - 30 * 60 * 1000).toISOString())
      .limit(1);
    if (!bladRozpoczetych && Array.isArray(rozpoczete) && rozpoczete.length > 0) {
      if (!confirm("Masz rozpoczętą płatność – jeśli już zapłaciłeś, nie płać ponownie. Kontynuować?")) return false;
    }
    const orderId = numerZamowieniaZapisu(selectedEvent.id, klientId);
    const response = await authFetch('/api/autopay/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: kwota,
        orderId,
        userId: klientId,
        description: `Wydarzenie: ${selectedEvent.tytul} (${rodzaj === "zadatek" ? "zadatek" : "calosc"})`,
        email: currentUserEmail,
        type: 'wydarzenie_zapis',
        wydarzenie_id: selectedEvent.id,
        metadata: { uczestnik_id: uczestnikId, rodzaj }
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.error || 'Nie udało się rozpocząć płatności Autopay.');
    }
    const payForm = document.createElement('form');
    payForm.method = 'POST';
    payForm.action = data.gatewayUrl;
    payForm.setAttribute('accept-charset', 'UTF-8');
    Object.keys(data.payload).forEach((key) => {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = key;
      input.value = data.payload[key];
      payForm.appendChild(input);
    });
    document.body.appendChild(payForm);
    payForm.submit();
    return true;
  };

  // Zapis siebie i dodatkowych osób (albo dopisanie osób / zapłata za swoje osoby): baza rezerwuje miejsca
  // (online 30 minut, gotówka 3 dni), liczy ceny i podaje jedną kwotę za wszystkie osoby zapisującego
  const handleZapisz = async (rodzaj: "zadatek" | "calosc", sposob: "online" | "gotowka", osoby: OsobaDodatkowa[] = []) => {
    if (!selectedEvent || isProcessingAutopay) return;
    const lista = osoby.map(o => ({ imie: o.imie.trim(), nazwisko: o.nazwisko.trim() }));
    if (lista.some(o => !o.imie || !o.nazwisko)) {
      alert("Podaj imię i nazwisko każdej dodatkowej osoby.");
      return;
    }
    const koszulki = rodzaj === "calosc" ? koszulkiDoWyslania(lista.length) : null;
    if (koszulki === false) {
      alert("Wybierz rozmiar i krój koszulki dla każdej zaznaczonej osoby.");
      return;
    }
    if (koszulki && !potwierdzKoszulki(lista.length)) return;
    setIsProcessingAutopay(true);
    let doBanku = false;
    try {
      const zapisOsob = () => supabase.rpc("wydarzenie_zapisz_osoby", {
        p_wydarzenie_id: selectedEvent.id,
        p_rodzaj: rodzaj,
        p_osoby: lista,
        p_sposob: sposob,
        ...(koszulki ? { p_koszulki: koszulki } : {})
      });
      let { data, error } = await zapisOsob();
      // luka 2 (11.12.2026): aplikacja nie zna wieku – klubowicz raz potwierdza, że ma ukończone 18 lat
      if (error?.hint === "potwierdz_wiek") {
        const pelnoletni = confirm("Zapis na wydarzenie przez aplikację jest dla osób pełnoletnich.\n\n"
          + "Czy w dniu rozpoczęcia wydarzenia będziesz mieć ukończone 18 lat?\n\n"
          + "OK – tak, mam 18 lat\nAnuluj – nie (zapisze Cię klub albo rodzic lub opiekun przy swoim zapisie)");
        if (!pelnoletni) {
          throw new Error("Osobę niepełnoletnią zapisuje klub (napisz do nas) albo rodzic lub opiekun przy swoim zapisie (przycisk „+ Dodaj osobę” – umowę podpisze opiekun).");
        }
        const { data: osw, error: oswBlad } = await supabase.rpc("oswiadcz_pelnoletnosc");
        if (oswBlad) throw new Error(oswBlad.message);
        if (!osw?.ok) throw new Error(osw?.powod || "Nie udało się zapisać potwierdzenia.");
        ({ data, error } = await zapisOsob());
      }
      if (error && error.code === "PGRST202") {
        // baza jeszcze bez zapisu kilku osób (albo bez koszulki w bonusie) – zapis tylko siebie jak dotąd
        if (koszulki) throw new Error("Koszulka w bonusie będzie dostępna za kilka minut – odśwież stronę później.");
        if (lista.length > 0) throw new Error("Zapis kilku osób będzie dostępny za kilka minut – odśwież stronę później.");
        ({ data, error } = await supabase.rpc(sposob === "gotowka" ? "wydarzenie_zapisz_sie_gotowka" : "wydarzenie_zapisz_sie", {
          p_wydarzenie_id: selectedEvent.id,
          p_rodzaj: rodzaj
        }));
      }
      if (error) {
        throw new Error(error.code === "PGRST202"
          ? "Zapisy będą dostępne za kilka minut – odśwież stronę później."
          : error.message);
      }
      if (!data?.ok) throw new Error(data?.powod || "Nie udało się zarezerwować miejsca.");
      const liczba = Number(data.liczba) || 1;
      const kwota = Number(data.kwota);
      const info = data.info ? String(data.info) : "";
      setOsobyDodatkowe([]);
      setKoszulkiWybor({});
      const kwotaTxt = formatCenaZl(kwota);
      const termin = data.rezerwacja_do ? ` do ${formatTerminPL(String(data.rezerwacja_do))}` : "";
      const tytulWydarzenia = String(data.tytul || selectedEvent.tytul || "");

      // dalej po rezerwacji (i po podpisaniu umowy): online – bank, gotówka – informacja; true = przejście do banku
      const dalej = async (): Promise<boolean> => {
        if (sposob === "online") {
          if (liczba > 1 || info) {
            const ok = confirm(`Do zapłaty za ${liczba} os.: ${kwotaTxt} (${rodzaj === "zadatek" ? "zadatek" : "całość"}).${info ? `\n${info}` : ""}\n\nPrzejść do płatności?`);
            if (!ok) return false; // miejsca czekają 30 minut – można zapłacić albo anulować rezerwację
          }
          return await zaplacZaZapis(Number(data.uczestnik_id), Number(data.klient_id), data.rodzaj === "zadatek" ? "zadatek" : "calosc", kwota);
        }
        if (data.nowy) {
          authFetch('/api/push/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sendToAdmins: true,
              title: '💵 Zapis z płatnością gotówką',
              body: `${data.imie || ""} ${data.nazwisko || ""}${liczba > 1 ? ` (${liczba} os.)` : ""} – „${tytulWydarzenia}”: ${kwotaTxt} (${data.rodzaj === "zadatek" ? "zadatek" : "całość"})${termin}.`,
              url: '/wydarzenia'
            })
          }).catch(() => {});
        }
        alert(`${liczba > 1 ? `Miejsca zarezerwowane (${liczba} os.)` : "Miejsce zarezerwowane"}. Zapłać gotówką w klubie ${kwotaTxt}${termin}. Bez wpłaty w tym terminie ${liczba > 1 ? "miejsca wrócą" : "miejsce wróci"} do puli.${info ? `\n${info}` : ""}`);
        return false;
      };

      // umowa obozu (krok B): po rezerwacji miejsca, a przed zapłatą – okno umowy; po podpisie dalej
      if (selectedEvent.umowa_wzor_id) {
        const { data: um, error: umBlad } = await supabase.rpc("wydarzenie_umowa_przygotuj", { p_wydarzenie_id: selectedEvent.id });
        if (umBlad && umBlad.code !== "PGRST202") throw new Error(umBlad.message);
        if (!umBlad && um && !um.ok) throw new Error(um.powod || "Nie udało się przygotować umowy.");
        if (!umBlad && um?.ok && um.wymagana && !um.podpisana) {
          setOknoUmowyObozu({
            dalejTekst: sposob === "online" ? `Przejdź do zapłaty ${kwotaTxt}` : "Gotowe",
            dalejInfo: sposob === "online"
              ? `Krok 2 z 2: zapłać ${rodzaj === "zadatek" ? "zadatek" : "całość"} online – ${kwotaTxt}${liczba > 1 ? ` (za ${liczba} os.)` : ""}. Miejsce trzymamy${termin}.`
              : `Krok 2 z 2: zapłać gotówką w klubie ${kwotaTxt}${liczba > 1 ? ` (za ${liczba} os.)` : ""}${termin}. Bez wpłaty w tym terminie umowa wygasa, a miejsce wraca do puli.`,
            onDalej: async () => {
              setOknoUmowyObozu(null);
              setIsProcessingAutopay(true);
              let bank = false;
              try {
                bank = await dalej();
              } catch (err) {
                alert(err instanceof Error ? err.message : String(err));
              } finally {
                if (!bank) {
                  setIsProcessingAutopay(false);
                  await fetchData();
                }
              }
            }
          });
          return;
        }
      }

      doBanku = await dalej();
    } catch (err) {
      console.error("Błąd zapisu na wydarzenie:", err);
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      if (!doBanku) {
        setIsProcessingAutopay(false);
        await fetchData();
      }
    }
  };

  const handleZapiszSie = (rodzaj: "zadatek" | "calosc") => handleZapisz(rodzaj, "online", osobyDodatkowe);
  const handleZapiszGotowka = (rodzaj: "zadatek" | "calosc") => handleZapisz(rodzaj, "gotowka", osobyDodatkowe);

  // Dopłata reszty do całości (po wpłacie zadatku) – za siebie i swoje osoby jedną kwotą
  const handleDoplacReszte = async (u: Uczestnik) => {
    if (!selectedEvent || isProcessingAutopay || !u.rowId || !currentUserId) return;
    const koszulki = koszulkiDoWyslania(0);
    if (koszulki === false) {
      alert("Wybierz rozmiar i krój koszulki dla każdej zaznaczonej osoby.");
      return;
    }
    if (koszulki && !potwierdzKoszulki(0)) return;
    setIsProcessingAutopay(true);
    try {
      const { data, error } = await supabase.rpc("wydarzenie_zapisz_osoby", {
        p_wydarzenie_id: selectedEvent.id,
        p_rodzaj: "calosc",
        p_osoby: [],
        p_sposob: "online",
        ...(koszulki ? { p_koszulki: koszulki } : {})
      });
      if (error && error.code === "PGRST202") {
        if (koszulki) throw new Error("Koszulka w bonusie będzie dostępna za kilka minut – odśwież stronę później.");
        // baza jeszcze bez zapisu kilku osób – dopłata za siebie jak dotąd
        const reszta = Math.round(((u.cena ?? 0) - (u.wplacono ?? 0)) * 100) / 100;
        if (reszta <= 0) throw new Error("Wszystko jest już opłacone.");
        if (!(await zaplacZaZapis(u.rowId, Number(currentUserId), "calosc", reszta))) {
          setIsProcessingAutopay(false);
          await fetchData();
        }
        return;
      }
      if (error) throw new Error(error.message);
      if (!data?.ok) throw new Error(data?.powod || "Nie udało się rozpocząć dopłaty.");
      if (!(await zaplacZaZapis(Number(data.uczestnik_id), Number(data.klient_id), "calosc", Number(data.kwota)))) {
        setIsProcessingAutopay(false);
        await fetchData();
      }
    } catch (err) {
      console.error("Błąd dopłaty za wydarzenie:", err);
      alert(err instanceof Error ? err.message : String(err));
      setIsProcessingAutopay(false);
      await fetchData();
    }
  };

  const handleAnulujRezerwacje = async () => {
    if (!selectedEvent || isProcessingAutopay) return;
    if (!confirm("Anulować rezerwację miejsca? Miejsce wróci do puli.")) return;
    setIsProcessingAutopay(true);
    try {
      const { data, error } = await supabase.rpc("wydarzenie_rezerwacja_anuluj", { p_wydarzenie_id: selectedEvent.id });
      if (error) throw new Error(error.message);
      if (!data?.ok) throw new Error(data?.powod || "Nie udało się anulować rezerwacji.");
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setIsProcessingAutopay(false);
      await fetchData();
    }
  };

  // Administrator: potwierdzenie wpłaty gotówką (zadatek albo pozostała kwota do całości)
  const handleWplataGotowka = async (u: Uczestnik, kwota: number, opis: string) => {
    if (!isAdmin || !u.rowId) return;
    if (!confirm(`Potwierdzić wpłatę gotówką: ${u.imie} ${u.nazwisko} – ${opis} ${formatCenaZl(kwota)}?`)) return;
    await zapiszWplateGotowka(u, kwota);
  };

  // wpłata gotówką w bazie (przycisk 💵 albo plakietka statusu) – wiadomość dla klubowicza i sprawdzenie umowy robi baza
  const zapiszWplateGotowka = async (u: Uczestnik, kwota: number) => {
    if (!isAdmin || !u.rowId) return;
    const { data, error } = await supabase.rpc("wydarzenie_gotowka_wplata", { p_uczestnik_id: u.rowId, p_kwota: kwota });
    if (error || !data?.ok) {
      alert(error?.code === "PGRST202"
        ? "Potwierdzanie gotówki będzie dostępne za kilka minut – odśwież stronę później."
        : (error?.message || data?.powod || "Nie udało się zapisać wpłaty."));
    }
    await fetchData();
  };

  // Administrator: zwrot pieniędzy po wygasłej umowie dodatkowej osoby oznaczony jako zrobiony
  const handleZwrotOznacz = async (m: UmowaDodatkowejAdmin) => {
    if (!isAdmin) return;
    if (!confirm(`Potwierdzić zwrot ${formatCenaZl(Number(m.do_zwrotu))} za: ${nazwaOsobyUmowy(m.szczegoly?.osoba)}?`)) return;
    const { data, error } = await supabase.rpc("wydarzenie_zwrot_oznacz", { p_umowa_id: m.id });
    if (error || !data?.ok) alert(error?.message || data?.powod || "Nie udało się zapisać zwrotu.");
    await fetchData();
  };

  // Administrator: nadpłata (wpłata ponad cenę) oddana klubowiczowi – wpłata wraca do ceny, klubowicz dostaje wiadomość
  const handleNadplataZwrot = async (u: Uczestnik) => {
    if (!isAdmin || !u.rowId || !(Number(u.nadplata ?? 0) > 0)) return;
    const osoba = `${u.imie || ""} ${u.nazwisko || ""}`.trim() || "uczestnik";
    if (!confirm(`Potwierdzić zwrot nadpłaty ${kwotaPLN(Number(u.nadplata))} dla: ${osoba}?`)) return;
    const { data, error } = await supabase.rpc("wydarzenie_nadplata_zwrot_oznacz", { p_uczestnik_id: u.rowId });
    if (error || !data?.ok) alert(error?.message || data?.powod || "Nie udało się zapisać zwrotu nadpłaty.");
    await fetchData();
  };

  // Administrator: rezygnacja uczestnika (zwrot: bez / całość wpłaty / inna kwota), miejsce wraca do puli
  const handleRezygnacjaPotwierdz = async () => {
    if (!isAdmin || !oknoRezygnacji) return;
    const o = oknoRezygnacji;
    let zwrot = 0;
    if (o.wplacono > 0 && o.wybor === "calosc") zwrot = o.wplacono;
    if (o.wplacono > 0 && o.wybor === "inna") {
      const k = Number(o.kwota.replace(",", ".").replace(/\s/g, ""));
      if (!o.kwota.trim() || !Number.isFinite(k) || k < 0) { setBladRezygnacji("Wpisz kwotę zwrotu."); return; }
      if (k > o.wplacono) { setBladRezygnacji(`Zwrot nie może być większy niż wpłata (${kwotaPLN(o.wplacono)}).`); return; }
      zwrot = Math.round(k * 100) / 100;
    }
    setZapisujeRezygnacje(true);
    setBladRezygnacji(null);
    try {
      const { data, error } = await supabase.rpc("wydarzenie_rezygnacja", { p_uczestnik_id: o.rowId, p_zwrot: zwrot });
      if (error) throw new Error(error.message);
      const w = data as { ok?: boolean; powod?: string } | null;
      if (!w?.ok) { setBladRezygnacji(w?.powod || "Nie udało się zapisać rezygnacji."); return; }
      setOknoRezygnacji(null);
      await fetchData();
    } catch (err) {
      setBladRezygnacji(err instanceof Error ? err.message : "Nie udało się zapisać rezygnacji.");
    } finally {
      setZapisujeRezygnacje(false);
    }
  };

  // Administrator: zwrot po rezygnacji oddany („Zwrócone”)
  const handleRezygnacjaZwrocone = async (r: RezygnacjaUczestnika) => {
    if (!isAdmin) return;
    const osoba = `${r.imie || ""} ${r.nazwisko || ""}`.trim() || "uczestnik";
    if (!confirm(`Potwierdzić zwrot ${kwotaPLN(Number(r.zwrot))} dla: ${osoba}?`)) return;
    const { data, error } = await supabase.rpc("wydarzenie_rezygnacja_zwrot_oznacz", { p_id: r.id });
    if (error || !data?.ok) alert(error?.message || data?.powod || "Nie udało się zapisać zwrotu.");
    await fetchData();
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    // luka 1: daty niemożliwe blokują zapis, nietypowe – pytanie
    const daty = sprawdzDatyWydarzenia(form, dzisiajStr, !editingId);
    if (daty.bledy.length > 0) {
      alert("Popraw daty przed zapisem:\n\n• " + daty.bledy.join("\n• "));
      return;
    }
    if (daty.ostrzezenia.length > 0 && !window.confirm("Sprawdź daty:\n\n• " + daty.ostrzezenia.join("\n• ") + "\n\nZapisać mimo to?")) return;
    if (editingId && !strefaWczytana && !window.confirm(
      "Nie udało się wczytać strefy uczestnika (WhatsApp, zbiórka, ekwipunek, opis, plan, zamówienia koszulek). " +
      "Te pola nie zostaną zmienione – pozostałe zmiany zapiszę. Kontynuować?"
    )) return;
    setIsSaving(true);

    const payload = {
      tytul: form.tytul,
      data_od: form.data_od,
      data_do: form.data_do,
      cena: form.cena,
      zadatek: form.zadatek,
      zadatek_do: form.zadatek_do || null,
      reszta_do: form.reszta_do || null,
      opis: form.opis,
      grafika_url: form.grafika_url,
      status: form.status,

      pokaz_bonus_calosc: form.pokaz_bonus_calosc,
      bonus_calosc_opis: form.pokaz_bonus_calosc ? (form.bonus_calosc_opis.trim() || null) : null,
      bonus_calosc_od: form.pokaz_bonus_calosc ? (form.bonus_calosc_od || null) : null,
      bonus_calosc_do: form.pokaz_bonus_calosc ? (form.bonus_calosc_do || null) : null,
      // cena koszulki w bonusie – wysyłana tylko, gdy ustawiona albo była ustawiona (baza sprzed zmiany nie ma tej kolumny)
      ...(form.koszulka_bonus_cena.trim() !== "" || (editingId && wydarzenia.find(w => w.id === editingId)?.koszulka_bonus_cena != null)
        ? { koszulka_bonus_cena: form.pokaz_bonus_calosc && Number(form.koszulka_bonus_cena.replace(",", ".")) > 0 ? Math.round(Number(form.koszulka_bonus_cena.replace(",", ".")) * 100) / 100 : null }
        : {}),
      // wzór umowy obozu – wysyłany tylko, gdy wybrany albo był wybrany (baza sprzed zmiany nie ma tej kolumny)
      ...(form.umowa_wzor_id !== "" || (editingId && wydarzenia.find(w => w.id === editingId)?.umowa_wzor_id != null)
        ? { umowa_wzor_id: form.umowa_wzor_id !== "" ? Number(form.umowa_wzor_id) : null }
        : {}),
      
      pokaz_whatsapp: form.pokaz_whatsapp,
      pokaz_zbiorka: form.pokaz_zbiorka,
      pokaz_ekwipunek: form.pokaz_ekwipunek,
      pokaz_opis_strefy: form.pokaz_opis_strefy,
      pokaz_plan_grafika: form.pokaz_plan_grafika,
      // treść strefy uczestnika – przy edycji tylko, gdy została wczytana z bazy (inaczej formularz ma puste pola)
      ...(!editingId || strefaWczytana ? {
        whatsapp_url: form.pokaz_whatsapp ? form.whatsapp_url : null,
        zbiorka: form.pokaz_zbiorka ? form.zbiorka : null,
        google_maps_url: form.pokaz_zbiorka ? form.google_maps_url : null,
        ekwipunek: form.pokaz_ekwipunek ? form.ekwipunek : null,
        strefa_opis: form.pokaz_opis_strefy ? form.strefa_opis : null,
        plan_grafiki: form.pokaz_plan_grafika ? form.plan_grafiki : [],
      } : {}),

      pokaz_koszulki: form.pokaz_koszulki,
      koszulki_cena: form.pokaz_koszulki ? form.koszulki_cena : null,
      koszulki_termin: form.pokaz_koszulki ? (form.koszulki_termin || null) : null,
      koszulki_opis: form.pokaz_koszulki ? form.koszulki_opis : null,
      koszulki_grafika_glowna: form.pokaz_koszulki ? form.koszulki_grafika_glowna : null,
      koszulki_grafiki: form.pokaz_koszulki ? form.koszulki_grafiki : [],
      // lista zamówień: nowe wydarzenie – z formularza; edycja – osobno niżej (funkcja w bazie), tylko gdy
      // administrator zmienił ją w formularzu (wyłączenie koszulek nie kasuje zamówień – są tylko ukryte)
      ...(!editingId
        ? { koszulki_zamowienia: form.pokaz_koszulki ? (form.koszulki_zamowienia || []) : [] }
        : {})
    };
    const koszulkiZmienione = !!editingId && strefaWczytana
      && JSON.stringify(form.koszulki_zamowienia || []) !== koszulkiPoczatkoweRef.current;

    try {
      let targetEventId: number | null = editingId;

      if (editingId) {
        const { error } = await supabase.from("wydarzenia").update(payload).eq("id", editingId);
        if (error) throw error;
        if (koszulkiZmienione) {
          // W5: baza łączy listę z formularza z tym, co przyszło w czasie edycji (wpłata online, nowe zamówienie);
          // baza bez tej funkcji (przed wgraniem zmiany) – cała lista jak dotąd
          const listaKoszulek = form.koszulki_zamowienia || [];
          let poczatkowe: unknown = [];
          try { poczatkowe = JSON.parse(koszulkiPoczatkoweRef.current || "[]"); } catch { poczatkowe = []; }
          const { data: koszulkiWynik, error: koszulkiError } = await supabase.rpc("wydarzenie_koszulki_zapisz", {
            p_wydarzenie_id: editingId,
            p_lista: listaKoszulek,
            p_poczatkowa: poczatkowe
          });
          if (koszulkiError && (koszulkiError.code === "PGRST202" || koszulkiError.code === "42883")) {
            const { error: staraBaza } = await supabase.from("wydarzenia")
              .update({ koszulki_zamowienia: listaKoszulek }).eq("id", editingId);
            if (staraBaza) throw staraBaza;
          } else if (koszulkiError) {
            throw koszulkiError;
          } else {
            const kw = (koszulkiWynik && typeof koszulkiWynik === "object" ? koszulkiWynik : {}) as {
              oplacone_w_trakcie?: number; dopisane_w_trakcie?: number;
            };
            const oplacone = Number(kw.oplacone_w_trakcie || 0);
            const dopisane = Number(kw.dopisane_w_trakcie || 0);
            if (oplacone > 0 || dopisane > 0) {
              alert(`Koszulki – w czasie edycji:\n` +
                `${oplacone > 0 ? `• opłacone online: ${oplacone} (zostają opłacone)\n` : ""}` +
                `${dopisane > 0 ? `• nowe zamówienia: ${dopisane} (dopisane do listy)\n` : ""}` +
                `\nSprawdź aktualną listę zamówień koszulek.`);
            }
          }
        }
      } else {
        const { data: insertedData, error } = await supabase
          .from("wydarzenia")
          .insert([payload])
          .select("id")
          .single();
        if (error) throw error;
        if (insertedData?.id) {
          targetEventId = Number(insertedData.id);
        }
      }

      if (targetEventId) {
        const validProgi = getSortedProgi(
          form.progi_cenowe.filter((p) => p.cena.trim() !== "" && p.data_do)
        );

        // Pule cenowe – zmieniane w miejscu (zapisy online wiedzą, z której puli mają miejsce); liczba miejsc:
        // zmiana zrobiona w formularzu dodawana do stanu w bazie (miejsca zajęte online w czasie edycji nie wracają)
        const { error: puleError } = await supabase.rpc("wydarzenie_progi_zapisz", {
          p_wydarzenie_id: targetEventId,
          p_progi: validProgi.map((p) => {
            const currentPlaces = Math.max(0, Number(p.liczba_miejsc) || 0);
            const wczytana = p.id && editingId ? wczytanePuleRef.current[Number(p.id)] : undefined;
            return {
              id: p.id && editingId ? Number(p.id) : null,
              cena: p.cena.trim(),
              data_od: p.data_od || null,
              data_do: p.data_do,
              liczba_miejsc: currentPlaces,
              liczba_wczytana: wczytana ?? null,
              miejsca_poczatkowe: Math.max(currentPlaces, Number(p.miejsca_poczatkowe) || 0),
              wyprzedana_dnia: currentPlaces <= 0 && p.wyprzedana_dnia ? p.wyprzedana_dnia : null
            };
          })
        });

        if (puleError && puleError.code !== "PGRST202") {
          console.error("Błąd zapisu progów cenowych:", puleError);
          alert(`Wydarzenie zapisane, ale pule cenowe nie: ${puleError.message}`);
        } else if (puleError) {
        // baza jeszcze bez zmiany z 10.12.2026 – poprzedni sposób (usunięcie i ponowne dodanie pul)
        await supabase
          .from("wydarzenia_progi_cenowe")
          .delete()
          .eq("wydarzenie_id", targetEventId);

        if (validProgi.length > 0) {
          const progiRows = validProgi.map((p, idx) => {
            const currentPlaces = Math.max(0, Number(p.liczba_miejsc) || 0);
            const initialPlaces = Math.max(currentPlaces, Number(p.miejsca_poczatkowe) || 0);
            return {
              wydarzenie_id: targetEventId,
              cena: p.cena.trim(),
              data_od: p.data_od || null,
              data_do: p.data_do,
              liczba_miejsc: currentPlaces,
              miejsca_poczatkowe: initialPlaces,
              kolejnosc: idx + 1,
              // dzień wyprzedania puli zostaje (od niego startuje następna pula); wysyłany tylko, gdy jest
              // (pule z miejscami – bez tego pola; brak miejsc bez daty – baza wpisze dzisiejszy dzień)
              ...(currentPlaces <= 0 && p.wyprzedana_dnia ? { wyprzedana_dnia: p.wyprzedana_dnia } : {})
            };
          });

          const { error: progiError } = await supabase
            .from("wydarzenia_progi_cenowe")
            .insert(progiRows);

          if (progiError) {
            console.error("Błąd zapisu progów cenowych:", progiError);
            alert(`Wydarzenie zapisane, ale pule cenowe nie: ${progiError.message}`);
          }
        }
        }

        // W8 (11.12.2026): lista uczestników zapisywana po pulach – osoba dopisana ręcznie zajmuje miejsce w puli
        // (także w nowym wydarzeniu, którego pule powstały chwilę wcześniej)
        // Lista uczestników – w osobnej tabeli (kolejność jak w formularzu, usunięci kasowani, nowi dodawani).
        // Usuwani są tylko ci, których administrator widział w formularzu – zapisy online z tego czasu zostają.
        const listaUczestnikow = form.uczestnicy.map((u) => ({
          rowId: u.rowId ?? null,
          id: u.id ?? null,
          imie: u.imie,
          nazwisko: u.nazwisko || "",
          email: u.email || null,
          status_platnosci: u.status_platnosci || "nieoplacone",
          status_przed: editingId && u.rowId ? (wczytaneStatusyRef.current[Number(u.rowId)] ?? null) : null,
          // W8: nowa osoba z ceną – baza zapisze cenę i zajmie miejsce w puli
          ...(!u.rowId && u.cena != null ? { cena: String(u.cena) } : {})
        }));
        let { data: uczestnicyWynik, error: uczestnicyError } = await supabase.rpc("wydarzenie_uczestnicy_zapisz", {
          p_wydarzenie_id: targetEventId,
          p_lista: listaUczestnikow,
          p_znane: editingId ? znaniUczestnicyRef.current : []
        });
        if (uczestnicyError && uczestnicyError.code === "PGRST202") {
          // baza jeszcze bez zmiany z 10.12.2026 (zapis online) – poprzednia wersja funkcji
          ({ data: uczestnicyWynik, error: uczestnicyError } = await supabase.rpc("wydarzenie_uczestnicy_zapisz", {
            p_wydarzenie_id: targetEventId,
            p_lista: listaUczestnikow
          }));
        }
        if (uczestnicyError) {
          console.error("Błąd zapisu listy uczestników:", uczestnicyError);
          alert(`Wydarzenie zapisane, ale lista uczestników nie: ${uczestnicyError.message}`);
        } else {
          // zmiany z czasu edycji (wpłata online, gotówka, rezygnacja) – baza ich nie nadpisała; informujemy administratora
          const wynik = (uczestnicyWynik && typeof uczestnicyWynik === "object" ? uczestnicyWynik : {}) as {
            konflikty?: unknown; pominieci?: unknown; zostawieni?: unknown; bez_zmiany_statusu?: unknown; bez_miejsca?: unknown;
          };
          const bezMiejsca = Array.isArray(wynik.bez_miejsca) ? wynik.bez_miejsca.map(String) : [];
          const bezZmiany = Array.isArray(wynik.bez_zmiany_statusu) ? wynik.bez_zmiany_statusu.map(String) : [];
          const konflikty = Array.isArray(wynik.konflikty) ? wynik.konflikty.map(String) : [];
          const pominieci = Array.isArray(wynik.pominieci) ? wynik.pominieci.map(String) : [];
          const zostawieni = Array.isArray(wynik.zostawieni) ? wynik.zostawieni.map(String) : [];
          const uwagi: string[] = [];
          if (zostawieni.length) {
            uwagi.push(`Te osoby mają wpłatę i nie zostały usunięte z listy: ${zostawieni.join(", ")}. Jeśli rezygnują, użyj przy nich „🚪 Rezygnacja” (zapisze zwrot pieniędzy).`);
          }
          if (bezZmiany.length) {
            uwagi.push(`Status wpłaty nie został zmieniony (osoba z ceną – wpłatę zapisuje przycisk 💵, a cofa ↩️ na liście uczestników): ${bezZmiany.join(", ")}.`);
          }
          if (bezMiejsca.length) {
            uwagi.push(`Brak wolnych miejsc w pulach – dopisano ponad limit: ${bezMiejsca.join(", ")}. Jeśli trzeba, zwiększ liczbę miejsc w puli.`);
          }
          if (konflikty.length) {
            uwagi.push(`Status płatności nie został zmieniony (w czasie edycji zmienił się w bazie, np. wpłata online): ${konflikty.join(", ")}.`);
          }
          if (pominieci.length) {
            uwagi.push(`Te osoby zostały w czasie edycji usunięte z listy (np. rezygnacja) i nie zostały dodane ponownie: ${pominieci.join(", ")}.`);
          }
          if (uwagi.length) {
            alert(`Wydarzenie zapisane. Uwaga:\n\n${uwagi.join("\n\n")}\n\nSprawdź aktualną listę uczestników.`);
          }
        }
      }

      setIsAdminModalOpen(false);
      await fetchData();
    } catch (err) {
      // W4: błąd zapisu był widoczny tylko w konsoli – formularz zostaje otwarty, zmiany nie giną
      console.error("Błąd podczas zapisywania wydarzenia:", err);
      const tresc = err && typeof err === "object" && "message" in err ? String((err as { message?: unknown }).message) : String(err);
      alert(`Nie udało się zapisać wydarzenia: ${tresc}\n\nFormularz zostaje otwarty – popraw dane i spróbuj ponownie.`);
    } finally {
      setIsSaving(false);
    }
  };

 const formatDatePL = (dateString?: string | null) => {
  if (!dateString) return "";
  const cleanDate = dateString.split("T")[0];
  const parts = cleanDate.split("-");
  if (parts.length === 3) {
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }
  return cleanDate;
};

  const formatProgZakres = (prog: ProgCenowy) => {
    const sDo = formatDatePL(prog.data_do);
    if (prog.data_od) {
      return `${formatDatePL(prog.data_od)} – ${sDo}`;
    }
    return `Do ${sDo}`;
  };

  const formatBonusZakres = (od?: string | null, doDnia?: string | null) => {
    if (od && doDnia) {
      return `${formatDatePL(od)} – ${formatDatePL(doDnia)}`;
    }
    if (doDnia) {
      return `do ${formatDatePL(doDnia)}`;
    }
    if (od) {
      return `od ${formatDatePL(od)}`;
    }
    return "";
  };

  const formatTermin = (od: string, doDnia: string) => {
    const sOd = formatDatePL(od);
    const sDo = formatDatePL(doDnia);
    if (!doDnia || od === doDnia) return sOd;
    return `${sOd} — ${sDo}`;
  };

  const formatUczestnikName = (u: Uczestnik, userIsEnrolled: boolean) => {
    if (userIsEnrolled || isAdmin || u.platnik_ja) {
      return `${u.imie} ${u.nazwisko || ""}`.trim();
    }
    const firstLetter = u.nazwisko ? `${u.nazwisko.charAt(0)}.` : "";
    return `${u.imie} ${firstLetter}`.trim();
  };

  const getGoogleMapsLink = (mapsUrl?: string | null, textLocation?: string | null) => {
    // tylko adres internetowy (http/https) – inny wpis w polu linku nie trafia do przycisku
    if (mapsUrl && /^https?:\/\//i.test(mapsUrl.trim())) {
      return mapsUrl.trim();
    }
    if (textLocation && textLocation.trim().length > 0) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(textLocation.trim())}`;
    }
    return null;
  };
  const filteredKlienci = useMemo(() => {
    if (!klientSearch.trim()) return [];
    const search = klientSearch.toLowerCase();
    return klienciBaza.filter(k => 
      `${k.imie} ${k.nazwisko} ${k.email || ""}`.toLowerCase().includes(search)
    );
  }, [klienciBaza, klientSearch]);

  const filteredKoszulkaKlienci = useMemo(() => {
    if (!koszulkaKlientSearch.trim()) return [];
    const search = koszulkaKlientSearch.toLowerCase();
    return klienciBaza.filter(k => 
      `${k.imie} ${k.nazwisko} ${k.email || ""}`.toLowerCase().includes(search)
    );
  }, [klienciBaza, koszulkaKlientSearch]);

  // Dla administratora: cena uczestnika i daty wpłat (zapisywane przez bazę przy zmianie statusu)
  const opisWplatUczestnika = (u: Uczestnik) => {
    const dzien = (d?: string | null) => d ? new Date(d).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw" }) : "";
    const czesci: string[] = [];
    if (u.cena !== null && u.cena !== undefined) {
      czesci.push(`cena ${u.cena.toLocaleString("pl-PL")} zł${u.cena_opis?.startsWith("cena sprzed zmiany") ? " (sprzed zmiany)" : ""}`);
    }
    if (u.zadatek_data) czesci.push(`zadatek ${dzien(u.zadatek_data)}`);
    if (u.calosc_data) czesci.push(`całość ${dzien(u.calosc_data)}`);
    if (u.wplacono && u.cena != null && u.wplacono < u.cena) czesci.push(`wpłacono ${u.wplacono.toLocaleString("pl-PL")} zł`);
    if (u.zrodlo === "online") czesci.push("zapis online");
    if (czyRezerwacjaGotowka(u) && u.rezerwacja_do) {
      czesci.push(`gotówka ${formatCenaZl(u.gotowka_kwota ?? u.cena)} do ${formatTerminPL(u.rezerwacja_do)}`);
    } else if (czyRezerwacja(u) && u.rezerwacja_do) {
      czesci.push(`rezerwacja do ${new Date(u.rezerwacja_do).toLocaleTimeString("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" })}`);
    }
    return czesci.join(" · ");
  };

  const getPaymentBadge = (status?: PaymentStatus) => {
    switch (status) {
      case "calosc":
        return { text: "Całość", bg: "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100", icon: "🟢" };
      case "zadatek":
        return { text: "Zadatek", bg: "bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100", icon: "🟡" };
      case "nieoplacone":
      default:
        return { text: "Oczekuje", bg: "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100", icon: "⭕" };
    }
  };

  // Administrator: lista uczestników do druku (nowe okno → drukarka albo „Zapisz jako PDF”).
  // Okno otwierane od razu po kliknięciu (inaczej przeglądarka je blokuje), telefony dociągane z bazy potem.
  const drukujListeUczestnikow = async () => {
    if (!isAdmin || !selectedEvent) return;
    const okno = window.open("", "_blank");
    if (!okno) {
      alert("Przeglądarka zablokowała nowe okno. Zezwól na wyskakujące okna dla tej strony i spróbuj ponownie.");
      return;
    }
    okno.document.write('<!doctype html><meta charset="utf-8"><title>Lista uczestników</title><p style="font-family:sans-serif">Przygotowuję listę…</p>');
    const ev = selectedEvent;
    const osoby = ev.uczestnicy || [];
    const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
    // telefony: klubowicz – swój; dodatkowa osoba – telefon płatnika
    const idKlientow = Array.from(new Set(osoby.flatMap(u => [u.id, u.platnik_id]).filter(x => x != null).map(Number)));
    const telefony: Record<number, string> = {};
    if (idKlientow.length > 0) {
      const { data } = await supabase.from("klienci").select('id, "Numer tel."').in("id", idKlientow);
      ((data || []) as Record<string, unknown>[]).forEach(r => {
        const t = String(r["Numer tel."] ?? "").trim();
        if (t) telefony[Number(r.id)] = t;
      });
    }
    const nazwaKlienta = (id?: number | string | null) => {
      const k = id != null ? klienciBaza.find(x => Number(x.id) === Number(id)) : null;
      return k ? `${k.imie} ${k.nazwisko}`.trim() : `klubowicz nr ${id}`;
    };
    const statusWplaty = (u: Uczestnik) => czyRezerwacjaGotowka(u) ? "Czeka na gotówkę"
      : czyRezerwacja(u) ? "Rezerwacja"
      : u.status_platnosci === "calosc" ? "Całość" : u.status_platnosci === "zadatek" ? "Zadatek" : "Oczekuje";
    const doZaplaty = (u: Uczestnik) => u.cena != null && u.status_platnosci !== "calosc"
      ? Math.max(0, Math.round((u.cena - (u.wplacono ?? 0)) * 100) / 100) : 0;
    const zUmowa = !!ev.umowa_wzor_id;
    const umowaOsoby = (u: Uczestnik): string => {
      if (!u.rowId) return "–";
      if (u.id != null) {
        const um = umowyObozu.find(m => Number(m.uczestnik_id) === Number(u.rowId));
        if (um?.status === "podpisana") return "✔ podpisana";
        if ((u.wplacono ?? 0) > 0 || (u.zrodlo !== "online" && u.zrodlo !== "gotowka")) return "–";
        return "✘ brak podpisu";
      }
      const um = umowyDodatkowychAdmin.find(m => Number(m.uczestnik_id) === Number(u.rowId) && (m.status === "podpisana" || m.status === "do_podpisu"));
      if (um?.status === "podpisana") return um.szczegoly?.podpisal_opiekun ? "✔ podpisana (opiekun)" : "✔ podpisana";
      if (um?.status === "do_podpisu") return "czeka na podpis (link)";
      return "–";
    };
    const wiersze = osoby.map((u, i) => {
      const tel = u.id != null ? telefony[Number(u.id)] : (u.platnik_id ? telefony[Number(u.platnik_id)] : undefined);
      const telOpis = tel ? `${esc(tel)}${u.id == null && u.platnik_id ? " <small>(płatnik)</small>" : ""}` : "";
      const zapisal = u.platnik_id ? `<br><small>zapisał(a): ${esc(nazwaKlienta(u.platnik_id))}</small>` : "";
      const reszta = doZaplaty(u);
      const koszulka = u.koszulka_rozmiar ? `${esc(u.koszulka_rozmiar)}${u.koszulka_typ ? " " + esc(u.koszulka_typ) : ""}` : "";
      return `<tr><td class="lp">${i + 1}</td><td><b>${esc(`${u.imie} ${u.nazwisko || ""}`.trim())}</b>${zapisal}</td><td>${telOpis}</td>` +
        `<td>${esc(statusWplaty(u))}</td><td class="kw">${reszta > 0 ? esc(kwotaPLN(reszta)) : "–"}</td><td>${koszulka}</td>` +
        (zUmowa ? `<td>${esc(umowaOsoby(u))}</td>` : "") + `<td class="kratka">☐</td><td class="uwagi"></td></tr>`;
    }).join("");
    const ile = (s: string) => osoby.filter(u => statusWplaty(u) === s).length;
    const sumaDoZaplaty = osoby.reduce((a, u) => a + doZaplaty(u), 0);
    // koszulki: zamówione osobno + w bonusie za całość
    const koszulki = [
      ...(ev.koszulki_zamowienia || []).map(z => ({ osoba: `${z.imie} ${z.nazwisko || ""}`.trim(), rozmiar: z.rozmiar, typ: z.typ, status: z.status_platnosci === "calosc" ? "Opłacone" : "Do wpłaty" })),
      ...osoby.filter(u => !!u.koszulka_rozmiar).map(u => ({ osoba: `${u.imie} ${u.nazwisko || ""}`.trim(), rozmiar: u.koszulka_rozmiar || "", typ: u.koszulka_typ || undefined, status: "Bonus za całość" })),
    ];
    const rozmiary: Record<string, number> = {};
    koszulki.forEach(k => { const r = (k.rozmiar || "B/D").toUpperCase(); rozmiary[r] = (rozmiary[r] || 0) + 1; });
    const terminy = [ev.data_od, ev.data_do].filter(Boolean).map(d => dataPL(String(d))).join(" – ");
    const teraz = new Date().toLocaleString("pl-PL", { timeZone: "Europe/Warsaw", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lista uczestników – ${esc(ev.tytul)}</title>
<style>
@page { size: A4 landscape; margin: 12mm; }
body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 16px; font-size: 12px; }
h1 { font-size: 18px; margin: 0 0 4px; } h2 { font-size: 14px; margin: 18px 0 6px; }
.info { color: #444; margin-bottom: 10px; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #999; padding: 4px 6px; text-align: left; vertical-align: top; }
th { background: #eee; font-size: 11px; }
td.lp, td.kratka { text-align: center; width: 28px; } td.kw { white-space: nowrap; } td.uwagi { width: 140px; }
small { color: #555; }
.pasek { margin: 0 0 12px; } .pasek button { font-size: 14px; padding: 8px 14px; cursor: pointer; }
.stopka { margin-top: 14px; color: #666; font-size: 10px; }
tr { page-break-inside: avoid; }
@media print { .pasek { display: none; } body { margin: 0; } }
</style></head><body>
<div class="pasek"><button onclick="window.print()">🖨️ Drukuj / zapisz jako PDF</button></div>
<h1>${esc(ev.tytul)}</h1>
<div class="info">${terminy ? `Termin: ${esc(terminy)} · ` : ""}Uczestników: <b>${osoby.length}</b> · Całość: ${ile("Całość")} · Zadatek: ${ile("Zadatek")} · Oczekuje: ${ile("Oczekuje") + ile("Rezerwacja") + ile("Czeka na gotówkę")}${sumaDoZaplaty > 0 ? ` · Do zapłaty razem: ${esc(kwotaPLN(sumaDoZaplaty))}` : ""}</div>
<table data-druk-uczestnicy><thead><tr><th>Lp.</th><th>Imię i nazwisko</th><th>Telefon</th><th>Wpłata</th><th>Do zapłaty</th><th>Koszulka (bonus)</th>${zUmowa ? "<th>Umowa</th>" : ""}<th>Obecność</th><th>Uwagi</th></tr></thead>
<tbody>${wiersze || `<tr><td colspan="${zUmowa ? 9 : 8}">Brak uczestników</td></tr>`}</tbody></table>
${koszulki.length > 0 ? `<h2>Koszulki (${koszulki.length}) – ${Object.entries(rozmiary).map(([r, n]) => `${esc(r)}: ${n}`).join(", ")}</h2>
<table data-druk-koszulki><thead><tr><th>Lp.</th><th>Imię i nazwisko</th><th>Rozmiar</th><th>Typ</th><th>Wpłata</th><th>Wydano</th></tr></thead><tbody>
${koszulki.map((k, i) => `<tr><td class="lp">${i + 1}</td><td>${esc(k.osoba)}</td><td>${esc(k.rozmiar)}</td><td>${esc(k.typ || "")}</td><td>${esc(k.status)}</td><td class="kratka">☐</td></tr>`).join("")}
</tbody></table>` : ""}
<div class="stopka">Wydrukowano ${esc(teraz)} · Forma Marzeń · Dokument zawiera dane osobowe – po wydarzeniu zniszcz go.</div>
<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 300); });</script>
</body></html>`;
    okno.document.open();
    okno.document.write(html);
    okno.document.close();
  };

  const getKoszulkaPaymentBadge = (status?: KoszulkaPaymentStatus) => {
    switch (status) {
      case "calosc":
        return { text: "Opłacone", bg: "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100", icon: "🟢" };
      case "nieoplacone":
      default:
        return { text: "Do wpłaty", bg: "bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100", icon: "🟡" };
    }
  };

  const formResztaKwoty = useMemo(() => {
    const activeFormProg = getActiveProgCenowy(form.progi_cenowe, dzisiajStr) || getSortedProgi(form.progi_cenowe)[0];
    const bazowaCena = form.cena.trim() ? form.cena : activeFormProg?.cena;
    return obliczReszteKwoty(bazowaCena, form.zadatek);
  }, [form.cena, form.zadatek, form.progi_cenowe, dzisiajStr]);

  const handleOpenEventModal = (w: Wydarzenie) => {
    markEventAsSeen(w.id);
    setSelectedEvent(w);
    setOsobyDodatkowe([]);
    setKoszulkiWybor({});
    setIsViewModalOpen(true);
    ustawAdresWydarzenia(w.id);
  };

  const zamknijPodgladWydarzenia = () => {
    setIsViewModalOpen(false);
    ustawAdresWydarzenia(null);
  };

  // Stan sprzedaży wydarzenia: bieżąca pula, cena dnia (z bazy), licznik i cena jutro
  const stanCenyWydarzenia = (w: Wydarzenie, progi: ProgCenowy[]) => {
    const c = cenyDnia[Number(w.id)];
    const dzis = c?.dzis && c.dzis.etap !== "brak_pul" ? c.dzis : null;
    const cenaKoncowa = w.cena || (progi.length > 0 ? progi[progi.length - 1].cena : "");
    if (!dzis) {
      // bez ceny z bazy (np. pule z samym tekstem „Wkrótce”) – jak dotąd
      const prog = getActiveProgCenowy(progi, dzisiajStr);
      return {
        prog,
        etap: prog ? "trwa" : null,
        cena: prog?.cena || cenaKoncowa,
        licznikTyp: prog ? "koniec" : null,
        licznik: prog ? formatCountdownToEndOfDay(prog.data_do, nowTimestamp) : null,
        jutro: null as string | null,
        jutroBezZmian: false
      };
    }
    const prog = progi.find((p) => p.id != null && Number(p.id) === Number(dzis.pula_id)) || null;
    if (dzis.etap === "trwa") {
      const j = c?.jutro && c.jutro.etap === "trwa" ? c.jutro : null;
      return {
        prog,
        etap: "trwa",
        cena: formatCenaZl(dzis.cena),
        licznikTyp: "koniec",
        licznik: formatCountdownToEndOfDay(dzis.pula_koniec, nowTimestamp),
        jutro: j ? formatCenaZl(j.cena) : null,
        jutroBezZmian: Boolean(j && Math.round(Number(j.cena)) === Math.round(Number(dzis.cena)))
      };
    }
    if (dzis.etap === "przed") {
      return {
        prog,
        etap: "przed",
        cena: formatCenaZl(dzis.cena),
        licznikTyp: "start",
        licznik: formatCountdownToStartOfDay(dzis.sprzedaz_start, nowTimestamp),
        jutro: null as string | null,
        jutroBezZmian: false
      };
    }
    // sprzedaż zakończona (brak miejsc albo terminy pul minęły)
    return { prog: null, etap: "koniec", cena: cenaKoncowa, licznikTyp: null, licznik: null, jutro: null as string | null, jutroBezZmian: false };
  };

  const EventCard = ({ w, isPast = false }: { w: Wydarzenie; isPast?: boolean }) => {
    const zamkniete = isZapisyZamkniete(w);
    // czerwony wykrzyknik także, gdy czeka aneks do podpisu (znika dopiero po podpisaniu)
    const unread = !isPast && (isEventUnread(w) || (!isAdmin && (aneksyDoPodpisu[w.id] || 0) > 0));
    const uczestnicyCount = Array.isArray(w.uczestnicy) ? w.uczestnicy.length : 0;
    const koszulkiCount = Array.isArray(w.koszulki_zamowienia) ? w.koszulki_zamowienia.length : 0;
    const oplaconeZadatekCount = Array.isArray(w.uczestnicy) ? w.uczestnicy.filter(u => u.status_platnosci === "zadatek").length : 0;
    const oplaconeCaloscCount = Array.isArray(w.uczestnicy) ? w.uczestnicy.filter(u => u.status_platnosci === "calosc").length : 0;
    
    const sortedCardProgi = getSortedProgi(w.progi_cenowe);
    const stanCard = stanCenyWydarzenia(w, sortedCardProgi);
    const activeCardProg = stanCard.prog;
    const activeCardCountdown = !isPast ? stanCard.licznik : null;
    const effectiveCardPrice = stanCard.cena;
    const eventPriceDetails = !isPast ? calculateDiscountedPrice(effectiveCardPrice) : null;
    const cardBonusStatus = !isPast ? getBonusCaloscStatus(w, dzisiajStr) : "hidden";

    return (
      <div 
        onClick={() => (!isPast || isAdmin) && handleOpenEventModal(w)}
        data-wydarzenie-karta={w.id}
        data-przeszle={isPast ? "tak" : undefined}
        className={`relative bg-white rounded-3xl overflow-hidden border border-sky-100 flex flex-col group transition-all duration-300 ${
          isPast ? `opacity-60 grayscale hover:grayscale-0 ${isAdmin ? "cursor-pointer hover:opacity-100" : "cursor-default"}` : "shadow-sm hover:shadow-xl hover:-translate-y-1 hover:border-sky-300 cursor-pointer"
        }`}
      >
        {/* Plakietki na zdjęciu – jeden wiersz, który się zawija, więc nic na siebie nie nachodzi */}
        <div data-plakietki-karty className="absolute top-3 inset-x-3 z-20 flex flex-wrap items-start justify-between gap-2 pointer-events-none">
          <div className="flex flex-wrap items-start gap-2 min-w-0">
            {zamkniete && !isPast && (
              <div className="bg-rose-600 text-white px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider shadow-lg flex items-center gap-1.5 animate-pulse">
                <span>🔒</span> Zapisy zamknięte
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-start justify-end gap-2 shrink-0 ml-auto pointer-events-auto">
            {unread && (
              <div data-wykrzyknik={w.id} className="relative flex h-6 w-6 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-6 w-6 bg-rose-600 text-xs font-black text-white items-center justify-center shadow-lg border border-white">
                  !
                </span>
              </div>
            )}

            {activeDiscountDetails && eventPriceDetails?.discountAmount && eventPriceDetails.discountAmount > 0 && !isAdmin && !isPast && (
               <div className="bg-emerald-500 text-white px-2.5 py-1 rounded-xl shadow-md border border-emerald-400 flex items-center gap-1.5">
                 <span className="text-[10px] font-black uppercase tracking-widest leading-none mt-px">Zniżka</span>
                 <span className="text-xs font-black leading-none">-{eventPriceDetails.discountText}</span>
               </div>
            )}

            {isAdmin && (
              <div className="flex gap-1.5 sm:gap-2 bg-white/95 p-1 sm:p-1.5 rounded-xl backdrop-blur-md shadow-md border border-slate-100">
                <button onClick={(e) => handleOpenCopy(w, e)} data-wydarzenie-kopiuj={w.id} className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-amber-100 text-amber-800 rounded-lg hover:bg-amber-200 transition-colors shadow-sm cursor-pointer" title="Kopiuj – nowe wydarzenie na podstawie tego">📋</button>
                <button onClick={(e) => handleOpenEdit(w, e)} className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-sky-100 text-sky-700 rounded-lg hover:bg-sky-200 transition-colors shadow-sm cursor-pointer" title="Edytuj">✏️</button>
                <button onClick={(e) => handleDelete(w.id, e)} className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-rose-100 text-rose-700 rounded-lg hover:bg-rose-200 transition-colors shadow-sm cursor-pointer" title="Usuń">🗑️</button>
              </div>
            )}
          </div>
        </div>

        <div className="h-48 w-full bg-slate-100 relative overflow-hidden">
          {w.grafika_url ? (
            <img src={w.grafika_url} alt={w.tytul} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" loading="lazy" />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-sky-100 to-amber-50 flex items-center justify-center text-4xl opacity-50">🎟️</div>
          )}

          <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur-md px-3 py-1.5 rounded-lg text-xs font-black text-sky-950 shadow-sm flex items-center gap-1.5 z-10 border border-white/50">
            <span>📅</span> {formatTermin(w.data_od, w.data_do)}
          </div>
        </div>

        <div className="p-5 flex flex-col flex-grow">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h3 className="font-black text-lg text-sky-950 leading-tight line-clamp-2 flex items-center gap-2">
              <span>{w.tytul}</span>
              {unread && (
                <span className="relative flex h-3.5 w-3.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-rose-600 text-[9px] font-black text-white items-center justify-center shadow">
                    !
                  </span>
                </span>
              )}
            </h3>
          </div>

          <p className="text-sm text-slate-500 line-clamp-2 flex-grow">{w.opis || "Brak dodatkowego opisu."}</p>

          {/* LICZNIK: START SPRZEDAŻY ALBO KONIEC PULI + CENA JUTRO */}
          {activeCardCountdown && !isPast && (
            <div data-licznik-puli className="mt-3 bg-gradient-to-r from-amber-500/15 to-orange-500/15 border border-amber-300/80 px-3 py-1.5 rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-900 flex items-center gap-1">
                  <span>{stanCard.licznikTyp === "start" ? "🚀" : "⏳"}</span> {stanCard.licznikTyp === "start" ? "Sprzedaż startuje za:" : "Koniec puli za:"}
                </span>
                <span className="text-[11px] font-black text-amber-950 tabular-nums">
                  {activeCardCountdown}
                </span>
              </div>
              {stanCard.jutro && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-900 flex items-center gap-1">
                    <span>📈</span> Jutro cena:
                  </span>
                  <span className="text-[11px] font-black text-amber-950 tabular-nums">
                    {stanCard.jutro}{stanCard.jutroBezZmian ? " (bez zmian)" : ""}
                  </span>
                </div>
              )}
            </div>
          )}
          
          {/* PROGI CENOWE I PASEK DOSTĘPNOŚCI NA KAFELKU WYDARZENIA */}
          {sortedCardProgi.length > 0 && !isPast && (
            <div className="mt-2.5 space-y-1.5">
              {sortedCardProgi.map((prog, idx) => {
                const unavailable = isProgUnavailable(prog, dzisiajStr);
                const isCurrent = !unavailable && stanCard.etap === "trwa" && activeCardProg === prog;
                const stats = getProgAvailabilityStats(prog);

                return (
                  <div
                    key={prog.id || idx}
                    className={`py-1.5 px-2.5 rounded-xl text-[11px] font-bold border space-y-1 ${
                      unavailable
                        ? "bg-slate-50 border-slate-200/80 text-slate-400 line-through opacity-75"
                        : isCurrent
                          ? "bg-amber-50 border-amber-200/90 text-amber-950"
                          : "bg-sky-50/70 border-sky-100 text-sky-900"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        🏷️ {formatProgZakres(prog)} ({stats.remaining}{stats.total > stats.remaining ? `/${stats.total}` : ""} {slowoMiejsc(stats.total > stats.remaining ? stats.total : stats.remaining)})
                      </span>
                      <span className="font-black shrink-0">
                        {isCurrent && cenyDnia[Number(w.id)]?.dzis?.etap === "trwa" ? `dziś ${stanCard.cena}` : prog.cena}
                      </span>
                    </div>

                    {!unavailable && stats.total > 0 && (
                      <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            stats.remaining <= 2
                              ? "bg-rose-500"
                              : isCurrent
                                ? "bg-amber-500"
                                : "bg-sky-500"
                          }`}
                          style={{ width: `${stats.percent}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* BADGE BONUSU ZA OPŁACENIE CAŁOŚCI */}
          {cardBonusStatus === "active" && (
            <div className="mt-2.5 py-1.5 px-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] font-bold text-emerald-900 flex items-center gap-1.5">
              <span className="shrink-0">🎁</span>
              <span className="truncate">
                Bonus za całość: <strong className="font-black">{w.bonus_calosc_opis}</strong>
              </span>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-1.5 items-center">
            {uczestnicyCount > 0 && (
              <div className="py-1 px-2.5 bg-sky-50 rounded-lg text-[11px] font-bold text-sky-800 flex items-center gap-1.5">
                <span>👥</span>
                <span>Zapisanych: <strong className="font-black">{uczestnicyCount}</strong></span>
              </div>
            )}

            {w.pokaz_koszulki && koszulkiCount > 0 && isAdmin && (
              <div className="py-1 px-2.5 bg-indigo-50 rounded-lg text-[11px] font-bold text-indigo-900 flex items-center gap-1.5">
                <span>👕</span>
                <span>Koszulki: <strong>{koszulkiCount} szt.</strong></span>
              </div>
            )}

            {isAdmin && (oplaconeZadatekCount > 0 || oplaconeCaloscCount > 0) && (
              <div className="py-1 px-2.5 bg-emerald-50 rounded-lg text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
                <span>💰</span>
                <span>Wpłaty: <strong>{oplaconeCaloscCount} pełne</strong> {oplaconeZadatekCount > 0 && `• ${oplaconeZadatekCount} zadatek`}</span>
              </div>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-sky-50 flex items-center justify-between relative">
            <div className="flex flex-col">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                {!isPast && stanCard.etap === "przed" ? "Cena na start" : activeCardProg && !isPast ? "Aktualna cena" : "Cena wydarzenia"}
              </span>
              {activeDiscountDetails && eventPriceDetails?.discountAmount && eventPriceDetails.discountAmount > 0 && !isAdmin && !isPast ? (
                <div className="flex flex-col mt-0.5">
                  <span className="line-through text-slate-400 text-[10px] font-medium leading-none">{eventPriceDetails.originalPrice}</span>
                  <span className="font-black text-emerald-600 text-base leading-tight">{eventPriceDetails.finalPriceStr}</span>
                </div>
              ) : (
                <span className="font-black text-sky-900 text-base">{effectiveCardPrice || "Darmowe"}</span>
              )}
            </div>

            {w.zadatek && (
              <div className="flex flex-col items-end">
                <span className="text-[10px] font-bold text-amber-600 uppercase tracking-wider leading-tight">
                  Zadatek
                </span>
                {w.zadatek_do && (
                  <span className="text-[9px] font-semibold text-amber-500/90 leading-tight">
                    (do {formatDatePL(w.zadatek_do)})
                  </span>
                )}
                <span className="font-black text-amber-700 text-sm mt-0.5">{w.zadatek}</span>
              </div>
            )}

            {!isPast && !w.zadatek && (
              <div className="w-10 h-10 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center group-hover:bg-amber-500 group-hover:text-slate-900 transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" /></svg>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  if (isLoading) {
    return <div className="flex justify-center items-center h-64 text-sky-900 font-bold">Ładowanie wydarzeń...</div>;
  }

  const selectedIsClosed = selectedEvent ? isZapisyZamkniete(selectedEvent) : false;
  const koszulkiExpired = selectedEvent ? isKoszulkiZamkniete(selectedEvent) : false;
  const enrolledInSelected = isUserZapisany(selectedEvent);
  const mojWpisSelected = mojWpis(selectedEvent);
  const mojaRezerwacja = czyRezerwacja(mojWpisSelected) ? mojWpisSelected : null;
  // umowa obozu (krok B): moja podpisana umowa przy tym zapisie
  const mojaUmowaObozu = mojWpisSelected?.rowId
    ? umowyObozu.find(m => Number(m.uczestnik_id) === Number(mojWpisSelected.rowId) && m.status === "podpisana") || null
    : null;
  const pobierzUmoweObozu = async (id: number) => {
    try {
      // pełny wiersz (treść i dane podpisu) – pobierany dopiero do PDF
      const { data, error } = await supabase.from("wydarzenia_umowy").select("*").eq("id", id).single();
      if (error || !data) throw new Error(error?.message || "Nie znaleziono umowy.");
      const { nazwa, blob } = await pdfUmowyObozu(data as UmowaObozu);
      zapiszPlik(nazwa, blob);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Nie udało się przygotować PDF.");
    }
  };
  const pobierzAneksObozu = async (id: number) => {
    try {
      // pełny wiersz aneksu (treść i dane podpisu) – pobierany dopiero do PDF
      const { data, error } = await supabase.from("wydarzenia_aneksy").select("*").eq("id", id).single();
      if (error || !data) throw new Error(error?.message || "Nie znaleziono aneksu.");
      const { nazwa, blob } = await pdfAneksuObozu(data as AneksObozu);
      zapiszPlik(nazwa, blob);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Nie udało się przygotować PDF.");
    }
  };
  // aneksy do mojej umowy obozu: czekający na podpis i podpisane
  const mojeAneksyObozu = mojaUmowaObozu ? aneksyObozu.filter(a => Number(a.umowa_id) === Number(mojaUmowaObozu.id)) : [];
  const mojAneksDoPodpisu = mojeAneksyObozu.find(a => a.status === "do_podpisu") || null;
  const mojeAneksyPodpisane = mojeAneksyObozu.filter(a => a.status === "podpisany");
  const renderMojAneks = () => {
    if (!selectedEvent || !mojaUmowaObozu) return null;
    return (
      <>
        {mojAneksDoPodpisu && (
          <div data-aneks-obozu-podpisz className="bg-rose-50 border border-rose-300 p-3 rounded-xl text-xs font-bold text-rose-950 space-y-2">
            <div>❗ Znamy dokładny termin: {terminAneksuPL(mojAneksDoPodpisu)}. Podpisz Aneks nr {mojAneksDoPodpisu.numer} do umowy.
              {mojAneksDoPodpisu.termin_doplaty ? ` Dopłata reszty do ${formatDatePL(mojAneksDoPodpisu.termin_doplaty)}.` : ""}</div>
            <button type="button"
              onClick={() => setOknoAneksu({ id: mojAneksDoPodpisu.id, tytul: selectedEvent.tytul })}
              className="w-full sm:w-auto px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black">
              ✍️ Podpisz aneks nr {mojAneksDoPodpisu.numer}
            </button>
          </div>
        )}
        {mojeAneksyPodpisane.map(a => (
          <div key={a.id} data-aneks-obozu-moj className="bg-violet-50 border border-violet-200 p-3 rounded-xl text-xs font-bold text-violet-950 flex flex-wrap items-center justify-between gap-2">
            <span>📝 Aneks nr {a.numer} podpisany ✓ – termin {terminAneksuPL(a)}</span>
            <button type="button" onClick={() => pobierzAneksObozu(a.id)}
              className="px-2.5 py-1 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-[11px] font-black">Pobierz PDF</button>
          </div>
        ))}
      </>
    );
  };
  const minutyRezerwacji = mojaRezerwacja?.rezerwacja_do
    ? Math.max(0, Math.ceil((new Date(mojaRezerwacja.rezerwacja_do).getTime() - nowTimestamp) / 60000))
    : null;
  const selectedPast = selectedEvent ? (selectedEvent.data_do || selectedEvent.data_od) < dzisiajStr : false;
  const mapsLink = selectedEvent ? getGoogleMapsLink(selectedEvent?.google_maps_url, selectedEvent?.zbiorka) : null;
  // link do grupy WhatsApp – tylko adres internetowy (http/https)
  const whatsappLink = selectedEvent?.whatsapp_url && /^https?:\/\//i.test(selectedEvent.whatsapp_url.trim())
    ? selectedEvent.whatsapp_url.trim() : null;
  
  const sortedSelectedProgi = selectedEvent ? getSortedProgi(selectedEvent.progi_cenowe) : [];
  const stanSelected = selectedEvent ? stanCenyWydarzenia(selectedEvent, sortedSelectedProgi) : null;
  const activeSelectedProg = stanSelected?.prog ?? null;
  const activeSelectedCountdown = stanSelected?.licznik ?? null;
  const effectiveSelectedCena = stanSelected?.cena ?? "";
  const priceDetails = selectedEvent ? calculateDiscountedPrice(effectiveSelectedCena) : null;
  // kwoty do zapisu online (ostateczne liczy baza przy rezerwacji)
  const cenaDoZapisu = priceDetails ? parsePrice(priceDetails.finalPriceStr) : 0;
  const zadatekDoZapisu = selectedEvent ? parsePrice(selectedEvent.zadatek) : 0;
  // osoby, za które płacę (dodatkowe osoby zapisane przeze mnie), i kwoty za całą grupę (jak liczy baza)
  const mojeOsoby = !isAdmin ? (selectedEvent?.uczestnicy || []).filter(u => u.platnik_ja) : [];
  // po terminie zadatku (K3): panel zostaje dla osób już zapisanych – dopłata reszty, umowa, aneks; nowych zapisów brak
  const pokazZapisOnline = !!selectedEvent && !isAdmin && !!currentUserId && !selectedPast
    && (!selectedIsClosed || !!mojWpisSelected || mojeOsoby.length > 0);
  const mojeOsobyCzekaja = mojeOsoby.filter(u => czyRezerwacja(u));
  const grupaZapisu = mojWpisSelected ? [mojWpisSelected, ...mojeOsoby] : mojeOsoby;
  const zadatekGrupy = kwotaGrupy(grupaZapisu, "zadatek");
  const caloscGrupy = kwotaGrupy(grupaZapisu, "calosc");
  // kafelek „Reszta”: u osoby już zapisanej (z ceną) – ile zostało do zapłaty, a nie cena dnia minus zadatek
  const resztaMoja = !isAdmin && mojWpisSelected && mojWpisSelected.cena != null ? caloscGrupy : null;
  const gotowkaGrupy = Math.round(grupaZapisu.filter(u => czyRezerwacjaGotowka(u))
    .reduce((s, u) => s + (u.gotowka_kwota ?? u.cena ?? 0), 0) * 100) / 100;
  // dopisywanie osób: sprzedaż trwa (albo wydarzenie bez pul) i nie ma rezerwacji w toku
  const moznaDopisacOsoby = pokazZapisOnline && !selectedIsClosed && stanSelected?.etap !== "przed" && stanSelected?.etap !== "koniec";
  const cenaOsobyDodatkowej = parsePrice(effectiveSelectedCena);
  const szacunekZadatek = zadatekDoZapisu * (1 + osobyDodatkowe.length);
  const szacunekCalosc = cenaDoZapisu + cenaOsobyDodatkowej * osobyDodatkowe.length;
  // koszulka w bonusie za całość: cena na dziś i kwoty całości z wybranymi koszulkami
  const cenaKoszulkiDzis = !isAdmin ? cenaKoszulkiBonus(selectedEvent, dzisiajStr) : 0;
  const caloscGrupyZK = Math.round((caloscGrupy + doplataKoszulek(0)) * 100) / 100;
  const szacunekCaloscZK = Math.round((szacunekCalosc + doplataKoszulek(osobyDodatkowe.length)) * 100) / 100;
  const dopiszCaloscZK = Math.round((caloscGrupy + cenaOsobyDodatkowej * osobyDodatkowe.length + doplataKoszulek(osobyDodatkowe.length)) * 100) / 100;

  // Wybór koszulki w bonusie (tylko przy płatności całości): kto chce koszulkę, rozmiar i krój
  const renderKoszulkiWybor = () => {
    const lista = osobyDoKoszulki();
    if (cenaKoszulkiDzis <= 0 || lista.length === 0) return null;
    return (
      <div data-koszulka-bonus className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl space-y-2">
        <div className="text-[11px] font-black text-emerald-800 uppercase tracking-wider">
          🎁 Koszulka w bonusie – {formatCenaZl(cenaKoszulkiDzis)} za sztukę
        </div>
        <p className="text-[11px] text-emerald-900/80 font-medium">
          Tylko przy płatności całości. Zaznacz, kto chce koszulkę, i wybierz rozmiar – cena doliczy się do kwoty (przy zadatku koszulka nie jest doliczana).
        </p>
        {lista.map(o => {
          const w = wyborKoszulkiOsoby(o);
          return (
            <div key={o.klucz} data-koszulka-osoba={o.klucz} className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-800 min-w-0 flex-1 cursor-pointer">
                <input type="checkbox" data-koszulka-chce checked={!!w} disabled={isProcessingAutopay}
                  onChange={(e) => { const chce = e.target.checked; setKoszulkiWybor(prev => ({ ...prev, [o.klucz]: chce ? (w || { rozmiar: "", typ: "" }) : null })); }}
                  className="w-4 h-4 accent-emerald-600 shrink-0" />
                <span className="break-words">{o.etykieta}</span>
              </label>
              {w && (
                <>
                  <select data-koszulka-rozmiar value={w.rozmiar} disabled={isProcessingAutopay}
                    onChange={(e) => { const v = e.target.value; setKoszulkiWybor(prev => ({ ...prev, [o.klucz]: { ...w, rozmiar: v } })); }}
                    className="border border-emerald-300 bg-white rounded-lg px-2 py-1.5 text-xs font-bold text-slate-800">
                    <option value="">Rozmiar</option>
                    {ROZMIARY_KOSZULEK.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                  <select data-koszulka-typ value={w.typ} disabled={isProcessingAutopay}
                    onChange={(e) => { const v = e.target.value; setKoszulkiWybor(prev => ({ ...prev, [o.klucz]: { ...w, typ: v } })); }}
                    className="border border-emerald-300 bg-white rounded-lg px-2 py-1.5 text-xs font-bold text-slate-800">
                    <option value="">Krój</option>
                    {KROJE_KOSZULEK.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // Formularz dodatkowych osób (imię i nazwisko każdej, najwyżej 10 naraz)
  const renderOsobyForm = () => (
    <div className="space-y-2">
      {osobyDodatkowe.map((o, i) => (
        <div key={i} data-osoba-dodatkowa className="flex gap-2 items-center">
          <input type="text" data-osoba-imie value={o.imie} maxLength={60} placeholder="Imię"
            onChange={(e) => { const v = e.target.value; setOsobyDodatkowe(prev => prev.map((x, j) => j === i ? { ...x, imie: v } : x)); }}
            className="flex-1 min-w-0 border border-slate-300 rounded-lg px-2.5 py-2 text-sm font-medium" />
          <input type="text" data-osoba-nazwisko value={o.nazwisko} maxLength={60} placeholder="Nazwisko"
            onChange={(e) => { const v = e.target.value; setOsobyDodatkowe(prev => prev.map((x, j) => j === i ? { ...x, nazwisko: v } : x)); }}
            className="flex-1 min-w-0 border border-slate-300 rounded-lg px-2.5 py-2 text-sm font-medium" />
          <button type="button" aria-label="Usuń osobę" title="Usuń osobę"
            onClick={() => {
              setOsobyDodatkowe(prev => prev.filter((_, j) => j !== i));
              setKoszulkiWybor(prev => {
                const nowy: Record<string, WyborKoszulki | null> = {};
                Object.entries(prev).forEach(([k, v]) => {
                  if (!k.startsWith("n:")) { nowy[k] = v; return; }
                  const j = Number(k.slice(2));
                  if (j < i) nowy[k] = v; else if (j > i) nowy[`n:${j - 1}`] = v;
                });
                return nowy;
              });
            }}
            className="shrink-0 w-8 h-8 rounded-lg border border-rose-200 text-rose-600 font-black hover:bg-rose-50">✕</button>
        </div>
      ))}
      {osobyDodatkowe.length < 10 && (
        <button type="button" data-dodaj-osobe disabled={isProcessingAutopay}
          onClick={() => setOsobyDodatkowe(prev => [...prev, { imie: "", nazwisko: "" }])}
          className="text-xs font-black text-sky-700 hover:text-sky-900 border border-sky-200 bg-sky-50 hover:bg-sky-100 rounded-lg px-3 py-1.5 disabled:opacity-60">
          + Dodaj osobę
        </button>
      )}
    </div>
  );

  // Umowy moich osób (krok C): link do podpisu, podpisane i wygasłe (zapis usunięty, rozliczenie pieniędzy)
  const linkiWybranego = linkiMoje && selectedEvent && linkiMoje.wydarzenieId === selectedEvent.id ? linkiMoje.lista : [];
  const linkiWygasle = linkiWybranego.filter(l => l.status === "wygasla");
  const wyslijLink = async (l: LinkUmowyObozu) => {
    if (!l.token) return;
    const url = linkUmowyObozu(l.token);
    const tekst = l.status === "podpisana" && l.aneks?.status === "do_podpisu"
      ? `Cześć! Znamy dokładny termin „${selectedEvent?.tytul || "wydarzenia"}”. Podpisz Aneks nr ${l.aneks.numer} do umowy: ${url}`
      : `Cześć! Zapisałem(-am) Cię na „${selectedEvent?.tytul || "wydarzenie"}”. Uzupełnij dane i podpisz umowę`
        + (l.wazny_do ? ` do ${formatTerminPL(l.wazny_do)}` : "") + ` – bez podpisu zapis wygaśnie: ${url}`;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title: "Umowa – Forma Marzeń", text: tekst });
        return;
      }
    } catch (err) {
      // zamknięte okno udostępniania – nic nie robimy
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
    // komputer bez udostępniania – kopiujemy link do wklejenia w SMS / WhatsApp
    kopiujLink(l);
  };
  const kopiujLink = async (l: LinkUmowyObozu) => {
    if (!l.token) return;
    const url = linkUmowyObozu(l.token);
    try {
      await navigator.clipboard.writeText(url);
      setSkopiowanyLink(l.umowa_id);
      setTimeout(() => setSkopiowanyLink(prev => (prev === l.umowa_id ? null : prev)), 2500);
    } catch {
      window.prompt("Skopiuj link do umowy:", url);
    }
  };
  const renderUmowaOsoby = (u: Uczestnik) => {
    const l = linkiWybranego.find(x => u.rowId != null && Number(x.uczestnik_id) === Number(u.rowId));
    if (!l) return null;
    if (l.status === "podpisana") {
      const umowaPodpisana = <div data-link-umowy="podpisana" className="text-[11px] font-bold text-emerald-700">📄 umowa podpisana{l.podpisano_at ? ` ${formatTerminPL(l.podpisano_at)}` : ""}
        {l.aneks?.status === "podpisany" ? <span data-link-aneks="podpisany" className="text-violet-700"> · 📝 aneks nr {l.aneks.numer} podpisany</span> : null}</div>;
      if (l.aneks?.status !== "do_podpisu" || !l.token) return umowaPodpisana;
      // znamy dokładny termin – osoba podpisuje aneks tym samym linkiem
      return (
        <>
          {umowaPodpisana}
          <div data-link-aneks="do_podpisu" className="bg-rose-50 border border-rose-200 rounded-lg p-2 space-y-1.5">
            <div className="text-[11px] font-black text-rose-700">❗ czeka na podpis aneksu nr {l.aneks.numer} (dokładny termin)</div>
            <div className="text-[10.5px] font-medium text-rose-900 leading-snug">
              Wyślij tej osobie link – przeczyta aneks i go podpisze (za osobę niepełnoletnią podpisuje rodzic). Umowa i zapis zostają ważne.
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" data-link-wyslij onClick={() => wyslijLink(l)}
                className="px-2.5 py-1 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-[11px] font-black">📤 Wyślij link</button>
              <button type="button" data-link-kopiuj data-link-url={linkUmowyObozu(l.token)} onClick={() => kopiujLink(l)}
                className="px-2.5 py-1 rounded-lg border border-sky-300 bg-white hover:bg-sky-50 text-sky-900 text-[11px] font-black">
                {skopiowanyLink === l.umowa_id ? "✅ Skopiowano" : "🔗 Kopiuj link"}
              </button>
            </div>
          </div>
        </>
      );
    }
    if (l.status !== "do_podpisu" || !l.token) return null;
    return (
      <div data-link-umowy="do_podpisu" className="bg-amber-50 border border-amber-200 rounded-lg p-2 space-y-1.5">
        <div className="text-[11px] font-black text-rose-700">
          ✍️ czeka na podpis umowy{l.wazny_do ? <> – do <span data-link-termin>{formatTerminPL(l.wazny_do)}</span></> : null}
        </div>
        <div className="text-[10.5px] font-medium text-amber-900 leading-snug">
          Wyślij tej osobie link – uzupełni dane i podpisze umowę (za osobę niepełnoletnią podpisuje rodzic). Bez podpisu w terminie zapis wygaśnie: zadatek wpłacony online przepada, gotówkę oddamy.
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" data-link-wyslij onClick={() => wyslijLink(l)}
            className="px-2.5 py-1 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-[11px] font-black">📤 Wyślij link</button>
          <button type="button" data-link-kopiuj data-link-url={linkUmowyObozu(l.token)} onClick={() => kopiujLink(l)}
            className="px-2.5 py-1 rounded-lg border border-sky-300 bg-white hover:bg-sky-50 text-sky-900 text-[11px] font-black">
            {skopiowanyLink === l.umowa_id ? "✅ Skopiowano" : "🔗 Kopiuj link"}
          </button>
        </div>
      </div>
    );
  };

  // Osoby zapisane przeze mnie (płacę za nie): cena i stan wpłaty
  const renderMojeOsoby = () => mojeOsoby.length > 0 || linkiWygasle.length > 0 ? (
    <div data-moje-osoby className="bg-slate-50 border border-slate-200 p-3 rounded-xl space-y-1.5">
      <div className="text-[11px] font-black text-slate-500 uppercase tracking-wider">Osoby zapisane przez Ciebie (płacisz za nie)</div>
      {mojeOsoby.map((u, i) => (
        <div key={u.rowId ?? i} className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800">
            <span className="min-w-0 break-words">{u.imie} {u.nazwisko}{u.koszulka_rozmiar ? <span className="text-emerald-700"> · 👕 {u.koszulka_rozmiar}{u.koszulka_typ ? ` ${u.koszulka_typ}` : ""}</span> : null}</span>
            <span className="shrink-0 text-slate-600">
              {u.cena != null ? `${formatCenaZl(u.cena)} · ` : ""}
              {czyRezerwacjaGotowka(u) ? "czeka na gotówkę" : czyRezerwacja(u) ? "rezerwacja" : u.status_platnosci === "calosc" ? "opłacone" : u.status_platnosci === "zadatek" ? "zadatek opłacony" : "nieopłacone"}
            </span>
          </div>
          {renderUmowaOsoby(u)}
        </div>
      ))}
      {linkiWygasle.map(l => (
        <div key={`w${l.umowa_id}`} data-link-umowy="wygasla" className="text-[11px] font-bold text-slate-700 bg-white border border-slate-200 rounded-lg p-2 leading-snug">
          ⌛ {nazwaOsobyUmowy(l.osoba)} – umowa niepodpisana w terminie, zapis wygasł.
          {Number(l.przepadlo) > 0 ? <> Zadatek wpłacony online przepadł: <strong>{formatCenaZl(Number(l.przepadlo))}</strong>.</> : null}
          {Number(l.do_zwrotu) > 0
            ? (l.zwrot_at
              ? <> Zwrócono <strong>{formatCenaZl(Number(l.do_zwrotu))}</strong> ({formatTerminPL(l.zwrot_at)}).</>
              : <> Do zwrotu: <strong data-link-do-zwrotu>{formatCenaZl(Number(l.do_zwrotu))}</strong> – odbierzesz w klubie.</>)
            : null}
        </div>
      ))}
    </div>
  ) : null;
  const selectedBonusStatus = getBonusCaloscStatus(selectedEvent, dzisiajStr);
  // koszulki w bonusie za całość: wszystkie (administrator) i moje oraz moich osób (klubowicz)
  const koszulkiBonusWszystkie = isAdmin ? (selectedEvent?.uczestnicy || []).filter(u => !!u.koszulka_rozmiar) : [];
  const mojeKoszulkiBonus = !isAdmin
    ? [mojWpisSelected, ...mojeOsoby].filter((u): u is Uczestnik => !!u && !!u.koszulka_rozmiar)
    : [];
  const pokazModulKoszulek = !!selectedEvent && (!!selectedEvent.pokaz_koszulki || Number(selectedEvent.koszulka_bonus_cena) > 0
    || koszulkiBonusWszystkie.length > 0 || mojeKoszulkiBonus.length > 0);

  const hasAnyParticipantModule = selectedEvent && (
    (selectedEvent.pokaz_whatsapp && whatsappLink) ||
    (selectedEvent.pokaz_zbiorka && (selectedEvent.zbiorka || mapsLink)) ||
    (selectedEvent.pokaz_ekwipunek && selectedEvent.ekwipunek) ||
    (selectedEvent.pokaz_opis_strefy && selectedEvent.strefa_opis) ||
    (selectedEvent.pokaz_plan_grafika && selectedEvent.plan_grafiki && selectedEvent.plan_grafiki.length > 0)
  );

  return (
    <div className="max-w-6xl mx-auto space-y-12 animate-in fade-in duration-500 pb-12 w-full px-2 sm:px-4">
      
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-sky-200 pb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-black text-sky-950 uppercase tracking-tight flex items-center gap-3">
            <span className="p-2 bg-amber-500 rounded-xl shadow-sm text-slate-900">🎯</span>
            <span>Wydarzenia Klubowe</span>
            {(hasUnreadEvents || aneksCzeka) && !isAdmin && (
              <span className="relative flex h-5 w-5 ml-1">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-5 w-5 bg-rose-600 text-xs font-black text-white items-center justify-center shadow">
                  !
                </span>
              </span>
            )}
          </h1>
          <p className="text-slate-500 text-sm mt-2 font-medium max-w-2xl">
            Sprawdź co planujemy w najbliższym czasie. Zapisz się na warsztaty, obozy lub wspólne treningi!
          </p>
        </div>
        
        <div className="flex items-center gap-2 flex-wrap">
          {hasUnreadEvents && (
            <button
              onClick={handleMarkAllEventsAsSeen}
              className="bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 px-4 py-2.5 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
              title="Oznacz wszystkie wydarzenia jako przeczytane"
            >
              <span>✓</span> Oznacz wszystkie jako przeczytane
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              data-wzory-umow-otworz
              onClick={() => setPokazWzoryUmow(true)}
              className="bg-white hover:bg-sky-50 text-sky-900 border border-sky-300 px-4 py-2.5 rounded-xl text-xs font-black transition-colors shadow-sm flex items-center gap-2 cursor-pointer shrink-0"
            >
              <span>📄</span> WZORY UMÓW
            </button>
          )}

          {isAdmin && (
            <button 
              onClick={handleOpenAdd}
              className="bg-sky-900 hover:bg-sky-950 text-white px-4 py-2.5 rounded-xl text-xs font-black transition-colors shadow-sm flex items-center gap-2 cursor-pointer shrink-0"
            >
              <span>+</span> DODAJ WYDARZENIE
            </button>
          )}
        </div>
      </div>

      {activeDiscountDetails && !isAdmin && (
        <div className="bg-gradient-to-r from-emerald-500 to-teal-500 rounded-2xl p-4 sm:p-5 shadow-lg border border-emerald-400 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="flex items-start sm:items-center gap-3">
            <span className="text-3xl sm:text-4xl drop-shadow-md">🎁</span>
            <div>
              <h3 className="font-black text-sm sm:text-base uppercase tracking-wider drop-shadow-sm">
                Twój {activeDiscountDetails.type === 'jednorazowy' ? 'jednorazowy ' : 'stały '}rabat klubowicza
              </h3>
              <p className="text-emerald-50 text-xs sm:text-sm font-medium mt-0.5">
                Automatycznie obniżamy ceny wydarzeń o <strong className="font-black text-white bg-emerald-600/50 px-2 py-0.5 rounded-lg ml-1 border border-emerald-400/50">{formatDiscountAmount(activeDiscountDetails.amount || 0, activeDiscountDetails.unit || 'PLN')}</strong>
                {activeDiscountDetails.expiration && (
                  <span className="ml-1 opacity-90">(ważny do {formatDatePL(activeDiscountDetails.expiration)})</span>
                )}
              </p>
            </div>
          </div>
        </div>
      )}

      {wydarzenia.length === 0 && (
        <div className="text-center py-20 bg-white rounded-3xl border border-sky-100 border-dashed">
          <div className="text-5xl mb-4">🏜️</div>
          <h3 className="text-lg font-black text-sky-950 mb-1">Brak wydarzeń w kalendarzu</h3>
          <p className="text-slate-500 text-sm">Na ten moment nie zaplanowaliśmy żadnych atrakcji. Wróć tu wkrótce!</p>
        </div>
      )}

      {wkrotce.length > 0 && (
        <div className="space-y-6">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-black text-sky-950 uppercase tracking-tight">⏳ Wkrótce</h2>
            <div className="h-px bg-sky-200 flex-grow"></div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {wkrotce.map(w => <EventCard key={`${w.id}-${readVersion}`} w={w} />)}
          </div>
        </div>
      )}

      {planowane.length > 0 && (
        <div className="space-y-6">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-black text-sky-950 uppercase tracking-tight">📅 Planowane</h2>
            <div className="h-px bg-sky-200 flex-grow"></div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {planowane.map(w => <EventCard key={`${w.id}-${readVersion}`} w={w} />)}
          </div>
        </div>
      )}

      {przeszle.length > 0 && (
        <div className="space-y-6 opacity-90">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-black text-slate-400 uppercase tracking-tight">🕰️ Przeszłe wydarzenia</h2>
            <div className="h-px bg-slate-200 flex-grow"></div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {przeszle.map(w => <EventCard key={`${w.id}-${readVersion}`} w={w} isPast={true} />)}
          </div>
        </div>
      )}

      {/* MODAL PODGLĄDU KLUBOWICZA / UCZESTNIKA */}
      {isViewModalOpen && selectedEvent && (
        <div className="fixed inset-0 bg-slate-950/80 z-50 flex items-start justify-center p-2 sm:p-4 md:py-10 backdrop-blur-md overflow-y-auto">
          <div className="bg-slate-50 rounded-2xl sm:rounded-[2rem] max-w-3xl w-full shadow-2xl relative overflow-hidden animate-in zoom-in-95 duration-300 my-auto">
            
            <button 
              onClick={zamknijPodgladWydarzenia}
              data-zamknij-wydarzenie
              aria-label="Zamknij"
              title="Zamknij"
              className="absolute top-4 right-4 z-20 bg-white hover:bg-slate-100 text-slate-900 w-10 h-10 rounded-full flex items-center justify-center transition-colors shadow-lg cursor-pointer font-black text-lg"
            >✕</button>
            
            {/* Plakat główny */}
            <div className="w-full bg-slate-900 relative flex justify-center items-center overflow-hidden group min-h-[220px] max-h-[60vh]">
              {selectedEvent?.grafika_url ? (
                <>
                  <div 
                    className="absolute inset-0 opacity-40 blur-2xl bg-cover bg-center scale-110" 
                    style={{ backgroundImage: `url(${selectedEvent.grafika_url})` }}
                  ></div>
                  <img 
                    src={selectedEvent.grafika_url} 
                    alt="Plakat wydarzenia" 
                    onClick={() => setPreviewImage(selectedEvent.grafika_url!)}
                    className="relative z-10 w-full h-full object-contain max-h-[60vh] drop-shadow-2xl cursor-zoom-in hover:scale-[1.02] transition-transform duration-300" 
                    title="Kliknij, aby powiększyć plakat"
                  />
                  <div className="absolute bottom-3 right-3 z-20 bg-black/60 backdrop-blur-sm text-white text-[11px] font-bold px-3 py-1 rounded-lg pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity">
                    🔍 Kliknij, aby powiększyć
                  </div>
                </>
              ) : (
                <div className="w-full h-full min-h-[220px] bg-gradient-to-br from-sky-900 to-slate-800 flex flex-col items-center justify-center text-sky-100 p-6">
                  <span className="text-6xl mb-3 drop-shadow-lg">🎉</span>
                  <span className="font-black text-lg tracking-widest uppercase opacity-50">Brak plakatu</span>
                </div>
              )}
            </div>

            {/* Treść */}
            <div className="p-4 sm:p-8 md:p-10 space-y-6 sm:space-y-8">
              
              <div className="text-center">
                {selectedIsClosed && (
                  <div className="inline-block bg-rose-100 text-rose-800 border border-rose-200 px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-wider mb-3">
                    🔒 Zapisy zostały zakończone
                  </div>
                )}
                {activeDiscountDetails && priceDetails?.discountAmount && priceDetails.discountAmount > 0 && !isAdmin && (
                  <div className="inline-block bg-emerald-100 text-emerald-800 border border-emerald-300 px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-wider mb-3 ml-2 shadow-sm animate-pulse">
                    🎁 Posiadasz aktywny rabat: {priceDetails.discountText}
                  </div>
                )}
                <h2 className="text-2xl sm:text-4xl font-black text-sky-950 leading-tight uppercase tracking-tighter break-words">{selectedEvent?.tytul}</h2>
                <div className="w-16 h-1.5 bg-amber-500 mx-auto mt-4 rounded-full"></div>
                {isAdmin && selectedPast && selectedEvent && (
                  <div data-podglad-przeszle className="mt-4 flex flex-col sm:flex-row items-center justify-center gap-2">
                    <span className="text-xs font-black text-slate-500 uppercase tracking-wider">🕰️ Wydarzenie zakończone</span>
                    <button type="button" data-podglad-kopiuj
                      onClick={(e) => { zamknijPodgladWydarzenia(); handleOpenCopy(selectedEvent, e); }}
                      className="bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer">
                      📋 Kopiuj do nowego wydarzenia
                    </button>
                  </div>
                )}
              </div>

              {/* Kafelki z informacjami */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                <div className="flex flex-col items-center justify-between text-center min-h-[105px] bg-white p-3.5 rounded-2xl shadow-sm border border-sky-100">
                  <span className="text-2xl">📅</span>
                  <div className="w-full">
                    <div className="text-[10px] font-bold text-sky-500 uppercase tracking-widest leading-tight">Termin</div>
                    <div className="h-3.5"></div>
                    <div className="font-black text-sky-950 text-xs sm:text-sm mt-0.5">{formatTermin(selectedEvent?.data_od || "", selectedEvent?.data_do || "")}</div>
                  </div>
                </div>

                <div className="flex flex-col items-center justify-between text-center min-h-[105px] bg-white p-3.5 rounded-2xl shadow-sm border border-amber-100 relative overflow-hidden">
                  <span className="text-2xl z-10 relative">💳</span>
                  {activeDiscountDetails && priceDetails?.discountAmount && priceDetails.discountAmount > 0 && !isAdmin && (
                     <div className="absolute top-0 right-0 bg-emerald-500 text-white text-[9px] font-black px-2 py-0.5 rounded-bl-lg z-10 shadow-sm">
                       -{priceDetails.discountText}
                     </div>
                  )}
                  <div className="w-full z-10 relative">
                    <div className="text-[10px] font-bold text-amber-500 uppercase tracking-widest leading-tight">
                      {stanSelected?.etap === "przed" ? "Cena na start" : activeSelectedProg ? "Aktualna cena" : "Cena całkowita"}
                    </div>
                    {activeSelectedProg ? (
                      <div className="text-[9px] font-semibold text-amber-600 mt-0.5 leading-tight">
                        ({formatProgZakres(activeSelectedProg)})
                      </div>
                    ) : (
                      <div className="h-3.5"></div>
                    )}
                    <div className="font-black text-amber-950 text-xs sm:text-sm mt-0.5 flex flex-col items-center">
                       {activeDiscountDetails && priceDetails?.discountAmount && priceDetails.discountAmount > 0 && !isAdmin ? (
                         <>
                           <span className="line-through text-slate-400 text-[10px] font-medium leading-none">{priceDetails.originalPrice}</span>
                           <span className="text-emerald-600 text-base">{priceDetails.finalPriceStr}</span>
                         </>
                       ) : (
                         <span>{effectiveSelectedCena || "Darmowe"}</span>
                       )}
                    </div>
                  </div>
                  {activeDiscountDetails && priceDetails?.discountAmount && priceDetails.discountAmount > 0 && !isAdmin && (
                    <div className="absolute inset-0 bg-emerald-50/50 pointer-events-none"></div>
                  )}
                </div>
                
                {selectedEvent?.zadatek ? (
                  <div className="flex flex-col items-center justify-between text-center min-h-[105px] bg-white p-3.5 rounded-2xl shadow-sm border border-orange-100">
                    <span className="text-2xl">🟡</span>
                    <div className="w-full">
                      <div className="text-[10px] font-bold text-orange-500 uppercase tracking-widest leading-tight">Zadatek</div>
                      {selectedEvent.zadatek_do ? (
                        <div className="text-[9px] font-semibold text-orange-400 mt-0.5 leading-tight">
                          (do {formatDatePL(selectedEvent.zadatek_do)})
                        </div>
                      ) : (
                        <div className="h-3.5"></div>
                      )}
                      <div className="font-black text-orange-950 text-xs sm:text-sm mt-0.5">{selectedEvent.zadatek}</div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-between text-center min-h-[105px] bg-white p-3.5 rounded-2xl shadow-sm border border-emerald-100">
                    <span className="text-2xl">✅</span>
                    <div className="w-full">
                      <div className="text-[10px] font-bold text-emerald-500 uppercase tracking-widest leading-tight">Rezerwacja</div>
                      <div className="h-3.5"></div>
                      <div className="font-black text-emerald-950 text-xs sm:text-sm mt-0.5">Brak zadatku</div>
                    </div>
                  </div>
                )}

                {/* Pole Dopłaty Reszty Kwoty */}
                <div className="flex flex-col items-center justify-between text-center min-h-[105px] bg-white p-3.5 rounded-2xl shadow-sm border border-indigo-100">
                  <span className="text-2xl">🟢</span>
                  <div className="w-full">
                    <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest leading-tight">{resztaMoja != null ? "Twoja reszta" : "Reszta kwoty"}</div>
                    {selectedEvent?.reszta_do ? (
                      <div className="text-[9px] font-semibold text-indigo-400 mt-0.5 leading-tight">
                        (do {formatDatePL(selectedEvent.reszta_do)})
                      </div>
                    ) : (
                      <div className="h-3.5"></div>
                    )}
                    <div data-reszta-kafelek className="font-black text-indigo-950 text-xs sm:text-sm mt-0.5">
                       {resztaMoja != null ? (
                         // osoba zapisana: jej cena z dnia zapisu minus wpłaty (także za osoby, które zapisała)
                         resztaMoja > 0 ? kwotaPLN(resztaMoja) : "Opłacone ✓"
                       ) : activeDiscountDetails && priceDetails?.discountAmount && priceDetails.discountAmount > 0 && !isAdmin ? (
                         obliczReszteKwoty(priceDetails.finalPriceStr, selectedEvent?.zadatek)
                       ) : (
                         obliczReszteKwoty(effectiveSelectedCena, selectedEvent?.zadatek)
                       )}
                    </div>
                  </div>
                </div>
              </div>

              {/* BONUS ZA OPŁACENIE CAŁOŚCI Z GÓRY */}
              {(selectedBonusStatus === "active" || selectedBonusStatus === "upcoming" || (isAdmin && selectedBonusStatus === "expired")) && (
                <div
                  className={`p-5 sm:p-6 rounded-2xl sm:rounded-3xl border-2 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 ${
                    selectedBonusStatus === "active"
                      ? "bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border-emerald-300"
                      : selectedBonusStatus === "upcoming"
                        ? "bg-sky-50/70 border-sky-200"
                        : "bg-slate-100 border-slate-200 opacity-75"
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <span className="text-3xl shrink-0">🎁</span>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                            selectedBonusStatus === "active"
                              ? "bg-emerald-600 text-white"
                              : selectedBonusStatus === "upcoming"
                                ? "bg-sky-600 text-white"
                                : "bg-slate-400 text-white"
                          }`}
                        >
                          {selectedBonusStatus === "active"
                            ? "Aktywny bonus przy płatności całości"
                            : selectedBonusStatus === "upcoming"
                              ? "Wkrótce dostępny bonus"
                              : "Bonus wygasł (podgląd admina)"}
                        </span>

                        {formatBonusZakres(selectedEvent.bonus_calosc_od, selectedEvent.bonus_calosc_do) && (
                          <span className="text-xs font-bold text-emerald-900">
                            📅 Obowiązuje: {formatBonusZakres(selectedEvent.bonus_calosc_od, selectedEvent.bonus_calosc_do)}
                          </span>
                        )}
                      </div>

                      {selectedEvent.bonus_calosc_opis && selectedEvent.bonus_calosc_opis.trim() && (
                        <div className="text-sm sm:text-base font-black text-sky-950 leading-snug whitespace-pre-wrap">
                          {selectedEvent.bonus_calosc_opis}
                        </div>
                      )}
                      {Number(selectedEvent.koszulka_bonus_cena) > 0 && (
                        <div data-bonus-koszulka-cena className="text-sm font-black text-emerald-900">
                          👕 Koszulka wyjazdowa za {formatCenaZl(Number(selectedEvent.koszulka_bonus_cena))}
                          {parsePrice(selectedEvent.koszulki_cena) > Number(selectedEvent.koszulka_bonus_cena) ? <span className="font-bold text-slate-500"> zamiast <s>{formatCenaZl(parsePrice(selectedEvent.koszulki_cena))}</s></span> : null}
                          <span className="block text-xs font-medium text-emerald-900/80">Do wyboru przy płatności całości – zaznaczasz, kto chce koszulkę, i od razu wybierasz rozmiar. Cena doliczy się do kwoty za wyjazd.</span>
                        </div>
                      )}

                      <p className="text-xs text-slate-600 font-medium">
                        Opłać pełną kwotę za wydarzenie we wskazanym terminie, aby odebrać powyższy benefit.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* PROGI CENOWE / SYSTEM ZACHĘCAJĄCY + LICZNIK + PASEK DOSTĘPNOŚCI */}
              {sortedSelectedProgi.length > 0 && (
                <div className="bg-white p-5 sm:p-8 rounded-2xl sm:rounded-3xl shadow-sm border border-amber-200 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-100 pb-3">
                    <h3 className="font-black text-xs sm:text-sm text-sky-950 uppercase tracking-widest flex items-center gap-2">
                      <span className="text-lg">🏷️</span> Pule cenowe i dostępność miejsc
                    </h3>

                    {activeSelectedCountdown ? (
                      <div data-licznik-puli className="flex flex-col items-start sm:items-end gap-1 self-start sm:self-auto">
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider px-3 py-1 rounded-full bg-amber-500 text-slate-950 shadow-2xs">
                          <span>{stanSelected?.licznikTyp === "start" ? "🚀" : "⏳"}</span>
                          <span>{stanSelected?.licznikTyp === "start" ? "Sprzedaż startuje za" : "Koniec aktualnej puli za"}: {activeSelectedCountdown}</span>
                        </div>
                        {stanSelected?.jutro && (
                          <div className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider px-3 py-1 rounded-full bg-amber-100 text-amber-950 border border-amber-300">
                            <span>📈</span>
                            <span>Jutro cena: {stanSelected.jutro}{stanSelected.jutroBezZmian ? " (bez zmian)" : ""}</span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 self-start sm:self-auto">
                        Oferta terminowa
                      </span>
                    )}
                  </div>

                  <div className="space-y-3">
                    {sortedSelectedProgi.map((prog, idx) => {
                      const isExpired = Boolean(prog.data_do && prog.data_do < dzisiajStr);
                      const isSoldOut = Number(prog.liczba_miejsc) <= 0;
                      const unavailable = isExpired || isSoldOut;
                      const isCurrent = !unavailable && stanSelected?.etap === "trwa" && activeSelectedProg === prog;
                      // w bieżącej puli – cena dnia (rośnie codziennie), w pozostałych – cena puli
                      const cenaWiersza = isCurrent && selectedEvent && cenyDnia[Number(selectedEvent.id)]?.dzis?.etap === "trwa" ? effectiveSelectedCena : prog.cena;
                      const progDiscounted = !unavailable ? calculateDiscountedPrice(cenaWiersza) : null;
                      const stats = getProgAvailabilityStats(prog);

                      return (
                        <div
                          key={prog.id || idx}
                          className={`p-3.5 sm:p-4 rounded-2xl border space-y-2.5 transition-all ${
                            unavailable
                              ? "bg-slate-50 border-slate-200/80 opacity-65"
                              : isCurrent
                                ? "bg-amber-50/80 border-amber-300 shadow-xs"
                                : "bg-sky-50/40 border-sky-100"
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
                              <span
                                className={`text-xs sm:text-sm font-black ${
                                  unavailable ? "line-through text-slate-400" : "text-sky-950"
                                }`}
                              >
                                {formatProgZakres(prog)}
                              </span>
                              <span
                                className={`text-xs font-bold ${
                                  unavailable ? "line-through text-slate-400" : "text-slate-600"
                                }`}
                              >
                                • Dostępne miejsca: <strong className={unavailable ? "font-bold" : "text-sky-950"}>{stats.remaining}</strong>
                                {stats.total > stats.remaining && !unavailable && (
                                  <span className="text-slate-400"> z {stats.total}</span>
                                )}
                              </span>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3">
                              {unavailable ? (
                                <>
                                  <span className="line-through font-black text-slate-400 text-sm sm:text-base">
                                    {prog.cena}
                                  </span>
                                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-200 text-slate-600">
                                    {isSoldOut ? "Brak miejsc" : "Termin minął"}
                                  </span>
                                </>
                              ) : (
                                <>
                                  {activeDiscountDetails && progDiscounted?.discountAmount && progDiscounted.discountAmount > 0 && !isAdmin ? (
                                    <div className="flex items-baseline gap-1.5">
                                      <span className="line-through text-slate-400 text-xs font-bold">{cenaWiersza}</span>
                                      <span className="font-black text-emerald-600 text-sm sm:text-base">{progDiscounted.finalPriceStr}</span>
                                    </div>
                                  ) : (
                                    <span className="font-black text-sky-950 text-sm sm:text-base">
                                      {cenaWiersza !== prog.cena ? `dziś ${cenaWiersza}` : prog.cena}
                                    </span>
                                  )}
                                  {isCurrent ? (
                                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                                      Aktualna pula
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-sky-100 text-sky-800">
                                      Kolejny próg
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          </div>

                          {/* PASEK DOSTĘPNOŚCI MIEJSC */}
                          {!unavailable && stats.total > 0 && (
                            <div className="space-y-1">
                              <div className="w-full h-2 bg-slate-200/80 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${
                                    stats.remaining <= 2
                                      ? "bg-rose-500"
                                      : isCurrent
                                        ? "bg-amber-500"
                                        : "bg-sky-500"
                                  }`}
                                  style={{ width: `${stats.percent}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[10px] font-bold text-slate-500">
                                <span>
                                  {stats.remaining <= 2
                                    ? `🔥 Ostatnie ${stats.remaining === 1 ? "1 miejsce" : `${stats.remaining} miejsca`} w tej puli!`
                                    : `Pozostało ${stats.remaining} z ${stats.total} miejsc`}
                                </span>
                                <span>{stats.percent}% wolnych</span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="bg-amber-50/70 border border-amber-200/80 p-3.5 rounded-xl text-xs text-amber-950 font-bold flex items-start gap-2.5">
                    <span className="text-base leading-none shrink-0">ℹ️</span>
                    <span>
                      O zapisie na wydarzenie oraz przypisaniu do danej puli cenowej decyduje kolejność wpłaty zadatku.
                    </span>
                  </div>
                </div>
              )}

              {/* Opis ogólny */}
              <div className="bg-white p-5 sm:p-8 rounded-2xl sm:rounded-3xl shadow-sm border border-slate-200">
                <h3 className="font-black text-xs sm:text-sm text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                  <span className="text-lg">📝</span> Informacje ogólne
                </h3>
                {activeDiscountDetails && activeDiscountDetails.type === "jednorazowy" && !isAdmin && (
                  <div className="mb-4 bg-amber-50 border border-amber-200 p-4 rounded-xl text-amber-900 text-xs sm:text-sm font-bold shadow-sm">
                    ⚠️ Posiadasz jednorazowy rabat na wydarzenia. Zostanie on wykorzystany po opłaceniu (zadatku lub całości). Zniżka przepadnie, jeśli anulujesz udział!
                  </div>
                )}
                <div className="text-slate-700 text-sm sm:text-base leading-relaxed whitespace-pre-wrap font-medium break-words">
                  {selectedEvent?.opis || "Organizator nie podał jeszcze szczegółowego opisu tego wydarzenia."}
                </div>
              </div>

              {/* ZAPIS ONLINE (klubowicz zapisuje siebie: zadatek albo całość przez Autopay) */}
              {pokazZapisOnline && (
                <div data-zapis-online className="bg-white p-5 sm:p-8 rounded-2xl sm:rounded-3xl shadow-sm border-2 border-amber-300 space-y-4">
                  <h3 className="font-black text-xs sm:text-sm text-sky-950 uppercase tracking-widest flex items-center gap-2">
                    <span>✍️</span> Zapis na wydarzenie
                  </h3>

                  {mojaRezerwacja ? (
                    <div className="space-y-3">
                      {czyRezerwacjaGotowka(mojaRezerwacja) ? (
                        <div className="bg-lime-50 border border-lime-300 p-3.5 rounded-xl text-xs sm:text-sm text-lime-950 font-bold">
                          💵 Wybrano płatność gotówką: zapłać w klubie <strong className="font-black">{formatCenaZl(gotowkaGrupy || mojaRezerwacja.gotowka_kwota || mojaRezerwacja.cena)}</strong>
                          {mojeOsoby.length > 0 ? ` (${grupaZapisu.length} os.)` : ""}
                          {mojaRezerwacja.rezerwacja_do ? <> do <strong className="font-black">{formatTerminPL(mojaRezerwacja.rezerwacja_do)}</strong></> : null}.
                          {" "}Bez wpłaty w tym terminie {mojeOsoby.length > 0 ? "miejsca wrócą" : "miejsce wróci"} do puli. Możesz też zapłacić online poniżej.
                          {mojaRezerwacja.cena != null && (
                            <div className="mt-1 font-medium">Twoja cena: <strong className="font-black">{formatCenaZl(mojaRezerwacja.cena)}</strong></div>
                          )}
                        </div>
                      ) : (
                        <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-xl text-xs sm:text-sm text-amber-950 font-bold">
                          ⏳ {mojeOsoby.length > 0 ? `Miejsca (${grupaZapisu.length} os.) są zarezerwowane` : "Twoje miejsce jest zarezerwowane"} jeszcze przez {minutyRezerwacji} min. Opłać zadatek albo całość, inaczej {mojeOsoby.length > 0 ? "miejsca wrócą" : "miejsce wróci"} do puli.
                          {mojaRezerwacja.cena != null && (
                            <div className="mt-1 font-medium">Twoja cena: <strong className="font-black">{formatCenaZl(mojaRezerwacja.cena)}</strong></div>
                          )}
                        </div>
                      )}
                      {selectedEvent?.umowa_wzor_id && (mojaUmowaObozu ? (
                        <div data-umowa-obozu-moja className="bg-sky-50 border border-sky-200 p-3 rounded-xl text-xs font-bold text-sky-950 flex flex-wrap items-center justify-between gap-2">
                          <span>📄 Umowa podpisana ✓</span>
                          <button type="button" onClick={() => pobierzUmoweObozu(mojaUmowaObozu.id)}
                            className="px-2.5 py-1 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-[11px] font-black">Pobierz PDF</button>
                        </div>
                      ) : (
                        <div data-umowa-obozu-podpisz className="bg-sky-50 border border-sky-300 p-3 rounded-xl text-xs font-bold text-sky-950 space-y-2">
                          <div>📄 Przed zapłatą podpisz umowę obozu w aplikacji (dane, treść, zgody). Bez podpisanej umowy nie przyjmiemy zadatku ani całości.</div>
                          <button type="button" disabled={isProcessingAutopay}
                            onClick={() => setOknoUmowyObozu({
                              dalejTekst: "Gotowe",
                              dalejInfo: czyRezerwacjaGotowka(mojaRezerwacja)
                                ? "Teraz zapłać gotówką w klubie (kwota i termin powyżej)."
                                : "Teraz zapłać zadatek albo całość przyciskiem przy wydarzeniu.",
                              onDalej: () => { setOknoUmowyObozu(null); fetchData(); }
                            })}
                            className="w-full sm:w-auto px-3 py-2 rounded-xl bg-sky-800 hover:bg-sky-900 text-white text-xs font-black disabled:opacity-60">
                            ✍️ Podpisz umowę
                          </button>
                        </div>
                      ))}
                      {renderMojAneks()}
                      {renderMojeOsoby()}
                      {selectedIsClosed ? (
                        <div data-zapis-po-terminie className="bg-rose-50 border border-rose-200 p-3.5 rounded-xl text-xs sm:text-sm text-rose-900 font-bold">
                          🔒 Minął termin zadatku – tej rezerwacji nie można już opłacić w aplikacji. W sprawie udziału napisz do klubu.
                        </div>
                      ) : (<>
                      {renderKoszulkiWybor()}
                      <div className="flex flex-col sm:flex-row gap-2">
                        {zadatekGrupy > 0 && zadatekGrupy < caloscGrupy && (
                          <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("zadatek", "online")}
                            className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                            Zapłać zadatek {formatCenaZl(zadatekGrupy)}
                          </button>
                        )}
                        <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("calosc", "online")}
                          className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                          Zapłać całość{caloscGrupyZK > 0 ? ` ${formatCenaZl(caloscGrupyZK)}` : ""}
                        </button>
                      </div>
                      <div data-zapis-gotowka className="flex flex-col sm:flex-row gap-2">
                        {zadatekGrupy > 0 && zadatekGrupy < caloscGrupy && (
                          <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("zadatek", "gotowka")}
                            className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                            💵 Zadatek gotówką {formatCenaZl(zadatekGrupy)}
                          </button>
                        )}
                        <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("calosc", "gotowka")}
                          className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                          💵 Całość gotówką{caloscGrupyZK > 0 ? ` ${formatCenaZl(caloscGrupyZK)}` : ""}
                        </button>
                      </div>
                      </>)}
                      <button type="button" disabled={isProcessingAutopay} onClick={handleAnulujRezerwacje}
                        className="text-xs font-bold text-rose-600 hover:text-rose-800 underline disabled:opacity-60">
                        Anuluj rezerwację
                      </button>
                    </div>
                  ) : mojWpisSelected && (mojWpisSelected.status_platnosci === "zadatek" || mojWpisSelected.status_platnosci === "calosc") ? (
                    <div className="space-y-3">
                      <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-xl text-xs sm:text-sm text-emerald-950 font-bold">
                        {mojWpisSelected.status_platnosci === "calosc"
                          ? "✅ Jesteś zapisany(-a) – całość opłacona. Do zobaczenia!"
                          : "✅ Jesteś zapisany(-a) – zadatek opłacony."}
                        {mojeOsobyCzekaja.length === 0 && caloscGrupy > 0 && (
                          <span> Do dopłaty{mojeOsoby.length > 0 ? " za Ciebie i Twoje osoby" : ""}: <strong className="font-black">{formatCenaZl(caloscGrupy)}</strong>
                            {selectedEvent?.reszta_do ? ` do ${formatDatePL(selectedEvent.reszta_do)}` : ""} – online albo gotówką w klubie.</span>
                        )}
                      </div>
                      {mojaUmowaObozu && (
                        <div data-umowa-obozu-moja className="bg-sky-50 border border-sky-200 p-3 rounded-xl text-xs font-bold text-sky-950 flex flex-wrap items-center justify-between gap-2">
                          <span>📄 Twoja umowa – podpisana {new Date(mojaUmowaObozu.podpisano_at || mojaUmowaObozu.utworzono_at).toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw" })}</span>
                          <button type="button" onClick={() => pobierzUmoweObozu(mojaUmowaObozu.id)}
                            className="px-2.5 py-1 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-[11px] font-black">Pobierz PDF</button>
                        </div>
                      )}
                      {renderMojAneks()}
                      {renderMojeOsoby()}
                      {mojeOsobyCzekaja.length > 0 ? (
                        <div data-osoby-czekaja className="space-y-2">
                          <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-xl text-xs sm:text-sm text-amber-950 font-bold">
                            ⏳ Dopisane osoby ({mojeOsobyCzekaja.length}) czekają na wpłatę
                            {mojeOsobyCzekaja[0]?.rezerwacja_do ? <> – miejsca trzymamy do <strong className="font-black">{formatTerminPL(mojeOsobyCzekaja[0].rezerwacja_do)}</strong></> : null}.
                            {mojeOsobyCzekaja.some(u => czyRezerwacjaGotowka(u)) && gotowkaGrupy > 0 ? <> Gotówką w klubie: <strong className="font-black">{formatCenaZl(gotowkaGrupy)}</strong>.</> : null}
                          </div>
                          {renderKoszulkiWybor()}
                          <div className="flex flex-col sm:flex-row gap-2">
                            {zadatekGrupy > 0 && zadatekGrupy < caloscGrupy && !selectedIsClosed && (
                              <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("zadatek", "online")}
                                className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                                Zapłać zadatek za nie {formatCenaZl(zadatekGrupy)}
                              </button>
                            )}
                            <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("calosc", "online")}
                              className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                              Zapłać całość za wszystkich {formatCenaZl(caloscGrupyZK)}
                            </button>
                          </div>
                          <div data-zapis-gotowka className="flex flex-col sm:flex-row gap-2">
                            {zadatekGrupy > 0 && zadatekGrupy < caloscGrupy && !selectedIsClosed && (
                              <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("zadatek", "gotowka")}
                                className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                                💵 Zadatek gotówką {formatCenaZl(zadatekGrupy)}
                              </button>
                            )}
                            <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapisz("calosc", "gotowka")}
                              className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                              💵 Całość gotówką {formatCenaZl(caloscGrupyZK)}
                            </button>
                          </div>
                          <button type="button" disabled={isProcessingAutopay} onClick={handleAnulujRezerwacje}
                            className="text-xs font-bold text-rose-600 hover:text-rose-800 underline disabled:opacity-60">
                            Anuluj rezerwację dopisanych osób
                          </button>
                        </div>
                      ) : (
                        <>
                          {renderKoszulkiWybor()}
                          {caloscGrupy > 0 && (
                            <button type="button" disabled={isProcessingAutopay} onClick={() => handleDoplacReszte(mojWpisSelected)}
                              className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                              Dopłać resztę {formatCenaZl(caloscGrupyZK)}
                            </button>
                          )}
                          {moznaDopisacOsoby && (
                            <div data-dopisz-osoby className="border-t border-slate-100 pt-3 space-y-2">
                              <p className="text-xs text-slate-600 font-medium">
                                Chcesz zabrać kogoś ze sobą? Dopisz osobę – płacisz za nią Ty (cena z dnia dopisania, zadatek od razu).
                              </p>
                              {renderOsobyForm()}
                              {osobyDodatkowe.length > 0 && (
                                <>
                                  <div className="flex flex-col sm:flex-row gap-2">
                                    {zadatekDoZapisu > 0 && (cenaOsobyDodatkowej <= 0 || zadatekDoZapisu < cenaOsobyDodatkowej) && (
                                      <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszSie("zadatek")}
                                        className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                                        Dopisz i zapłać zadatek {formatCenaZl(zadatekDoZapisu * osobyDodatkowe.length)}
                                      </button>
                                    )}
                                    <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszSie("calosc")}
                                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                                      Dopisz i zapłać całość za wszystkich{cenaOsobyDodatkowej > 0 ? ` (ok. ${formatCenaZl(dopiszCaloscZK)})` : ""}
                                    </button>
                                  </div>
                                  <div data-zapis-gotowka className="flex flex-col sm:flex-row gap-2">
                                    {zadatekDoZapisu > 0 && (cenaOsobyDodatkowej <= 0 || zadatekDoZapisu < cenaOsobyDodatkowej) && (
                                      <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszGotowka("zadatek")}
                                        className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                                        💵 Dopisz – zadatek gotówką {formatCenaZl(zadatekDoZapisu * osobyDodatkowe.length)}
                                      </button>
                                    )}
                                    <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszGotowka("calosc")}
                                      className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                                      💵 Dopisz – całość gotówką za wszystkich
                                    </button>
                                  </div>
                                  <p className="text-[11px] text-slate-500 font-medium">Cenę każdej osoby wylicza system w chwili dopisania (gdy w bieżącej puli brakuje miejsc – po cenie następnej puli). Dokładną kwotę zobaczysz przed płatnością. Gotówką najwyżej 4 nieopłacone miejsca naraz – za większą grupę zapłać online.</p>
                                </>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ) : selectedIsClosed ? (
                    <div data-zapis-po-terminie className="bg-rose-50 border border-rose-200 p-3.5 rounded-xl text-xs sm:text-sm text-rose-900 font-bold">
                      🔒 Zapisy zakończone – minął termin zadatku. W sprawie udziału napisz do klubu.
                    </div>
                  ) : stanSelected?.etap === "przed" ? (
                    <div className="bg-sky-50 border border-sky-200 p-3.5 rounded-xl text-xs sm:text-sm text-sky-950 font-bold">
                      🕒 Sprzedaż miejsc jeszcze nie ruszyła{activeSelectedCountdown ? ` – startuje za ${activeSelectedCountdown}` : ""}.
                    </div>
                  ) : stanSelected?.etap === "koniec" ? (
                    <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-xs sm:text-sm text-slate-700 font-bold">
                      Brak wolnych miejsc.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs sm:text-sm text-slate-700 font-medium">
                        {mojWpisSelected ? "Jesteś na liście – opłać udział online albo gotówką w klubie." : "Zapisz się i zapłać online albo gotówką w klubie."}
                        {cenaDoZapisu > 0 && <> Cena dziś: <strong className="font-black">{formatCenaZl(cenaDoZapisu)}</strong>{priceDetails?.discountAmount ? " (z Twoim rabatem)" : ""}.</>}
                        {" "}Po kliknięciu miejsce jest rezerwowane: na płatność online 30 minut, na wpłatę gotówką w klubie 3 dni.
                      </p>
                      {moznaDopisacOsoby && (
                        <div data-dopisz-osoby className="space-y-2">
                          <p className="text-[11px] text-slate-500 font-medium">
                            Zapisujesz też inne osoby? Dodaj je – płacisz za nie Ty (rabat z profilu tylko dla Ciebie).
                          </p>
                          {renderOsobyForm()}
                        </div>
                      )}
                      {renderKoszulkiWybor()}
                      <div className="flex flex-col sm:flex-row gap-2">
                        {zadatekDoZapisu > 0 && (cenaDoZapisu <= 0 || zadatekDoZapisu < cenaDoZapisu) && (
                          <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszSie("zadatek")}
                            className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                            {isProcessingAutopay ? "Przetwarzanie..." : `Zapłać zadatek${osobyDodatkowe.length > 0 ? ` za ${1 + osobyDodatkowe.length} os.` : ""} ${formatCenaZl(szacunekZadatek)}`}
                          </button>
                        )}
                        <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszSie("calosc")}
                          className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm py-3 px-4 rounded-xl disabled:opacity-60">
                          {isProcessingAutopay ? "Przetwarzanie..." : `Zapłać całość${osobyDodatkowe.length > 0 ? ` za ${1 + osobyDodatkowe.length} os.` : ""}${cenaDoZapisu > 0 ? ` ${osobyDodatkowe.length > 0 ? "ok. " : ""}${formatCenaZl(szacunekCaloscZK)}` : ""}`}
                        </button>
                      </div>
                      <div data-zapis-gotowka className="flex flex-col sm:flex-row gap-2">
                        {zadatekDoZapisu > 0 && (cenaDoZapisu <= 0 || zadatekDoZapisu < cenaDoZapisu) && (
                          <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszGotowka("zadatek")}
                            className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                            💵 Zadatek gotówką {formatCenaZl(szacunekZadatek)}
                          </button>
                        )}
                        <button type="button" disabled={isProcessingAutopay} onClick={() => handleZapiszGotowka("calosc")}
                          className="flex-1 bg-white border-2 border-lime-500 hover:bg-lime-50 text-lime-900 font-black text-xs sm:text-sm py-2.5 px-4 rounded-xl disabled:opacity-60">
                          💵 Całość gotówką{cenaDoZapisu > 0 ? ` ${osobyDodatkowe.length > 0 ? "ok. " : ""}${formatCenaZl(szacunekCaloscZK)}` : ""}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-500 font-medium">Płatność online (Autopay) albo gotówką w klubie (potwierdza administrator). Cenę ostatecznie wylicza system w chwili zapisu{osobyDodatkowe.length > 0 ? " – gdy w bieżącej puli zabraknie miejsc, część osób dostanie cenę następnej puli (zobaczysz to przed płatnością)" : ""}.</p>
                      <p data-gotowka-zasady className="text-[11px] text-slate-500 font-medium">💵 Gotówką: najwyżej 4 miejsca naraz (Ty i Twoje osoby), wpłata w klubie w ciągu 3 dni. Bez wpłaty w terminie na to wydarzenie zapiszesz się już tylko z płatnością online.</p>
                    </div>
                  )}
                </div>
              )}

              {/* ADMINISTRATOR: ANEKS Z DOKŁADNYM TERMINEM (krok D) */}
              {isAdmin && selectedEvent?.umowa_wzor_id && (() => {
                const umowyWydarzenia = umowyObozu.filter(m => Number(m.wydarzenie_id) === Number(selectedEvent.id) && m.status === "podpisana");
                const aneksyWydarzenia = aneksyObozu.filter(a => Number(a.wydarzenie_id) === Number(selectedEvent.id));
                const podpisaneA = aneksyWydarzenia.filter(a => a.status === "podpisany").length;
                const czekajaA = aneksyWydarzenia.filter(a => a.status === "do_podpisu").length;
                const ogloszono = !!selectedEvent.aneks_przygotowano_at && !!selectedEvent.aneks_data_od;
                return (
                  <div data-aneks-panel className="bg-white p-5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm border border-violet-200 space-y-2">
                    <h3 className="font-black text-xs sm:text-sm text-violet-900 uppercase tracking-widest">📝 Aneks – dokładny termin</h3>
                    {ogloszono ? (
                      <div data-aneks-stan className="text-xs font-bold text-slate-700 space-y-0.5">
                        <div>Termin w aneksie: <strong>{terminAneksuPL({
                          data_od: selectedEvent.aneks_data_od!, godz_od: selectedEvent.aneks_godz_od ?? null,
                          data_do: selectedEvent.aneks_data_do || selectedEvent.aneks_data_od!, godz_do: selectedEvent.aneks_godz_do ?? null
                        })}</strong></div>
                        {selectedEvent.aneks_termin_doplaty && <div>Dopłata reszty do: <strong>{formatDatePL(selectedEvent.aneks_termin_doplaty)}</strong></div>}
                        <div>Podpisane umowy: {umowyWydarzenia.length} · aneksy podpisane: <strong className="text-emerald-700">{podpisaneA}</strong> · czekają na podpis: <strong className="text-rose-700">{czekajaA}</strong></div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 font-medium">Gdy znasz dokładny termin (daty i godziny), przygotuj aneks – każda osoba z podpisaną umową ({umowyWydarzenia.length}) dostanie wiadomość na czacie i podpisze aneks w aplikacji. Osoby zapisane później podpiszą go od razu po umowie.</p>
                    )}
                    <button type="button" data-aneks-przygotuj
                      onClick={() => {
                        const doGodz = (g?: string | null) => (g ? String(g).slice(0, 5) : "");
                        const dataOd = selectedEvent.aneks_data_od || selectedEvent.data_od || "";
                        let termin = selectedEvent.aneks_termin_doplaty || "";
                        if (!termin && dataOd) {
                          const d = new Date(`${dataOd}T12:00:00Z`);
                          d.setUTCDate(d.getUTCDate() - 30);
                          termin = d.toISOString().slice(0, 10);
                          if (termin < dzisiajStr) termin = dzisiajStr;
                        }
                        const wzoryAneksu = wzoryUmowObozu.filter(w => w.rodzaj === "aneks");
                        setBladAneksu(null);
                        setOknoPrzygotujAneks({
                          wzorId: selectedEvent.aneks_wzor_id != null ? String(selectedEvent.aneks_wzor_id) : (wzoryAneksu.length > 0 ? String(wzoryAneksu[wzoryAneksu.length - 1].id) : ""),
                          dataOd,
                          godzOd: doGodz(selectedEvent.aneks_godz_od),
                          dataDo: selectedEvent.aneks_data_do || selectedEvent.data_do || dataOd,
                          godzDo: doGodz(selectedEvent.aneks_godz_do),
                          terminDoplaty: termin,
                        });
                      }}
                      className="w-full sm:w-auto px-3 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-black">
                      📝 {ogloszono ? "Zmień termin (nowy aneks)" : "Przygotuj aneks"}
                    </button>
                  </div>
                );
              })()}

              {/* ADMINISTRATOR: ZWROTY PO WYGASŁYCH UMOWACH DODATKOWYCH OSÓB (krok C) */}
              {isAdmin && selectedEvent && (() => {
                const zwroty = umowyDodatkowychAdmin.filter(m => Number(m.wydarzenie_id) === Number(selectedEvent.id)
                  && m.status === "wygasla" && m.szczegoly?.brak_podpisu && (Number(m.do_zwrotu) > 0 || Number(m.przepadlo) > 0));
                if (zwroty.length === 0) return null;
                return (
                  <div data-zwroty-admin className="bg-white p-5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm border border-amber-200 space-y-2">
                    <h3 className="font-black text-xs sm:text-sm text-amber-900 uppercase tracking-widest">💸 Niepodpisane umowy – rozliczenie</h3>
                    <p className="text-[11px] text-slate-500 font-medium">Dodatkowe osoby, które nie podpisały umowy w 2 dni: zapis wygasł, miejsce wróciło do puli. Zadatek wpłacony online przepada, reszta (i cała gotówka) do zwrotu zapisującemu.</p>
                    {zwroty.map(m => {
                      const platnik = klienciBaza.find(k => Number(k.id) === Number(m.platnik_id));
                      return (
                        <div key={m.id} data-zwrot-umowa={m.id} className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800 bg-amber-50/60 border border-amber-100 rounded-xl px-3 py-2">
                          <span className="min-w-0">
                            {nazwaOsobyUmowy(m.szczegoly?.osoba)}
                            <span className="text-slate-500 font-medium"> · zapisał(a): {platnik ? `${platnik.imie} ${platnik.nazwisko}`.trim() : `klubowicz nr ${m.platnik_id}`}</span>
                            {Number(m.przepadlo) > 0 && <span className="text-slate-500 font-medium"> · przepadło {formatCenaZl(Number(m.przepadlo))}</span>}
                          </span>
                          {Number(m.do_zwrotu) > 0 && (m.zwrot_at ? (
                            <span data-zwrot-zrobiony className="text-emerald-700 text-[11px] font-black">✅ zwrócono {formatCenaZl(Number(m.do_zwrotu))} ({formatTerminPL(m.zwrot_at)})</span>
                          ) : (
                            <span className="flex items-center gap-2">
                              <span className="text-rose-700 font-black">do zwrotu {formatCenaZl(Number(m.do_zwrotu))}</span>
                              <button type="button" data-zwrot-oznacz onClick={() => handleZwrotOznacz(m)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black">Zwrócone</button>
                            </span>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* ADMINISTRATOR: REZYGNACJE UCZESTNIKÓW (kto, kiedy, ile wpłacił, ile do zwrotu) */}
              {isAdmin && selectedEvent && rezygnacje !== null && (() => {
                const lista = rezygnacje.filter(r => Number(r.wydarzenie_id) === Number(selectedEvent.id));
                if (lista.length === 0) return null;
                return (
                  <div data-rezygnacje className="bg-white p-5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm border border-rose-200 space-y-2">
                    <h3 className="font-black text-xs sm:text-sm text-rose-900 uppercase tracking-widest">🚪 Rezygnacje ({lista.length})</h3>
                    {lista.map(r => {
                      const osoba = `${r.imie || ""} ${r.nazwisko || ""}`.trim() || "uczestnik";
                      const platnik = r.platnik_id && !r.klient_id ? klienciBaza.find(k => Number(k.id) === Number(r.platnik_id)) : null;
                      const zwrot = Number(r.zwrot ?? 0);
                      return (
                        <div key={r.id} data-rezygnacja-wiersz={r.id} className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-800 bg-rose-50/60 border border-rose-100 rounded-xl px-3 py-2">
                          <span className="min-w-0">
                            {osoba}
                            {r.platnik_id && !r.klient_id && (
                              <span className="text-slate-500 font-medium"> · zapisał(a): {platnik ? `${platnik.imie} ${platnik.nazwisko}`.trim() : `klubowicz nr ${r.platnik_id}`}</span>
                            )}
                            <span className="text-slate-500 font-medium"> · {formatTerminPL(r.utworzono_at)} · wpłacono {kwotaPLN(Number(r.wplacono ?? 0))}</span>
                          </span>
                          {zwrot <= 0 ? (
                            <span data-rezygnacja-bez-zwrotu className="text-slate-500 text-[11px] font-black">bez zwrotu</span>
                          ) : r.zwrot_at ? (
                            <span data-rezygnacja-zwrocono className="text-emerald-700 text-[11px] font-black">✅ zwrócono {kwotaPLN(zwrot)} ({formatTerminPL(r.zwrot_at)})</span>
                          ) : (
                            <span className="flex items-center gap-2">
                              <span className="text-rose-700 font-black">do zwrotu {kwotaPLN(zwrot)}</span>
                              <button type="button" data-rezygnacja-zwrocone={r.id} onClick={() => handleRezygnacjaZwrocone(r)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black">Zwrócone</button>
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* KOMPAKTOWA LISTA UCZESTNIKÓW */}
              {(selectedEvent?.uczestnicy || []).length > 0 && (
                <div className="bg-white p-5 sm:p-8 rounded-2xl sm:rounded-3xl shadow-sm border border-sky-100 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-sky-50 pb-3">
                    <div>
                      <h3 className="font-black text-xs sm:text-sm text-sky-950 uppercase tracking-widest flex items-center gap-2">
                        <span>👥</span> Lista uczestników ({(selectedEvent?.uczestnicy || []).length})
                      </h3>
                      {isAdmin && (
                        <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                          💡 Kliknij w status płatności, aby go szybko przełączyć.
                        </p>
                      )}
                    </div>

                    {!enrolledInSelected && !isAdmin && (
                      <span className="text-[10px] sm:text-[11px] text-slate-400 font-medium italic">
                        Anonimizacja nazwisk dla osób niezapisanych
                      </span>
                    )}

                    {isAdmin && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                        <button type="button" data-drukuj-liste onClick={drukujListeUczestnikow}
                          className="px-2.5 py-1 rounded-md bg-sky-900 hover:bg-sky-800 text-white font-black">
                          🖨️ Drukuj listę
                        </button>
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200">
                          Zadatek: {(selectedEvent?.uczestnicy || []).filter(u => u.status_platnosci === "zadatek").length}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-900 border border-emerald-200">
                          Całość: {(selectedEvent?.uczestnicy || []).filter(u => u.status_platnosci === "calosc").length}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(selectedEvent?.uczestnicy || []).map((u, idx) => {
                      const badge = czyRezerwacjaGotowka(u)
                        ? { text: "Czeka na gotówkę", bg: "bg-lime-50 text-lime-900 border-lime-200 hover:bg-lime-100", icon: "💵" }
                        : czyRezerwacja(u)
                        ? { text: "Rezerwacja", bg: "bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100", icon: "⏳" }
                        : getPaymentBadge(u.status_platnosci);
                      // administrator: przyjęcie gotówki (zadatek albo pozostała kwota do całości)
                      const doZaplaty = u.rowId && u.cena != null && u.status_platnosci !== "calosc"
                        ? Math.round((u.cena - (u.wplacono ?? 0)) * 100) / 100 : 0;
                      const zadatekGotowka = doZaplaty > 0 && !(u.wplacono ?? 0) && u.zadatek != null && u.zadatek > 0 && u.cena != null && u.zadatek < u.cena
                        ? u.zadatek : 0;
                      const isMe = u.to_ja || (currentUserEmail && u.email && u.email.toLowerCase() === currentUserEmail.toLowerCase());
                      // administrator: dodatkowa osoba – kto ją zapisał i za nią płaci
                      const platnik = isAdmin && u.platnik_id ? klienciBaza.find(k => Number(k.id) === Number(u.platnik_id)) : null;

                      return (
                        <div key={idx} className="bg-sky-50/70 border border-sky-100/90 px-3 py-2 rounded-xl flex items-center justify-between gap-2 transition-all">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0"></span>
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-sky-950 whitespace-normal leading-tight" title={formatUczestnikName(u, enrolledInSelected)}>
                                {formatUczestnikName(u, enrolledInSelected)} {isMe && "(Ty)"}{u.platnik_ja && !isMe && " (Twoja osoba)"}
                              </span>
                              {isAdmin && u.platnik_id && (
                                <div data-platnik className="text-[10px] text-sky-700 font-bold leading-tight mt-0.5">
                                  ➕ zapisał(a): {platnik ? `${platnik.imie} ${platnik.nazwisko}`.trim() : `klubowicz nr ${u.platnik_id}`} (płaci)
                                </div>
                              )}
                              {(isAdmin || isMe || u.platnik_ja) && u.koszulka_rozmiar && (
                                <div data-uczestnik-koszulka className="text-[10px] text-emerald-700 font-bold leading-tight mt-0.5">
                                  👕 {u.koszulka_rozmiar}{u.koszulka_typ ? ` ${u.koszulka_typ}` : ""} (bonus{u.koszulka_cena != null ? ` ${formatCenaZl(u.koszulka_cena)}` : ""})
                                </div>
                              )}
                              {isAdmin && selectedEvent?.umowa_wzor_id && u.rowId && u.id != null && (() => {
                                const um = umowyObozu.find(m => Number(m.uczestnik_id) === Number(u.rowId));
                                if (um?.status === "podpisana") {
                                  return (
                                    <button type="button" data-umowa-obozu-admin="podpisana" onClick={() => pobierzUmoweObozu(um.id)}
                                      className="mt-0.5 text-[10px] font-black text-sky-800 underline leading-tight">📄 umowa podpisana (PDF)</button>
                                  );
                                }
                                if ((u.wplacono ?? 0) > 0 || (u.zrodlo !== "online" && u.zrodlo !== "gotowka")) return null;
                                return (
                                  <div data-umowa-obozu-admin="brak" className="text-[10px] text-rose-700 font-black leading-tight mt-0.5">
                                    📄 umowa niepodpisana – wpłatę przyjmiesz po podpisie
                                  </div>
                                );
                              })()}
                              {isAdmin && selectedEvent?.umowa_wzor_id && u.rowId && u.id == null && u.platnik_id && (() => {
                                // dodatkowa osoba: umowa podpisywana przez link (krok C)
                                const um = umowyDodatkowychAdmin.find(m => Number(m.uczestnik_id) === Number(u.rowId) && (m.status === "podpisana" || m.status === "do_podpisu"));
                                if (um?.status === "podpisana") {
                                  return (
                                    <button type="button" data-umowa-obozu-admin="podpisana" onClick={() => pobierzUmoweObozu(um.id)}
                                      className="mt-0.5 text-[10px] font-black text-sky-800 underline leading-tight">
                                      📄 umowa podpisana{um.szczegoly?.podpisal_opiekun ? " (przez opiekuna)" : ""} (PDF)
                                    </button>
                                  );
                                }
                                if (um?.status === "do_podpisu") {
                                  return (
                                    <div data-umowa-obozu-admin="link" className="text-[10px] text-rose-700 font-black leading-tight mt-0.5">
                                      ✍️ czeka na podpis przez link{um.podpis_wazny_do ? ` do ${formatTerminPL(um.podpis_wazny_do)}` : ""}
                                    </div>
                                  );
                                }
                                return null;
                              })()}
                              {isAdmin && selectedEvent?.umowa_wzor_id && u.rowId && aneksyObozu
                                .filter(a => Number(a.uczestnik_id) === Number(u.rowId))
                                .map(a => a.status === "podpisany" ? (
                                  <button key={a.id} type="button" data-aneks-obozu-admin="podpisany" onClick={() => pobierzAneksObozu(a.id)}
                                    className="block mt-0.5 text-[10px] font-black text-violet-700 underline leading-tight">📝 aneks nr {a.numer} podpisany (PDF)</button>
                                ) : (
                                  <div key={a.id} data-aneks-obozu-admin="do_podpisu" className="text-[10px] text-rose-700 font-black leading-tight mt-0.5">
                                    ❗ aneks nr {a.numer} – czeka na podpis
                                  </div>
                                ))}
                              {isAdmin && opisWplatUczestnika(u) && (
                                <div className="text-[10px] text-slate-500 font-medium leading-tight mt-0.5">{opisWplatUczestnika(u)}</div>
                              )}
                              {isAdmin && u.rowId && Number(u.nadplata ?? 0) > 0 && (
                                <div data-nadplata-admin={u.rowId} className="flex flex-wrap items-center gap-1 mt-1">
                                  <span className="text-[10px] text-rose-700 font-black leading-tight">💸 Nadpłata {kwotaPLN(Number(u.nadplata))} – do zwrotu</span>
                                  <button type="button" data-nadplata-zwrot={u.rowId} onClick={() => handleNadplataZwrot(u)}
                                    className="px-1.5 py-0.5 rounded-md text-[10px] font-black border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50">
                                    Zwrot oddany
                                  </button>
                                </div>
                              )}
                              {isAdmin && !(Number(u.nadplata ?? 0) > 0) && Number(u.nadplata_zwrocono ?? 0) > 0 && (
                                <div data-nadplata-zwrocona className="text-[10px] text-emerald-700 font-black leading-tight mt-0.5">
                                  ✅ zwrócono nadpłatę {kwotaPLN(Number(u.nadplata_zwrocono))}{u.nadplata_zwrot_at ? ` (${formatTerminPL(u.nadplata_zwrot_at)})` : ""}
                                </div>
                              )}
                              {isAdmin && doZaplaty > 0 && (
                                <div data-gotowka-admin className="flex flex-wrap gap-1 mt-1">
                                  {zadatekGotowka > 0 && (
                                    <button type="button" onClick={() => handleWplataGotowka(u, zadatekGotowka, "zadatek")}
                                      className="px-1.5 py-0.5 rounded-md text-[10px] font-black border border-lime-300 bg-white text-lime-900 hover:bg-lime-50">
                                      💵 zadatek {formatCenaZl(zadatekGotowka)}
                                    </button>
                                  )}
                                  <button type="button" onClick={() => handleWplataGotowka(u, doZaplaty, (u.wplacono ?? 0) > 0 ? "reszta" : "całość")}
                                    className="px-1.5 py-0.5 rounded-md text-[10px] font-black border border-lime-300 bg-white text-lime-900 hover:bg-lime-50">
                                    💵 {(u.wplacono ?? 0) > 0 ? "reszta" : "całość"} {formatCenaZl(doZaplaty)}
                                  </button>
                                </div>
                              )}
                              {isAdmin && u.rowId && (u.status_platnosci || "nieoplacone") !== "nieoplacone" && (
                                <button type="button" data-wplata-cofnij={u.rowId} onClick={() => handleWplataCofnij(u)}
                                  title="Pomyłka przy wpłacie gotówką albo przy statusie – wpłaty online nie da się cofnąć"
                                  className="mt-1 mr-1 px-1.5 py-0.5 rounded-md text-[10px] font-black border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">
                                  ↩️ Cofnij wpłatę
                                </button>
                              )}
                              {isAdmin && u.rowId && rezygnacje !== null && (
                                <button type="button" data-rezygnacja-otworz={u.rowId}
                                  onClick={() => {
                                    setBladRezygnacji(null);
                                    setOknoRezygnacji({
                                      rowId: Number(u.rowId), osoba: `${u.imie || ""} ${u.nazwisko || ""}`.trim() || "uczestnik",
                                      wplacono: Math.round(Number(u.wplacono ?? 0) * 100) / 100, wybor: "brak", kwota: "",
                                    });
                                  }}
                                  className="mt-1 px-1.5 py-0.5 rounded-md text-[10px] font-black border border-rose-300 bg-white text-rose-800 hover:bg-rose-50">
                                  🚪 Rezygnacja
                                </button>
                              )}
                            </div>
                          </div>

                          {isAdmin ? (
                            <button
                              onClick={() => handleQuickPaymentToggle(idx)}
                              data-status-plakietka={u.rowId}
                              title={(u.status_platnosci || "nieoplacone") === "calosc"
                                ? "Kliknij, aby cofnąć wpłatę (zapyta o potwierdzenie)"
                                : "Kliknij, aby przyjąć wpłatę gotówką (zapyta o kwotę): Oczekuje → Zadatek → Całość"}
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-black border transition-all cursor-pointer flex items-center gap-1 shadow-xs hover:scale-105 shrink-0 ${badge.bg}`}
                            >
                              <span className="text-[9px]">{badge.icon}</span>
                              <span>{badge.text}</span>
                            </button>
                          ) : isMe || u.platnik_ja ? (
                            <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black border flex items-center gap-1 shrink-0 ${badge.bg}`}>
                              <span className="text-[9px]">{badge.icon}</span>
                              <span>{badge.text}</span>
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Moduł Koszulki Treningowe – widoczny dla wszystkich po otwarciu wydarzenia (zamówienia + koszulki w bonusie za całość) */}
              {pokazModulKoszulek && (
                <div className="bg-white p-5 sm:p-7 rounded-2xl sm:rounded-3xl border-2 border-indigo-200 shadow-sm space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-50 pb-4">
                    <div className="flex items-center gap-3">
                      <span className="text-3xl shrink-0">👕</span>
                      <div>
                        <h4 className="text-sm sm:text-base font-black text-indigo-950 uppercase tracking-tight">
                          Oficjalna koszulka treningowa
                        </h4>
                        <p className="text-xs text-slate-500 font-medium">Pamiątkowa koszulka klubowa dedykowana na to wydarzenie</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {Number(selectedEvent?.koszulka_bonus_cena) > 0 && (
                        <div className="bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl text-center">
                          <div className="text-[9px] font-bold text-emerald-600 uppercase tracking-wider">W bonusie za całość</div>
                          <div className="font-black text-emerald-950 text-xs">{formatCenaZl(Number(selectedEvent?.koszulka_bonus_cena))}</div>
                        </div>
                      )}
                      {selectedEvent?.pokaz_koszulki && selectedEvent?.koszulki_cena && (
                        <div className="bg-indigo-50 border border-indigo-100 px-3 py-1.5 rounded-xl text-center">
                          <div className="text-[9px] font-bold text-indigo-500 uppercase tracking-wider">Cena koszulki</div>
                          <div className="font-black text-indigo-950 text-xs">{selectedEvent.koszulki_cena}</div>
                        </div>
                      )}
                      {selectedEvent?.pokaz_koszulki && selectedEvent?.koszulki_termin && (
                        <div className="bg-rose-50 border border-rose-100 px-3 py-1.5 rounded-xl text-center">
                          <div className="text-[9px] font-bold text-rose-500 uppercase tracking-wider">Zapisy i płatność do</div>
                          <div className="font-black text-rose-950 text-xs">{formatDatePL(selectedEvent.koszulki_termin)}</div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Koszulki w bonusie za całość – moje i moich osób */}
                  {!isAdmin && mojeKoszulkiBonus.length > 0 && (
                    <div data-moje-koszulki-bonus className="bg-emerald-50/80 border-2 border-emerald-300 p-4 rounded-2xl space-y-2">
                      <div className="text-[10px] font-black uppercase text-emerald-800">🎁 Koszulki w bonusie za całość</div>
                      {mojeKoszulkiBonus.map((u, i) => (
                        <div key={u.rowId ?? i} className="flex flex-wrap items-center justify-between gap-2 text-sm font-black text-emerald-950">
                          <span className="min-w-0 break-words">{u.platnik_ja ? `${u.imie} ${u.nazwisko}` : "Ty"}: <span className="uppercase">{u.koszulka_rozmiar}</span>{u.koszulka_typ ? ` (${u.koszulka_typ})` : ""}</span>
                          <span className={`px-2.5 py-1 rounded-xl text-xs font-black border ${u.status_platnosci === "calosc" ? "bg-emerald-100 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-900 border-amber-200"}`}>
                            {u.status_platnosci === "calosc" ? "🟢 Opłacona z całością" : `🟡 Do zapłaty z całością${u.koszulka_cena != null ? ` (${formatCenaZl(u.koszulka_cena)})` : ""}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Informacja o zamówieniu dla zalogowanego klubowicza LUB przycisk zamówienia */}
                  {!isAdmin && selectedEvent?.pokaz_koszulki && (
                    userKoszulkaZamowienie ? (
                      <div className="bg-indigo-50/80 border-2 border-indigo-300 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                        <div className="flex items-center gap-3">
                          <span className="text-2xl">🏷️</span>
                          <div>
                            <div className="text-[10px] font-black uppercase text-indigo-800">Twoje zamówienie koszulki</div>
                            <div className="font-black text-indigo-950 text-sm">
                              Rozmiar: <span className="text-indigo-600 uppercase font-black">{userKoszulkaZamowienie.rozmiar}</span> {userKoszulkaZamowienie.typ && `(${userKoszulkaZamowienie.typ})`}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-slate-500">Status wpłaty:</span>
                          <span className={`px-2.5 py-1 rounded-xl text-xs font-black border flex items-center gap-1 ${getKoszulkaPaymentBadge(userKoszulkaZamowienie.status_platnosci).bg}`}>
                            <span>{getKoszulkaPaymentBadge(userKoszulkaZamowienie.status_platnosci).icon}</span>
                            <span>{getKoszulkaPaymentBadge(userKoszulkaZamowienie.status_platnosci).text}</span>
                          </span>
                          {/* nieopłacone (np. przerwana płatność) – można zapłacić ponownie albo zmienić rozmiar do terminu */}
                          {userKoszulkaZamowienie.status_platnosci !== "calosc" && !koszulkiExpired && enrolledInSelected && (
                            <button
                              type="button"
                              data-koszulka-zaplac-ponownie
                              onClick={() => {
                                if (userKoszulkaZamowienie.rozmiar) setMemberKoszulkaRozmiar(userKoszulkaZamowienie.rozmiar);
                                if (userKoszulkaZamowienie.typ) setMemberKoszulkaTyp(userKoszulkaZamowienie.typ);
                                setIsMemberKoszulkaModalOpen(true);
                              }}
                              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-4 py-2 rounded-xl uppercase tracking-wider shadow transition-all cursor-pointer shrink-0"
                            >
                              Zapłać / zmień rozmiar ➔
                            </button>
                          )}
                        </div>
                      </div>
                    ) : !enrolledInSelected ? (
                      <div data-koszulka-tylko-uczestnicy className="bg-slate-50 border border-slate-200 p-4 rounded-2xl text-xs sm:text-sm text-slate-700 font-medium">
                        👕 Koszulkę do tego wyjazdu zamawiają tylko uczestnicy wyjazdu.
                      </div>
                    ) : (
                      <div className="bg-gradient-to-br from-indigo-900 to-sky-950 text-white p-5 rounded-2xl shadow-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                        <div>
                          <div className="font-black text-sm uppercase tracking-wide text-amber-400">
                            Zamów swoją koszulkę treningową
                          </div>
                          <div className="text-xs text-sky-100/80 mt-0.5">
                            {koszulkiExpired 
                              ? "Termin zapisów na koszulkę minął."
                              : "Wybierz rozmiar, wariant i opłać zamówienie online (Autopay)."
                            }
                          </div>
                        </div>
                        {!koszulkiExpired ? (
                          <button
                            onClick={() => setIsMemberKoszulkaModalOpen(true)}
                            className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-5 py-2.5 rounded-xl uppercase tracking-wider shadow transition-all cursor-pointer shrink-0"
                          >
                            Zamów koszulkę ➔
                          </button>
                        ) : (
                          <span className="bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-bold px-3 py-1.5 rounded-xl uppercase shrink-0">
                            Zapisy zamknięte
                          </span>
                        )}
                      </div>
                    )
                  )}

                  {/* Lista zamówień koszulek dla Administratora */}
                  {isAdmin && (
                    <div className="bg-white p-5 sm:p-7 rounded-2xl sm:rounded-3xl shadow-sm border border-indigo-100 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-50 pb-3">
                        <div>
                          <h4 className="font-black text-xs sm:text-sm text-sky-950 uppercase tracking-widest flex items-center gap-2">
                            <span>👕</span> Zamówienia koszulek ({(selectedEvent?.koszulki_zamowienia || []).length + koszulkiBonusWszystkie.length})
                          </h4>
                          <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                            💡 Kliknij w status płatności, aby go szybko przełączyć. Koszulki „🎁 bonus” są opłacane razem z całością wyjazdu. (Klubowicze widzą tylko swoje zamówienie)
                          </p>
                        </div>
                        
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {koszulkiSizeBreakdown.map(([rozmiar, count]) => (
                            <span key={rozmiar} className="px-2 py-0.5 bg-indigo-50 border border-indigo-200 rounded-md text-[10px] font-black text-indigo-900 shadow-2xs">
                              {rozmiar}: {count}
                            </span>
                          ))}
                          <span className="px-2.5 py-0.5 bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-md text-[10px] font-black">
                            Opłacone: {(selectedEvent?.koszulki_zamowienia || []).filter(z => z.status_platnosci === "calosc").length + koszulkiBonusWszystkie.filter(u => u.status_platnosci === "calosc").length} / {(selectedEvent?.koszulki_zamowienia || []).length + koszulkiBonusWszystkie.length}
                          </span>
                        </div>
                      </div>

                      {(selectedEvent?.koszulki_zamowienia || []).length + koszulkiBonusWszystkie.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {koszulkiBonusWszystkie.map((u, i) => (
                            <div key={`b${u.rowId ?? i}`} data-koszulka-bonus-wiersz
                              className="bg-emerald-50/70 border border-emerald-100 px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
                                <span className="text-xs font-bold text-sky-950 whitespace-normal leading-tight">
                                  {u.imie} {u.nazwisko}
                                  <span className="block text-[10px] font-black text-emerald-700">🎁 bonus za całość{u.koszulka_cena != null ? ` – ${formatCenaZl(u.koszulka_cena)}` : ""}</span>
                                </span>
                              </div>
                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <span className="bg-indigo-100/90 text-indigo-950 border border-indigo-200 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider shadow-2xs">
                                  {u.koszulka_rozmiar} {u.koszulka_typ && `• ${u.koszulka_typ}`}
                                </span>
                                <span className={`px-2.5 py-1 rounded-lg text-[10px] font-black border flex items-center gap-1 ${u.status_platnosci === "calosc" ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-900 border-amber-200"}`}>
                                  <span className="text-[9px]">{u.status_platnosci === "calosc" ? "🟢" : "🟡"}</span>
                                  <span>{u.status_platnosci === "calosc" ? "Opłacone" : "Do wpłaty z całością"}</span>
                                </span>
                              </div>
                            </div>
                          ))}
                          {(selectedEvent?.koszulki_zamowienia || []).map((z, zIdx) => {
                            const isPaid = z.status_platnosci === "calosc";
                            return (
                              <div 
                                key={z.nr ?? zIdx} 
                                data-koszulka-zamowienie={z.id ?? zIdx}
                                data-koszulka-nr={z.nr ?? ""}
                                className="bg-sky-50/70 border border-sky-100/90 px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 transition-all"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0"></span>
                                  <span className="text-xs font-bold text-sky-950 whitespace-normal leading-tight">
                                    {z.imie} {z.nazwisko}
                                  </span>
                                </div>

                                <div className="flex flex-col items-end gap-1 shrink-0">
                                  <span className="bg-indigo-100/90 text-indigo-950 border border-indigo-200 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider shadow-2xs">
                                    {z.rozmiar} {z.typ && `• ${z.typ}`}
                                  </span>

                                  <button
                                    data-koszulka-przelacz
                                    onClick={() => handleQuickKoszulkaPaymentToggle(zIdx)}
                                    title="Kliknij, aby przełączyć: Do wpłaty ➔ Opłacone"
                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all cursor-pointer flex items-center gap-1 shadow-xs hover:scale-105 ${
                                      isPaid 
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100' 
                                        : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                                    }`}
                                  >
                                    <span className="text-[9px]">{isPaid ? "🟢" : "🟡"}</span>
                                    <span>{isPaid ? "Opłacone" : "Do wpłaty"}</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-xs text-slate-400 italic py-3 text-center">
                          Brak złożonych zamówień na koszulki.
                        </div>
                      )}
                    </div>
                  )}

                  {selectedEvent?.koszulki_opis && (
                    <div className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed bg-slate-50 p-4 rounded-2xl border border-slate-100 font-medium break-words">
                      {selectedEvent.koszulki_opis}
                    </div>
                  )}

                  {selectedEvent?.koszulki_grafika_glowna && (
                    <div className="space-y-2">
                      <span className="text-[11px] font-bold text-indigo-900 uppercase tracking-wider block">Wizualizacja koszulki</span>
                      <div 
                        onClick={() => setPreviewImage(selectedEvent.koszulki_grafika_glowna!)} 
                        className="bg-slate-50 rounded-2xl overflow-hidden border border-indigo-100 p-2 max-w-md mx-auto shadow-sm cursor-zoom-in group relative"
                      >
                        <img 
                          src={selectedEvent.koszulki_grafika_glowna} 
                          alt="Koszulka treningowa" 
                          className="w-full h-auto object-contain max-h-[350px] rounded-xl group-hover:opacity-95 transition-opacity" 
                          loading="lazy" 
                        />
                        <div className="absolute inset-2 rounded-xl bg-indigo-950/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold gap-1.5 backdrop-blur-[2px]">
                          <span>🔍</span> Kliknij, aby powiększyć
                        </div>
                      </div>
                    </div>
                  )}

                  {(selectedEvent?.koszulki_grafiki || []).length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-indigo-50">
                      <span className="text-[11px] font-bold text-indigo-900 uppercase tracking-wider block">
                        📐 Tabela rozmiarów & Warianty ({(selectedEvent?.koszulki_grafiki || []).length})
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {(selectedEvent?.koszulki_grafiki || []).map((imgUrl, idx) => (
                          <div 
                            key={idx} 
                            onClick={() => setPreviewImage(imgUrl)} 
                            className="bg-slate-50 rounded-2xl overflow-hidden border border-slate-200 p-2 cursor-zoom-in group relative shadow-sm"
                          >
                            <img 
                              src={imgUrl} 
                              alt={`Tabela rozmiarów ${idx + 1}`} 
                              className="w-full h-auto object-contain max-h-[300px] rounded-xl group-hover:opacity-95 transition-opacity" 
                              loading="lazy" 
                            />
                            <div className="absolute inset-2 rounded-xl bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold gap-1.5 backdrop-blur-[2px]">
                              <span>🔍</span> Kliknij, aby powiększyć
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}


                </div>
              )}

              {/* STREFA DLA ZAPISANYCH KLUBOWICZÓW */}
              {enrolledInSelected && hasAnyParticipantModule && (
                <div className="bg-gradient-to-br from-amber-500/10 via-sky-500/10 to-indigo-500/10 p-5 sm:p-8 rounded-2xl sm:rounded-3xl border-2 border-amber-400 shadow-md space-y-6">
                  <div className="flex items-center justify-between border-b border-amber-200 pb-4">
                    <div>
                      <span className="bg-amber-500 text-slate-950 font-black text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-md">
                        Tylko dla zapisanych
                      </span>
                      <h3 className="text-lg sm:text-xl font-black text-sky-950 mt-1 flex items-center gap-2">
                        🌟 Twoja Strefa Uczestnika
                      </h3>
                    </div>
                    {isAdmin && (
                      <span className="text-xs bg-sky-950 text-white font-bold px-2 py-1 rounded-lg shrink-0">Podgląd Admina</span>
                    )}
                  </div>

                  {/* Moduł WhatsApp */}
                  {selectedEvent?.pokaz_whatsapp && whatsappLink && (
                    <div data-modul-whatsapp className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <span className="text-3xl shrink-0">💬</span>
                        <div>
                          <div className="font-black text-emerald-950 text-sm">Oficjalna grupa wyjazdu na WhatsApp</div>
                          <div className="text-emerald-700 text-xs font-medium">Bądź na bieżąco z komunikatami i kontaktem z grupą</div>
                        </div>
                      </div>
                      <a 
                        href={whatsappLink} 
                        target="_blank" 
                        rel="noopener noreferrer" 
                        className="w-full sm:w-auto text-center bg-emerald-600 hover:bg-emerald-700 text-white font-black px-5 py-2.5 rounded-xl text-xs transition-colors shadow-sm uppercase tracking-wider shrink-0"
                      >
                        Dołącz do grupy 📲
                      </a>
                    </div>
                  )}

                  {/* Moduł Zbiórka / Lokalizacja z Google Maps */}
                  {selectedEvent?.pokaz_zbiorka && (selectedEvent?.zbiorka || mapsLink) && (
                    <div data-modul-zbiorka className="bg-white p-5 rounded-2xl border border-amber-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h4 className="text-xs font-black text-amber-900 uppercase tracking-wider flex items-center gap-2">
                          <span>📍</span> Miejsce i czas zbiórki / Wyjazd
                        </h4>
                        {selectedEvent.zbiorka && (
                          <p className="text-sm font-bold text-slate-800 leading-snug whitespace-pre-line">{selectedEvent.zbiorka}</p>
                        )}
                      </div>
                      {mapsLink && (
                        <a 
                          href={mapsLink} 
                          target="_blank" 
                          rel="noopener noreferrer" 
                          className="w-full sm:w-auto text-center bg-sky-900 hover:bg-sky-950 text-white text-xs font-black px-4 py-2.5 rounded-xl flex items-center justify-center gap-2 shadow-sm shrink-0 transition-colors uppercase tracking-wider"
                        >
                          <span>🗺️</span> Nawiguj w Google Maps
                        </a>
                      )}
                    </div>
                  )}

                  {/* Moduł Ekwipunek */}
                  {selectedEvent?.pokaz_ekwipunek && selectedEvent?.ekwipunek && (
                    <div className="bg-white p-5 rounded-2xl border border-sky-100">
                      <h4 className="text-xs font-black text-sky-900 uppercase tracking-wider mb-2 flex items-center gap-2">
                        <span>🎒</span> Co należy ze sobą zabrać (Ekwipunek)
                      </h4>
                      <div className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed break-words">
                        {selectedEvent.ekwipunek}
                      </div>
                    </div>
                  )}

                  {/* Moduł Opis Strefy */}
                  {selectedEvent?.pokaz_opis_strefy && selectedEvent?.strefa_opis && (
                    <div className="bg-white p-5 rounded-2xl border border-sky-100">
                      <h4 className="text-xs font-black text-sky-900 uppercase tracking-wider mb-2 flex items-center gap-2">
                        <span>📋</span> Szczegółowy plan wyjazdu & wytyczne
                      </h4>
                      <div className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed break-words">
                        {selectedEvent.strefa_opis}
                      </div>
                    </div>
                  )}

                  {/* Moduł Plany / Harmonogram Graficzny */}
                  {selectedEvent?.pokaz_plan_grafika && (selectedEvent?.plan_grafiki || []).length > 0 && (
                    <div className="space-y-3">
                      <h4 className="text-xs font-black text-sky-900 uppercase tracking-wider flex items-center gap-2">
                        <span>🗺️</span> Graficzny harmonogram wyjazdu ({(selectedEvent?.plan_grafiki || []).length})
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {(selectedEvent?.plan_grafiki || []).map((imgUrl, idx) => (
                          <div 
                            key={idx} 
                            onClick={() => setPreviewImage(imgUrl)} 
                            className="bg-white rounded-2xl overflow-hidden border border-slate-200 shadow-sm p-2 cursor-zoom-in group relative"
                          >
                            <img 
                              src={imgUrl} 
                              alt={`Plan wyjazdu ${idx + 1}`} 
                              className="w-full h-auto object-contain max-h-[400px] rounded-xl group-hover:opacity-95 transition-opacity" 
                              loading="lazy" 
                            />
                            <div className="absolute inset-2 rounded-xl bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-bold gap-1.5 backdrop-blur-[2px]">
                              <span>🔍</span> Kliknij, aby powiększyć
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}


                </div>
              )}


            </div>
          </div>
        </div>
      )}

      {/* MODAL SAMODZIELNEGO ZAMAWIANIA KOSZULKI PRZEZ KLUBOWICZA */}
      {isMemberKoszulkaModalOpen && selectedEvent && (
        <div className="fixed inset-0 bg-slate-950/75 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-indigo-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-indigo-50 pb-3">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-indigo-950">
                  Zamów oficjalną koszulkę
                </h3>
                <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                  Koszt: <strong className="text-indigo-900">{selectedEvent?.koszulki_cena || "110 zł"}</strong> (płatność online Autopay)
                </p>
              </div>
              <button onClick={() => setIsMemberKoszulkaModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleMemberSubmitKoszulkaOrder} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Wybierz rozmiar *</label>
                <select
                  value={memberKoszulkaRozmiar}
                  onChange={(e) => setMemberKoszulkaRozmiar(e.target.value)}
                  className="w-full p-3 border border-indigo-200 rounded-xl font-bold bg-slate-50 text-indigo-950 focus:bg-white focus:outline-none cursor-pointer"
                >
                  <option value="XS">Rozmiar XS</option>
                  <option value="S">Rozmiar S</option>
                  <option value="M">Rozmiar M</option>
                  <option value="L">Rozmiar L</option>
                  <option value="XL">Rozmiar XL</option>
                  <option value="XXL">Rozmiar XXL</option>
                  <option value="3XL">Rozmiar 3XL</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Wybierz krój / wariant *</label>
                <select
                  value={memberKoszulkaTyp}
                  onChange={(e) => setMemberKoszulkaTyp(e.target.value)}
                  className="w-full p-3 border border-indigo-200 rounded-xl font-bold bg-slate-50 text-indigo-950 focus:bg-white focus:outline-none cursor-pointer"
                >
                  <option value="męska">Krój Męski</option>
                  <option value="damska">Krój Damski</option>
                  <option value="dziecięca">Dziecięca</option>
                  <option value="inna">Inna</option>
                </select>
              </div>

              <div className="bg-sky-50 border border-sky-200 p-3 rounded-xl text-[11px] text-sky-900 space-y-1">
                <div>💳 Płatność realizowana jest natychmiast przez bramkę <b>Autopay (BLIK / szybki przelew)</b>.</div>
                <div className="text-slate-500 text-[10px]">Wpłata nie obciąża Twojego portfela klubowicza. Po zatwierdzeniu zamówienie otrzymuje status opłaconego.</div>
              </div>

              <div className="flex gap-2 pt-2">
                <button 
                  type="button" 
                  onClick={() => setIsMemberKoszulkaModalOpen(false)} 
                  className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-3 rounded-xl transition-colors cursor-pointer"
                >
                  Anuluj
                </button>
                <button 
                  type="submit" 
                  disabled={isProcessingAutopay}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black py-3 rounded-xl uppercase tracking-wider shadow transition-all cursor-pointer disabled:opacity-50"
                >
                  {isProcessingAutopay ? "Przetwarzanie..." : "Opłać i zamów ➔"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PEŁNOEKRANOWY LIGHTBOX / ZOOM OBRAZKA */}
      {oknoUmowyObozu && selectedEvent && (
        <UmowaObozuPodpis
          supabase={supabase}
          wydarzenieId={selectedEvent.id}
          tytul={selectedEvent.tytul}
          dalejTekst={oknoUmowyObozu.dalejTekst}
          dalejInfo={oknoUmowyObozu.dalejInfo}
          onZamknij={() => { setOknoUmowyObozu(null); fetchData(); }}
          onDalej={() => oknoUmowyObozu.onDalej?.()}
        />
      )}

      {isAdmin && oknoRezygnacji && selectedEvent && (
        <div data-rezygnacja-okno className="fixed inset-0 z-[90] bg-slate-950/70 flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 space-y-3">
            <h3 className="font-black text-sm text-rose-900 uppercase tracking-widest">🚪 Rezygnacja – {oknoRezygnacji.osoba}</h3>
            <p className="text-xs text-slate-700 font-bold">{selectedEvent.tytul} · wpłacono: {kwotaPLN(oknoRezygnacji.wplacono)}</p>
            {oknoRezygnacji.wplacono > 0 ? (
              <div className="space-y-1.5">
                <p className="text-xs font-black text-slate-800">Zwrot pieniędzy:</p>
                {([
                  ["brak", "Bez zwrotu"],
                  ["calosc", `Zwrot całej wpłaty (${kwotaPLN(oknoRezygnacji.wplacono)})`],
                  ["inna", "Zwrot innej kwoty"],
                ] as const).map(([w, opis]) => (
                  <label key={w} className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                    <input type="radio" name="rezygnacja-wybor" data-rezygnacja-wybor={w} checked={oknoRezygnacji.wybor === w}
                      onChange={() => setOknoRezygnacji({ ...oknoRezygnacji, wybor: w })} />
                    {opis}
                  </label>
                ))}
                {oknoRezygnacji.wybor === "inna" && (
                  <label className="block text-xs font-bold text-slate-700">Kwota zwrotu (zł)
                    <input type="text" inputMode="decimal" data-rezygnacja-kwota value={oknoRezygnacji.kwota}
                      onChange={(e) => setOknoRezygnacji({ ...oknoRezygnacji, kwota: e.target.value })}
                      className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
                  </label>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-600 font-medium">Brak wpłat – nie ma czego zwracać.</p>
            )}
            <p className="text-[11px] text-slate-600 font-medium leading-snug">
              Uczestnik zniknie z listy, a jego miejsce wróci do puli. Umowa obozu przestanie obowiązywać, niepodpisany aneks zostanie anulowany.
              Uczestnik (a za dodatkową osobę – zapisujący) dostanie wiadomość na czacie z informacją o zwrocie.
              Zwrot oznaczysz potem w liście „Rezygnacje” przyciskiem „Zwrócone”.
            </p>
            {bladRezygnacji && <p data-rezygnacja-blad className="text-xs text-rose-700 font-bold">{bladRezygnacji}</p>}
            <div className="flex flex-wrap gap-2 justify-end">
              <button type="button" onClick={() => { setOknoRezygnacji(null); setBladRezygnacji(null); }}
                className="px-3 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-black">Anuluj</button>
              <button type="button" data-rezygnacja-potwierdz disabled={zapisujeRezygnacje} onClick={handleRezygnacjaPotwierdz}
                className="px-3 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white text-xs font-black">
                {zapisujeRezygnacje ? "Zapisuję…" : "Potwierdzam rezygnację"}
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdmin && oknoPrzygotujAneks && selectedEvent && (
        <div data-aneks-przygotuj-okno className="fixed inset-0 z-[90] bg-slate-950/70 flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 space-y-3">
            <h3 className="font-black text-sm text-violet-900 uppercase tracking-widest">📝 Przygotuj aneks – {selectedEvent.tytul}</h3>
            <p className="text-[11px] text-slate-600 font-medium leading-snug">
              Aneks dostanie każda osoba z podpisaną umową (wiadomość na czacie + czerwony wykrzyknik). Zmienią się też daty wydarzenia i termin dopłaty reszty (przypomnienia o dopłacie).
              Gdy ktoś nie podpisze aneksu – umowa zostaje ważna.
            </p>
            <label className="block text-xs font-bold text-slate-700">Wzór aneksu
              <select data-aneks-wzor value={oknoPrzygotujAneks.wzorId}
                onChange={(e) => setOknoPrzygotujAneks({ ...oknoPrzygotujAneks, wzorId: e.target.value })}
                className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-2 text-sm">
                <option value="">– wybierz –</option>
                {wzoryUmowObozu.filter(w => w.rodzaj === "aneks").map(w => (
                  <option key={w.id} value={w.id}>{w.tytul}</option>
                ))}
              </select>
            </label>
            {wzoryUmowObozu.filter(w => w.rodzaj === "aneks").length === 0 && (
              <p className="text-[11px] text-rose-700 font-bold">Brak wzoru aneksu – dodaj go w „📄 Wzory umów” (przycisk „+ Nowy aneks”).</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-bold text-slate-700">Początek – data
                <input type="date" data-aneks-data-od value={oknoPrzygotujAneks.dataOd}
                  onChange={(e) => setOknoPrzygotujAneks({ ...oknoPrzygotujAneks, dataOd: e.target.value })}
                  className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
              </label>
              <label className="block text-xs font-bold text-slate-700">godzina
                <input type="time" data-aneks-godz-od value={oknoPrzygotujAneks.godzOd}
                  onChange={(e) => setOknoPrzygotujAneks({ ...oknoPrzygotujAneks, godzOd: e.target.value })}
                  className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
              </label>
              <label className="block text-xs font-bold text-slate-700">Koniec – data
                <input type="date" data-aneks-data-do value={oknoPrzygotujAneks.dataDo}
                  onChange={(e) => setOknoPrzygotujAneks({ ...oknoPrzygotujAneks, dataDo: e.target.value })}
                  className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
              </label>
              <label className="block text-xs font-bold text-slate-700">godzina
                <input type="time" data-aneks-godz-do value={oknoPrzygotujAneks.godzDo}
                  onChange={(e) => setOknoPrzygotujAneks({ ...oknoPrzygotujAneks, godzDo: e.target.value })}
                  className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
              </label>
            </div>
            <label className="block text-xs font-bold text-slate-700">Termin dopłaty reszty
              <input type="date" data-aneks-termin value={oknoPrzygotujAneks.terminDoplaty}
                onChange={(e) => setOknoPrzygotujAneks({ ...oknoPrzygotujAneks, terminDoplaty: e.target.value })}
                className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-2 text-sm" />
            </label>
            {bladAneksu && <p data-aneks-przygotuj-blad className="text-xs text-rose-700 font-bold">{bladAneksu}</p>}
            <div className="flex flex-wrap gap-2 justify-end">
              <button type="button" onClick={() => { setOknoPrzygotujAneks(null); setBladAneksu(null); }}
                className="px-3 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-black">Anuluj</button>
              <button type="button" data-aneks-przygotuj-zapisz disabled={przygotowujeAneks}
                onClick={async () => {
                  const o = oknoPrzygotujAneks;
                  if (!o.wzorId || !o.dataOd || !o.godzOd || !o.dataDo || !o.godzDo || !o.terminDoplaty) {
                    setBladAneksu("Uzupełnij wzór, daty, godziny i termin dopłaty.");
                    return;
                  }
                  setPrzygotowujeAneks(true);
                  setBladAneksu(null);
                  try {
                    const { data, error } = await supabase.rpc("wydarzenie_aneks_przygotuj", {
                      p_wydarzenie_id: selectedEvent.id, p_wzor_id: Number(o.wzorId),
                      p_data_od: o.dataOd, p_godz_od: o.godzOd, p_data_do: o.dataDo, p_godz_do: o.godzDo,
                      p_termin_doplaty: o.terminDoplaty,
                    });
                    if (error) throw new Error(error.message);
                    const w = data as { ok?: boolean; powod?: string; nowe?: number; bez_zmian?: number } | null;
                    if (!w?.ok) { setBladAneksu(w?.powod || "Nie udało się przygotować aneksu."); return; }
                    setOknoPrzygotujAneks(null);
                    alert(`Aneks przygotowany. Nowe aneksy do podpisu: ${w.nowe ?? 0}` + ((w.bez_zmian ?? 0) > 0 ? `, bez zmian (już podpisane): ${w.bez_zmian}` : "") + ".");
                    fetchData();
                  } catch (err) {
                    setBladAneksu(err instanceof Error ? err.message : "Nie udało się przygotować aneksu.");
                  } finally {
                    setPrzygotowujeAneks(false);
                  }
                }}
                className="px-3 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-black disabled:opacity-60">
                {przygotowujeAneks ? "Przygotowuję…" : "📝 Przygotuj aneks"}
              </button>
            </div>
          </div>
        </div>
      )}

      {oknoAneksu && (
        <AneksObozuPodpis
          supabase={supabase}
          aneksId={oknoAneksu.id}
          tytul={oknoAneksu.tytul}
          tryb="okno"
          onZamknij={() => { setOknoAneksu(null); fetchData(); }}
        />
      )}

      {previewImage && (
        <div 
          onClick={() => setPreviewImage(null)} 
          className="fixed inset-0 bg-slate-950/95 z-[100] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md animate-in fade-in zoom-in-95 duration-200 cursor-zoom-out"
        >
          <button 
            onClick={() => setPreviewImage(null)} 
            className="absolute top-5 right-5 z-20 bg-white/10 hover:bg-white text-white hover:text-slate-950 w-12 h-12 rounded-full flex items-center justify-center transition-all shadow-2xl cursor-pointer font-black text-xl border border-white/20"
          >
            ✕
          </button>
          <div className="relative max-w-[95vw] max-h-[92vh] flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <img 
              src={previewImage} 
              alt="Powiększenie" 
              className="max-w-full max-h-[92vh] object-contain rounded-2xl shadow-2xl border border-white/10" 
            />
          </div>
        </div>
      )}

      {/* MODAL ADMINA: DODAJ / EDYTUJ WYDARZENIE */}
      {isAdminModalOpen && (
        <div className="fixed inset-0 bg-slate-950/75 z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-2xl sm:rounded-3xl max-w-3xl w-full p-4 sm:p-8 shadow-2xl relative border-2 border-sky-900 my-4 sm:my-8 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            
            <button 
              onClick={() => setIsAdminModalOpen(false)} 
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 bg-slate-100 hover:bg-slate-200 w-8 h-8 rounded-full flex items-center justify-center font-bold text-base cursor-pointer z-10 transition-colors"
            >
              ✕
            </button>
            
            <div className="mb-6 pr-8">
              <h3 className="font-black text-xl sm:text-2xl text-sky-950 leading-tight">
                {editingId ? "Edytuj wydarzenie" : "Kreator nowego wydarzenia"}
              </h3>
              <p className="text-xs sm:text-sm font-medium text-slate-500 mt-1">
                Uzupełnij informacje ogólne, termin zadatku i dopłaty oraz zarządzaj listą uczestników i statusem ich wpłat.
              </p>
              {!editingId && kopiaZ && (
                <div data-kopia-info className="mt-3 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl px-4 py-3 text-xs sm:text-sm font-medium leading-relaxed">
                  📋 <b>Kopia wydarzenia „{kopiaZ}”.</b> Skopiowano tytuł, ceny, opis, plakat, plan, zbiórkę, ekwipunek, opis strefy, wzór umowy
                  oraz teksty bonusu i koszulek. Ustaw nowe daty, terminy zadatku i dopłaty oraz pule cenowe.
                  Bonus za całość i koszulki są wyłączone – włącz je po ustawieniu nowych terminów. Stare wydarzenie się nie zmienia.
                </div>
              )}
            </div>

            <form onSubmit={handleSaveEvent} className="space-y-6">
              
              {/* PLAKAT GŁÓWNY */}
              <div className="space-y-2">
                <label className="font-bold text-slate-700 text-xs block uppercase">Plakat główny wydarzenia</label>
                <input type="file" ref={fileInputRef} onChange={handleImageUpload} accept="image/*" className="hidden" />
                
                <div 
                  onClick={() => fileInputRef.current?.click()} 
                  className="w-full h-36 bg-sky-50 border-2 border-dashed border-sky-200 rounded-2xl flex flex-col items-center justify-center cursor-pointer hover:bg-sky-100 transition-colors overflow-hidden relative"
                >
                  {form.grafika_url ? (
                    <>
                      <img src={form.grafika_url} className="w-full h-full object-cover opacity-60" alt="Preview" />
                      <div className="absolute inset-0 flex items-center justify-center font-bold text-sky-900 drop-shadow-md text-xs sm:text-sm bg-white/40">
                        Kliknij, aby zmienić zdjęcie
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="text-3xl mb-1">📸</span>
                      <span className="text-xs font-bold text-sky-700">Wybierz plakat z dysku</span>
                    </>
                  )}
                </div>
              </div>

              {/* STATUS WYŚWIETLANIA */}
              <div className="space-y-2">
                <label className="font-bold text-slate-700 text-xs block uppercase">Gdzie wyświetlić wydarzenie?</label>
                <div className="grid grid-cols-2 gap-2 sm:gap-4">
                  <label className={`flex items-center justify-center gap-2 py-3 rounded-xl border-2 cursor-pointer transition-all ${form.status === "wkrotce" ? "border-sky-500 bg-sky-50 text-sky-900" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                    <input type="radio" name="status" value="wkrotce" checked={form.status === "wkrotce"} onChange={() => setForm({...form, status: "wkrotce"})} className="hidden" />
                    <span className="font-black text-xs sm:text-sm">⏳ Wkrótce</span>
                  </label>
                  <label className={`flex items-center justify-center gap-2 py-3 rounded-xl border-2 cursor-pointer transition-all ${form.status === "planowane" ? "border-amber-500 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                    <input type="radio" name="status" value="planowane" checked={form.status === "planowane"} onChange={() => setForm({...form, status: "planowane"})} className="hidden" />
                    <span className="font-black text-xs sm:text-sm">📅 Planowane</span>
                  </label>
                </div>
              </div>

              {/* TYTUŁ */}
              <div className="space-y-1">
                <label className="font-bold text-slate-700 text-xs block uppercase">Tytuł wydarzenia</label>
                <input 
                  type="text" 
                  required 
                  value={form.tytul} 
                  onChange={(e) => setForm({...form, tytul: e.target.value})} 
                  placeholder="np. Obóz sportowy Świeradów-Zdrój" 
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" 
                />
              </div>

              {/* TERMINY WYJAZDU */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 text-xs block uppercase">Data rozpoczęcia</label>
                  <input 
                    type="date" 
                    required 
                    data-pole-daty="data_od"
                    value={form.data_od} 
                    onChange={(e) => setForm({...form, data_od: e.target.value})} 
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" 
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 text-xs block uppercase">Data zakończenia</label>
                  <input 
                    type="date" 
                    required 
                    data-pole-daty="data_do"
                    value={form.data_do} 
                    onChange={(e) => setForm({...form, data_do: e.target.value})} 
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" 
                  />
                </div>
              </div>

              {/* CENA, ZADATEK I TERMIN ZADATKU */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 text-xs block uppercase">Cena całkowita (kwota lub tekst)</label>
                  <input 
                    type="text" 
                    value={form.cena} 
                    onChange={(e) => setForm({...form, cena: e.target.value})} 
                    placeholder="np. 1080 PLN lub Według cennika" 
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" 
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 text-xs block uppercase">Zadatek (kwota)</label>
                  <input 
                    type="text" 
                    value={form.zadatek} 
                    onChange={(e) => setForm({...form, zadatek: e.target.value})} 
                    placeholder="np. 400 PLN" 
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" 
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 text-xs block uppercase">Zadatek płatny do</label>
                  <input 
                    type="date" 
                    data-pole-daty="zadatek_do"
                    value={form.zadatek_do} 
                    onChange={(e) => setForm({...form, zadatek_do: e.target.value})} 
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" 
                  />
                </div>
              </div>

              {/* DOPŁATA RESZTY KWOTY - WYLICZANA + TERMIN RESZTY */}
              <div className="p-4 bg-sky-50/70 rounded-2xl border border-sky-200 grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div className="space-y-1">
                  <label className="font-bold text-sky-950 text-xs block uppercase">
                    Pozostała kwota (wyliczona automatycznie)
                  </label>
                  <div className="w-full bg-white border border-sky-300 rounded-xl px-3 sm:px-4 py-2 text-xs sm:text-sm font-black text-sky-900 flex items-center justify-between">
                    <span>{formResztaKwoty}</span>
                    <span className="text-[10px] font-bold text-sky-600 bg-sky-100 px-2 py-0.5 rounded-md">Cena - Zadatek</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 text-xs block uppercase">
                    Termin płatności reszty kwoty
                  </label>
                  <input 
                    type="date" 
                    data-pole-daty="reszta_do"
                    value={form.reszta_do} 
                    onChange={(e) => setForm({...form, reszta_do: e.target.value})} 
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 sm:px-4 py-2 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500" 
                  />
                </div>
              </div>

              {/* SYSTEM ZACHĘCAJĄCY - PROGI CENOWE (EARLY BIRD) */}
              <div className="p-4 sm:p-5 bg-amber-50/70 rounded-2xl border border-amber-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="font-black text-amber-950 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <span>🏷️</span> System zachęcający — Pule cenowe (opcjonalnie)
                    </label>
                    <p className="text-[11px] text-amber-900/80 font-medium mt-0.5">
                      Ustal zakres dat (od – do), cenę lub tekst oraz liczbę miejsc. Próg automatycznie przekreśli się na kafelku po minięciu daty lub gdy liczba miejsc wyniesie 0.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddProgCenowy}
                    className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-3.5 py-2 rounded-xl text-xs transition-colors cursor-pointer shrink-0 shadow-xs"
                  >
                    + Dodaj próg cenowy
                  </button>
                </div>

                {form.progi_cenowe.length > 0 && (
                  <div className="space-y-2.5">
                    {form.progi_cenowe.map((prog, idx) => {
                      const isProgPast = Boolean(prog.data_do && prog.data_do < dzisiajStr);
                      const isProgZero = Number(prog.liczba_miejsc) <= 0;
                      const isUnavailable = isProgPast || isProgZero;

                      return (
                        <div
                          key={prog.id || idx}
                          className={`p-3 rounded-xl border grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end ${
                            isUnavailable ? "bg-slate-50 border-slate-200 opacity-75" : "bg-white border-amber-200"
                          }`}
                        >
                          <div className="sm:col-span-3 space-y-1">
                            <label className="font-bold text-slate-600 text-[10px] block uppercase">
                              Obowiązuje od
                            </label>
                            <input
                              type="date"
                              value={prog.data_od || ""}
                              onChange={(e) => handleUpdateProgCenowy(idx, "data_od", e.target.value)}
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
                            />
                          </div>

                          <div className="sm:col-span-3 space-y-1">
                            <label className="font-bold text-slate-600 text-[10px] block uppercase">
                              Obowiązuje do {isProgPast && <span className="text-rose-600">(minął)</span>}
                            </label>
                            <input
                              type="date"
                              required
                              value={prog.data_do}
                              onChange={(e) => handleUpdateProgCenowy(idx, "data_do", e.target.value)}
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
                            />
                          </div>

                          <div className="sm:col-span-3 space-y-1">
                            <label className="font-bold text-slate-600 text-[10px] block uppercase">
                              Cena lub tekst
                            </label>
                            <input
                              type="text"
                              required
                              value={prog.cena}
                              onChange={(e) => handleUpdateProgCenowy(idx, "cena", e.target.value)}
                              placeholder="np. 1000 PLN / Wkrótce"
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
                            />
                          </div>

                          <div className="sm:col-span-2 space-y-1">
                            <label className="font-bold text-slate-600 text-[10px] block uppercase">
                              Miejsca {isProgZero && <span className="text-rose-600">(0)</span>}
                            </label>
                            <input
                              type="number"
                              min={0}
                              required
                              value={prog.liczba_miejsc}
                              onChange={(e) => handleUpdateProgCenowy(idx, "liczba_miejsc", e.target.value === "" ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0))}
                              placeholder="np. 5"
                              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
                            />
                          </div>

                          <div className="sm:col-span-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => handleRemoveProgCenowy(idx)}
                              className="text-rose-500 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl px-2.5 py-2 text-xs font-black cursor-pointer transition-colors"
                              title="Usuń próg cenowy"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    <div className="text-[11px] text-amber-900 font-bold bg-white/80 border border-amber-200/80 px-3 py-2 rounded-xl flex items-center gap-2">
                      <span>ℹ️</span>
                      <span>Klubowiczom wyświetli się licznik do startu sprzedaży albo do końca puli, cena na jutro oraz pasek dostępności miejsc. Cena rośnie codziennie: różnica do ceny następnej puli jest dzielona na dni puli (do pełnej złotówki). Gdy pula wyprzeda się wcześniej, następna startuje od razu. Ostatnia pula ma stałą cenę – jeśli cena ma rosnąć do dnia wydarzenia, dodaj ostatni próg z datą wydarzenia i ceną docelową.</span>
                    </div>
                  </div>
                )}
              </div>

              {/* BONUS ZA OPŁACENIE CAŁOŚCI Z GÓRY */}
              <div className="p-4 sm:p-5 bg-emerald-50/70 rounded-2xl border border-emerald-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="font-black text-emerald-950 text-xs uppercase tracking-wider flex items-center gap-1.5">
                      <span>🎁</span> Bonus za opłacenie całości z góry
                    </label>
                    <p className="text-[11px] text-emerald-900/80 font-medium mt-0.5">
                      Włącz dodatkowy benefit dla osób, które opłacą całość kwoty we wskazanym przedziale czasu.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setForm(prev => ({ ...prev, pokaz_bonus_calosc: !prev.pokaz_bonus_calosc }))}
                    className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer shrink-0 border shadow-2xs ${
                      form.pokaz_bonus_calosc
                        ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700"
                        : "bg-white hover:bg-emerald-100 text-emerald-900 border-emerald-300"
                    }`}
                  >
                    {form.pokaz_bonus_calosc ? "🟢 Bonus aktywny (Wyłącz)" : "⚪ Włącz bonus"}
                  </button>
                </div>

                {form.pokaz_bonus_calosc && (
                  <div className="space-y-3 pt-1">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 text-[11px] block uppercase">
                        Opis benefitu za płatność całości
                      </label>
                      <input
                        type="text"
                        required
                        value={form.bonus_calosc_opis}
                        onChange={(e) => setForm({ ...form, bonus_calosc_opis: e.target.value })}
                        placeholder="np. Oficjalna koszulka obozowa gratis lub masaż regeneracyjny w cenie"
                        className="w-full bg-white border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-600 text-[11px] block uppercase">
                          Bonus obowiązuje od (opcjonalnie)
                        </label>
                        <input
                          type="date"
                          value={form.bonus_calosc_od}
                          onChange={(e) => setForm({ ...form, bonus_calosc_od: e.target.value })}
                          className="w-full bg-white border border-emerald-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="font-bold text-slate-600 text-[11px] block uppercase">
                          Bonus obowiązuje do (opcjonalnie)
                        </label>
                        <input
                          type="date"
                          value={form.bonus_calosc_do}
                          onChange={(e) => setForm({ ...form, bonus_calosc_do: e.target.value })}
                          className="w-full bg-white border border-emerald-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 text-[11px] block uppercase">
                        👕 Koszulka przy płatności całości – cena w zł (opcjonalnie)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        data-koszulka-bonus-cena
                        value={form.koszulka_bonus_cena}
                        onChange={(e) => setForm({ ...form, koszulka_bonus_cena: e.target.value })}
                        placeholder="np. 60"
                        className="w-full sm:w-48 bg-white border border-emerald-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                      <p className="text-[11px] text-emerald-900/80 font-medium">
                        Klubowicz płacący całość w terminie bonusu może zaznaczyć koszulkę (dla siebie i każdej swojej osoby) i od razu wybrać rozmiar – ta kwota doliczy się do ceny wyjazdu, a koszulka trafi do tabeli koszulek.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* UMOWA OBOZU (krok B): podpis w aplikacji przy zapisie, przed zapłatą */}
              {wzoryUmowObozu.length > 0 && (
                <div className="space-y-1 bg-sky-50 border border-sky-200 rounded-2xl p-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="font-bold text-slate-700 text-xs block uppercase">📄 Umowa przy zapisie</label>
                    <button type="button" data-wzory-umow-z-formularza onClick={() => setPokazWzoryUmow(true)}
                      className="text-[11px] font-bold text-sky-800 hover:text-sky-950 underline cursor-pointer">
                      ✏️ Dodaj / popraw wzory umów
                    </button>
                  </div>
                  <select
                    data-umowa-wzor
                    value={form.umowa_wzor_id}
                    onChange={(e) => setForm({ ...form, umowa_wzor_id: e.target.value })}
                    className="w-full bg-white border border-sky-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-sky-500"
                  >
                    <option value="">Bez umowy (zapis jak dotąd)</option>
                    {wzoryUmowObozu.filter(w => w.rodzaj !== "aneks" || String(w.id) === form.umowa_wzor_id).map(w => (
                      <option key={w.id} value={String(w.id)}>{w.tytul}</option>
                    ))}
                  </select>
                  <p className="text-[11px] text-sky-900/80 font-medium">
                    Z umową: klubowicz po rezerwacji miejsca podpisuje umowę w aplikacji (dane, treść, zgody) i dopiero potem płaci zadatek albo całość – online albo gotówką w klubie.
                    Cenę, zadatek i dane uczestnika wpisuje system.
                  </p>
                </div>
              )}

              {/* OPIS OGÓLNY */}
              <div className="space-y-1">
                <label className="font-bold text-slate-700 text-xs block uppercase">Opis ogólny wydarzenia (publiczny)</label>
                <textarea 
                  required 
                  value={form.opis} 
                  onChange={(e) => setForm({...form, opis: e.target.value})} 
                  placeholder="Wpisz punkty oferty, co zawiera cena, dla kogo jest wyjazd..." 
                  rows={4} 
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs sm:text-sm font-medium text-slate-700 focus:outline-none focus:border-sky-500 resize-none" 
                />
              </div>

              {/* ZARZĄDZANIE UCZESTNIKAMI */}
              <div className="p-4 sm:p-5 bg-sky-50/60 rounded-2xl border border-sky-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <label className="font-black text-sky-950 text-xs uppercase tracking-wider block">
                    👥 Lista uczestników & Płatności ({form.uczestnicy.length})
                  </label>
                  <div className="flex items-center gap-2 text-[10px] font-bold text-slate-600">
                    <span className="text-amber-800">🟡 Zadatek: {form.uczestnicy.filter(u => u.status_platnosci === "zadatek").length}</span>
                    <span className="text-emerald-800">🟢 Całość: {form.uczestnicy.filter(u => u.status_platnosci === "calosc").length}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <input 
                    type="text" 
                    value={klientSearch} 
                    onChange={(e) => setKlientSearch(e.target.value)} 
                    placeholder="🔍 Szukaj klubowicza z bazy po nazwisku..." 
                    className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-xs font-semibold focus:outline-none focus:border-sky-500" 
                  />
                  {klientSearch.length > 0 && (
                    <div className="max-h-40 overflow-y-auto bg-white border border-sky-200 rounded-xl p-2 space-y-1 shadow-md">
                      {filteredKlienci.slice(0, 10).map(k => (
                        <div 
                          key={k.id} 
                          onClick={() => handleAddParticipantFromDB(k)} 
                          className="p-2 hover:bg-sky-100 rounded-lg text-xs font-bold text-sky-950 flex justify-between items-center cursor-pointer transition-colors"
                        >
                          <span className="truncate pr-2">{k.imie} {k.nazwisko} <span className="text-slate-400 font-normal">({k.email || "brak e-mail"})</span></span>
                          <span className="text-emerald-600 font-black shrink-0">+ Dodaj</span>
                        </div>
                      ))}
                      {filteredKlienci.length === 0 && (
                        <div className="text-xs text-slate-400 p-2 text-center">Brak klubowiczów pasujących do wyszukiwania</div>
                      )}
                    </div>
                  )}
                </div>

                {/* Formularz dopisania ręcznego */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <input 
                    type="text" 
                    placeholder="Imię" 
                    value={manualImie} 
                    onChange={(e) => setManualImie(e.target.value)} 
                    className="w-full sm:flex-1 min-w-0 bg-white border border-sky-200 rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-sky-500" 
                  />
                  <input 
                    type="text" 
                    placeholder="Nazwisko" 
                    value={manualNazwisko} 
                    onChange={(e) => setManualNazwisko(e.target.value)} 
                    className="w-full sm:flex-1 min-w-0 bg-white border border-sky-200 rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-sky-500"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Cena (zł)"
                    aria-label="Cena dla dopisywanej osoby (zł)"
                    data-cena-nowej-osoby
                    value={manualCena}
                    onChange={(e) => setManualCena(e.target.value.replace(/[^\d.,]/g, ""))}
                    className="w-full sm:w-28 min-w-0 bg-white border border-sky-200 rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddManualParticipant}
                    className="w-full sm:w-auto bg-sky-900 hover:bg-sky-950 text-white font-bold px-4 py-2 rounded-xl text-xs cursor-pointer transition-colors shrink-0"
                  >
                    Dopisz
                  </button>
                </div>
                <p data-cena-nowej-osoby-info className="text-[10px] font-semibold text-slate-500 leading-snug">
                  Cena dla dopisywanej osoby (także klubowicza z wyszukiwarki) – podpowiadamy dzisiejszą cenę; puste pole = bez ceny.
                  Osoba zajmie miejsce w puli, a wpłatę zapiszesz przyciskiem 💵 na liście uczestników.
                </p>

                {/* Lista zapisanych */}
                {form.uczestnicy.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-sky-200/60 max-h-60 overflow-y-auto pr-1">
                    {form.uczestnicy.map((u, index) => {
                      const currentStatus: PaymentStatus = u.status_platnosci || "nieoplacone";
                      return (
                        <div key={index} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-sky-200 p-2.5 rounded-xl text-xs font-bold text-sky-950 shadow-sm">
                          <span className="truncate">{u.imie} {u.nazwisko}</span>
                          
                          <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                            {u.cena != null ? (
                              // osoba z ceną: status wynika z wpłat – zmiana tylko przyciskami na liście uczestników (💵 / ↩️)
                              // (W8: także nowa osoba dopisana z ceną – przyciski pojawią się po zapisaniu wydarzenia)
                              <span
                                data-status-formularz={u.rowId ?? "nowa"}
                                title="Wpłatę zapisujesz przyciskiem 💵, a cofasz przyciskiem ↩️ na liście uczestników (po zamknięciu formularza)."
                                className={`px-2 py-1 rounded-md text-[10px] font-black border ${
                                  currentStatus === "calosc" ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                    : currentStatus === "zadatek" ? "bg-amber-50 text-amber-800 border-amber-200"
                                    : "bg-slate-50 text-slate-600 border-slate-200"
                                }`}
                              >
                                {currentStatus === "calosc" ? "🟢 Całość" : currentStatus === "zadatek" ? "🟡 Zadatek" : "Oczekuje"}
                                {" "}· {formatCenaZl(Math.round(Number(u.wplacono ?? 0) * 100) / 100)} z {formatCenaZl(u.cena)}
                              </span>
                            ) : (
                            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 gap-0.5">
                              <button
                                type="button"
                                onClick={() => handleUpdateParticipantPayment(index, "nieoplacone")}
                                className={`px-2 py-1 rounded-md text-[10px] font-black cursor-pointer transition-all ${
                                  currentStatus === "nieoplacone" 
                                    ? "bg-slate-200 text-slate-800 shadow-xs" 
                                    : "text-slate-400 hover:text-slate-700"
                                }`}
                              >
                                Oczekuje
                              </button>
                              
                              <button
                                type="button"
                                onClick={() => handleUpdateParticipantPayment(index, "zadatek")}
                                className={`px-2 py-1 rounded-md text-[10px] font-black cursor-pointer transition-all ${
                                  currentStatus === "zadatek" 
                                    ? "bg-amber-500 text-slate-950 shadow-xs" 
                                    : "text-amber-700/60 hover:text-amber-800"
                                }`}
                              >
                                🟡 Zadatek
                              </button>

                              <button
                                type="button"
                                onClick={() => handleUpdateParticipantPayment(index, "calosc")}
                                className={`px-2 py-1 rounded-md text-[10px] font-black cursor-pointer transition-all ${
                                  currentStatus === "calosc" 
                                    ? "bg-emerald-600 text-white shadow-xs" 
                                    : "text-emerald-700/60 hover:text-emerald-800"
                                }`}
                              >
                                🟢 Całość
                              </button>
                            </div>
                            )}

                            <button
                              type="button"
                              onClick={() => handleRemoveParticipant(index)}
                              data-usun-uczestnika={u.rowId ?? ""}
                              className="text-rose-500 hover:text-rose-700 p-1 font-black cursor-pointer ml-1" 
                              title="Usuń uczestnika"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* SEKCJA: STREFA DLA ZAPISANYCH */}
              <div className="p-4 sm:p-5 bg-amber-500/10 rounded-2xl border border-amber-300 space-y-5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-lg sm:text-xl">🌟</span>
                    <label className="font-black text-amber-950 text-xs sm:text-sm uppercase tracking-wider block">
                      Strefa Uczestnika (Włączaj potrzebne opcje)
                    </label>
                  </div>
                  <p className="text-[11px] sm:text-xs text-amber-800 mt-0.5">Zaznacz checkboxy przy modułach, które mają być aktywne dla tego wydarzenia.</p>
                </div>

                {/* 0. KOSZULKI TRENINGOWE & ZAMÓWIENIA */}
                <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-indigo-200 space-y-4">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={form.pokaz_koszulki} 
                      onChange={(e) => setForm({...form, pokaz_koszulki: e.target.checked})} 
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0" 
                    />
                    <span className="font-black text-xs text-slate-800 uppercase tracking-wider">👕 Koszulki treningowe (zamówienia / rozmiary)</span>
                  </label>

                  {form.pokaz_koszulki && (
                    <div className="pl-0 sm:pl-7 space-y-4">
                      
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="font-bold text-slate-600 text-[11px] block uppercase">Cena koszulki</label>
                          <input 
                            type="text" 
                            value={form.koszulki_cena} 
                            onChange={(e) => setForm({...form, koszulki_cena: e.target.value})} 
                            placeholder="np. 110 PLN" 
                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500" 
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-slate-600 text-[11px] block uppercase">Zapisy i płatność do (termin)</label>
                          <input 
                            type="date" 
                            value={form.koszulki_termin} 
                            onChange={(e) => setForm({...form, koszulki_termin: e.target.value})} 
                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500" 
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="font-bold text-slate-600 text-[11px] block uppercase">Informacje / instrukcja zamawiania</label>
                        <textarea 
                          value={form.koszulki_opis} 
                          onChange={(e) => setForm({...form, koszulki_opis: e.target.value})} 
                          placeholder="Wpisz wytyczne (np. rozmiary, termin produkcji)..." 
                          rows={2} 
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:border-indigo-500 resize-none" 
                        />
                      </div>

                      {/* ZARZĄDZANIE OSOBAMI I ROZMIARAMI KOSZULEK (ADMIN) */}
                      <div className="p-4 bg-indigo-50/60 rounded-2xl border border-indigo-200 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                          <label className="font-black text-indigo-950 text-xs uppercase tracking-wider block">
                            👕 Lista zamówień koszulek ({form.koszulki_zamowienia?.length || 0})
                          </label>
                          <div className="text-[10px] font-bold text-indigo-900">
                            🟢 Opłacone: {(form.koszulki_zamowienia || []).filter(z => z.status_platnosci === "calosc").length} / {form.koszulki_zamowienia?.length || 0}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <input 
                            type="text" 
                            value={koszulkaKlientSearch} 
                            onChange={(e) => setKoszulkaKlientSearch(e.target.value)} 
                            placeholder="🔍 Szukaj klubowicza z bazy do zamówienia koszulki..." 
                            className="w-full bg-white border border-indigo-200 rounded-xl px-3.5 py-2 text-xs font-semibold focus:outline-none focus:border-indigo-500" 
                          />
                          {koszulkaKlientSearch.length > 0 && (
                            <div className="max-h-40 overflow-y-auto bg-white border border-indigo-200 rounded-xl p-2 space-y-1 shadow-md">
                              {filteredKoszulkaKlienci.slice(0, 10).map(k => (
                                <div 
                                  key={k.id} 
                                  onClick={() => handleAddKoszulkaFromDB(k)} 
                                  className="p-2 hover:bg-indigo-50 rounded-lg text-xs font-bold text-indigo-950 flex justify-between items-center cursor-pointer transition-colors"
                                >
                                  <span className="truncate pr-2">{k.imie} {k.nazwisko} <span className="text-slate-400 font-normal">({k.email || "brak e-mail"})</span></span>
                                  <span className="text-indigo-600 font-black shrink-0">+ Dodaj (Rozmiar: {koszulkaSelectedRozmiar})</span>
                                </div>
                              ))}
                              {filteredKoszulkaKlienci.length === 0 && (
                                <div className="text-xs text-slate-400 p-2 text-center">Brak klubowiczów</div>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center">
                          <input 
                            type="text" 
                            placeholder="Imię" 
                            data-koszulka-reczna-imie
                            value={koszulkaManualImie} 
                            onChange={(e) => setKoszulkaManualImie(e.target.value)} 
                            className="w-full sm:flex-1 min-w-0 bg-white border border-indigo-200 rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-indigo-500" 
                          />
                          <input 
                            type="text" 
                            placeholder="Nazwisko" 
                            value={koszulkaManualNazwisko} 
                            onChange={(e) => setKoszulkaManualNazwisko(e.target.value)} 
                            className="w-full sm:flex-1 min-w-0 bg-white border border-indigo-200 rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:border-indigo-500" 
                          />
                          <select
                            value={koszulkaSelectedRozmiar}
                            onChange={(e) => setKoszulkaSelectedRozmiar(e.target.value)}
                            className="bg-white border border-indigo-200 rounded-xl px-2.5 py-2 text-xs font-bold text-indigo-950 cursor-pointer focus:outline-none shrink-0"
                          >
                            <option value="XS">XS</option>
                            <option value="S">S</option>
                            <option value="M">M</option>
                            <option value="L">L</option>
                            <option value="XL">XL</option>
                            <option value="XXL">XXL</option>
                            <option value="3XL">3XL</option>
                          </select>
                          <select
                            value={koszulkaSelectedTyp}
                            onChange={(e) => setKoszulkaSelectedTyp(e.target.value)}
                            className="bg-white border border-indigo-200 rounded-xl px-2.5 py-2 text-xs font-bold text-indigo-950 cursor-pointer focus:outline-none shrink-0"
                          >
                            <option value="męska">Męska</option>
                            <option value="damska">Damska</option>
                            <option value="dziecięca">Dziecięca</option>
                            <option value="inna">Inna</option>
                          </select>
                          <button 
                            type="button" 
                            onClick={handleAddManualKoszulka} 
                            data-koszulka-reczna-dodaj
                            className="w-full sm:w-auto bg-indigo-900 hover:bg-indigo-950 text-white font-bold px-4 py-2 rounded-xl text-xs cursor-pointer transition-colors shrink-0"
                          >
                            Dopisz
                          </button>
                        </div>

                        {(form.koszulki_zamowienia || []).length > 0 && (
                          <div className="space-y-2 pt-2 border-t border-indigo-200/60 max-h-60 overflow-y-auto pr-1">
                            {(form.koszulki_zamowienia || []).map((z, index) => {
                              const currentStatus: KoszulkaPaymentStatus = z.status_platnosci || "nieoplacone";
                              return (
                                <div key={index} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-indigo-100 p-2.5 rounded-xl text-xs font-bold text-indigo-950 shadow-xs">
                                  <div className="flex items-center gap-2 truncate">
                                    <span className="truncate">{z.imie} {z.nazwisko}</span>
                                    <span className="bg-indigo-50 text-indigo-900 border border-indigo-200 px-1.5 py-0.5 rounded text-[10px] uppercase font-black shrink-0">
                                      {z.rozmiar} {z.typ && `• ${z.typ}`}
                                    </span>
                                  </div>
                                  
                                  <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                                    <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 gap-0.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const updated = [...(form.koszulki_zamowienia || [])];
                                          updated[index] = { ...updated[index], status_platnosci: "nieoplacone" };
                                          setForm({ ...form, koszulki_zamowienia: updated });
                                        }}
                                        className={`px-2 py-1 rounded-md text-[10px] font-black cursor-pointer transition-all ${
                                          currentStatus === "nieoplacone" 
                                            ? "bg-amber-500 text-slate-950 shadow-xs" 
                                            : "text-amber-800/60 hover:text-amber-900"
                                        }`}
                                      >
                                        Do wpłaty
                                      </button>
                                      
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const updated = [...(form.koszulki_zamowienia || [])];
                                          updated[index] = { ...updated[index], status_platnosci: "calosc" };
                                          setForm({ ...form, koszulki_zamowienia: updated });
                                        }}
                                        className={`px-2 py-1 rounded-md text-[10px] font-black cursor-pointer transition-all ${
                                          currentStatus === "calosc" 
                                            ? "bg-emerald-600 text-white shadow-xs" 
                                            : "text-emerald-700/60 hover:text-emerald-800"
                                        }`}
                                      >
                                        🟢 Opłacone
                                      </button>
                                    </div>

                                    <button 
                                      type="button" 
                                      onClick={() => handleRemoveKoszulkaZamowienie(index)} 
                                      className="text-rose-500 hover:text-rose-700 p-1 font-black cursor-pointer ml-1" 
                                      title="Usuń zamówienie"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="font-bold text-slate-600 text-[11px] block uppercase">Obrazek główny koszulki (Wizualizacja)</label>
                        <input type="file" ref={koszulkaMainFileInputRef} onChange={handleKoszulkaMainUpload} accept="image/*" className="hidden" />
                        
                        <div 
                          onClick={() => koszulkaMainFileInputRef.current?.click()} 
                          className="w-full h-24 bg-slate-50 border-2 border-dashed border-indigo-200 rounded-xl flex items-center justify-center cursor-pointer hover:bg-indigo-50/50 transition-colors overflow-hidden relative p-2"
                        >
                          {form.koszulki_grafika_glowna ? (
                            <div className="flex items-center gap-2 text-xs font-bold text-indigo-700 text-center">
                              <span>✅</span> Grafika główna wgrana (kliknij, aby zmienić)
                            </div>
                          ) : (
                            <div className="text-xs font-bold text-indigo-700 text-center">
                              👕 Kliknij, aby wgrać główne zdjęcie koszulki
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="font-bold text-slate-600 text-[11px] block uppercase">Tabele rozmiarów / dodatkowe warianty</label>
                        <input 
                          type="file" 
                          ref={koszulkaExtraFileInputRef} 
                          onChange={handleKoszulkaExtraUpload} 
                          accept="image/*" 
                          multiple 
                          className="hidden" 
                        />
                        <button 
                          type="button" 
                          onClick={() => koszulkaExtraFileInputRef.current?.click()} 
                          className="w-full py-2.5 bg-indigo-50 hover:bg-indigo-100 border-2 border-dashed border-indigo-300 rounded-xl font-bold text-xs text-indigo-900 transition-colors cursor-pointer flex items-center justify-center gap-2"
                        >
                          <span>📐</span> Dodaj tabele rozmiarów / warianty (wiele zdjęć)
                        </button>

                        {form.koszulki_grafiki.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                            {form.koszulki_grafiki.map((imgUrl, index) => (
                              <div key={index} className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50 h-24 group">
                                <img src={imgUrl} alt={`Rozmiar ${index + 1}`} className="w-full h-full object-cover" loading="lazy" />
                                <button 
                                  type="button" 
                                  onClick={() => handleRemoveKoszulkaExtraImage(index)} 
                                  className="absolute top-1 right-1 bg-rose-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-black shadow-md cursor-pointer hover:bg-rose-700 transition-colors"
                                >
                                  ✕
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                    </div>
                  )}
                </div>

                {/* 1. WHATSAPP */}
                <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-amber-200 space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={form.pokaz_whatsapp} 
                      onChange={(e) => setForm({...form, pokaz_whatsapp: e.target.checked})} 
                      className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0" 
                    />
                    <span className="font-black text-xs text-slate-800 uppercase tracking-wider">💬 Grupa WhatsApp</span>
                  </label>

                  {form.pokaz_whatsapp && (
                    <div className="pl-0 sm:pl-7 space-y-1">
                      <label className="font-bold text-slate-600 text-[11px] block uppercase">Link z zaproszeniem do grupy WhatsApp</label>
                      <input 
                        type="url" 
                        value={form.whatsapp_url} 
                        onChange={(e) => setForm({...form, whatsapp_url: e.target.value})} 
                        placeholder="https://chat.whatsapp.com/..." 
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-amber-500" 
                      />
                    </div>
                  )}
                </div>

                {/* 2. MIEJSCE ZBIÓRKI I GOOGLE MAPS */}
                <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-amber-200 space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={form.pokaz_zbiorka} 
                      onChange={(e) => setForm({...form, pokaz_zbiorka: e.target.checked})} 
                      className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0" 
                    />
                    <span className="font-black text-xs text-slate-800 uppercase tracking-wider">📍 Miejsce zbiórki & Nawigacja Google Maps</span>
                  </label>

                  {form.pokaz_zbiorka && (
                    <div className="pl-0 sm:pl-7 space-y-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-600 text-[11px] block uppercase">Opis miejsca i czas zbiórki</label>
                        <input 
                          type="text" 
                          value={form.zbiorka} 
                          onChange={(e) => setForm({...form, zbiorka: e.target.value})} 
                          placeholder="np. Parking pod klubem, godz. 06:30" 
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-amber-500" 
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-600 text-[11px] block uppercase">Dokładny link do lokalizacji na Google Maps (opcjonalnie)</label>
                        <input 
                          type="url" 
                          value={form.google_maps_url} 
                          onChange={(e) => setForm({...form, google_maps_url: e.target.value})} 
                          placeholder="https://maps.app.goo.gl/... lub https://google.com/maps/..." 
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:border-amber-500" 
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. EKWIPUNEK */}
                <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-amber-200 space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={form.pokaz_ekwipunek} 
                      onChange={(e) => setForm({...form, pokaz_ekwipunek: e.target.checked})} 
                      className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0" 
                    />
                    <span className="font-black text-xs text-slate-800 uppercase tracking-wider">🎒 Co zabrać ze sobą (Ekwipunek / Checklista)</span>
                  </label>

                  {form.pokaz_ekwipunek && (
                    <div className="pl-0 sm:pl-7 space-y-1">
                      <textarea 
                        value={form.ekwipunek} 
                        onChange={(e) => setForm({...form, ekwipunek: e.target.value})} 
                        placeholder="- Buty do biegania w terenie&#10;- Strój kąpielowy i klapki&#10;- Wygodny strój sportowy"
                        rows={3} 
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:border-amber-500 resize-none" 
                      />
                    </div>
                  )}
                </div>

                {/* 4. SZCZEGÓŁOWY PLAN */}
                <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-amber-200 space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={form.pokaz_opis_strefy} 
                      onChange={(e) => setForm({...form, pokaz_opis_strefy: e.target.checked})} 
                      className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0" 
                    />
                    <span className="font-black text-xs text-slate-800 uppercase tracking-wider">📋 Szczegółowy plan wyjazdu & wytyczne</span>
                  </label>

                  {form.pokaz_opis_strefy && (
                    <div className="pl-0 sm:pl-7 space-y-1">
                      <textarea 
                        value={form.strefa_opis} 
                        onChange={(e) => setForm({...form, strefa_opis: e.target.value})} 
                        placeholder="Harmonogram poszczególnych dni, wytyczne, podział pokoi..." 
                        rows={3} 
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:border-amber-500 resize-none" 
                      />
                    </div>
                  )}
                </div>

                {/* 5. WIELE OBRAZKÓW PLANU WYJAZDU */}
                <div className="bg-white p-3.5 sm:p-4 rounded-xl border border-amber-200 space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={form.pokaz_plan_grafika} 
                      onChange={(e) => setForm({...form, pokaz_plan_grafika: e.target.checked})} 
                      className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer shrink-0" 
                    />
                    <span className="font-black text-xs text-slate-800 uppercase tracking-wider">🗺️ Wiele grafik / plakatów planu wyjazdu</span>
                  </label>

                  {form.pokaz_plan_grafika && (
                    <div className="pl-0 sm:pl-7 space-y-3">
                      <input 
                        type="file" 
                        ref={planFileInputRef} 
                        onChange={handlePlanImagesUpload} 
                        accept="image/*" 
                        multiple 
                        className="hidden" 
                      />
                      <button 
                        type="button" 
                        onClick={() => planFileInputRef.current?.click()} 
                        className="w-full py-3 bg-amber-50 hover:bg-amber-100 border-2 border-dashed border-amber-300 rounded-xl font-bold text-xs text-amber-900 transition-colors cursor-pointer flex items-center justify-center gap-2"
                      >
                        <span>📁</span> Wybierz i dodaj zdjęcia planu (możesz zaznaczyć kilka)
                      </button>

                      {form.plan_grafiki.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                          {form.plan_grafiki.map((imgUrl, index) => (
                            <div key={index} className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50 h-24 group">
                              <img src={imgUrl} alt={`Plan ${index + 1}`} className="w-full h-full object-cover" loading="lazy" />
                              <button 
                                type="button" 
                                onClick={() => handleRemovePlanImage(index)} 
                                className="absolute top-1 right-1 bg-rose-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-black shadow-md cursor-pointer hover:bg-rose-700 transition-colors"
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

              </div>

              {(sprawdzenieDat.bledy.length > 0 || sprawdzenieDat.ostrzezenia.length > 0) && (
                <div className="space-y-2">
                  {sprawdzenieDat.bledy.length > 0 && (
                    <div data-bledy-dat className="bg-rose-50 border border-rose-300 text-rose-900 rounded-xl p-3 text-xs font-bold space-y-1">
                      <div className="uppercase text-[10px] font-black text-rose-700">Popraw daty – bez tego nie zapiszesz</div>
                      {sprawdzenieDat.bledy.map((b, i) => <div key={i}>• {b}</div>)}
                    </div>
                  )}
                  {sprawdzenieDat.ostrzezenia.length > 0 && (
                    <div data-ostrzezenia-dat className="bg-amber-50 border border-amber-300 text-amber-900 rounded-xl p-3 text-xs font-bold space-y-1">
                      <div className="uppercase text-[10px] font-black text-amber-700">Sprawdź daty</div>
                      {sprawdzenieDat.ostrzezenia.map((b, i) => <div key={i}>• {b}</div>)}
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 flex flex-col-reverse sm:flex-row gap-3">
                <button type="button" onClick={() => setIsAdminModalOpen(false)} className="w-full sm:flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer text-sm">
                  Anuluj
                </button>
                <button 
                  type="submit" 
                  disabled={isSaving} 
                  className={`w-full sm:flex-1 bg-amber-500 hover:bg-amber-600 text-slate-900 font-black px-4 py-3 rounded-xl transition-colors shadow-sm uppercase tracking-wider cursor-pointer text-sm flex items-center justify-center gap-2 ${isSaving ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  {isSaving ? "Zapisywanie..." : "Zapisz do bazy"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isAdmin && pokazWzoryUmow && (
        <WzoryUmowObozu supabase={supabase} onZamknij={() => setPokazWzoryUmow(false)} onZmiana={wczytajWzoryUmow} />
      )}

    </div>
  );
}
