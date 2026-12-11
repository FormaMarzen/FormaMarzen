/* eslint-disable @typescript-eslint/no-explicit-any -- pdfmake nie ma typów w projekcie (jak w umowaPdf.ts) */
// Umowa obozu (wydarzenia) podpisywana w aplikacji przy zapisie – przed zapłatą.
// Zasady i zapis są w bazie: supabase/migrations/20261231220000_wydarzenia_umowa_obozu.sql
// (tabela wydarzenia_umowy, wzory w wydarzenia_umowy_wzory). Umowy 12M są osobno (src/lib/umowy.ts).

import { OSWIADCZENIE_DANE, cenaPL, dataICzasPL } from './umowy';
import { opisWImieniu, type WImieniu } from './kontoRodzinne';

export type StatusUmowyObozu = 'do_podpisu' | 'podpisana' | 'wygasla' | 'zastapiona' | 'rozwiazana';

export type UmowaObozu = {
  id: number;
  wydarzenie_id: number | null;
  uczestnik_id: number | null;
  klient_id: number | null;
  wzor_id: number;
  status: StatusUmowyObozu;
  cena: number | string;
  zadatek: number | string | null;
  szczegoly?: {
    tytul?: string; bonus?: string; cena_opis?: string | null; koszulka?: { rozmiar?: string; typ?: string; cena?: number } | null;
    // krok C: umowa dodatkowej osoby podpisywana przez link
    osoba?: { imie?: string; nazwisko?: string } | null; podpis_przez_link?: boolean; podpisal_opiekun?: string; brak_podpisu?: boolean;
  } | null;
  utworzono_at: string;
  status_zmiana_at?: string | null;
  dane_uczestnika?: { imie?: string; nazwisko?: string; email?: string; pesel?: string; nr_dowodu?: string; adres?: string;
    opiekun?: { imie?: string; nazwisko?: string } | null } | null;
  tresc?: string | null;
  tresc_sha256?: string | null;
  zgoda_umowa?: boolean | null;
  zgoda_zadatek?: boolean | null;
  oswiadczenie_dane_prawdziwe?: boolean | null;
  podpisano_at?: string | null;
  podpis_email?: string | null;
  podpis_ip?: string | null;
  podpis_urzadzenie?: string | null;
  /** konto rodzinne: kto podpisał, będąc przełączonym na konto właściciela (ustawia baza) */
  w_imieniu?: WImieniu | null;
};

/** Wynik wydarzenie_umowa_przygotuj (baza). */
export type PrzygotowanieUmowyObozu = {
  ok: boolean;
  powod?: string;
  wymagana?: boolean;
  podpisana?: boolean;
  umowa?: UmowaObozu;
  tresc?: string | null;
  rezerwacja_do?: string | null;
};

// Kolumny do list (bez treści – treść pobierana dopiero do PDF)
export const KOLUMNY_UMOWY_OBOZU = 'id, wydarzenie_id, uczestnik_id, klient_id, wzor_id, status, cena, zadatek, szczegoly, '
  + 'utworzono_at, status_zmiana_at, podpisano_at';

// Treść trzech zgód – ta sama na ekranie i w PDF.
export const ZGODA_UMOWA_OBOZU = 'Zapoznałem(-am) się z treścią umowy o uczestnictwo w zgrupowaniu sportowym i akceptuję ją, '
  + 'w tym oświadczenie o stanie zdrowia (§ 4) i zgodę na wizerunek (§ 5).';
export const ZGODA_ZADATEK_OBOZU = 'Wiem, że zadatek nie podlega zwrotowi, jeśli zrezygnuję z udziału (§ 3 ust. 1), '
  + 'a bez wpłaty zadatku w terminie umowa wygasa (§ 2 ust. 2).';
export { OSWIADCZENIE_DANE };
// Oświadczenie przy podpisie przez link (dodatkowa osoba bez konta; za osobę niepełnoletnią podpisuje opiekun)
export const OSWIADCZENIE_DANE_LINK = 'Oświadczam, że podane dane (PESEL, numer dowodu osobistego, adres) są prawdziwe i dotyczą '
  + 'uczestnika umowy, a jeśli uczestnik jest niepełnoletni – że jestem jego rodzicem lub opiekunem prawnym.';
