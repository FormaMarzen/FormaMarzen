/* eslint-disable @typescript-eslint/no-explicit-any -- dane karnetów to dowolny JSON z bazy */
// HISTORIA KARNETÓW KLUBOWICZA (dla administratora)
// Składa w jedną listę wszystko, co wiemy o karnetach klubowicza:
//  1) dziennik zmian z bazy (tabela karnety_historia_zmiany) – dane pewne od dnia uruchomienia dziennika,
//  2) zdjęcia stanu karnetów zapisane przy płatnościach Autopay – odtworzenie wcześniejszych okresów,
//  3) obecne karnety w profilu (z ich historią przedłużeń i zawieszeń),
//  4) globalną historię zawieszeń klubowicza.
// Funkcja jest "czysta" (bez zapytań do bazy) – dane podaje komponent zakładki.

export type ZdarzenieDziennika = {
  id?: number;
  karnet_id: string;
  czas: string;
  zdarzenie: 'stan_poczatkowy' | 'dodany' | 'zmiana' | 'usuniety' | string;
  nazwa?: string | null;
  wazny_do_przed?: string | null;
  wazny_do_po?: string | null;
  zawieszony_od?: string | null;
  zawieszony_do?: string | null;
  rata?: string | null;
  karnet?: any;
  kto?: string | null;
};

export type ZdjeciePlatnosci = {
  czas: string;
  typ?: string | null;
  karnety: any[];
};

export type Przedluzenie = {
  data: string | null;
  z: string | null;
  na: string | null;
  rata?: string | null;
  cena?: string | null;
  rabat?: string | null;
};

export type Zawieszenie = {
  od: string | null;
  do: string | null;
  dni: number | null;
  dniZDat: number | null;
  kto: string | null;
  status: string;
  waznoscPo: string | null;
  ostrzezenia: string[];
};

export type ZmianaKarnetu = {
  czas: string;
  opis: string[];
  kto: string | null;
};

export type HistoriaKarnetu = {
  klucz: string;
  nazwa: string;
  od: string | null;
  odOpis: string;
  do: string | null;
  status: 'aktywny' | 'oczekujacy' | 'nieoplacona_rata' | 'zakonczony' | 'usuniety';
  waznoscPrzyZakupie: string | null;
  usunietoDnia: string | null;
  ostatnioWidziany: string | null;
  rata: string | null;
  cena: string | null;
  umowa12M: boolean;
  przedluzenia: Przedluzenie[];
  zawieszenia: Zawieszenie[];
  zmiany: ZmianaKarnetu[];
  zDziennika: boolean;
};

const DATA_RE = /^\d{4}-\d{2}-\d{2}/;

// Aplikacja działa naprawdę od 1 września 2026 – wcześniejsze wpisy to okres testów, nie pokazujemy ich.
export const POCZATEK_HISTORII = '2026-09-01';

function granicaHistorii(dzis: string, miesiecyWstecz: number): string {
  const g = odejmijMiesiace(dzis, miesiecyWstecz);
  return g > POCZATEK_HISTORII ? g : POCZATEK_HISTORII;
}

export function dataWarszawa(iso: string | number | Date | null | undefined): string | null {
  if (iso === null || iso === undefined || iso === '') return null;
  const d = iso instanceof Date ? iso : new Date(iso);
  if (isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function czasWarszawa(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).format(d);
}

function tylkoData(v: any): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return DATA_RE.test(t) ? t.substring(0, 10) : null;
}

function kluczKarnetu(k: any): string {
  if (!k || typeof k !== 'object') return '?';
  if (k.id !== null && k.id !== undefined && k.id !== '') return String(k.id);
  return String(k.nazwa || '?');
}

function jakoTablica(v: any): any[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; }
  }
  return [];
}

function czyUmowa(k: any): boolean {
  if (!k) return false;
  if (k.isContract12M === true || k.isContract12M === 'true') return true;
  const nazwa = String(k.nazwa || '').toLowerCase();
  return nazwa.includes('umowa') || nazwa.includes('12m');
}

