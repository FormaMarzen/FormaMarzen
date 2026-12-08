"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseAnonKey);

const MAX_AUTO_BOOKING_DAYS = 90;

interface BookingRules {
  id?: string;
  cancel_deadline_minutes: number;
  booking_cutoff_minutes: number | null;
  booking_window_days: number;
  expired_pass_grace_days: number;
  max_daily_bookings: number | null;
  max_daily_same_type_bookings: number;
  min_participants: number | null;
  auto_cancel_deadline_minutes: number | null;
  cancel_deadline_per_class: Record<string, number>;
  booking_cutoff_per_class: Record<string, number | null>;
  booking_window_per_pass: Record<string, number>;
  expired_pass_grace_per_pass: Record<string, number>;
  min_participants_per_class: Record<string, number | null>;
  auto_cancel_deadline_per_class: Record<string, number | null>;
}

const DEFAULT_RULES: BookingRules = {
  cancel_deadline_minutes: 90,
  booking_cutoff_minutes: null,
  booking_window_days: 14,
  expired_pass_grace_days: 15,
  max_daily_bookings: null,
  max_daily_same_type_bookings: 1,
  min_participants: null,
  auto_cancel_deadline_minutes: null,
  cancel_deadline_per_class: {},
  booking_cutoff_per_class: {},
  booking_window_per_pass: {},
  expired_pass_grace_per_pass: {},
  min_participants_per_class: {},
  auto_cancel_deadline_per_class: {},
};

const safeJsonParse = (val: any, fallback: any = []) => {
  if (!val) return fallback;
  if (Array.isArray(val)) return val;
  if (typeof val === 'object') return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return parsed !== null ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }
  return fallback;
};

// Parser wyciągający dzień, miesiąc i rok z dowolnego formatu zapisu w bazie
const parseDateFromAnyString = (str: string): Date | null => {
  if (!str) return null;
  const raw = String(str).trim();
  const currentYear = new Date().getFullYear();

  // YYYY-MM-DD
  const isoMatch = raw.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return new Date(parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10) - 1, parseInt(isoMatch[3], 10));
  }

  // DD.MM.YYYY lub DD/MM/YYYY
  const dmyMatch = raw.match(/(\d{1,2})[\.\/](\d{1,2})[\.\/](\d{2,4})/);
  if (dmyMatch) {
    const y = dmyMatch[3].length === 2 ? 2000 + parseInt(dmyMatch[3], 10) : parseInt(dmyMatch[3], 10);
    return new Date(y, parseInt(dmyMatch[2], 10) - 1, parseInt(dmyMatch[1], 10));
  }

  // DD.MM lub DD/MM (np. 07.10 lub 07/10) – bez roku: najbliższy termin względem dziś (±pół roku),
  // tak jak w bazie (karnet_data_zajec); inaczej styczeń oglądany w grudniu trafiał w miniony rok.
  const dmMatch = raw.match(/(?:^|_)(\d{1,2})[\.\/](\d{1,2})(?:$|\s)/);
  if (dmMatch) {
    const dzis = new Date();
    dzis.setHours(0, 0, 0, 0);
    const dzien = parseInt(dmMatch[1], 10), miesiac = parseInt(dmMatch[2], 10) - 1;
    let kand = new Date(currentYear, miesiac, dzien);
    const roznicaDni = (kand.getTime() - dzis.getTime()) / 86400000;
    if (roznicaDni > 183) kand = new Date(currentYear - 1, miesiac, dzien);
    else if (roznicaDni < -182) kand = new Date(currentYear + 1, miesiac, dzien);
    return kand;
  }

  return null;
};

const normalizeDateToIsoDay = (dateStr: string): string => {
  const d = parseDateFromAnyString(dateStr);
  if (!d || isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const fetchAllFromSupabase = async (
  table: string, 
  selectQuery: string = '*', 
  orderBy: string = 'id', 
  ascending: boolean = false, 
  maxPages: number = 10
) => {
  let result: any[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data, error } = await supabase
      .from(table)
      .select(selectQuery)
      .order(orderBy, { ascending })
      .range(i * 1000, (i + 1) * 1000 - 1);
    
    if (error) {
      console.error(`Błąd pobierania tabeli ${table}:`, error);
      break;
    }
    if (data && data.length > 0) {
      result.push(...data);
      if (data.length < 1000) break;
    } else {
      break;
    }
  }
  return result;
};

// Mapowanie dni z JSONB grafik_zajec na standard JS (nd=0, pon=1, wt=2, sr=3, czw=4, pt=5, sb=6)
const getTargetDayIndices = (classObj: any): number[] => {
  if (!classObj) return [];
  const rawDays = classObj.days || classObj.dzien_tygodnia || classObj.dni;
  if (!rawDays) return [];

  const dayMap: Record<string, number> = {
    nd: 0, niedziela: 0, sun: 0, sunday: 0,
    pon: 1, poniedziałek: 1, poniedzialek: 1, mon: 1, monday: 1,
    wt: 2, wtorek: 2, wto: 2, tue: 2, tuesday: 2,
    sr: 3, śr: 3, środa: 3, sroda: 3, wed: 3, wednesday: 3,
    czw: 4, czwartek: 4, thu: 4, thursday: 4,
    pt: 5, piątek: 5, piatek: 5, pia: 5, fri: 5, friday: 5,
    sb: 6, sobota: 6, sat: 6, saturday: 6
  };

  const parsed = safeJsonParse(rawDays, rawDays);

  if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
    const indices: number[] = [];
    Object.entries(parsed).forEach(([key, val]) => {
      if (val === true || String(val).toLowerCase() === 'true' || val === 1 || val === '1') {
        const cleanKey = key.trim().toLowerCase();
        if (dayMap[cleanKey] !== undefined && !indices.includes(dayMap[cleanKey])) {
          indices.push(dayMap[cleanKey]);
        }
      }
    });
    return indices;
  }

  if (Array.isArray(parsed)) {
    const indices: number[] = [];
    parsed.forEach((item: any) => {
      const cleanKey = String(item).trim().toLowerCase();
      if (dayMap[cleanKey] !== undefined && !indices.includes(dayMap[cleanKey])) {
        indices.push(dayMap[cleanKey]);
      }
    });
    return indices;
  }

  if (typeof parsed === 'string') {
    const cleanKey = parsed.trim().toLowerCase();
    if (dayMap[cleanKey] !== undefined) return [dayMap[cleanKey]];
  }

  return [];
};

