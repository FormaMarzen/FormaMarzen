// Prosty zapis pliku Excel (.xlsx) w przeglądarce – bez zewnętrznych bibliotek.
// Plik .xlsx to archiwum ZIP z kilkoma plikami XML; tu budujemy je ręcznie (ZIP bez kompresji).

export type StylKomorki = 'naglowek' | 'czas' | 'pogrubiony' | 'tytul' | 'wyroznienie';
export type Komorka = string | number | null | undefined | { v: string | number | null; s?: StylKomorki };
export type Arkusz = { nazwa: string; wiersze: Komorka[][]; szerokosci?: number[]; zamrozWierszy?: number };

const STYLE: Record<StylKomorki, number> = { naglowek: 1, czas: 2, pogrubiony: 3, tytul: 4, wyroznienie: 5 };

const xml = (s: string) => s
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function kolumna(n: number): string {
  let s = '';
  for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

function arkuszXml(a: Arkusz): string {
  const wiersze = a.wiersze.map((w, r) => {
    const komorki = w.map((k, c) => {
      const ref = `${kolumna(c)}${r + 1}`;
      const obj = k !== null && typeof k === 'object' ? k : { v: k as string | number | null | undefined };
      const s = 's' in obj && obj.s ? ` s="${STYLE[obj.s]}"` : '';
      const v = obj.v;
      if (v === null || v === undefined || v === '') return s ? `<c r="${ref}"${s}/>` : '';
      if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : '';
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${komorki}</row>`;
  }).join('');
  const zamroz = a.zamrozWierszy
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${a.zamrozWierszy}" topLeftCell="A${a.zamrozWierszy + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '';
  const kolumny = a.szerokosci?.length
    ? `<cols>${a.szerokosci.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${zamroz}${kolumny}<sheetData>${wiersze}</sheetData></worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="[h]:mm"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function nazwaArkusza(n: string, uzyte: Set<string>): string {
  let s = n.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Arkusz';
  for (let i = 2; uzyte.has(s.toLowerCase()); i++) s = `${s.slice(0, 28)} ${i}`;
  uzyte.add(s.toLowerCase());
  return s;
}

// ---------- ZIP (bez kompresji) ----------
const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = TABELA_CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

export function zip(pliki: { nazwa: string; dane: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const teraz = new Date();
  const czas = (teraz.getHours() << 11) | (teraz.getMinutes() << 5) | Math.floor(teraz.getSeconds() / 2);
  const data = ((teraz.getFullYear() - 1980) << 9) | ((teraz.getMonth() + 1) << 5) | teraz.getDate();
  const czesci: Uint8Array[] = [];
  const katalog: Uint8Array[] = [];
  let przesuniecie = 0;
  for (const p of pliki) {
    const nazwa = enc.encode(p.nazwa);
    const crc = crc32(p.dane);
    const lok = new DataView(new ArrayBuffer(30));
    lok.setUint32(0, 0x04034b50, true); lok.setUint16(4, 20, true); lok.setUint16(6, 0x0800, true); lok.setUint16(8, 0, true);
    lok.setUint16(10, czas, true); lok.setUint16(12, data, true); lok.setUint32(14, crc, true);
    lok.setUint32(18, p.dane.length, true); lok.setUint32(22, p.dane.length, true); lok.setUint16(26, nazwa.length, true); lok.setUint16(28, 0, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
    cen.setUint16(12, czas, true); cen.setUint16(14, data, true); cen.setUint32(16, crc, true);
    cen.setUint32(20, p.dane.length, true); cen.setUint32(24, p.dane.length, true); cen.setUint16(28, nazwa.length, true);
    cen.setUint16(30, 0, true); cen.setUint16(32, 0, true); cen.setUint16(34, 0, true); cen.setUint16(36, 0, true); cen.setUint32(38, 0, true);
    cen.setUint32(42, przesuniecie, true);
    czesci.push(new Uint8Array(lok.buffer), nazwa, p.dane);
    katalog.push(new Uint8Array(cen.buffer), nazwa);
    przesuniecie += 30 + nazwa.length + p.dane.length;
  }
  const rozmiarKat = katalog.reduce((a, b) => a + b.length, 0);
  const kon = new DataView(new ArrayBuffer(22));
  kon.setUint32(0, 0x06054b50, true); kon.setUint16(8, pliki.length, true); kon.setUint16(10, pliki.length, true);
  kon.setUint32(12, rozmiarKat, true); kon.setUint32(16, przesuniecie, true); kon.setUint16(20, 0, true);
  const wszystko = [...czesci, ...katalog, new Uint8Array(kon.buffer)];
  const wynik = new Uint8Array(wszystko.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const c of wszystko) { wynik.set(c, o); o += c.length; }
  return wynik;
}

// Cały skoroszyt jako bajty pliku .xlsx
export function skoroszyt(arkusze: Arkusz[]): Uint8Array {
  const enc = new TextEncoder();
  const uzyte = new Set<string>();
  const nazwy = arkusze.map(a => nazwaArkusza(a.nazwa, uzyte));
  const pliki = [
    { nazwa: '[Content_Types].xml', tekst: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${arkusze.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { nazwa: '_rels/.rels', tekst: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { nazwa: 'xl/workbook.xml', tekst: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nazwy.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { nazwa: 'xl/_rels/workbook.xml.rels', tekst: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${arkusze.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${arkusze.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { nazwa: 'xl/styles.xml', tekst: STYLES_XML },
    ...arkusze.map((a, i) => ({ nazwa: `xl/worksheets/sheet${i + 1}.xml`, tekst: arkuszXml(a) })),
  ];
  return zip(pliki.map(p => ({ nazwa: p.nazwa, dane: enc.encode(p.tekst) })));
}