export const OPIEKUN_OBOZU = 'Podpisuję umowę jako rodzic / opiekun prawny niepełnoletniego uczestnika.';

/** Link do podpisu umowy przez dodatkową osobę (bez logowania). */
export const linkUmowyObozu = (token: string, origin?: string) =>
  `${origin || (typeof window !== 'undefined' ? window.location.origin : 'https://forma-marzen.vercel.app')}/umowa-obozu/${token}`;

/** Umowa dodatkowej osoby – wynik wydarzenie_linki_moje (baza). */
export type LinkUmowyObozu = {
  umowa_id: number;
  uczestnik_id: number | null;
  osoba?: { imie?: string; nazwisko?: string } | null;
  status: StatusUmowyObozu;
  wazny_do?: string | null;
  podpisano_at?: string | null;
  token?: string | null;
  przepadlo?: number | string | null;
  do_zwrotu?: number | string | null;
  zwrot_at?: string | null;
  // krok D: ostatni aktualny aneks tej osoby (czeka na podpis albo podpisany)
  aneks?: { id: number; numer: number; status: 'do_podpisu' | 'podpisany'; podpisano_at?: string | null } | null;
};

export const NAZWA_STATUSU_UMOWY_OBOZU: Record<StatusUmowyObozu, string> = {
  do_podpisu: 'czeka na podpis',
  podpisana: 'podpisana',
  wygasla: 'wygasła',
  zastapiona: 'zastąpiona nową',
  rozwiazana: 'rozwiązana',
};

function nazwaPliku(u: UmowaObozu): string {
  const kto = [u.dane_uczestnika?.imie, u.dane_uczestnika?.nazwisko].filter(Boolean).join('_') || 'uczestnik';
  const czysty = kto.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/[^A-Za-z0-9_-]+/g, '_');
  return `Umowa_obozu_${u.id}_${czysty}.pdf`;
}