const getClientFullName = (client: any): string => {
  if (!client) return '';
  const imie = client.Imię || client.imie || client.Imie || client.first_name || '';
  const nazwisko = client.Nazwisko || client.nazwisko || client.last_name || '';
  const name = `${imie} ${nazwisko}`.trim();
  return name || client.name || client.nazwa || `Klubowicz #${client.id}`;
};

const getClientEmail = (client: any): string => {
  if (!client) return '';
  return client['E-mail'] || client.email || client.Email || client.mail || 'Brak e-maila';
};

const isClientSuspendedOrBlockedOnDate = (client: any, date: Date): boolean => {
  if (!client) return false;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const dateStr = `${y}-${m}-${d}`;

  const directBlock = client.blokadaDo || client.blokada_do;
  if (directBlock && dateStr <= directBlock) return true;

  let passes: any[] = safeJsonParse(client.karnetyKlubowicza || client.karnety_klubowicza || client.karnety, []);
  for (const pass of passes) {
    if (pass?.blokadaDo && dateStr <= pass.blokadaDo) return true;
    if (pass?.zawieszonyOd && pass?.zawieszonyDo) {
      if (dateStr >= pass.zawieszonyOd && dateStr <= pass.zawieszonyDo) {
        return true;
      }
    }
  }

  let suspensions: any[] = safeJsonParse(client.historiaZawieszenGlobalna || client.historia_zawieszen, []);
  for (const susp of suspensions) {
    const start = susp.od;
    const end = susp.status === 'aktywne' 
      ? susp.planowane_do 
      : (susp.do && susp.do !== '-' ? susp.do : susp.planowane_do);
    
    if (start && end) {
      if (dateStr >= start && dateStr <= end) {
        return true;
      }
    }
  }

  return false;
};

const getClientSuspensionInfo = (client: any): { isSuspendedNow: boolean; suspensionEnd: string | null } => {
  if (!client) return { isSuspendedNow: false, suspensionEnd: null };
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const d = String(today.getDate()).padStart(2, '0');
  const todayStr = `${y}-${m}-${d}`;

  let passes: any[] = safeJsonParse(client.karnetyKlubowicza || client.karnety_klubowicza || client.karnety, []);
  for (const pass of passes) {
    if (pass?.zawieszonyOd && pass?.zawieszonyDo) {
      if (todayStr >= pass.zawieszonyOd && todayStr <= pass.zawieszonyDo) {
        return { isSuspendedNow: true, suspensionEnd: pass.zawieszonyDo };
      }
    }
  }

  let suspensions: any[] = safeJsonParse(client.historiaZawieszenGlobalna || client.historia_zawieszen, []);
  for (const susp of suspensions) {
    const start = susp.od;
    const end = susp.status === 'aktywne' 
      ? susp.planowane_do 
      : (susp.do && susp.do !== '-' ? susp.do : susp.planowane_do);
    
    if (start && end) {
      if (todayStr >= start && todayStr <= end) {
        return { isSuspendedNow: true, suspensionEnd: end };
      }
    }
  }

  return { isSuspendedNow: false, suspensionEnd: null };
};

