/* eslint-disable @typescript-eslint/no-explicit-any -- pdfmake nie ma typów w projekcie (jak w eksporcie HYROX) */
// PDF podpisanej umowy: treść dokładnie taka, jaką klubowicz podpisał (zapisana w bazie),
// potwierdzenie zawarcia w aplikacji (czas, konto, IP, urządzenie, skrót SHA-256, zgody)
// oraz – jeśli były – korekty danych po podpisie (stare → nowe, kto i kiedy).
// pdfmake jest już używany w eksporcie HYROX; wczytywany dopiero po kliknięciu „Pobierz PDF”.

import { opisWImieniu } from './kontoRodzinne';
import {
  NAZWA_RODZAJU,
  NAZWA_TYPU,
  OSWIADCZENIE_DANE,
  ZGODA_START,
  ZGODA_UMOWA,
  cenaPL,
  dataICzasPL,
  dataPL,
  nazwaPlikuUmowy,
  opisKorekty,
  type KorektaUmowy,
  type Umowa,
} from './umowy';

export async function pdfUmowy(u: Umowa, korekty: KorektaUmowy[] = []): Promise<{ nazwa: string; blob: Blob }> {
  if (u.status !== 'podpisana' || !u.tresc) throw new Error('PDF jest dostępny dopiero po podpisaniu umowy.');
  const modPdf: any = await import('pdfmake/build/pdfmake');
  const modFonty: any = await import('pdfmake/build/vfs_fonts');
  const pdfMake = modPdf.default || modPdf;
  const vfs = modFonty.default || modFonty;
  if (typeof pdfMake.addVirtualFileSystem === 'function') pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;

  const linie = u.tresc.split('\n');
  const content: any[] = [];
  linie.forEach((linia, i) => {
    const t = linia.trim();
    if (!t) { content.push({ text: ' ', fontSize: 4 }); return; }
    if (i === 0) { content.push({ text: t, style: 'tytul' }); return; }
    if (/^§\s*\d/.test(t)) { content.push({ text: t, style: 'paragraf' }); return; }
    content.push({ text: t, margin: [0, 0, 0, 2] });
  });

  const kto = [u.dane_uczestnika?.imie, u.dane_uczestnika?.nazwisko].filter(Boolean).join(' ');
  const wiersz = (a: string, b: string) => [{ text: a, color: '#475569' }, { text: b || '—', bold: true }];
  content.push(
    { text: 'Potwierdzenie zawarcia umowy w aplikacji Forma Marzeń', style: 'sekcja' },
    {
      table: {
        widths: [150, '*'],
        body: [
          wiersz('Uczestnik', kto),
          wiersz('Rodzaj umowy', `${NAZWA_RODZAJU[u.rodzaj] || u.rodzaj} (${NAZWA_TYPU[u.typ] || u.typ})`),
          wiersz('Okres', `${dataPL(u.data_od)} – ${dataPL(u.data_do)}`),
          wiersz('Opłata miesięczna', cenaPL(u.cena_miesieczna)),
          wiersz('Zawarta (czas serwera)', dataICzasPL(u.podpisano_at)),
          wiersz('Konto w aplikacji', u.podpis_email || ''),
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
        `${u.zgoda_umowa ? 'TAK' : 'NIE'} – ${ZGODA_UMOWA}`,
        `${u.zgoda_start_przed_14_dni ? 'TAK' : 'NIE'} – ${ZGODA_START}`,
        `${u.oswiadczenie_dane_prawdziwe ? 'TAK' : 'NIE'} – ${OSWIADCZENIE_DANE}`,
      ],
      fontSize: 8,
      margin: [0, 0, 0, 6],
    },
    { text: 'Umowa zawarta w formie elektronicznej przez kliknięcie przycisku „Zawieram umowę z obowiązkiem zapłaty” po zalogowaniu na konto Uczestnika.', fontSize: 7.5, color: '#475569' },
  );

  if (korekty.length > 0) {
    content.push({ text: 'Korekty danych Uczestnika po zawarciu umowy', style: 'sekcja' });
    content.push({ text: 'Treść umowy powyżej pozostaje bez zmian. Poniżej poprawki danych osobowych (np. literówka w numerze), z datą i osobą, która je wprowadziła.', fontSize: 7.5, color: '#475569', margin: [0, 0, 0, 4] });
    korekty.forEach(k => {
      content.push({
        stack: [
          { text: `${dataICzasPL(k.zmieniono_at)} – poprawił(a): ${k.zmienil && k.zmienil === u.podpis_email ? 'Uczestnik' : 'Klub (administrator)'}`, bold: true, fontSize: 8 },
          // czcionka PDF nie ma strzałki „→”
          ...opisKorekty(k).map(t => ({ text: t.replace(' → ', ' – zmieniono na: '), fontSize: 8, margin: [8, 0, 0, 0] })),
        ],
        margin: [0, 0, 0, 4],
      });
    });
  }

  const doc = {
    pageSize: 'A4',
    pageMargins: [40, 36, 40, 40],
    defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.15 },
    styles: {
      tytul: { fontSize: 12, bold: true, alignment: 'center', color: '#0C4A6E', margin: [0, 0, 0, 6] },
      paragraf: { fontSize: 9.5, bold: true, color: '#0C4A6E', margin: [0, 4, 0, 2] },
      sekcja: { fontSize: 10, bold: true, color: '#0C4A6E', margin: [0, 12, 0, 4] },
    },
    footer: (str: number, ile: number) => ({ text: `Umowa nr ${u.id} • ${kto} • strona ${str} z ${ile}`, alignment: 'center', fontSize: 7, color: '#94A3B8' }),
    info: { title: `Umowa 12M – ${kto}`, author: 'Forma Marzeń' },
    content,
  };
  const blob: Blob = await new Promise(res => pdfMake.createPdf(doc).getBlob((b: Blob) => res(b)));
  return { nazwa: nazwaPlikuUmowy(u), blob };
}

/** Pobranie pliku w przeglądarce. */
export function zapiszPlik(nazwa: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nazwa;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