/** PDF podpisanej umowy obozu: treść dokładnie taka, jaką klubowicz podpisał + potwierdzenie zawarcia w aplikacji. */
export async function pdfUmowyObozu(u: UmowaObozu): Promise<{ nazwa: string; blob: Blob }> {
  if (!u.tresc || !u.podpisano_at) throw new Error('PDF jest dostępny dopiero po podpisaniu umowy.');
  const modPdf: any = await import('pdfmake/build/pdfmake');
  const modFonty: any = await import('pdfmake/build/vfs_fonts');
  const pdfMake = modPdf.default || modPdf;
  const vfs = modFonty.default || modFonty;
  if (typeof pdfMake.addVirtualFileSystem === 'function') pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;

  const content: any[] = [];
  u.tresc.split('\n').forEach((linia, i) => {
    const t = linia.trim();
    if (!t) { content.push({ text: ' ', fontSize: 4 }); return; }
    if (i === 0) { content.push({ text: t, style: 'tytul' }); return; }
    if (/^§\s*\d/.test(t)) { content.push({ text: t, style: 'paragraf' }); return; }
    content.push({ text: t, margin: [0, 0, 0, 2] });
  });

  const kto = [u.dane_uczestnika?.imie, u.dane_uczestnika?.nazwisko].filter(Boolean).join(' ');
  const przezLink = !!u.szczegoly?.podpis_przez_link;
  const opiekun = u.szczegoly?.podpisal_opiekun
    || [u.dane_uczestnika?.opiekun?.imie, u.dane_uczestnika?.opiekun?.nazwisko].filter(Boolean).join(' ');
  const wiersz = (a: string, b: string) => [{ text: a, color: '#475569' }, { text: b || '—', bold: true }];
  content.push(
    { text: 'Potwierdzenie zawarcia umowy w aplikacji Forma Marzeń', style: 'sekcja' },
    {
      table: {
        widths: [150, '*'],
        body: [
          wiersz('Uczestnik', kto),
          ...(opiekun ? [wiersz('W imieniu małoletniego podpisał(a)', `${opiekun} (rodzic / opiekun prawny)`)] : []),
          wiersz('Wydarzenie', u.szczegoly?.tytul || ''),
          wiersz('Cena udziału', cenaPL(u.cena)),
          wiersz('Zadatek', u.zadatek != null ? cenaPL(u.zadatek) : '—'),
          wiersz('Zawarta (czas serwera)', dataICzasPL(u.podpisano_at)),
          wiersz('Konto w aplikacji', przezLink ? (u.podpis_email || 'bez logowania (link)') : (u.podpis_email || '')),
          ...(opisWImieniu(u.w_imieniu) ? [wiersz('Podpisał(a) przez konto rodzinne', opisWImieniu(u.w_imieniu) || '')] : []),
          wiersz('Adres IP', u.podpis_ip || ''),
          wiersz('Urządzenie', u.podpis_urzadzenie || ''),
          wiersz('Numer umowy / wzór', `${u.id} / wzór nr ${u.wzor_id}`),
          wiersz('Skrót treści (SHA-256)', u.tresc_sha256 || ''),
        ],
      },
      layout: 'lightHorizontalLines',
      fontSize: 8,
      margin: [0, 0, 0, 8],
    },
    { text: 'Zgody i oświadczenie zaznaczone przez Uczestnika przed zawarciem umowy:', bold: true, fontSize: 8.5, margin: [0, 0, 0, 3] },
    {
      ul: [
        `${u.zgoda_umowa ? 'TAK' : 'NIE'} – ${ZGODA_UMOWA_OBOZU}`,
        `${u.zgoda_zadatek ? 'TAK' : 'NIE'} – ${ZGODA_ZADATEK_OBOZU}`,
        `${u.oswiadczenie_dane_prawdziwe ? 'TAK' : 'NIE'} – ${przezLink ? OSWIADCZENIE_DANE_LINK : OSWIADCZENIE_DANE}`,
      ],
      fontSize: 8,
      margin: [0, 0, 0, 6],
    },
    { text: przezLink
        ? 'Umowa zawarta w formie dokumentowej (§ 6 ust. 2) przez kliknięcie przycisku „Zawieram umowę z obowiązkiem zapłaty” na stronie z jednorazowym linkiem przekazanym przez osobę, która zapisała Uczestnika i płaci za jego udział.'
        : 'Umowa zawarta w formie dokumentowej (§ 6 ust. 2) przez kliknięcie przycisku „Zawieram umowę z obowiązkiem zapłaty” po zalogowaniu na konto Uczestnika.',
      fontSize: 7.5, color: '#475569' },
  );

  const doc = {
    pageSize: 'A4',
    pageMargins: [40, 36, 40, 40],
    defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.15 },
    styles: {
      tytul: { fontSize: 12, bold: true, alignment: 'center', color: '#0C4A6E', margin: [0, 0, 0, 6] },
      paragraf: { fontSize: 9.5, bold: true, color: '#0C4A6E', margin: [0, 4, 0, 2] },
      sekcja: { fontSize: 10, bold: true, color: '#0C4A6E', margin: [0, 12, 0, 4] },
    },
    footer: (str: number, ile: number) => ({ text: `Umowa obozu nr ${u.id} • ${kto} • strona ${str} z ${ile}`, alignment: 'center', fontSize: 7, color: '#94A3B8' }),
    info: { title: `Umowa obozu – ${kto}`, author: 'Forma Marzeń' },
    content,
  };
  const blob: Blob = await new Promise(res => pdfMake.createPdf(doc).getBlob((b: Blob) => res(b)));
  return { nazwa: nazwaPliku(u), blob };
}

// ── Aneks do umowy obozu (krok D, 11.12.2026): dokładny termin i dopłata reszty ─────────────────────────────
// Zasady i zapis w bazie: supabase/migrations/20261231236000_wydarzenia_aneks.sql (tabela wydarzenia_aneksy).

export type StatusAneksuObozu = 'do_podpisu' | 'podpisany' | 'zastapiony' | 'anulowany';