export default function AutomatyczneZapisyPage() {
  const [loading, setLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isDeletingId, setIsDeletingId] = useState<number | null>(null);

  const [klienciList, setKlienciList] = useState<any[]>([]);
  const [grafikItems, setGrafikItems] = useState<any[]>([]);
  const [autoBookingsList, setAutoBookingsList] = useState<any[]>([]);
  const [zapisyList, setZapisyList] = useState<any[]>([]);
  const [nadpisaniaList, setNadpisaniaList] = useState<any[]>([]);
  const [clubRules, setClubRules] = useState<BookingRules>(DEFAULT_RULES);
  
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  
  const [clientSearchQuery, setClientSearchQuery] = useState<string>('');
  const [isClientDropdownOpen, setIsClientDropdownOpen] = useState<boolean>(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [rulesSearchQuery, setRulesSearchQuery] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const isFetchingRef = useRef(false);
  const isSyncingRef = useRef(false);
  const realtimeTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 4000);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsClientDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const getClientPassDetails = useCallback((client: any): { passExpiry: string | null; passName: string | null } => {
    if (!client) return { passExpiry: null, passName: null };
    
    let parsedKarnety: any[] = safeJsonParse(client.karnetyKlubowicza || client.karnety_klubowicza || client.karnety, []);

    if (parsedKarnety && parsedKarnety.length > 0) {
      const validPasses = parsedKarnety.filter((k: any) => k && (k.waznyDo || k.wazny_do || k.expiry || k.data_waznosci));
      if (validPasses.length > 0) {
        validPasses.sort((a: any, b: any) => {
          const dateA = a.waznyDo || a.wazny_do || a.expiry || a.data_waznosci || '';
          const dateB = b.waznyDo || b.wazny_do || b.expiry || b.data_waznosci || '';
          return String(dateB).localeCompare(String(dateA));
        });
        const activePass = validPasses[0];
        return {
          passExpiry: activePass.waznyDo || activePass.wazny_do || activePass.expiry || activePass.data_waznosci,
          passName: activePass.nazwa || activePass.rodzaj || activePass.typ || activePass.name || null
        };
      }
    }

    const wygasa = client.Wygasa || client.wygasa || client.karnet_wygasa;
    if (wygasa && wygasa !== 'Brak' && wygasa !== 'null' && wygasa !== 'undefined') {
      return { passExpiry: wygasa, passName: client.karnet || client.Karnet || null };
    }

    return { passExpiry: null, passName: null };
  }, []);

  const getEffectivePassExpiry = useCallback((
    client: any, 
    rules: BookingRules
  ): { 
    effectiveDate: Date | null; 
    rawExpiry: string | null; 
    passName: string | null; 
    graceDays: number;
    hasActiveOrGracePass: boolean;
  } => {
    const { passExpiry: rawExpiry, passName } = getClientPassDetails(client);
    if (!rawExpiry || rawExpiry === 'Brak') {
      return { effectiveDate: null, rawExpiry: null, passName: null, graceDays: 0, hasActiveOrGracePass: false };
    }

    let graceDays = rules.expired_pass_grace_days ?? 15;
    if (passName && rules.expired_pass_grace_per_pass && rules.expired_pass_grace_per_pass[passName] !== undefined) {
      graceDays = rules.expired_pass_grace_per_pass[passName];
    }

    const baseDate = parseDateFromAnyString(rawExpiry);
    if (!baseDate || isNaN(baseDate.getTime())) {
      return { effectiveDate: null, rawExpiry, passName, graceDays: 0, hasActiveOrGracePass: false };
    }

    const effectiveDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + (Number(graceDays) || 0), 23, 59, 59);
    const now = new Date();
    const hasActiveOrGracePass = effectiveDate >= now;

    return { effectiveDate, rawExpiry, passName, graceDays, hasActiveOrGracePass };
  }, [getClientPassDetails]);

  // Licznik przyszłych treningów dla danej reguły (max 90 dni)
  const getFutureBookingsCount = useCallback((rule: any, bookings: any[], grafik: any[]): number => {
    const nowTime = new Date().getTime();
    const classObj = grafik.find(c => String(c.id) === String(rule.grafik_id));
    const [sh = '00', sm = '00'] = (classObj?.time || classObj?.start || classObj?.godzina || '00:00').split(':');

    const seenFuture = new Set<string>();

    return (bookings || []).filter((b: any) => {
      if (String(b.klient_id) !== String(rule.klient_id)) return false;
      const key = b.class_key || '';
      if (!key.startsWith(`${rule.grafik_id}_`)) return false;

      const dateObj = parseDateFromAnyString(key);
      if (!dateObj || isNaN(dateObj.getTime())) return false;

      const fullDateTime = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), parseInt(sh, 10), parseInt(sm, 10), 0);

      if (fullDateTime.getTime() > nowTime && (b.status === 'zapisany' || !b.status)) {
        const iso = normalizeDateToIsoDay(key);
        if (seenFuture.has(iso)) return false;
        seenFuture.add(iso);
        return true;
      }
      return false;
    }).length;
  }, []);

  // SYNCHRONIZACJA: Pełne czyszczenie osieroconych wpisów, eliminacja błędnych dni oraz formaty kluczy dla grafiku
  const syncAutoBookings = useCallback(async (
    rules: any[], 
    clients: any[], 
    grafik: any[], 
    clubRuleObj: BookingRules,
    nadpisaniaData: any[] = [],
    wydarzeniaData: { date_from?: string | null; date_to?: string | null }[] = []
  ) => {
    if (isSyncingRef.current) return;
    isSyncingRef.current = true;

    try {
      const now = new Date();
      const nowTime = now.getTime();

      const maxAllowedFutureDate = new Date();
      maxAllowedFutureDate.setDate(maxAllowedFutureDate.getDate() + MAX_AUTO_BOOKING_DAYS);
      maxAllowedFutureDate.setHours(23, 59, 59, 999);

      // Dni wydarzeń klubu (RRRR-MM-DD od–do) – w tych dniach zajęcia się nie odbywają
      const dzienWydarzenia = (isoDay: string) => (wydarzeniaData || []).some(w => {
        const od = String(w.date_from || '').slice(0, 10);
        const doDnia = String(w.date_to || '').slice(0, 10) || od;
        return !!od && isoDay >= od && isoDay <= (doDnia < od ? od : doDnia);
      });

      // Mapa odwołań z nadpisań
      const cancelledOverrides = new Set<string>();
      nadpisaniaData.forEach((n: any) => {
        if (n.is_odwolane || n.is_usuniete) {
          if (n.class_key) cancelledOverrides.add(n.class_key);
        }
      });

      // Zgrupowanie reguł per klubowicz
      const clientRulesMap = new Map<number, any[]>();
      rules.forEach(r => {
        const cid = Number(r.klient_id);
        if (!clientRulesMap.has(cid)) clientRulesMap.set(cid, []);
        clientRulesMap.get(cid)!.push(r);
      });

      for (const [klientId, userRules] of clientRulesMap.entries()) {
        const clientObj = clients.find(k => Number(k.id) === klientId);
        if (!clientObj) continue;

        // Wszystkie zapisy klubowicza z bazy
        const { data: userBookings } = await supabase
          .from('zapisy_zajec')
          .select('id, class_key')
          .eq('klient_id', klientId)
          .limit(5000);

        // Ręczne wypisy klubowicza
        const { data: userCancelledT } = await supabase
          .from('transakcje')
          .select('class_key')
          .eq('klient_id', klientId)
          .eq('typ_operacji', 'zajecia_wypis')
          .limit(2000);

        let currentNadchodzace = safeJsonParse(clientObj.zapisyNadchodzace, []);
        let updatedNadchodzace = Array.isArray(currentNadchodzace) ? [...currentNadchodzace] : [];
        let clientHasProfileUpdates = false;

        const invalidDbKeysToDelete: string[] = [];

        // Zbiór aktywnych tytułów zajęć dla tego klubowicza
        const activeClassTitles = userRules
          .map(r => {
            const cls = grafik.find(c => String(c.id) === String(r.grafik_id));
            return (cls?.title || cls?.nazwa || r.class_title || '').trim().toLowerCase();
          })
          .filter(Boolean);

        // 1. CZYSZCZENIE PROFILU Z OSIEROCOCYCH WPISÓW AUTOMATYCZNYCH (dla zajęć bez aktywnej reguły)
        const initialCount = updatedNadchodzace.length;
        updatedNadchodzace = updatedNadchodzace.filter((z: any) => {
          const zKarnet = String(z.karnet || '').toLowerCase();
          const zZapisujacy = String(z.zapisujacy || '').toLowerCase();
          const isAutoBooking = zKarnet.includes('automatyczn') || zZapisujacy.includes('panel administratora');

          // Jeśli to nie był zapis automatyczny, nie ruszamy go
          if (!isAutoBooking) return true;

          const itemTitle = String(z.zajecia || '').trim().toLowerCase();
          const matchesAnyActiveRule = activeClassTitles.some(t => itemTitle.includes(t));

          const d = parseDateFromAnyString(z.data);
          if (d && !isNaN(d.getTime())) {
            const itemDateTime = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
            // Przeszłe wpisy zostają w historii
            if (itemDateTime.getTime() <= nowTime) return true;
          }

          // Jeśli to przyszły zapis automatyczny, a klubowicz nie ma już reguły na ten trening -> USUWAMY
          if (!matchesAnyActiveRule) {
            return false;
          }

          return true;
        });

        if (updatedNadchodzace.length !== initialCount) {
          clientHasProfileUpdates = true;
        }

        // 2. PRZETWARZANIE KAŻDEJ AKTYWNEJ REGUŁY DLA TEGO KLUBOWICZA
        for (const rule of userRules) {
          const classObj = grafik.find(c => String(c.id) === String(rule.grafik_id));
          if (!classObj) continue;

          const livePassExpiry = clientObj.calculatedPassExpiry;
          if (livePassExpiry !== rule.pass_expiry) {
            await supabase
              .from('automatyczne_zapisy')
              .update({ pass_expiry: livePassExpiry || 'Brak' })
              .eq('id', rule.id);
            rule.pass_expiry = livePassExpiry || 'Brak';
          }

          const targetDayIndices = getTargetDayIndices(classObj);
          const { effectiveDate } = getEffectivePassExpiry(clientObj, clubRuleObj);
          
          let targetEndDate: Date | null = null;
          if (effectiveDate) {
            targetEndDate = effectiveDate < maxAllowedFutureDate ? effectiveDate : maxAllowedFutureDate;
          }

          const [sh = '00', sm = '00'] = (classObj?.time || classObj?.start || classObj?.godzina || '00:00').split(':');

          // Weryfikacja istniejących rezerwacji tego treningu w bazie zapisy_zajec
          const activeClassBookedDays = new Set<string>();
          (userBookings || []).forEach(b => {
            if (b.class_key && b.class_key.startsWith(`${classObj.id}_`)) {
              const d = parseDateFromAnyString(b.class_key);
              if (d && !isNaN(d.getTime())) {
                const classDateTime = new Date(d.getFullYear(), d.getMonth(), d.getDate(), parseInt(sh, 10), parseInt(sm, 10), 0);

                if (classDateTime.getTime() > nowTime) {
                  const dayIdx = d.getDay();
                  const isWrongDay = !targetDayIndices.includes(dayIdx);
                  const isBeyondLimit = !targetEndDate || classDateTime > targetEndDate;
                  const isSuspended = isClientSuspendedOrBlockedOnDate(clientObj, d);

                  // Błędny dzień, przekroczony czas lub zawieszenie -> KASUJEMY Z BAZY
                  if (isWrongDay || isBeyondLimit || isSuspended) {
                    invalidDbKeysToDelete.push(b.class_key);
                    return;
                  }
                }
                activeClassBookedDays.add(normalizeDateToIsoDay(b.class_key));
              }
            }
          });

          // Ręczne wypisy
          const activeClassCancelledDays = new Set<string>();
          (userCancelledT || []).forEach(t => {
            if (t.class_key && t.class_key.startsWith(`${classObj.id}_`)) {
              activeClassCancelledDays.add(normalizeDateToIsoDay(t.class_key));
            }
          });

          // Usunięcie z profilu klubowicza terminów w niewłaściwe dni dla tej reguły
          const classTitleToMatch = (classObj.title || classObj.nazwa || '').trim().toLowerCase();
          const countBeforeFilter = updatedNadchodzace.length;

          updatedNadchodzace = updatedNadchodzace.filter((z: any) => {
            const itemTitle = (z.zajecia || '').trim().toLowerCase();
            if (!itemTitle.includes(classTitleToMatch)) return true;

            const d = parseDateFromAnyString(z.data);
            if (!d || isNaN(d.getTime())) return false;

            const itemDateTime = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
            if (itemDateTime.getTime() <= nowTime) return true;

            const isWrongDay = !targetDayIndices.includes(d.getDay());
            const isBeyondLimit = !targetEndDate || itemDateTime > targetEndDate;
            const isSuspended = isClientSuspendedOrBlockedOnDate(clientObj, d);

            if (isWrongDay || isBeyondLimit || isSuspended) {
              return false;
            }
            return true;
          });

          if (updatedNadchodzace.length !== countBeforeFilter) {
            clientHasProfileUpdates = true;
          }

          if (!targetEndDate || targetEndDate < now || targetDayIndices.length === 0) {
            continue;
          }

          // 3. GENEROWANIE WŁAŚCIWYCH REZERWACJI ZE WSZYSTKIMI FORMATAMI KLUCZY (07.10, 07/10, 2026-10-07)
          let curr = new Date(now);
          curr.setHours(0, 0, 0, 0);

          while (curr <= targetEndDate) {
            const classDateTime = new Date(curr.getFullYear(), curr.getMonth(), curr.getDate(), parseInt(sh, 10), parseInt(sm, 10), 0);

            if (classDateTime.getTime() > nowTime && targetDayIndices.includes(curr.getDay())) {
              if (!isClientSuspendedOrBlockedOnDate(clientObj, curr)) {
                const dayPadded = String(curr.getDate()).padStart(2, '0');
                const monthPadded = String(curr.getMonth() + 1).padStart(2, '0');
                const year = curr.getFullYear();
                
                const isoDay = `${year}-${monthPadded}-${dayPadded}`;
                
                // Formaty klucza zgodne z DashboardPage i getKeysVariants
                const keyDot = `${classObj.id}_${dayPadded}.${monthPadded}`; // np. 15_07.10 (stary format – tylko do sprawdzania odwołań)
                const keySlash = `${classObj.id}_${dayPadded}/${monthPadded}`; // np. 15_07/10
                const keyIso = `${classObj.id}_${isoDay}`; // np. 15_2026-10-07

                const isOverridden = cancelledOverrides.has(keyDot) || cancelledOverrides.has(keySlash) || cancelledOverrides.has(keyIso)
                  || dzienWydarzenia(isoDay); // wydarzenie klubu – zajęcia się nie odbywają
                const isAlreadyBooked = activeClassBookedDays.has(isoDay);
                const wasCancelled = activeClassCancelledDays.has(isoDay);

                if (!isOverridden && !isAlreadyBooked && !wasCancelled) {
                  // Jeden zapis z kluczem grafiku (DD/MM). Klucz z kropką nie jest już zapisywany –
                  // grafik go nie widział, więc tworzył niewidoczne duplikaty.
                  await supabase.from('zapisy_zajec').insert([
                    { class_key: keySlash, klient_id: klientId, status: 'zapisany', obecny: false }
                  ]);

                  activeClassBookedDays.add(isoDay);

                  const zajeciaTitle = classObj.title || classObj.nazwa;
                  const alreadyInNadchodzace = updatedNadchodzace.some((z: any) => {
                    const zIso = normalizeDateToIsoDay(z.data);
                    const zTitle = (z.zajecia || '').trim().toLowerCase();
                    return zIso === isoDay && zTitle.includes(zajeciaTitle.trim().toLowerCase());
                  });

                  if (!alreadyInNadchodzace) {
                    updatedNadchodzace.unshift({
                      id: Date.now() + Math.random(),
                      data: `${isoDay} ${classObj.time || '18:00'}`,
                      zajecia: zajeciaTitle,
                      karnet: clientObj.passName ? `Automatyczny zapis (${clientObj.passName})` : 'Automatyczny zapis',
                      zapisujacy: 'Panel Administratora'
                    });
                    clientHasProfileUpdates = true;
                  }
                }
              }
            }
            curr.setDate(curr.getDate() + 1);
          }
        }

        // Usunięcie błędnych rezerwacji z bazy zapisy_zajec
        if (invalidDbKeysToDelete.length > 0) {
          await supabase
            .from('zapisy_zajec')
            .delete()
            .in('class_key', invalidDbKeysToDelete)
            .eq('klient_id', klientId);
        }

        // Zapis oczyszczonego profilu z obsługą typów text i jsonb
        if (clientHasProfileUpdates) {
          const payloadToSave = typeof clientObj.zapisyNadchodzace === 'string'
            ? JSON.stringify(updatedNadchodzace)
            : updatedNadchodzace;

          await supabase
            .from('klienci')
            .update({ zapisyNadchodzace: payloadToSave })
            .eq('id', klientId);
        }
      }
    } finally {
      isSyncingRef.current = false;
    }
  }, [getEffectivePassExpiry]);

  const loadData = useCallback(async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    try {
      setLoading(true);

      const [
        rulesRes,
        klienciData,
        cykliczne,
        zapisyData,
        autoData,
        nadpisaniaData,
        wydarzeniaRes,
        swietaRes
      ] = await Promise.all([
        supabase.from('club_booking_rules').select('*').order('created_at', { ascending: false }).limit(1).maybeSingle(),
        fetchAllFromSupabase('klienci', '*', 'id', true, 10),
        fetchAllFromSupabase('grafik_zajec', '*', 'id', true, 2),
        fetchAllFromSupabase('zapisy_zajec', '*', 'id', false, 10),
        fetchAllFromSupabase('automatyczne_zapisy', '*', 'id', false, 5),
        fetchAllFromSupabase('nadpisania_zajec', '*', 'id', false, 5),
        supabase.from('wydarzenia_kilkudniowe').select('date_from, date_to').limit(1000),
        // dni świąteczne (obowiązujące) – zajęcia się nie odbywają, tak jak w dniach wydarzeń klubu
        (() => {
          const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const od = new Date(); od.setDate(od.getDate() - 7);
          const doD = new Date(); doD.setDate(doD.getDate() + 120);
          return supabase.rpc('swieta_w_zakresie', { p_od: iso(od), p_do: iso(doD) });
        })()
      ]);

      let activeRules = DEFAULT_RULES;
      if (!rulesRes.error && rulesRes.data) {
        activeRules = {
          ...DEFAULT_RULES,
          ...rulesRes.data,
          cancel_deadline_per_class: rulesRes.data.cancel_deadline_per_class || {},
          booking_cutoff_per_class: rulesRes.data.booking_cutoff_per_class || {},
          booking_window_per_pass: rulesRes.data.booking_window_per_pass || {},
          expired_pass_grace_per_pass: rulesRes.data.expired_pass_grace_per_pass || {},
          min_participants_per_class: rulesRes.data.min_participants_per_class || {},
          auto_cancel_deadline_per_class: rulesRes.data.auto_cancel_deadline_per_class || {},
        };
      }
      setClubRules(activeRules);

      let enrichedClients: any[] = [];
      if (klienciData && klienciData.length > 0) {
        enrichedClients = klienciData.map((c: any) => {
          const passDetails = getEffectivePassExpiry(c, activeRules);
          const suspInfo = getClientSuspensionInfo(c);

          return {
            ...c,
            fullName: getClientFullName(c),
            email: getClientEmail(c),
            calculatedPassExpiry: passDetails.rawExpiry,
            displayPassExpiry: passDetails.rawExpiry || 'Brak',
            passName: passDetails.passName,
            effectiveEndDate: passDetails.effectiveDate,
            graceDays: passDetails.graceDays,
            hasActiveOrGracePass: passDetails.hasActiveOrGracePass,
            isSuspendedNow: suspInfo.isSuspendedNow,
            suspensionEnd: suspInfo.suspensionEnd
          };
        });
        setKlienciList(enrichedClients);
      }

      const combinedGrafik = (cykliczne || []).map(c => ({
        ...c,
        title: c.title || c.nazwa,
        time: c.start || c.start_time || c.godzina,
        trainer: c.trainer || c.prowadzacy
      }));
      setGrafikItems(combinedGrafik);

      if (zapisyData) setZapisyList(zapisyData);
      if (nadpisaniaData) setNadpisaniaList(nadpisaniaData);

      if (autoData) {
        setAutoBookingsList(autoData);
        await syncAutoBookings(autoData, enrichedClients, combinedGrafik, activeRules, nadpisaniaData || [], [
          ...(wydarzeniaRes?.data || []),
          ...((Array.isArray(swietaRes?.data) ? swietaRes.data : []) as { data: string; obowiazuje: boolean }[])
            .filter(sw => sw.obowiazuje)
            .map(sw => ({ date_from: sw.data, date_to: sw.data }))
        ]);
        
        const refreshedZapisy = await fetchAllFromSupabase('zapisy_zajec', '*', 'id', false, 10);
        if (refreshedZapisy) setZapisyList(refreshedZapisy);
      }

    } catch (err) {
      console.error('Błąd ładowania danych:', err);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
    }
  }, [getEffectivePassExpiry, syncAutoBookings]);

  useEffect(() => {
    loadData();

    const triggerDebouncedReload = () => {
      if (realtimeTimeoutRef.current) clearTimeout(realtimeTimeoutRef.current);
      realtimeTimeoutRef.current = setTimeout(() => {
        loadData();
      }, 500);
    };

    const channel = supabase
      .channel('realtime-auto-zapisy')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'klienci' }, triggerDebouncedReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'automatyczne_zapisy' }, triggerDebouncedReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'zapisy_zajec' }, triggerDebouncedReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'club_booking_rules' }, triggerDebouncedReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nadpisania_zajec' }, triggerDebouncedReload)
      .subscribe();

    return () => {
      if (realtimeTimeoutRef.current) clearTimeout(realtimeTimeoutRef.current);
      supabase.removeChannel(channel);
    };
  }, [loadData]);

  const handleCreateAutoBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!selectedClientId || !selectedClassId) {
      showToast('Wybierz klubowicza oraz zajęcia z grafiku!', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const clientObj = klienciList.find(k => String(k.id) === String(selectedClientId));
      const classObj = grafikItems.find(c => String(c.id) === String(selectedClassId));

      if (!clientObj || !classObj) {
        showToast('Nie znaleziono wybranego klienta lub zajęć.', 'error');
        return;
      }

      const alreadyExists = autoBookingsList.some(
        r => String(r.klient_id) === String(selectedClientId) && String(r.grafik_id) === String(selectedClassId)
      );

      if (alreadyExists) {
        showToast('Ten klubowicz posiada już aktywną regułę na te zajęcia!', 'error');
        return;
      }

      const { effectiveDate, rawExpiry, graceDays, hasActiveOrGracePass } = getEffectivePassExpiry(clientObj, clubRules);

      if (!hasActiveOrGracePass || !effectiveDate) {
        showToast(`Klubowicz nie posiada aktywnego karnetu ani ważnego okresu karencji (${graceDays} dni po wygaśnięciu).`, 'error');
        return;
      }

      const clientName = getClientFullName(clientObj);
      const classTitle = classObj.title || classObj.nazwa;

      const { error: insertErr } = await supabase.from('automatyczne_zapisy').insert([
        {
          klient_id: Number(selectedClientId),
          client_name: clientName,
          grafik_id: Number(selectedClassId),
          class_title: classTitle,
          pass_expiry: rawExpiry || 'Brak',
          created_at: new Date().toISOString()
        }
      ]);

      if (insertErr) throw insertErr;

      showToast(`Ustawiono regułę automatycznego zapisu (do 90 dni) dla: ${clientName}!`);
      setSelectedClientId('');
      setClientSearchQuery('');
      setSelectedClassId('');
      await loadData();
    } catch (err: any) {
      console.error('Błąd tworzenia automatycznego zapisu:', err);
      showToast('Błąd: ' + (err.message || ''), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemoveAutoBooking = async (id: number) => {
    if (isDeletingId !== null) return;

    try {
      const ruleToDelete = autoBookingsList.find(r => r.id === id);
      if (!ruleToDelete) {
        showToast('Nie znaleziono reguły do usunięcia.', 'error');
        return;
      }

      if (!confirm(`Czy na pewno chcesz usunąć regułę automatycznego zapisu dla: ${ruleToDelete.client_name}? Klubowicz zostanie automatycznie wypisany ze wszystkich przyszłych terminów tych zajęć.`)) {
        return;
      }

      setIsDeletingId(id);

      const klientId = Number(ruleToDelete.klient_id);
      const grafikId = String(ruleToDelete.grafik_id);
      const classObj = grafikItems.find(c => String(c.id) === grafikId);
      const nowTime = new Date().getTime();

      const { data: userBookings } = await supabase
        .from('zapisy_zajec')
        .select('*')
        .eq('klient_id', klientId)
        .limit(5000);

      const keysToDelete: string[] = [];
      let cancelledCount = 0;
      const [sh = '00', sm = '00'] = (classObj?.time || classObj?.start || '00:00').split(':');

      (userBookings || []).forEach((b: any) => {
        const key = b.class_key || '';
        if (key.startsWith(`${grafikId}_`)) {
          const d = parseDateFromAnyString(key);
          if (d && !isNaN(d.getTime())) {
            const classDateTime = new Date(d.getFullYear(), d.getMonth(), d.getDate(), parseInt(sh, 10), parseInt(sm, 10), 0);
            if (classDateTime.getTime() > nowTime) {
              keysToDelete.push(key);
              cancelledCount++;
            }
          }
        }
      });

      if (keysToDelete.length > 0) {
        await supabase
          .from('zapisy_zajec')
          .delete()
          .in('class_key', keysToDelete)
          .eq('klient_id', klientId);
      }

      const clientObj = klienciList.find(k => Number(k.id) === klientId);
      if (clientObj) {
        let currentNadchodzace = safeJsonParse(clientObj.zapisyNadchodzace, []);
        const classTitleToMatch = (ruleToDelete.class_title || classObj?.title || '').trim().toLowerCase();
        
        const filteredNadchodzace = (currentNadchodzace || []).filter((z: any) => {
          const zTitle = (z.zajecia || '').trim().toLowerCase();
          if (!zTitle.includes(classTitleToMatch)) return true;
          
          if (!z.data) return false;
          const d = parseDateFromAnyString(z.data);
          if (!d || isNaN(d.getTime())) return false;
          const itemDateTime = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
          return itemDateTime.getTime() < nowTime;
        });

        const payloadToSave = typeof clientObj.zapisyNadchodzace === 'string'
          ? JSON.stringify(filteredNadchodzace)
          : filteredNadchodzace;

        await supabase
          .from('klienci')
          .update({ zapisyNadchodzace: payloadToSave })
          .eq('id', Number(klientId));
      }

      const { error: delErr } = await supabase.from('automatyczne_zapisy').delete().eq('id', id);
      if (delErr) throw delErr;

      if (cancelledCount > 0) {
        await supabase.from('transakcje').insert([{
          klient_id: klientId,
          typ_operacji: 'zajecia_wypis',
          opis: `Usunięto regułę automatycznych zapisów (${ruleToDelete.class_title}). Automatycznie wypisano z ${cancelledCount} przyszłych treningów.`
        }]);
      }

      showToast(`Usunięto regułę! Wypisano klubowicza z ${cancelledCount} przyszłych treningów.`);
      await loadData();
    } catch (err: any) {
      console.error('Błąd usuwania reguły:', err);
      showToast('Nie udało się usunąć reguły: ' + (err.message || ''), 'error');
    } finally {
      setIsDeletingId(null);
    }
  };

  const filteredClients = useMemo(() => {
    const query = clientSearchQuery.toLowerCase().trim();
    if (!query) return klienciList;
    
    return klienciList.filter((k) => {
      const fullName = (k.fullName || getClientFullName(k)).toLowerCase();
      const email = (k.email || getClientEmail(k)).toLowerCase();
      const phone = String(k.Telefon || k.telefon || k.phone || '').toLowerCase();
      
      return fullName.includes(query) || email.includes(query) || phone.includes(query);
    });
  }, [klienciList, clientSearchQuery]);

  const selectedClientObject = useMemo(() => {
    return klienciList.find(k => String(k.id) === String(selectedClientId));
  }, [klienciList, selectedClientId]);

  const filteredAutoBookings = useMemo(() => {
    const query = rulesSearchQuery.toLowerCase().trim();
    if (!query) return autoBookingsList;
    return autoBookingsList.filter((item) => {
      const clientName = (item.client_name || '').toLowerCase();
      const classTitle = (item.class_title || '').toLowerCase();
      return clientName.includes(query) || classTitle.includes(query);
    });
  }, [autoBookingsList, rulesSearchQuery]);

  const futureBookingsMap = useMemo(() => {
    const map = new Map<number, number>();
    autoBookingsList.forEach((rule) => {
      map.set(rule.id, getFutureBookingsCount(rule, zapisyList, grafikItems));
    });
    return map;
  }, [autoBookingsList, zapisyList, grafikItems, getFutureBookingsCount]);

  if (loading && klienciList.length === 0) {
    return (
      <div className="max-w-[1250px] mx-auto p-12 text-center text-slate-500 font-bold text-xs animate-pulse">
        Ładowanie panelu automatycznych zapisów...
      </div>
    );
  }

  return (
    <div className="max-w-[1250px] mx-auto space-y-6 pb-16 font-sans antialiased text-slate-800">
      
      {toastMessage && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-5 py-3.5 rounded-2xl shadow-xl border flex items-center gap-3 transition-all duration-300 ${
            toastMessage.type === 'success'
              ? 'bg-emerald-950 text-emerald-100 border-emerald-700'
              : 'bg-rose-950 text-rose-100 border-rose-700'
          }`}
        >
          <span className="text-base">{toastMessage.type === 'success' ? '✅' : '⚠️'}</span>
          <p className="text-xs font-bold tracking-wide">{toastMessage.text}</p>
        </div>
      )}

      {/* GÓRNY PASEK NAGŁÓWKA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-sky-950 via-slate-900 to-sky-900 border border-sky-800/60 p-6 rounded-3xl shadow-lg text-white">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-sky-500"></span>
            </span>
            <span className="text-[11px] font-black tracking-widest text-sky-300 uppercase">
              Stałe Rezerwacje Klubowe (Realtime)
            </span>
          </div>
          <h1 className="text-2xl font-black uppercase tracking-wider text-white flex items-center gap-3">
            ⚡ AUTOMATYCZNE ZAPISY NA CZAS KARNETU
          </h1>
          <p className="text-xs text-sky-200/80 font-medium">
            System generuje rezerwacje <strong>maksymalnie na 90 dni w przód</strong> wyłącznie w wyznaczone dni grafiku, respektując karencję ({clubRules.expired_pass_grace_days ?? 15} dni) oraz zawieszenia karnetów.
          </p>
        </div>
      </div>

      {/* FORMULARZ DODAWANIA AUTOMATYCZNEGO ZAPISU */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-xs font-black text-slate-900 uppercase tracking-widest flex items-center gap-2">
            ➕ Nowy Automatyczny Zapis
          </h2>
          <p className="text-xs text-slate-400 font-medium mt-0.5">
            Wyszukaj klubowicza po nazwisku/e-mailu oraz wskaż zajęcia cykliczne z grafiku.
          </p>
        </div>

        <form onSubmit={handleCreateAutoBooking} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          
          <div className="space-y-1.5 relative" ref={dropdownRef}>
            <label className="text-[11px] font-bold text-slate-700 block">Wyszukaj Klubowicza:</label>
            <div className="relative">
              <input
                type="text"
                value={selectedClientObject ? getClientFullName(selectedClientObject) : clientSearchQuery}
                onChange={(e) => {
                  setClientSearchQuery(e.target.value);
                  setSelectedClientId('');
                  setIsClientDropdownOpen(true);
                }}
                onFocus={() => setIsClientDropdownOpen(true)}
                placeholder="Wpisz imię, nazwisko lub email..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-3 text-xs font-bold text-slate-800 focus:outline-none focus:border-sky-500 pr-8"
              />
              {(selectedClientId || clientSearchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClientId('');
                    setClientSearchQuery('');
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 font-bold text-xs cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            {isClientDropdownOpen && (
              <div className="absolute z-50 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-xl divide-y divide-slate-100">
                {filteredClients.length > 0 ? (
                  filteredClients.map((klient) => {
                    const cName = getClientFullName(klient);
                    const cEmail = getClientEmail(klient);
                    return (
                      <div
                        key={klient.id}
                        onClick={() => {
                          setSelectedClientId(String(klient.id));
                          setClientSearchQuery(cName);
                          setIsClientDropdownOpen(false);
                        }}
                        className="p-3 hover:bg-sky-50/70 cursor-pointer transition-colors flex justify-between items-center text-xs"
                      >
                        <div>
                          <div className="font-bold text-slate-900">{cName}</div>
                          <div className="text-[10px] text-slate-400">{cEmail}</div>
                        </div>
                        <div className="text-right flex flex-col items-end gap-1">
                          <span className={`text-[10px] px-2.5 py-1 rounded-full font-bold ${
                            klient.hasActiveOrGracePass ? 'bg-sky-100 text-sky-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            Karnet: {klient.displayPassExpiry}
                          </span>
                          {klient.isSuspendedNow && (
                            <span className="text-[9px] px-2 py-0.5 rounded-md font-bold bg-amber-100 text-amber-900 border border-amber-300">
                              ❄️ Zawieszony do: {klient.suspensionEnd}
                            </span>
                          )}
                          {klient.graceDays > 0 && !klient.isSuspendedNow && (
                            <span className="text-[9px] px-2 py-0.5 rounded-md font-bold bg-indigo-50 text-indigo-900 border border-indigo-200">
                              Karencja: +{klient.graceDays} dni
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="p-3 text-xs text-slate-400 text-center font-medium">
                    Nie znaleziono klubowicza
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-700 block">Wybierz Zajęcia z Grafiku:</label>
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-3 text-xs font-bold text-slate-800 focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              <option value="">-- Wybierz trening cykliczny --</option>
              {grafikItems.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.title || cls.nazwa} (Godz. {cls.time || cls.godzina || cls.start})
                </option>
              ))}
            </select>
          </div>

          <div>
            <button
              type="submit"
              disabled={isSubmitting}
              className={`w-full bg-sky-900 hover:bg-sky-800 text-white font-bold text-xs py-3 px-6 rounded-xl transition-all shadow-md active:scale-95 cursor-pointer flex items-center justify-center gap-2 ${
                isSubmitting ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              <span>⚡</span> {isSubmitting ? 'Ustawianie...' : 'Ustaw Automatyczny Zapis'}
            </button>
          </div>

        </form>
      </div>

      {/* LISTA AKTYWNYCH AUTOMATYCZNYCH ZAPISÓW */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-4 gap-4">
          <div className="space-y-1">
            <h2 className="text-xs font-black text-slate-900 uppercase tracking-widest flex items-center gap-2">
              📋 Aktywne Reguły Automatycznych Zapisów
            </h2>
            <p className="text-xs text-slate-400 font-medium">
              Lista osób posiadających stałe przypisanie do zajęć (rezerwacje do 90 dni w przód z automatyczną weryfikacją grafiku).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-black text-sky-900 bg-sky-50 px-3 py-1.5 rounded-xl border border-sky-200">
              Aktywnych reguł: {filteredAutoBookings.length} {rulesSearchQuery && `(z ${autoBookingsList.length})`}
            </span>
          </div>
        </div>

        {/* WYSZUKIWARKA REGUŁ */}
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">🔍</span>
          <input
            type="text"
            value={rulesSearchQuery}
            onChange={(e) => setRulesSearchQuery(e.target.value)}
            placeholder="Szukaj reguły po imieniu, nazwisku klubowicza lub nazwie treningu..."
            className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-9 pr-8 py-2.5 text-xs font-bold text-slate-800 focus:outline-none focus:border-sky-500"
          />
          {rulesSearchQuery && (
            <button
              type="button"
              onClick={() => setRulesSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 font-bold text-xs cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3">
          {filteredAutoBookings.length > 0 ? (
            filteredAutoBookings.map((item) => {
              const matchedClient = klienciList.find(k => String(k.id) === String(item.klient_id));
              const livePassExpiry = matchedClient ? matchedClient.displayPassExpiry : (item.pass_expiry || 'Brak');
              const hasActiveOrGrace = matchedClient ? matchedClient.hasActiveOrGracePass : (item.pass_expiry && item.pass_expiry !== 'Brak');
              const isSuspendedNow = matchedClient?.isSuspendedNow ?? false;
              const suspensionEnd = matchedClient?.suspensionEnd ?? null;
              const graceDays = matchedClient?.graceDays ?? clubRules.expired_pass_grace_days ?? 15;
              const futureBookingsCount = futureBookingsMap.get(item.id) ?? 0;
              const isDeletingThis = isDeletingId === item.id;

              return (
                <div
                  key={item.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-slate-50/80 border border-slate-200 rounded-2xl gap-3 hover:border-sky-300 transition-all"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase bg-emerald-100 text-emerald-900">
                        Stała Rezerwacja (do 90 dni)
                      </span>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                        hasActiveOrGrace ? 'bg-sky-50 text-sky-900 border-sky-200' : 'bg-rose-50 text-rose-800 border-rose-200'
                      }`}>
                        Ważność karnetu: {livePassExpiry}
                      </span>
                      {isSuspendedNow && (
                        <span className="bg-amber-100 text-amber-900 text-[10px] font-bold px-2 py-0.5 rounded-md border border-amber-300">
                          ❄️ Zawieszony do: {suspensionEnd}
                        </span>
                      )}
                      {graceDays > 0 && !isSuspendedNow && (
                        <span className="bg-indigo-50 text-indigo-900 text-[10px] font-bold px-2 py-0.5 rounded-md border border-indigo-200">
                          Karencja: +{graceDays} dni
                        </span>
                      )}
                      <span className="bg-amber-100 text-amber-900 text-[11px] font-black px-2.5 py-0.5 rounded-md border border-amber-300 flex items-center gap-1 shadow-xs">
                        <span>🎯 Przyszłe treningi:</span>
                        <span className="text-amber-950 font-black underline">{futureBookingsCount}</span>
                      </span>
                    </div>
                    <h3 className="text-xs font-black text-slate-900">
                      Klubowicz: <span className="text-sky-900">{item.client_name}</span>
                    </h3>
                    <p className="text-[11px] text-slate-600 font-medium">
                      Zajęcia cykliczne: <strong className="text-slate-800">{item.class_title}</strong>
                    </p>
                  </div>

                  <button
                    onClick={() => handleRemoveAutoBooking(item.id)}
                    disabled={isDeletingThis}
                    className={`bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs px-4 py-2.5 rounded-xl border border-rose-200 transition-colors cursor-pointer shrink-0 self-start sm:self-center ${
                      isDeletingThis ? 'opacity-50 cursor-not-allowed' : ''
                    }`}
                  >
                    {isDeletingThis ? 'Usuwanie...' : 'Usuń regułę'}
                  </button>
                </div>
              );
            })
          ) : (
            <div className="text-center py-12 text-xs text-slate-400 font-medium">
              {rulesSearchQuery
                ? `Nie znaleziono reguł pasujących do frazy: "${rulesSearchQuery}"`
                : 'Brak zdefiniowanych automatycznych zapisów. Użyj formularza powyżej, aby dodać pierwszą regułę.'}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
