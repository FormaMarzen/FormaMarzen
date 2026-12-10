// Dane do umowy (PESEL, numer dowodu osobistego, adres: ulica, kod pocztowy, miejscowość) – te same sprawdzenia co w bazie
// (supabase/migrations/20261217090000_dane_do_umowy.sql). Tu tylko po to, żeby od razu podpowiedzieć literówkę;
// ostatecznie sprawdza i zapisuje baza (funkcja dane_do_umowy_zapisz).

export type DaneDoUmowy = {
  klient_id: number;
  pesel: string;
  nr_dowodu: string;
  adres: string; // ulica i numer
  kod_pocztowy?: string | null;
  miejscowosc?: string | null;
  sprawdzone_at: string | null;
  sprawdzone_przez: string | null;
  zmieniono_at: string | null;
  zmienil: string | null;
};

export const oczyscPesel = (v: string) => String(v || '').replace(/\s/g, '');
export const oczyscDowod = (v: string) => String(v || '').replace(/[\s-]/g, '').toUpperCase();
export const oczyscAdres = (v: string) => String(v || '').trim().replace(/\s+/g, ' ');
/** Kod pocztowy: „72600” i „72 - 600” → „72-600”. */
export const oczyscKod = (v: string) => {
  const s = String(v || '').replace(/\s/g, '');
  return /^\d{5}$/.test(s) ? `${s.slice(0, 2)}-${s.slice(2)}` : s;
};
export const kodPoprawny = (v: string) => /^\d{2}-\d{3}$/.test(oczyscKod(v));

/** Czy dane mają pełny adres (kod pocztowy i miejscowość – od 10.12.2026 obowiązkowe). */
export const daneKompletne = (d: DaneDoUmowy | null | undefined) =>
  !!d && !!String(d.kod_pocztowy || '').trim() && !!String(d.miejscowosc || '').trim();

/** Pełny adres do wyświetlenia: „ul. Przykładowa 1, 72-600 Świnoujście”. */
export const adresPelny = (d: DaneDoUmowy | null | undefined) =>
  !d ? '' : [d.adres, [d.kod_pocztowy, d.miejscowosc].filter(Boolean).join(' ')].filter(x => String(x || '').trim()).join(', ');

/** Data urodzenia zapisana w PESEL-u (RRRR-MM-DD) albo null, gdy numer jej nie zawiera. */
export function peselDataUrodzenia(pesel: string): string | null {
  const p = oczyscPesel(pesel);
  if (!/^\d{11}$/.test(p)) return null;
  const r = Number(p.slice(0, 2));
  let m = Number(p.slice(2, 4));
  const d = Number(p.slice(4, 6));
  let stulecie: number;
  if (m >= 81 && m <= 92) { stulecie = 1800; m -= 80; }
  else if (m >= 1 && m <= 12) { stulecie = 1900; }
  else if (m >= 21 && m <= 32) { stulecie = 2000; m -= 20; }
  else if (m >= 41 && m <= 52) { stulecie = 2100; m -= 40; }
  else if (m >= 61 && m <= 72) { stulecie = 2200; m -= 60; }
  else return null;
  const rok = stulecie + r;
  const data = new Date(Date.UTC(rok, m - 1, d));
  if (data.getUTCFullYear() !== rok || data.getUTCMonth() !== m - 1 || data.getUTCDate() !== d) return null;
  return `${rok}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function peselPoprawny(pesel: string): boolean {
  const p = oczyscPesel(pesel);
  if (!/^\d{11}$/.test(p) || !peselDataUrodzenia(p)) return false;
  const wagi = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
  const suma = wagi.reduce((s, w, i) => s + Number(p[i]) * w, 0);
  return (10 - (suma % 10)) % 10 === Number(p[10]);
}

export function dowodPoprawny(numer: string): boolean {
  const v = oczyscDowod(numer);
  if (!/^[A-Z]{3}\d{6}$/.test(v)) return false;
  const wagi = [7, 3, 1, 9, 7, 3, 1, 7, 3];
  const suma = wagi.reduce((s, w, i) => {
    const z = v[i];
    const wartosc = z >= 'A' && z <= 'Z' ? z.charCodeAt(0) - 55 : Number(z);
    return s + wartosc * w;
  }, 0);
  return suma % 10 === 0;
}

const naPolska = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Pierwszy problem z danymi (po polsku) albo null, gdy wszystko wygląda dobrze. */
export function bladDanychDoUmowy(pesel: string, dowod: string, adres: string, urodziny?: string | null,
  kod?: string, miejscowosc?: string): string | null {
  if (!peselPoprawny(pesel)) return 'Nieprawidłowy numer PESEL – sprawdź, czy nie ma literówki.';
  const zPesel = peselDataUrodzenia(pesel) as string;
  const ur = String(urodziny || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ur) && ur !== zPesel) {
    return `PESEL nie zgadza się z datą urodzenia w profilu (z PESEL wychodzi ${naPolska(zPesel)}). Sprawdź PESEL albo datę urodzenia w „Mój profil”.`;
  }
  if (!dowodPoprawny(dowod)) return 'Nieprawidłowy numer dowodu osobistego (3 litery i 6 cyfr, np. ABC123456) – sprawdź, czy nie ma literówki.';
  const a = oczyscAdres(adres);
  if (a.length < 3 || a.length > 200) return 'Podaj ulicę i numer domu (albo samą miejscowość i numer, jeśli nie ma ulicy).';
  if (!kodPoprawny(kod || '')) return 'Podaj kod pocztowy w formacie 00-000 (np. 72-600).';
  const m = oczyscAdres(miejscowosc || '');
  if (m.length < 2 || m.length > 80) return 'Podaj miejscowość zamieszkania.';
  return null;
}

/** Czy PESEL zgadza się z datą urodzenia w profilu: true / false, null – brak daty w profilu. */
export function peselZgodnyZUrodzinami(pesel: string, urodziny?: string | null): boolean | null {
  const ur = String(urodziny || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ur)) return null;
  return peselDataUrodzenia(pesel) === ur;
}

export const dataICzas = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