export type AneksObozu = {
  id: number;
  umowa_id: number;
  wydarzenie_id: number | null;
  uczestnik_id: number | null;
  klient_id: number | null;
  platnik_id?: number | null;
  wzor_id: number;
  numer: number;
  status: StatusAneksuObozu;
  data_od: string;
  godz_od?: string | null;
  data_do: string;
  godz_do?: string | null;
  termin_doplaty?: string | null;
  szczegoly?: { tytul?: string; osoba?: { imie?: string; nazwisko?: string } | null; podpis_przez_link?: boolean; podpisal_opiekun?: string } | null;
  utworzono_at: string;
  status_zmiana_at?: string | null;
  dane_uczestnika?: UmowaObozu['dane_uczestnika'];
  reszta?: number | string | null;
  tresc?: string | null;
  tresc_sha256?: string | null;
  zgoda_aneks?: boolean | null;
  podpisano_at?: string | null;
  podpis_email?: string | null;
  podpis_ip?: string | null;
  /** true: kopia ze strony z linkiem – PESEL, dowód i adres zakryte (pełna treść zostaje w klubie). */
  dane_zakryte?: boolean;
  podpis_urzadzenie?: string | null;
  /** konto rodzinne: kto podpisał, będąc przełączonym na konto właściciela (ustawia baza) */
  w_imieniu?: WImieniu | null;
};

// Kolumny do list (bez treści – treść pobierana dopiero do PDF)
export const KOLUMNY_ANEKSU_OBOZU = 'id, umowa_id, wydarzenie_id, uczestnik_id, klient_id, platnik_id, wzor_id, numer, status, '
  + 'data_od, godz_od, data_do, godz_do, termin_doplaty, szczegoly, utworzono_at, podpisano_at';

export const ZGODA_ANEKS_OBOZU = 'Zapoznałem(-am) się z treścią aneksu (dokładny termin wydarzenia i termin dopłaty reszty) i akceptuję go.';
export const OPIEKUN_ANEKS_OBOZU = 'Podpisuję aneks jako rodzic / opiekun prawny niepełnoletniego uczestnika.';

const dataPL = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '');
const godzPL = (g?: string | null) => (g ? g.slice(0, 5) : '');

/** „29.06.2027 (godz. 15:00) – 02.07.2027 (godz. 10:00)” */
export function terminAneksuPL(a: { data_od?: string | null; godz_od?: string | null; data_do?: string | null; godz_do?: string | null }): string {
  const od = `${dataPL(a.data_od)}${a.godz_od ? ` (godz. ${godzPL(a.godz_od)})` : ''}`;
  const doo = `${dataPL(a.data_do)}${a.godz_do ? ` (godz. ${godzPL(a.godz_do)})` : ''}`;
  return `${od} – ${doo}`;
}
export { dataPL as dataAneksuPL };

