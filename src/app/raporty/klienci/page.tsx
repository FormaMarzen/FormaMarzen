"use client";

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import HistoriaKarnetow from '@/components/HistoriaKarnetow';
import PrzelacznikHyrox from '@/components/hyrox/PrzelacznikHyrox';
import WyborRodzajuPortfela from '@/components/WyborRodzajuPortfela';
import { zmienPortfelAdmin, bonusPortfela, OPIS_BONUSU, type RodzajPortfela } from '@/lib/portfel';
import { dostepObejmujeZajecia, type DostepDodatkowy, type KlientZDostepami } from '@/lib/dostepyDodatkowe';
import DostepyDodatkowe from '@/components/DostepyDodatkowe';
import OplacRateUmowy from '@/components/OplacRateUmowy';
import type { KarnetUmowy, KlientRaty } from '@/lib/rataUmowy';

// Bezpośrednia, bezpieczna inicjalizacja klienta Supabase
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Bezpieczny parser danych JSON / JSONB z Supabase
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

// Pomocniczy kalkulator stanu portfela jako liczby
const getWalletNumber = (walletStr: string | number | null | undefined): number => {
  if (walletStr === null || walletStr === undefined) return 0;
  const num = parseFloat(String(walletStr).replace(/[^0-9.-]+/g, ''));
  return isNaN(num) ? 0 : num;
};

// Pomocniczy kalkulator dni do wygaśnięcia karnetu
const getDaysUntilExpiry = (expiryDateStr: string | null | undefined): number | null => {
  if (!expiryDateStr || expiryDateStr === '-') return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expDate = new Date(expiryDateStr);
  expDate.setHours(0, 0, 0, 0);
  if (isNaN(expDate.getTime())) return null;
  return Math.ceil((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

// KULOODPORNA IDENTYFIKACJA UMOWY 12M (ZGODNA Z ZAPISEM JSON W BAZIE I POLEM RATA)
const isContractPassCheck = (k: any, defKarnetu?: any): boolean => {
  if (!k && !defKarnetu) return false;
  if (k?.isContract12M === true || k?.isContract12M === 'true') return true;
  if (defKarnetu?.isContract12M === true || defKarnetu?.isContract12M === 'true') return true;
  if (k?.rata && String(k.rata).includes('/ 12')) return true;
  const nazwa = (k?.nazwa || k?.pass || defKarnetu?.nazwa || '').toLowerCase();
  const typ = (k?.typKarnetu || k?.typ_karnetu || defKarnetu?.typ_karnetu || defKarnetu?.typKarnetu || '').toLowerCase();
  return typ.includes('umowa') || typ.includes('12m') || nazwa.includes('umowa') || nazwa.includes('12m') || typ.includes('12 miesięcy');
};

// NAPRAWIONY KALKULATOR PRZEDŁUŻENIA UMÓW DO OSTATNIEGO DNIA MIESIĄCA KALENDARZOWEGO
const getContractEndOfMonthDate = (baseDateStr?: string | null): string => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let targetYear = today.getFullYear();
  let targetMonthIndex = today.getMonth();

  if (baseDateStr && baseDateStr !== '-') {
    const [y, m, d] = String(baseDateStr).split('-').map(Number);
    if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
      const expDate = new Date(y, m - 1, d);
      expDate.setHours(0, 0, 0, 0);

      if (expDate >= today) {
        targetYear = expDate.getFullYear();
        targetMonthIndex = expDate.getMonth() + 1;
      }
    }
  }

  const lastDayObj = new Date(targetYear, targetMonthIndex + 1, 0);
  const resYear = lastDayObj.getFullYear();
  const resMonth = String(lastDayObj.getMonth() + 1).padStart(2, '0');
  const resDay = String(lastDayObj.getDate()).padStart(2, '0');

  return `${resYear}-${resMonth}-${resDay}`;
};

// KULOODPORNY KALKULATOR PRZEDŁUŻANIA KARNETU Z PRAWDZIWEGO KALENDARZA
const getCalendarExpiryDate = (startDateStr: string, limitCzasowyStr?: string): string => {
  const today = new Date().toISOString().split('T')[0];
  let base = startDateStr && startDateStr !== '-' ? startDateStr : today;
  if (base < today) base = today;

  const parts = base.split('-').map(num => parseInt(num, 10));
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];

  const limit = (limitCzasowyStr || '1 miesiąc').toLowerCase().trim();

  let monthsToAdd = 0;
  let daysToAdd = 0;

  if (limit.includes('rok') || limit.includes('12 m')) {
    monthsToAdd = 12;
  } else if (limit.includes('6 m')) {
    monthsToAdd = 6;
  } else if (limit.includes('3 m')) {
    monthsToAdd = 3;
  } else if (limit.includes('2 m')) {
    monthsToAdd = 2;
  } else if (limit.includes('miesiąc') || limit.includes('miesiac') || limit.includes('1 m')) {
    monthsToAdd = 1;
  } else if (limit.includes('42 dni')) {
    daysToAdd = 42;
  } else if (limit.includes('14 dni')) {
    daysToAdd = 14;
  } else if (limit.includes('7 dni')) {
    daysToAdd = 7;
  } else if (limit.includes('dni') || limit.includes('dzień')) {
    const numMatch = limit.match(/\d+/);
    daysToAdd = numMatch ? parseInt(numMatch[0], 10) : 30;
  } else {
    monthsToAdd = 1;
  }

  if (monthsToAdd > 0) {
    const targetMonthIndex = (m - 1) + monthsToAdd;
    const targetYear = y + Math.floor(targetMonthIndex / 12);
    const targetMonth = targetMonthIndex % 12;
    const daysInTargetMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
    const targetDay = Math.min(d, daysInTargetMonth);

    const res = new Date(targetYear, targetMonth, targetDay);
    const resYear = res.getFullYear();
    const resMonth = String(res.getMonth() + 1).padStart(2, '0');
    const resDay = String(res.getDate()).padStart(2, '0');
    return `${resYear}-${resMonth}-${resDay}`;
  } else {
    const res = new Date(y, m - 1, d);
    res.setDate(res.getDate() + daysToAdd);
    const resYear = res.getFullYear();
    const resMonth = String(res.getMonth() + 1).padStart(2, '0');
    const resDay = String(res.getDate()).padStart(2, '0');
    return `${resYear}-${resMonth}-${resDay}`;
  }
};

// KULOODPORNY PARSER DAT Z CLASS_KEY
const parseDateFromClassKey = (classKey: string): Date => {
  if (!classKey) return new Date();
  const lastUnderscore = classKey.lastIndexOf('_');
  const datePart = lastUnderscore !== -1 ? classKey.substring(lastUnderscore + 1) : '';
  const currentYear = new Date().getFullYear();

  if (!datePart) return new Date();

  if (datePart.includes('/')) {
    const segments = datePart.split('/');
    if (segments.length === 2) {
      const [d, m] = segments;
      return new Date(currentYear, parseInt(m, 10) - 1, parseInt(d, 10));
    } else if (segments.length === 3) {
      const [d, m, y] = segments;
      const fullYear = y.length === 2 ? 2000 + parseInt(y, 10) : parseInt(y, 10);
      return new Date(fullYear, parseInt(m, 10) - 1, parseInt(d, 10));
    }
  } else if (datePart.includes('-')) {
    const segments = datePart.split('-');
    if (segments.length === 3) {
      if (segments[0].length === 4) {
        const [y, m, d] = segments;
        return new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
      } else {
        const [d, m, y] = segments;
        return new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
      }
    } else if (segments.length === 2) {
      const [d, m] = segments;
      return new Date(currentYear, parseInt(m, 10) - 1, parseInt(d, 10));
    }
  }
  return new Date();
};