// Data rozpoczęcia zapisana w karnecie (karnety "oczekujące" mają ją w opisie statusu)
function jawnyStart(k: any): string | null {
  if (!k) return null;
  const bezposrednio = tylkoData(k.waznyOd) || tylkoData(k.wazny_od) || tylkoData(k.validFrom) || tylkoData(k.startDate);
  if (bezposrednio) return bezposrednio;
  if (typeof k.statusTekst === 'string') {
    const m = k.statusTekst.match(/wa[żz]ny\s+od:\s*(\d{4}-\d{2}-\d{2})/i);
    if (m) return m[1];
  }
  return null;
}

// Numer karnetu to zwykle chwila jego utworzenia (milisekundy) – z niego odczytujemy datę zakupu
function dataZNumeru(klucz: string, teraz: Date): string | null {
  if (!/^\d{13}$/.test(klucz)) return null;
  const ms = Number(klucz);
  if (ms < Date.UTC(2020, 0, 1) || ms > teraz.getTime() + 24 * 3600 * 1000) return null;
  return dataWarszawa(ms);
}

function dniMiedzy(od: string, doD: string): number {
  const a = Date.UTC(+od.slice(0, 4), +od.slice(5, 7) - 1, +od.slice(8, 10));
  const b = Date.UTC(+doD.slice(0, 4), +doD.slice(5, 7) - 1, +doD.slice(8, 10));
  return Math.round((b - a) / 86400000) + 1;
}

export function odejmijMiesiace(dataStr: string, miesiace: number): string {
  const r = +dataStr.slice(0, 4);
  const m = +dataStr.slice(5, 7) - 1 - miesiace;
  const d = +dataStr.slice(8, 10);
  const dt = new Date(Date.UTC(r, m, 1));
  const ostatni = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, ostatni));
  return dt.toISOString().slice(0, 10);
}

type Obserwacja = { czas: string; karnet: any; zrodlo: 'dziennik' | 'platnosc' | 'profil' };

type Zbior = {
  klucz: string;
  obserwacje: Obserwacja[];
  zdarzenia: ZdarzenieDziennika[];
  zawieszeniaSurowe: any[];
};