/** PDF podpisanego aneksu: treść dokładnie taka, jaką uczestnik podpisał + potwierdzenie podpisu w aplikacji. */
export async function pdfAneksuObozu(a: AneksObozu): Promise<{ nazwa: string; blob: Blob }> {
  if (!a.tresc || !a.podpisano_at) throw new Error('PDF jest dostępny dopiero po podpisaniu aneksu.');
  const modPdf: any = await import('pdfmake/build/pdfmake');
  const modFonty: any = await import('pdfmake/build/vfs_fonts');
  const pdfMake = modPdf.default || modPdf;
  const vfs = modFonty.default || modFonty;
  if (typeof pdfMake.addVirtualFileSystem === 'function') pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;

  const content: any[] = [];
  a.tresc.split('\n').forEach((linia, i) => {
    const t = linia.trim();
    if (!t) { content.push({ text: ' ', fontSize: 4 }); return; }
    if (i === 0) { content.push({ text: t, style: 'tytul' }); return; }
    if (/^§\s*\d/.test(t)) { content.push({ text: t, style: 'paragraf' }); return; }
    content.push({ text: t, margin: [0, 0, 0, 2] });
  });

  const kto = [a.dane_uczestnika?.imie, a.dane_uczestnika?.nazwisko].filter(Boolean).join(' ');
  const przezLink = !!a.szczegoly?.podpis_przez_link;
  const opiekun = a.szczegoly?.podpisal_opiekun || '';
  const wiersz = (x: string, y: string) => [{ text: x, color: '#475569' }, { text: y || '—', bold: true }];
  content.push(
    { text: 'Potwierdzenie podpisania aneksu w aplikacji Forma Marzeń', style: 'sekcja' },
    {
      table: {
        widths: [150, '*'],
        body: [
          wiersz('Uczestnik', kto),
          ...(opiekun ? [wiersz('W imieniu małoletniego podpisał(a)', `${opiekun} (rodzic / opiekun prawny)`)] : []),
          wiersz('Wydarzenie', a.szczegoly?.tytul || ''),
          wiersz('Termin', terminAneksuPL(a)),
          wiersz('Pozostało do zapłaty', a.reszta != null ? cenaPL(a.reszta) : '—'),
          wiersz('Podpisany (czas serwera)', dataICzasPL(a.podpisano_at)),
          wiersz('Konto w aplikacji', przezLink ? (a.podpis_email || 'bez logowania (link)') : (a.podpis_email || '')),
          ...(opisWImieniu(a.w_imieniu) ? [wiersz('Podpisał(a) przez konto rodzinne', opisWImieniu(a.w_imieniu) || '')] : []),
          wiersz('Adres IP', a.podpis_ip || ''),
          wiersz('Urządzenie', a.podpis_urzadzenie || ''),
          wiersz('Aneks / umowa / wzór', `nr ${a.numer} (id ${a.id}) / umowa ${a.umowa_id} / wzór nr ${a.wzor_id}`),
          wiersz('Skrót treści (SHA-256)', a.tresc_sha256 || ''),
        ],
      },
      layout: 'lightHorizontalLines',
      fontSize: 8,
      margin: [0, 0, 0, 8],
    },
    { text: `${a.zgoda_aneks ? 'TAK' : 'NIE'} – ${ZGODA_ANEKS_OBOZU}`, fontSize: 8, margin: [0, 0, 0, 6] },
    { text: przezLink
        ? 'Aneks podpisany w formie dokumentowej (§ 6 ust. 2 Umowy) na stronie z linkiem przekazanym przez osobę, która zapisała Uczestnika.'
        : 'Aneks podpisany w formie dokumentowej (§ 6 ust. 2 Umowy) po zalogowaniu na konto Uczestnika.',
      fontSize: 7.5, color: '#475569' },
    ...(a.dane_zakryte ? [{
      text: 'Kopia ze strony z linkiem: PESEL, numer dowodu i adres są zakryte. Skrót SHA-256 dotyczy pełnej treści, którą przechowuje klub.',
      fontSize: 7.5, color: '#475569', margin: [0, 4, 0, 0],
    }] : []),
  );

  const doc = {
    pageSize: 'A4',
    pageMargins: [40, 36, 40, 40],
    defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.15 },
    styles: {
      tytul: { fontSize: 12, bold: true, alignment: 'center', color: '#0C4A6E', margin: [0, 0, 0, 6] },
      paragraf: { fontSize: 9.5, bold: true, color: '#0C4A6E', margin: [0, 4, 0, 2] },
      sekcja: { fontSize: 10, bold: true, color: '#0C4A6E', margin: [0, 12, 0, 4] },
    },
    footer: (str: number, ile: number) => ({ text: `Aneks nr ${a.numer} do umowy obozu nr ${a.umowa_id} • ${kto} • strona ${str} z ${ile}`, alignment: 'center', fontSize: 7, color: '#94A3B8' }),
    info: { title: `Aneks nr ${a.numer} – ${kto}`, author: 'Forma Marzeń' },
    content,
  };
  const blob: Blob = await new Promise(res => pdfMake.createPdf(doc).getBlob((b: Blob) => res(b)));
  const czysty = (kto || 'uczestnik').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/[^A-Za-z0-9_-]+/g, '_');
  return { nazwa: `Aneks_${a.numer}_umowa_${a.umowa_id}_${czysty}.pdf`, blob };
}