// POMOCNIK WYLICZANIA DNI ZAWIESZENIA W BIEŻĄCYM KWARTALE
const getSuspensionDaysInCurrentQuarter = (
  suspensions: any[], 
  activeSuspension?: { od?: string | null; do?: string | null }
): { days: number; quarterCode: string; quarterLabel: string } => {
  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth();
  const qIndex = Math.floor(currentMonth / 3);
  const qCodes = ['Q1', 'Q2', 'Q3', 'Q4'];
  const qLabels = ['I kwartał', 'II kwartał', 'III kwartał', 'IV kwartał'];
  const currentQCode = qCodes[qIndex];
  const currentQLabel = qLabels[qIndex];

  const qStart = new Date(currentYear, qIndex * 3, 1, 0, 0, 0, 0);
  const qEnd = new Date(currentYear, (qIndex + 1) * 3, 0, 23, 59, 59, 999);

  let totalDaysInQuarter = 0;
  const seenPeriods = new Set<string>();

  const addPeriod = (odStr?: string | null, doStr?: string | null, fallbackDays?: number | string) => {
    if (!odStr) return;
    const key = `${odStr}_${doStr || ''}`;
    if (seenPeriods.has(key)) return;
    seenPeriods.add(key);

    const sDate = new Date(odStr);
    sDate.setHours(0, 0, 0, 0);

    let eDate = doStr ? new Date(doStr) : new Date(sDate);
    if (!doStr && fallbackDays) {
      const dVal = parseInt(String(fallbackDays), 10);
      if (!isNaN(dVal) && dVal > 0) {
        eDate = new Date(sDate);
        eDate.setDate(eDate.getDate() + dVal - 1);
      }
    }
    eDate.setHours(23, 59, 59, 999);

    if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) return;
    if (eDate < qStart || sDate > qEnd) return;

    const effectiveStart = sDate < qStart ? qStart : sDate;
    const effectiveEnd = eDate > qEnd ? qEnd : eDate;

    const days = Math.floor((effectiveEnd.getTime() - effectiveStart.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    if (days > 0) {
      totalDaysInQuarter += days;
    }
  };

  (suspensions || []).forEach(s => {
    addPeriod(s.od || s.start_date || s.od_dnia, s.do || s.end_date || s.do_dnia || s.planowane_do, s.dni || s.planowane_dni);
  });

  if (activeSuspension?.od) {
    addPeriod(activeSuspension.od, activeSuspension.do);
  }

  return { days: totalDaysInQuarter, quarterCode: currentQCode, quarterLabel: currentQLabel };
};

const parseClassDate = (dateStr: string): number => {
  if (!dateStr) return 0;
  let d = String(dateStr).trim();

  const regexFull = /(\d{1,2})[\.\-\/](\d{1,2})[\.\-\/](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/;
  const matchFull = d.match(regexFull);
  if (matchFull) {
    const year = matchFull[3];
    const month = matchFull[2].padStart(2, '0');
    const day = matchFull[1].padStart(2, '0');
    const hour = matchFull[4] ? matchFull[4].padStart(2, '0') : '23';
    const min = matchFull[5] ? matchFull[5].padStart(2, '0') : '59';
    const parsed = new Date(`${year}-${month}-${day}T${hour}:${min}:00`).getTime();
    if (!isNaN(parsed)) return parsed;
  }

  const regexIso = /(\d{4})[\.\-\/](\d{1,2})[\.\-\/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/;
  const matchIso = d.match(regexIso);
  if (matchIso) {
    const year = matchIso[1];
    const month = matchIso[2].padStart(2, '0');
    const day = matchIso[3].padStart(2, '0');
    const hour = matchIso[4] ? matchIso[4].padStart(2, '0') : '23';
    const min = matchIso[5] ? matchIso[5].padStart(2, '0') : '59';
    const parsed = new Date(`${year}-${month}-${day}T${hour}:${min}:00`).getTime();
    if (!isNaN(parsed)) return parsed;
  }

  const regexShort = /(\d{1,2})[\.\-\/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/;
  const matchShort = d.match(regexShort);
  if (matchShort) {
    const currentYear = new Date().getFullYear();
    const month = matchShort[2].padStart(2, '0');
    const day = matchShort[1].padStart(2, '0');
    const hour = matchShort[3] ? matchShort[3].padStart(2, '0') : '23';
    const min = matchShort[4] ? matchShort[4].padStart(2, '0') : '59';
    const parsed = new Date(`${currentYear}-${month}-${day}T${hour}:${min}:00`).getTime();
    if (!isNaN(parsed)) return parsed;
  }

  const fallback = new Date(d).getTime();
  return isNaN(fallback) ? 0 : fallback;
};

const normalizeDateToIsoDay = (dateStr: string): string => {
  if (!dateStr) return '';
  const ms = parseClassDate(dateStr);
  if (ms > 0) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const isoMatch = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  return String(dateStr).trim();
};

const normalizeClassSignature = (dateStr: string, titleStr: string): string => {
  const day = normalizeDateToIsoDay(dateStr);
  const cleanTitle = (titleStr || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `${day}_${cleanTitle}`;
};

const calculateDuration = (start: string, end: string) => {
  if (!start || !end) return "60 min";
  try {
    const [sh, sm] = start.split(":").map(Number);
    const [eh, em] = end.split(":").map(Number);
    const diffMins = (eh * 60 + em) - (sh * 60 + sm);
    if (diffMins > 0) return `${diffMins} min`;
  } catch (e) {}
  return "60 min";
};

const formatDisplayClassDate = (dateRaw: string, timeRaw: string = '') => {
  if (!dateRaw) return { display: '-', sortTime: 0 };
  const rawCombined = `${dateRaw} ${timeRaw}`.trim();
  const ms = parseClassDate(rawCombined);
  if (ms > 0) {
    const d = new Date(ms);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const hasTime = timeRaw || rawCombined.includes(':');
    const display = hasTime ? `${yyyy}-${mm}-${dd} ${hh}:${min}` : `${yyyy}-${mm}-${dd}`;
    return { display, sortTime: ms };
  }
  return { display: rawCombined, sortTime: 0 };
};

const fetchAllFromSupabase = async (
  table: string,
  orderBy: string = 'id',
  ascending: boolean = true,
  maxPages: number = 30
) => {
  let result: any[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .order(orderBy, { ascending })
      .range(i * 1000, (i + 1) * 1000 - 1);

    if (error) {
      if (orderBy !== 'id' && error.message?.includes('does not exist')) {
        return fetchAllFromSupabase(table, 'id', ascending, maxPages);
      }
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

const findClassDetailsInGrafik = (
  classKey: string,
  grafikList: any[],
  jednorazoweList: any[],
  nadpisaniaMap: Record<string, any>
) => {
  if (!classKey) return null;
  const lastUnderscore = String(classKey).lastIndexOf('_');
  const classId = lastUnderscore !== -1 ? String(classKey).substring(0, lastUnderscore) : String(classKey);
  const datePart = lastUnderscore !== -1 ? String(classKey).substring(lastUnderscore + 1) : '';

  const dateObj = parseDateFromClassKey(classKey);
  const dayKeys = ['nd', 'pon', 'wt', 'sr', 'czw', 'pt', 'sob'];
  const dayNames = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
  const dayKey = dayKeys[dateObj.getDay()];
  const dayName = dayNames[dateObj.getDay()];

  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const isoDateStr = `${yyyy}-${mm}-${dd}`;
  const displayDateStr = `${dd}/${mm}`;
  const fullDateFormatted = `${dayName}, ${dd}.${mm}.${yyyy}`;

  const jednoraz = (jednorazoweList || []).find((j: any) => 
    (String(j.id) === String(classId) || `j_${j.id}` === classId) &&
    (j.full_date_str === isoDateStr || j.display_date === displayDateStr || j.display_date === datePart)
  );

  const std = (grafikList || []).find((g: any) => 
    String(g.id) === String(classId) && g.days && g.days[dayKey] === true
  );

  const baseClass = jednoraz || (grafikList || []).find((g: any) => String(g.id) === String(classId)) || std;
  
  const override = nadpisaniaMap[classKey] || nadpisaniaMap[`${classId}_${isoDateStr}`] || nadpisaniaMap[`${classId}_${displayDateStr}`];

  const finalTitle = override?.title || override?.nazwa || baseClass?.title || baseClass?.nazwa || baseClass?.start_title || 'Trening klubowy';
  const finalStart = override?.start || baseClass?.start || baseClass?.start_time || '';
  const finalEnd = override?.end || baseClass?.end || baseClass?.end_time || '';
  const trainer = override?.trainer || baseClass?.trainer || baseClass?.prowadzacy || '';

  return {
    classId,
    title: finalTitle,
    dayName,
    isoDateStr,
    displayDateStr,
    fullDateFormatted,
    start: finalStart,
    end: finalEnd,
    trainer,
    timeFormatted: finalStart ? (finalEnd ? `${finalStart} - ${finalEnd}` : finalStart) : '',
    durationText: (finalStart && finalEnd) ? calculateDuration(finalStart, finalEnd) : '60 min',
    isCancelled: override?.is_odwolane || false,
    isDeleted: override?.is_usuniete || false
  };
};

const resolveAuthorAndMovementDetails = (
  clientId: number | string,
  classKey: string,
  transactionsList: any[],
  fallbackAuthor?: string,
  isAutoEnrolled?: boolean
) => {
  if (isAutoEnrolled) {
    return {
      authorLabel: '🛡️ Zapis automatyczny (Klub)',
      isClient: false,
      rawActionType: 'ZAPIS (KLUB)',
      detailsDesc: 'Automatyczny zapis na zajęcia cykliczne z grafiku'
    };
  }

  const clientTrans = (transactionsList || []).filter(
    (t: any) => String(t.klient_id) === String(clientId)
  );

  const lastUnderscore = classKey ? classKey.lastIndexOf('_') : -1;
  const dateSegment = lastUnderscore !== -1 ? classKey.substring(lastUnderscore + 1) : '---';

  const matchedTrans = clientTrans.find(
    (t: any) => t.class_key && String(t.class_key) === String(classKey)
  ) || clientTrans.find(
    (t: any) => classKey && t.opis && t.opis.includes(dateSegment)
  );

  if (matchedTrans) {
    const opis = String(matchedTrans.opis || '');
    const typOp = String(matchedTrans.typ_operacji || '');

    if (opis.includes('Samodzielne wypisanie') || opis.includes('wypisał się z')) {
      return {
        authorLabel: '📱 Klubowicz (Aplikacja)',
        isClient: true,
        rawActionType: 'WYPIS (SAMODZIELNY)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
    if (opis.includes('Automatyczne zwolnienie z krzesełka') || opis.includes('czas gotowości')) {
      return {
        authorLabel: '🤖 System (Upłynął limit krzesełka)',
        isClient: false,
        rawActionType: 'WYPIS (SYSTEM)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
    if (opis.includes('Automatyczne odwołanie zajęć') || opis.includes('zbyt małej liczby osób')) {
      return {
        authorLabel: '🤖 System (Brak min. frekwencji)',
        isClient: false,
        rawActionType: 'ODWOŁANIE (SYSTEM)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
    if (opis.includes('z powodu wydarzenia') || opis.includes('z powodu obozu')) {
      return {
        authorLabel: '🛡️ Klub (Wydarzenie specjalne)',
        isClient: false,
        rawActionType: 'ODWOŁANIE (KLUB)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
    if (opis.includes('Wypisanie z treningu przez klub') || opis.includes('Wypisanie z zajęć przez klub') || opis.includes('Zarządca') || opis.includes('Trener')) {
      return {
        authorLabel: '🛡️ Trener / Klub (Panel)',
        isClient: false,
        rawActionType: 'WYPIS (KLUB)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
    if (typOp === 'awans_z_krzesełka' || opis.toLowerCase().includes('awans')) {
      return {
        authorLabel: '🤖 System (Automatyczny awans)',
        isClient: false,
        rawActionType: 'AWANS (SYSTEM)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
    if (opis.includes('jako administrator') || opis.includes('przez klub')) {
      return {
        authorLabel: '🛡️ Trener / Klub (Panel)',
        isClient: false,
        rawActionType: 'ZAPIS (KLUB)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
    if (typOp === 'zajecia_zapis' || opis.includes('Zapis na trening') || opis.includes('Zapisano na zajęcia')) {
      return {
        authorLabel: '📱 Klubowicz (Aplikacja)',
        isClient: true,
        rawActionType: 'ZAPIS (SAMODZIELNY)',
        detailsDesc: opis,
        transactionDate: matchedTrans.created_at
      };
    }
  }

  const authorStr = String(fallbackAuthor || '').trim().toLowerCase();
  if (authorStr.includes('klubowicz') || authorStr.includes('aplikacj') || authorStr === 'sam') {
    return {
      authorLabel: '📱 Klubowicz (Aplikacja)',
      isClient: true,
      rawActionType: 'ZAPIS (SAMODZIELNY)',
      detailsDesc: 'Zapis dokonany przez klubowicza z aplikacji'
    };
  }
  if (authorStr.includes('admin') || authorStr.includes('trener') || authorStr.includes('zarządca') || authorStr.includes('panel')) {
    return {
      authorLabel: '🛡️ Trener / Klub (Panel)',
      isClient: false,
      rawActionType: 'ZAPIS (KLUB)',
      detailsDesc: 'Zapis dokonany przez zarządcę klubu'
    };
  }

  return {
    authorLabel: '📱 Klubowicz (Aplikacja)',
    isClient: true,
    rawActionType: 'ZAPIS (SAMODZIELNY)',
    detailsDesc: 'Zapis dokonany z telefonu'
  };
};

// WERYFIKACJA CZY TRANSAKCJA BYŁA ZAKUPEM Z KODEM RABATOWYM LUB W PROMOCJI
const isPromoOrCodeTransaction = (t: any, kwotaTransakcji: number, katalogKarnetow: any[] = []): boolean => {
  if (!t) return false;
  if (t.kod_rabatowy || t.promo_code || t.coupon || t.kodRabatowy || t.promoCode) return true;

  const opis = String(t.opis || '').toLowerCase();
  const promoKeywords = [
    'kod rabatowy',
    'kodem rabatowym',
    'kod:',
    'kod ',
    'kupon',
    'promocj',
    'promo',
    'zniżka promocyjna',
    'znizka promocyjna',
    'rabat promocyjny',
    'black friday',
    'voucher'
  ];
  if (promoKeywords.some(kw => opis.includes(kw))) return true;

  // Weryfikacja czy kwota nie została obniżona kodem rabatowym względem ceny katalogowej karnetu
  if (kwotaTransakcji > 0 && Array.isArray(katalogKarnetow) && katalogKarnetow.length > 0) {
    const matchedDef = katalogKarnetow.find((dk: any) => {
      const nazwaDef = String(dk.nazwa || '').toLowerCase().trim();
      return nazwaDef.length > 2 && opis.includes(nazwaDef);
    });
    if (matchedDef) {
      const cenaKat = parseFloat(String(matchedDef.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
      // Maksymalny dozwolony rabat za ciągłość to 25% (czyli cena minimalna = 75% ceny katalogowej)
      if (cenaKat > 150 && kwotaTransakcji < (cenaKat * 0.75 - 0.5)) {
        return true;
      }
    }
  }

  return false;
};

// MAPOWANIE PROGU RABATU (%) NA ODPOWIADAJĄCĄ MU LICZBĘ KWALIFIKOWANYCH ZAKUPÓW (0%->0, 2%->1, 4%->2, 5%->3 ... 25%->23)
const discountPercentToVirtualCount = (percent: number): number => {
  const clean = Math.max(0, Math.min(25, Math.round(percent)));
  if (clean <= 0) return 0;
  if (clean <= 2) return 1;
  if (clean === 3) return 2;
  return clean - 2;
};

export default function KlienciPage() {
  const todayStr = new Date().toISOString().split('T')[0];

  const [searchQuery, setSearchQuery] = useState('');
  const [clients, setClients] = useState<any[]>([]);
  const [dostepneKarnety, setDostepneKarnety] = useState<any[]>([]);
  const [zespolTrenerzy, setZespolTrenerzy] = useState<any[]>([]);

  const [zapisaneZajecia, setZapisaneZajecia] = useState<any[]>([]);
  const [jednorazoweZajecia, setJednorazoweZajecia] = useState<any[]>([]);
  const [nadpisaneZajeciaDni, setNadpisaneZajeciaDni] = useState<{ [key: string]: any }>({});
  const [wszystkieZapisy, setWszystkieZapisy] = useState<any[]>([]);
  const [automatyczneZapisy, setAutomatyczneZapisy] = useState<any[]>([]);
  const [wszystkieTransakcje, setWszystkieTransakcje] = useState<any[]>([]);

  const [sortField, setSortField] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const [editingClient, setEditingClient] = useState<any | null>(null);
  const [profileClient, setProfileClient] = useState<any | null>(null);
  const [tableActionClient, setTableActionClient] = useState<any | null>(null);
  
  const [openDropdownId, setOpenDropdownId] = useState<number | null>(null);
  const [actionMenuPos, setActionMenuPos] = useState<{ top: number; right: number; client: any } | null>(null);

  const [isExtendPassModalOpen, setIsExtendPassModalOpen] = useState(false);
  // umowa 12M: zamiast „Przedłuż” – „Opłać ratę” (wpłata gotówką / przelewem, cena z karnetu klubowicza)
  const [rataDoOplaty, setRataDoOplaty] = useState<{ klientId: number; imieNazwisko: string; karnet: KarnetUmowy } | null>(null);
  const otworzOplateRaty = (klient: KlientRaty, karnet: KarnetUmowy) =>
    setRataDoOplaty({ klientId: klient.id, imieNazwisko: `${klient.firstName || ''} ${klient.lastName || ''}`.trim(), karnet });
  const [extendPassTarget, setExtendPassTarget] = useState<any | null>(null);
  const [extendSelectedNewPassName, setExtendSelectedNewPassName] = useState('');
  const [extendNewDate, setExtendNewDate] = useState('');
  const [extendCustomPriceInput, setExtendCustomPriceInput] = useState('');
  const [isEditingNewPassType, setIsEditingNewPassType] = useState(false);
  const [isEditingNewDate, setIsEditingNewDate] = useState(false);
  const [isEditingNewPrice, setIsEditingNewPrice] = useState(false);

  const [isEditProfileInfoOpen, setIsEditProfileInfoOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isSubmittingRef = useRef(false);

  const [activeZapisyTab, setActiveZapisyTab] = useState<'nadchodzace' | 'historia_zajec' | 'ruchy' | 'zawieszenia' | 'karnety_historia'>('nadchodzace');

  const [isWalletHistoryOpen, setIsWalletHistoryOpen] = useState(false);
  const [isTopUpWalletOpen, setIsTopUpWalletOpen] = useState(false);
  const [walletAmountInput, setWalletAmountInput] = useState('');
  const [walletReasonInput, setWalletReasonInput] = useState('');
  const [walletRodzaj, setWalletRodzaj] = useState<RodzajPortfela>('doladowanie');

  const [isSuspendModalOpen, setIsSuspendModalOpen] = useState(false);
  const [suspendPassTarget, setSuspendPassTarget] = useState<any | null>(null);
  const [suspendStartDate, setSuspendStartDate] = useState(todayStr);
  const [suspendEndDate, setSuspendEndDate] = useState(todayStr);
  const [suspendMode, setSuspendMode] = useState<'days' | 'dates'>('days');
  const [suspendPassDays, setSuspendPassDays] = useState('3');

  const [blockMode, setBlockMode] = useState<'days' | 'dates'>('days');
  const [blockPassDays, setBlockPassDays] = useState('3');
  const [blockPassStartDate, setBlockPassStartDate] = useState(todayStr);
  const [blockPassEndDate, setBlockPassEndDate] = useState(todayStr);

  const [isSuspendHistoryModalOpen, setIsSuspendHistoryModalOpen] = useState(false);

  const [isGlobalPassMenuOpen, setIsGlobalPassMenuOpen] = useState(false);
  const [editingPassModal, setEditingPassModal] = useState<any | null>(null);
  const [isAddSecondPassModalOpen, setIsAddSecondPassModalOpen] = useState(false);
  const [selectedPassToAdd, setSelectedPassToAdd] = useState('');
  const [newPassCustomRata, setNewPassCustomRata] = useState('0 / 12');
  const [newPassCustomSuspensionDays, setNewPassCustomSuspensionDays] = useState('30');
  const [newPassCustomPrice, setNewPassCustomPrice] = useState('');

  const [isEditingDiscount, setIsEditingDiscount] = useState(false);
  const [discountInput, setDiscountInput] = useState('');
  const [isEditingSystemDiscount, setIsEditingSystemDiscount] = useState(false);
  const [systemDiscountInput, setSystemDiscountInput] = useState('');

  // STANY DLA RABATU NA OBÓZ / WYDARZENIE
  const [isEditingCampDiscount, setIsEditingCampDiscount] = useState(false);
  const [campDiscountTypeInput, setCampDiscountTypeInput] = useState<'jednorazowy' | 'staly'>('jednorazowy');
  const [campDiscountAmountInput, setCampDiscountAmountInput] = useState('');
  const [campDiscountUnitInput, setCampDiscountUnitInput] = useState<'PLN' | '%'>('PLN');
  const [campDiscountExpirationInput, setCampDiscountExpirationInput] = useState('');

  const [isPassHistoryOpen, setIsPassHistoryOpen] = useState(false);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newClient, setNewClient] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    price: '0.00 PLN',
    wallet: '0.00 PLN',
    registered: todayStr,
    selectedPass: '',
    isContractMigration: false,
    customRata: '0 / 12',
    customSuspensionDays: '30',
    customContractPrice: ''
  });

  const getLatestPassExpiry = (passes: any[]): string | null => {
    if (!passes || passes.length === 0) return null;
    const validDates = passes
      .map((k: any) => k.waznyDo)
      .filter(Boolean)
      .sort((a: string, b: string) => b.localeCompare(a));
    return validDates.length > 0 ? validDates[0] : null;
  };

  const getPassPrice = (passes: any[]): string => {
    if (!passes || passes.length === 0) return '0.00 PLN';
    const latest = passes.reduce((prev: any, curr: any) => {
      return (!prev || (curr.waznyDo && curr.waznyDo > prev.waznyDo)) ? curr : prev;
    }, null);
    return latest?.cena || '0.00 PLN';
  };

  // ZLICZANIE KWALIFIKOWANYCH TRANSAKCJI DO CIĄGŁOŚCI OD OSTATNIEGO RESETU
  const getQualifiedContinuityTransactions = (client: any, katalogList: any[] = dostepneKarnety) => {
    if (!client) return [];

    const utraty = (client.transakcje || []).filter((t: any) => String(t.typ_operacji || '').toLowerCase() === 'utrata_ciaglosci');
    let lastResetDate = '1970-01-01T00:00:00.000Z';
    if (utraty.length > 0) {
      utraty.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      lastResetDate = utraty[0].created_at;
    }

    return (client.transakcje || []).filter((t: any) => {
      if (new Date(t.created_at) <= new Date(lastResetDate)) return false;

      const typOp = String(t.typ_operacji || '').toLowerCase();
      const opis = String(t.opis || '').toLowerCase();

      // WYKLUCZENIA:
      // A) Usunięcia, edycje, zwroty, auto-przedłużenia po wygaśnięciu
      if (
        opis.includes('usunięcie') ||
        opis.includes('usuniecie') ||
        opis.includes('anulow') ||
        opis.includes('zwrot') ||
        typOp === 'edycja_karnetu' ||
        typOp === 'auto_przedluzenie_karnetu'
      ) {
        return false;
      }

      // B) Umowy 12M i raty - NIE budują ciągłości
      if (
        typOp.includes('umow') || 
        opis.includes('umow') || 
        typOp.includes('rata') || 
        opis.includes('rata') || 
        typOp === 'oplata_raty_12m' || 
        typOp === 'oplata_raty_12m_autopay' || 
        typOp === 'zakup_umowy'
      ) {
        return false;
      }

      // C) Karnety Medicover - NIE budują ciągłości
      if (opis.includes('medicover') || typOp.includes('medicover')) return false;

      // D) Wejścia pojedyncze - NIE budują ciągłości
      if (opis.includes('1 wejście') || opis.includes('1 wejscie') || opis.includes('pojedyncz')) return false;

      // Kwalifikowane typy zakupów karnetów standardowych
      const isPassPurchase = 
        typOp === 'zakup_karnetu' || 
        typOp === 'zakup_karnetu_autopay' || 
        typOp === 'pass_purchase' ||
        typOp === 'pass_extend' ||
        opis.includes('karnet') || 
        opis.includes('przedłuż') || 
        opis.includes('przedluz') || 
        opis.includes('wejsc') || 
        opis.includes('wejść');

      if (!isPassPurchase) return false;

      // Weryfikacja kwoty: musi być > 150 zł (0 zł oraz <= 150 zł są wyłączone)
      let kwotaTransakcji = Math.abs(parseFloat(String(t.kwota ?? t.kwota_autopay ?? '0').replace(/[^0-9.-]/g, '')) || 0);
      if (kwotaTransakcji === 0 && opis.includes('pln')) {
        const matchPln = opis.match(/(\d+(?:[.,]\d+)?)\s*pln/i);
        if (matchPln) {
          kwotaTransakcji = parseFloat(matchPln[1].replace(',', '.'));
        }
      }

      if (kwotaTransakcji <= 150) return false;

      // E) Zakupy z jakimkolwiek kodem rabatowym lub w promocji - NIE budują ciągłości
      if (isPromoOrCodeTransaction(t, kwotaTransakcji, katalogList)) return false;

      return true;
    });
  };

  // LICZENIE BAZOWEJ LICZBY KWALIFIKOWANYCH ZAKUPÓW (Z FALLBACKIEM DLA AKTYWNEGO KARNETU)
  const getBaseContinuityPurchaseCount = (client: any, katalogList: any[] = dostepneKarnety): number => {
    if (!client) return 0;
    const transakcjeKarnetow = getQualifiedContinuityTransactions(client, katalogList);
    let count = transakcjeKarnetow.length;

    if (count === 0 && Array.isArray(client.karnetyKlubowicza) && client.karnetyKlubowicza.length > 0) {
      const activeEligible = client.karnetyKlubowicza.some((k: any) => {
        if (isContractPassCheck(k)) return false;
        const nazwaK = String(k.nazwa || '').toLowerCase();
        const znizkaK = String(k.znizkaProcentowa || '').toLowerCase();
        if (
          nazwaK.includes('medicover') ||
          nazwaK.includes('1 wejście') ||
          nazwaK.includes('pojedyncz') ||
          nazwaK.includes('promo') ||
          nazwaK.includes('kod') ||
          znizkaK.includes('kod') ||
          znizkaK.includes('promo')
        ) {
          return false;
        }
        const pCena = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
        return pCena > 150;
      });
      if (activeEligible) count = 1;
    }

    return count;
  };

  // NALICZANIE CIĄGŁOŚCI: SZTYWNE PROGI 2% -> 4% -> +1% DO MAX 25% (Z UWZGLĘDNIENIEM KOREKTY LICZNIKA Z OŁÓWKA)
  const calculateStandardSystemDiscount = (client: any, katalogList: any[] = dostepneKarnety, countOffset: number = 0) => {
    if (!client) return 0;

    // 1. Nadrzędność rabatu stałego: jeśli klient ma rabat stały, rabat za ciągłość wynosi 0%
    const stalyRabat = parseFloat(String(client.discount || '0').replace(/[^0-9.]/g, '')) || 0;
    if (stalyRabat > 0) return 0;

    // 2. Jeśli utracono ciągłość
    if (client.hasLostContinuity === true || client.hasLostContinuity === 'true' || client.has_lost_continuity === true || client.has_lost_continuity === 'true') {
      return 0;
    }

    const baseCount = getBaseContinuityPurchaseCount(client, katalogList);
    const effectiveCount = Math.max(0, baseCount + Math.trunc(countOffset));

    if (effectiveCount <= 0) return 0;
    if (effectiveCount === 1) return 2;
    if (effectiveCount === 2) return 4;
    return Math.min(25, 4 + (effectiveCount - 2));
  };

  const calculateSystemDiscount = (client: any, katalogList: any[] = dostepneKarnety) => {
    if (!client) return 0;

    // Nadrzędność rabatu stałego: jeśli jest stały, ciągłość = 0%
    const stalyRabat = parseFloat(String(client.discount || '0').replace(/[^0-9.]/g, '')) || 0;
    if (stalyRabat > 0) return 0;

    if (client.hasLostContinuity === true || client.hasLostContinuity === 'true' || client.has_lost_continuity === true || client.has_lost_continuity === 'true') {
      return 0;
    }

    const countOffset = Math.trunc(parseFloat(String(client.systemDiscountOffset ?? client.system_discount_offset ?? '0')) || 0);
    return calculateStandardSystemDiscount(client, katalogList, countOffset);
  };

  const getEffectiveDiscount = (client: any, isContract: boolean = false, basePriceToCheck?: number, passNameToCheck?: string) => {
    if (!client) return 0;

    // 1. Rabat stały jest absolutnie nadrzędny
    const staly = parseFloat(String(client.discount || '0').replace(/[^0-9.]/g, '')) || 0;
    if (staly > 0) return staly;

    // 2. Umowy 12M nigdy nie mają rabatu za ciągłość
    if (isContract) return 0;

    // 3. Karnety <= 150 zł nie mają rabatu za ciągłość
    if (basePriceToCheck !== undefined && basePriceToCheck <= 150) return 0;

    // 4. Karnety Medicover nie mają rabatu za ciągłość
    const pName = String(passNameToCheck || '').toLowerCase();
    if (pName.includes('medicover')) return 0;

    return calculateSystemDiscount(client);
  };

  const promoteWaitlistForClass = async (classKey: string) => {
    const { data: participants } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('class_key', classKey);

    if (!participants) return;

    const lastUnderscore = classKey.lastIndexOf('_');
    const classId = lastUnderscore !== -1 ? classKey.substring(0, lastUnderscore) : classKey;
    let limit = 12;

    const [{ data: szablon }, { data: jednorazowe }, { data: nadpisanie }] = await Promise.all([
      supabase.from('grafik_zajec').select('*').eq('id', classId).maybeSingle(),
      supabase.from('zajecia_jednorazowe').select('*').eq('id', classId).maybeSingle(),
      supabase.from('nadpisania_zajec').select('*').eq('class_key', classKey).maybeSingle()
    ]);

    if (nadpisanie?.limit) limit = nadpisanie.limit;
    else if (szablon?.limit || szablon?.limit_miejsc) limit = szablon.limit || szablon.limit_miejsc;
    else if (jednorazowe?.limit_miejsc || jednorazowe?.limit) limit = jednorazowe.limit_miejsc || jednorazowe.limit;

    const mainList = participants.filter((p: any) => p.status === 'zapisany');
    const firstWaitlist = participants.find((p: any) => p.status === 'krzesełko');

    if (mainList.length < limit && firstWaitlist) {
      await supabase
        .from('zapisy_zajec')
        .update({ status: 'zapisany' })
        .eq('class_key', classKey)
        .eq('klient_id', firstWaitlist.klient_id);

      const { data: promotedClient } = await supabase
        .from('klienci')
        .select('*')
        .eq('id', firstWaitlist.klient_id)
        .single();

      const pClient = promotedClient as any;
      const name = pClient
        ? `${pClient.Imię || pClient.firstName || ''} ${pClient.Nazwisko || pClient.lastName || ''}`.trim()
        : `ID: ${firstWaitlist.klient_id}`;

      const classDetails = findClassDetailsInGrafik(classKey, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
      const sessionLabel = classDetails ? `${classDetails.title} (${classDetails.fullDateFormatted} ${classDetails.timeFormatted})` : classKey;

      await supabase.from('transakcje').insert([{
        klient_id: firstWaitlist.klient_id,
        typ_operacji: 'zajecia_awans_rezerwa',
        class_key: classKey,
        opis: `Automatyczny awans: ${name} przepisany z listy rezerwowej (krzesełka) na listę główną: ${sessionLabel}. Status: ✅ Lista główna.`
      }]);
    }
  };

  // Zajęcia objęte dostępem dodatkowym klubowicza (np. HYROX Kraków) nie zabrały wejścia – wypisanie go nie zwraca.
  const zajeciaZDostepu = (klient: KlientZDostepami, classKey: string): boolean => {
    if (!classKey || String(classKey).startsWith('auto_')) return false;
    const cd = findClassDetailsInGrafik(classKey, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
    return !!(cd && dostepObejmujeZajecia(klient, cd.title, cd.isoDateStr));
  };

  const zapiszDostepyDodatkowe = async (lista: DostepDodatkowy[]): Promise<boolean> => {
    if (!profileClient) return false;
    const { error } = await supabase.from('klienci').update({ dostepy_dodatkowe: lista }).eq('id', profileClient.id);
    if (error) {
      alert(`Nie udało się zapisać dostępu: ${error.message}`);
      return false;
    }
    const zmieniony = { ...profileClient, dostepy_dodatkowe: lista };
    setProfileClient(zmieniony);
    setClients(prev => prev.map(c => c.id === profileClient.id ? { ...c, dostepy_dodatkowe: lista } : c));
    loadData(profileClient.id);
    return true;
  };

  const handleAutoWypiszPoZablokowaniu = async (klientId: number, targetClientObj: any, powodBlokadyText: string) => {
    const now = new Date();
    const todayBeginning = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    let cancelledCount = 0;
    let doZwrotu = 0;
    const { data: userSignups } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('klient_id', klientId);

    if (userSignups && userSignups.length > 0) {
      for (const signup of userSignups) {
        const dateObj = parseDateFromClassKey(signup.class_key);
        if (dateObj >= todayBeginning) {
          await supabase
            .from('zapisy_zajec')
            .delete()
            .eq('class_key', signup.class_key)
            .eq('klient_id', klientId);
          cancelledCount++;
          if (!zajeciaZDostepu(targetClientObj, signup.class_key)) doZwrotu++;

          await promoteWaitlistForClass(signup.class_key);
        }
      }
    }

    if (cancelledCount > 0 && targetClientObj) {
      let updatedKarnety = safeJsonParse(targetClientObj.karnetyKlubowicza, []);
      const passIndex = updatedKarnety.findIndex((k: any) => k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);

      if (passIndex !== -1 && doZwrotu > 0) {
        const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
        updatedKarnety[passIndex] = {
          ...updatedKarnety[passIndex],
          pozostaloWejsc: currentRemaining + doZwrotu
        };
        await supabase.from('klienci').update({ karnetyKlubowicza: updatedKarnety }).eq('id', klientId);
      }

      await supabase.from('transakcje').insert([{
        klient_id: klientId,
        typ_operacji: 'zajecia_wypis',
        opis: `Wypisanie przez klub: automatycznie anulowano ${cancelledCount} przyszłych rezerwacji z powodu blokady konta (${powodBlokadyText}). Zwrócono ${doZwrotu} wejść do puli.`
      }]);
    }
  };

  const handleAutoWypiszPoZawieszeniu = async (klientId: number, zawieszonyOd: string, zawieszonyDo: string, nazwaKarnetu: string) => {
    const now = new Date();
    const todayBeginning = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    let cancelledCount = 0;
    let doZwrotu = 0;
    const { data: klientDostepy } = await supabase.from('klienci').select('dostepy_dodatkowe').eq('id', klientId).maybeSingle();
    const { data: userSignups } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('klient_id', klientId);

    if (userSignups && userSignups.length > 0) {
      for (const signup of userSignups) {
        const classDate = parseDateFromClassKey(signup.class_key);
        const classDateStr = classDate.toISOString().split('T')[0];

        const isAfterStart = classDateStr >= zawieszonyOd;
        const isBeforeEnd = !zawieszonyDo || classDateStr <= zawieszonyDo;

        if (isAfterStart && isBeforeEnd && classDate >= todayBeginning) {
          await supabase
            .from('zapisy_zajec')
            .delete()
            .eq('class_key', signup.class_key)
            .eq('klient_id', klientId);
          cancelledCount++;
          if (!zajeciaZDostepu(klientDostepy, signup.class_key)) doZwrotu++;

          await promoteWaitlistForClass(signup.class_key);
        }
      }
    }

    if (cancelledCount > 0) {
      const { data: klientData } = await supabase.from('klienci').select('karnetyKlubowicza').eq('id', klientId).single();
      if (klientData) {
        let updatedKarnety = safeJsonParse(klientData.karnetyKlubowicza, []);
        const passIndex = updatedKarnety.findIndex((k: any) => k.nazwa === nazwaKarnetu && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);

        if (passIndex !== -1 && doZwrotu > 0) {
          const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
          updatedKarnety[passIndex] = {
            ...updatedKarnety[passIndex],
            pozostaloWejsc: currentRemaining + doZwrotu
          };
          await supabase.from('klienci').update({ karnetyKlubowicza: updatedKarnety }).eq('id', klientId);
        }
      }

      await supabase.from('transakcje').insert([{
        klient_id: klientId,
        typ_operacji: 'zajecia_wypis',
        opis: `Wypisanie przez klub: automatycznie anulowano ${cancelledCount} przyszłych rezerwacji z powodu zawieszenia karnetu ${nazwaKarnetu}. Zwrócono ${doZwrotu} wejść do puli.`
      }]);
    }
  };

  const handleWypiszZajecia = async (zajecieItem: any) => {
    if (!profileClient || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      const bezWejscia = zajeciaZDostepu(profileClient, zajecieItem.classKey);
      const zwrocicWejscie = !bezWejscia && confirm("Czy zwrócić klubowiczowi wejście na karnet?");

      let karnetyZaktualizowane = safeJsonParse(profileClient.karnetyKlubowicza, []);
      if (zwrocicWejscie) {
        const passIndex = karnetyZaktualizowane.findIndex((k: any) => k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
        if (passIndex !== -1) {
          const currentRemaining = parseInt(karnetyZaktualizowane[passIndex].pozostaloWejsc, 10) || 0;
          karnetyZaktualizowane[passIndex] = {
            ...karnetyZaktualizowane[passIndex],
            pozostaloWejsc: currentRemaining + 1,
            zeroEntriesGraceUntil: null,
            statusTekst: karnetyZaktualizowane[passIndex].waznyDo ? `Ważny do: ${karnetyZaktualizowane[passIndex].waznyDo}` : 'Aktywny'
          };
        }
      }

      if (String(zajecieItem.classKey || '').startsWith('auto_')) {
        const grafikId = String(zajecieItem.classKey).replace('auto_', '');
        await supabase
          .from('automatyczne_zapisy')
          .delete()
          .eq('grafik_id', grafikId)
          .eq('klient_id', profileClient.id);
      }

      if (zajecieItem.classKey && !String(zajecieItem.classKey).startsWith('auto_')) {
        await supabase
          .from('zapisy_zajec')
          .delete()
          .eq('class_key', zajecieItem.classKey)
          .eq('klient_id', profileClient.id);

        await promoteWaitlistForClass(zajecieItem.classKey);
      }

      const sigToRemove = normalizeClassSignature(zajecieItem.data, zajecieItem.zajecia);
      const stareNadchodzace = safeJsonParse(profileClient.zapisyNadchodzace, []);
      const uaktualnioneNadchodzace = stareNadchodzace.filter((z: any) => {
        const itemSig = normalizeClassSignature(z.data, z.zajecia);
        return z.id !== zajecieItem.id && z.classKey !== zajecieItem.classKey && itemSig !== sigToRemove;
      });

      const nowyWypis = {
        ...zajecieItem,
        id: Date.now(),
        wypisujacy: '🛡️ Trener / Klub (Panel)',
        data_operacji: new Date().toISOString()
      };
      const stareWypisy = safeJsonParse(profileClient.zapisyWypisy, []);
      const uaktualnioneWypisy = [nowyWypis, ...stareWypisy];

      await supabase.from('klienci').update({
        karnetyKlubowicza: karnetyZaktualizowane,
        zapisyNadchodzace: uaktualnioneNadchodzace,
        zapisyWypisy: uaktualnioneWypisy
      }).eq('id', profileClient.id);

      const classDetails = findClassDetailsInGrafik(zajecieItem.classKey, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
      const sessionName = classDetails ? classDetails.title : zajecieItem.zajecia;
      const sessionDate = classDetails ? `${classDetails.fullDateFormatted} ${classDetails.timeFormatted}` : zajecieItem.data;

      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: 'zajecia_wypis',
        kwota: null,
        class_key: zajecieItem.classKey || null,
        opis: `${profileClient.firstName} ${profileClient.lastName} Wypisanie z treningu przez klub: ${sessionName} (${sessionDate}).${bezWejscia ? ' Bez zwrotu wejścia (dostęp dodatkowy).' : zwrocicWejscie ? ' Zwrócono 1 wejście do puli.' : ''}`
      }]);

      await loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleWypiszWszystkieNadchodzace = async (upcomingItems: any[]) => {
    if (!profileClient || !upcomingItems || upcomingItems.length === 0 || isSubmittingRef.current) return;

    if (!confirm(`Czy na pewno chcesz wypisać klubowicza ze WSZYSTKICH (${upcomingItems.length}) nadchodzących zajęć?`)) {
      return;
    }

    isSubmittingRef.current = true;
    try {
      // Bez zajęć z dostępu dodatkowego – one nie zabrały wejścia.
      const liczbaDoZwrotu = upcomingItems.filter(it => !zajeciaZDostepu(profileClient, it.classKey)).length;
      const zwrocicWejscia = liczbaDoZwrotu > 0 && confirm(`Czy zwrócić klubowiczowi wejścia na karnet za anulowane rezerwacje (${liczbaDoZwrotu} wejść)?`);

      let karnetyZaktualizowane = safeJsonParse(profileClient.karnetyKlubowicza, []);
      if (zwrocicWejscia) {
        const passIndex = karnetyZaktualizowane.findIndex((k: any) => k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
        if (passIndex !== -1) {
          const currentRemaining = parseInt(karnetyZaktualizowane[passIndex].pozostaloWejsc, 10) || 0;
          karnetyZaktualizowane[passIndex] = {
            ...karnetyZaktualizowane[passIndex],
            pozostaloWejsc: currentRemaining + liczbaDoZwrotu,
            zeroEntriesGraceUntil: null,
            statusTekst: karnetyZaktualizowane[passIndex].waznyDo ? `Ważny do: ${karnetyZaktualizowane[passIndex].waznyDo}` : 'Aktywny'
          };
        }
      }

      const noweWypisy: any[] = [];

      for (const item of upcomingItems) {
        if (String(item.classKey || '').startsWith('auto_')) {
          const grafikId = String(item.classKey).replace('auto_', '');
          await supabase
            .from('automatyczne_zapisy')
            .delete()
            .eq('grafik_id', grafikId)
            .eq('klient_id', profileClient.id);
        } else if (item.classKey) {
          await supabase
            .from('zapisy_zajec')
            .delete()
            .eq('class_key', item.classKey)
            .eq('klient_id', profileClient.id);

          await promoteWaitlistForClass(item.classKey);
        }

        noweWypisy.push({
          ...item,
          id: Date.now() + Math.random(),
          wypisujacy: '🛡️ Trener / Klub (Wypis masowy)',
          data_operacji: new Date().toISOString()
        });
      }

      const stareWypisy = safeJsonParse(profileClient.zapisyWypisy, []);
      const uaktualnioneWypisy = [...noweWypisy, ...stareWypisy];

      await supabase.from('klienci').update({
        karnetyKlubowicza: karnetyZaktualizowane,
        zapisyNadchodzace: [],
        zapisyWypisy: uaktualnioneWypisy
      }).eq('id', profileClient.id);

      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: 'zajecia_wypis',
        kwota: null,
        opis: `${profileClient.firstName} ${profileClient.lastName} Masowe wypisanie ze wszystkich nadchodzących zajęć (${upcomingItems.length} treningów) przez klub.${zwrocicWejscia ? ` Zwrócono ${liczbaDoZwrotu} wejść do puli.` : ''}`
      }]);

      alert(`Pomyślnie wypisano ze wszystkich ${upcomingItems.length} nadchodzących zajęć.`);
      await loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const loadData = async (specificClientId?: number) => {
    const [
      klienciData,
      karnetyData,
      transakcjeData,
      trenerzyData,
      grafikData,
      jednorazoweData,
      nadpisaniaData,
      zapisyData,
      autoZapisyData
    ] = await Promise.all([
      fetchAllFromSupabase('klienci', 'id', true, 30),
      fetchAllFromSupabase('karnety', 'id', true, 20),
      fetchAllFromSupabase('transakcje', 'created_at', false, 50),
      fetchAllFromSupabase('trenerzy', 'id', true, 20),
      fetchAllFromSupabase('grafik_zajec', 'id', true, 20),
      fetchAllFromSupabase('zajecia_jednorazowe', 'id', false, 20),
      fetchAllFromSupabase('nadpisania_zajec', 'id', false, 30),
      fetchAllFromSupabase('zapisy_zajec', 'id', false, 50),
      fetchAllFromSupabase('automatyczne_zapisy', 'id', true, 20)
    ]);

    if (trenerzyData) setZespolTrenerzy(trenerzyData);
    if (grafikData) setZapisaneZajecia(grafikData);
    if (jednorazoweData) setJednorazoweZajecia(jednorazoweData);
    if (zapisyData) setWszystkieZapisy(zapisyData);
    if (autoZapisyData) setAutomatyczneZapisy(autoZapisyData);
    if (transakcjeData) setWszystkieTransakcje(transakcjeData);

    if (nadpisaniaData) {
      const nadpisaniaMap: { [key: string]: any } = {};
      nadpisaniaData.forEach((n: any) => {
        nadpisaniaMap[n.class_key] = n;
      });
      setNadpisaneZajeciaDni(nadpisaniaMap);
    }

    let ustrukturyzowaneKarnety: any[] = [];
    if (karnetyData) {
      ustrukturyzowaneKarnety = karnetyData.map((k: any) => {
        let meta: Record<string, any> = {};
        try {
          meta = JSON.parse(k.inne_ustawienia || '{}');
        } catch(e) {}

        const is12M = k.typ_karnetu === 'Umowa 12 miesięcy' || meta.isContract12M === true;
        const isTimeBased = k.typ_karnetu === 'Na czas';

        return {
          ...k,
          cena: k.cena_brutto || k.cena || '0.00',
          limitCzasowy: k.dlugosc || k.limitCzasowy || '',
          isContract12M: is12M,
          ilosc_wejsc: (is12M || isTimeBased) ? null : (k.ilosc_wejsc || meta.ilosc_wejsc || meta.iloscTreningow || null)
        };
      });
      setDostepneKarnety(ustrukturyzowaneKarnety);
    }

    if (klienciData) {
      const todayDate = new Date();
      const todayBeginning = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
      const todayDateOnly = todayDate.toISOString().split('T')[0];
      const yesterday = new Date(todayDate);
      yesterday.setDate(yesterday.getDate() - 1);
      const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

      // Zmapowanie liczby i dat przyszłych rezerwacji dla każdego klienta
      const clientFutureBookingsMap = new Map<number, number>();
      const clientFutureBookingDatesMap = new Map<number, string[]>();

      if (zapisyData && zapisyData.length > 0) {
        zapisyData.forEach((s: any) => {
          if (!s.klient_id) return;
          const classDate = parseDateFromClassKey(s.class_key);
          const classDateIso = `${classDate.getFullYear()}-${String(classDate.getMonth() + 1).padStart(2, '0')}-${String(classDate.getDate()).padStart(2, '0')}`;
          
          if (classDate >= todayBeginning) {
            const kId = Number(s.klient_id);
            clientFutureBookingsMap.set(kId, (clientFutureBookingsMap.get(kId) || 0) + 1);

            const prevDates = clientFutureBookingDatesMap.get(kId) || [];
            prevDates.push(classDateIso);
            clientFutureBookingDatesMap.set(kId, prevDates);
          }
        });
      }
      const enrichedPromises = klienciData.map(async (c: any) => {
        const rawKeys = Object.keys(c);
        const clientTransakcje = transakcjeData ? transakcjeData.filter((t: any) => String(t.klient_id) === String(c.id)) : [];
        const powiazanyTrener = trenerzyData?.find((t: any) => t.email && t.email === (c['E-mail'] || c.email));
        const futureBookingDates = clientFutureBookingDatesMap.get(Number(c.id)) || [];
        const hasFutureBookings = futureBookingDates.length > 0;
        
        let parsedKarnety = safeJsonParse(c.karnetyKlubowicza || c.karnetyklubowicza, []);

        let continuityNotice = c.continuityBreakNotice || c.continuity_break_notice || null;
        if (typeof continuityNotice === 'string') {
          try { continuityNotice = JSON.parse(continuityNotice); } catch(e) {}
        }
        if (continuityNotice?.expiresAt && continuityNotice.expiresAt < todayDateOnly) {
          continuityNotice = null;
        }

        let currentWalletNum = getWalletNumber(c.Portfel ?? c.portfel ?? c.wallet);
        let walletChanged = false;
        let karnetyZmienione = false;
        let continuityBroken = c.hasLostContinuity === true || c.hasLostContinuity === 'true' || c.has_lost_continuity === true || c.has_lost_continuity === 'true';

        // 1. WERYFIKACJA STANU KARNETU, POPRAWNA OBSŁUGA BUFORA ORAZ AUTOMATYCZNE ZAMYKANIE MINIONYCH ZAWIESZEŃ
        parsedKarnety = parsedKarnety.map((k: any) => {
          const pasujacyDef = ustrukturyzowaneKarnety.find(dk => dk.nazwa === k.nazwa);
          const isContract = isContractPassCheck(k, pasujacyDef);
          const isTimeBased = pasujacyDef?.typ_karnetu === 'Na czas';
          const isQuantityPass = !isContract && !isTimeBased && (k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);

          // AUTOMATYCZNE ZAMKNIĘCIE ZAKOŃCZONEGO ZAWIESZENIA (PO TERMINIE DO)
          if (k.zawieszonyOd && k.zawieszonyDo && k.zawieszonyDo < todayDateOnly) {
            const passHist = safeJsonParse(k.historiaZawieszen, []);
            const updatedHist = passHist.map((h: any) => 
              h.status === 'aktywne' ? { ...h, status: 'zakonczone', dataOdwieszenia: k.zawieszonyDo } : h
            );
            k.zawieszonyOd = null;
            k.zawieszonyDo = null;
            k.historiaZawieszen = updatedHist;
            k.statusTekst = isContract 
              ? `Umowa 12M (${k.rata || '0 / 12'}) - Ważny do: ${k.waznyDo}` 
              : `Ważny do: ${k.waznyDo}`;
            karnetyZmienione = true;
          }

          if (isContract) {
            if (!k.isContract12M) {
              k.isContract12M = true;
              karnetyZmienione = true;
            }
            k.pozostaloWejsc = null;
            k.poczatkoweWejsc = null;
            if (k.contractSuspensionDaysLeft === undefined) {
              k.contractSuspensionDaysLeft = 30;
              karnetyZmienione = true;
            }
            if (!k.rata) {
              k.rata = '0 / 12';
              karnetyZmienione = true;
            }
          } else if (isTimeBased) {
            k.pozostaloWejsc = null;
            k.poczatkoweWejsc = null;
          } else if (k.pozostaloWejsc === undefined || k.pozostaloWejsc === null) {
            if (pasujacyDef && pasujacyDef.ilosc_wejsc !== null) {
              const valWejsc = parseInt(pasujacyDef.ilosc_wejsc, 10);
              k.pozostaloWejsc = valWejsc;
              k.poczatkoweWejsc = valWejsc;
              karnetyZmienione = true;
            }
          }

          // KARNETY ILOŚCIOWE: Korekta błędnego bufora i obsługa wejść
          if (isQuantityPass) {
            if (hasFutureBookings && k.zeroEntriesGraceUntil) {
              k.zeroEntriesGraceUntil = null;
              k.statusTekst = k.waznyDo ? `Ważny do: ${k.waznyDo}` : 'Aktywny';
              karnetyZmienione = true;
            }

            const isExpiredDate = k.waznyDo && k.waznyDo < todayDateOnly;
            if (isExpiredDate && k.pozostaloWejsc > 0) {
              k.pozostaloWejsc = 0;
              k.statusTekst = 'Karnet wygasł (wejścia wyzerowane)';
              karnetyZmienione = true;
            }

            if (k.pozostaloWejsc <= 0) {
              const passPriceNum = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
              const isLowPrice = passPriceNum <= 150;

              if (isLowPrice) {
                const labelWejsc = (k.poczatkoweWejsc === 1 || (k.nazwa || '').toLowerCase().includes('1 wejście') || (k.nazwa || '').toLowerCase().includes('pojedyncz'))
                  ? 'Wykorzystano wejście'
                  : 'Wykorzystano wejścia';

                if (k.zeroEntriesGraceUntil !== null || k.statusTekst !== labelWejsc) {
                  karnetyZmienione = true;
                  k.zeroEntriesGraceUntil = null;
                  k.statusTekst = labelWejsc;
                }
              } else if (hasFutureBookings && (!k.waznyDo || k.waznyDo >= yesterdayStr)) {
                if (k.zeroEntriesGraceUntil !== null) {
                  k.zeroEntriesGraceUntil = null;
                  karnetyZmienione = true;
                }
                k.statusTekst = `Zarezerwowano wejścia (wygasa ${k.waznyDo})`;
              } else {
                const tomorrowDate = new Date();
                tomorrowDate.setDate(tomorrowDate.getDate() + 1);
                const tomorrowStr = tomorrowDate.toISOString().split('T')[0];

                if (!k.zeroEntriesGraceUntil) {
                  karnetyZmienione = true;
                  k.zeroEntriesGraceUntil = tomorrowStr;
                  if (!k.waznyDo || k.waznyDo < tomorrowStr) {
                    k.waznyDo = tomorrowStr;
                  }
                  k.statusTekst = `Wykorzystano wejścia (wygasa ${tomorrowStr} bufor ciągłości)`;
                }
              }
            }
          }
          return k;
        });

        // 2. AUTOMATYCZNA ROTACJA LUB AUTO-PRZEDŁUŻENIE (DLA KARNETÓW CZASOWYCH PO DNIU BUFOROWYM)
        const waitingPassIndex = parsedKarnety.findIndex((k: any, idx: number) =>
          idx > 0 && (k.statusTekst?.includes('Oczekujący') || (k.waznyDo && k.waznyDo >= todayDateOnly))
        );

        let primaryPass = parsedKarnety[0];
        if (primaryPass && !isContractPassCheck(primaryPass)) {
          const defPrimary = ustrukturyzowaneKarnety.find(dk => dk.nazwa === primaryPass.nazwa);
          const isTimeBasedPass = defPrimary?.typ_karnetu === 'Na czas' || (!primaryPass.pozostaloWejsc && primaryPass.pozostaloWejsc !== 0);

          const isPrimaryFinished = (primaryPass.waznyDo && primaryPass.waznyDo < yesterdayStr) ||
                                     (!isTimeBasedPass && primaryPass.pozostaloWejsc !== null && primaryPass.pozostaloWejsc <= 0 && !hasFutureBookings);

          if (isPrimaryFinished && waitingPassIndex !== -1) {
            const nextPass = parsedKarnety[waitingPassIndex];
            const defNext = ustrukturyzowaneKarnety.find(dk => dk.nazwa === nextPass.nazwa);
            const nextNewExpiry = getCalendarExpiryDate(todayDateOnly, defNext?.limitCzasowy || nextPass.limitCzasowy || '1 miesiąc');

            parsedKarnety = parsedKarnety.filter((_: any, idx: number) => idx !== 0);
            parsedKarnety[waitingPassIndex - 1] = {
              ...nextPass,
              waznyDo: nextNewExpiry,
              statusTekst: `Ważny do: ${nextNewExpiry}`
            };
            karnetyZmienione = true;
            primaryPass = parsedKarnety[0];
          } else if (isPrimaryFinished && waitingPassIndex === -1 && isTimeBasedPass) {
            const hasBookingsAfterExpiry = futureBookingDates.some(bDate => bDate > (primaryPass.waznyDo || todayDateOnly));
            const alreadyExtendedForThisExpiry = primaryPass.lastAutoExtendedForExpiry === primaryPass.waznyDo;

            if (hasBookingsAfterExpiry && !alreadyExtendedForThisExpiry) {
              const defKarnetu = ustrukturyzowaneKarnety.find(dk => dk.nazwa === primaryPass.nazwa);
              const basePrice = defKarnetu ? parseFloat(defKarnetu.cena) : (parseFloat(String(primaryPass.cena).replace(/[^0-9.-]/g, '')) || 0);

              const currentDiscountPercent = getEffectiveDiscount(c, false, basePrice, primaryPass.nazwa);
              const priceAfterDiscount = basePrice * (1 - currentDiscountPercent / 100);

              const extendedExpiry = getCalendarExpiryDate(todayDateOnly, defKarnetu?.limitCzasowy || primaryPass.limitCzasowy || '1 miesiąc');
              const oldExpiryStr = primaryPass.waznyDo;

              currentWalletNum -= priceAfterDiscount;
              walletChanged = true;
              continuityBroken = true;

              const noticeExpiry = new Date();
              noticeExpiry.setDate(noticeExpiry.getDate() + 21);

              continuityNotice = {
                brokenAt: todayDateOnly,
                expiresAt: noticeExpiry.toISOString().split('T')[0],
                extendedPassName: primaryPass.nazwa,
                reason: `Karnet ${primaryPass.nazwa} wygasł w dniu ${oldExpiryStr}, lecz klubowicz posiadał aktywne zapisy w grafiku. Karnet został automatycznie przedłużony o kolejny okres, a ciągłość została przerwana.`
              };

              parsedKarnety[0] = {
                ...primaryPass,
                waznyDo: extendedExpiry,
                pozostaloWejsc: null,
                lastAutoExtendedForExpiry: oldExpiryStr,
                statusTekst: `Ważny do: ${extendedExpiry} (Auto-przedłużenie)`
              };

              karnetyZmienione = true;

              const { data: existingTx } = await supabase
                .from('transakcje')
                .select('id')
                .eq('klient_id', c.id)
                .eq('typ_operacji', 'auto_przedluzenie_karnetu')
                .gte('created_at', `${todayDateOnly}T00:00:00`)
                .limit(1);

              if (!existingTx || existingTx.length === 0) {
                await supabase.from('transakcje').insert([{
                  klient_id: c.id,
                  typ_operacji: 'auto_przedluzenie_karnetu',
                  kwota: -priceAfterDiscount,
                  opis: `Automatyczne przedłużenie karnetu: ${primaryPass.nazwa} z powodu przyszłych rezerwacji w grafiku. Obciążono portfel kwotą ${priceAfterDiscount.toFixed(2)} PLN. Ciągłość przerwana.`
                }]);
              }
            }
          }
        }

        let hasChanges = karnetyZmienione || walletChanged;
        let utrataCiaglosci = false;
        let finalKarnety = [];

        // 3. BEZPIECZNA WERYFIKACJA KARNETÓW (DZIEŃ X AKTYWNY -> DZIEŃ X+1 BUFOR -> DZIEŃ X+2 ZNIKA Z KONTA)
        for (const k of parsedKarnety) {
          if (isContractPassCheck(k)) {
            finalKarnety.push(k);
            continue;
          }

          const isBufferExpired = Boolean(k.waznyDo && k.waznyDo < yesterdayStr);
          const isZeroGraceExpired = k.pozostaloWejsc !== null && k.pozostaloWejsc <= 0 && k.zeroEntriesGraceUntil && k.zeroEntriesGraceUntil < todayDateOnly;
          const passPriceNum = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
          const isLowPriceExpired = k.pozostaloWejsc !== null && k.pozostaloWejsc <= 0 && passPriceNum <= 150 && k.waznyDo && k.waznyDo < todayDateOnly;

          if (isBufferExpired || isZeroGraceExpired || isLowPriceExpired) {
            hasChanges = true;
            continue;
          }

          if (hasFutureBookings) {
            finalKarnety.push(k);
            continue;
          }

          finalKarnety.push(k);
        }

        if (parsedKarnety.length > 0 && finalKarnety.length === 0) {
          utrataCiaglosci = true;
          hasChanges = true;
        }

        let currentDiscount = c.discount;
        let currentOffset = Math.trunc(parseFloat(String(c.systemDiscountOffset ?? c.system_discount_offset ?? '0')) || 0);
        let hasLostContinuity = continuityBroken || c.hasLostContinuity === true || c.hasLostContinuity === 'true' || c.has_lost_continuity === true || c.has_lost_continuity === 'true';
        let currentRabat = c.rabat !== undefined ? c.rabat : null;

        // KULOODPORNA BLOKADA ZAPĘTLANIA UTRATY CIĄGŁOŚCI W SUPABASE
        const lastPassPurchaseTime = clientTransakcje
          .filter((t: any) => {
            const typ = String(t.typ_operacji || '').toLowerCase();
            const op = String(t.opis || '').toLowerCase();
            if (typ.includes('umow') || op.includes('umow') || typ.includes('rata') || op.includes('rata') || op.includes('medicover')) return false;
            if (op.includes('usunięcie') || op.includes('usuniecie') || typ === 'auto_przedluzenie_karnetu') return false;
            return typ.includes('karnet') || typ.includes('pass_') || op.includes('karnet') || op.includes('wejsc') || op.includes('wejść');
          })
          .map((t: any) => new Date(t.created_at).getTime())
          .sort((a: number, b: number) => b - a)[0] || 0;

        const lastUtrataTime = clientTransakcje
          .filter((t: any) => String(t.typ_operacji || '').toLowerCase() === 'utrata_ciaglosci')
          .map((t: any) => new Date(t.created_at).getTime())
          .sort((a: number, b: number) => b - a)[0] || 0;

        const alreadyLoggedUtrata = lastUtrataTime > 0 && lastUtrataTime >= lastPassPurchaseTime;

        if (utrataCiaglosci) {
          if (!hasLostContinuity || Number(currentDiscount || 0) > 0 || !alreadyLoggedUtrata || Number(currentRabat || 0) !== 0 || currentOffset !== 0) {
            currentDiscount = '';
            hasLostContinuity = true;
            currentRabat = 0;
            currentOffset = 0;
            hasChanges = true;

            if (!alreadyLoggedUtrata) {
              await supabase.from('transakcje').insert([{
                klient_id: c.id,
                typ_operacji: 'utrata_ciaglosci',
                kwota: null,
                opis: 'Automatyczne usunięcie wygasłego karnetu - utrata ciągłości i zniżek'
              }]);

              clientTransakcje.push({
                typ_operacji: 'utrata_ciaglosci',
                created_at: new Date().toISOString(),
                opis: 'Automatyczne usunięcie wygasłego karnetu - utrata ciągłości i zniżek'
              });
            }
          }
        } else if (finalKarnety.length === 0) {
          if (!hasLostContinuity || Number(currentRabat || 0) !== 0 || currentOffset !== 0) {
            hasLostContinuity = true;
            currentDiscount = '';
            currentRabat = 0;
            currentOffset = 0;
            hasChanges = true;
          }
        } else if (finalKarnety.length > 0 && hasLostContinuity && !continuityBroken && (lastPassPurchaseTime > lastUtrataTime || lastUtrataTime === 0)) {
          // Klient posiada aktywny karnet i nie ma aktywnej utraty ciągłości
          hasLostContinuity = false;
          if (currentOffset < 0) currentOffset = 0;
          hasChanges = true;
        }

        // Ochrona przed starym ujemnym offsetem, który zerowałby rabat mimo aktywnego rabatu > 0 w bazie
        if (currentOffset < 0 && Number(c.rabat || 0) > 0) {
          const baseCheck = getBaseContinuityPurchaseCount({
            ...c,
            discount: currentDiscount,
            hasLostContinuity: false,
            karnetyKlubowicza: finalKarnety,
            transakcje: clientTransakcje
          }, ustrukturyzowaneKarnety);
          if (baseCheck + currentOffset <= 0) {
            currentOffset = 0;
            hasChanges = true;
          }
        }

        // PRZELICZENIE I SYNCHRONIZACJA POPRAWNEGO PROGU CIĄGŁOŚCI (0% -> 2% -> 4% -> +1% DO MAX 25%)
        const tempClientForCalc = {
          ...c,
          discount: currentDiscount,
          hasLostContinuity,
          has_lost_continuity: hasLostContinuity,
          systemDiscountOffset: currentOffset,
          system_discount_offset: currentOffset,
          karnetyKlubowicza: finalKarnety,
          transakcje: clientTransakcje
        };
        const expectedSysRabat = calculateSystemDiscount(tempClientForCalc, ustrukturyzowaneKarnety);
        if (Number(currentRabat ?? -1) !== expectedSysRabat) {
          currentRabat = expectedSysRabat;
          hasChanges = true;
        }

        const calculatedExpiry = getLatestPassExpiry(finalKarnety);
        const cenaAktywnegoKarnetu = getPassPrice(finalKarnety);

        if (hasChanges || c.Wygasa !== calculatedExpiry || c.Cena !== cenaAktywnegoKarnetu) {
           const updatePayload: any = { 
               karnetyKlubowicza: finalKarnety,
               Wygasa: calculatedExpiry,
               Cena: cenaAktywnegoKarnetu,
               discount: currentDiscount,
               rabat: currentRabat
           };

           if (rawKeys.includes('system_discount_offset')) {
             updatePayload.system_discount_offset = currentOffset;
           }
           if (rawKeys.includes('systemDiscountOffset')) {
             updatePayload.systemDiscountOffset = currentOffset;
           }
           if (rawKeys.includes('hasLostContinuity')) {
             updatePayload.hasLostContinuity = hasLostContinuity;
           }
           if (rawKeys.includes('has_lost_continuity')) {
             updatePayload.has_lost_continuity = hasLostContinuity;
           }
           if (rawKeys.includes('continuityBreakNotice')) {
             updatePayload.continuityBreakNotice = continuityNotice;
           } else if (rawKeys.includes('continuity_break_notice')) {
             updatePayload.continuity_break_notice = continuityNotice;
           }

           if (walletChanged) {
             updatePayload.Portfel = `${currentWalletNum.toFixed(2)} PLN`;
             if (rawKeys.includes('portfel')) {
               updatePayload.portfel = currentWalletNum;
             }
           }

           await supabase.from('klienci').update(updatePayload).eq('id', c.id);
        }

        const effectiveBanDate = c.blokadaDo || c.blokada_do || (finalKarnety[0]?.blokadaDo) || null;
        const effectiveBanReason = c.powodBlokady || c.powod_blokady || (finalKarnety[0]?.powodBlokady) || null;

        const rawHistZaw1 = safeJsonParse(c.historiaZawieszenGlobalna || c.historiazawieszenglobalna, []);
        const rawHistZaw2 = safeJsonParse(c.historiaZawieszen, []);
        const rawHistZaw3 = safeJsonParse(c.historiazawieszen, []);
        const mergedHistoriaZawieszen = [...rawHistZaw1, ...rawHistZaw2, ...rawHistZaw3];

        return {
          ...c,
          _rawKeys: rawKeys,
          id: c.id,
          camp_discount_type: c.camp_discount_type || null,
          camp_discount_amount: c.camp_discount_amount !== null && c.camp_discount_amount !== undefined ? Number(c.camp_discount_amount) : null,
          camp_discount_unit: c.camp_discount_unit || null,
          camp_discount_expiration: c.camp_discount_expiration || null,
          rabat: currentRabat,
          systemDiscountOffset: currentOffset,
          hasLostContinuity: hasLostContinuity,
          has_lost_continuity: hasLostContinuity,
          continuityBreakNotice: continuityNotice,
          firstName: c.Imię || c.firstName || '',
          lastName: c.Nazwisko || c.lastName || '',
          registered: c.Zarejestrowany || c.registered || '2026-06-01',
          activated: c.activated || '2026-06-01',
          expiresDate: calculatedExpiry || '',
          Wygasa: calculatedExpiry,
          price: cenaAktywnegoKarnetu,
          discount: currentDiscount || '',
          wallet: `${currentWalletNum.toFixed(2)} PLN`,
          avatarUrl: c.avatarUrl || null,
          gender: c.płeć || c.gender || '',
          phone: c['Numer tel.'] || c.telefon || c.phone || '',
          email: c['E-mail'] || c.email || '',
          birthDate: c.Urodziny || c.birthDate || '',
          blokadaDo: effectiveBanDate,
          powodBlokady: effectiveBanReason,
          umowa_oplacona_do: c.umowa_oplacona_do || null,
          isTrainer: !!powiazanyTrener,
          trenerInfo: powiazanyTrener || null,
          karnetyKlubowicza: finalKarnety, 
          transakcje: clientTransakcje,
          zapisyNadchodzace: safeJsonParse(c.zapisyNadchodzace || c.zapisy_nadchodzace, []),
          zapisyPrzeszle: safeJsonParse(c.zapisyPrzeszle || c.zapisy_przeszle, []),
          zapisyWypisy: safeJsonParse(c.zapisyWypisy || c.zapisy_wypisy, []),
          historiaZawieszen: mergedHistoriaZawieszen
        };
      });
      const enriched = await Promise.all(enrichedPromises);
      setClients(enriched);

      setProfileClient((prevProfile: any) => {
        const targetId = specificClientId || prevProfile?.id;
        if (!targetId) return null;
        const currentActive = enriched.find((c: any) => String(c.id) === String(targetId));
        return currentActive || prevProfile;
      });
    }
  };

  useEffect(() => {
    loadData();

    const realtimeChannel = supabase
      .channel('realtime_klienci_zapisy_all_channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'zapisy_zajec' }, () => loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'automatyczne_zapisy' }, () => loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'grafik_zajec' }, () => loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nadpisania_zajec' }, () => loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'zajecia_jednorazowe' }, () => loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'klienci' }, () => loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transakcje' }, () => loadData())
      .subscribe();

    return () => {
      supabase.removeChannel(realtimeChannel);
    };
  }, []);

  const openProfile = async (clientToOpen: any) => {
    setProfileClient(clientToOpen);
    setCampDiscountTypeInput(clientToOpen.camp_discount_type === 'staly' ? 'staly' : 'jednorazowy');
    setCampDiscountAmountInput(clientToOpen.camp_discount_amount !== null && clientToOpen.camp_discount_amount !== undefined ? String(clientToOpen.camp_discount_amount) : '');
    setCampDiscountUnitInput(clientToOpen.camp_discount_unit === '%' ? '%' : 'PLN');
    setCampDiscountExpirationInput(clientToOpen.camp_discount_expiration ? String(clientToOpen.camp_discount_expiration).split('T')[0] : '');
    loadData(clientToOpen.id);
  };

  // Profil z linku (?klient=<id>), np. z listy „Karnety w buforze ciągłości” na stronie głównej – otwierany raz
  const profilZLinku = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (profilZLinku.current === undefined) {
      profilZLinku.current = new URLSearchParams(window.location.search).get('klient');
    }
    const id = profilZLinku.current;
    if (!id || clients.length === 0) return;
    const klient = clients.find(c => String(c.id) === id);
    if (!klient) return;
    profilZLinku.current = null;
    openProfile(klient);
  }, [clients]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleToggleClientTrainer = async (client: any) => {
    if (!client.isTrainer) {
      const { error } = await supabase.from('trenerzy').insert([{
        imie_nazwisko: `${client.firstName} ${client.lastName}`.trim(),
        email: client.email,
        telefon: client.phone
      }]);
      if (error) {
        alert("Błąd przypisywania do zespołu: " + error.message);
        return;
      }
    } else {
      if (client.email) {
        await supabase.from('trenerzy').delete().eq('email', client.email);
      }
    }
    loadData();
  };

  const handleSaveDiscount = async () => {
    if (!profileClient) return;
    
    const updatedClient = { ...profileClient, discount: discountInput };
    const { error } = await supabase.from('klienci').update({ discount: discountInput }).eq('id', profileClient.id);
    
    if (error) {
      alert(`Błąd zapisu rabatu w bazie: ${error.message}`);
      return;
    }
    
    setProfileClient(updatedClient);
    setClients(prev => prev.map(c => c.id === profileClient.id ? updatedClient : c));
    setIsEditingDiscount(false);
    loadData(profileClient.id);
  };

  const handleSaveSystemDiscount = async () => {
    if (!profileClient) return;
    const rawInput = Math.max(0, Math.min(25, Math.round(parseFloat(systemDiscountInput) || 0)));
    const targetVirtualCount = discountPercentToVirtualCount(rawInput);
    const normalizedTargetPercent = targetVirtualCount === 0
      ? 0
      : targetVirtualCount === 1
      ? 2
      : Math.min(25, 4 + (targetVirtualCount - 2));

    const fakeClient = { ...profileClient };
    fakeClient.hasLostContinuity = false;
    fakeClient.has_lost_continuity = false;
    fakeClient.discount = '';
    const baseCount = getBaseContinuityPurchaseCount(fakeClient, dostepneKarnety);

    const newCountOffset = targetVirtualCount - baseCount;
    const rawKeys: string[] = profileClient._rawKeys || [];

    const updatePayload: Record<string, any> = {
      rabat: normalizedTargetPercent
    };

    if (rawKeys.length === 0 || rawKeys.includes('system_discount_offset')) {
      updatePayload.system_discount_offset = newCountOffset;
    }
    if (rawKeys.includes('systemDiscountOffset')) {
      updatePayload.systemDiscountOffset = newCountOffset;
    }
    if (rawKeys.length === 0 || rawKeys.includes('hasLostContinuity')) {
      updatePayload.hasLostContinuity = false;
    }
    if (rawKeys.includes('has_lost_continuity')) {
      updatePayload.has_lost_continuity = false;
    }

    const updatedClient = { 
        ...profileClient, 
        rabat: normalizedTargetPercent, 
        systemDiscountOffset: newCountOffset, 
        system_discount_offset: newCountOffset,
        hasLostContinuity: false,
        has_lost_continuity: false
    };
    
    const { error } = await supabase.from('klienci').update(updatePayload).eq('id', profileClient.id);
    
    if (error) {
      alert(`Błąd zapisu rabatu za ciągłość: ${error.message}`);
      return;
    }
    
    setProfileClient(updatedClient);
    setClients(prev => prev.map(c => c.id === profileClient.id ? updatedClient : c));
    setIsEditingSystemDiscount(false);
    loadData(profileClient.id);
  };

  const handleSaveCampDiscount = async () => {
    if (!profileClient || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      const amountVal = campDiscountAmountInput.trim() !== '' ? parseFloat(campDiscountAmountInput) : null;
      const expirationVal = campDiscountExpirationInput.trim() !== '' ? campDiscountExpirationInput : null;

      const payload = {
        camp_discount_type: campDiscountTypeInput,
        camp_discount_amount: amountVal,
        camp_discount_unit: campDiscountUnitInput,
        camp_discount_expiration: expirationVal
      };

      const { error } = await supabase.from('klienci').update(payload).eq('id', profileClient.id);

      if (error) {
        alert(`Błąd zapisu rabatu na obóz w bazie: ${error.message}`);
        return;
      }

      const updatedClient = {
        ...profileClient,
        ...payload
      };

      setProfileClient(updatedClient);
      setClients(prev => prev.map(c => c.id === profileClient.id ? updatedClient : c));
      setIsEditingCampDiscount(false);
      alert("Rabat na obóz został pomyślnie zapisany!");
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleRemoveCampDiscount = async () => {
    if (!profileClient || isSubmittingRef.current) return;
    if (!confirm("Czy na pewno chcesz usunąć rabat na obóz temu klubowiczowi?")) return;
    isSubmittingRef.current = true;

    try {
      const payload = {
        camp_discount_type: null,
        camp_discount_amount: null,
        camp_discount_unit: null,
        camp_discount_expiration: null
      };

      const { error } = await supabase.from('klienci').update(payload).eq('id', profileClient.id);

      if (error) {
        alert(`Błąd usuwania rabatu na obóz: ${error.message}`);
        return;
      }

      const updatedClient = {
        ...profileClient,
        ...payload
      };

      setProfileClient(updatedClient);
      setClients(prev => prev.map(c => c.id === profileClient.id ? updatedClient : c));
      setCampDiscountAmountInput('');
      setCampDiscountExpirationInput('');
      setIsEditingCampDiscount(false);
      alert("Rabat na obóz został usunięty.");
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleAddClientSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    
    try {
      let poczatkoweKarnety: any[] = [];
      let cenaKarnetu = '0.00 PLN';
      let cenaWartosc = 0;
      let dataWygasnieciaStr: string | null = null;
      let initialUmowaOplaconaDo: string | null = null;

      const defKarnetu = newClient.selectedPass ? dostepneKarnety.find(k => k.nazwa === newClient.selectedPass) : null;
      const isContract = isContractPassCheck(null, defKarnetu) || newClient.isContractMigration;

      if (newClient.selectedPass) {
        const isTimeBased = defKarnetu?.typ_karnetu === 'Na czas';
        
        if (isContract) {
          initialUmowaOplaconaDo = getContractEndOfMonthDate(todayStr);
          dataWygasnieciaStr = initialUmowaOplaconaDo;
        } else {
          dataWygasnieciaStr = getCalendarExpiryDate(todayStr, defKarnetu?.limitCzasowy);
        }

        if (isContract && newClient.customContractPrice && newClient.customContractPrice.trim() !== '') {
          cenaWartosc = parseFloat(newClient.customContractPrice.replace(/[^0-9.]/g, '')) || 0;
        } else {
          cenaWartosc = defKarnetu ? parseFloat(defKarnetu.cena) : 0;
        }
        cenaKarnetu = `${cenaWartosc.toFixed(2)} PLN`;

        let metaDef: Record<string, any> = {};
        try { metaDef = JSON.parse(defKarnetu?.inne_ustawienia || '{}'); } catch(e) {}
        const initialWejsciaVal = (isContract || isTimeBased) ? null : (defKarnetu ? (defKarnetu.ilosc_wejsc || metaDef.ilosc_wejsc || metaDef.iloscTreningow || null) : null);
        const parsedInitialWejscia = initialWejsciaVal !== null ? parseInt(initialWejsciaVal, 10) : null;

        poczatkoweKarnety.push({
          id: Date.now(),
          nazwa: newClient.selectedPass,
          waznyDo: dataWygasnieciaStr,
          cena: cenaKarnetu,
          znizkaProcentowa: '',
          rata: isContract ? (newClient.customRata || '0 / 12') : '1 / 1',
          statusTekst: isContract ? `Umowa 12M (Rata ${newClient.customRata || '0 / 12'})` : `Ważny do: ${dataWygasnieciaStr}`,
          isContract12M: isContract,
          contractSuspensionDaysLeft: isContract ? (parseInt(newClient.customSuspensionDays, 10) || 30) : undefined,
          blokadaDo: null,
          powodBlokady: null,
          zawieszonyOd: null,
          zawieszonyDo: null,
          historiaZawieszen: [],
          historiaPrzedluzen: [{
            data: todayStr,
            staraWaznosc: null,
            nowaWaznosc: dataWygasnieciaStr,
            rata: isContract ? (newClient.customRata || '0 / 12') : '1 / 1',
            cena: cenaKarnetu,
            metodaPlatnosci: 'Zakup startowy'
          }],
          pozostaloWejsc: parsedInitialWejscia,
          poczatkoweWejsc: parsedInitialWejscia
        });
      }

      const wplataWlasna = parseFloat(newClient.wallet) || 0;
      const poczatkowyStan = cenaWartosc > 0 ? (wplataWlasna - cenaWartosc) : wplataWlasna;
      const poczatkowyStanStr = `${poczatkowyStan.toFixed(2)} PLN`;
      const newClientId = Date.now();
      const isMedicoverNew = (newClient.selectedPass || '').toLowerCase().includes('medicover');
      const qualifiesForStartContinuity = Boolean(newClient.selectedPass && !isContract && !isMedicoverNew && cenaWartosc > 150);
      const startContinuityDiscount = qualifiesForStartContinuity ? 2 : 0;

      const sampleKeys: string[] = clients[0]?._rawKeys || [];
      const insertPayload: any = {
        id: newClientId,
        Imię: newClient.firstName,
        Nazwisko: newClient.lastName,
        "Numer tel.": newClient.phone,
        "E-mail": newClient.email,
        Cena: cenaKarnetu,
        Wygasa: dataWygasnieciaStr,
        Portfel: poczatkowyStanStr,
        Zarejestrowany: newClient.registered,
        karnetyKlubowicza: poczatkoweKarnety,
        umowa_oplacona_do: initialUmowaOplaconaDo,
        rabat: startContinuityDiscount
      };

      if (sampleKeys.length === 0 || sampleKeys.includes('portfel')) insertPayload.portfel = poczatkowyStan;
      if (sampleKeys.length === 0 || sampleKeys.includes('system_discount_offset')) insertPayload.system_discount_offset = 0;
      if (sampleKeys.includes('systemDiscountOffset')) insertPayload.systemDiscountOffset = 0;
      if (sampleKeys.length === 0 || sampleKeys.includes('hasLostContinuity')) insertPayload.hasLostContinuity = !qualifiesForStartContinuity;
      if (sampleKeys.includes('has_lost_continuity')) insertPayload.has_lost_continuity = !qualifiesForStartContinuity;

      const { error } = await supabase.from('klienci').insert([insertPayload]);

      if (!error && newClient.selectedPass) {
        await supabase.from('transakcje').insert([{
          klient_id: newClientId,
          typ_operacji: isContract ? 'zakup_umowy' : 'zakup_karnetu',
          kwota: cenaWartosc > 0 ? -cenaWartosc : 0,
          opis: cenaWartosc > 0 
            ? `${isContract ? 'Pierwsza opłata umowy 12M' : 'Pierwszy karnet'}: ${newClient.selectedPass} (${cenaWartosc.toFixed(2)} PLN - Zadłużono portfel)` 
            : `${isContract ? 'Pierwsza opłata umowy 12M' : 'Pierwszy karnet'}: ${newClient.selectedPass} (Karnet bezpłatny / 0.00 PLN)`
        }]);
      }

      if (error) {
        alert("Wystąpił błąd podczas dodawania klienta: " + error.message);
      } else {
        setIsAddModalOpen(false);
        setNewClient({
          firstName: '', lastName: '', phone: '', email: '', price: '0.00 PLN', wallet: '0.00 PLN',
          registered: todayStr, selectedPass: '', isContractMigration: false, customRata: '0 / 12', customSuspensionDays: '30', customContractPrice: ''
        });
        loadData();
      }
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingClient || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      const rawKeys = editingClient._rawKeys || [];
      const payload: Record<string, any> = {};

      if (rawKeys.includes('Imię')) payload['Imię'] = editingClient.firstName;
      else if (rawKeys.includes('firstName')) payload['firstName'] = editingClient.firstName;
      else payload['Imię'] = editingClient.firstName;

      if (rawKeys.includes('Nazwisko')) payload['Nazwisko'] = editingClient.lastName;
      else if (rawKeys.includes('lastName')) payload['lastName'] = editingClient.lastName;
      else payload['Nazwisko'] = editingClient.lastName;

      const { error } = await supabase.from('klienci').update(payload).eq('id', editingClient.id);
      if (error) {
        alert(`Błąd zapisu edycji: ${error.message}`);
        return;
      }
      setEditingClient(null);
      loadData();
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleSaveProfileInfoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      const rawKeys = profileClient._rawKeys || [];
      const payload: Record<string, any> = {};

      if (rawKeys.includes('Imię')) payload['Imię'] = profileClient.firstName;
      else if (rawKeys.includes('firstName')) payload['firstName'] = profileClient.firstName;
      else payload['Imię'] = profileClient.firstName;

      if (rawKeys.includes('Nazwisko')) payload['Nazwisko'] = profileClient.lastName;
      else if (rawKeys.includes('lastName')) payload['lastName'] = profileClient.lastName;
      else payload['Nazwisko'] = profileClient.lastName;

      if (rawKeys.includes('Numer tel.')) payload['Numer tel.'] = profileClient.phone;
      else if (rawKeys.includes('telefon')) payload['telefon'] = profileClient.phone;
      else if (rawKeys.includes('phone')) payload['phone'] = profileClient.phone;
      else payload['Numer tel.'] = profileClient.phone;

      if (rawKeys.includes('E-mail')) payload['E-mail'] = profileClient.email;
      else if (rawKeys.includes('email')) payload['email'] = profileClient.email;
      else payload['E-mail'] = profileClient.email;

      if (rawKeys.includes('płeć')) payload['płeć'] = profileClient.gender;
      else if (rawKeys.includes('plec')) payload['plec'] = profileClient.gender;
      else if (rawKeys.includes('gender')) payload['gender'] = profileClient.gender;
      else payload['płeć'] = profileClient.gender;

      if (rawKeys.includes('Urodziny')) payload['Urodziny'] = profileClient.birthDate;
      else if (rawKeys.includes('urodziny')) payload['urodziny'] = profileClient.birthDate;
      else if (rawKeys.includes('birthDate')) payload['birthDate'] = profileClient.birthDate;
      else payload['Urodziny'] = profileClient.birthDate;

      const { error } = await supabase.from('klienci').update(payload).eq('id', profileClient.id);
      if (error) {
        alert(`Błąd zapisu danych klubowicza w Supabase: ${error.message}`);
        return;
      }

      if (profileClient.isTrainer && profileClient.email) {
        await supabase.from('trenerzy').update({
          imie_nazwisko: `${profileClient.firstName} ${profileClient.lastName}`.trim(),
          telefon: profileClient.phone
        }).eq('email', profileClient.email);
      }

      setClients(prev => prev.map(c => c.id === profileClient.id ? { ...c, ...profileClient } : c));
      setIsEditProfileInfoOpen(false);
      alert("Dane klubowicza zostały pomyślnie zaktualizowane w bazie!");
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleDeleteClient = async (id: number) => {
    if (isSubmittingRef.current) return;
    if (confirm("Czy na pewno chcesz całkowicie usunąć to konto i wszystkie powiązane z nim logi operacji?")) {
      isSubmittingRef.current = true;
      try {
        const { data: userSignups } = await supabase.from('zapisy_zajec').select('class_key').eq('klient_id', id);
        await supabase.from('zapisy_zajec').delete().eq('klient_id', id);
        if (userSignups) {
          for (const s of userSignups) {
            await promoteWaitlistForClass(s.class_key);
          }
        }
        await supabase.from('transakcje').delete().eq('klient_id', id);
        await supabase.from('automatyczne_zapisy').delete().eq('klient_id', id);
        await supabase.from('klienci').delete().eq('id', id);
        
        setTableActionClient(null);
        setOpenDropdownId(null);
        setActionMenuPos(null);
        if (profileClient && profileClient.id === id) setProfileClient(null);
        loadData();
      } finally {
        isSubmittingRef.current = false;
      }
    }
  };

  const handleDeactivateClient = () => {
    if (confirm("Czy na pewno chcesz dezaktywować tego użytkownika?")) {
      alert("Konto zostało dezaktywowane.");
      setTableActionClient(null);
      setOpenDropdownId(null);
      setActionMenuPos(null);
    }
  };

  const handleDeactivateClientOnDate = () => {
    const dataWyb = prompt("Podaj datę, w której konto ma zostać dezaktywowane (YYYY-MM-DD):", "2026-08-31");
    if (dataWyb) {
      if (confirm(`Czy na pewno chcesz zaplanować dezaktywację konta na dzień ${dataWyb}?`)) {
        alert(`Zaplanowano dezaktywację konta na dzień ${dataWyb}.`);
        setTableActionClient(null);
        setOpenDropdownId(null);
        setActionMenuPos(null);
      }
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profileClient) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const img = new Image();
      img.onload = async () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 250;
        const MAX_HEIGHT = 250;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; }
        } else {
          if (height > MAX_HEIGHT) { width *= MAX_HEIGHT / height; height = MAX_HEIGHT; }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.7);

        setProfileClient((prev: any) => ({ ...prev, avatarUrl: compressedDataUrl }));
        setClients(prev => prev.map(c => c.id === profileClient.id ? { ...c, avatarUrl: compressedDataUrl } : c));

        const { error } = await supabase.from('klienci').update({ avatarUrl: compressedDataUrl }).eq('id', profileClient.id);
        
        if (error) {
          alert(`Błąd zapisu w bazie Supabase: ${error.message}`);
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // PRZEDŁUŻENIE KARNETU (UMOWA 12M PRZEDŁUŻA SIĘ DO OSTATNIEGO DNIA MIESIĄCA KALENDARZOWEGO)
  const handleConfirmExtendPass = async (paymentMethod: 'paid' | 'later') => {
    if (!profileClient || !extendPassTarget || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      const defKarnetu = dostepneKarnety.find(k => k.nazwa === extendSelectedNewPassName);
      const isContract = isContractPassCheck(extendPassTarget, defKarnetu);
      const isTimeBased = defKarnetu?.typ_karnetu === 'Na czas';
      const isMedicover = (extendSelectedNewPassName || '').toLowerCase().includes('medicover');

      let bazowaCena = 0;
      const hasCustomRate = Boolean(extendCustomPriceInput && extendCustomPriceInput.trim() !== '');
      if (hasCustomRate) {
        bazowaCena = parseFloat(extendCustomPriceInput.replace(/[^0-9.]/g, '')) || 0;
      } else {
        bazowaCena = defKarnetu ? parseFloat(defKarnetu.cena) : parseFloat(String(extendPassTarget.cena).replace(/[^0-9.]/g, '')) || 0;
      }

      const catalogPrice = defKarnetu ? (parseFloat(defKarnetu.cena) || 0) : bazowaCena;
      const isPromoCustomPrice = Boolean(hasCustomRate && catalogPrice > 0 && bazowaCena < catalogPrice);

      const activeDiscount = getEffectiveDiscount(profileClient, isContract, bazowaCena, extendSelectedNewPassName);
      
      const cenaPoRabacie = (isContract || bazowaCena <= 150 || isMedicover) ? bazowaCena : bazowaCena * (1 - activeDiscount / 100);
      const nowaCena = `${cenaPoRabacie.toFixed(2)} PLN`;
      const kwotaKarnetu = cenaPoRabacie;

      let targetExpiryDate = extendNewDate;
      if (isContract) {
        targetExpiryDate = getContractEndOfMonthDate(extendPassTarget.waznyDo);
      }

      const promoSuffix = isPromoCustomPrice ? ' (cena promocyjna)' : '';
      let nowyStanStr = profileClient.wallet;
      let logKwota = kwotaKarnetu;
      let logOpis = isContract
        ? `Opłata raty umowy 12M: ${extendSelectedNewPassName} (opłacono do ${targetExpiryDate}) - Gotówka / Zapłacono`
        : `Przedłużenie karnetu: ${extendSelectedNewPassName} do ${targetExpiryDate} (${kwotaKarnetu.toFixed(2)} PLN - Zapłacono z góry / Gotówka)${promoSuffix}`;

      if (paymentMethod === 'later' && kwotaKarnetu > 0) {
        const currentWalletNum = parseFloat(String(profileClient.wallet).replace(/[^0-9.-]/g, "")) || 0;
        const nowyStanPortfela = currentWalletNum - kwotaKarnetu;
        nowyStanStr = `${nowyStanPortfela.toFixed(2)} PLN`;
        logKwota = -kwotaKarnetu;
        logOpis = isContract
          ? `Opłata raty umowy 12M: ${extendSelectedNewPassName} do ${targetExpiryDate} (Obciążenie portfela - do zapłaty)`
          : `Przedłużenie karnetu: ${extendSelectedNewPassName} do ${targetExpiryDate} (${kwotaKarnetu.toFixed(2)} PLN - Obciążenie portfela - do zapłaty)${promoSuffix}`;
      } else if (kwotaKarnetu === 0) {
        logKwota = 0;
        logOpis = `Przedłużenie karnetu: ${extendSelectedNewPassName} do ${targetExpiryDate} (Karnet 0.00 PLN - portfel bez zmian)`;
      }

      let znizkaTekst = '';
      if (activeDiscount > 0 && !isContract && bazowaCena > 150 && !isMedicover) {
        znizkaTekst = `(-${activeDiscount}%)`;
      }

      let updatedRata = extendPassTarget.rata || '1 / 1';
      if (isContract) {
        const currentRataMatch = (extendPassTarget.rata || '0 / 12').match(/(\d+)\s*\/\s*(\d+)/);
        const currentRataNum = currentRataMatch ? parseInt(currentRataMatch[1], 10) : 0;
        const totalRat = currentRataMatch ? parseInt(currentRataMatch[2], 10) : 12;
        const nextRataNum = Math.min(totalRat, currentRataNum + 1);
        updatedRata = `${nextRataNum} / ${totalRat}`;
      }
      let metaExt: Record<string, any> = {};
      try { metaExt = JSON.parse(defKarnetu?.inne_ustawienia || '{}'); } catch(e) {}
      const extWejsciaVal = (isContract || isTimeBased) ? null : (defKarnetu ? (defKarnetu.ilosc_wejsc || metaExt.ilosc_wejsc || metaExt.iloscTreningow || null) : null);
      const parsedExtWejscia = extWejsciaVal !== null ? parseInt(extWejsciaVal, 10) : null;

      const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = stareKarnety.map((k: any) => {
        if (k.id === extendPassTarget.id) {
          const passHistoria = safeJsonParse(k.historiaPrzedluzen, []);
          const nowaHistoria = [...passHistoria, {
            data: todayStr,
            staraWaznosc: k.waznyDo,
            nowaWaznosc: targetExpiryDate,
            rata: isContract ? updatedRata : undefined,
            cena: nowaCena,
            rabat: znizkaTekst || null,
            metodaPlatnosci: paymentMethod === 'paid' ? 'Gotówka / Zapłacono' : 'Portfel (Zadłużenie)'
          }];
          return {
            ...k,
            nazwa: extendSelectedNewPassName,
            waznyDo: targetExpiryDate,
            cena: nowaCena,
            znizkaProcentowa: znizkaTekst,
            rata: isContract ? updatedRata : (k.rata || '1 / 1'),
            isContract12M: isContract,
            statusTekst: isContract ? `Umowa 12M (Rata ${updatedRata} • Ważny do: ${targetExpiryDate})` : `Ważny do: ${targetExpiryDate}`,
            pozostaloWejsc: (isContract || isTimeBased) ? null : (parsedExtWejscia !== null ? ((k.pozostaloWejsc || 0) + parsedExtWejscia) : k.pozostaloWejsc),
            poczatkoweWejsc: (isContract || isTimeBased) ? null : (parsedExtWejscia !== null ? ((k.poczatkoweWejsc || 0) + parsedExtWejscia) : k.poczatkoweWejsc),
            zeroEntriesGraceUntil: null,
            blokadaDo: isContract ? null : k.blokadaDo,
            powodBlokady: isContract ? null : k.powodBlokady,
            historiaPrzedluzen: nowaHistoria
          };
        }
        return k;
      });

      const latestExpiry = getLatestPassExpiry(uaktualnioneKarnety);
      const rawKeys: string[] = profileClient._rawKeys || [];

      const updatePayload: any = {
        karnetyKlubowicza: uaktualnioneKarnety,
        Wygasa: latestExpiry,
        Cena: nowaCena,
        Portfel: nowyStanStr
      };

      if (rawKeys.length === 0 || rawKeys.includes('portfel')) {
        updatePayload.portfel = parseFloat(String(nowyStanStr).replace(/[^0-9.-]/g, '')) || 0;
      }

      if (!isContract && kwotaKarnetu > 150 && !isMedicover && !isPromoCustomPrice) {
        if (profileClient.hasLostContinuity || profileClient.has_lost_continuity) {
          if (rawKeys.length === 0 || rawKeys.includes('hasLostContinuity')) updatePayload.hasLostContinuity = false;
          if (rawKeys.includes('has_lost_continuity')) updatePayload.has_lost_continuity = false;
          if (rawKeys.length === 0 || rawKeys.includes('system_discount_offset')) updatePayload.system_discount_offset = 0;
          if (rawKeys.includes('systemDiscountOffset')) updatePayload.systemDiscountOffset = 0;
        }
      }

      if (isContract) {
        updatePayload.umowa_oplacona_do = targetExpiryDate;
        const isContractBlock = profileClient.powodBlokady?.toLowerCase().includes('umow') || 
                                profileClient.powodBlokady?.toLowerCase().includes('umowę') ||
                                profileClient.powodBlokady?.toLowerCase().includes('wpłat');
        if (isContractBlock) {
          updatePayload.blokadaDo = null;
          updatePayload.powodBlokady = null;
        }
      }

      await supabase.from('klienci').update(updatePayload).eq('id', profileClient.id);

      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: isContract ? 'oplata_raty_12m' : 'zakup_karnetu',
        kwota: logKwota,
        opis: `${logOpis} ${znizkaTekst}`.trim()
      }]);

      alert(paymentMethod === 'later' && kwotaKarnetu > 0 
        ? `Karnet przedłużony! Doliczono ratę (${updatedRata}), termin ustawiono do ${targetExpiryDate} i dopisano ${kwotaKarnetu.toFixed(2)} PLN do portfela.` 
        : `Karnet przedłużony! Doliczono ratę (${updatedRata}), termin ustawiono do ${targetExpiryDate}.`);
      setIsExtendPassModalOpen(false);
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleSplatZadluzenie = async () => {
    if (!profileClient || isSubmittingRef.current) return;
    const currentWalletNum = getWalletNumber(profileClient.wallet);
    if (currentWalletNum >= 0) {
      alert("Klubowicz nie posiada zadłużenia w portfelu.");
      return;
    }

    const splacanaKwota = Math.abs(currentWalletNum);
    if (!confirm(`Czy na pewno chcesz spłacić całe zadłużenie (${splacanaKwota.toFixed(2)} PLN) i wyzerować portfel?`)) {
      return;
    }

    isSubmittingRef.current = true;
    try {
      const { error } = await supabase.from('klienci').update({
        Portfel: '0.00 PLN',
        portfel: 0.00
      }).eq('id', profileClient.id);

      if (error) {
        alert("Błąd spłaty zadłużenia: " + error.message);
        return;
      }

      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: 'portfel',
        kwota: splacanaKwota,
        opis: `Całkowita spłata zadłużenia (+${splacanaKwota.toFixed(2)} PLN) - wyzerowanie portfela`
      }]);

      setProfileClient((prev: any) => ({ ...prev, wallet: '0.00 PLN' }));
      alert("Zadłużenie zostało spłacone. Stan portfela wynosi 0.00 PLN.");
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleAddSecondPass = async (paymentMethod: 'paid' | 'later') => {
    if (!profileClient || !selectedPassToAdd || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      const defKarnetu = dostepneKarnety.find(k => k.nazwa === selectedPassToAdd);
      const isContract = isContractPassCheck(null, defKarnetu);
      const isTimeBased = defKarnetu?.typ_karnetu === 'Na czas';
      const isMedicover = (selectedPassToAdd || '').toLowerCase().includes('medicover');
      
      let dataWygasnieciaStr = '';
      if (isContract) {
        dataWygasnieciaStr = getContractEndOfMonthDate(todayStr);
      } else {
        dataWygasnieciaStr = getCalendarExpiryDate(todayStr, defKarnetu?.limitCzasowy);
      }

      let bazowaCena = 150.00;
      if (isContract && newPassCustomPrice && newPassCustomPrice.trim() !== '') {
        bazowaCena = parseFloat(newPassCustomPrice.replace(/[^0-9.]/g, '')) || 0;
      } else if (defKarnetu) {
        bazowaCena = parseFloat(defKarnetu.cena) || 0;
      }

      const activeDiscount = getEffectiveDiscount(profileClient, isContract, bazowaCena, selectedPassToAdd);
      const kwotaKarnetu = (isContract || bazowaCena <= 150 || isMedicover) ? bazowaCena : bazowaCena * (1 - activeDiscount / 100);
      const cenaObjKarnetu = `${kwotaKarnetu.toFixed(2)} PLN`;

      let znizkaTekst = '';
      if (activeDiscount > 0 && !isContract && bazowaCena > 150 && !isMedicover) {
        znizkaTekst = `(-${activeDiscount}%)`;
      }

      let metaAdd: Record<string, any> = {};
      try { metaAdd = JSON.parse(defKarnetu?.inne_ustawienia || '{}'); } catch(e) {}
      const limitWejscBaza = (isContract || isTimeBased) ? null : (defKarnetu ? (defKarnetu.ilosc_wejsc || metaAdd.ilosc_wejsc || metaAdd.iloscTreningow || null) : null);
      const parsedLimitWejsc = limitWejscBaza !== null ? parseInt(limitWejscBaza, 10) : null;

      let nowyStanStr = profileClient.wallet;
      let logKwota = kwotaKarnetu;
      let logOpis = isContract
        ? `Dodano karnet na umowę: ${selectedPassToAdd} (opłacono do ${dataWygasnieciaStr}) - Zapłacono z góry`
        : `Dodano karnet: ${selectedPassToAdd} (${kwotaKarnetu.toFixed(2)} PLN) ${znizkaTekst} (Zapłacono z góry)`;

      if (paymentMethod === 'later' && kwotaKarnetu > 0) {
        const currentWalletNum = parseFloat(String(profileClient.wallet).replace(/[^0-9.-]/g, "")) || 0;
        const nowyStanPortfela = currentWalletNum - kwotaKarnetu;
        nowyStanStr = `${nowyStanPortfela.toFixed(2)} PLN`;
        logKwota = -kwotaKarnetu;
        logOpis = isContract
          ? `Dodano karnet na umowę: ${selectedPassToAdd} (Obciążenie portfela - do zapłaty)`
          : `Dodano karnet: ${selectedPassToAdd} (${kwotaKarnetu.toFixed(2)} PLN) ${znizkaTekst} (Obciążenie portfela - do zapłaty)`;
      } else if (kwotaKarnetu === 0) {
        logKwota = 0;
        logOpis = `Dodano karnet: ${selectedPassToAdd} (Karnet 0.00 PLN - portfel bez zmian)`;
      }

      const nowyKarnetObj = {
        id: Date.now(),
        nazwa: selectedPassToAdd,
        waznyDo: dataWygasnieciaStr,
        pozostaloWejsc: parsedLimitWejsc,
        poczatkoweWejsc: parsedLimitWejsc,
        cena: cenaObjKarnetu,
        znizkaProcentowa: znizkaTekst,
        rata: isContract ? (newPassCustomRata || '0 / 12') : '1 / 1',
        statusTekst: isContract ? `Umowa 12M (Rata ${newPassCustomRata || '0 / 12'} • Ważny do: ${dataWygasnieciaStr})` : `Ważny do: ${dataWygasnieciaStr}`,
        isContract12M: isContract,
        contractSuspensionDaysLeft: isContract ? (parseInt(newPassCustomSuspensionDays, 10) || 30) : undefined,
        blokadaDo: null,
        powodBlokady: null,
        zawieszonyOd: null,
        zawieszonyDo: null,
        historiaZawieszen: [],
        historiaPrzedluzen: [{
          data: todayStr,
          staraWaznosc: null,
          nowaWaznosc: dataWygasnieciaStr,
          rata: isContract ? (newPassCustomRata || '0 / 12') : '1 / 1',
          cena: cenaObjKarnetu,
          metodaPlatnosci: paymentMethod === 'paid' ? 'Zapłacono z góry' : 'Portfel'
        }]
      };
      const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = [...stareKarnety, nowyKarnetObj];
      const latestExpiry = getLatestPassExpiry(uaktualnioneKarnety);
      const rawKeys: string[] = profileClient._rawKeys || [];

      const updatePayload: any = {
        karnetyKlubowicza: uaktualnioneKarnety,
        Wygasa: latestExpiry,
        Cena: cenaObjKarnetu,
        Portfel: nowyStanStr
      };

      if (rawKeys.length === 0 || rawKeys.includes('portfel')) {
        updatePayload.portfel = parseFloat(String(nowyStanStr).replace(/[^0-9.-]/g, '')) || 0;
      }

      if (!isContract && kwotaKarnetu > 150 && !isMedicover) {
        if (profileClient.hasLostContinuity || profileClient.has_lost_continuity) {
          if (rawKeys.length === 0 || rawKeys.includes('hasLostContinuity')) updatePayload.hasLostContinuity = false;
          if (rawKeys.includes('has_lost_continuity')) updatePayload.has_lost_continuity = false;
          if (rawKeys.length === 0 || rawKeys.includes('system_discount_offset')) updatePayload.system_discount_offset = 0;
          if (rawKeys.includes('systemDiscountOffset')) updatePayload.systemDiscountOffset = 0;
        }
      }

      if (isContract) {
        updatePayload.umowa_oplacona_do = dataWygasnieciaStr;
      }

      const { error } = await supabase.from('klienci').update(updatePayload).eq('id', profileClient.id);

      if (error) {
        alert(`Błąd zapisu w bazie: ${error.message}`);
        return;
      }

      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: isContract ? 'zakup_umowy' : 'zakup_karnetu',
        kwota: logKwota,
        opis: logOpis
      }]);

      setSelectedPassToAdd('');
      setNewPassCustomRata('0 / 12');
      setNewPassCustomSuspensionDays('30');
      setNewPassCustomPrice('');
      setIsAddSecondPassModalOpen(false);
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleConfirmSuspendPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || !suspendPassTarget || isSubmittingRef.current) return;

    let sOd = suspendStartDate;
    let sDo = suspendEndDate;
    let calculatedDays = 0;

    if (suspendMode === 'days') {
      sOd = todayStr;
      calculatedDays = parseInt(suspendPassDays || '0', 10);
      if (calculatedDays <= 0) { alert("Liczba dni musi być większa od zera!"); return; }
      const endDate = new Date();
      endDate.setDate(endDate.getDate() + calculatedDays);
      sDo = endDate.toISOString().split('T')[0];
    } else {
      if (new Date(sDo) < new Date(sOd)) {
        alert("Planowana data zakończenia zawieszenia musi być późniejsza lub równa dacie początkowej!");
        return;
      }
      const diffMs = new Date(sDo).getTime() - new Date(sOd).getTime();
      calculatedDays = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)) + 1);
    }

    if (!confirm(`Czy na pewno chcesz zawiesić ten karnet od ${sOd} do ${sDo} (łącznie ${calculatedDays} dni)?\nData ważności karnetu zostanie automatycznie wydłużona o ${calculatedDays} dni.`)) return;

    isSubmittingRef.current = true;
    try {
      let currentExpDate = new Date(suspendPassTarget.waznyDo || todayStr);
      currentExpDate.setDate(currentExpDate.getDate() + calculatedDays);
      const newExtendedExpiry = currentExpDate.toISOString().split('T')[0];

      let updatedSuspensionDaysLeft = suspendPassTarget.contractSuspensionDaysLeft;
      if (isContractPassCheck(suspendPassTarget)) {
        const currentPool = suspendPassTarget.contractSuspensionDaysLeft !== undefined ? suspendPassTarget.contractSuspensionDaysLeft : 30;
        updatedSuspensionDaysLeft = Math.max(0, currentPool - calculatedDays);
      }

      const newSuspensionRecord = {
        id: Date.now(),
        od: sOd,
        do: sDo,
        dni: calculatedDays,
        kto: '🛡️ Zarządca / Administrator',
        status: 'aktywne',
        created_at: new Date().toISOString()
      };

      const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = stareKarnety.map((k: any) => {
        if (k.id === suspendPassTarget.id) {
          const passHist = safeJsonParse(k.historiaZawieszen, []);
          const isContract = isContractPassCheck(k);
          return {
            ...k,
            waznyDo: newExtendedExpiry,
            zawieszonyOd: sOd,
            zawieszonyDo: sDo,
            isContract12M: isContract,
            contractSuspensionDaysLeft: updatedSuspensionDaysLeft,
            statusTekst: isContract ? `Umowa 12M (${k.rata || '0 / 12'}) - Zawieszony do ${sDo}` : `Zawieszony do ${sDo}`,
            historiaZawieszen: [newSuspensionRecord, ...passHist]
          };
        }
        return k;
      });

      const latestExpiry = getLatestPassExpiry(uaktualnioneKarnety);

      const { error } = await supabase.from('klienci').update({ 
        karnetyKlubowicza: uaktualnioneKarnety,
        Wygasa: latestExpiry 
      }).eq('id', profileClient.id);
      
      if (!error) {
        await supabase.from('transakcje').insert([{
          klient_id: profileClient.id,
          typ_operacji: 'zawieszenie_karnetu',
          kwota: null,
          opis: `Zawieszono karnet ${suspendPassTarget.nazwa} w okresie ${sOd} do ${sDo} (${calculatedDays} dni). Ważność wydłużono do ${newExtendedExpiry}.`
        }]);
        
        await handleAutoWypiszPoZawieszeniu(profileClient.id, sOd, sDo, suspendPassTarget.nazwa);
        alert(`Karnet "${suspendPassTarget.nazwa}" został zawieszony. Data ważności karnetu została wydłużona o ${calculatedDays} dni do ${newExtendedExpiry}.`);
        setIsSuspendModalOpen(false);
        loadData(profileClient.id);
      } else {
        alert(`Błąd: ${error.message}`);
      }
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleOdwiesKarnet = async (karnetTarget: any) => {
    if (!profileClient || !karnetTarget.zawieszonyOd || isSubmittingRef.current) return;
    if (!confirm(`Czy na pewno chcesz odwiesić ten karnet przedterminowo?`)) return;

    isSubmittingRef.current = true;
    try {
      const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = stareKarnety.map((k: any) => {
        if (k.id === karnetTarget.id) {
          const passHist = safeJsonParse(k.historiaZawieszen, []);
          const updatedHist = passHist.map((h: any) => h.status === 'aktywne' ? { ...h, status: 'zakonczone', dataOdwieszenia: todayStr } : h);
          const isContract = isContractPassCheck(k);
          return {
            ...k,
            zawieszonyOd: null,
            zawieszonyDo: null,
            isContract12M: isContract,
            statusTekst: isContract ? `Umowa 12M (${k.rata || '0 / 12'}) - Ważny do: ${k.waznyDo}` : `Ważny do: ${k.waznyDo}`,
            historiaZawieszen: updatedHist
          };
        }
        return k;
      });

      const latestExpiry = getLatestPassExpiry(uaktualnioneKarnety);

      const { error } = await supabase.from('klienci').update({ 
        karnetyKlubowicza: uaktualnioneKarnety,
        Wygasa: latestExpiry 
      }).eq('id', profileClient.id);

      if (!error) {
        await supabase.from('transakcje').insert([{
          klient_id: profileClient.id,
          typ_operacji: 'odwieszenie_karnetu',
          kwota: null,
          opis: `Odwieszono karnet ${karnetTarget.nazwa}. Karnet jest ponownie aktywny.`
        }]);
        alert(`Karnet został odwieszony.`);
        setIsSuspendModalOpen(false);
        loadData(profileClient.id);
      } else {
        alert(`Błąd: ${error.message}`);
      }
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleConfirmBlockPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || !suspendPassTarget || isSubmittingRef.current) return;

    let bOd = blockPassStartDate;
    let bDo = blockPassEndDate;

    if (blockMode === 'days') {
      bOd = todayStr;
      const dni = parseInt(blockPassDays || '0', 10);
      if (dni <= 0) { alert("Liczba dni musi być większa od zera!"); return; }
      const endDate = new Date();
      endDate.setDate(endDate.getDate() + dni);
      bDo = endDate.toISOString().split('T')[0];
    }

    if (new Date(bDo) < new Date(bOd)) {
      alert("Data końcowa blokady musi być późniejsza lub równa dacie początkowej!");
      return;
    }

    if (!confirm(`Czy na pewno chcesz zablokować ten karnet w okresie ${bOd} do ${bDo}? Użytkownik zostanie automatycznie wypisany z nadchodzących zajęć.`)) return;

    isSubmittingRef.current = true;
    try {
      const powod = `Zablokowano w okresie ${bOd} do ${bDo}`;

      const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = stareKarnety.map((k: any) => {
        if (k.id === suspendPassTarget.id) {
          return { 
            ...k, 
            blokadaOd: bOd, 
            blokadaDo: bDo, 
            powodBlokady: powod 
          };
        }
        return k;
      });

      const { error } = await supabase.from('klienci').update({ 
        karnetyKlubowicza: uaktualnioneKarnety,
        blokadaDo: bDo,
        powodBlokady: powod
      }).eq('id', profileClient.id);
      
      if (!error) {
        setClients(prev => prev.map(c => c.id === profileClient.id ? { ...c, blokadaDo: bDo, powodBlokady: powod, karnetyKlubowicza: uaktualnioneKarnety } : c));
        setProfileClient((prev: any) => ({ ...prev, blokadaDo: bDo, powodBlokady: powod, karnetyKlubowicza: uaktualnioneKarnety }));
        await handleAutoWypiszPoZablokowaniu(profileClient.id, profileClient, powod);
        alert(`Karnet został zablokowany do ${bDo}.`);
        setIsSuspendModalOpen(false);
        loadData(profileClient.id);
      } else {
        alert(`Błąd: ${error.message}`);
      }
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleCancelBlock = async (karnetTarget: any) => {
    if (!profileClient || isSubmittingRef.current) return;
    if (!confirm("Czy na pewno chcesz usunąć blokadę tego karnetu i konta?")) return;

    isSubmittingRef.current = true;
    try {
      const isContractBlock = profileClient.powodBlokady?.toLowerCase().includes('umow') || 
                              karnetTarget?.powodBlokady?.toLowerCase().includes('umow') ||
                              profileClient.powodBlokady?.toLowerCase().includes('umowę') ||
                              profileClient.powodBlokady?.toLowerCase().includes('wpłat');

      const endOfMonthStr = getContractEndOfMonthDate(todayStr);

      const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = stareKarnety.map((k: any) => {
        if (k.id === karnetTarget.id || k.blokadaDo) {
          return { ...k, blokadaOd: null, blokadaDo: null, powodBlokady: null };
        }
        return k;
      });

      const updatePayload: any = { 
        karnetyKlubowicza: uaktualnioneKarnety,
        blokadaDo: null,
        powodBlokady: null
      };

      if (isContractBlock) {
        updatePayload.umowa_oplacona_do = endOfMonthStr;
      }

      const { error } = await supabase.from('klienci').update(updatePayload).eq('id', profileClient.id);

      if (!error) {
        setClients(prev => prev.map(c => c.id === profileClient.id ? { ...c, ...updatePayload } : c));
        setProfileClient((prev: any) => ({ ...prev, ...updatePayload }));
        alert("Blokada konta i karnetu została całkowicie odwołana.");
        setIsSuspendModalOpen(false);
        loadData(profileClient.id);
      } else {
        alert(`Błąd podczas odwoływania blokady: ${error.message}`);
      }
    } finally {
      isSubmittingRef.current = false;
    }
  };
  // BEZPOŚREDNIE ODBLOKOWANIE KONTA BEZ NARUSZANIA ZAWIESZEŃ
  const handleDirectUnblockAccount = async (targetClient: any) => {
    if (!targetClient || isSubmittingRef.current) return;
    if (!confirm(`Czy na pewno chcesz natychmiast odblokować konto klubowicza ${targetClient.firstName} ${targetClient.lastName}? Zaplanowane lub trwające zawieszenia karnetu pozostaną nienaruszone.`)) {
      return;
    }

    isSubmittingRef.current = true;
    try {
      const stareKarnety = safeJsonParse(targetClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = stareKarnety.map((k: any) => {
        if (k.blokadaDo || k.powodBlokady) {
          return {
            ...k,
            blokadaOd: null,
            blokadaDo: null,
            powodBlokady: null
          };
        }
        return k;
      });

      const isContractBlock = targetClient.powodBlokady?.toLowerCase().includes('umow') || 
                              targetClient.powodBlokady?.toLowerCase().includes('umowę') || 
                              targetClient.powodBlokady?.toLowerCase().includes('wpłat');

      const endOfMonthStr = getContractEndOfMonthDate(todayStr);

      const updatePayload: any = {
        blokadaDo: null,
        powodBlokady: null,
        karnetyKlubowicza: uaktualnioneKarnety
      };

      if (isContractBlock) {
        updatePayload.umowa_oplacona_do = endOfMonthStr;
      }

      const { error } = await supabase.from('klienci').update(updatePayload).eq('id', targetClient.id);

      if (!error) {
        await supabase.from('transakcje').insert([{
          klient_id: targetClient.id,
          typ_operacji: 'odblokowanie_konta',
          kwota: null,
          opis: `Ręczne odblokowanie konta klubowicza przez zarządcę (zdjęto blokadę zapisów i wstępu). Zawieszenia karnetów pozostały nienaruszone.`
        }]);

        await supabase.from('booking_logs').insert([{
          action_type: 'MANUAL_UNBLOCK',
          status: 'SUCCESS',
          reason: `Zarządca odblokował konto klubowicza ID:${targetClient.id}.`,
          rule_applied: 'admin_manual_unblock',
          payload: { klient_id: targetClient.id }
        }]);

        setClients(prev => prev.map(c => c.id === targetClient.id ? { ...c, ...updatePayload } : c));
        if (profileClient && profileClient.id === targetClient.id) {
          setProfileClient((prev: any) => ({ ...prev, ...updatePayload }));
        }
        alert(`Konto klubowicza ${targetClient.firstName} ${targetClient.lastName} zostało pomyślnie odblokowane!`);
        loadData(targetClient.id);
      } else {
        alert(`Błąd podczas odblokowywania konta: ${error.message}`);
      }
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleSavePassEditSubmit = async () => {
    if (!profileClient || !editingPassModal || isSubmittingRef.current) return;
    if (!confirm("Czy na pewno chcesz zapisać zmiany w karnecie?")) return;

    isSubmittingRef.current = true;
    try {
      const bazowyKarnet = dostepneKarnety.find(k => k.nazwa === editingPassModal.nazwa);
      const isContract = isContractPassCheck(editingPassModal, bazowyKarnet);
      const isTimeBased = bazowyKarnet?.typ_karnetu === 'Na czas';
      const isMedicover = (editingPassModal.nazwa || '').toLowerCase().includes('medicover');
      const nowaCenaWartosc = parseFloat(String(editingPassModal.cena).replace(/[^0-9.]/g, '')) || 0;
      const activeRabat = getEffectiveDiscount(profileClient, isContract, nowaCenaWartosc, editingPassModal.nazwa);
      const cenaRegularna = bazowyKarnet ? (parseFloat(bazowyKarnet.cena) * (1 - activeRabat / 100)) : null;

      let znizkaTekst = profileClient.discount ? `(-${profileClient.discount}%)` : '';
      if (!isContract && !isMedicover && !profileClient.discount && cenaRegularna && cenaRegularna > 0 && nowaCenaWartosc < cenaRegularna && nowaCenaWartosc > 150) {
        const roznica = cenaRegularna - nowaCenaWartosc;
        const procent = Math.round((roznica / cenaRegularna) * 100);
        znizkaTekst = `(-${procent}%)`;
      }

      const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
      const uaktualnioneKarnety = stareKarnety.map((k: any) => {
        if (k.id === editingPassModal.id) {
          return {
            ...k,
            nazwa: editingPassModal.nazwa,
            waznyDo: editingPassModal.waznyDo,
            pozostaloWejsc: (isContract || isTimeBased) ? null : editingPassModal.pozostaloWejsc,
            cena: String(editingPassModal.cena).includes('PLN') ? editingPassModal.cena : `${editingPassModal.cena} PLN`,
            znizkaProcentowa: isContract ? '' : znizkaTekst,
            rata: isContract ? editingPassModal.rata : (editingPassModal.rata || '1 / 1'),
            isContract12M: isContract,
            contractSuspensionDaysLeft: isContract ? (editingPassModal.contractSuspensionDaysLeft !== undefined ? editingPassModal.contractSuspensionDaysLeft : 30) : undefined,
            statusTekst: isContract ? `Umowa 12M (${editingPassModal.rata || '0 / 12'}) • Ważny do: ${editingPassModal.waznyDo}` : `Ważny do: ${editingPassModal.waznyDo}`
          };
        }
        return k;
      });

      const latestExpiry = getLatestPassExpiry(uaktualnioneKarnety);
      const passPrice = getPassPrice(uaktualnioneKarnety);

      await supabase.from('klienci').update({ 
        karnetyKlubowicza: uaktualnioneKarnety,
        Wygasa: latestExpiry,
        Cena: passPrice
      }).eq('id', profileClient.id);

      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: 'edycja_karnetu',
        kwota: null,
        opis: `Ręczna modyfikacja ustawień karnetu: ${editingPassModal.nazwa}${isContract ? ` (Cena: ${editingPassModal.cena}, Rata: ${editingPassModal.rata})` : ''}`
      }]);
      setEditingPassModal(null);
      alert("Karnet został zaktualizowany!");
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleConfirmDeletePass = async (passId: number) => {
    if (confirm("Czy na pewno chcesz usunąć ten karnet? Klient zostanie automatycznie wypisany ze wszystkich przyszłych zajęć.")) {
      if (!profileClient || isSubmittingRef.current) return;
      isSubmittingRef.current = true;

      try {
        const now = new Date();
        let cancelledCount = 0;

        const { data: userSignups } = await supabase
          .from('zapisy_zajec')
          .select('*')
          .eq('klient_id', profileClient.id);

        if (userSignups && userSignups.length > 0) {
          for (const signup of userSignups) {
            const classDate = parseDateFromClassKey(signup.class_key);
            if (classDate && classDate.getTime() > now.getTime()) {
              await supabase
                .from('zapisy_zajec')
                .delete()
                .eq('class_key', signup.class_key)
                .eq('klient_id', profileClient.id);
              cancelledCount++;

              await promoteWaitlistForClass(signup.class_key);
            }
          }
        }

        const stareKarnety = safeJsonParse(profileClient.karnetyKlubowicza, []);
        const uaktualnioneKarnety = stareKarnety.filter((k: any) => k.id !== passId);
        const latestExpiry = getLatestPassExpiry(uaktualnioneKarnety);
        const newCena = getPassPrice(uaktualnioneKarnety);
        
        await supabase.from('klienci').update({ 
          karnetyKlubowicza: uaktualnioneKarnety,
          Wygasa: latestExpiry,
          Cena: newCena
        }).eq('id', profileClient.id);
        
        if (cancelledCount > 0) {
          await supabase.from('transakcje').insert([{
            klient_id: profileClient.id,
            typ_operacji: 'zajecia_wypis',
            opis: `Automatycznie wypisano z ${cancelledCount} przyszłych zajęć z powodu usunięcia karnetu.`
          }]);
        }
        await supabase.from('transakcje').insert([{
          klient_id: profileClient.id,
          typ_operacji: 'edycja_karnetu',
          kwota: null,
          opis: `Ręczne usunięcie karnetu z profilu`
        }]);

        setEditingPassModal(null);
        setIsGlobalPassMenuOpen(false);
        alert(cancelledCount > 0 ? `Karnet usunięty. Wypisano z ${cancelledCount} przyszłych zajęć.` : "Karnet został usunięty!");
        loadData(profileClient.id);
      } finally {
        isSubmittingRef.current = false;
      }
    }
  };

  const handleTopUpWalletSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileClient || !walletAmountInput || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      const kwotaZmiany = parseFloat(walletAmountInput);
      if (isNaN(kwotaZmiany)) return;

      // Zmiana przez funkcję w bazie (doładowanie albo bonus); stary sposób tylko, gdy funkcji jeszcze nie ma
      const wynik = await zmienPortfelAdmin(supabase, profileClient.id, kwotaZmiany, walletRodzaj, walletReasonInput);
      if (wynik.ok) {
        setWalletAmountInput('');
        setWalletReasonInput('');
        setWalletRodzaj('doladowanie');
        setIsTopUpWalletOpen(false);
        loadData(profileClient.id);
        return;
      }
      if (!wynik.brakFunkcji) {
        alert(`Nie udało się zmienić portfela: ${wynik.blad}`);
        return;
      }
      if (walletRodzaj === 'bonus') {
        alert('Bonus w portfelu będzie dostępny po aktualizacji bazy danych. Na razie wybierz „Doładowanie”.');
        return;
      }

      const currentWalletNum = parseFloat(String(profileClient.wallet).replace(/[^0-9.-]/g, "")) || 0;
      const nowyStan = currentWalletNum + kwotaZmiany;
      const nowyStanStr = `${nowyStan.toFixed(2)} PLN`;

      await supabase.from('transakcje').insert([{
        klient_id: profileClient.id,
        typ_operacji: 'portfel',
        kwota: kwotaZmiany,
        opis: walletReasonInput || (kwotaZmiany >= 0 ? 'Doładowanie portfela' : 'Korekta / Odpis z portfela')
      }]);

      await supabase.from('klienci').update({ 
        Portfel: nowyStanStr,
        portfel: nowyStan
      }).eq('id', profileClient.id);

      setWalletAmountInput('');
      setWalletReasonInput('');
      setIsTopUpWalletOpen(false);
      loadData(profileClient.id);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const filteredClients = clients.filter(c => 
    `${c.firstName || ''} ${c.lastName || ''}`.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (c.email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
    (c.phone || '').includes(searchQuery)
  );

  const sortedClients = [...filteredClients].sort((a, b) => {
    if (!sortField) {
      const expA = a.expiresDate || a.Wygasa || a.karnetyKlubowicza?.[0]?.waznyDo || '';
      const expB = b.expiresDate || b.Wygasa || b.karnetyKlubowicza?.[0]?.waznyDo || '';

      const hasPassA = Boolean(expA && a.karnetyKlubowicza && a.karnetyKlubowicza.length > 0);
      const hasPassB = Boolean(expB && b.karnetyKlubowicza && b.karnetyKlubowicza.length > 0);

      if (hasPassA && !hasPassB) return -1;
      if (!hasPassA && hasPassB) return 1;
      if (!hasPassA && !hasPassB) return (a.lastName || '').localeCompare(b.lastName || '');

      return expA.localeCompare(expB);
    }

    let valA: any = '';
    let valB: any = '';

    if (sortField === 'firstName') { valA = a.firstName || ''; valB = b.firstName || ''; }
    else if (sortField === 'lastName') { valA = a.lastName || ''; valB = b.lastName || ''; }
    else if (sortField === 'pass') { 
      valA = a.karnetyKlubowicza?.[0]?.nazwa || ''; 
      valB = b.karnetyKlubowicza?.[0]?.nazwa || ''; 
    }
    else if (sortField === 'price') { 
      valA = parseFloat(String(a.price).replace(/[^0-9.]/g, '')) || 0; 
      valB = parseFloat(String(b.price).replace(/[^0-9.]/g, '')) || 0; 
      return sortDirection === 'asc' ? (valA > valB ? 1 : -1) : (valA < valB ? 1 : -1);
    }
    else if (sortField === 'expiresDate') { 
      const expA = a.expiresDate || a.Wygasa || a.karnetyKlubowicza?.[0]?.waznyDo || '';
      const expB = b.expiresDate || b.Wygasa || b.karnetyKlubowicza?.[0]?.waznyDo || '';
      const hasPassA = Boolean(expA && a.karnetyKlubowicza && a.karnetyKlubowicza.length > 0);
      const hasPassB = Boolean(expB && b.karnetyKlubowicza && b.karnetyKlubowicza.length > 0);

      if (hasPassA && !hasPassB) return -1;
      if (!hasPassA && hasPassB) return 1;
      if (!hasPassA && !hasPassB) return 0;

      return sortDirection === 'asc' ? expA.localeCompare(expB) : expB.localeCompare(expA);
    }
    else if (sortField === 'wallet') { 
      valA = getWalletNumber(a.wallet); 
      valB = getWalletNumber(b.wallet); 
      return sortDirection === 'asc' ? (valA > valB ? 1 : -1) : (valA < valB ? 1 : -1);
    }

    if (typeof valA === 'string' && typeof valB === 'string') {
      return sortDirection === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
    }
    return 0;
  });

  const klienciTrenerzyList = clients.filter(c => c.isTrainer);

  // OZNACZENIE BIEŻĄCEGO KWARTAŁU DLA NAGŁÓWKA TABELI
  const currentQuarterCode = (() => {
    const m = new Date().getMonth();
    return ['Q1', 'Q2', 'Q3', 'Q4'][Math.floor(m / 3)];
  })();

  return (
    <div className="max-w-[1700px] mx-auto space-y-6 pb-24 overflow-x-hidden font-sans antialiased text-slate-800">
      
      {/* Pasek Nagłówka */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-sky-200 pb-4">
        <h1 className="text-xl font-bold uppercase tracking-wider text-sky-950">
          👥 Klienci
        </h1>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => setIsAddModalOpen(true)} className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl shadow-sm transition-all text-xs uppercase tracking-wider cursor-pointer whitespace-nowrap">
            + DODAJ KLUBOWICZA
          </button>
        </div>
      </div>

      {/* PANEL NAD TABELĄ: KLIENT = TRENER */}
      <div className="bg-gradient-to-r from-sky-900 to-slate-900 border border-sky-700/40 rounded-2xl p-4 sm:p-5 shadow-lg text-white space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xl">⭐</span>
            <h3 className="text-sm font-bold uppercase tracking-wider text-amber-400">Klubowicze pełniący funkcję Trenerów</h3>
          </div>
          <span className="bg-amber-500/20 text-amber-300 text-xs font-bold px-3 py-1 rounded-full border border-amber-500/30">
            {klienciTrenerzyList.length} przypisanych
          </span>
        </div>
        <p className="text-xs text-sky-200">
          Poniżej znajdują się klienci, którzy są powiązani z kontem trenera w zespole. Możesz zarządzać ich powiązaniami bezpośrednio z ich profilu.
        </p>

        <div className="flex flex-wrap gap-2 pt-2">
          {klienciTrenerzyList.length > 0 ? (
            klienciTrenerzyList.map(t => (
              <div 
                key={t.id} 
                onClick={() => openProfile(t)}
                className="bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl px-4 py-2.5 flex items-center gap-3 cursor-pointer transition-all shadow-sm"
              >
                <div className="w-7 h-7 rounded-full bg-amber-500 text-slate-950 font-black flex items-center justify-center text-xs">
                  {t.firstName?.[0]}{t.lastName?.[0]}
                </div>
                <div className="text-xs">
                  <div className="font-bold text-white whitespace-nowrap">{t.firstName} {t.lastName}</div>
                  <div className="text-[10px] text-amber-300 whitespace-nowrap">Trener w zespole</div>
                </div>
              </div>
            ))
          ) : (
            <div className="text-xs text-sky-300 italic py-2">
              Brak klientów przypisanych jako trenerzy. Aby przypisać klienta jako trenera, wejdź w jego profil i kliknij opcję powiązania.
            </div>
          )}
        </div>
      </div>

      {/* Wyszukiwanie */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <span className="absolute left-4 top-3 text-slate-400">🔍</span>
            <input 
              type="text" 
              placeholder="Wyszukaj po imieniu, nazwisku, emailu lub telefonie..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white border border-sky-200 rounded-xl pl-11 pr-4 py-2.5 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-500 shadow-sm"
            />
          </div>
        </div>
      </div>

      {/* Tabela Klientów */}
      <div className="bg-white border border-sky-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left text-xs min-w-[980px]">
            <thead>
              <tr className="bg-sky-50/80 text-sky-900 uppercase text-[10px] tracking-wider border-b border-sky-200">
                <th className="py-3 px-3 text-center w-10 whitespace-nowrap"><input type="checkbox" className="rounded border-sky-300" /></th>
                <th onClick={() => handleSort('firstName')} className="py-3 px-3 font-bold cursor-pointer hover:bg-sky-100/60 transition-colors whitespace-nowrap">Imię {sortField === 'firstName' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</th>
                <th onClick={() => handleSort('lastName')} className="py-3 px-3 font-bold cursor-pointer hover:bg-sky-100/60 transition-colors whitespace-nowrap">Nazwisko {sortField === 'lastName' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</th>
                <th onClick={() => handleSort('pass')} className="py-3 px-3 font-bold cursor-pointer hover:bg-sky-100/60 transition-colors whitespace-nowrap">Karnet {sortField === 'pass' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</th>
                <th className="py-3 px-3 font-bold whitespace-nowrap">Rabat (Stały / Ciągłość)</th>
                <th className="py-3 px-3 font-bold whitespace-nowrap">Zawieszenie ({currentQuarterCode})</th>
                <th onClick={() => handleSort('price')} className="py-3 px-3 font-bold cursor-pointer hover:bg-sky-100/60 transition-colors whitespace-nowrap">Cena {sortField === 'price' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</th>
                <th onClick={() => handleSort('expiresDate')} className="py-3 px-3 font-bold cursor-pointer hover:bg-sky-100/60 transition-colors whitespace-nowrap">Wygasa {sortField === 'expiresDate' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</th>
                <th onClick={() => handleSort('wallet')} className="py-3 px-3 font-bold cursor-pointer hover:bg-sky-100/60 transition-colors whitespace-nowrap">Portfel {sortField === 'wallet' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</th>
                <th className="py-3 px-3 text-right font-bold w-16 whitespace-nowrap">Akcje</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {sortedClients.map((client) => {
                const walletNum = getWalletNumber(client.wallet);
                const aktywnyKarnetZawieszony = (client.karnetyKlubowicza || []).find((k: any) => k.zawieszonyOd && (!k.zawieszonyDo || k.zawieszonyDo >= todayStr));
                const aktywnaBlokada = (client.karnetyKlubowicza || []).find((k: any) => k.blokadaDo && k.blokadaDo >= todayStr) || (client.blokadaDo && client.blokadaDo >= todayStr);
                const maKarnet = client.karnetyKlubowicza && client.karnetyKlubowicza.length > 0;
                const aktywnyKarnetObj = maKarnet ? client.karnetyKlubowicza[0] : null;
                const nazwaKarnetu = maKarnet ? client.karnetyKlubowicza.map((k: any) => k.nazwa).join(', ') : '';
                const dataWygasnieciaKarnetu = maKarnet ? client.karnetyKlubowicza[0].waznyDo : '-';

                const daysUntilExp = getDaysUntilExpiry(dataWygasnieciaKarnetu);
                const isPassExpiringSoon = maKarnet && daysUntilExp !== null && daysUntilExp <= 5;

                const pasujacyKarnetDef = aktywnyKarnetObj ? dostepneKarnety.find(k => k.nazwa === aktywnyKarnetObj.nazwa) : null;
                const cenaRegularnaKatalog = pasujacyKarnetDef ? (parseFloat(String(pasujacyKarnetDef.cena).replace(/[^0-9.]/g, '')) || 0) : null;
                const cenaKlientaNum = parseFloat(String(client.price || '').replace(/[^0-9.]/g, '')) || 0;
                
                const isPriceDifferent = Boolean(
                  maKarnet && 
                  cenaRegularnaKatalog !== null && 
                  Math.abs(cenaKlientaNum - cenaRegularnaKatalog) > 0.01
                );

                const stalyRabat = parseFloat(client.discount || '0') || 0;
                const sysRabat = calculateSystemDiscount(client);

                const isContract = isContractPassCheck(aktywnyKarnetObj, pasujacyKarnetDef);
                const dniZawLeft = aktywnyKarnetObj?.contractSuspensionDaysLeft ?? (isContract ? 30 : null);

                const passHistZaw = aktywnyKarnetObj ? safeJsonParse(aktywnyKarnetObj.historiaZawieszen, []) : [];
                const globalHistZaw = client.historiaZawieszen || [];
                const mergedUniqueZaw = [...passHistZaw];
                globalHistZaw.forEach((gh: any) => {
                  if (!mergedUniqueZaw.some(ph => ph.id === gh.id || (ph.od === gh.od && ph.do === gh.do))) {
                    mergedUniqueZaw.push(gh);
                  }
                });

                // DNI ZAWIESZENIA WYKORZYSTANE W TYM KWARTALE
                const activeSusp = aktywnyKarnetZawieszony ? { od: aktywnyKarnetZawieszony.zawieszonyOd, do: aktywnyKarnetZawieszony.zawieszonyDo } : undefined;
                const kwartalZawieszenia = getSuspensionDaysInCurrentQuarter(mergedUniqueZaw, activeSusp);
                const kwartalWykorzystaneDni = kwartalZawieszenia.days;
                const kwartalKod = kwartalZawieszenia.quarterCode;

                let walletBadgeClass = 'bg-slate-100 text-slate-700 border-slate-200';
                if (walletNum > 0) {
                  walletBadgeClass = 'bg-emerald-100 text-emerald-800 border-emerald-300 font-bold';
                } else if (walletNum < 0) {
                  walletBadgeClass = 'bg-rose-100 text-rose-800 border-rose-300 font-bold';
                }
                return (
                  <tr key={client.id} className="hover:bg-sky-50/40 transition-colors">
                    <td className="py-3.5 px-3 text-center whitespace-nowrap"><input type="checkbox" className="rounded border-sky-300" /></td>
                    <td onClick={() => openProfile(client)} className="py-3.5 px-3 font-bold text-slate-900 whitespace-nowrap cursor-pointer hover:text-sky-700">
                      <div className="flex items-center gap-2">
                        {client.firstName}
                        {client.isTrainer && <span className="text-[10px]" title="Trener w zespole">⭐</span>}
                      </div>
                    </td>
                    <td onClick={() => openProfile(client)} className="py-3.5 px-3 font-bold text-slate-900 whitespace-nowrap cursor-pointer hover:text-sky-700">{client.lastName}</td>
                    
                    {/* KOLUMNA KARNET */}
                    <td className="py-2.5 px-3">
                      <div className="flex flex-col gap-0.5 min-w-[200px] max-w-[340px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 text-xs whitespace-normal break-words leading-tight" title={nazwaKarnetu || 'Brak karnetu'}>
                            {nazwaKarnetu || 'Brak karnetu'}
                          </span>
                          {isContract && (
                            <span className="bg-amber-100 text-amber-900 text-[9px] font-black px-1.5 py-0.2 rounded border border-amber-300 uppercase shrink-0 whitespace-nowrap">
                              12M • {aktywnyKarnetObj?.rata || '0/12'}
                            </span>
                          )}
                        </div>

                        {aktywnyKarnetObj?.pozostaloWejsc !== null && aktywnyKarnetObj?.pozostaloWejsc !== undefined && (
                          <div className="pt-0.5">
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-black border tracking-wider shadow-xs ${
                              aktywnyKarnetObj.pozostaloWejsc <= 2
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : 'bg-sky-50 text-sky-900 border-sky-200'
                            }`}>
                              <span>🎟️ Wejścia:</span>
                              <span className="underline decoration-1">{aktywnyKarnetObj.pozostaloWejsc}</span>
                              <span className="text-slate-400 font-semibold">/{aktywnyKarnetObj.poczatkoweWejsc || aktywnyKarnetObj.pozostaloWejsc}</span>
                              {aktywnyKarnetObj.transferredEntries > 0 && (
                                <span className="text-emerald-700 font-black text-[8px]">(+{aktywnyKarnetObj.transferredEntries})</span>
                              )}
                            </span>
                          </div>
                        )}

                        {aktywnyKarnetZawieszony && (
                          <span className="bg-amber-50 text-amber-900 text-[9px] font-black px-1.5 py-0.2 rounded border border-amber-200 inline-block w-fit whitespace-nowrap">
                            ⏸️ Zawieszony: {aktywnyKarnetZawieszony.zawieszonyOd} do {aktywnyKarnetZawieszony.zawieszonyDo}
                          </span>
                        )}
                        {aktywnaBlokada && (
                          <span className="bg-rose-50 text-rose-800 text-[9px] font-black px-1.5 py-0.2 rounded border border-rose-200 inline-block w-fit whitespace-nowrap">
                            ⚠️ Zablokowane: {client.blokadaDo || (client.karnetyKlubowicza && client.karnetyKlubowicza[0]?.blokadaDo)}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* KOLUMNA: RABAT */}
                    <td className="py-3.5 px-3 whitespace-nowrap font-mono text-[11px]">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400 text-[9px] font-sans font-bold uppercase">Stały:</span>
                          {stalyRabat > 0 ? (
                            <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold px-1.5 py-0.5 rounded">
                              {stalyRabat}%
                            </span>
                          ) : (
                            <span className="text-slate-400 font-sans">-</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400 text-[9px] font-sans font-bold uppercase">Ciągłość:</span>
                          {sysRabat > 0 ? (
                            <span className="bg-sky-50 text-sky-800 border border-sky-200 font-bold px-1.5 py-0.5 rounded">
                              {sysRabat}%
                            </span>
                          ) : (
                            <span className="text-slate-400 font-sans">0%</span>
                          )}
                        </div>
                      </div>
                    </td>

                    {/* KOLUMNA: ZAWIESZENIE (BIEŻĄCY KWARTAŁ) */}
                    <td className="py-3.5 px-3 whitespace-nowrap font-mono text-xs">
                      {isContract && dniZawLeft !== null ? (
                        <div className="flex flex-col gap-0.5">
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-bold ${
                            dniZawLeft <= 5 ? 'bg-amber-100 text-amber-900 border-amber-300' : 'bg-sky-50 text-sky-900 border-sky-200'
                          }`}>
                            Pula: {dniZawLeft} / 30 dni
                          </span>
                          {kwartalWykorzystaneDni > 0 && (
                            <span className="text-[10px] text-slate-500 font-sans">
                              Wykorzystano ({kwartalKod}): {kwartalWykorzystaneDni} dni
                            </span>
                          )}
                        </div>
                      ) : aktywnyKarnetZawieszony ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="bg-amber-100 text-amber-900 px-2 py-0.5 rounded text-[10px] font-bold border border-amber-300 inline-block w-fit">
                            ⏳ Plan: do {aktywnyKarnetZawieszony.zawieszonyDo}
                          </span>
                          <span className="text-[10px] text-slate-500 font-sans">
                            Wykorzystano ({kwartalKod}): {kwartalWykorzystaneDni} dni
                          </span>
                        </div>
                      ) : kwartalWykorzystaneDni > 0 ? (
                        <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded text-[11px] font-medium border border-slate-200">
                          Wykorzystano ({kwartalKod}): {kwartalWykorzystaneDni} dni
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[11px] font-sans">-</span>
                      )}
                    </td>

                    {/* CENA */}
                    <td className="py-3.5 px-3 whitespace-nowrap font-medium">
                      {isPriceDifferent ? (
                        <span className="bg-pink-100 text-pink-800 border border-pink-300 font-bold px-2 py-1 rounded-lg inline-block shadow-sm">
                          {client.price}
                        </span>
                      ) : (
                        <span className="text-slate-800">{client.price}</span>
                      )}
                    </td>

                    {/* WYGASA */}
                    <td className="py-3.5 px-3 font-mono whitespace-nowrap">
                      {maKarnet && dataWygasnieciaKarnetu !== '-' ? (
                        isPassExpiringSoon ? (
                          <span className="bg-rose-100 text-rose-800 font-bold px-2.5 py-1 rounded-lg border border-rose-300 inline-block shadow-sm">
                            {dataWygasnieciaKarnetu}
                          </span>
                        ) : (
                          <span className="text-slate-700 font-medium">
                            {dataWygasnieciaKarnetu}
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>

                    {/* PORTFEL */}
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-mono border whitespace-nowrap inline-block ${walletBadgeClass}`}>
                        {client.wallet}
                      </span>
                    </td>

                    {/* AKCJE: PRZYCISK 3 KROPEK */}
                    <td className="py-3.5 px-3 text-right whitespace-nowrap">
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          if (openDropdownId === client.id) {
                            setOpenDropdownId(null);
                            setActionMenuPos(null);
                          } else {
                            const rect = e.currentTarget.getBoundingClientRect();
                            setOpenDropdownId(client.id);
                            setActionMenuPos({
                              top: rect.bottom + 4,
                              right: window.innerWidth - rect.right,
                              client: client
                            });
                          }
                        }} 
                        className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-sky-100 text-slate-700 hover:text-sky-900 flex items-center justify-center font-bold text-base transition-colors cursor-pointer"
                        title="Więcej opcji"
                      >
                        •••
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* PŁYWAJĄCE MENU 3 KROPEK */}
      {actionMenuPos && (
        <>
          <div 
            className="fixed inset-0 z-[9998] bg-transparent" 
            onClick={() => { setOpenDropdownId(null); setActionMenuPos(null); }}
          />
          <div 
            className="fixed z-[9999] w-52 bg-white rounded-xl shadow-2xl border border-sky-200 py-1.5 text-xs font-semibold text-slate-700 animate-in fade-in zoom-in-95"
            style={{ top: `${actionMenuPos.top}px`, right: `${actionMenuPos.right}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <button 
              onClick={() => {
                const c = actionMenuPos.client;
                setOpenDropdownId(null);
                setActionMenuPos(null);
                openProfile(c);
              }} 
              className="w-full text-left px-3.5 py-2 hover:bg-sky-50 flex items-center gap-2 cursor-pointer text-slate-800"
            >
              <span>👤</span> Profil klubowicza
            </button>
            <button 
              onClick={() => {
                const c = actionMenuPos.client;
                setOpenDropdownId(null);
                setActionMenuPos(null);
                setTableActionClient(c);
              }} 
              className="w-full text-left px-3.5 py-2 hover:bg-amber-50 text-amber-900 flex items-center gap-2 cursor-pointer font-bold"
            >
              <span>✏️</span> Edycja / Narzędzia
            </button>
            {(actionMenuPos.client.blokadaDo || (actionMenuPos.client.karnetyKlubowicza && actionMenuPos.client.karnetyKlubowicza.some((k: any) => k.blokadaDo))) && (
              <button 
                onClick={() => {
                  const c = actionMenuPos.client;
                  setOpenDropdownId(null);
                  setActionMenuPos(null);
                  handleDirectUnblockAccount(c);
                }} 
                className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 text-emerald-700 flex items-center gap-2 cursor-pointer font-black"
              >
                <span>🔓</span> Odblokuj konto
              </button>
            )}
            <div className="border-t border-slate-100 my-1"></div>
            <button 
              onClick={() => {
                const c = actionMenuPos.client;
                setOpenDropdownId(null);
                setActionMenuPos(null);
                handleDeleteClient(c.id);
              }} 
              className="w-full text-left px-3.5 py-2 hover:bg-rose-50 text-rose-600 flex items-center gap-2 cursor-pointer font-bold"
            >
              <span>🗑️</span> Usuń klubowicza
            </button>
          </div>
        </>
      )}

      {/* MODAL SZYBKIEGO MENU ZARZĄDZANIA KLUBOWICZEM Z TABELI */}
      {tableActionClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-6 border border-sky-200 relative">
            
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center font-bold text-slate-600 text-base">
                  👤
                </div>
                <div className="text-xs space-y-0.5">
                  <div className="font-black text-slate-900 text-sm whitespace-nowrap">{tableActionClient.firstName} {tableActionClient.lastName}</div>
                  <div className="font-mono text-slate-600 flex items-center gap-1.5"><span>📞</span> {tableActionClient.phone || 'Nie podano'}</div>
                  <div className="text-slate-500 flex items-center gap-1.5 whitespace-nowrap"><span>✉️</span> {tableActionClient.email || 'Nie podano'}</div>
                </div>
              </div>
              <button onClick={() => setTableActionClient(null)} className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center font-bold text-slate-700 cursor-pointer">✕</button>
            </div>

            {/* BANER BLOKADY W OKNIE AKCJI */}
            {(tableActionClient.blokadaDo || (tableActionClient.karnetyKlubowicza && tableActionClient.karnetyKlubowicza.some((k: any) => k.blokadaDo))) && (
              <div className="bg-rose-50 border border-rose-300 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-2xl">⚠️</span>
                  <div>
                    <strong className="text-xs font-black text-rose-950 uppercase block">Konto zablokowane</strong>
                    <span className="text-[11px] text-rose-800 font-medium leading-tight block">
                      {tableActionClient.powodBlokady || 'Aktywna blokada zapisów i wejścia do klubu.'}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => {
                    const c = tableActionClient;
                    setTableActionClient(null);
                    handleDirectUnblockAccount(c);
                  }}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-4 py-2 rounded-xl transition-colors shadow-sm cursor-pointer whitespace-nowrap"
                >
                  🔓 Odblokuj teraz
                </button>
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Klubowicz</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-bold text-slate-700 text-center">
                <button onClick={() => { openProfile(tableActionClient); setTableActionClient(null); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">✏️</span> Edytuj
                </button>
                <button onClick={() => { alert("Sprzedaj produkt"); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🛒</span> Sprzedaj produkt
                </button>
                <button onClick={() => { alert("Dodaj zadanie"); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">➕</span> Dodaj zadanie
                </button>
                <button onClick={() => { alert("Link do płatności"); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">💲</span> Link do płatności
                </button>
                <button onClick={() => { alert("Wyślij wiadomość"); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">✉️</span> Wyślij wiadomość
                </button>
                <button onClick={() => { alert("Resetuj hasło"); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🔑</span> Resetuj hasło
                </button>
                <button onClick={() => { alert("Zamień w gościa"); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer col-span-2">
                  <span className="text-base">👤</span> Zamień w gościa
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center text-xs flex-wrap gap-2">
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{tableActionClient.karnetyKlubowicza && tableActionClient.karnetyKlubowicza.length > 0 ? tableActionClient.karnetyKlubowicza.map((k:any)=>k.nazwa).join(', ') : 'Brak karnetu'}</div>
                <div className="bg-slate-100 px-3 py-1 rounded-xl text-slate-700 font-semibold whitespace-nowrap">
                  <div>Ważny do: {tableActionClient.karnetyKlubowicza && tableActionClient.karnetyKlubowicza.length > 0 ? tableActionClient.karnetyKlubowicza[0].waznyDo : '-'}</div>
                  <div className="text-[10px] text-slate-500">Cena: {tableActionClient.price || '0.00 PLN'}</div>
                </div>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-bold text-slate-700 text-center">
                <button onClick={() => { 
                  openProfile(tableActionClient); 
                  if (tableActionClient.karnetyKlubowicza?.length > 0 && isContractPassCheck(tableActionClient.karnetyKlubowicza[0], dostepneKarnety.find(dk => dk.nazwa === tableActionClient.karnetyKlubowicza[0].nazwa))) {
                    otworzOplateRaty(tableActionClient, tableActionClient.karnetyKlubowicza[0]);
                    setTableActionClient(null);
                    return;
                  }
                  if(tableActionClient.karnetyKlubowicza?.length > 0) {
                    const pass = tableActionClient.karnetyKlubowicza[0];
                    setExtendPassTarget(pass);
                    setExtendSelectedNewPassName(pass.nazwa);
                    setExtendCustomPriceInput(pass.cena ? pass.cena.replace(/[^0-9.]/g, '') : '');
                    const defK = dostepneKarnety.find(dk => dk.nazwa === pass.nazwa);
                    const isContract = isContractPassCheck(pass, defK);
                    setExtendNewDate(isContract ? getContractEndOfMonthDate(pass.waznyDo) : getCalendarExpiryDate(pass.waznyDo, defK?.limitCzasowy));
                  }
                  setIsExtendPassModalOpen(true); 
                  setTableActionClient(null); 
                }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  {tableActionClient.karnetyKlubowicza?.length > 0 && isContractPassCheck(tableActionClient.karnetyKlubowicza[0], dostepneKarnety.find(dk => dk.nazwa === tableActionClient.karnetyKlubowicza[0].nazwa))
                    ? <><span className="text-base">💳</span> Opłać ratę</>
                    : <><span className="text-base">🕒</span> Przedłuż karnet</>}
                </button>
                <button onClick={() => { 
                  openProfile(tableActionClient); 
                  if(tableActionClient.karnetyKlubowicza?.length > 0) {
                    setSuspendPassTarget(tableActionClient.karnetyKlubowicza[0]);
                    setSuspendStartDate(tableActionClient.karnetyKlubowicza[0].zawieszonyOd || todayStr);
                    setSuspendEndDate(tableActionClient.karnetyKlubowicza[0].zawieszonyDo || todayStr);
                    setBlockPassStartDate(tableActionClient.karnetyKlubowicza[0].blokadaOd || todayStr);
                    setBlockPassEndDate(tableActionClient.karnetyKlubowicza[0].blokadaDo || todayStr);
                    setBlockMode('days');
                  }
                  setIsSuspendModalOpen(true); 
                  setTableActionClient(null); 
                }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">⏸️</span> Status karnetu
                </button>
                <button onClick={() => { openProfile(tableActionClient); setIsSuspendHistoryModalOpen(true); setTableActionClient(null); }} className="p-3 bg-slate-50 hover:bg-sky-50 hover:text-sky-900 rounded-2xl border border-slate-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">📜</span> Historia zawieszeń
                </button>
              </div>
            </div>
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-[10px] font-black text-rose-500 uppercase tracking-wider flex items-center gap-1"><span>⚠️</span> DANGER ZONE</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-bold text-rose-800 text-center">
                <button onClick={handleDeactivateClient} className="p-3 bg-rose-50 hover:bg-rose-100 rounded-2xl border border-rose-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🔒</span> Dezaktywuj
                </button>
                <button onClick={handleDeactivateClientOnDate} className="p-3 bg-rose-50 hover:bg-rose-100 rounded-2xl border border-rose-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🔒</span> Dezaktywuj w dniu
                </button>
                <button onClick={() => handleDeleteClient(tableActionClient.id)} className="p-3 bg-rose-50 hover:bg-rose-100 rounded-2xl border border-rose-200 flex flex-col items-center gap-1.5 transition-colors cursor-pointer">
                  <span className="text-base">🗑️</span> Usuń konto
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* MODAL PROFILU KLIENTA */}
      {profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-end backdrop-blur-sm animate-in fade-in">
          <div className="bg-white w-full max-w-4xl h-full shadow-2xl flex flex-col overflow-y-auto overflow-x-hidden">
            
            {/* STICKY HEADER PROFILU */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-200 bg-white sticky top-0 z-20">
              <button onClick={() => setProfileClient(null)} className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center font-bold text-slate-700 cursor-pointer">✕</button>
              <div className="flex items-center gap-2">
                <button onClick={() => setIsWalletHistoryOpen(true)} className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 cursor-pointer whitespace-nowrap">🕒 LOGI UŻYTKOWNIKA</button>
              </div>
            </div>

            <div className="p-4 sm:p-6 space-y-6 sm:space-y-8 flex-1">
              
              {/* KARTA PROFILOWA */}
              <div className="flex flex-col-reverse sm:flex-row justify-between items-start sm:items-center gap-6 bg-slate-50/70 border border-slate-200 rounded-2xl p-4 sm:p-6 w-full">
                <div className="space-y-3 flex-1 min-w-0 w-full">
                  <div className="flex items-center gap-3 flex-wrap">
                    <h2 className="text-lg sm:text-xl font-black text-slate-900 truncate">{profileClient.firstName} {profileClient.lastName}</h2>
                    <button 
                      onClick={() => setIsEditProfileInfoOpen(true)}
                      className="w-8 h-8 bg-white hover:bg-sky-50 text-slate-700 rounded-xl border border-slate-200 flex items-center justify-center text-xs shadow-sm cursor-pointer transition-all shrink-0"
                      title="Edytuj dane konta"
                    >
                      ✏️
                    </button>
                  </div>

                  <div className="pt-1">
                    <button 
                      onClick={() => handleToggleClientTrainer(profileClient)}
                      className={`px-3 sm:px-4 py-2 rounded-xl text-xs font-bold shadow-sm transition-all cursor-pointer flex items-center gap-2 max-w-full text-left ${
                        profileClient.isTrainer 
                          ? 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200' 
                          : 'bg-sky-100 text-sky-900 border border-sky-300 hover:bg-sky-200'
                      }`}
                    >
                      <span className="truncate">{profileClient.isTrainer ? '⭐ Trener w zespole (Usuń)' : '➕ Oznacz jako Trener w zespole'}</span>
                    </button>
                  </div>
                  <div className="pt-1">
                    <PrzelacznikHyrox key={profileClient.id} supabase={supabase} klientId={profileClient.id} />
                  </div>

                  <div className="text-xs text-slate-600 space-y-1.5 pt-2">
                    <div><span className="font-semibold">Telefon:</span> <span className="font-mono text-slate-800">{profileClient.phone ? profileClient.phone : 'Nie podano'}</span></div>
                    <div className="break-all"><span className="font-semibold">Email:</span> <span className="text-slate-800">{profileClient.email ? profileClient.email : 'Nie podano'}</span></div>
                    <div><span className="font-semibold">Płeć:</span> <span className="text-slate-800">{profileClient.gender ? profileClient.gender : 'Nie podano'}</span></div>
                    <div><span className="font-semibold">Urodziny:</span> <span className="font-mono text-slate-800">{profileClient.birthDate ? profileClient.birthDate : 'Nie podano'}</span></div>
                  </div>
                </div>

                {/* Avatar */}
                <div className="flex flex-col items-center gap-2 shrink-0 self-center sm:self-auto">
                  <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-slate-900 text-white font-black flex items-center justify-center text-3xl overflow-hidden border-2 border-sky-300 shadow-md">
                    {profileClient.avatarUrl ? (
                      <img src={profileClient.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                    ) : profileClient.gender?.toLowerCase() === 'mężczyzna' || profileClient.gender?.toLowerCase() === 'm' ? (
                      <span>👨</span>
                    ) : profileClient.gender?.toLowerCase() === 'kobieta' || profileClient.gender?.toLowerCase() === 'k' ? (
                      <span>👩</span>
                    ) : (
                      <span>👤</span>
                    )}
                  </div>

                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handleAvatarChange} 
                    accept="image/*" 
                    className="hidden" 
                  />
                  <button 
                    onClick={() => fileInputRef.current?.click()} 
                    className="bg-white hover:bg-sky-50 text-sky-900 px-3 py-1.5 rounded-xl text-xs font-bold border border-sky-200 shadow-sm cursor-pointer transition-all whitespace-nowrap"
                  >
                    ✏️ Edytuj zdjęcie
                  </button>

                  <div className="text-center pt-1 border-t border-slate-200/80 w-full">
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase tracking-wider">Dołączył do klubu</span>
                    <span className="text-xs font-mono font-bold text-slate-700">{profileClient.registered || profileClient.Zarejestrowany || '-'}</span>
                  </div>
                </div>
              </div>

              {/* BANER BLOKADY W PROFILU Z PRZYCISKIEM ODBLOKOWANIA */}
              {(profileClient.blokadaDo || (profileClient.karnetyKlubowicza && profileClient.karnetyKlubowicza.some((k: any) => k.blokadaDo))) && (
                <div className="bg-rose-50 border border-rose-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm animate-in fade-in">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-rose-100 border border-rose-300 rounded-xl flex items-center justify-center text-xl shrink-0">
                      🚫
                    </div>
                    <div>
                      <h4 className="font-black text-rose-950 text-xs uppercase tracking-wider">
                        {profileClient.powodBlokady?.toLowerCase().includes('umow') || profileClient.powodBlokady?.toLowerCase().includes('wpłat')
                          ? 'Konto zablokowane ze względu na brak płatności za umowę 12M'
                          : 'Konto posiada aktywną blokadę'}
                      </h4>
                      <p className="text-xs text-rose-800 font-medium mt-0.5">
                        {profileClient.powodBlokady || `Blokada do dnia: ${profileClient.blokadaDo}`}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => handleDirectUnblockAccount(profileClient)}
                    className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white font-black px-6 py-2.5 rounded-xl text-xs uppercase tracking-wider shadow-sm transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-2"
                  >
                    <span>🔓</span> ODBLOKUJ KONTO TERAZ
                  </button>
                </div>
              )}

              {/* BANER PRZERWANIA CIĄGŁOŚCI DLA PROFILU KLIENTA (21 DNI) */}
              {profileClient.continuityBreakNotice && profileClient.continuityBreakNotice.expiresAt >= todayStr && (
                <div className="bg-amber-50 border-2 border-amber-400 text-amber-950 rounded-2xl p-4 sm:p-5 shadow-sm flex items-start gap-3.5 animate-in fade-in">
                  <span className="text-2xl shrink-0">⚠️</span>
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap justify-between">
                      <span className="font-black text-xs sm:text-sm uppercase tracking-wider text-amber-900">
                        Przerwanie ciągłości karnetu (Automatyczne przedłużenie)
                      </span>
                      <span className="bg-amber-200 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full">
                        Ważny do: {profileClient.continuityBreakNotice.expiresAt}
                      </span>
                    </div>
                    <p className="text-xs text-amber-900 font-medium leading-relaxed">
                      {profileClient.continuityBreakNotice.reason}
                    </p>
                    <div className="text-[11px] text-amber-800 font-semibold pt-0.5 border-t border-amber-200/60">
                      Kwota przedłużenia została naliczona w portfelu. Rabat zachowany na dotychczasowym poziomie, ale ciągłość i punkty w programie bonusowym zostały zresetowane.
                    </div>
                  </div>
                </div>
              )}

              {/* SEKCJA KARNETÓW & RABATÓW */}
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 sm:gap-4 flex-wrap">
                    <h3 className="font-black text-xs text-slate-500 uppercase tracking-wider whitespace-nowrap">Karnety klubowicza</h3>
                    
                    {/* STAŁY RABAT */}
                    <div className="flex items-center gap-2 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                       <span className="text-[10px] font-bold text-emerald-800 uppercase whitespace-nowrap">Stały rabat:</span>
                       {isEditingDiscount ? (
                         <div className="flex items-center gap-1">
                           <input 
                             type="number" 
                             className="w-12 bg-white border border-emerald-300 rounded px-1 text-xs font-bold text-slate-800 outline-none focus:border-emerald-500"
                             value={discountInput} 
                             onChange={e => setDiscountInput(e.target.value)} 
                             placeholder="%"
                           />
                           <span className="text-[10px] font-bold text-emerald-800">%</span>
                           <button onClick={handleSaveDiscount} className="bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] px-1.5 py-0.5 rounded font-bold cursor-pointer">OK</button>
                           <button onClick={() => setIsEditingDiscount(false)} className="text-emerald-700 hover:text-emerald-900 text-[10px] font-bold cursor-pointer">✕</button>
                         </div>
                       ) : (
                         <div className="flex items-center gap-1.5 cursor-pointer group" onClick={() => { setDiscountInput(profileClient.discount || ''); setIsEditingDiscount(true); }}>
                           <span className="font-black text-emerald-700 text-xs">{profileClient.discount && profileClient.discount !== '0' ? `${profileClient.discount}%` : 'Brak'}</span>
                           <span className="opacity-40 group-hover:opacity-100 text-xs transition-opacity">✏️</span>
                         </div>
                       )}
                    </div>

                    {/* RABAT SYSTEMOWY (CIĄGŁOŚĆ) */}
                    <div className="flex items-center gap-2 bg-sky-50 px-2.5 py-1 rounded-lg border border-sky-200" title="Rabat za ciągłość zakupów (> 150 zł, bez kodów rabatowych, promocji, umów i Medicover)">
                       <span className="text-[10px] font-bold text-sky-800 uppercase whitespace-nowrap">Rabat za ciągłość:</span>
                       {isEditingSystemDiscount ? (
                         <div className="flex items-center gap-1">
                           <input 
                             type="number" 
                             className="w-12 bg-white border border-sky-300 rounded px-1 text-xs font-bold text-slate-800 outline-none focus:border-sky-500"
                             value={systemDiscountInput} 
                             onChange={e => setSystemDiscountInput(e.target.value)} 
                             placeholder="%"
                           />
                           <span className="text-[10px] font-bold text-sky-800">%</span>
                           <button onClick={handleSaveSystemDiscount} className="bg-sky-600 hover:bg-sky-700 text-white text-[10px] px-1.5 py-0.5 rounded font-bold cursor-pointer">OK</button>
                           <button onClick={() => setIsEditingSystemDiscount(false)} className="text-sky-700 hover:text-sky-900 text-[10px] font-bold cursor-pointer">✕</button>
                         </div>
                       ) : (
                         <div className="flex items-center gap-1.5 cursor-pointer group" onClick={() => { setSystemDiscountInput(calculateSystemDiscount(profileClient).toString()); setIsEditingSystemDiscount(true); }}>
                           <span className="font-black text-sky-700 text-xs">{calculateSystemDiscount(profileClient)}%</span>
                           <span className="opacity-40 group-hover:opacity-100 text-xs transition-opacity">✏️</span>
                         </div>
                       )}
                    </div>

                    {/* NOWO DODANY: RABAT NA OBÓZ / WYDARZENIE */}
                    <div className="flex items-center gap-2 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-200" title="Rabat na obozy sportowe i wydarzenia klubowe">
                       <span className="text-[10px] font-bold text-purple-800 uppercase whitespace-nowrap">Rabat na obóz:</span>
                       <div className="flex items-center gap-1.5 cursor-pointer group" onClick={() => {
                         setCampDiscountTypeInput(profileClient.camp_discount_type === 'staly' ? 'staly' : 'jednorazowy');
                         setCampDiscountAmountInput(profileClient.camp_discount_amount !== null && profileClient.camp_discount_amount !== undefined ? String(profileClient.camp_discount_amount) : '');
                         setCampDiscountUnitInput(profileClient.camp_discount_unit === '%' ? '%' : 'PLN');
                         setCampDiscountExpirationInput(profileClient.camp_discount_expiration ? String(profileClient.camp_discount_expiration).split('T')[0] : '');
                         setIsEditingCampDiscount(true);
                       }}>
                         {profileClient.camp_discount_amount && profileClient.camp_discount_amount > 0 ? (
                           <span className="font-black text-purple-700 text-xs flex items-center gap-1">
                             <span>{profileClient.camp_discount_amount} {profileClient.camp_discount_unit || 'PLN'}</span>
                             <span className="text-[9px] font-bold text-purple-600">
                               ({profileClient.camp_discount_type === 'staly' ? 'stały' : 'jednorazowy'}{profileClient.camp_discount_expiration ? `, do ${profileClient.camp_discount_expiration.split('T')[0]}` : ''})
                             </span>
                           </span>
                         ) : (
                           <span className="font-black text-slate-400 text-xs">Brak</span>
                         )}
                         <span className="opacity-40 group-hover:opacity-100 text-xs transition-opacity">✏️</span>
                       </div>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={() => { setSelectedPassToAdd(dostepneKarnety[0]?.nazwa || ''); setNewPassCustomPrice(''); setIsAddSecondPassModalOpen(true); }} 
                      className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-2 rounded-xl text-xs font-black cursor-pointer shadow-sm whitespace-nowrap"
                    >
                      + DODAJ DRUGI KARNET
                    </button>
                    <div className="relative">
                      <button 
                        onClick={() => setIsGlobalPassMenuOpen(!isGlobalPassMenuOpen)} 
                        className="w-9 h-9 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl border border-slate-200 flex items-center justify-center font-bold cursor-pointer shadow-sm" 
                        title="Zarządzaj karnetem"
                      >
                        ✏️
                      </button>

                      {isGlobalPassMenuOpen && (
                        <div className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-2xl shadow-2xl py-2 z-[70] text-xs">
                          <button onClick={() => { 
                            if (profileClient.karnetyKlubowicza?.length > 0 && isContractPassCheck(profileClient.karnetyKlubowicza[0], dostepneKarnety.find(dk => dk.nazwa === profileClient.karnetyKlubowicza[0].nazwa))) {
                              otworzOplateRaty(profileClient, profileClient.karnetyKlubowicza[0]);
                            } else if(profileClient.karnetyKlubowicza?.length > 0) {
                              const pass = profileClient.karnetyKlubowicza[0];
                              setExtendPassTarget(pass);
                              setExtendSelectedNewPassName(pass.nazwa);
                              setExtendCustomPriceInput(pass.cena ? pass.cena.replace(/[^0-9.]/g, '') : '');
                              const defK = dostepneKarnety.find(dk => dk.nazwa === pass.nazwa);
                              const isContract = isContractPassCheck(pass, defK);
                              setExtendNewDate(isContract ? getContractEndOfMonthDate(pass.waznyDo) : getCalendarExpiryDate(pass.waznyDo, defK?.limitCzasowy));
                              setIsExtendPassModalOpen(true);
                            } else {
                              alert("Brak aktywnego karnetu do przedłużenia.");
                            }
                            setIsGlobalPassMenuOpen(false); 
                          }} className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">{profileClient.karnetyKlubowicza?.length > 0 && isContractPassCheck(profileClient.karnetyKlubowicza[0], dostepneKarnety.find(dk => dk.nazwa === profileClient.karnetyKlubowicza[0].nazwa)) ? '💳 Opłać ratę' : '🕒 Przedłuż karnet'}</button>
                          <button onClick={() => { alert("Umowa wypowiedziana"); setIsGlobalPassMenuOpen(false); }} className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">📄 Wypowiedz umowę</button>
                          <button onClick={() => { 
                            if(profileClient.karnetyKlubowicza?.length > 0) { 
                              setSuspendPassTarget(profileClient.karnetyKlubowicza[0]); 
                              setSuspendStartDate(profileClient.karnetyKlubowicza[0].zawieszonyOd || todayStr); 
                              setSuspendEndDate(profileClient.karnetyKlubowicza[0].zawieszonyDo || todayStr); 
                              setSuspendPassDays('3'); 
                              setSuspendMode('days'); 
                              setBlockPassStartDate(profileClient.karnetyKlubowicza[0].blokadaOd || todayStr); 
                              setBlockPassEndDate(profileClient.karnetyKlubowicza[0].blokadaDo || todayStr); 
                              setBlockMode('days'); 
                              setIsSuspendModalOpen(true); 
                            } 
                            setIsGlobalPassMenuOpen(false); 
                          }} className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">⚙️ Status karnetu</button>
                          <button onClick={() => { setIsSuspendHistoryModalOpen(true); setIsGlobalPassMenuOpen(false); }} className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">📜 Historia zawieszeń</button>
                          <div className="border-t border-slate-100 my-1"></div>
                          <button onClick={() => { if(profileClient.karnetyKlubowicza?.length > 0) handleConfirmDeletePass(profileClient.karnetyKlubowicza[0].id); setIsGlobalPassMenuOpen(false); }} className="w-full text-left px-4 py-2.5 text-rose-600 hover:bg-rose-50 font-bold flex items-center gap-2.5 cursor-pointer whitespace-nowrap">🗑️ Usuń karnet</button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Lista karnetów w profilu */}
                <div className="space-y-3">
                  {profileClient.karnetyKlubowicza && profileClient.karnetyKlubowicza.length > 0 ? (
                    [...profileClient.karnetyKlubowicza]
                      .sort((a: any, b: any) => (a.waznyDo || '9999-12-31').localeCompare(b.waznyDo || '9999-12-31'))
                      .map((karnet: any) => {
                      
                      let isExpiring = false;
                      let isPending = karnet.statusTekst?.includes('Oczekujący');
                      const czyZawieszony = Boolean(karnet.zawieszonyOd && (!karnet.zawieszonyDo || karnet.zawieszonyDo >= todayStr));
                      const defKarnetu = dostepneKarnety.find(dk => dk.nazwa === karnet.nazwa);
                      const isContract = isContractPassCheck(karnet, defKarnetu);

                      // RATA UMOWY ZA BIEŻĄCY MIESIĄC (tak samo jak klubowicz widzi na stronie „Karnet”)
                      const pierwszyDzienMiesiacaStr = `${todayStr.slice(0, 7)}-01`;
                      const oplaconaDoUmowa = profileClient.umowa_oplacona_do || karnet.umowa_oplacona_do || karnet.waznyDo;
                      const czyRataNieoplacona = isContract && !!oplaconaDoUmowa && String(oplaconaDoUmowa) < pierwszyDzienMiesiacaStr
                        && !String(karnet.rata || '').toLowerCase().includes('bonus') && karnet.bonusActivated !== true;
                      const czyBlokadaZaRate = czyRataNieoplacona && Number(todayStr.slice(8, 10)) >= 4;

                      if (!isPending) {
                        if (karnet.waznyDo) {
                          const todayDate = new Date();
                          todayDate.setHours(0, 0, 0, 0);
                          const expDate = new Date(karnet.waznyDo);
                          expDate.setHours(0, 0, 0, 0);
                          const diffDays = Math.ceil((expDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
                          if (diffDays <= 5) isExpiring = true;
                        }
                        if (karnet.pozostaloWejsc !== null && karnet.pozostaloWejsc !== undefined) {
                          if (karnet.pozostaloWejsc <= 2) isExpiring = true;
                        }
                      }

                      let statusColorClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
                      if (isPending) statusColorClass = 'bg-amber-100 text-amber-800 border-amber-200';
                      else if (isExpiring) statusColorClass = 'bg-rose-100 text-rose-800 border-rose-200';

                      return (
                        <div key={karnet.id} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
                          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                            <div className="space-y-2 flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className="font-black text-slate-900 text-base">{karnet.nazwa}</h4>
                                {isContract && (
                                  <span className="bg-amber-500/20 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded border border-amber-300 uppercase">
                                    Umowa 12M • Rata {karnet.rata || '0/12'}
                                  </span>
                                )}
                                {czyRataNieoplacona && (
                                  <span className={`text-[10px] font-black px-2 py-0.5 rounded border uppercase ${czyBlokadaZaRate ? 'bg-rose-100 text-rose-900 border-rose-300' : 'bg-amber-50 text-amber-900 border-amber-300'}`}>
                                    {czyBlokadaZaRate
                                      ? '⚠️ Brak wpłaty za bieżący miesiąc – klubowicz ma blokadę zapisów'
                                      : '⏳ Rata za bieżący miesiąc nieopłacona (termin do 3. dnia miesiąca)'}
                                  </span>
                                )}
                                {karnet.blokadaDo && karnet.blokadaDo >= todayStr && (
                                  <span className="bg-rose-100 text-rose-800 text-xs font-black px-2.5 py-0.5 rounded border border-rose-200">
                                    ⚠️ Zablokowane do {karnet.blokadaDo}
                                  </span>
                                )}
                                {czyZawieszony && (
                                  <span className="bg-amber-100 text-amber-900 text-xs font-black px-2.5 py-0.5 rounded border border-amber-300">
                                    ⏸️ Zawieszony: od {karnet.zawieszonyOd} do {karnet.zawieszonyDo || 'odwołania'}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`${statusColorClass} text-[11px] font-bold px-2.5 py-0.5 rounded-full border whitespace-nowrap`}>
                                  {karnet.statusTekst || `Ważny do: ${karnet.waznyDo}`}
                                </span>
                                <span className="bg-slate-100 text-slate-700 text-[11px] font-bold px-2.5 py-0.5 rounded-full border border-slate-200">
                                  Cena: {karnet.cena} {karnet.znizkaProcentowa || ''}
                                </span>
                                {isContract && (
                                  <span className="bg-sky-50 text-sky-800 text-[11px] font-bold px-2.5 py-0.5 rounded-full border border-sky-200">
                                    Pula: {karnet.contractSuspensionDaysLeft ?? 30} dni
                                  </span>
                                )}
                                {karnet.pozostaloWejsc !== null && karnet.pozostaloWejsc !== undefined && (
                                  <span className="bg-sky-100 text-sky-900 text-[11px] font-black px-2 py-0.5 rounded-full border border-sky-200 flex items-center gap-1">
                                    <span>🎟️ Wejścia:</span> 
                                    <span className="text-amber-700">{karnet.pozostaloWejsc}</span> / <span>{karnet.poczatkoweWejsc || karnet.pozostaloWejsc}</span>
                                    {karnet.transferredEntries > 0 && (
                                      <span className="text-emerald-700 text-[9px] font-extrabold">(+{karnet.transferredEntries})</span>
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                              {czyZawieszony ? (
                                <button 
                                  onClick={() => handleOdwiesKarnet(karnet)}
                                  className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3 py-1.5 rounded-xl text-xs font-bold border border-emerald-200 cursor-pointer shadow-sm whitespace-nowrap"
                                >
                                  ▶️ ODWIEŚ
                                </button>
                              ) : (
                                <button 
                                  onClick={() => { 
                                    setSuspendPassTarget(karnet);
                                    setSuspendStartDate(todayStr);
                                    setSuspendEndDate(todayStr);
                                    setSuspendPassDays('3');
                                    setSuspendMode('days');
                                    setBlockPassStartDate(karnet.blokadaOd || todayStr);
                                    setBlockPassEndDate(karnet.blokadaDo || todayStr);
                                    setBlockMode('days');
                                    setIsSuspendModalOpen(true); 
                                  }} 
                                  className="bg-rose-50 hover:bg-rose-100 text-rose-800 px-3 py-1.5 rounded-xl text-xs font-bold border border-rose-200 cursor-pointer shadow-sm"
                                >
                                  ⚙️ STATUS
                                </button>
                              )}
                              <button 
                                onClick={() => {
                                  if (isContractPassCheck(karnet, dostepneKarnety.find(dk => dk.nazwa === karnet.nazwa))) {
                                    otworzOplateRaty(profileClient, karnet);
                                    return;
                                  }
                                  setExtendPassTarget(karnet);
                                  setExtendSelectedNewPassName(karnet.nazwa);
                                  setExtendCustomPriceInput(karnet.cena ? karnet.cena.replace(/[^0-9.]/g, '') : '');
                                  const defK = dostepneKarnety.find(dk => dk.nazwa === karnet.nazwa);
                                  const isContractCheck = isContractPassCheck(karnet, defK);
                                  setExtendNewDate(isContractCheck ? getContractEndOfMonthDate(karnet.waznyDo) : getCalendarExpiryDate(karnet.waznyDo, defK?.limitCzasowy));
                                  setIsExtendPassModalOpen(true);
                                }} 
                                className={isContractPassCheck(karnet, dostepneKarnety.find(dk => dk.nazwa === karnet.nazwa))
                                  ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3 py-1.5 rounded-xl text-xs font-bold border border-emerald-200 cursor-pointer shadow-sm"
                                  : "bg-sky-50 hover:bg-sky-100 text-sky-800 px-3 py-1.5 rounded-xl text-xs font-bold border border-sky-200 cursor-pointer shadow-sm"}
                              >
                                {isContractPassCheck(karnet, dostepneKarnety.find(dk => dk.nazwa === karnet.nazwa)) ? '💳 Opłać ratę' : '🕒 Przedłuż'}
                              </button>
                              <button 
                                onClick={() => setEditingPassModal({ ...karnet })} 
                                className="w-8 h-8 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl border border-slate-200 flex items-center justify-center font-bold cursor-pointer shadow-sm" 
                                title="Edytuj"
                              >
                                ✏️
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 text-center text-slate-400 text-xs">
                      Brak przypisanych karnetów.
                    </div>
                  )}
                </div>
                
                {/* NAPRAWIONA ROZWIJANA HISTORIA WSZYSTKICH KUPIONYCH KARNETÓW */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2 mt-4">
                  <button 
                    onClick={() => setIsPassHistoryOpen(!isPassHistoryOpen)} 
                    className="w-full flex justify-between items-center text-xs font-black text-slate-700 uppercase tracking-wider cursor-pointer"
                  >
                    <span>
                      📜 HISTORIA WSZYSTKICH KUPIONYCH KARNETÓW (
                      {
                        (profileClient.transakcje || []).filter((t: any) => {
                          const typ = String(t.typ_operacji || '').toLowerCase();
                          const opis = String(t.opis || '').toLowerCase();
                          if (opis.includes('usunięcie')) return false;
                          return (
                            typ.includes('karnet') ||
                            typ.includes('umow') ||
                            typ.includes('oplata_raty') ||
                            typ.includes('pass_') ||
                            opis.includes('karnet') ||
                            opis.includes('przedłuż') ||
                            opis.includes('przedluz') ||
                            opis.includes('umow') ||
                            opis.includes('rata ') ||
                            opis.includes('rata:') ||
                            opis.includes('wejsc') ||
                            opis.includes('wejść')
                          );
                        }).length
                      }
                      )
                    </span>
                    <span>{isPassHistoryOpen ? '▲' : '▼'}</span>
                  </button>
                  {isPassHistoryOpen && (
                    <div className="space-y-2 pt-2 border-t border-slate-200 max-h-56 overflow-y-auto text-xs">
                      {(() => {
                        const passTrans = (profileClient.transakcje || []).filter((t: any) => {
                          const typ = String(t.typ_operacji || '').toLowerCase();
                          const opis = String(t.opis || '').toLowerCase();
                          if (opis.includes('usunięcie')) return false;
                          return (
                            typ.includes('karnet') ||
                            typ.includes('umow') ||
                            typ.includes('oplata_raty') ||
                            typ.includes('pass_') ||
                            opis.includes('karnet') ||
                            opis.includes('przedłuż') ||
                            opis.includes('przedluz') ||
                            opis.includes('umow') ||
                            opis.includes('rata ') ||
                            opis.includes('rata:') ||
                            opis.includes('wejsc') ||
                            opis.includes('wejść')
                          );
                        });

                        if (passTrans.length === 0) {
                          return <div className="text-slate-400 italic text-center py-3">Brak historii zakupów karnetów w bazie transakcji.</div>;
                        }

                        return passTrans.map((t: any) => {
                          const kwotaNum = typeof t.kwota === 'number' ? t.kwota : parseFloat(String(t.kwota || '0').replace(/[^0-9.-]/g, ''));
                          return (
                            <div key={t.id} className="flex justify-between items-center bg-white p-2.5 rounded-xl border border-slate-200 shadow-xs hover:border-sky-300 transition-colors">
                              <div className="space-y-0.5">
                                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                                  <span>🎟️</span>
                                  <span>{t.opis || 'Zakup karnetu'}</span>
                                </div>
                                <div className="text-[10px] font-mono text-slate-500">
                                  {t.created_at ? new Date(t.created_at).toLocaleString('pl-PL') : '-'}
                                  {t.typ_operacji ? ` • ${String(t.typ_operacji).toUpperCase()}` : ''}
                                </div>
                              </div>
                              <div className="font-black text-slate-800 text-right whitespace-nowrap ml-2">
                                {!isNaN(kwotaNum) && kwotaNum !== 0 ? `${Math.abs(kwotaNum).toFixed(2)} PLN` : (t.kwota === 0 ? '0.00 PLN (Bezpłatny)' : '')}
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* Dostępy dodatkowe (np. HYROX Kraków) – osobno od karnetów */}
              <DostepyDodatkowe
                key={`dostepy-${profileClient.id}`}
                klient={profileClient}
                zajeciaGrafiku={[...zapisaneZajecia, ...jednorazoweZajecia]}
                edycja={true}
                onZapisz={zapiszDostepyDodatkowe}
              />

              {/* Sekcja Portfel */}
              <div className="space-y-3">
                <h3 className="font-black text-xs text-slate-500 uppercase tracking-wider whitespace-nowrap">Portfel</h3>
                <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  {(() => {
                    const walletVal = getWalletNumber(profileClient.wallet);
                    let walletClass = 'bg-slate-100 text-slate-700 border-slate-200';
                    if (walletVal < 0) walletClass = 'bg-rose-100 text-rose-800 border-rose-300';
                    else if (walletVal > 0) walletClass = 'bg-emerald-100 text-emerald-800 border-emerald-300';
                    const bonus = bonusPortfela(profileClient);
                    return (
                      <div className="space-y-1">
                        <span data-testid="portfel-kwota" className={`font-black px-3 py-1 rounded-xl text-sm border whitespace-nowrap ${walletClass}`}>
                          {profileClient.wallet}
                        </span>
                        {bonus > 0 && (
                          <div data-testid="portfel-bonus" className="text-[11px] font-bold text-amber-700" title={OPIS_BONUSU}>
                            🎁 w tym bonus {bonus.toFixed(2)} PLN (wygasa przy utracie ciągłości)
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="flex gap-2 flex-wrap items-center">
                    {getWalletNumber(profileClient.wallet) < 0 && (
                      <button 
                        onClick={handleSplatZadluzenie} 
                        className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer whitespace-nowrap shadow-sm"
                      >
                        💳 SPŁAĆ ZADŁUŻENIE
                      </button>
                    )}
                    <button onClick={() => setIsWalletHistoryOpen(true)} className="text-slate-600 text-xs font-bold underline cursor-pointer py-1.5">🕒 HISTORIA PORTFELA</button>
                    <button onClick={() => setIsTopUpWalletOpen(true)} className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer whitespace-nowrap shadow-sm">+ UZUPEŁNIJ PORTFEL</button>
                  </div>
                </div>
              </div>

              {/* SEKCJA: AKTYWNOŚĆ KLUBOWICZA - AUDYT AUDYTORSKI */}
              <div className="space-y-4">
                <h3 className="font-black text-xs text-slate-500 uppercase tracking-wider whitespace-nowrap">Aktywność klubowicza</h3>
                
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                  <div className="flex border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600 overflow-x-auto no-scrollbar">
                    <button 
                      onClick={() => setActiveZapisyTab('nadchodzace')} 
                      className={`py-3 px-4 text-center border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${activeZapisyTab === 'nadchodzace' ? 'border-sky-600 text-sky-800 font-black bg-white' : 'border-transparent hover:bg-slate-100'}`}
                    >
                      📅 NADCHODZĄCE ZAJĘCIA
                    </button>
                    <button 
                      onClick={() => setActiveZapisyTab('historia_zajec')} 
                      className={`py-3 px-4 text-center border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${activeZapisyTab === 'historia_zajec' ? 'border-sky-600 text-sky-800 font-black bg-white' : 'border-transparent hover:bg-slate-100'}`}
                    >
                      📋 HISTORIA PRZESZŁYCH ZAJĘĆ
                    </button>
                    <button 
                      onClick={() => setActiveZapisyTab('ruchy')} 
                      className={`py-3 px-4 text-center border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${activeZapisyTab === 'ruchy' ? 'border-sky-600 text-sky-800 font-black bg-white' : 'border-transparent hover:bg-slate-100'}`}
                    >
                      🔄 HISTORIA RUCHÓW (ZAPISY / WYPISY)
                    </button>
                    <button 
                      onClick={() => setActiveZapisyTab('zawieszenia')} 
                      className={`py-3 px-4 text-center border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${activeZapisyTab === 'zawieszenia' ? 'border-sky-600 text-sky-800 font-black bg-white' : 'border-transparent hover:bg-slate-100'}`}
                    >
                      ⏸️ HISTORIA ZAWIESZEŃ
                    </button>
                    <button 
                      onClick={() => setActiveZapisyTab('karnety_historia')} 
                      className={`py-3 px-4 text-center border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${activeZapisyTab === 'karnety_historia' ? 'border-sky-600 text-sky-800 font-black bg-white' : 'border-transparent hover:bg-slate-100'}`}
                    >
                      🎟️ HISTORIA KARNETÓW
                    </button>
                  </div>

                  <div className="overflow-x-auto w-full">
                    
                    {/* 1. NADCHODZĄCE ZAJĘCIA */}
                    {activeZapisyTab === 'nadchodzace' && (() => {
                      const now = new Date();
                      const upcomingMap = new Map<string, any>();
                      const seenSignatures = new Set<string>();

                      const clientAutoEnrollments = (automatyczneZapisy || []).filter(
                        (az: any) => String(az.klient_id) === String(profileClient.id)
                      );

                      (wszystkieZapisy || [])
                        .filter((z: any) => String(z.klient_id) === String(profileClient.id))
                        .forEach((z: any) => {
                          const classDetails = findClassDetailsInGrafik(z.class_key, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
                          if (classDetails?.isDeleted || classDetails?.isCancelled) return;

                          const dateObj = parseDateFromClassKey(z.class_key);
                          const [sh = '00', sm = '00'] = (classDetails?.start || '00:00').split(':');
                          const fullStartDateTime = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), parseInt(sh, 10), parseInt(sm, 10), 0);

                          if (fullStartDateTime.getTime() >= now.getTime()) {
                            const isAuto = clientAutoEnrollments.some((az: any) => String(az.grafik_id) === String(classDetails?.classId));
                            const authorAudit = resolveAuthorAndMovementDetails(profileClient.id, z.class_key, wszystkieTransakcje, z.zapisujacy, isAuto);

                            const finalTitle = classDetails ? classDetails.title : (z.class_title || z.tytul || 'Trening klubowy');
                            const dateFormatted = classDetails 
                              ? `${classDetails.fullDateFormatted} ${classDetails.timeFormatted} (${classDetails.durationText})`
                              : `${dateObj.toISOString().split('T')[0]}`;

                            let statusLabel = '✅ LISTA GŁÓWNA';
                            if (z.status === 'krzesełko') {
                              statusLabel = '🪑 KRZESEŁKO (REZERWA)';
                            } else if (isAuto) {
                              statusLabel = '🤖 ZAPIS AUTOMATYCZNY';
                            }

                            const sig = normalizeClassSignature(dateFormatted, finalTitle);
                            const uKey = z.class_key || `${z.id}`;

                            seenSignatures.add(sig);
                            seenSignatures.add(uKey);

                            upcomingMap.set(uKey, {
                              id: z.id || uKey,
                              classKey: z.class_key,
                              data: dateFormatted,
                              zajecia: finalTitle,
                              status: statusLabel,
                              zapisujacy: authorAudit.authorLabel,
                              isClientSignup: authorAudit.isClient,
                              created_at: z.created_at || authorAudit.transactionDate || null,
                              sortTime: fullStartDateTime.getTime()
                            });
                          }
                        });
                        (profileClient.zapisyNadchodzace || []).forEach((item: any) => {
                        const classDetails = findClassDetailsInGrafik(item.classKey, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
                        const { display: displayDate, sortTime: classStartMs } = formatDisplayClassDate(item.data);

                        if (classStartMs >= now.getTime()) {
                          const finalTitle = classDetails ? classDetails.title : (item.zajecia || 'Trening');
                          const finalDate = classDetails ? `${classDetails.fullDateFormatted} ${classDetails.timeFormatted}` : displayDate;
                          const sig = normalizeClassSignature(finalDate, finalTitle);
                          const uKey = item.classKey || `${item.id}`;

                          if (!upcomingMap.has(uKey) && !seenSignatures.has(sig)) {
                            seenSignatures.add(sig);
                            seenSignatures.add(uKey);

                            const authorAudit = resolveAuthorAndMovementDetails(profileClient.id, item.classKey, wszystkieTransakcje, item.zapisujacy, false);

                            upcomingMap.set(uKey, {
                              id: item.id || uKey,
                              classKey: item.classKey,
                              data: finalDate,
                              zajecia: finalTitle,
                              status: item.status || '✅ LISTA GŁÓWNA',
                              zapisujacy: authorAudit.authorLabel,
                              isClientSignup: authorAudit.isClient,
                              created_at: item.created_at || authorAudit.transactionDate || null,
                              sortTime: classStartMs
                            });
                          }
                        }
                      });

                      const upcomingList = Array.from(upcomingMap.values()).sort((a, b) => a.sortTime - b.sortTime);

                      return (
                        <div className="space-y-3">
                          {upcomingList.length > 0 && (
                            <div className="p-3 bg-slate-50 border-b border-slate-200 flex justify-between items-center flex-wrap gap-2">
                              <span className="text-xs font-bold text-slate-600">Łącznie zaplanowanych treningów: <strong className="text-slate-900">{upcomingList.length}</strong></span>
                              <button 
                                onClick={() => handleWypiszWszystkieNadchodzace(upcomingList)}
                                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black transition-colors cursor-pointer shadow-sm flex items-center gap-1.5"
                              >
                                <span>🗑️</span> WYPISZ ZE WSZYSTKICH ZAJĘĆ
                              </button>
                            </div>
                          )}

                          <table className="w-full text-left text-xs min-w-[750px]">
                            <thead>
                              <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
                                <th className="py-2.5 px-4 w-10 whitespace-nowrap">#</th>
                                <th className="py-2.5 px-4 whitespace-nowrap">Data i czas zajęć</th>
                                <th className="py-2.5 px-4 whitespace-nowrap">Nazwa zajęć</th>
                                <th className="py-2.5 px-4 whitespace-nowrap">Status rezerwacji</th>
                                <th className="py-2.5 px-4 whitespace-nowrap">Kto dokonał zapisu</th>
                                <th className="py-2.5 px-4 whitespace-nowrap">Data i godzina zapisu</th>
                                <th className="py-2.5 px-4 text-right whitespace-nowrap">Akcje</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700">
                              {upcomingList.length > 0 ? upcomingList.map((item: any, idx: number) => (
                                <tr key={item.id || idx} className="hover:bg-slate-50 transition-colors">
                                  <td className="py-3 px-4 font-mono text-slate-400 whitespace-nowrap">{idx + 1}</td>
                                  <td className="py-3 px-4 font-mono font-bold whitespace-nowrap text-slate-900">{item.data}</td>
                                  <td className="py-3 px-4 font-black text-slate-900 whitespace-nowrap flex items-center gap-1.5">
                                    <span className="text-rose-600">📌</span>
                                    <span>{item.zajecia}</span>
                                  </td>
                                  <td className="py-3 px-4 font-semibold whitespace-nowrap">
                                    <span className={`px-2.5 py-0.5 rounded text-[10px] font-black border ${
                                      item.status?.includes('KRZESEŁKO') || item.status?.includes('REZERWOWA')
                                        ? 'bg-blue-100 text-blue-900 border-blue-200'
                                        : item.status?.includes('AUTOMATYCZNY')
                                        ? 'bg-purple-100 text-purple-900 border-purple-300'
                                        : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                    }`}>
                                      {item.status}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 whitespace-nowrap">
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                      item.isClientSignup 
                                        ? 'bg-blue-50 text-blue-950 border-blue-200' 
                                        : 'bg-slate-100 text-slate-800 border-slate-200 font-black'
                                    }`}>
                                      {item.zapisujacy}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                    {item.created_at ? new Date(item.created_at).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Zapisany w grafiku'}
                                  </td>
                                  <td className="py-3 px-4 text-right whitespace-nowrap">
                                    <button onClick={() => handleWypiszZajecia(item)} className="text-rose-600 hover:text-rose-800 font-bold cursor-pointer transition-colors" title="Wypisz z zajęć">🗑️ Wypisz</button>
                                  </td>
                                </tr>
                              )) : (
                                <tr>
                                  <td colSpan={7} className="p-8 text-center text-slate-400 text-xs">Brak nadchodzących zajęć dla tego klubowicza.</td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}

                    {/* 2. HISTORIA PRZESZŁYCH ZAJĘĆ */}
                    {activeZapisyTab === 'historia_zajec' && (() => {
                      const now = new Date();
                      const pastClassesList: any[] = [];
                      const pastSignatures = new Set<string>();

                      const joinDateRaw = profileClient.registered || profileClient.Zarejestrowany || profileClient.activated || '';
                      let joinStartMs = 0;
                      if (joinDateRaw) {
                        const jD = new Date(joinDateRaw);
                        jD.setHours(0, 0, 0, 0);
                        joinStartMs = !isNaN(jD.getTime()) ? jD.getTime() : parseClassDate(joinDateRaw);
                      }

                      (wszystkieZapisy || [])
                        .filter((z: any) => String(z.klient_id) === String(profileClient.id))
                        .forEach((z: any) => {
                          const classDetails = findClassDetailsInGrafik(z.class_key, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
                          const dateObj = parseDateFromClassKey(z.class_key);
                          const [sh = '00', sm = '00'] = (classDetails?.start || '00:00').split(':');
                          const fullStartDateTime = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), parseInt(sh, 10), parseInt(sm, 10), 0);

                          if (fullStartDateTime.getTime() < now.getTime()) {
                            if (joinStartMs > 0 && fullStartDateTime.getTime() < joinStartMs) return;

                            const finalTitle = classDetails ? classDetails.title : (z.class_title || z.tytul || 'Trening klubowy');
                            const dateFormatted = classDetails 
                              ? `${classDetails.fullDateFormatted} ${classDetails.timeFormatted}`
                              : `${dateObj.toISOString().split('T')[0]}`;

                            const sig = normalizeClassSignature(dateFormatted, finalTitle);
                            pastSignatures.add(sig);

                            const isPresent = z.obecny === true || z.obecny === 1 || String(z.obecny).toLowerCase() === 'true';
                            const isAbsent = z.nieobecny === true || z.nieobecny === 1 || String(z.nieobecny).toLowerCase() === 'true';

                            let statusObecnosci = '⏳ Oczekuje na oznaczenie';
                            let obecnoscKlasa = 'bg-slate-100 text-slate-700 border-slate-300';
                            if (isPresent) {
                              statusObecnosci = '🟢 OBECNY';
                              obecnoscKlasa = 'bg-emerald-100 text-emerald-800 border-emerald-300 font-black';
                            } else if (isAbsent) {
                              statusObecnosci = '🔴 NIEOBECNY';
                              obecnoscKlasa = 'bg-rose-100 text-rose-800 border-rose-300 font-black';
                            }
                            const authorAudit = resolveAuthorAndMovementDetails(profileClient.id, z.class_key, wszystkieTransakcje, z.zapisujacy, false);

                            pastClassesList.push({
                              id: z.id || `${z.class_key}_${profileClient.id}`,
                              data: dateFormatted,
                              zajecia: finalTitle,
                              obecnoscTekst: statusObecnosci,
                              obecnoscKlasa: obecnoscKlasa,
                              zapisujacy: authorAudit.authorLabel,
                              isClientSignup: authorAudit.isClient,
                              _sortTime: fullStartDateTime.getTime()
                            });
                          }
                        });

                      (profileClient.zapisyPrzeszle || []).forEach((item: any) => {
                        const classDetails = findClassDetailsInGrafik(item.classKey, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
                        const { display: displayDate, sortTime: st } = formatDisplayClassDate(item.data);
                        const classItemMs = st || parseClassDate(item.data);

                        if (joinStartMs > 0 && classItemMs > 0 && classItemMs < joinStartMs) return;

                        const finalTitle = classDetails ? classDetails.title : (item.zajecia || 'Trening');
                        const finalDate = classDetails ? `${classDetails.fullDateFormatted} ${classDetails.timeFormatted}` : displayDate;
                        const sig = normalizeClassSignature(finalDate, finalTitle);
                        
                        if (!pastSignatures.has(sig)) {
                          pastSignatures.add(sig);
                          let statusObecnosci = '🟢 OBECNY';
                          let obecnoscKlasa = 'bg-emerald-100 text-emerald-800 border-emerald-300';
                          const ob = (item.obecnosc || '').toLowerCase();
                          if (ob.includes('nieobecny') || ob.includes('nieobecność')) {
                            statusObecnosci = '🔴 NIEOBECNY';
                            obecnoscKlasa = 'bg-rose-100 text-rose-800 border-rose-300 font-black';
                          }

                          const authorAudit = resolveAuthorAndMovementDetails(profileClient.id, item.classKey, wszystkieTransakcje, item.zapisujacy, false);
                          pastClassesList.push({
                            id: item.id || Date.now(),
                            data: finalDate,
                            zajecia: finalTitle,
                            obecnoscTekst: statusObecnosci,
                            obecnoscKlasa: obecnoscKlasa,
                            zapisujacy: authorAudit.authorLabel,
                            isClientSignup: authorAudit.isClient,
                            _sortTime: classItemMs || now.getTime() - 1000
                          });
                        }
                      });

                      pastClassesList.sort((a, b) => b._sortTime - a._sortTime);
                      return (
                        <table className="w-full text-left text-xs min-w-[700px]">
                          <thead>
                            <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
                              <th className="py-2.5 px-4 w-10 whitespace-nowrap">#</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Data i czas odbycia się zajęć</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Nazwa zajęć</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Status obecności (Weryfikacja Trenera)</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Kto dokonał zapisu</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-slate-700">
                            {pastClassesList.length > 0 ? pastClassesList.map((item: any, idx: number) => (
                              <tr key={`${item.id}-${idx}`} className="hover:bg-slate-50 transition-colors">
                                <td className="py-3 px-4 font-mono text-slate-400 whitespace-nowrap">{idx + 1}</td>
                                <td className="py-3 px-4 font-mono font-bold whitespace-nowrap text-slate-800">{item.data}</td>
                                <td className="py-3 px-4 font-black text-slate-900 whitespace-nowrap flex items-center gap-1.5">
                                  <span className="text-slate-400">🏋️</span>
                                  <span>{item.zajecia}</span>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className={`px-2.5 py-1 rounded-lg text-xs font-black border ${item.obecnoscKlasa}`}>
                                    {item.obecnoscTekst}
                                  </span>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                    item.isClientSignup 
                                      ? 'bg-blue-50 text-blue-950 border-blue-200' 
                                      : 'bg-slate-100 text-slate-800 border-slate-200 font-bold'
                                  }`}>
                                    {item.zapisujacy}
                                  </span>
                                </td>
                              </tr>
                            )) : (
                              <tr>
                                <td colSpan={5} className="p-8 text-center text-slate-400 text-xs">Brak historii odbytych przeszłych zajęć od daty dołączenia.</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      );
                    })()}

                    {/* 3. HISTORIA WSZYSTKICH RUCHÓW */}
                    {activeZapisyTab === 'ruchy' && (() => {
                      const allMovements: any[] = [];
                      const seenMovementIds = new Set<string>();

                      (profileClient.transakcje || []).forEach((t: any) => {
                        const tTime = new Date(t.created_at).getTime();
                        const opis = String(t.opis || '');
                        const typOp = String(t.typ_operacji || '');
                        const classDetails = findClassDetailsInGrafik(t.class_key, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);

                        let nazwaZajec = classDetails ? `${classDetails.title} (${classDetails.fullDateFormatted} ${classDetails.timeFormatted})` : opis;
                        let typRuchu = 'OPERACJA SYSTEMOWA';
                        let typKlasa = 'bg-slate-100 text-slate-800 border-slate-200';
                        let kto = '🛡️ Panel Administratora';

                        if (opis.includes('Samodzielne wypisanie') || opis.includes('wypisał się z')) {
                          typRuchu = 'WYPISANIE Z ZAJĘĆ (SAMODZIELNY)';
                          typKlasa = 'bg-rose-50 text-rose-900 border-rose-300 font-black';
                          kto = '📱 Klubowicz (Aplikacja)';
                        } else if (opis.includes('Automatyczne zwolnienie z krzesełka')) {
                          typRuchu = 'WYPISANIE Z REZERWY (KONIEC CZASU)';
                          typKlasa = 'bg-amber-100 text-amber-900 border-amber-300';
                          kto = '🤖 System (Automatyzacja)';
                        } else if (opis.includes('Automatyczne odwołanie zajęć') || opis.includes('zbyt małej liczby osób')) {
                          typRuchu = 'ODWOŁANIE TRENINGU (BRAK OSÓB)';
                          typKlasa = 'bg-rose-100 text-rose-900 border-rose-300 font-black';
                          kto = '🤖 System (Frekwencja)';
                        } else if (opis.includes('z powodu wydarzenia') || opis.includes('z powodu obozu')) {
                          typRuchu = 'ODWOŁANIE TRENINGU (WYDARZENIE)';
                          typKlasa = 'bg-rose-100 text-rose-900 border-rose-300 font-black';
                          kto = '🛡️ Klub (Wydarzenie)';
                        } else if (typOp === 'zajecia_wypis') {
                          typRuchu = 'WYPISANIE Z TRENINGU (KLUB)';
                          typKlasa = 'bg-rose-100 text-rose-800 border-rose-200';
                          kto = '🛡️ Trener / Klub (Panel)';
                        } else if (typOp === 'awans_z_krzesełka' || typOp === 'zajecia_awans_rezerwa') {
                          typRuchu = 'AWANS Z LISTY REZERWOWEJ';
                          typKlasa = 'bg-blue-100 text-blue-900 border-blue-300 font-black';
                          kto = '🤖 System (Automatyczny awans)';
                        } else if (typOp === 'zajecia_zapis') {
                          if (opis.includes('przez klub') || opis.includes('Zarządcę') || opis.includes('Trener')) {
                            typRuchu = 'ZAPIS NA ZAJĘCIA (KLUB)';
                            typKlasa = 'bg-teal-100 text-teal-900 border-teal-300 font-black';
                            kto = '🛡️ Trener / Klub (Panel)';
                          } else {
                            typRuchu = 'ZAPIS NA ZAJĘCIA (SAMODZIELNY)';
                            typKlasa = 'bg-emerald-100 text-emerald-900 border-emerald-300 font-black';
                            kto = '📱 Klubowicz (Aplikacja)';
                          }
                        }

                        if (['zajecia_zapis', 'zajecia_wypis', 'awans_z_krzesełka', 'zajecia_awans_rezerwa'].includes(typOp)) {
                          const mId = `trans_${t.id}`;
                          if (!seenMovementIds.has(mId)) {
                            seenMovementIds.add(mId);
                            allMovements.push({
                              id: mId,
                              typ: typRuchu,
                              typKlasa: typKlasa,
                              zajecia: nazwaZajec,
                              kto: kto,
                              opis: opis,
                              dataZdarzenia: new Date(t.created_at).toLocaleString('pl-PL'),
                              sortTime: tTime
                            });
                          }
                        }
                      });

                      (wszystkieZapisy || [])
                        .filter((z: any) => String(z.klient_id) === String(profileClient.id))
                        .forEach((z: any) => {
                          const mId = `zapis_${z.id || z.class_key}`;
                          if (!seenMovementIds.has(mId)) {
                            seenMovementIds.add(mId);
                            const classDetails = findClassDetailsInGrafik(z.class_key, zapisaneZajecia, jednorazoweZajecia, nadpisaneZajeciaDni);
                            const authorAudit = resolveAuthorAndMovementDetails(profileClient.id, z.class_key, wszystkieTransakcje, z.zapisujacy, false);
                            const sessionInfo = classDetails ? `${classDetails.title} (${classDetails.fullDateFormatted} ${classDetails.timeFormatted})` : `Trening (${z.class_key})`;

                            allMovements.push({
                              id: mId,
                              typ: authorAudit.rawActionType,
                              typKlasa: authorAudit.isClient ? 'bg-emerald-100 text-emerald-900 border-emerald-300 font-black' : 'bg-teal-100 text-teal-900 border-teal-300',
                              zajecia: sessionInfo,
                              kto: authorAudit.authorLabel,
                              opis: authorAudit.detailsDesc,
                              dataZdarzenia: z.created_at ? new Date(z.created_at).toLocaleString('pl-PL') : 'Rejestracja w grafiku',
                              sortTime: z.created_at ? new Date(z.created_at).getTime() : Date.now()
                            });
                          }
                        });

                      allMovements.sort((a, b) => b.sortTime - a.sortTime);

                      return (
                        <table className="w-full text-left text-xs min-w-[750px]">
                          <thead>
                            <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
                              <th className="py-2.5 px-4 whitespace-nowrap">Data i czas operacji</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Rodzaj ruchu (Akcja)</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Zajęcia i data sesji</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Przez kogo wykonano (Audyt)</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Szczegóły operacji</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-slate-700">
                            {allMovements.length > 0 ? allMovements.map((mov: any, idx: number) => (
                              <tr key={`${mov.id}-${idx}`} className="hover:bg-slate-50 transition-colors">
                                <td className="py-3 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">{mov.dataZdarzenia}</td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className={`px-2.5 py-1 rounded text-[10px] font-black border uppercase tracking-wider ${mov.typKlasa}`}>
                                    {mov.typ}
                                  </span>
                                </td>
                                <td className="py-3 px-4 font-black text-slate-900 whitespace-nowrap flex items-center gap-1.5">
                                  <span>📌</span>
                                  <span>{mov.zajecia}</span>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className="bg-slate-100 text-slate-800 px-2.5 py-1 rounded-lg text-[10px] font-black border border-slate-200">
                                    {mov.kto}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-slate-500 text-[11px] leading-snug">
                                  {mov.opis}
                                </td>
                              </tr>
                            )) : (
                              <tr>
                                <td colSpan={5} className="p-8 text-center text-slate-400 text-xs">Brak zarejestrowanych ruchów związanych z zapisami i wypisami.</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      );
                    })()}

                    {/* 4. HISTORIA ZAWIESZEŃ KARNETU */}
                    {/* HISTORIA KARNETÓW (24 miesiące) */}
                    {activeZapisyTab === 'karnety_historia' && (
                      <HistoriaKarnetow supabase={supabase} klient={profileClient} />
                    )}

                    {activeZapisyTab === 'zawieszenia' && (() => {
                      const finalSuspensionList: any[] = [];
                      const processedPeriodKeys = new Set<string>();

                      (profileClient.karnetyKlubowicza || []).forEach((karnet: any) => {
                        const czyNadalZawieszony = Boolean(karnet.zawieszonyOd && (!karnet.zawieszonyDo || karnet.zawieszonyDo >= todayStr));
                        if (czyNadalZawieszony) {
                          const periodKey = `${karnet.nazwa}_${karnet.zawieszonyOd}_${karnet.zawieszonyDo || ''}`;
                          processedPeriodKeys.add(periodKey);

                          let diffDaysText = 'W trakcie trwania';
                          if (karnet.zawieszonyDo) {
                            const dOd = new Date(karnet.zawieszonyOd);
                            const dDo = new Date(karnet.zawieszonyDo);
                            const diffDays = Math.max(1, Math.ceil((dDo.getTime() - dOd.getTime()) / (1000 * 60 * 60 * 24)) + 1);
                            diffDaysText = `${diffDays} dni (plan)`;
                          }

                          finalSuspensionList.push({
                            id: `active_${karnet.id}`,
                            karnetNazwa: karnet.nazwa,
                            od: karnet.zawieszonyOd,
                            do: karnet.zawieszonyDo || 'Do odwołania',
                            dni: diffDaysText,
                            kto: '🛡️ Zarządca / Administrator',
                            status: '⏸️ TRWA ZAWIESZENIE',
                            statusKlasa: 'bg-amber-100 text-amber-900 border-amber-300',
                            dataOdwieszenia: '-'
                          });
                        }

                        const passHist = safeJsonParse(karnet.historiaZawieszen, []);
                        passHist.forEach((hz: any) => {
                          const periodKey = `${karnet.nazwa}_${hz.od}_${hz.do}`;
                          if (!processedPeriodKeys.has(periodKey)) {
                            processedPeriodKeys.add(periodKey);
                            const isKlubowicz = hz.kto?.toLowerCase().includes('klubowicz') || hz.kto?.toLowerCase().includes('użytkownik');
                            const isTrwajace = hz.status === 'aktywne' && (!hz.do || hz.do >= todayStr);
                            
                            finalSuspensionList.push({
                              id: `hist_pass_${hz.id || Math.random()}`,
                              karnetNazwa: karnet.nazwa,
                              od: hz.od,
                              do: hz.do,
                              dni: `${hz.dni || 0} dni`,
                              kto: isKlubowicz ? '📱 Klubowicz (Aplikacja)' : `🛡️ ${hz.kto || 'Zarządca / Administrator'}`,
                              status: isTrwajace ? '⏸️ TRWA ZAWIESZENIE' : '✅ ZAKOŃCZONE',
                              statusKlasa: isTrwajace ? 'bg-amber-100 text-amber-900 border-amber-300' : 'bg-emerald-100 text-emerald-800 border-emerald-200',
                              dataOdwieszenia: hz.dataOdwieszenia || (isTrwajace ? '-' : hz.do)
                            });
                          }
                        });
                      });

                      (profileClient.historiaZawieszen || []).forEach((hz: any) => {
                        const passName = hz.karnet || hz.karnetNazwa || hz.nazwa || 'Karnet klubowicza';
                        const odDnia = hz.od || hz.start_date || hz.od_dnia;
                        const doDnia = hz.do || hz.end_date || hz.do_dnia || hz.planowane_do;
                        const periodKey = `${passName}_${odDnia}_${doDnia}`;

                        if (odDnia && !processedPeriodKeys.has(periodKey)) {
                          processedPeriodKeys.add(periodKey);
                          const isKlubowicz = hz.kto?.toLowerCase().includes('klubowicz') || hz.kto?.toLowerCase().includes('użytkownik');
                          const isTrwajace = hz.status === 'aktywne' && (!doDnia || doDnia >= todayStr);

                          finalSuspensionList.push({
                            id: `hist_client_${hz.id || Math.random()}`,
                            karnetNazwa: passName,
                            od: odDnia,
                            do: doDnia || '-',
                            dni: hz.dni ? `${hz.dni} dni` : `${hz.planowane_dni || 0} dni`,
                            kto: isKlubowicz ? '📱 Klubowicz (Aplikacja)' : `🛡️ ${hz.kto || 'Zarządca / Administrator'}`,
                            status: isTrwajace ? '⏸️ TRWA ZAWIESZENIE' : '✅ ZAKOŃCZONE',
                            statusKlasa: isTrwajace ? 'bg-amber-100 text-amber-900 border-amber-300' : 'bg-emerald-100 text-emerald-800 border-emerald-200',
                            dataOdwieszenia: isTrwajace ? '-' : (hz.dataOdwieszenia || doDnia || '-')
                          });
                        }
                      });

                      return (
                        <table className="w-full text-left text-xs min-w-[700px]">
                          <thead>
                            <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
                              <th className="py-2.5 px-4 whitespace-nowrap">Karnet</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Okres zawieszenia</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Czas trwania</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Kto zawiesił</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Data odwieszenia / Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-slate-700">
                            {finalSuspensionList.length > 0 ? finalSuspensionList.map((item: any, idx: number) => (
                              <tr key={`${item.id}-${idx}`} className="hover:bg-slate-50 transition-colors">
                                <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap">{item.karnetNazwa}</td>
                                <td className="py-3 px-4 font-mono font-bold whitespace-nowrap">{item.od} do {item.do}</td>
                                <td className="py-3 px-4 font-bold whitespace-nowrap">{item.dni}</td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded text-[10px] font-bold border border-slate-200">
                                    {item.kto}
                                  </span>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className={`px-2.5 py-0.5 rounded text-[10px] font-black border ${item.statusKlasa}`}>
                                    {item.status} ({item.dataOdwieszenia})
                                  </span>
                                </td>
                              </tr>
                            )) : (
                              <tr>
                                <td colSpan={5} className="p-8 text-center text-slate-400 text-xs">Brak historii zawieszeń karnetu dla tego klubowicza.</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      );
                    })()}

                  </div>
                </div>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* MODAL: OPŁAĆ RATĘ UMOWY (wpłata gotówką / przelewem) */}
      {rataDoOplaty && (
        <OplacRateUmowy
          supabase={supabase}
          klientId={rataDoOplaty.klientId}
          imieNazwisko={rataDoOplaty.imieNazwisko}
          karnet={rataDoOplaty.karnet}
          cenaCennik={parseFloat(String(dostepneKarnety.find(dk => dk.nazwa === rataDoOplaty.karnet?.nazwa)?.cena ?? '')) || null}
          onClose={() => setRataDoOplaty(null)}
          onOplacono={(wynik) => {
            const klientId = rataDoOplaty.klientId;
            setRataDoOplaty(null);
            alert(`Opłacono ratę ${wynik.rata} (${(wynik.cena || 0).toFixed(2)} PLN). Umowa ważna do ${wynik.waznyDo}.`);
            loadData(klientId);
          }}
        />
      )}

      {/* MODAL: PRZEDŁUŻ KARNET */}
      {isExtendPassModalOpen && profileClient && extendPassTarget && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-6 border border-sky-200">
            
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider flex items-center gap-2 whitespace-nowrap">
                <span>🕒</span> Przedłuż karnet dla {profileClient.firstName} {profileClient.lastName}
              </h3>
              <button onClick={() => setIsExtendPassModalOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <div className="space-y-4 text-xs">
              
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-1">
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-wider whitespace-nowrap">Aktualny karnet</div>
                <div className="font-bold text-slate-900 text-sm whitespace-nowrap">Karnet: {extendPassTarget.nazwa}</div>
                <div className="font-mono text-slate-600 whitespace-nowrap">Wygasa: {extendPassTarget.waznyDo}</div>
                <div className="font-bold text-slate-700 whitespace-nowrap">Aktualna cena: {extendPassTarget.cena}</div>
                {isContractPassCheck(extendPassTarget) && (
                  <div className="text-amber-800 font-bold text-[11px]">Umowa 12M • Bieżąca rata: {extendPassTarget.rata || '0 / 12'}</div>
                )}
              </div>

              <div className="flex justify-center">
                <div className="w-7 h-7 rounded-full bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-700 font-bold">↓</div>
              </div>

              <div className="bg-sky-50/50 border border-sky-200 rounded-2xl p-4 space-y-3">
                <div className="text-[10px] font-black text-sky-800 uppercase tracking-wider whitespace-nowrap">Nowy karnet</div>
                
                <div className="flex items-center justify-between">
                  <div className="flex-1 whitespace-nowrap">
                    <span className="font-bold text-slate-700">Karnet: </span>
                    {isEditingNewPassType ? (
                      <select 
                        value={extendSelectedNewPassName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setExtendSelectedNewPassName(val);
                          const def = dostepneKarnety.find(k => k.nazwa === val);
                          const isContract = isContractPassCheck(null, def);
                          if (isContract) {
                            setExtendNewDate(getContractEndOfMonthDate(extendPassTarget?.waznyDo));
                          } else {
                            setExtendNewDate(getCalendarExpiryDate(extendPassTarget?.waznyDo, def?.limitCzasowy));
                          }
                          if (def && !extendCustomPriceInput) {
                            setExtendCustomPriceInput(def.cena);
                          }
                        }}
                        className="bg-white border border-sky-300 rounded-lg px-2 py-1 font-bold ml-2 text-slate-800 cursor-pointer"
                      >
                        {dostepneKarnety.map(k => {
                          const isContract = isContractPassCheck(null, k);
                          const baseCena = parseFloat(k.cena) || 0;
                          let finalCena = baseCena;
                          let hasDiscount = false;
                          const activeDiscount = getEffectiveDiscount(profileClient, isContract, baseCena, k.nazwa);
                          
                          const isMedicover = (k.nazwa || '').toLowerCase().includes('medicover');
                          if (activeDiscount > 0 && !isContract && baseCena > 150 && !isMedicover) {
                            finalCena = baseCena * (1 - activeDiscount / 100);
                            hasDiscount = true;
                          }
                          
                          return (
                            <option key={k.id} value={k.nazwa}>
                              {k.nazwa} ({finalCena.toFixed(2)} PLN{hasDiscount ? ` - po rabacie ${activeDiscount}%` : ''} {isContract ? '• Umowa 12M' : ''})
                            </option>
                          );
                        })}
                      </select>
                    ) : (
                      <span className="font-black text-slate-900 whitespace-nowrap">
                        {(() => {
                          const defKarnetu = dostepneKarnety.find(k => k.nazwa === extendSelectedNewPassName);
                          const isContract = isContractPassCheck(extendPassTarget, defKarnetu);
                          const isMedicover = (extendSelectedNewPassName || '').toLowerCase().includes('medicover');
                          let baseCena = 0;
                          if (extendCustomPriceInput && extendCustomPriceInput.trim() !== '') {
                            baseCena = parseFloat(extendCustomPriceInput.replace(/[^0-9.]/g, '')) || 0;
                          } else {
                            baseCena = defKarnetu ? parseFloat(defKarnetu.cena) : parseFloat(extendPassTarget?.cena?.replace(/[^0-9.]/g, '') || '0');
                          }
                          let finalCena = baseCena;
                          let hasDiscount = false;
                          const activeDiscount = getEffectiveDiscount(profileClient, isContract, baseCena, extendSelectedNewPassName);
                          if (activeDiscount > 0 && !isContract && baseCena > 150 && !isMedicover) {
                            finalCena = baseCena * (1 - activeDiscount / 100);
                            hasDiscount = true;
                          }
                          return `${extendSelectedNewPassName} (${finalCena.toFixed(2)} PLN${hasDiscount ? ` - po rabacie ${activeDiscount}%` : ''}${isContract ? ' • Umowa 12M' : ''})`;
                        })()}
                      </span>
                    )}
                  </div>
                  <button 
                    type="button" 
                    onClick={() => setIsEditingNewPassType(!isEditingNewPassType)}
                    className="p-1.5 bg-white hover:bg-sky-100 text-sky-800 rounded-lg border border-sky-200 cursor-pointer"
                    title="Zmień typ karnetu"
                  >
                    ✏️
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <div className="flex-1 whitespace-nowrap">
                    <span className="font-bold text-slate-700">Cena przedłużenia (PLN): </span>
                    {isEditingNewPrice ? (
                      <input 
                        type="number"
                        step="0.01"
                        value={extendCustomPriceInput}
                        onChange={(e) => setExtendCustomPriceInput(e.target.value)}
                        placeholder="np. 119.00"
                        className="bg-white border border-sky-300 rounded-lg px-2 py-1 font-bold ml-2 text-slate-800 w-28"
                      />
                    ) : (
                      <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                        {extendCustomPriceInput ? `${parseFloat(extendCustomPriceInput).toFixed(2)} PLN (Własna stawka)` : 'Domyślna cena karnetu'}
                      </span>
                    )}
                  </div>
                  <button 
                    type="button" 
                    onClick={() => setIsEditingNewPrice(!isEditingNewPrice)}
                    className="p-1.5 bg-white hover:bg-sky-100 text-sky-800 rounded-lg border border-sky-200 cursor-pointer"
                    title="Ustaw indywidualną cenę"
                  >
                    ✏️
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <div className="flex-1 whitespace-nowrap">
                    <span className="font-bold text-slate-700">Data ważności: </span>
                    {isEditingNewDate ? (
                      <input 
                        type="date"
                        value={extendNewDate}
                        onChange={(e) => setExtendNewDate(e.target.value)}
                        className="bg-white border border-sky-300 rounded-lg px-2 py-1 font-bold ml-2 text-slate-800 cursor-pointer"
                      />
                    ) : (
                      <span className="font-mono font-bold text-slate-900 whitespace-nowrap">{extendNewDate}</span>
                    )}
                  </div>
                  <button 
                    type="button" 
                    onClick={() => setIsEditingNewDate(!isEditingNewDate)}
                    className="p-1.5 bg-white hover:bg-sky-100 text-sky-800 rounded-lg border border-sky-200 cursor-pointer"
                    title="Zmień datę"
                  >
                    ✏️
                  </button>
                </div>

              </div>

              <div className="pt-4 flex justify-between items-center gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setIsExtendPassModalOpen(false)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer uppercase whitespace-nowrap">Anuluj</button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => handleConfirmExtendPass('later')} className="bg-sky-100 hover:bg-sky-200 text-sky-800 font-bold px-4 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Dopisz do portfela</button>
                  <button type="button" onClick={() => handleConfirmExtendPass('paid')} className="bg-rose-900 hover:bg-rose-800 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer uppercase tracking-wider whitespace-nowrap">💵 Gotówka / Zapłacono</button>
                </div>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDYCJA DANYCH KONTA */}
      {isEditProfileInfoOpen && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider whitespace-nowrap">✏️ Edytuj dane konta</h3>
              <button onClick={() => setIsEditProfileInfoOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <form onSubmit={handleSaveProfileInfoSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 whitespace-nowrap">Imię *</label>
                  <input 
                    type="text" 
                    required 
                    value={profileClient.firstName || ''} 
                    onChange={(e) => setProfileClient({...profileClient, firstName: e.target.value})} 
                    className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" 
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 whitespace-nowrap">Nazwisko *</label>
                  <input 
                    type="text" 
                    required 
                    value={profileClient.lastName || ''} 
                    onChange={(e) => setProfileClient({...profileClient, lastName: e.target.value})} 
                    className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" 
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Numer telefonu</label>
                <input 
                  type="text" 
                  value={profileClient.phone || ''} 
                  onChange={(e) => setProfileClient({...profileClient, phone: e.target.value})} 
                  placeholder="np. 691118579" 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" 
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Adres email</label>
                <input 
                  type="email" 
                  value={profileClient.email || ''} 
                  onChange={(e) => setProfileClient({...profileClient, email: e.target.value})} 
                  placeholder="np. adres@email.com" 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" 
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Płeć</label>
                <select 
                  value={profileClient.gender || ''} 
                  onChange={(e) => setProfileClient({...profileClient, gender: e.target.value})} 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800 cursor-pointer"
                >
                  <option value="">-- Wybierz płeć --</option>
                  <option value="Mężczyzna">Mężczyzna</option>
                  <option value="Kobieta">Kobieta</option>
                  <option value="Inna">Inna</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Urodziny</label>
                <input 
                  type="date" 
                  value={profileClient.birthDate || ''} 
                  onChange={(e) => setProfileClient({...profileClient, birthDate: e.target.value})} 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold cursor-pointer text-slate-800" 
                />
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setIsEditProfileInfoOpen(false)} className="bg-slate-100 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Anuluj</button>
                <button type="submit" className="bg-amber-700 hover:bg-amber-800 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Zapisz zmiany</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: UZUPEŁNIJ PORTFEL */}
      {isTopUpWalletOpen && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider whitespace-nowrap">💰 Uzupełnij portfel</h3>
              <button onClick={() => setIsTopUpWalletOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <form onSubmit={handleTopUpWalletSubmit} className="space-y-4 text-xs">
              <WyborRodzajuPortfela wartosc={walletRodzaj} onZmiana={setWalletRodzaj} />
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Kwota (+/-)</label>
                <input type="number" step="0.01" required value={walletAmountInput} onChange={(e) => setWalletAmountInput(e.target.value)} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
              </div>
              <div className="space-y-1">
                <label className="font-bold text-slate-700 whitespace-nowrap">Tytuł operacji (opcjonalnie)</label>
                <input type="text" value={walletReasonInput} placeholder="np. Gotówka w recepcji" onChange={(e) => setWalletReasonInput(e.target.value)} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
              </div>
              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setIsTopUpWalletOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl cursor-pointer whitespace-nowrap">Anuluj</button>
                <button type="submit" className="bg-amber-700 hover:bg-amber-800 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Zatwierdź</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL HISTORII OPERACJI I PORTFELA */}
      {isWalletHistoryOpen && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider whitespace-nowrap">🕒 Historia operacji i portfela</h3>
              <button onClick={() => setIsWalletHistoryOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex justify-between items-center text-xs">
              <span className="font-bold text-amber-900 uppercase whitespace-nowrap">Aktualne saldo klubowicza:</span>
              {(() => {
                const wVal = getWalletNumber(profileClient.wallet);
                let wClass = 'bg-slate-100 text-slate-700 border-slate-300';
                if (wVal > 0) wClass = 'bg-emerald-100 text-emerald-800 border-emerald-300';
                else if (wVal < 0) wClass = 'bg-rose-100 text-rose-800 border-rose-300';
                return (
                  <span className={`text-base font-black px-3 py-1 rounded-lg border whitespace-nowrap ${wClass}`}>
                    {profileClient.wallet}
                  </span>
                );
              })()}
            </div>

            <div className="overflow-x-auto text-xs max-h-[60vh]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-sky-50 text-sky-900 uppercase text-[10px] tracking-wider border-b border-sky-200 sticky top-0">
                    <th className="py-2.5 px-3 whitespace-nowrap">Data operacji</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Kategoria</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Kwota transakcji</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Szczegóły</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {profileClient.transakcje && profileClient.transakcje
                    .filter((item: any) => item.typ_operacji !== 'zajecia_zapis' && item.typ_operacji !== 'zajecia_wypis')
                    .map((item: any) => (
                    <tr key={item.id} className="hover:bg-sky-50/30 transition-colors">
                      <td className="py-3 px-3 font-mono whitespace-nowrap">{new Date(item.created_at).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="py-3 px-3 font-bold uppercase text-[10px] tracking-wider text-sky-800 whitespace-nowrap">{item.typ_operacji.replace(/_/g, ' ')}</td>
                      <td className={`py-3 px-3 font-black text-sm whitespace-nowrap ${item.kwota !== null && item.kwota < 0 ? 'text-rose-600' : item.kwota !== null && item.kwota > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                        {item.kwota !== null ? `${item.kwota > 0 ? '+' : ''}${item.kwota.toFixed(2)} PLN` : '-'}
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap" title={item.opis}>{item.opis}</td>
                    </tr>
                  ))}
                  {(!profileClient.transakcje || profileClient.transakcje.filter((item: any) => item.typ_operacji !== 'zajecia_zapis' && item.typ_operacji !== 'zajecia_wypis').length === 0) && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">Brak zarejestrowanej historii operacji finansowych dla tego klienta w chmurze Supabase.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="pt-3 flex justify-end border-t border-sky-100">
              <button onClick={() => setIsWalletHistoryOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl text-xs cursor-pointer whitespace-nowrap">Zamknij</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DODAWANIA KOLEJNEGO KARNETU */}
      {isAddSecondPassModalOpen && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🎟️ Przypisz karnet z bazy</h3>
              <button onClick={() => setIsAddSecondPassModalOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div className="space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Wybierz karnet *</label>
                <select value={selectedPassToAdd} onChange={(e) => setSelectedPassToAdd(e.target.value)} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold cursor-pointer">
                  <option value="">-- Wybierz karnet --</option>
                  {dostepneKarnety.map(k => {
                    const isContract = isContractPassCheck(null, k);
                    const baseCena = parseFloat(k.cena) || 0;
                    let finalCena = baseCena;
                    let hasDiscount = false;
                    const activeDiscount = getEffectiveDiscount(profileClient, isContract, baseCena, k.nazwa);
                    
                    const isMedicover = (k.nazwa || '').toLowerCase().includes('medicover');
                    if (activeDiscount > 0 && !isContract && baseCena > 150 && !isMedicover) {
                      finalCena = baseCena * (1 - activeDiscount / 100);
                      hasDiscount = true;
                    }
                    
                    return (
                      <option key={k.id} value={k.nazwa}>
                        {k.nazwa} ({finalCena.toFixed(2)} PLN{hasDiscount ? ` - po rabacie ${activeDiscount}%` : ''} {isContract ? '• Umowa 12M' : ''})
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* OPCJE DLA UMOWY 12 MIESIĘCY */}
              {(() => {
                const targetDef = dostepneKarnety.find(k => k.nazwa === selectedPassToAdd);
                const isContract = isContractPassCheck(null, targetDef);
                if (!isContract) return null;

                return (
                  <div className="bg-amber-50 p-3.5 rounded-xl border border-amber-200 space-y-3">
                    <div className="font-black text-amber-950 uppercase tracking-wider text-[10px]">
                      Konfiguracja umowy 12M:
                    </div>
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block text-[10px]">Indywidualna kwota raty (PLN / m-c)</label>
                      <input 
                        type="number"
                        step="0.01"
                        placeholder={targetDef ? targetDef.cena : "np. 119.00"}
                        value={newPassCustomPrice}
                        onChange={(e) => setNewPassCustomPrice(e.target.value)}
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700 block text-[10px]">Bieżąca rata</label>
                        <input 
                          type="text" 
                          placeholder="np. 4 / 12"
                          value={newPassCustomRata} 
                          onChange={(e) => setNewPassCustomRata(e.target.value)} 
                          className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800" 
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700 block text-[10px]">Dni zawieszenia</label>
                        <input 
                          type="number" 
                          min="0" 
                          max="30" 
                          placeholder="30"
                          value={newPassCustomSuspensionDays} 
                          onChange={(e) => setNewPassCustomSuspensionDays(e.target.value)} 
                          className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800" 
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="pt-4 flex justify-between gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setIsAddSecondPassModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => handleAddSecondPass('later')} className="bg-sky-100 hover:bg-sky-200 text-sky-800 font-bold px-4 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Dopisz do rachunku</button>
                  <button type="button" onClick={() => handleAddSecondPass('paid')} className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Zapłacono</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* OKNO EDYCJI KARNETU */}
      {editingPassModal && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">✏️ Edytuj karnet</h3>
              <button onClick={() => setEditingPassModal(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Wybierz nowy karnet z bazy</label>
                <select 
                  value={editingPassModal.nazwa || ''} 
                  onChange={(e) => {
                    const wybranyNazwa = e.target.value;
                    const def = dostepneKarnety.find(k => k.nazwa === wybranyNazwa);
                    const isContract = isContractPassCheck(null, def);
                    const baseCena = def ? parseFloat(def.cena) : 0;
                    const actRab = getEffectiveDiscount(profileClient, isContract, baseCena, wybranyNazwa);
                    const isMedicover = (wybranyNazwa || '').toLowerCase().includes('medicover');
                    const finalCena = (actRab > 0 && !isContract && baseCena > 150 && !isMedicover) ? baseCena * (1 - actRab / 100) : baseCena;
                    
                    setEditingPassModal({
                      ...editingPassModal, 
                      nazwa: wybranyNazwa,
                      isContract12M: isContract,
                      rata: isContract ? (editingPassModal.rata || '0 / 12') : '1 / 1',
                      contractSuspensionDaysLeft: isContract ? (editingPassModal.contractSuspensionDaysLeft ?? 30) : undefined,
                      cena: def ? `${finalCena.toFixed(2)} PLN` : editingPassModal.cena
                    });
                  }} 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold cursor-pointer text-slate-800"
                >
                  <option value="">-- Wybierz karnet z bazy --</option>
                  {dostepneKarnety.map(k => {
                    const isContract = isContractPassCheck(null, k);
                    const baseCena = parseFloat(k.cena) || 0;
                    let finalCena = baseCena;
                    let hasDiscount = false;
                    const activeDiscount = getEffectiveDiscount(profileClient, isContract, baseCena, k.nazwa);
                    const isMedicover = (k.nazwa || '').toLowerCase().includes('medicover');
                    if (activeDiscount > 0 && !isContract && baseCena > 150 && !isMedicover) {
                      finalCena = baseCena * (1 - activeDiscount / 100);
                      hasDiscount = true;
                    }
                    return (
                      <option key={k.id} value={k.nazwa}>
                        {k.nazwa} ({finalCena.toFixed(2)} PLN{hasDiscount ? ` - po rabacie ${activeDiscount}%` : ''} {isContract ? '• Umowa 12M' : ''})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Indywidualna cena karnetu / raty (PLN) *</label>
                <input 
                  type="text" 
                  value={editingPassModal.cena || ''} 
                  onChange={(e) => setEditingPassModal({...editingPassModal, cena: e.target.value})} 
                  placeholder="np. 119.00 PLN"
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" 
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Ważny do</label>
                <input 
                  type="date" 
                  value={editingPassModal.waznyDo || ''} 
                  onChange={(e) => setEditingPassModal({...editingPassModal, waznyDo: e.target.value})} 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold cursor-pointer text-slate-800" 
                />
              </div>

              {editingPassModal.isContract12M ? (
                <div className="bg-amber-50 p-3.5 rounded-xl border border-amber-200 space-y-3">
                  <div className="font-black text-amber-900 uppercase tracking-wider text-[10px]">
                    Parametry Umowy 12M:
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block text-[10px]">Bieżąca rata (np. 4 / 12)</label>
                      <input 
                        type="text" 
                        value={editingPassModal.rata || ''} 
                        onChange={(e) => setEditingPassModal({...editingPassModal, rata: e.target.value})} 
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800" 
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block text-[10px]">Pozostało zawieszenia (dni)</label>
                      <input 
                        type="number" 
                        min="0" 
                        max="30" 
                        value={editingPassModal.contractSuspensionDaysLeft ?? 30} 
                        onChange={(e) => setEditingPassModal({...editingPassModal, contractSuspensionDaysLeft: parseInt(e.target.value, 10) || 0})} 
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800" 
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Pozostało wejść (dla karnetów ilościowych)</label>
                  <input 
                    type="number" 
                    value={editingPassModal.pozostaloWejsc ?? ''} 
                    onChange={(e) => setEditingPassModal({...editingPassModal, pozostaloWejsc: e.target.value === '' ? null : parseInt(e.target.value, 10)})} 
                    className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" 
                  />
                </div>
              )}
            </div>

            <div className="pt-4 flex justify-between items-center border-t border-sky-100">
              <button 
                onClick={() => handleConfirmDeletePass(editingPassModal.id)} 
                className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-black px-4 py-2.5 rounded-xl border border-rose-200 cursor-pointer"
              >
                🗑️ Usuń karnet
              </button>

              <div className="flex gap-2">
                <button onClick={() => setEditingPassModal(null)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <button 
                  onClick={handleSavePassEditSubmit} 
                  className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer"
                >
                  Zapisz
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* MODAL ZARZĄDZANIA STATUSEM KARNETU */}
      {isSuspendModalOpen && profileClient && suspendPassTarget && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-6 border border-sky-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">⚙️ Status karnetu: {suspendPassTarget.nazwa}</h3>
              <button onClick={() => setIsSuspendModalOpen(false)} className="text-slate-400 font-bold text-lg hover:text-slate-700 cursor-pointer">✕</button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              
              <div className="space-y-4 border border-amber-200 bg-amber-50/50 p-5 rounded-2xl flex flex-col justify-between">
                <div>
                  <h4 className="font-black text-amber-900 text-xs uppercase flex items-center gap-2"><span>⏸️</span> Zawieś karnet</h4>
                  <p className="text-[10px] text-amber-800 leading-tight mt-1">
                    Zawieszenie automatycznie wydłuża termin ważności karnetu o liczbę zawieszonych dni i aktualizuje wykorzystanie.
                  </p>
                </div>
                
                {Boolean(suspendPassTarget.zawieszonyOd && (!suspendPassTarget.zawieszonyDo || suspendPassTarget.zawieszonyDo >= todayStr)) ? (
                  <div className="space-y-3 text-xs mt-4">
                    <div className="flex bg-white rounded-lg border border-amber-200 overflow-hidden font-bold">
                      <div className="flex-1 py-1.5 text-center bg-amber-200 text-amber-900">Karnet zawieszony</div>
                    </div>
                    <div className="space-y-1">
                      <label className="font-bold text-amber-900">Zawieszony w okresie</label>
                      <div className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold font-mono">{suspendPassTarget.zawieszonyOd} do {suspendPassTarget.zawieszonyDo || 'Planowane'}</div>
                    </div>
                    <button type="button" onClick={() => { handleOdwiesKarnet(suspendPassTarget); }} className="w-full bg-amber-600 hover:bg-amber-700 text-white font-black py-2.5 rounded-xl transition-colors shadow-sm cursor-pointer">Odwieś karnet</button>
                  </div>
                ) : (
                  <form onSubmit={handleConfirmSuspendPass} className="space-y-3 text-xs mt-4">
                    <div className="flex bg-white rounded-lg border border-amber-200 overflow-hidden font-bold">
                      <button type="button" onClick={() => setSuspendMode('days')} className={`flex-1 py-1.5 cursor-pointer transition-colors ${suspendMode === 'days' ? 'bg-amber-200 text-amber-900' : 'text-amber-700 hover:bg-amber-50'}`}>Liczba dni</button>
                      <button type="button" onClick={() => setSuspendMode('dates')} className={`flex-1 py-1.5 border-l border-amber-200 cursor-pointer transition-colors ${suspendMode === 'dates' ? 'bg-amber-200 text-amber-900' : 'text-amber-700 hover:bg-amber-50'}`}>Od-Do</button>
                    </div>

                    {suspendMode === 'days' ? (
                      <div className="space-y-1">
                        <label className="font-bold text-amber-900">Liczba dni zawieszenia</label>
                        <input type="number" min="1" required value={suspendPassDays} onChange={(e) => setSuspendPassDays(e.target.value)} className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold" />
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1">
                          <label className="font-bold text-amber-900">Zawieś od</label>
                          <input type="date" required value={suspendStartDate} onChange={(e) => setSuspendStartDate(e.target.value)} className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold cursor-pointer" />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-amber-900">Zawieś do (planowo)</label>
                          <input type="date" required value={suspendEndDate} onChange={(e) => setSuspendEndDate(e.target.value)} className="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold cursor-pointer" />
                        </div>
                      </>
                    )}
                    
                    <button type="submit" className="w-full bg-amber-600 hover:bg-amber-700 text-white font-black py-2.5 rounded-xl transition-colors shadow-sm cursor-pointer">Zatwierdź zawieszenie</button>
                  </form>
                )}
              </div>

              <div className="space-y-4 border border-rose-200 bg-rose-50/50 p-5 rounded-2xl flex flex-col justify-between">
                <div>
                  <h4 className="font-black text-rose-900 text-xs uppercase flex items-center gap-2"><span>🔒</span> Zablokuj karnet</h4>
                  <p className="text-[10px] text-rose-800 leading-tight mt-1">
                    Blokuje wejście do klubu i wypisuje z nadchodzących zajęć. <strong>NIE przedłuża</strong> ważności karnetu.
                  </p>
                </div>
                
                <form onSubmit={handleConfirmBlockPass} className="space-y-3 text-xs mt-4">
                  <div className="flex bg-white rounded-lg border border-rose-200 overflow-hidden font-bold">
                    <button type="button" onClick={() => setBlockMode('days')} className={`flex-1 py-1.5 cursor-pointer transition-colors ${blockMode === 'days' ? 'bg-rose-200 text-rose-900' : 'text-rose-600 hover:bg-rose-50'}`}>Liczba dni</button>
                    <button type="button" onClick={() => setBlockMode('dates')} className={`flex-1 py-1.5 border-l border-rose-200 cursor-pointer transition-colors ${blockMode === 'dates' ? 'bg-rose-200 text-rose-900' : 'text-rose-600 hover:bg-rose-50'}`}>Od-Do</button>
                  </div>

                  {blockMode === 'days' ? (
                    <div className="space-y-1">
                      <label className="font-bold text-rose-900">Liczba dni blokady</label>
                      <input type="number" min="1" required value={blockPassDays} onChange={(e) => setBlockPassDays(e.target.value)} className="w-full bg-white border border-rose-200 rounded-xl px-3 py-2 font-bold" />
                    </div>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <label className="font-bold text-rose-900">Zablokowany od</label>
                        <input type="date" required value={blockPassStartDate} onChange={(e) => setBlockPassStartDate(e.target.value)} className="w-full bg-white border border-rose-200 rounded-xl px-3 py-2 font-bold cursor-pointer" />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-rose-900">Zablokowany do</label>
                        <input type="date" required value={blockPassEndDate} onChange={(e) => setBlockPassEndDate(e.target.value)} className="w-full bg-white border border-rose-200 rounded-xl px-3 py-2 font-bold cursor-pointer" />
                      </div>
                    </>
                  )}
                  
                  <button type="submit" className="w-full bg-rose-600 hover:bg-rose-700 text-white font-black py-2.5 rounded-xl transition-colors shadow-sm cursor-pointer">Nałóż blokadę</button>
                </form>

                {suspendPassTarget.blokadaDo && suspendPassTarget.blokadaDo >= todayStr && (
                   <button type="button" onClick={() => handleCancelBlock(suspendPassTarget)} className="w-full bg-white border border-rose-300 text-rose-700 font-bold py-2 rounded-xl hover:bg-rose-100 transition-colors cursor-pointer mt-3">Odwołaj aktywną blokadę</button>
                )}
              </div>

            </div>
          </div>
        </div>
      )}

      {/* MODAL HISTORII ZAWIESZEŃ */}
      {isSuspendHistoryModalOpen && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">📜 Historia zawieszeń</h3>
              <button onClick={() => setIsSuspendHistoryModalOpen(false)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            
            <div className="space-y-4 max-h-64 overflow-y-auto pr-2">
              {(profileClient.karnetyKlubowicza || []).map((karnet: any) => (
                <div key={karnet.id} className="bg-sky-50/50 border border-sky-100 p-3 rounded-xl text-xs">
                  <div className="font-bold text-sky-900 mb-2">Karnet: {karnet.nazwa} {isContractPassCheck(karnet) ? '(Umowa 12M)' : ''}</div>
                  {karnet.historiaZawieszen && karnet.historiaZawieszen.length > 0 ? (
                    <div className="space-y-2">
                      {karnet.historiaZawieszen.map((hz: any) => (
                        <div key={hz.id} className="flex justify-between bg-white border border-sky-200 p-2 rounded-lg">
                          <span className="font-mono text-slate-600">{hz.od} do {hz.do}</span>
                          <span className="font-bold text-slate-800">{hz.dni} dni</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-400 italic">Brak zawieszeń dla tego karnetu.</div>
                  )}
                </div>
              ))}
            </div>

            <div className="pt-3 flex justify-end border-t border-sky-100">
              <button onClick={() => setIsSuspendHistoryModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl text-xs cursor-pointer">Zamknij</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL EDYCJI KLIENTA */}
      {editingClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider whitespace-nowrap">✏️ Edytuj dane</h3>
              <button onClick={() => setEditingClient(null)} className="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1"><label className="font-bold text-slate-700 whitespace-nowrap">Imię *</label><input type="text" required value={editingClient.firstName || ''} onChange={(e) => setEditingClient({...editingClient, firstName: e.target.value})} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 font-bold" /></div>
                <div className="space-y-1"><label className="font-bold text-slate-700 whitespace-nowrap">Nazwisko *</label><input type="text" required value={editingClient.lastName || ''} onChange={(e) => setEditingClient({...editingClient, lastName: e.target.value})} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 font-bold" /></div>
              </div>
              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setEditingClient(null)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Anuluj</button>
                <button type="submit" className="bg-amber-700 hover:bg-amber-800 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">Zaktualizuj</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DODAWANIA NOWEGO KLIENTA */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 border border-sky-200">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider whitespace-nowrap">👤 Dodaj nowego klubowicza</h3>
              <button onClick={() => setIsAddModalOpen(false)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer transition-colors">✕</button>
            </div>
            <form onSubmit={handleAddClientSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 whitespace-nowrap">Imię *</label>
                  <input required type="text" value={newClient.firstName} onChange={(e) => setNewClient({...newClient, firstName: e.target.value})} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 whitespace-nowrap">Nazwisko *</label>
                  <input required type="text" value={newClient.lastName} onChange={(e) => setNewClient({...newClient, lastName: e.target.value})} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-bold text-slate-700 whitespace-nowrap">Telefon</label>
                <input type="text" value={newClient.phone} onChange={(e) => setNewClient({...newClient, phone: e.target.value})} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
              </div>
              <div className="space-y-1">
                <label className="font-bold text-slate-700 whitespace-nowrap">Email</label>
                <input type="email" value={newClient.email} onChange={(e) => setNewClient({...newClient, email: e.target.value})} className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800" />
              </div>
              
              <div className="space-y-1 pt-2">
                <label className="font-bold text-slate-700 block whitespace-nowrap">Wybierz karnet początkowy (opcjonalnie)</label>
                <select 
                  value={newClient.selectedPass} 
                  onChange={(e) => {
                    const passName = e.target.value;
                    const def = dostepneKarnety.find(k => k.nazwa === passName);
                    const isContract = isContractPassCheck(null, def);
                    setNewClient({
                      ...newClient, 
                      selectedPass: passName,
                      isContractMigration: isContract,
                      customContractPrice: def ? def.cena : ''
                    });
                  }} 
                  className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 font-bold text-slate-800 cursor-pointer focus:outline-none focus:border-sky-500"
                >
                  <option value="">-- Brak przypisanego karnetu --</option>
                  {dostepneKarnety.map(k => {
                    const isContract = isContractPassCheck(null, k);
                    return (
                      <option key={k.id} value={k.nazwa}>{k.nazwa} ({k.cena} PLN){isContract ? ' • Umowa 12M' : ''}</option>
                    );
                  })}
                </select>
              </div>

              {newClient.isContractMigration && (
                <div className="bg-amber-50 p-3.5 rounded-xl border border-amber-200 space-y-3">
                  <div className="font-black text-amber-900 uppercase tracking-wider text-[10px]">
                    Parametry umowy 12M (indywidualna oferta):
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block text-[10px]">Indywidualna kwota raty (PLN / m-c)</label>
                    <input 
                      type="number"
                      step="0.01"
                      placeholder={dostepneKarnety.find(k => k.nazwa === newClient.selectedPass)?.cena || "np. 119.00"}
                      value={newClient.customContractPrice}
                      onChange={(e) => setNewClient({...newClient, customContractPrice: e.target.value})}
                      className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block text-[10px]">Numer raty (np. 4 / 12)</label>
                      <input 
                        type="text" 
                        placeholder="np. 4 / 12"
                        value={newClient.customRata} 
                        onChange={(e) => setNewClient({...newClient, customRata: e.target.value})} 
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800" 
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block text-[10px]">Pozostałe dni zawieszenia</label>
                      <input 
                        type="number" 
                        min="0" 
                        max="30" 
                        placeholder="30"
                        value={newClient.customSuspensionDays} 
                        onChange={(e) => setNewClient({...newClient, customSuspensionDays: e.target.value})} 
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800" 
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                <button type="button" onClick={() => setIsAddModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer transition-colors whitespace-nowrap">Anuluj</button>
                <button type="submit" className="bg-amber-600 hover:bg-amber-700 text-white font-black px-6 py-2.5 rounded-xl cursor-pointer transition-colors whitespace-nowrap">Zapisz do bazy</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDYCJA RABATU NA OBÓZ / WYDARZENIE */}
      {isEditingCampDiscount && profileClient && (
        <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-purple-200">
            <div className="flex items-center justify-between border-b border-purple-100 pb-3">
              <h3 className="font-black text-sm text-purple-950 uppercase tracking-wider flex items-center gap-2">
                <span>🏕️</span> Rabat na obóz / wydarzenia
              </h3>
              <button onClick={() => setIsEditingCampDiscount(false)} className="text-slate-400 font-bold cursor-pointer hover:text-slate-700">✕</button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Typ rabatu *</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCampDiscountTypeInput('jednorazowy')}
                    className={`py-2 px-3 rounded-xl font-bold border transition-all cursor-pointer text-center ${
                      campDiscountTypeInput === 'jednorazowy'
                        ? 'bg-purple-100 border-purple-400 text-purple-950 shadow-xs'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Jednorazowy
                  </button>
                  <button
                    type="button"
                    onClick={() => setCampDiscountTypeInput('staly')}
                    className={`py-2 px-3 rounded-xl font-bold border transition-all cursor-pointer text-center ${
                      campDiscountTypeInput === 'staly'
                        ? 'bg-purple-100 border-purple-400 text-purple-950 shadow-xs'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Stały
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 items-end">
                <div className="col-span-2 space-y-1">
                  <label className="font-bold text-slate-700 block">Wartość rabatu *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={campDiscountAmountInput}
                    onChange={(e) => setCampDiscountAmountInput(e.target.value)}
                    placeholder="np. 100 lub 10"
                    className="w-full bg-slate-50 border border-purple-200 rounded-xl px-3 py-2 font-bold text-slate-800 focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Jednostka</label>
                  <select
                    value={campDiscountUnitInput}
                    onChange={(e) => setCampDiscountUnitInput(e.target.value as 'PLN' | '%')}
                    className="w-full bg-slate-50 border border-purple-200 rounded-xl px-3 py-2 font-bold text-slate-800 cursor-pointer focus:outline-none focus:border-purple-500"
                  >
                    <option value="PLN">PLN</option>
                    <option value="%">%</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Data ważności rabatu (opcjonalnie)</label>
                <input
                  type="date"
                  value={campDiscountExpirationInput}
                  onChange={(e) => setCampDiscountExpirationInput(e.target.value)}
                  className="w-full bg-slate-50 border border-purple-200 rounded-xl px-3 py-2 font-bold text-slate-800 cursor-pointer focus:outline-none focus:border-purple-500"
                />
                <span className="text-[10px] text-slate-400">Pozostaw puste, jeżeli rabat ma być bezterminowy.</span>
              </div>

              <div className="pt-3 flex justify-between items-center gap-2 border-t border-purple-100">
                {profileClient.camp_discount_amount && profileClient.camp_discount_amount > 0 ? (
                  <button
                    type="button"
                    onClick={handleRemoveCampDiscount}
                    className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold px-3 py-2 rounded-xl transition-colors cursor-pointer"
                  >
                    🗑️ Usuń rabat
                  </button>
                ) : (
                  <div></div>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditingCampDiscount(false)}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl transition-colors cursor-pointer"
                  >
                    Anuluj
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCampDiscount}
                    className="bg-purple-700 hover:bg-purple-800 text-white font-black px-5 py-2 rounded-xl transition-colors cursor-pointer shadow-sm uppercase tracking-wider"
                  >
                    Zapisz rabat
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