export function zbudujHistorieKarnetow(params: {
  obecneKarnety: any[];
  dziennik: ZdarzenieDziennika[];
  platnosci: ZdjeciePlatnosci[];
  historiaZawieszenKlienta?: any[];
  transakcje?: any[];
  emailKlienta?: string | null;
  czyAdmin?: (email: string) => boolean;
  teraz?: Date;
  miesiecyWstecz?: number;
}): HistoriaKarnetu[] {
  const teraz = params.teraz || new Date();
  const dzis = dataWarszawa(teraz) as string;
  const granica = granicaHistorii(dzis, params.miesiecyWstecz ?? 24);
  const emailKlienta = (params.emailKlienta || '').trim().toLowerCase();

  const zbiory = new Map<string, Zbior>();
  const zbior = (klucz: string): Zbior => {
    let z = zbiory.get(klucz);
    if (!z) {
      z = { klucz, obserwacje: [], zdarzenia: [], zawieszeniaSurowe: [] };
      zbiory.set(klucz, z);
    }
    return z;
  };

  // 1) zdjęcia stanu z płatności Autopay
  for (const p of params.platnosci || []) {
    for (const k of jakoTablica(p.karnety)) {
      if (!k || typeof k !== 'object') continue;
      zbior(kluczKarnetu(k)).obserwacje.push({ czas: p.czas, karnet: k, zrodlo: 'platnosc' });
    }
  }

  // 2) dziennik zmian
  const dziennik = [...(params.dziennik || [])].sort((a, b) => String(a.czas).localeCompare(String(b.czas)));
  for (const z of dziennik) {
    const klucz = String(z.karnet_id || '?');
    const s = zbior(klucz);
    s.zdarzenia.push(z);
    if (z.karnet && typeof z.karnet === 'object') {
      s.obserwacje.push({ czas: z.czas, karnet: z.karnet, zrodlo: 'dziennik' });
    }
  }

  // 3) obecne karnety
  const obecneKlucze = new Set<string>();
  const terazIso = teraz.toISOString();
  for (const k of jakoTablica(params.obecneKarnety)) {
    if (!k || typeof k !== 'object') continue;
    const klucz = kluczKarnetu(k);
    obecneKlucze.add(klucz);
    zbior(klucz).obserwacje.push({ czas: terazIso, karnet: k, zrodlo: 'profil' });
  }

  // 4) globalna historia zawieszeń (zawiera numer karnetu)
  const zawieszeniaBezKarnetu: any[] = [];
  for (const hz of jakoTablica(params.historiaZawieszenKlienta)) {
    if (!hz || typeof hz !== 'object') continue;
    const kid = hz.karnetId ?? hz.karnet_id;
    if (kid !== undefined && kid !== null && zbiory.has(String(kid))) {
      zbiory.get(String(kid))!.zawieszeniaSurowe.push(hz);
    } else {
      zawieszeniaBezKarnetu.push(hz);
    }
  }
  // zawieszenia bez numeru karnetu przypisujemy po nazwie (jeśli nazwa jest jednoznaczna)
  for (const hz of zawieszeniaBezKarnetu) {
    const nazwa = String(hz.karnetNazwa || hz.karnet || hz.nazwa || '').trim();
    if (!nazwa) continue;
    const pasujace = [...zbiory.values()].filter(z => z.obserwacje.some(o => String(o.karnet?.nazwa || '').trim() === nazwa));
    if (pasujace.length === 1) pasujace[0].zawieszeniaSurowe.push(hz);
  }

  // 5) zawieszenia opisane w historii transakcji (zawierają też nową datę ważności)
  const RE_ZAW = /Zawieszono karnet (.+?) w okresie (\d{4}-\d{2}-\d{2}) - (\d{4}-\d{2}-\d{2}) \((\d+) dni\)(?:\. Ważność wydłużono do (\d{4}-\d{2}-\d{2}))?/;
  for (const t of params.transakcje || []) {
    if (!t || t.typ_operacji !== 'zawieszenie_karnetu') continue;
    const m = String(t.opis || '').match(RE_ZAW);
    if (!m) continue;
    const nazwa = m[1].trim();
    const czas = String(t.created_at || '');
    let pasujace = [...zbiory.values()].filter(z => z.obserwacje.some(o => String(o.karnet?.nazwa || '').trim() === nazwa));
    if (pasujace.length > 1) {
      pasujace = pasujace.filter(z => {
        const czasy = z.obserwacje.map(o => o.czas).sort();
        const start = dataZNumeru(z.klucz, teraz);
        const poczatek = start ? `${start}T00:00:00` : czasy[0];
        return poczatek <= czas;
      });
      pasujace.sort((a, b) => b.klucz.localeCompare(a.klucz));
      pasujace = pasujace.slice(0, 1);
    }
    if (pasujace.length === 1) {
      pasujace[0].zawieszeniaSurowe.push({
        od: m[2], do: m[3], dni: Number(m[4]), kto: '🛡️ Administrator (wpis w transakcjach)', status: 'zakończone', waznoscPo: m[5] || null,
      });
    }
  }

  const opisKto = (kto: string | null | undefined): string | null => {
    if (!kto) return null;
    const k = kto.toLowerCase();
    if (k === 'system') return '🤖 System / płatność';
    if (params.czyAdmin && params.czyAdmin(k)) return '🛡️ Administrator';
    if (emailKlienta && k === emailKlienta) return '📱 Klubowicz (aplikacja)';
    return `📱 Aplikacja innego użytkownika (${kto})`;
  };

  const wynik: HistoriaKarnetu[] = [];

  for (const s of zbiory.values()) {
    if (s.obserwacje.length === 0 && s.zdarzenia.length === 0) continue;
    s.obserwacje.sort((a, b) => a.czas.localeCompare(b.czas));
    const ostatnia = s.obserwacje[s.obserwacje.length - 1]?.karnet || {};
    const pierwszaObs = s.obserwacje[0];
    const zDziennika = s.zdarzenia.length > 0;
    const jestObecny = obecneKlucze.has(s.klucz);
    const usuniecie = [...s.zdarzenia].reverse().find(z => z.zdarzenie === 'usuniety');
    const usunietyPoOstatnimDodaniu = !jestObecny && usuniecie;

    // DATA OD
    let od: string | null = null;
    let odOpis = '';
    for (const o of s.obserwacje) {
      const j = jawnyStart(o.karnet);
      if (j && (!od || j < od)) od = j;
    }
    if (od) {
      odOpis = 'data rozpoczęcia zapisana w karnecie';
    } else {
      const zNumeru = dataZNumeru(s.klucz, teraz);
      if (zNumeru) { od = zNumeru; odOpis = 'dzień zakupu / dodania karnetu'; }
      else if (pierwszaObs) { od = dataWarszawa(pierwszaObs.czas); odOpis = 'pierwszy zapis w systemie (dokładny początek nieznany)'; }
    }

    // DATA DO
    let doD: string | null = null;
    if (jestObecny) {
      doD = tylkoData(ostatnia.waznyDo);
    } else if (usuniecie) {
      doD = tylkoData(usuniecie.wazny_do_przed) || tylkoData(usuniecie.karnet?.waznyDo);
    }
    if (!doD) {
      // odtworzenie: najdalsza znana data ważności
      for (const o of s.obserwacje) {
        const w = tylkoData(o.karnet?.waznyDo);
        if (w && (!doD || w > doD)) doD = w;
      }
    }

    // PRZEDŁUŻENIA
    const przedluzeniaMap = new Map<string, Przedluzenie>();
    for (const o of s.obserwacje) {
      for (const p of jakoTablica(o.karnet?.historiaPrzedluzen)) {
        if (!p || typeof p !== 'object') continue;
        const klucz = `${p.data || ''}|${p.staraWaznosc || ''}|${p.nowaWaznosc || ''}`;
        if (!przedluzeniaMap.has(klucz)) {
          przedluzeniaMap.set(klucz, {
            data: tylkoData(p.data) || p.data || null,
            z: tylkoData(p.staraWaznosc),
            na: tylkoData(p.nowaWaznosc),
            rata: p.rata || null,
            cena: p.cena || null,
            rabat: p.rabat || null,
          });
        }
      }
    }
    const przedluzenia = [...przedluzeniaMap.values()].filter(p => !p.data || String(p.data) >= granica).sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')));

    // ZAWIESZENIA (z karnetu, z globalnej historii, z dziennika)
    const surowe: any[] = [];
    for (const o of s.obserwacje) surowe.push(...jakoTablica(o.karnet?.historiaZawieszen));
    surowe.push(...s.zawieszeniaSurowe);
    const zawMap = new Map<string, Zawieszenie>();
    const dodajZaw = (odZ: string | null, doZ: string | null, dni: any, kto: string | null, status: string, waznoscPo: string | null = null) => {
      if (!odZ) return;
      const klucz = `${odZ}|${doZ || ''}`;
      const istniejace = zawMap.get(klucz);
      const dniNum = dni !== undefined && dni !== null && dni !== '' && !isNaN(Number(dni)) ? Number(dni) : null;
      if (istniejace) {
        if (!istniejace.kto && kto) istniejace.kto = kto;
        if (istniejace.dni === null && dniNum !== null) istniejace.dni = dniNum;
        if (!istniejace.waznoscPo && waznoscPo) istniejace.waznoscPo = waznoscPo;
        return;
      }
      zawMap.set(klucz, {
        od: odZ,
        do: doZ,
        dni: dniNum,
        dniZDat: odZ && doZ && doZ >= odZ ? dniMiedzy(odZ, doZ) : null,
        kto,
        status,
        waznoscPo,
        ostrzezenia: [],
      });
    };
    for (const hz of surowe) {
      if (!hz || typeof hz !== 'object') continue;
      const odZ = tylkoData(hz.od) || tylkoData(hz.start_date) || tylkoData(hz.od_dnia);
      const doZ = tylkoData(hz.do) || tylkoData(hz.end_date) || tylkoData(hz.do_dnia) || tylkoData(hz.planowane_do);
      const kto = hz.kto ? String(hz.kto) : (hz.auto ? '🤖 System (automatyczne odwieszenie)' : null);
      const status = String(hz.status || (hz.auto ? 'zakończone' : '')).replace('zakonczone', 'zakończone');
      dodajZaw(odZ, doZ, hz.dni ?? hz.planowane_dni, kto, status, tylkoData(hz.waznoscPo));
    }
    // zawieszenie widoczne w samym karnecie (np. trwające)
    for (const o of s.obserwacje) {
      const odZ = tylkoData(o.karnet?.zawieszonyOd);
      if (odZ) {
        const doZ = tylkoData(o.karnet?.zawieszonyDo);
        const trwa = o.zrodlo === 'profil' && (!doZ || doZ >= dzis);
        dodajZaw(odZ, doZ, null, null, trwa ? 'trwa' : 'zapisane w karnecie');
      }
    }
    const zawieszenia = [...zawMap.values()].filter(z => String(z.do && z.do >= String(z.od) ? z.do : z.od) >= granica).sort((a, b) => String(a.od).localeCompare(String(b.od)));
    // sprawdzenie poprawności zawieszeń
    zawieszenia.forEach((z, i) => {
      if (z.od && z.do && z.do < z.od) z.ostrzezenia.push('data końca jest wcześniejsza niż data początku');
      if (z.dni !== null && z.dniZDat !== null && z.dni !== z.dniZDat) {
        z.ostrzezenia.push(`zapisano ${z.dni} dni, a z dat wychodzi ${z.dniZDat} dni`);
      }
      const nakladajace: string[] = [];
      zawieszenia.forEach((inne, j) => {
        if (i === j || !z.od || !inne.od) return;
        const koniecZ = z.do && z.do >= z.od ? z.do : z.od;
        const koniecI = inne.do && inne.do >= inne.od ? inne.do : inne.od;
        if (z.od <= koniecI && inne.od <= koniecZ) nakladajace.push(`${inne.od} – ${inne.do || '?'}`);
      });
      if (nakladajace.length) z.ostrzezenia.push(`nakłada się z: ${nakladajace.join(', ')}`);
      if (od && z.od && z.od < od) z.ostrzezenia.push('zaczyna się przed początkiem karnetu');
    });

    // ZMIANY Z DZIENNIKA (opisane po ludzku)
    const zmiany: ZmianaKarnetu[] = [];
    let poprzedni: any = null;
    for (const z of s.zdarzenia) {
      const k = z.karnet || {};
      const opis: string[] = [];
      if (z.zdarzenie === 'stan_poczatkowy') {
        opis.push(`Start dziennika – stan karnetu: ważny do ${k.waznyDo || '?'}${k.rata ? `, rata ${k.rata}` : ''}`);
      } else if (z.zdarzenie === 'dodany') {
        opis.push(`Dodano karnet „${z.nazwa || k.nazwa || ''}” – ważny do ${z.wazny_do_po || '?'}${z.rata ? `, rata ${z.rata}` : ''}`);
      } else if (z.zdarzenie === 'usuniety') {
        opis.push(`Usunięto karnet z profilu (był ważny do ${z.wazny_do_przed || '?'})`);
      } else {
        if ((z.wazny_do_przed || '') !== (z.wazny_do_po || '')) opis.push(`Ważność: ${z.wazny_do_przed || '?'} → ${z.wazny_do_po || '?'}`);
        if (poprzedni) {
          if ((poprzedni.rata || '') !== (k.rata || '')) opis.push(`Rata: ${poprzedni.rata || '–'} → ${k.rata || '–'}`);
          if ((poprzedni.nazwa || '') !== (k.nazwa || '')) opis.push(`Nazwa: ${poprzedni.nazwa || '–'} → ${k.nazwa || '–'}`);
          if ((poprzedni.zawieszonyOd || '') !== (k.zawieszonyOd || '') || (poprzedni.zawieszonyDo || '') !== (k.zawieszonyDo || '')) {
            opis.push(k.zawieszonyOd
              ? `Zawieszenie: od ${k.zawieszonyOd} do ${k.zawieszonyDo || 'odwołania'}`
              : `Odwieszono karnet (było: ${poprzedni.zawieszonyOd || '?'} – ${poprzedni.zawieszonyDo || '?'})`);
          }
          if ((poprzedni.blokadaDo || '') !== (k.blokadaDo || '')) opis.push(k.blokadaDo ? `Blokada do ${k.blokadaDo}` : 'Zdjęto blokadę');
          const hzPrzed = jakoTablica(poprzedni.historiaZawieszen).length;
          const hzPo = jakoTablica(k.historiaZawieszen).length;
          if (hzPrzed !== hzPo) opis.push(`Historia zawieszeń: ${hzPrzed} → ${hzPo} wpisów`);
          const hpPrzed = jakoTablica(poprzedni.historiaPrzedluzen).length;
          const hpPo = jakoTablica(k.historiaPrzedluzen).length;
          if (hpPrzed !== hpPo) opis.push(`Historia przedłużeń: ${hpPrzed} → ${hpPo} wpisów`);
        } else if (z.zawieszony_od) {
          opis.push(`Zawieszenie: od ${z.zawieszony_od} do ${z.zawieszony_do || 'odwołania'}`);
        }
        if (opis.length === 0) opis.push('Zmiana szczegółów karnetu');
      }
      zmiany.push({ czas: z.czas, opis, kto: opisKto(z.kto) });
      if (z.karnet) poprzedni = z.karnet;
    }

    let status: HistoriaKarnetu['status'];
    if (jestObecny) {
      const start = jawnyStart(ostatnia);
      if (String(ostatnia.statusTekst || '').includes('Oczekujący') || (start && start > dzis)) status = 'oczekujacy';
      else if (doD && doD < dzis) status = czyUmowa(ostatnia) ? 'nieoplacona_rata' : 'zakonczony';
      else status = 'aktywny';
    } else {
      status = usunietyPoOstatnimDodaniu ? 'usuniety' : 'zakonczony';
    }

    const ostatnioWidziany = s.obserwacje.length ? dataWarszawa(s.obserwacje[s.obserwacje.length - 1].czas) : null;

    // tylko ostatnie N miesięcy i nie wcześniej niż start aplikacji
    const koniecDoFiltra = doD || ostatnioWidziany || od;
    if (koniecDoFiltra && koniecDoFiltra < granica && !jestObecny) continue;
    const pierwszaWGranicy = !!pierwszaObs && (dataWarszawa(pierwszaObs.czas) || '') >= granica;

    wynik.push({
      klucz: s.klucz,
      nazwa: String(ostatnia.nazwa || usuniecie?.nazwa || s.zdarzenia[s.zdarzenia.length - 1]?.nazwa || 'Karnet'),
      od,
      odOpis,
      do: doD,
      status,
      waznoscPrzyZakupie: pierwszaWGranicy && pierwszaObs && pierwszaObs.zrodlo !== 'profil' && (s.zdarzenia[0]?.zdarzenie !== 'stan_poczatkowy' || pierwszaObs.zrodlo === 'platnosc')
        ? tylkoData(pierwszaObs.karnet?.waznyDo)
        : null,
      usunietoDnia: usuniecie && !jestObecny ? dataWarszawa(usuniecie.czas) : null,
      ostatnioWidziany,
      rata: ostatnia.rata || null,
      cena: ostatnia.cena || null,
      umowa12M: czyUmowa(ostatnia),
      przedluzenia,
      zawieszenia,
      zmiany,
      zDziennika,
    });
  }

  // najnowsze na górze
  wynik.sort((a, b) => String(b.do || b.od || '').localeCompare(String(a.do || a.od || '')));
  return wynik;
}

