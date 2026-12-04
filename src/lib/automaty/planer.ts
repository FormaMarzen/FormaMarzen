// Logika automatów grafiku – przeniesiona 1:1 ze strony głównej (src/app/page.tsx):
//   processWaitlistCutoffs, processWaitlistPromotions, processAutoCancellations.
// Ten moduł tylko PLANUJE (zwraca listę decyzji) – niczego nie zapisuje w bazie.

import { dniTygodniaGrafiku, warszawaNaMs } from './czas';

// zajecia_id i data_iso – do wykonania decyzji przez funkcje w bazie (automat_*)
type Termin = { zajecia_id: string; data_iso: string };
export type Decyzja = Termin & (
  | { typ: 'ZWOLNIENIE_KRZESELKA'; class_key: string; klient_id: number; tytul: string; data: string; start: string; cutoff_min: number; minut_do_startu: number }
  | { typ: 'AWANS_Z_REZERWY'; class_key: string; klient_id: number; zapis_id: number | null; tytul: string; data: string; start: string; minut_do_startu: number }
  | { typ: 'AUTO_ODWOLANIE'; class_key: string; tytul: string; data: string; start: string; zapisanych: number; minimum: number; uczestnicy: number[]; minut_do_startu: number });

export type DaneGrafiku = {
  szablony: any[];          // grafik_zajec
  jednorazowe: any[];       // zajecia_jednorazowe
  nadpisania: any[];        // nadpisania_zajec
  zapisy: any[];            // zapisy_zajec
  zasady: any | null;       // club_booking_rules (jeden wiersz)
  logiPrzywrocen: any[];    // booking_logs: CLASS_MANUAL_RESTORED (rule_applied, payload)
  logiStraznika: any[];     // booking_logs: auto_cancel_guard_* (rule_applied)
};

// ---------- funkcje pomocnicze (jak w aplikacji) ----------

export function getKeysVariants(classId: string | number, dateStr: string, rok: number): string[] {
  const keys = new Set<string>();
  if (!dateStr) return [`${classId}`];
  keys.add(`${classId}_${dateStr}`);
  if (dateStr.includes('/')) {
    const [dS, mS] = dateStr.split('/');
    const d = parseInt(dS, 10), m = parseInt(mS, 10);
    const dP = String(d).padStart(2, '0'), mP = String(m).padStart(2, '0');
    keys.add(`${classId}_${dP}/${mP}`);
    keys.add(`${classId}_${d}/${m}`);
    keys.add(`${classId}_${rok}-${mP}-${dP}`);
  } else if (dateStr.includes('-')) {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const y = parseInt(parts[0], 10), m = parseInt(parts[1], 10), d = parseInt(parts[2], 10);
      const dP = String(d).padStart(2, '0'), mP = String(m).padStart(2, '0');
      keys.add(`${classId}_${dP}/${mP}`);
      keys.add(`${classId}_${d}/${m}`);
      keys.add(`${classId}_${y}-${mP}-${dP}`);
    }
  }
  return Array.from(keys);
}

