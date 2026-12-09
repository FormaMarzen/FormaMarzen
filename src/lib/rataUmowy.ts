// Opłacenie raty umowy 12M przez administratora (wpłata gotówką albo przelewem na konto klubu).
// Cena raty to cena zapisana na karnecie klubowicza (promocyjna, gdy ją ustawiono w „Edytuj karnet”,
// inaczej z cennika) – nie cena z aktualnego cennika. Rata +1, ważność i „opłacona do” = koniec następnego
// miesiąca (gdy umowa już wygasła – koniec bieżącego, jak przy opłacie przez klubowicza), zdjęcie blokady
// za brak wpłaty, wpis w historii przedłużeń karnetu i w historii operacji.
import type { SupabaseClient } from '@supabase/supabase-js';
import { krokPrzedluzenia } from './przedluzenieUmowy';

export type MetodaWplaty = 'gotowka' | 'przelew';
export type KlientRaty = { id: number; firstName?: string; lastName?: string };

export type KarnetUmowy = Record<string, unknown> & { id?: unknown; nazwa?: unknown; cena?: unknown; rata?: unknown; waznyDo?: unknown };

const liczba = (v: unknown): number => {
  const n = parseFloat(String(v ?? '').replace(',', '.').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const naTekst = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const dzisLokalnie = () => naTekst(new Date());

// koniec następnego miesiąca po obecnej ważności; gdy ważność już minęła – koniec bieżącego miesiąca
export function waznoscPoRacie(waznyDo?: unknown, dzis: string = dzisLokalnie()): string {
  const [ry, rm] = dzis.split('-').map(Number);
  const m = String(waznyDo ?? '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    const stara = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    if (stara >= dzis) return naTekst(new Date(Number(m[1]), Number(m[2]) + 1, 0));
  }
  return naTekst(new Date(ry, rm, 0));
}

export function rataUmowy(karnet: KarnetUmowy | null | undefined, cenaCennik?: number | null, dzis: string = dzisLokalnie()) {
  // podpisane przedłużenie umowy (krok 3): prorata albo rata 1 / 12 nowej umowy – kwota z umowy, nie z cennika
  const krok = krokPrzedluzenia(karnet);
  if (krok) {
    return {
      obecna: 0, max: parseInt(krok.rata.split('/')[1] || '12', 10) || 12, nastepna: krok.rata, oplaconaCalosc: false, cena: krok.cena, cenaCennik: null,
      promocyjna: false, nowaWaznosc: krok.waznyDo, opisPrzedluzenia: krok.opis,
    };
  }
  const rataTekst = String(karnet?.rata ?? '');
  const m = rataTekst.match(/(\d+)\s*\/\s*(\d+)/);
  const obecna = m ? Number(m[1]) : 0;
  const max = m ? Number(m[2]) : 12;
  const bonus = /bonus/i.test(rataTekst) || karnet?.bonusActivated === true;
  const cennik = cenaCennik && cenaCennik > 0 ? cenaCennik : null;
  const cena = liczba(karnet?.cena) || cennik || 0;
  return {
    obecna,
    max,
    nastepna: `${obecna + 1} / ${max}`,
    oplaconaCalosc: bonus || obecna >= max,
    cena,
    cenaCennik: cennik,
    promocyjna: cennik !== null && cena > 0 && cena < cennik - 0.005,
    nowaWaznosc: waznoscPoRacie(karnet?.waznyDo, dzis),
    opisPrzedluzenia: null as string | null,
  };
}

export type WynikRaty = {
  ok: boolean;
  powod?: string;
  rata?: string;
  waznyDo?: string;
  cena?: number;
  karnety?: KarnetUmowy[];
  wygasa?: string | null;
};

export async function oplacRateUmowyAdmin(
  supabase: SupabaseClient,
  dane: { klientId: number | string; karnetId: unknown; metoda: MetodaWplaty; cenaCennik?: number | null }
): Promise<WynikRaty> {
  // aktualna lista karnetów z bazy (nie kopia z ekranu)
  const { data: kl, error } = await supabase
    .from('klienci')
    .select('id, "karnetyKlubowicza", "powodBlokady"')
    .eq('id', dane.klientId)
    .single();
  if (error || !kl) return { ok: false, powod: error?.message || 'nie znaleziono klubowicza' };

  let lista: unknown = (kl as Record<string, unknown>).karnetyKlubowicza;
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch { lista = null; }
  }
  if (!Array.isArray(lista)) return { ok: false, powod: 'klubowicz nie ma karnetów' };
  const karnety = lista as KarnetUmowy[];
  const stary = karnety.find(k => k && String(k.id) === String(dane.karnetId));
  if (!stary) return { ok: false, powod: 'nie ma takiego karnetu' };

  // karnet z podpisanym przedłużeniem: prorata / rata 1 / 12 nowej umowy zapisuje baza
  if (krokPrzedluzenia(stary)) {
    const { data, error: bladRpc } = await supabase.rpc('umowa_oplac_krok_admin', {
      p_klient_id: Number(dane.klientId), p_karnet_id: String(stary.id), p_metoda: dane.metoda,
    });
    if (bladRpc) return { ok: false, powod: bladRpc.message };
    const w = (data || {}) as WynikRaty;
    return { ...w, ok: !!w.ok };
  }

  const dzis = dzisLokalnie();
  const r = rataUmowy(stary, dane.cenaCennik, dzis);
  if (r.oplaconaCalosc) return { ok: false, powod: 'umowa jest w całości opłacona' };
  if (!(r.cena > 0)) return { ok: false, powod: 'brak ceny raty na karnecie – ustaw ją w „Edytuj karnet”' };

  const metodaTekst = dane.metoda === 'przelew' ? 'Przelew na konto' : 'Gotówka';
  const cenaStr = `${r.cena.toFixed(2)} PLN`;
  const historia = Array.isArray(stary.historiaPrzedluzen) ? stary.historiaPrzedluzen : [];
  const nowy: KarnetUmowy = {
    ...stary,
    waznyDo: r.nowaWaznosc,
    rata: r.nastepna,
    isContract12M: true,
    cykl: 1,
    znizkaProcentowa: '',
    zeroEntriesGraceUntil: null,
    blokadaDo: null,
    powodBlokady: null,
    statusTekst: `Umowa 12M (Rata ${r.nastepna} • Ważny do: ${r.nowaWaznosc})`,
    historiaPrzedluzen: [...historia, {
      data: dzis,
      staraWaznosc: stary.waznyDo ?? null,
      nowaWaznosc: r.nowaWaznosc,
      rata: r.nastepna,
      cena: cenaStr,
      rabat: null,
      metodaPlatnosci: metodaTekst,
    }],
  };
  const nowaLista = karnety.map(k => (k === stary ? nowy : k));
  const wygasa = nowaLista
    .map(k => String(k?.waznyDo ?? ''))
    .filter(d => /^\d{4}-\d{2}-\d{2}/.test(d))
    .sort()
    .pop() || r.nowaWaznosc;

  const zmiany: Record<string, unknown> = {
    karnetyKlubowicza: nowaLista,
    Wygasa: wygasa,
    Cena: cenaStr,
    umowa_oplacona_do: r.nowaWaznosc,
  };
  if (/(umow|wpłat|wplat)/i.test(String((kl as Record<string, unknown>).powodBlokady ?? ''))) {
    zmiany.blokadaDo = null;
    zmiany.powodBlokady = null;
  }
  const { error: bladZapisu } = await supabase.from('klienci').update(zmiany).eq('id', dane.klientId);
  if (bladZapisu) return { ok: false, powod: bladZapisu.message };

  await supabase.from('transakcje').insert([{
    klient_id: dane.klientId,
    typ_operacji: 'oplata_raty_12m',
    kwota: r.cena,
    kwota_portfel: 0,
    opis: `Opłata raty ${r.nastepna} umowy 12M: ${String(stary.nazwa ?? '')} (opłacono do ${r.nowaWaznosc}) - ${metodaTekst}`
      + (r.promocyjna ? ' (cena promocyjna)' : ''),
  }]);

  return { ok: true, rata: r.nastepna, waznyDo: r.nowaWaznosc, cena: r.cena, karnety: nowaLista, wygasa };
}