// Operacje z historii transakcji dotyczące karnetów (pomocniczo – tam, gdzie brak danych o datach)
const TYPY_KARNETOWE = [
  'zakup_karnetu', 'zakup_karnetu_autopay', 'zakup_umowy', 'zakup_umowy_autopay',
  'przedluzenie_karnetu', 'przedluzenie_karnetu_autopay', 'auto_przedluzenie_karnetu',
  'oplata_raty_12m', 'oplata_raty_12m_autopay', 'zawieszenie_karnetu', 'odwieszenie_karnetu',
  'edycja_karnetu', 'utrata_ciaglosci', 'bonus_zawieszenia_12m',
];

export function operacjeKarnetowe(transakcje: any[], miesiecyWstecz = 24, teraz = new Date()) {
  const granica = granicaHistorii(dataWarszawa(teraz) as string, miesiecyWstecz);
  const lista = (transakcje || [])
    .filter(t => t && TYPY_KARNETOWE.includes(String(t.typ_operacji || '')))
    .filter(t => (dataWarszawa(t.created_at) || '') >= granica)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  // te same automatyczne wpisy powtarzane wiele razy jednego dnia pokazujemy raz
  const wynik: { czas: string; typ: string; opis: string; kwota: any }[] = [];
  const widziane = new Set<string>();
  for (const t of lista) {
    const klucz = `${dataWarszawa(t.created_at)}|${t.typ_operacji}|${t.opis}`;
    if (widziane.has(klucz)) continue;
    widziane.add(klucz);
    wynik.push({ czas: t.created_at, typ: t.typ_operacji, opis: String(t.opis || ''), kwota: t.kwota });
  }
  return wynik.reverse();
}