export function normalizeText(text: string): string {
  if (!text) return '';
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[\/\-\_\,\.\+\&\(\)]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function areClassNamesMatching(a: string, b: string): boolean {
  if (!a || !b) return false;
  const nA = normalizeText(a), nB = normalizeText(b);
  if (nA === nB) return true;
  if (nA.replace(/\s+/g, '') === nB.replace(/\s+/g, '')) return true;
  if (nA.length >= 5 && nB.length >= 5 && (nA.includes(nB) || nB.includes(nA))) return true;
  return false;
}

function rozbijKlucz(classKey: string): [string, string] | null {
  if (!classKey || !classKey.includes('_')) return null;
  const i = classKey.lastIndexOf('_');
  return [classKey.substring(0, i), classKey.substring(i + 1)];
}

// ---------- przygotowanie danych (jak loadData na stronie głównej) ----------

export function przygotuj(dane: DaneGrafiku, rokBiezacy: number) {
  const restoredKeys = new Set<string>();
  for (const log of dane.logiPrzywrocen || []) {
    if (log.rule_applied && String(log.rule_applied).startsWith('auto_cancel_guard_')) restoredKeys.add(String(log.rule_applied).replace('auto_cancel_guard_', ''));
    if (Array.isArray(log.payload?.variant_keys)) log.payload.variant_keys.forEach((vk: string) => restoredKeys.add(vk));
    if (log.payload?.class_key) restoredKeys.add(String(log.payload.class_key));
  }

  const szablony = (dane.szablony || []).map((s: any) => ({
    ...s, title: s.title || s.nazwa, start: s.start || s.start_time, end: s.end || s.end_time,
    limit: s.limit || s.limit_miejsc, trainer: s.trainer || s.prowadzacy, days: s.days || {},
    isOdwołane: false, isUsunięte: false,
  }));
  const jednorazowe = (dane.jednorazowe || []).map((j: any) => ({
    ...j, rawDbId: j.id, id: `j_${j.id}`, title: j.title || j.nazwa, start: j.start_time || j.start,
    end: j.end_time || j.end, limit: j.limit_miejsc || j.limit, trainer: j.trainer || j.prowadzacy,
    displayDate: j.display_date, fullDateStr: j.full_date_str, isJednorazowe: true, isOdwołane: false, isUsunięte: false,
  }));

  const overrides: Record<string, any> = {};
  for (const n of dane.nadpisania || []) {
    const restored = restoredKeys.has(n.class_key);
    const val = { start: n.start, end: n.end, trainer: n.trainer, limit: n.limit, isOdwołane: n.is_odwolane, isUsunięte: n.is_usuniete, prevent_auto_cancel: restored, manual_restore: restored };
    overrides[n.class_key] = val;
    const p = rozbijKlucz(n.class_key);
    if (p) getKeysVariants(p[0], p[1], rokBiezacy).forEach(vk => { overrides[vk] = val; });
  }

  const signups: Record<string, any[]> = {};
  const posortowane = [...(dane.zapisy || [])].sort((a: any, b: any) => {
    if (a.created_at && b.created_at) return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (a.id && b.id) return Number(a.id) - Number(b.id);
    return 0;
  });
  for (const z of posortowane) {
    const entry = {
      ...z, zapis_id: z.id, id: z.klient_id, status: z.status || 'zapisany',
      waitlist_cutoff_minutes: z.waitlist_cutoff_minutes !== undefined && z.waitlist_cutoff_minutes !== null ? Number(z.waitlist_cutoff_minutes) : 30,
    };
    (signups[z.class_key] ||= []).push(entry);
    const p = rozbijKlucz(z.class_key);
    if (p) for (const vk of getKeysVariants(p[0], p[1], rokBiezacy)) {
      signups[vk] ||= [];
      if (!signups[vk].some((it: any) => it.id === z.klient_id)) signups[vk].push(entry);
    }
  }

  const guardKeys = new Set<string>((dane.logiStraznika || []).map((l: any) => String(l.rule_applied || '')));
  return { restoredKeys, szablony, jednorazowe, overrides, signups, guardKeys };
}

export function zajeciaDnia(col: { key: string; date: string }, p: ReturnType<typeof przygotuj>) {
  const std = p.szablony.filter((it: any) => it.days && it.days[col.key]).map((it: any) => {
    const classKey = `${it.id}_${col.date}`;
    const o = p.overrides[classKey];
    return o ? { ...it, ...o, classKey } : { ...it, classKey };
  });
  const jedn = p.jednorazowe.filter((it: any) => it.displayDate === col.date).map((it: any) => {
    const classKey = `${it.id}_${col.date}`;
    const o = p.overrides[classKey];
    return o ? { ...it, ...o, classKey } : { ...it, classKey };
  });
  return [...std, ...jedn];
}

function minutDoStartu(cls: any, col: { date: string; rok: number }, teraz: Date): number {
  const [dS, mS] = col.date.split('/');
  const [sh = '00', sm = '00'] = (cls.start || '00:00').split(':');
  const startMs = warszawaNaMs(col.rok, parseInt(mS), parseInt(dS), parseInt(sh), parseInt(sm));
  return (startMs - teraz.getTime()) / 60000;
}

// ---------- planowanie decyzji ----------

export function zaplanuj(dane: DaneGrafiku, teraz: Date = new Date()): Decyzja[] {
  const dni = dniTygodniaGrafiku(teraz);
  const rokBiezacy = dni[0]?.rok ?? teraz.getFullYear();
  const p = przygotuj(dane, rokBiezacy);
  const zasady = dane.zasady || {};
  const decyzje: Decyzja[] = [];

  // 1. Zwalnianie listy rezerwowej po upływie czasu gotowości
  for (const col of dni) {
    for (const cls of zajeciaDnia(col, p)) {
      if (cls.isOdwołane || cls.isUsunięte) continue;
      const rezerwa = (p.signups[cls.classKey] || []).filter((s: any) => s.status === 'krzesełko');
      if (!rezerwa.length) continue;
      const diff = minutDoStartu(cls, col, teraz);
      for (const w of rezerwa) {
        const cutoff = w.waitlist_cutoff_minutes ?? 30;
        if (diff <= cutoff && diff >= 0) {
          decyzje.push({ typ: 'ZWOLNIENIE_KRZESELKA', zajecia_id: String(cls.id), data_iso: col.isoDate, class_key: cls.classKey, klient_id: Number(w.klient_id || w.id), tytul: cls.title, data: col.date, start: cls.start, cutoff_min: cutoff, minut_do_startu: Math.round(diff) });
        }
      }
    }
  }

  // 2. Awans z listy rezerwowej na wolne miejsca
  for (const col of dni) {
    for (const cls of zajeciaDnia(col, p)) {
      if (cls.isOdwołane || cls.isUsunięte) continue;
      const lista = p.signups[cls.classKey] || [];
      const glowna = lista.filter((s: any) => s.status === 'zapisany');
      const rezerwa = lista.filter((s: any) => s.status === 'krzesełko');
      const limit = cls.limit || 12;
      if (glowna.length < limit && rezerwa.length > 0) {
        const diff = minutDoStartu(cls, col, teraz);
        const kolejka = [...rezerwa].sort((a: any, b: any) => {
          if (a.created_at && b.created_at) return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
          return Number(a.zapis_id || a.id) - Number(b.zapis_id || b.id);
        });
        for (const u of kolejka.slice(0, limit - glowna.length)) {
          const cutoff = u.waitlist_cutoff_minutes ?? 30;
          if (diff > cutoff) {
            decyzje.push({ typ: 'AWANS_Z_REZERWY', zajecia_id: String(cls.id), data_iso: col.isoDate, class_key: cls.classKey, klient_id: Number(u.klient_id || u.id), zapis_id: u.zapis_id ?? null, tytul: cls.title, data: col.date, start: cls.start, minut_do_startu: Math.round(diff) });
            u.status = 'zapisany'; // jak w aplikacji – wpływa na liczenie w kroku 3
          }
        }
      }
    }
  }

  // 3. Automatyczne odwoływanie zajęć przy zbyt małej liczbie osób
  for (const col of dni) {
    for (const cls of zajeciaDnia(col, p)) {
      const warianty = getKeysVariants(cls.id, col.date, col.rok);
      const przywrocone = warianty.some(vk => p.restoredKeys.has(vk));
      if (cls.isOdwołane || cls.isUsunięte || cls.prevent_auto_cancel || cls.manual_restore || przywrocone) continue;

      const nazwa = (cls.title || '').trim();
      let minimum = zasady.min_participants ?? null;
      const perMin = zasady.min_participants_per_class || {};
      const kMin = Object.keys(perMin).find(k => areClassNamesMatching(k, nazwa));
      if (kMin && perMin[kMin] !== null && perMin[kMin] !== undefined) minimum = perMin[kMin];

      let termin = zasady.auto_cancel_deadline_minutes ?? null;
      const perTermin = zasady.auto_cancel_deadline_per_class || {};
      const kT = Object.keys(perTermin).find(k => areClassNamesMatching(k, nazwa));
      if (kT && perTermin[kT] !== null && perTermin[kT] !== undefined) termin = perTermin[kT];

      if (!(minimum && minimum > 0 && termin !== null && termin !== undefined && termin > 0)) continue;
      const diff = minutDoStartu(cls, col, teraz);
      if (diff > termin) continue;

      const aktywni = (p.signups[cls.classKey] || []).filter((s: any) => s.status === 'zapisany');
      if (aktywni.length >= minimum) continue;
      if (warianty.some(vk => p.guardKeys.has(`auto_cancel_guard_${vk}`))) continue;

      // „żywe” zapisy z bazy dla wszystkich wariantów klucza
      const zBazy = (dane.zapisy || []).filter((z: any) => warianty.includes(z.class_key));
      const aktywniWBazie = zBazy.filter((z: any) => z.status === 'zapisany');
      if (aktywniWBazie.length < minimum) {
        decyzje.push({
          typ: 'AUTO_ODWOLANIE', zajecia_id: String(cls.id), data_iso: col.isoDate, class_key: cls.classKey, tytul: cls.title, data: col.date, start: cls.start,
          zapisanych: aktywniWBazie.length, minimum, uczestnicy: zBazy.map((z: any) => Number(z.klient_id)), minut_do_startu: Math.round(diff),
        });
      }
    }
  }

  return decyzje;
}
