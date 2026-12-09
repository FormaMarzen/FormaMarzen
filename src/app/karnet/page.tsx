"use client";

import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../raporty/klienci/supabase';
import { authFetch } from '@/lib/authFetch';
import { pobierzListeKlientow } from '@/lib/klienciLista';
import { kupKarnetPrzezBaze, przedluzKarnetPrzezBaze } from '@/lib/karnetKup';
import { zawiesKarnetPrzezBaze, odwiesKarnetPrzezBaze } from '@/lib/karnetZawieszenie';
import { kwotaPortfelaTekst } from '@/lib/portfelZakup';
import { napisStanuKarnetu, zawieszenieZaplanowane } from '@/lib/karnetStan';
import { czyMedicover, medicoverPrzedluzenie } from '@/lib/medicover';
import { dataZajecZKlucza } from '@/lib/dataZajec';
import UmowyKlienta from '@/components/UmowyKlienta';
import PrzedluzenieUmowy from '@/components/PrzedluzenieUmowy';
import WypowiedzenieUmowy from '@/components/WypowiedzenieUmowy';
import { umowaWypowiedziana } from '@/lib/wypowiedzenieUmowy';
import { krokPrzedluzenia } from '@/lib/przedluzenieUmowy';
import UmowaPodpis from '@/components/UmowaPodpis';
import { dataICzasPL, komunikatBledu, type Umowa } from '@/lib/umowy';
import { moznaZaplacic, podpisanaUmowaZakupu, przygotujUmoweZakupu, zaplacDo } from '@/lib/zakupUmowy';

// GLOBALNA BLOKADA (Zabezpieczenie przed podwójnym renderowaniem React Strict Mode)
let globalCreatingLock = false;
const SYSTEM_CHAT_ID = 5000;

// ROZWIĄZANIE PROBLEMU LIMITU 1000 REKORDÓW SUPABASE
const fetchAllFromSupabase = async (table: string, orderBy: string = 'id', ascending: boolean = false, maxPages: number = 15) => {
  let result: any[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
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

// POPRAWIONY KALKULATOR PRZEDŁUŻENIA DO OSTATNIEGO DNIA MIESIĄCA KALENDARZOWEGO (DLA UMÓW 12M)
const getContractEndOfMonthDate = (baseDateStr?: string): string => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let targetYear = today.getFullYear();
  let targetMonthIndex = today.getMonth();

  if (baseDateStr && baseDateStr !== '-') {
    const [y, m, d] = baseDateStr.split('-').map(Number);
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

// POMOCNIK SPRAWDZAJĄCY CZY DATA TO OSTATNI DZIEŃ MIESIĄCA KALENDARZOWEGO
const isLastDayOfMonth = (dateStr?: string | null): boolean => {
  if (!dateStr || dateStr === '-') return false;
  try {
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return false;
    const lastDayInMonth = new Date(parts[0], parts[1], 0).getDate();
    return parts[2] === lastDayInMonth;
  } catch (e) {
    return false;
  }
};

// HELPER: CZY KARNET JEST W TEJ CHWILI AKTYWNIE ZAWIESZONY (DATA DZISIEJSZA MIEŚCI SIĘ W OKRESIE ZAWIESZENIA)
const isPassCurrentlySuspended = (k: any, checkDateStr?: string): boolean => {
  if (!k || !k.zawieszonyOd) return false;
  const d = checkDateStr || new Date().toISOString().split('T')[0];
  if (k.zawieszonyOd > d) return false;
  if (k.zawieszonyDo && k.zawieszonyDo < d) return false;
  return true;
};

// UNIWERSALNY, ODPORNY PARSER DATY Z CLASS_KEY
const parseDateFromClassKey = (classKey: string, utworzono?: string | null): Date => {
  // rok jak w bazie: najbliżej dnia zapisu (bez niego – dzisiejszego), np. zapis z grudnia na „02/01” to styczeń następnego roku
  return dataZajecZKlucza(classKey, utworzono) || new Date();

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
  } else if (limit.includes('dni') || limit.includes('dzień') || limit.includes('d')) {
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

// POMOCNICZA FUNKCJA DO PEWNEGO ODCZYTU RABATU CIĄGŁOŚCI OD ADMINA
const extractClientContinuityDiscount = (client: any): number | null => {
  if (!client) return null;
  if (client.hasLostContinuity === true || client.hasLostContinuity === 'true' || client.has_lost_continuity === true) return 0;
  
  if (client.rabat !== undefined && client.rabat !== null && client.rabat !== '') {
    const val = parseFloat(String(client.rabat).replace(/[^0-9.-]/g, ''));
    if (!isNaN(val)) return val;
  }

  const candidateKeys = [
    'rabat_za_ciaglosc',
    'Rabat za ciągłość',
    'rabatZaCiaglosc',
    'rabat_ciaglosc',
    'rabat_lojalnosciowy',
    'Rabat lojalnościowy',
    'system_discount_offset',
    'systemDiscountOffset'
  ];
  
  for (const k of candidateKeys) {
    if (client[k] !== undefined && client[k] !== null && client[k] !== '') {
      const val = parseFloat(String(client[k]).replace(/[^0-9.-]/g, ''));
      if (!isNaN(val)) return val;
    }
  }
  
  for (const key of Object.keys(client)) {
    const norm = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (norm.includes('ciaglos') || norm.includes('ciaglo') || norm.includes('lojaln')) {
      if (client[key] !== undefined && client[key] !== null && client[key] !== '') {
        const val = parseFloat(String(client[key]).replace(/[^0-9.-]/g, ''));
        if (!isNaN(val)) return val;
      }
    }
  }
  return null;
};

// IDENTYFIKACJA CZY KARNET TO UMOWA (DOWOLNY MIANOWNIK NP. /12, /10)
const isContractPassCheck = (karnet: any): boolean => {
  if (!karnet) return false;
  if (karnet.isContract12M === true || karnet.isContract12M === 'true') return true;
  if (karnet.rata && typeof karnet.rata === 'string' && karnet.rata.includes('/')) {
    const trimmed = karnet.rata.trim();
    if (trimmed !== '1 / 1' && trimmed !== '1/1') return true;
  }
  const nazwa = (karnet.nazwa || karnet.pass || '').toLowerCase();
  const typ = (karnet.typKarnetu || karnet.typ_karnetu || '').toLowerCase();
  return typ.includes('umowa') || nazwa.includes('umowa') || nazwa.includes('12m') || typ.includes('12m') || typ.includes('12 miesięcy');
};

// IDENTYFIKACJA CZY KARNET JEST ILOŚCIOWY (NA ILOŚĆ WEJŚĆ)
const isQuantityPassCheck = (karnet: any): boolean => {
  if (!karnet) return false;
  if (isContractPassCheck(karnet)) return false;
  if (karnet.pozostaloWejsc !== null && karnet.pozostaloWejsc !== undefined) return true;
  const typ = (karnet.typKarnetu || karnet.typ_karnetu || '').toLowerCase();
  return typ.includes('ilość') || typ.includes('ilosc') || typ.includes('treningów') || typ.includes('wejść');
};

// DYNAMICZNY ODCZYT STANU RATY I MIANOWNIKA (NP. 8/10, 1/12) ORAZ BONUSU
// POPRAWKA: Zliczanie RZECZYWISTYCH dni z historii zawieszeń zamiast sztywnego 30 - daysLeft!
const getContractRataInfo = (karnet: any) => {
  if (!karnet || !isContractPassCheck(karnet)) {
    return {
      krokPrzedl: null,
      isContract: false,
      rataNum: 0,
      maxRata: 12,
      isBonusActive: false,
      totalSuspUsed: 0,
      suspensionDaysLeft: 30,
      canActivateBonus: false,
      isFullyPaid: false
    };
  }

  let rataNum = 0;
  let maxRata = 12;
  const rataStr = String(karnet.rata || '');
  const isBonusActive = rataStr.toLowerCase().includes('bonus') || karnet.statusTekst?.includes('Bonus z zawieszenia') || karnet.bonusActivated === true;

  if (isBonusActive) {
    rataNum = 13;
  } else {
    const match = rataStr.match(/(\d+)\s*\/\s*(\d+)/);
    if (match) {
      rataNum = parseInt(match[1], 10);
      maxRata = parseInt(match[2], 10) || 12;
    }
  }

  const daysLeft = karnet.contractSuspensionDaysLeft !== undefined ? Number(karnet.contractSuspensionDaysLeft) : 30;
  
  // WYLICZENIE RZECZYWISTYCH DNI ZAWIESZENIA Z HISTORII
  const passHist = Array.isArray(karnet.historiaZawieszen) ? karnet.historiaZawieszen : [];
  const actualDaysFromHistory = passHist.reduce((acc: number, item: any) => {
    const d = parseInt(item.dni ?? item.planowane_dni ?? 0, 10);
    return acc + (isNaN(d) ? 0 : d);
  }, 0);

  const totalSuspUsed = actualDaysFromHistory > 0 
    ? actualDaysFromHistory 
    : (karnet.totalSuspendedDaysUsed !== undefined && karnet.totalSuspendedDaysUsed !== null 
        ? Number(karnet.totalSuspendedDaysUsed) 
        : 0);

  // podpisane przedłużenie umowy (krok 3): kolejna płatność to prorata albo rata 1 / 12 nowej umowy
  const krokPrzedl = krokPrzedluzenia(karnet);
  const isMaxPaid = rataNum >= maxRata && !isBonusActive;
  const canActivateBonus = !krokPrzedl && isMaxPaid && totalSuspUsed > 0 && !isBonusActive && !karnet.bonusClaimed;
  const isFullyPaid = !krokPrzedl && ((isMaxPaid && !canActivateBonus) || isBonusActive);

  return {
    krokPrzedl,
    isContract: true,
    rataNum,
    maxRata,
    isBonusActive,
    totalSuspUsed,
    suspensionDaysLeft: daysLeft,
    canActivateBonus,
    isFullyPaid
  };
};

// LOGIKA AKTYWNOŚCI KARNETÓW
const isPassActive = (k: any) => {
  if (!k) return false;
  if (isContractPassCheck(k)) return true;
  const today = new Date().toISOString().split('T')[0];
  if (k.waznyDo && k.waznyDo < today) {
    return false;
  }
  return true;
};

// POMOCNICZE FUNKCJE GRAMATYCZNE
const formatOkresGramatyka = (ilosc: number, jednostka: string): string => {
  if (jednostka === 'Dzień') {
    return ilosc === 1 ? 'dzień' : 'dni';
  }
  if (ilosc === 1) return 'miesiąc';
  const rem10 = ilosc % 10;
  const rem100 = ilosc % 100;
  if (rem10 >= 2 && rem10 <= 4 && (rem100 < 10 || rem100 >= 20)) {
    return 'miesiące';
  }
  return 'miesięcy';
};

const parsujOkresZDlugosci = (dlugoscStr: string) => {
  if (!dlugoscStr) return { ilosc: '1', jednostka: 'Miesiąc' };
  const match = dlugoscStr.match(/(\d+)\s*(dzień|dni|miesiąc|miesiące|miesięcy|m|d)/i);
  if (match) {
    const isDay = match[2].toLowerCase().startsWith('d');
    return {
      ilosc: match[1],
      jednostka: isDay ? 'Dzień' : 'Miesiąc'
    };
  }
  return { ilosc: '1', jednostka: 'Miesiąc' };
};

// POMOCNIK OKREŚLANIA KWARTAŁU / MIESIĄCA WAKACYJNEGO
const getPeriodKey = (date: Date) => {
  const y = date.getFullYear();
  const m = date.getMonth();
  if (m === 6) return { key: `${y}_M6`, label: `Lipiec ${y}`, isVacation: true, maxCount: 1 };
  if (m === 7) return { key: `${y}_M7`, label: `Sierpień ${y}`, isVacation: true, maxCount: 1 };
  const q = Math.floor(m / 3) + 1;
  return { key: `${y}_Q${q}`, label: `Kwartał ${q} (${y})`, isVacation: false, maxCount: 2 };
};

// ROZBICIE DNI ROBOCZYCH I WEEKENDOWYCH DLA ZAWIESZEŃ
const calculateSuspensionBreakdown = (startDateStr: string, endDateStr: string) => {
  if (!startDateStr || !endDateStr) {
    return { weekdaysCount: 0, weekendDaysCount: 0, totalCalendarDays: 0 };
  }
  const start = new Date(startDateStr);
  const end = new Date(endDateStr);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);

  let weekdaysCount = 0;
  let weekendDaysCount = 0;
  const loopD = new Date(start);

  while (loopD <= end) {
    const day = loopD.getDay();
    if (day === 0 || day === 6) {
      weekendDaysCount++;
    } else {
      weekdaysCount++;
    }
    loopD.setDate(loopD.getDate() + 1);
  }

  const totalCalendarDays = weekdaysCount + weekendDaysCount;
  return { weekdaysCount, weekendDaysCount, totalCalendarDays };
};

export default function KarnetyPage() {
  const [karnety, setKarnety] = useState<any[]>([]);
  const [isMounted, setIsMounted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const isSubmittingRef = useRef(false);
  const [dostepneRodzajeZajec, setDostepneRodzajeZajec] = useState<any[]>([]);
  
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 4000);
  };

  const [currentUser, setCurrentUser] = useState<any>(null);
  const [appRole, setAppRole] = useState<'admin' | 'trener' | 'klubowicz'>('klubowicz');

  const [isSuspendModalOpen, setIsSuspendModalOpen] = useState(false);
  const [isSuspendInfoModalOpen, setIsSuspendInfoModalOpen] = useState(false);
  const [isUnsuspendModalOpen, setIsUnsuspendModalOpen] = useState(false);
  const [passToSuspendId, setPassToSuspendId] = useState<string>('');
  const [passToUnsuspendId, setPassToUnsuspendId] = useState<string>('');
  const [suspendStartDate, setSuspendStartDate] = useState('');
  const [suspendEndDate, setSuspendEndDate] = useState('');
  const [suspendError, setSuspendError] = useState('');

  const [isBuyPassModalOpen, setIsBuyPassModalOpen] = useState(false);
  // zakup umowy 12M: krok 1 – podpis online (okno), krok 2 – zapłata; podpisana i niezapłacona umowa czeka 3 dni
  const [umowaZakupuDoPodpisu, setUmowaZakupuDoPodpisu] = useState<Umowa | null>(null);
  const [umowaZakupuPodpisana, setUmowaZakupuPodpisana] = useState<Umowa | null>(null);
  const [przygotowujeUmowe, setPrzygotowujeUmowe] = useState(false);
  const [dostepneKarnety, setDostepneKarnety] = useState<any[]>([]);
  const [selectedBuyPass, setSelectedBuyPass] = useState('');
  const [activationMode, setActivationMode] = useState<'today' | 'after'>('today');

  // MODAL POTWIERDZENIA PRZENIESIENIA WEJŚĆ ZE STAREGO KARNETU ILOŚCIOWEGO
  const [isQuantityTransferModalOpen, setIsQuantityTransferModalOpen] = useState(false);
  const [pendingQuantityPassData, setPendingQuantityPassData] = useState<any>(null);

  const [useWalletFunds, setUseWalletFunds] = useState(false);

  const [isExtendModalOpen, setIsExtendModalOpen] = useState(false);
  const [passToExtend, setPassToExtend] = useState<any>(null);

  const [discountCodeInput, setDiscountCodeInput] = useState('');
  const [appliedDiscountCode, setAppliedDiscountCode] = useState<any>(null);
  const [discountCodeStatus, setDiscountCodeStatus] = useState({ type: '', message: '' });

  const todayStr = new Date().toISOString().split('T')[0];

  const tomorrowDateObj = new Date();
  tomorrowDateObj.setDate(tomorrowDateObj.getDate() + 1);
  const tomorrowStr = tomorrowDateObj.toISOString().split('T')[0];

  const resetDiscountState = () => {
    setDiscountCodeInput('');
    setAppliedDiscountCode(null);
    setDiscountCodeStatus({ type: '', message: '' });
    setUseWalletFunds(false);
  };

  // URODZINY (-20% PRZEZ 5 DNI - 1 RAZ W ROKU)
  const checkBirthdayStatus = (birthDateStr: string | null | undefined, urodzinyRabatRok?: number | null) => {
    if (!birthDateStr) return { isBirthdayWindow: false, daysLeft: 0, isToday: false, alreadyUsedThisYear: false };

    const cleanStr = String(birthDateStr).trim();
    let bMonth = -1;
    let bDay = -1;

    const delimiter = cleanStr.includes('-') ? '-' : cleanStr.includes('.') ? '.' : cleanStr.includes('/') ? '/' : null;

    if (delimiter) {
      const parts = cleanStr.split(delimiter);
      if (parts.length >= 3) {
        if (parts[0].length === 4) {
          bMonth = parseInt(parts[1], 10) - 1;
          bDay = parseInt(parts[2], 10);
        } else {
          bDay = parseInt(parts[0], 10);
          bMonth = parseInt(parts[1], 10) - 1;
        }
      }
    }

    if (bMonth < 0 || isNaN(bMonth) || isNaN(bDay)) {
      return { isBirthdayWindow: false, daysLeft: 0, isToday: false, alreadyUsedThisYear: false };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const currentYear = today.getFullYear();

    let thisYearBirthday = new Date(currentYear, bMonth, bDay);
    thisYearBirthday.setHours(0, 0, 0, 0);

    const diffTime = today.getTime() - thisYearBirthday.getTime();
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    const isWindow = diffDays >= 0 && diffDays < 5;
    const isUsed = Number(urodzinyRabatRok) === currentYear;

    if (isWindow) {
      return {
        isBirthdayWindow: true,
        daysLeft: 5 - diffDays,
        isToday: diffDays === 0,
        alreadyUsedThisYear: isUsed
      };
    }

    return { isBirthdayWindow: false, daysLeft: 0, isToday: false, alreadyUsedThisYear: isUsed };
  };

  // Życzenia urodzinowe (czat + powiadomienie) wysyła serwer w dniu urodzin od 5:00 – funkcja urodziny_wyslij w bazie.

  // POMOCNIK: WYSYŁANIE POWIADOMIENIA PUSH DO ADMINÓW
  const triggerPushNotificationToAdmin = async (title: string, message: string) => {
    try {
      await authFetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sendToAdmins: true,
          title,
          body: message,
          url: '/raporty/klienci'
        })
      });
    } catch (e) {
      console.log("Błąd wysyłki powiadomienia push:", e);
    }
  };

  // AUTOMATYCZNA WERYFIKACJA PIERWSZEGO KARNETU DLA PROGRAMU AMBASADOR
  const checkAndEvaluateAmbassadorReferral = async (klientId: number, passName: string, passPrice: number) => {
    try {
      // Polecenie zalicza baza (funkcja zalicz_polecenie, próg ceny z ustawień programu Ambasador).
      const { data: zaliczenie, error: zaliczErr } = await supabase.rpc('zalicz_polecenie', {
        p_pass_name: passName,
        p_pass_price: passPrice
      });
      if (zaliczErr?.code !== 'PGRST202') {
        const wynik = Array.isArray(zaliczenie) ? zaliczenie[0] : null;
        if (wynik?.is_qualified && wynik.referrer_id) {
          const clientName = `${currentUser?.firstName || currentUser?.Imię || 'Twój polecony znajomy'} ${currentUser?.lastName || currentUser?.Nazwisko || ''}`.trim();
          await supabase.from('czat_wiadomosci').insert([{
            nadawca_id: SYSTEM_CHAT_ID,
            nadawca_nazwa: 'Program Ambasador',
            odbiorca_id: wynik.referrer_id,
            tresc: `🎉 Świetna wiadomość! Twój polecony znajomy (${clientName}) zakupił swój pierwszy karnet: "${passName}" za ${passPrice.toFixed(2)} PLN. Polecenie zostało pomyślnie zaliczone do Twoich nagród Ambasadora!`,
            przeczytana: false,
            created_at: new Date().toISOString()
          }]);
        }
        return;
      }

      const { data: pendingRef } = await supabase
        .from('referrals')
        .select('id, referrer_id')
        .eq('referred_client_id', klientId)
        .eq('status', 'oczekuje_na_pierwszy_karnet')
        .maybeSingle();

      if (!pendingRef) return;

      let minPrice = 200;
      try {
        const { data: settingsData } = await supabase
          .from('ambassador_settings')
          .select('min_pass_price')
          .eq('id', 1)
          .maybeSingle();
        if (settingsData?.min_pass_price) {
          minPrice = Number(settingsData.min_pass_price);
        }
      } catch(e) {}

      const isQualified = passPrice >= minPrice;
      const newStatus = isQualified ? 'confirmed' : 'disqualified';

      await supabase
        .from('referrals')
        .update({
          pass_name: passName,
          pass_price: passPrice,
          is_qualified: isQualified,
          status: newStatus
        })
        .eq('id', pendingRef.id);

      if (isQualified && pendingRef.referrer_id) {
        const clientName = `${currentUser?.firstName || currentUser?.Imię || 'Twój polecony znajomy'} ${currentUser?.lastName || currentUser?.Nazwisko || ''}`.trim();
        await supabase.from('czat_wiadomosci').insert([{
          nadawca_id: SYSTEM_CHAT_ID,
          nadawca_nazwa: 'Program Ambasador',
          odbiorca_id: pendingRef.referrer_id,
          tresc: `🎉 Świetna wiadomość! Twój polecony znajomy (${clientName}) zakupił swój pierwszy karnet: "${passName}" za ${passPrice.toFixed(2)} PLN. Polecenie zostało pomyślnie zaliczone do Twoich nagród Ambasadora!`,
          przeczytana: false,
          created_at: new Date().toISOString()
        }]);
      }
    } catch (err) {
      console.error("Błąd weryfikacji polecenia ambasadora:", err);
    }
  };

  const handleApplyDiscountCode = async (e: React.MouseEvent) => {
    e.preventDefault();
    setDiscountCodeStatus({ type: 'loading', message: 'Sprawdzanie kodu...' });
    if (!discountCodeInput.trim()) {
      setDiscountCodeStatus({ type: 'error', message: 'Wpisz kod rabatowy' });
      return;
    }

    const currentPassName = isExtendModalOpen ? passToExtend?.nazwa : selectedBuyPass;

    if (!currentPassName) {
      setDiscountCodeStatus({ type: 'error', message: 'Najpierw wybierz karnet' });
      return;
    }

    // Kod sprawdza baza (funkcja sprawdz_kod_rabatowy) – klubowicz nie widzi listy wszystkich kodów.
    let { data, error } = await supabase
      .rpc('sprawdz_kod_rabatowy', { p_kod: discountCodeInput.trim() })
      .maybeSingle<any>();
    if (error?.code === 'PGRST202') {
      ({ data, error } = await supabase
        .from('kody_rabatowe')
        .select('*')
        .ilike('kod', discountCodeInput.trim())
        .maybeSingle());
    }

    if (error || !data) {
      setDiscountCodeStatus({ type: 'error', message: 'Nieprawidłowy lub nieistniejący kod' });
      return;
    }

    if (!data.aktywny) {
      setDiscountCodeStatus({ type: 'error', message: 'Ten kod jest obecnie nieaktywny' });
      return;
    }

    if (data.data_zakonczenia && new Date(data.data_zakonczenia) < new Date(new Date().setHours(0,0,0,0))) {
      setDiscountCodeStatus({ type: 'error', message: 'Ten kod rabatowy stracił już ważność' });
      return;
    }

    if (data.limit_ogolny > 0 && (data.wykorzystano_ogolnie || 0) >= data.limit_ogolny) {
      setDiscountCodeStatus({ type: 'error', message: 'Ogólny limit użyć tego kodu został wyczerpany' });
      return;
    }

    if (!data.wszystkie_karnety && Array.isArray(data.wybrane_karnety)) {
      if (!data.wybrane_karnety.includes(currentPassName)) {
        setDiscountCodeStatus({ type: 'error', message: `Ten kod rabatowy nie obejmuje karnetu: "${currentPassName}"` });
        return;
      }
    }

    if (currentUser?.id) {
      const { count, error: countErr } = await supabase
        .from('kody_rabatowe_uzycia')
        .select('*', { count: 'exact', head: true })
        .eq('kod_id', data.id)
        .eq('klient_id', currentUser.id);

      if (!countErr && typeof count === 'number') {
        const limitNaOsobe = data.limit_na_osobe || 1;
        if (count >= limitNaOsobe) {
          setDiscountCodeStatus({ 
            type: 'error', 
            message: `Wykorzystałeś już ten kod maksymalną liczbę razy (${count}/${limitNaOsobe}).` 
          });
          return;
        }
      }
    }

    setAppliedDiscountCode(data);
    setDiscountCodeStatus({ 
      type: 'success', 
      message: `Zastosowano rabat: ${data.wartosc_znizki}${data.typ_znizki === 'procentowa' ? '%' : ' PLN'}` 
    });
  };

  const calculateFinalPrice = (basePriceNum: number, userEffectiveDiscount: any, appliedCode: any) => {
    let finalPrice = basePriceNum;
    let appliedLabel = '';
    
    if (appliedCode) {
      if (appliedCode.typ_znizki === 'procentowa') {
        finalPrice = basePriceNum * (1 - appliedCode.wartosc_znizki / 100);
        appliedLabel = `(-${appliedCode.wartosc_znizki}% kod: ${appliedCode.kod})`;
      } else {
        finalPrice = basePriceNum - appliedCode.wartosc_znizki;
        appliedLabel = `(-${appliedCode.wartosc_znizki} PLN kod: ${appliedCode.kod})`;
      }
    } else if (userEffectiveDiscount && userEffectiveDiscount.percent > 0) {
      finalPrice = basePriceNum * (1 - userEffectiveDiscount.percent / 100);
      appliedLabel = userEffectiveDiscount.label;
    }

    if (finalPrice < 0) finalPrice = 0;
    return { finalPrice, appliedLabel };
  };

  const incrementCodeUsage = async (codeId: string, klientId: number, karnetId: number | null, transakcjaId: number | null) => {
    // Użycie kodu zapisuje baza (funkcja uzyj_kodu_rabatowego); stary sposób tylko gdy funkcji jeszcze nie ma.
    const { error: rpcErr } = await supabase.rpc('uzyj_kodu_rabatowego', {
      p_kod_id: codeId,
      p_klient_id: klientId,
      p_karnet_id: karnetId,
      p_transakcja_id: transakcjaId
    });
    if (rpcErr?.code !== 'PGRST202') {
      if (rpcErr) console.error('Błąd zapisu użycia kodu rabatowego:', rpcErr.message);
      return;
    }
    const { data } = await supabase.from('kody_rabatowe').select('wykorzystano_ogolnie').eq('id', codeId).single();
    if (data) {
      await supabase.from('kody_rabatowe').update({ wykorzystano_ogolnie: (data.wykorzystano_ogolnie || 0) + 1 }).eq('id', codeId);
    }
    await supabase.from('kody_rabatowe_uzycia').insert([{
      kod_id: codeId,
      klient_id: klientId,
      karnet_id: karnetId,
      transakcja_id: transakcjaId
    }]);
  };
  // KONTROLA CIĄGŁOŚCI Z WYKLUCZENIEM KARNETÓW <= 150 ZŁ I ZEROWANIEM PO PRZERWIE
  const calculateContinuityDiscount = (client: any, basePriceToCheck?: number) => {
    if (!client) return { hasContinuity: false, percent: 0, label: '0% (Brak)' };

    if (basePriceToCheck !== undefined && basePriceToCheck <= 150) {
      return { hasContinuity: false, percent: 0, label: '0% (Karnet ≤ 150 zł - brak rabatu ciągłości)' };
    }
    
    if (client.hasLostContinuity === true || client.hasLostContinuity === 'true' || client.has_lost_continuity === true) {
      return { hasContinuity: false, percent: 0, label: '0% (Ciągłość przerwana)' };
    }

    const rawKarnety = client.karnetyKlubowicza || [];
    if (rawKarnety.length === 0) return { hasContinuity: false, percent: 0, label: '0% (Pierwszy zakup)' };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayIsoDate = today.toISOString().split('T')[0];

    let isContinuous = false;
    let maxCykl = 1;

    for (const k of rawKarnety) {
      if (isContractPassCheck(k)) continue;

      const passPrice = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
      if (passPrice <= 150) continue;

      const passCycle = typeof k.cykl === 'number' ? k.cykl : 1;
      maxCykl = Math.max(maxCykl, passCycle);

      if (k.waznyDo) {
        const exp = new Date(k.waznyDo);
        exp.setHours(0, 0, 0, 0);
        const diffDays = Math.floor((today.getTime() - exp.getTime()) / (1000 * 60 * 60 * 24));
        
        if (diffDays <= 1) {
          if (isQuantityPassCheck(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && k.pozostaloWejsc <= 0) {
            if (k.zeroEntriesGraceUntil && todayIsoDate <= k.zeroEntriesGraceUntil) {
              isContinuous = true;
            } else if (diffDays <= 1) {
              isContinuous = true;
            }
          } else {
            isContinuous = true;
          }
        }
      }
    }

    if (!isContinuous) {
      return { hasContinuity: false, percent: 0, label: '0% (Brak ciągłości - zresetowano)' };
    }

    const manualVal = extractClientContinuityDiscount(client);
    if (manualVal !== null && manualVal > 0) {
      return {
        hasContinuity: true,
        percent: Math.min(25, manualVal),
        label: `${manualVal}% (Rabat ciągłościowy)`
      };
    }

    const liczbaKarnetow = maxCykl;
    let rabatProcent = 0;

    if (liczbaKarnetow === 1) {
      rabatProcent = 2;
    } else if (liczbaKarnetow === 2) {
      rabatProcent = 4;
    } else if (liczbaKarnetow >= 3) {
      rabatProcent = Math.min(25, 4 + (liczbaKarnetow - 2) * 1);
    }

    const offset = typeof client.system_discount_offset === 'number' ? client.system_discount_offset : 0;
    rabatProcent = Math.max(0, rabatProcent + offset);

    if (rabatProcent === 0) {
      return { hasContinuity: false, percent: 0, label: '0% (Wyzerowano)' };
    }

    return {
      hasContinuity: true,
      percent: rabatProcent,
      label: `${rabatProcent}% (Ciągłość: poziom ${liczbaKarnetow})`
    };
  };

  // INTELIGENTNY SYSTEM NALICZANIA RABATÓW
  const getEffectiveDiscount = (client: any, isTargetContract: boolean = false, basePriceToCheck?: number, targetPassNameToCheck?: string) => {
    if (!client) return { 
      percent: 0, 
      label: '', 
      type: 'none', 
      isBirthday: false, 
      continuityPercent: 0, 
      birthdayPercent: 0, 
      daysLeftBirthday: 0, 
      isBirthdayUsedThisYear: false, 
      ambassadorPercent: 0, 
      ambassadorTierName: '', 
      ambassadorTierId: null,
      isPassQualifiedForAmbassador: true,
      refereePercent: 0,
      refereeTierName: '',
      isPassQualifiedForReferee: true
    };
    
    const bStatus = checkBirthdayStatus(client.birthDate || client.Urodziny || client.urodziny || client['Data urodzenia'], client.urodziny_rabat_rok);
    
    const birthdayDiscountVal = (bStatus.isBirthdayWindow && !bStatus.alreadyUsedThisYear) ? 20 : 0;
    const manualDiscountVal = client.discount ? parseFloat(String(client.discount).replace(/[^0-9.]/g, '')) : 0;
    
    const continuityInfo = (!isTargetContract && (basePriceToCheck === undefined || basePriceToCheck > 150))
      ? calculateContinuityDiscount(client, basePriceToCheck) 
      : { hasContinuity: false, percent: 0, label: '' };
    const continuityDiscountVal = continuityInfo.hasContinuity ? continuityInfo.percent : 0;

    const rawAmbDiscountVal = Number(client.ambassadorDiscountPercent) || 0;
    const ambassadorTierName = client.ambassadorTierName || '';
    const tierTargetPass = (client.ambassadorTargetPass || 'all').toLowerCase().trim();
    const ambassadorTierId = client.ambassadorTierId || null;

    let ambassadorDiscountVal = 0;
    let isPassQualifiedForAmbassador = true;

    if (rawAmbDiscountVal > 0) {
      const passNameLower = (targetPassNameToCheck || '').toLowerCase().trim();

      if (tierTargetPass !== 'all' && tierTargetPass !== '') {
        if (passNameLower && !passNameLower.includes(tierTargetPass)) {
          isPassQualifiedForAmbassador = false;
          ambassadorDiscountVal = 0;
        } else {
          ambassadorDiscountVal = rawAmbDiscountVal;
        }
      } else {
        ambassadorDiscountVal = rawAmbDiscountVal;
      }
    }

    const rawRefereeDiscountVal = Number(client.refereeDiscountPercent) || 0;
    const refereeTierName = client.refereeTierName || '';
    const refereeTargetPass = (client.refereeTargetPass || 'all').toLowerCase().trim();

    const hasBoughtPaidPass = Array.isArray(client.karnetyKlubowicza) && client.karnetyKlubowicza.some((k: any) => {
      const price = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
      return price > 0;
    });

    let refereeDiscountVal = 0;
    let isPassQualifiedForReferee = true;

    if (rawRefereeDiscountVal > 0 && !hasBoughtPaidPass) {
      const passNameLower = (targetPassNameToCheck || '').toLowerCase().trim();

      if (refereeTargetPass !== 'all' && refereeTargetPass !== '') {
        if (passNameLower && !passNameLower.includes(refereeTargetPass)) {
          isPassQualifiedForReferee = false;
          refereeDiscountVal = 0;
        } else {
          refereeDiscountVal = rawRefereeDiscountVal;
        }
      } else {
        refereeDiscountVal = rawRefereeDiscountVal;
      }
    }

    let totalPercent = 0;
    let labelParts: string[] = [];

    if (birthdayDiscountVal > 0) {
      totalPercent += birthdayDiscountVal;
      labelParts.push(`20% rabat urodzinowy`);
    }

    if (manualDiscountVal > 0) {
      totalPercent += manualDiscountVal;
      labelParts.push(`${manualDiscountVal}% rabat stały`);
    } else if (continuityDiscountVal > 0 && !isTargetContract) {
      totalPercent += continuityDiscountVal;
      labelParts.push(`${continuityDiscountVal}% ciągłość`);
    }

    if (ambassadorDiscountVal > 0) {
      totalPercent += ambassadorDiscountVal;
      labelParts.push(`${ambassadorDiscountVal}% Ambasador${ambassadorTierName ? ` (${ambassadorTierName})` : ''}`);
    }

    if (refereeDiscountVal > 0) {
      totalPercent += refereeDiscountVal;
      labelParts.push(`${refereeDiscountVal}% Rabat z polecenia Ambasadora${refereeTierName ? ` (${refereeTierName})` : ''}`);
    }

    if (totalPercent > 0) {
      return {
        percent: Math.min(100, totalPercent),
        label: `(-${Math.min(100, totalPercent)}% ${labelParts.join(' + ')})`,
        type: refereeDiscountVal > 0 ? 'referee' : (ambassadorDiscountVal > 0 ? 'ambassador' : (birthdayDiscountVal > 0 ? 'birthday' : (manualDiscountVal > 0 ? 'manual' : 'system'))),
        isBirthday: birthdayDiscountVal > 0,
        continuityPercent: continuityDiscountVal,
        birthdayPercent: birthdayDiscountVal,
        daysLeftBirthday: bStatus.daysLeft,
        isBirthdayUsedThisYear: bStatus.alreadyUsedThisYear,
        ambassadorPercent: ambassadorDiscountVal,
        ambassadorTierName: ambassadorTierName,
        ambassadorTierId: ambassadorTierId,
        isPassQualifiedForAmbassador,
        refereePercent: refereeDiscountVal,
        refereeTierName: refereeTierName,
        isPassQualifiedForReferee
      };
    }

    return { 
      percent: 0, 
      label: '', 
      type: 'none', 
      isBirthday: false, 
      continuityPercent: 0, 
      birthdayPercent: 0, 
      daysLeftBirthday: bStatus.daysLeft, 
      isBirthdayUsedThisYear: bStatus.alreadyUsedThisYear, 
      ambassadorPercent: 0, 
      ambassadorTierName: '', 
      ambassadorTierId: null, 
      isPassQualifiedForAmbassador, 
      refereePercent: 0, 
      refereeTierName: '', 
      isPassQualifiedForReferee 
    };
  };

  const calculateContractProRata = (baseMonthlyPrice: number) => {
    const today = new Date();
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth();
    const totalDaysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const currentDay = today.getDate();
    const remainingDays = totalDaysInMonth - currentDay + 1;
    const proRataFirstMonth = (baseMonthlyPrice / totalDaysInMonth) * remainingDays;
    const endOfFirstMonth = new Date(currentYear, currentMonth + 1, 0);
    const endOfFirstMonthStr = `${endOfFirstMonth.getFullYear()}-${String(endOfFirstMonth.getMonth() + 1).padStart(2, '0')}-${String(endOfFirstMonth.getDate()).padStart(2, '0')}`;
    const endOfContract = new Date(currentYear, currentMonth + 13, 0);
    const endOfContractStr = `${endOfContract.getFullYear()}-${String(endOfContract.getMonth() + 1).padStart(2, '0')}-${String(endOfContract.getDate()).padStart(2, '0')}`;
    return {
      remainingDays,
      totalDaysInMonth,
      proRataFirstMonth: Math.round(proRataFirstMonth * 100) / 100,
      endOfFirstMonthStr,
      endOfContractStr
    };
  };

  // NAPRAWIONA FUNKCJA PRZEKIEROWANIA DO AUTOPAY
  const redirectToAutopay = async (amount: number, orderId: string, description: string, type: string, metadata: any) => {
    try {
      const response = await authFetch('/api/autopay/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amount,
          orderId: orderId,
          userId: currentUser.id,
          description: description,
          email: currentUser["E-mail"] || currentUser.email || '',
          type: type,
          metadata: metadata
        })
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Nie udało się zainicjalizować płatności Autopay');
      }

      const form = document.createElement('form');
      form.method = 'POST';
      form.action = data.gatewayUrl;
      form.setAttribute('accept-charset', 'UTF-8');

      Object.keys(data.payload).forEach((key) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = key;
        input.value = data.payload[key];
        form.appendChild(input);
      });

      document.body.appendChild(form);
      form.submit();

    } catch (err: any) {
      console.error("Błąd przekierowania do Autopay:", err);
      showToast(`Błąd płatności: ${err.message}`, 'error');
      isSubmittingRef.current = false;
      setIsProcessingPayment(false);
    }
  };

  // Po rejestracji z płatnym karnetem (/karnet?kup=…) – od razu okno zakupu wybranego karnetu (płatność online).
  const kupPoRejestracji = useRef(false);
  useEffect(() => {
    if (kupPoRejestracji.current || !currentUser || dostepneKarnety.length === 0) return;
    let nazwa = '';
    try { nazwa = new URLSearchParams(window.location.search).get('kup') || ''; } catch { /* brak */ }
    if (!nazwa) return;
    kupPoRejestracji.current = true;
    try { localStorage.removeItem('fm_kup_karnet'); } catch { /* brak */ }
    try { window.history.replaceState(null, '', window.location.pathname); } catch { /* brak */ }
    const def = dostepneKarnety.find(k => k.nazwa === nazwa);
    // ktoś już ma karnet (np. opłacił wcześniej) – nie podsuwamy zakupu drugi raz
    const maKarnet = Array.isArray(currentUser.karnetyKlubowicza) && currentUser.karnetyKlubowicza.length > 0;
    if (!def || maKarnet) return;
    // poza bieżącym renderem; bez sprzątania – efekt i tak nie uruchomi się drugi raz (kupPoRejestracji)
    window.setTimeout(() => {
      resetDiscountState();
      setActivationMode('today');
      setSelectedBuyPass(def.nazwa);
      setIsBuyPassModalOpen(true);
    }, 0);
  }, [currentUser, dostepneKarnety]);

  // Podpisana, jeszcze niezapłacona umowa zakupu (krok 2 z 2) – ramka „Zapłać” w zakładce Karnet.
  const idKlubowiczaDoUmowy = currentUser?.id ? Number(currentUser.id) : 0;
  useEffect(() => {
    if (!idKlubowiczaDoUmowy) return;
    let anulowano = false;
    podpisanaUmowaZakupu(supabase, idKlubowiczaDoUmowy).then(u => { if (!anulowano) setUmowaZakupuPodpisana(u); });
    return () => { anulowano = true; };
  }, [idKlubowiczaDoUmowy]);

  const loadData = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userEmail = session?.user?.email;

      const trenerzyData = await fetchAllFromSupabase('trenerzy');
      if (userEmail === 'maciejklaput@gmail.com') {
        setAppRole('admin');
      } else {
        const trenerObj = trenerzyData?.find((t: any) => t.email === userEmail);
        if (trenerObj) {
          setAppRole('trener');
        } else {
          setAppRole('klubowicz');
        }
      }

      if (userEmail) {
        const normalizedEmail = userEmail.toLowerCase().trim();
        // PRYWATNOŚĆ: o innych osobach tylko imię, nazwisko, zdjęcie
        const klienciData = (await pobierzListeKlientow(supabase)) ?? await fetchAllFromSupabase('klienci', 'id', true, 10);
        
        if (klienciData && klienciData.length > 0) {
          const todayDateOnly = new Date().toISOString().split('T')[0];
          const yesterdayDate = new Date();
          yesterdayDate.setDate(yesterdayDate.getDate() - 1);
          const yesterdayStr = yesterdayDate.toISOString().split('T')[0];

          const now = new Date();
          const todayBeginning = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          
          const allSignups = await fetchAllFromSupabase('zapisy_zajec', 'id', false, 15);

          const clientFutureBookingsMap = new Map<number, number>();
          const clientFutureBookingDatesMap = new Map<number, string[]>();

          if (allSignups && allSignups.length > 0) {
            allSignups.forEach((s: any) => {
              if (s.klient_id && s.class_key) {
                const classDate = parseDateFromClassKey(s.class_key, s.created_at);
                const classDateIso = `${classDate.getFullYear()}-${String(classDate.getMonth() + 1).padStart(2, '0')}-${String(classDate.getDate()).padStart(2, '0')}`;
                
                if (classDate >= todayBeginning) {
                  const kId = Number(s.klient_id);
                  const prevCount = clientFutureBookingsMap.get(kId) || 0;
                  clientFutureBookingsMap.set(kId, prevCount + 1);

                  const prevDates = clientFutureBookingDatesMap.get(kId) || [];
                  prevDates.push(classDateIso);
                  clientFutureBookingDatesMap.set(kId, prevDates);
                }
              }
            });
          }

          let ambassadorTiersList: any[] = [];
          try {
            const { data: aTiers } = await supabase
              .from('ambassador_tiers')
              .select('*')
              .eq('is_active', true)
              .order('required_referrals', { ascending: true });
            ambassadorTiersList = aTiers || [];
          } catch(e) {}

          const enriched = await Promise.all(klienciData.map(async (c: any) => {
            let parsedKarnety: any[] = [];
            if (Array.isArray(c.karnetyKlubowicza)) {
              parsedKarnety = c.karnetyKlubowicza;
            } else if (typeof c.karnetyKlubowicza === 'string') {
              try { parsedKarnety = JSON.parse(c.karnetyKlubowicza); } catch(e) {}
            }

            let parsedGlobalHistory = [];
            if (Array.isArray(c.historiaZawieszenGlobalna)) {
              parsedGlobalHistory = c.historiaZawieszenGlobalna;
            } else if (typeof c.historiaZawieszenGlobalna === 'string') {
              try { parsedGlobalHistory = JSON.parse(c.historiaZawieszenGlobalna); } catch(e) {}
            }

            let continuityNotice = c.continuityBreakNotice || null;
            if (typeof continuityNotice === 'string') {
              try { continuityNotice = JSON.parse(continuityNotice); } catch(e) {}
            }

            const futureBookingDates = clientFutureBookingDatesMap.get(Number(c.id)) || [];
            const hasFutureBookings = futureBookingDates.length > 0;
            const currentWalletAmount = parseFloat(String(c.Portfel ?? c.portfel ?? c.wallet ?? 0).replace(/[^0-9.-]/g, '')) || 0;
            let continuityBroken = c.hasLostContinuity === true || c.hasLostContinuity === 'true' || c.has_lost_continuity === true;

            let tempKarnety = parsedKarnety.map((k: any) => {
              if (isContractPassCheck(k)) {
                k.isContract12M = true;

                // NORMALIZACJA DLA UMÓW 12M: Ważność na bieżąco kończy się ZAWSZE z końcem opłaconego miesiąca kalendarzowego!
                const isBonusActive = k.rata?.toLowerCase().includes('bonus') || k.statusTekst?.includes('Bonus z zawieszenia') || k.bonusActivated === true;
                if (!isBonusActive) {
                  const truePaidUntil = c.umowa_oplacona_do || k.umowa_oplacona_do;
                  if (truePaidUntil && isLastDayOfMonth(truePaidUntil) && k.waznyDo !== truePaidUntil) {
                    k.waznyDo = truePaidUntil;
                  } else if (k.waznyDo && !isLastDayOfMonth(k.waznyDo)) {
                    const parts = k.waznyDo.split('-').map(Number);
                    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1])) {
                      const prevMonthLast = new Date(parts[0], parts[1] - 1, 0);
                      const fixedDate = `${prevMonthLast.getFullYear()}-${String(prevMonthLast.getMonth() + 1).padStart(2, '0')}-${String(prevMonthLast.getDate()).padStart(2, '0')}`;
                      k.waznyDo = fixedDate;
                    }
                  }
                }

                // Koniec zawieszenia po terminie: serwer (karnet_zawieszenia_zakoncz, co godzinę) – etap 3f.
              }

              // Koniec zawieszenia po terminie robi serwer (etap 3f) – bez drugiego wydłużenia ważności
              // (dni doliczono już przy zawieszeniu).

              const isExpiredDate = k.waznyDo && k.waznyDo < todayDateOnly;

              if (!isContractPassCheck(k) && isExpiredDate && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && k.pozostaloWejsc > 0 && !hasFutureBookings) {
                return {
                  ...k,
                  pozostaloWejsc: 0,
                  statusTekst: 'Karnet wygasł (wejścia wyzerowane)'
                };
              }

              // AUTO-HEAL: SYNCHRONIZACJA KARNETÓW ILOŚCIOWYCH Z PRZYSZŁYMI REZERWACJAMI
              if (!isContractPassCheck(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined && k.pozostaloWejsc <= 0) {
                const passPriceNum = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
                const isLowPrice = passPriceNum <= 150;

                if (isLowPrice) {
                  const labelWejsc = (k.poczatkoweWejsc === 1 || (k.nazwa || '').toLowerCase().includes('1 wejście') || (k.nazwa || '').toLowerCase().includes('pojedyncze'))
                    ? 'Wykorzystano wejście'
                    : 'Wykorzystano wejścia';

                  if (k.zeroEntriesGraceUntil !== null || k.statusTekst !== labelWejsc) {
                    return {
                      ...k,
                      zeroEntriesGraceUntil: null,
                      statusTekst: labelWejsc
                    };
                  }
                } else if (hasFutureBookings) {
                  const latestBooking = [...futureBookingDates].sort().reverse()[0];
                  let targetWaznyDo = k.waznyDo;
                  if (!targetWaznyDo || (latestBooking && targetWaznyDo < latestBooking)) {
                    targetWaznyDo = latestBooking;
                  }

                  const targetStatus = `Zarezerwowano wejścia (wygasa ${targetWaznyDo})`;

                  if (k.zeroEntriesGraceUntil !== null || k.waznyDo !== targetWaznyDo || k.statusTekst !== targetStatus) {
                    return {
                      ...k,
                      waznyDo: targetWaznyDo,
                      zeroEntriesGraceUntil: null,
                      statusTekst: targetStatus
                    };
                  }
                } else {
                  const tomorrowDate = new Date();
                  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
                  const tomorrowStr = tomorrowDate.toISOString().split('T')[0];
                  
                  if (!k.zeroEntriesGraceUntil || k.zeroEntriesGraceUntil !== tomorrowStr) {
                    return {
                      ...k,
                      zeroEntriesGraceUntil: tomorrowStr,
                      statusTekst: `Wykorzystano wejścia (wygasa ${tomorrowStr} | zachowaj ciągłość)`
                    };
                  }
                }
              }
              return k;
            });

            const waitingPassIndex = tempKarnety.findIndex((k: any, idx: number) => 
              idx > 0 && (k.statusTekst?.includes('Oczekujący') || (k.waznyDo && k.waznyDo >= todayDateOnly))
            );

            let primaryPass = tempKarnety[0];

            if (primaryPass && !isContractPassCheck(primaryPass)) {
              const defPrimary = dostepneKarnety.find(dk => dk.nazwa === primaryPass.nazwa);
              const isTimeBased = defPrimary?.typ_karnetu === 'Na czas' || (!isQuantityPassCheck(primaryPass) && !isContractPassCheck(primaryPass));

              const isPrimaryFinished = (primaryPass.waznyDo && primaryPass.waznyDo < todayDateOnly) || 
                                        (isTimeBased && primaryPass.pozostaloWejsc !== null && primaryPass.pozostaloWejsc <= 0);

              if (isPrimaryFinished && waitingPassIndex !== -1) {
                const nextPass = tempKarnety[waitingPassIndex];
                const defNext = dostepneKarnety.find(dk => dk.nazwa === nextPass.nazwa);
                const nextNewExpiry = getCalendarExpiryDate(todayDateOnly, defNext?.limitCzasowy || defNext?.dlugosc || nextPass.dlugosc || '1 miesiąc');

                tempKarnety = tempKarnety.filter((_, idx) => idx !== 0);
                tempKarnety[waitingPassIndex - 1] = {
                  ...nextPass,
                  waznyDo: nextNewExpiry,
                  statusTekst: `Ważny do: ${nextNewExpiry}`
                };
              }
              // Automatyczne przedłużanie karnetu z obciążeniem portfela (gdy po końcu karnetu były zapisy w grafiku)
              // zostało usunięte – właściciel zrezygnował z tej zasady (etap 3h, 05.12.2026).
            }

            if (continuityNotice && continuityNotice.expiresAt && continuityNotice.expiresAt < todayDateOnly) {
              continuityNotice = null;
            }

            const verifiedKarnety = tempKarnety.filter((k: any) => {
              if (isContractPassCheck(k)) return true;
              if (k.waznyDo && k.waznyDo < yesterdayStr) {
                if (hasFutureBookings) {
                  return true;
                }
                return false;
              }
              return true;
            });

            // ŚCISŁA WERYFIKACJA CIĄGŁOŚCI I SYNCHRONIZACJA W BAZIE SUPABASE
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            let hasValidContinuousPass = false;
            for (const k of verifiedKarnety) {
              if (isContractPassCheck(k)) {
                hasValidContinuousPass = true;
                break;
              }
              const passPrice = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
              if (passPrice <= 150) continue;
              if (k.waznyDo) {
                const exp = new Date(k.waznyDo);
                exp.setHours(0, 0, 0, 0);
                const diffDays = Math.floor((today.getTime() - exp.getTime()) / (1000 * 60 * 60 * 24));
                if (diffDays <= 1) {
                  if (isQuantityPassCheck(k) && k.pozostaloWejsc !== null && k.pozostaloWejsc <= 0) {
                    if (k.zeroEntriesGraceUntil && todayDateOnly <= k.zeroEntriesGraceUntil) {
                      hasValidContinuousPass = true;
                    } else if (diffDays <= 1) {
                      hasValidContinuousPass = true;
                    }
                  } else {
                    hasValidContinuousPass = true;
                  }
                }
              }
            }

            if (!hasValidContinuousPass && !hasFutureBookings && (verifiedKarnety.length === 0 || !isPassActive(verifiedKarnety[0]))) {
              continuityBroken = true;
            }

            // Zapis karnetów / ciągłości z przeglądarki usunięty (05.12.2026): baza zawsze go odrzucała (nieistniejąca kolumna
            // continuityBreakNotice), więc nic się nie zapisywało. Koniec karnetu, bufor i utratę ciągłości liczy serwer
            // (karnety_bufor_przelicz, co godzinę), zawieszenia – karnet_zawieszenia_zakoncz. Strona tylko wyświetla stan.

            const rawContinuity = extractClientContinuityDiscount(c);

            // LOGIKA PROGRAMU AMBASADOR: JEDNORAZOWY RABAT DLA OSIĄGNIĘTEGO PROGU
            let ambDiscountPercent = 0;
            let ambTierName = '';
            let ambTargetPass = 'all';
            let ambTierId: number | null = null;
            let qualifiedCount = 0;

            try {
              const { data: qRefs } = await supabase
                .from('referrals')
                .select('id')
                .eq('referrer_id', c.id)
                .eq('is_qualified', true);

              qualifiedCount = qRefs ? qRefs.length : 0;

              if (ambassadorTiersList.length > 0 && qualifiedCount > 0) {
                let highestMatchedTier: any = null;
                for (const t of ambassadorTiersList) {
                  if (qualifiedCount >= t.required_referrals) {
                    highestMatchedTier = t;
                  }
                }

                if (highestMatchedTier) {
                  ambTierName = highestMatchedTier.name;
                  ambTargetPass = highestMatchedTier.target_pass_name || 'all';
                  ambTierId = highestMatchedTier.id;

                  const claimedTierId = c.ambassador_claimed_tier_id ? Number(c.ambassador_claimed_tier_id) : null;
                  if (claimedTierId !== highestMatchedTier.id) {
                    ambDiscountPercent = Number(highestMatchedTier.ambassador_discount_percent) || 0;
                  } else {
                    ambDiscountPercent = 0;
                  }
                }
              }
            } catch(e) {}

            let refDiscountPercent = 0;
            let refTierName = '';
            let refTargetPass = 'all';

            if (c.referred_by && ambassadorTiersList.length > 0) {
              try {
                // Liczba zaliczonych poleceń ambasadora z bazy – polecony nie widzi cudzych poleceń.
                let referrerRefCount = 0;
                const { data: liczbaPolecen, error: liczbaErr } = await supabase
                  .rpc('liczba_polecen_ambasadora', { p_klient_id: c.referred_by });
                if (liczbaErr?.code === 'PGRST202') {
                  const { data: referrerQualifiedRefs } = await supabase
                    .from('referrals')
                    .select('id')
                    .eq('referrer_id', c.referred_by)
                    .eq('is_qualified', true);
                  referrerRefCount = referrerQualifiedRefs ? referrerQualifiedRefs.length : 0;
                } else {
                  referrerRefCount = Number(liczbaPolecen) || 0;
                }

                let matchedTier = ambassadorTiersList[0];
                for (const t of ambassadorTiersList) {
                  if (referrerRefCount >= t.required_referrals) {
                    matchedTier = t;
                  }
                }

                if (matchedTier) {
                  refDiscountPercent = Number(matchedTier.referee_discount_percent) || 0;
                  refTierName = matchedTier.name || '';
                  refTargetPass = matchedTier.target_pass_name || 'all';
                }
              } catch (e) {
                console.error('Błąd pobierania rabatu powitalnego dla osoby z polecenia:', e);
              }
            }

            let displayWallet = `${currentWalletAmount.toFixed(2)} PLN`;

            return {
              ...c,
              id: c.id,
              firstName: c.Imię || '',
              lastName: c.Nazwisko || '',
              email: c['E-mail'] || c.email || '',
              discount: c.discount || '',
              birthDate: c.Urodziny || c.urodziny || c['Data urodzenia'] || c.Data_urodzenia || c.data_urodzenia || null,
              urodziny_rabat_rok: c.urodziny_rabat_rok || null,
              ostatnie_zyczenia_rok: c.ostatnie_zyczenia_rok || null,
              hasLostContinuity: continuityBroken,
              has_lost_continuity: continuityBroken,
              continuityBreakNotice: continuityNotice,
              rabat: continuityBroken ? 0 : c.rabat,
              rabat_za_ciaglosc: continuityBroken ? '0%' : (rawContinuity !== null ? `${rawContinuity}%` : null),
              'Rabat za ciągłość': continuityBroken ? '0%' : (rawContinuity !== null ? `${rawContinuity}%` : null),
              system_discount_offset: c.system_discount_offset || 0,
              umowa_oplacona_do: c.umowa_oplacona_do || null,
              ambassador_claimed_tier_id: c.ambassador_claimed_tier_id || null,
              karnetyKlubowicza: verifiedKarnety,
              historiaZawieszenGlobalna: parsedGlobalHistory,
              wallet: displayWallet,
              ambassadorDiscountPercent: ambDiscountPercent,
              ambassadorTierName: ambTierName,
              ambassadorTierId: ambTierId,
              ambassadorTargetPass: ambTargetPass,
              qualifiedReferralsCount: qualifiedCount,
              refereeDiscountPercent: refDiscountPercent,
              refereeTierName: refTierName,
              refereeTargetPass: refTargetPass
            };
          }));
          
          let myUser = enriched.find((c: any) => c.email.toLowerCase().trim() === normalizedEmail);
          
          if (!myUser && appRole === 'klubowicz') {
             if (globalCreatingLock) return;
             globalCreatingLock = true;
             
             const newClientId = Date.now();
             const defaultClient: any = {
               id: newClientId,
               Imię: userEmail.split('@')[0],
               Nazwisko: 'Klubowicz',
               "E-mail": userEmail,
               "Numer tel.": '-',
               Portfel: 0,
               discount: '',
               Urodziny: null,
               urodziny_rabat_rok: null,
               ostatnie_zyczenia_rok: null,
               has_lost_continuity: false,
               hasLostContinuity: false,
               continuityBreakNotice: null,
               rabat: 0,
               system_discount_offset: 0,
               umowa_oplacona_do: null,
               ambassador_claimed_tier_id: null,
               Zarejestrowany: new Date().toISOString().split('T')[0],
               karnetyKlubowicza: []
             };
             
             const { error: insertErr } = await supabase.from('klienci').insert([defaultClient]);
             if (!insertErr) {
               myUser = {
                 ...defaultClient,
                 firstName: defaultClient.Imię,
                 lastName: defaultClient.Nazwisko,
                 email: defaultClient["E-mail"],
                 discount: '',
                 birthDate: null,
                 urodziny_rabat_rok: null,
                 ostatnie_zyczenia_rok: null,
                 hasLostContinuity: false,
                 has_lost_continuity: false,
                 continuityBreakNotice: null,
                 rabat: 0,
                 rabat_za_ciaglosc: '0%',
                 'Rabat za ciągłość': '0%',
                 system_discount_offset: 0,
                 umowa_oplacona_do: null,
                 ambassador_claimed_tier_id: null,
                 historiaZawieszenGlobalna: [],
                 wallet: '0.00 PLN',
                 ambassadorDiscountPercent: 0,
                 ambassadorTierName: '',
                 ambassadorTierId: null,
                 ambassadorTargetPass: 'all',
                 qualifiedReferralsCount: 0,
                 refereeDiscountPercent: 0,
                 refereeTierName: '',
                 refereeTargetPass: 'all'
               };
             }
             globalCreatingLock = false;
          }
          
          if (myUser) {
            setCurrentUser(myUser);
          }
        }
      }

      const karnetyData = await fetchAllFromSupabase('karnety', 'id', false, 5);

      if (karnetyData && karnetyData.length > 0) {
        const parsedData = karnetyData.map((item: any) => {
          let meta: Record<string, any> = {};
          try {
            meta = JSON.parse(item.inne_ustawienia || '{}');
          } catch (e) {}

          const is12M = item.typ_karnetu === 'Umowa 12 miesięcy' || meta.isContract12M === true;
          const fallbackCzas = parsujOkresZDlugosci(item.dlugosc);

          return {
            id: item.id,
            utworzony: item.created_at ? item.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
            nazwa: item.nazwa,
            cena: item.cena_brutto ? item.cena_brutto.toString() : '0',
            typKarnetu: item.typ_karnetu,
            limitCzasowy: item.dlugosc,
            czasIlosc: meta.czasIlosc || fallbackCzas.ilosc,
            czasJednostka: meta.czasJednostka || fallbackCzas.jednostka,
            limitIlosc: meta.limitIlosc || '1',
            limitOkres: meta.limitOkres || 'Miesiąc',
            dostepDo: item.dostep_do_zajec,
            dostepnyOnline: item.sprzedaz_online !== undefined ? item.sprzedaz_online : (meta.dostepnyOnline ?? true),
            ponownyZakup: meta.ponownyZakup !== undefined ? meta.ponownyZakup : true,
            zmianaNaInny: meta.zmianaNaInny !== undefined ? meta.zmianaNaInny : true,
            kupInnyKarnet: meta.kupInnyKarnet ?? true,
            blokujPortfel: meta.blokujPortfel || false,
            portfelPrógKwota: meta.portfelPrógKwota || '0',
            wUzyciu: item.wUzyciu || 0,
            ilosc_wejsc: is12M ? null : (item.ilosc_wejsc || meta.ilosc_wejsc || null),
            isContract12M: is12M,
            ...meta 
          };
        });
        setKarnety(parsedData);
        setDostepneKarnety(parsedData);
      }

      const rodzajeData = await fetchAllFromSupabase('rodzaje_zajec', 'nazwa', true, 5);

      if (rodzajeData && rodzajeData.length > 0) {
        setDostepneRodzajeZajec(rodzajeData);
      } else {
        setDostepneRodzajeZajec([
          { id: 1, nazwa: 'Brak zajęć w bazie (Dodaj w zakładce Rodzaje zajęć)' }
        ]);
      }

    } catch (err) {
      console.error("Błąd sieci:", err);
      globalCreatingLock = false;
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    setIsMounted(true);
    loadData();

    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('status') === 'success') {
        showToast('Płatność Autopay zakończona sukcesem! Twój karnet został zaktualizowany.', 'success');
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }, []);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const [nazwa, setNazwa] = useState('');
  const [cena, setCena] = useState('');
  const [stawkaVat, setStawkaVat] = useState('8%');
  const [typKarnetu, setTypKarnetu] = useState('Na czas');
  const [czasIlosc, setCzasIlosc] = useState('1');
  const [czasJednostka, setCzasJednostka] = useState('Miesiąc');
  const [iloscTreningow, setIloscTreningow] = useState('10');
  const [dodajLimitCzasowy, setDodajLimitCzasowy] = useState(true);
  const [limitIlosc, setLimitIlosc] = useState('1');
  const [limitOkres, setLimitOkres] = useState('Miesiąc');
  const [dostepDo, setDostepDo] = useState('wszystkich zajęć');
  const [zaznaczoneZajecia, setZaznaczoneZajecia] = useState<string[]>([]);
  const [limitCzasowyZapisow, setLimitCzasowyZapisow] = useState('Domyślny (14 dni)');
  const [niestandardowyDni, setNiestandardowyDni] = useState('14');
  const [tygodniowyLimit, setTygodniowyLimit] = useState('Bez limitu');
  const [dziennyLimit, setDziennyLimit] = useState('Domyślny (Bez limitu)');
  const [niestandardowyDziennyIlosc, setNiestandardowyDziennyIlosc] = useState('1');
  const [blokujPortfel, setBlokujPortfel] = useState(false);
  const [portfelPrógKwota, setPortfelPrógKwota] = useState('0');
  const [dostepnyOnline, setDostepnyOnline] = useState(true);
  const [ponownyZakup, setPonownyZakup] = useState(true);
  const [zmianaNaInny, setZmianaNaInny] = useState(true);
  const [kupInnyKarnet, setKupInnyKarnet] = useState(true);
  const [opis, setOpis] = useState('');
  const [obrazekUrl, setObrazekUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleOpenAdd = () => {
    setEditingId(null);
    setNazwa(''); setCena(''); setStawkaVat('8%'); setTypKarnetu('Na czas'); setCzasIlosc('1'); setCzasJednostka('Miesiąc'); setIloscTreningow('10'); setDodajLimitCzasowy(true); setLimitIlosc('1'); setLimitOkres('Miesiąc'); setDostepDo('wszystkich zajęć'); setZaznaczoneZajecia([]); setLimitCzasowyZapisow('Domyślny (14 dni)'); setNiestandardowyDni('14'); setTygodniowyLimit('Bez limitu'); setDziennyLimit('Domyślny (Bez limitu)'); setNiestandardowyDziennyIlosc('1'); setBlokujPortfel(false); setPortfelPrógKwota('0'); setDostepnyOnline(true); setPonownyZakup(true); setZmianaNaInny(true); setKupInnyKarnet(true); setOpis(''); setObrazekUrl(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (item: any) => {
    setEditingId(item.id);
    setNazwa(item.nazwa || ''); 
    setCena(item.cena || ''); 
    setStawkaVat(item.stawkaVat || '8%'); 
    setTypKarnetu(item.typKarnetu || item.typ_karnetu || 'Na czas');

    const parsedCzas = parsujOkresZDlugosci(item.dlugosc || item.limitCzasowy);
    setCzasIlosc(item.czasIlosc ? String(item.czasIlosc) : parsedCzas.ilosc);
    setCzasJednostka(item.czasJednostka || parsedCzas.jednostka);

    setIloscTreningow(item.iloscTreningow || item.ilosc_wejsc || '10'); 
    setDodajLimitCzasowy(item.dodajLimitCzasowy ?? true); 
    setLimitIlosc(item.limitIlosc ? String(item.limitIlosc) : '1'); 
    setLimitOkres(item.limitOkres || 'Miesiąc'); 
    setDostepDo(item.dostepDo || item.dostep_do_zajec || 'wszystkich zajęć'); 
    setZaznaczoneZajecia(item.zaznaczoneZajecia || []); 
    setLimitCzasowyZapisow(item.limitCzasowyZapisow || 'Domyślny (14 dni)'); 
    setNiestandardowyDni(item.niestandardowyDni || '14'); 
    setTygodniowyLimit(item.tygodniowyLimit || 'Bez limitu'); 
    setDziennyLimit(item.dziennyLimit || 'Domyślny (Bez limitu)'); 
    setNiestandardowyDziennyIlosc(item.niestandardowyDziennyIlosc || '1'); 
    setBlokujPortfel(item.blokujPortfel ?? false); 
    setPortfelPrógKwota(item.portfelPrógKwota || '0'); 
    setDostepnyOnline(item.dostepnyOnline ?? true); 
    setPonownyZakup(item.ponownyZakup ?? true); 
    setZmianaNaInny(item.zmianaNaInny ?? true); 
    setKupInnyKarnet(item.kupInnyKarnet ?? true); 
    setOpis(item.opis || ''); 
    setObrazekUrl(item.obrazekUrl || null);
    setIsModalOpen(true);
  };

  const handleToggleZajecie = (nazwaZajec: string) => {
    if (zaznaczoneZajecia.includes(nazwaZajec)) {
      setZaznaczoneZajecia(zaznaczoneZajecia.filter(z => z !== nazwaZajec));
    } else {
      setZaznaczoneZajecia([...zaznaczoneZajecia, nazwaZajec]);
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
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

        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.6);
        setObrazekUrl(compressedDataUrl);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const rawKarnetyList = Array.isArray(currentUser?.karnetyKlubowicza) ? currentUser.karnetyKlubowicza : [];
  const activeKarnetyList = rawKarnetyList.filter(isPassActive);
  const karnetyList = [...activeKarnetyList].sort((a: any, b: any) => {
    const idA = Number(a.id) || 0;
    const idB = Number(b.id) || 0;
    return idA - idB;
  });

  const hasActivePasses = karnetyList.length > 0;
  
  let maxDateStr = '';
  if (hasActivePasses) {
    let maxTime = 0;
    karnetyList.forEach((k: any) => {
      if (k.waznyDo) {
        const parts = k.waznyDo.split('-');
        if (parts.length === 3) {
          const t = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2])).getTime();
          if (t > maxTime) {
            maxTime = t;
            maxDateStr = k.waznyDo;
          }
        }
      }
    });
  }

  const globalSuspensions = currentUser?.historiaZawieszenGlobalna || [];
  const allSuspensions = globalSuspensions.map((susp: any) => ({
    ...susp,
    karnetNazwa: susp.karnetNazwa || 'Karnet'
  })).sort((a: any, b: any) => new Date(b.utworzono || 0).getTime() - new Date(a.utworzono || 0).getTime());

  const dostepneKarnetyDoZakupu = dostepneKarnety.filter((defKarnetu) => {
    if (defKarnetu.dostepnyOnline === false) return false;
    // jedna umowa 12M naraz – kolejną zawiera się przez „Przedłuż umowę” / „Nowa umowa”
    if ((isContractPassCheck(defKarnetu) || defKarnetu.typ_karnetu === 'Umowa 12 miesięcy')
        && karnetyList.some((k: any) => isContractPassCheck(k))) return false;

    const alreadyOwnedThis = karnetyList.some((k: any) => k.nazwa === defKarnetu.nazwa);
    if (alreadyOwnedThis && defKarnetu.ponownyZakup === false) return false;

    if (karnetyList.length > 0) {
      const anyOwnedBlocksChange = karnetyList.some((k: any) => {
        const ownedDef = dostepneKarnety.find(dk => dk.nazwa === k.nazwa);
        return ownedDef && ownedDef.zmianaNaInny === false;
      });
      if (anyOwnedBlocksChange && !alreadyOwnedThis) return false;

      const hasOtherPass = karnetyList.some((k: any) => k.nazwa !== defKarnetu.nazwa);
      if (hasOtherPass && defKarnetu.kupInnyKarnet === false) return false;
    }

    return true;
  });

  // PRZEDŁUŻENIE KARNETU / OPŁATA RATY UMOWY (Z PEŁNĄ OBSŁUGĄ MIANOWNIKA X/Y ORAZ ZAWIESZENIA)
  const handleExtendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !passToExtend || isProcessingPayment || isSubmittingRef.current) return;

    if (isQuantityPassCheck(passToExtend)) {
      showToast('Karnety na ilość wejść nie mają opcji przedłużania. Wybierz zakup nowego karnetu, a pozostałe wejścia zostaną doliczone!', 'info');
      setIsExtendModalOpen(false);
      setSelectedBuyPass(passToExtend.nazwa);
      setIsBuyPassModalOpen(true);
      return;
    }

    isSubmittingRef.current = true;
    setIsProcessingPayment(true);

    try {
      const defKarnetu = dostepneKarnety.find(k => k.nazwa === passToExtend.nazwa);
      const isContract = isContractPassCheck(passToExtend) || isContractPassCheck(defKarnetu);
      
      let nextRataStr = '1 / 1';
      let nowaDataWygasnieciaStr = '';
      let isBonus13thPeriod = false;
      let bonusDaysAmount = 0;

      let basePriceNum = 0;
      if (isContract && passToExtend.cena) {
        basePriceNum = parseFloat(String(passToExtend.cena).replace(/[^0-9.-]/g, "")) || 0;
      } else if (defKarnetu) {
        basePriceNum = parseFloat(defKarnetu.cena) || 0;
      } else {
        basePriceNum = parseFloat((passToExtend.cena || '0').replace(/[^0-9.-]/g, "")) || 0;
      }

      if (isContract) {
        const contractInfo = getContractRataInfo(passToExtend);

        if (contractInfo.krokPrzedl) {
          // przedłużenie podpisane: prorata albo rata 1 / 12 nowej umowy (kwotę i datę sprawdza baza)
          nextRataStr = contractInfo.krokPrzedl.rata;
          nowaDataWygasnieciaStr = contractInfo.krokPrzedl.waznyDo;
          basePriceNum = contractInfo.krokPrzedl.cena;
        } else if (contractInfo.canActivateBonus) {
          isBonus13thPeriod = true;
          bonusDaysAmount = contractInfo.totalSuspUsed;
          nextRataStr = `Bonus / ${contractInfo.maxRata || 12}`;

          let baseDate = new Date();
          if (passToExtend.waznyDo) {
            const parts = passToExtend.waznyDo.split('-');
            if (parts.length === 3) {
              const exp = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
              if (exp > baseDate) baseDate = exp;
            }
          }
          baseDate.setDate(baseDate.getDate() + bonusDaysAmount);
          nowaDataWygasnieciaStr = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(2, '0')}-${String(baseDate.getDate()).padStart(2, '0')}`;
          basePriceNum = 0;
        } else {
          const maxRata = contractInfo.maxRata || 12;
          const nextRataNum = Math.min(maxRata, contractInfo.rataNum + 1);
          nextRataStr = `${nextRataNum} / ${maxRata}`;
          nowaDataWygasnieciaStr = getContractEndOfMonthDate(passToExtend.waznyDo);
        }
      } else {
        const isExpiredOrFinished = (passToExtend.waznyDo && passToExtend.waznyDo < todayStr);
        const baseDateStr = (!isExpiredOrFinished && passToExtend.waznyDo) ? passToExtend.waznyDo : todayStr;
        
        nowaDataWygasnieciaStr = getCalendarExpiryDate(baseDateStr, defKarnetu?.limitCzasowy || defKarnetu?.dlugosc || passToExtend.dlugosc || passToExtend.limitCzasowy || '1 miesiąc');
      }

      const currentCykl = typeof passToExtend.cykl === 'number' ? passToExtend.cykl : 1;
      const nextCykl = isContract ? 1 : (appliedDiscountCode ? currentCykl : currentCykl + 1);

      const effectiveDiscount = getEffectiveDiscount(currentUser, isContract, basePriceNum, passToExtend.nazwa);
      const { finalPrice: cenaPoRabacie, appliedLabel } = calculateFinalPrice(basePriceNum, effectiveDiscount, appliedDiscountCode);
      const cenaStr = `${cenaPoRabacie.toFixed(2)} PLN`;

      // surowy stan portfela może być ujemny (dług) – zakup karnetu NIE może go kasować
      const surowyPortfel = parseFloat(String(currentUser.Portfel ?? currentUser.portfel ?? currentUser.wallet ?? '0').replace(/[^0-9.-]+/g, "")) || 0;
      const currentWalletNum = Math.max(0, surowyPortfel);
      const walletDeduction = (!isBonus13thPeriod && useWalletFunds && cenaPoRabacie > 0) ? Math.min(currentWalletNum, cenaPoRabacie) : 0;
      const amountToPayAutopay = Math.max(0, cenaPoRabacie - walletDeduction);
      const nowyStanPortfela = surowyPortfel - walletDeduction;
      const nowyStanPortfelaStr = `${nowyStanPortfela.toFixed(2)} PLN`;
      const discountAmount = Math.max(0, basePriceNum - cenaPoRabacie);
      
      let updatedKarnetyList = [...karnetyList];

      updatedKarnetyList = updatedKarnetyList.map(k => {
        if (k.id === passToExtend.id) {
          const nowaHistoria = [...(k.historiaPrzedluzen || []), {
            data: todayStr,
            staraWaznosc: k.waznyDo,
            nowaWaznosc: nowaDataWygasnieciaStr,
            rata: isContract ? nextRataStr : undefined,
            cena: cenaStr,
            rabat: appliedLabel,
            portfelUzyto: walletDeduction > 0 ? `${walletDeduction.toFixed(2)} PLN` : null,
            usedCode: appliedDiscountCode ? appliedDiscountCode.kod : null
          }];
          let statusFinalTekst = `Ważny do: ${nowaDataWygasnieciaStr}`;
          if (isContract) {
            if (isBonus13thPeriod) {
              statusFinalTekst = `Umowa 12M (Bonus z zawieszenia: +${bonusDaysAmount} dni • Ważny do: ${nowaDataWygasnieciaStr})`;
            } else if (k.zawieszonyOd) {
              statusFinalTekst = `Umowa 12M (Rata ${nextRataStr}) - Zawieszony (od ${k.zawieszonyOd} do ${k.zawieszonyDo || 'odwołania'})`;
            } else {
              statusFinalTekst = `Umowa 12M (Rata ${nextRataStr} • Ważny do: ${nowaDataWygasnieciaStr})`;
            }
          }
          return {
            ...k,
            waznyDo: nowaDataWygasnieciaStr,
            cena: isBonus13thPeriod ? (k.cena || '0.00 PLN') : cenaStr,
            cykl: nextCykl,
            rata: isContract ? nextRataStr : (k.rata || '1 / 1'),
            isContract12M: isContract,
            bonusActivated: isBonus13thPeriod ? true : k.bonusActivated,
            bonusClaimed: isBonus13thPeriod ? true : k.bonusClaimed,
            totalSuspendedDaysUsed: isBonus13thPeriod ? bonusDaysAmount : k.totalSuspendedDaysUsed,
            blokadaDo: isContract ? null : k.blokadaDo,
            powodBlokady: isContract ? null : k.powodBlokady,
            historiaPrzedluzen: nowaHistoria,
            znizkaProcentowa: isContract ? '' : appliedLabel,
            statusTekst: statusFinalTekst
          };
        }
        return k;
      });

      const currentYear = new Date().getFullYear();
      let finalRabatInt = typeof currentUser.rabat === 'number' ? currentUser.rabat : (extractClientContinuityDiscount(currentUser) ?? 0);
      let finalCyklInt = currentUser.cyklCiaglosci || 1;

      if (!isContract && !appliedDiscountCode && basePriceNum > 150) {
        const currentContinuityVal = effectiveDiscount.continuityPercent || 0;
        let nextContinuityVal = currentContinuityVal;
        
        if (currentContinuityVal === 0) nextContinuityVal = 2;
        else if (currentContinuityVal === 2) nextContinuityVal = 4;
        else if (currentContinuityVal >= 4) nextContinuityVal = Math.min(25, currentContinuityVal + 1);

        finalRabatInt = nextContinuityVal;
        finalCyklInt = finalCyklInt + 1;
      }

      const ambassadorClaimedTierToPersist = (effectiveDiscount.ambassadorPercent > 0 && effectiveDiscount.ambassadorTierId)
        ? effectiveDiscount.ambassadorTierId
        : null;

      if (amountToPayAutopay > 0 && !isBonus13thPeriod) {
        const orderId = `EXT-${currentUser.id}-${Date.now()}`.substring(0, 32);
        const opisOperacji = isContract 
          ? `Rata ${nextRataStr} ${passToExtend.nazwa}`
          : `Przedluzenie ${passToExtend.nazwa}`;

        // Dane do rozliczenia w bazie (etap 3e3): baza sprawdza je przed bankiem i po płatności sama zapisuje karnet
        const przedluzonyKarnet = updatedKarnetyList.find(k => k.id === passToExtend.id) || {};
        const profilAutopay: Record<string, unknown> = { etykieta: appliedLabel || '' };
        if (!isContract && !appliedDiscountCode && basePriceNum > 150) {
          profilAutopay.rabat = finalRabatInt;
          profilAutopay.cyklCiaglosci = finalCyklInt;
        }
        if (effectiveDiscount.isBirthday && !appliedDiscountCode) profilAutopay.urodziny_rabat_rok = currentYear;
        if (ambassadorClaimedTierToPersist) profilAutopay.ambassador_claimed_tier_id = ambassadorClaimedTierToPersist;

        const passMetadata = {
          rozliczenie: {
            rodzaj: 'przedluz',
            karnetId: String(passToExtend.id),
            cena: Math.round(cenaPoRabacie * 100) / 100,
            karnet: { waznyDo: przedluzonyKarnet.waznyDo, statusTekst: przedluzonyKarnet.statusTekst, cykl: przedluzonyKarnet.cykl },
            profil: profilAutopay,
            kodId: appliedDiscountCode?.id || null,
          },
          passName: passToExtend.nazwa,
          cenaStr,
          walletDeduction,
          kwota_portfel: walletDeduction,
          kwota_autopay: amountToPayAutopay,
          defKarnetId: defKarnetu?.id || null,
          kod_rabatowy: appliedDiscountCode?.kod || null,
          kodRabatowy: appliedDiscountCode?.kod || null,
          discountCode: appliedDiscountCode?.kod || null,
          rabat_kwota: discountAmount,
          rabatKwota: discountAmount,
          discountAmount: discountAmount,
          appliedDiscountCodeId: appliedDiscountCode?.id || null,
          ambassador_claimed_tier_id: ambassadorClaimedTierToPersist,
          isContract,
          contractPassId: passToExtend.id,
          contractPassName: passToExtend.nazwa,
          currentRata: nextRataStr,
          rata: nextRataStr,
          targetPaidUntil: nowaDataWygasnieciaStr,
          umowa_oplacona_do: isContract ? nowaDataWygasnieciaStr : null
        };

        setIsExtendModalOpen(false);
        resetDiscountState();
        await redirectToAutopay(
          amountToPayAutopay, 
          orderId, 
          opisOperacji, 
          isContract ? 'contract_installment' : 'pass_extend', 
          passMetadata
        );
        return;
      }

      // ZABEZPIECZENIE ANTY-SPAM DLA PRZEDŁUŻENIA (PORTFEL / 0 PLN)
      const tenSecondsAgo = new Date(Date.now() - 10000).toISOString();
      const { data: recentExtends } = await supabase
        .from('transakcje')
        .select('id')
        .eq('klient_id', currentUser.id)
        .gte('created_at', tenSecondsAgo)
        .limit(1);

      if (recentExtends && recentExtends.length > 0) {
        showToast('Transakcja została już przetworzona.', 'info');
        setIsExtendModalOpen(false);
        resetDiscountState();
        return;
      }

      const latestExpiryDate = updatedKarnetyList.map(k => k.waznyDo).filter(Boolean).sort().reverse()[0] || nowaDataWygasnieciaStr;

      const dbPayload: any = {
        karnetyKlubowicza: updatedKarnetyList,
        Wygasa: latestExpiryDate
      };
      
      if (effectiveDiscount.isBirthday && !appliedDiscountCode) {
        dbPayload.urodziny_rabat_rok = currentYear;
      }

      if (!isContract && !appliedDiscountCode && basePriceNum > 150) {
        dbPayload.rabat = finalRabatInt;
        dbPayload.cyklCiaglosci = finalCyklInt;
        dbPayload.hasLostContinuity = false;
        dbPayload.has_lost_continuity = false;
      }

      if (ambassadorClaimedTierToPersist) {
        dbPayload.ambassador_claimed_tier_id = ambassadorClaimedTierToPersist;
      }

      if (isContract) {
        dbPayload.umowa_oplacona_do = nowaDataWygasnieciaStr;

        const isBlockedForContract = currentUser.powodBlokady?.toLowerCase().includes('umow') || currentUser.powodBlokady?.toLowerCase().includes('umowę') || currentUser.powodBlokady?.toLowerCase().includes('wpłaty');
        if (isBlockedForContract) {
          dbPayload.blokadaDo = null;
          dbPayload.powodBlokady = null;
        }
      }

      const walletValToSave = (typeof currentUser.Portfel === 'number' || (currentUser.Portfel === null && typeof currentUser.portfel === 'number'))
        ? nowyStanPortfela
        : nowyStanPortfelaStr;

      // Portfel zapisujemy tylko, gdy coś z niego pobrano (baza sama pilnuje zgodności obu pól i bonusu)
      if (walletDeduction > 0) {
        dbPayload.Portfel = walletValToSave;
        if ('portfel' in currentUser && currentUser.portfel !== undefined) {
          dbPayload.portfel = (typeof currentUser.portfel === 'number' || currentUser.portfel === null) ? nowyStanPortfela : walletValToSave;
        }
      }

      if (!isBonus13thPeriod) {
        if ('Cena' in currentUser && currentUser.Cena !== undefined) {
          dbPayload.Cena = (typeof currentUser.Cena === 'number' || currentUser.Cena === null)
            ? cenaPoRabacie
            : (typeof currentUser.Cena === 'string' && currentUser.Cena.includes('PLN') ? cenaStr : cenaPoRabacie);
        } else if ('cena' in currentUser && currentUser.cena !== undefined) {
          dbPayload.cena = (typeof currentUser.cena === 'number' || currentUser.cena === null)
            ? cenaPoRabacie
            : (typeof currentUser.cena === 'string' && currentUser.cena.includes('PLN') ? cenaStr : cenaPoRabacie);
        } else {
          dbPayload.Cena = cenaStr;
        }
      }

      // Przedłużenie / rata przez bazę (etap 3e2): baza bierze karnet z aktualnej listy, sprawdza cenę, pobiera portfel.
      // Gdy funkcji jeszcze nie ma w bazie (null) – po staremu poniżej.
      let karnetyPoZmianie = updatedKarnetyList;
      let wygasaPoZmianie = latestExpiryDate;
      let portfelPoZmianieStr = nowyStanPortfelaStr;
      const profilDoBazy: Record<string, unknown> = { etykieta: appliedLabel || '' };
      for (const pole of ['rabat', 'cyklCiaglosci', 'urodziny_rabat_rok', 'ambassador_claimed_tier_id']) {
        if (dbPayload[pole] !== undefined && dbPayload[pole] !== null) profilDoBazy[pole] = dbPayload[pole];
      }
      const wynikBazy = await przedluzKarnetPrzezBaze(supabase, {
        karnetId: passToExtend.id,
        cena: isBonus13thPeriod ? 0 : cenaPoRabacie,
        karnet: updatedKarnetyList.find(k => k.id === passToExtend.id) || {},
        profil: profilDoBazy,
        kodId: isBonus13thPeriod ? null : (appliedDiscountCode?.id || null),
      });
      if (wynikBazy && !wynikBazy.ok) {
        showToast(`Nie udało się opłacić karnetu: ${wynikBazy.powod || 'błąd'}`, 'error');
        setIsExtendModalOpen(false);
        resetDiscountState();
        loadData();
        return;
      }
      if (wynikBazy?.ok) {
        if (Array.isArray(wynikBazy.karnety)) karnetyPoZmianie = wynikBazy.karnety;
        if (wynikBazy.wygasa) wygasaPoZmianie = wynikBazy.wygasa;
        if (wynikBazy.portfel !== undefined && wynikBazy.portfel !== null) {
          portfelPoZmianieStr = kwotaPortfelaTekst(wynikBazy.portfel);
          dbPayload.Portfel = portfelPoZmianieStr;
          dbPayload.portfel = Number(wynikBazy.portfel);
        }
        const zm = wynikBazy.zmiany || {};
        for (const pole of ['rabat', 'cyklCiaglosci', 'urodziny_rabat_rok', 'ambassador_claimed_tier_id', 'umowa_oplacona_do', 'blokadaDo', 'powodBlokady']) {
          if (pole in zm) dbPayload[pole] = zm[pole]; else delete dbPayload[pole];
        }
      }

      const { error: updateError } = wynikBazy
        ? { error: null }
        : await supabase.from('klienci').update(dbPayload).eq('id', currentUser.id);

      if (updateError) {
        showToast(`Błąd bazy: ${updateError.message}`, 'error');
        return;
      }

      let createdTransactionId: number | null = wynikBazy?.transakcja_id ?? null;
      if (wynikBazy) {
        // historię i użycie kodu zapisała już baza
      } else if (cenaPoRabacie > 0) {
        const opisOperacji = isContract 
          ? `Opłacenie raty ${nextRataStr} umowy 12M: ${passToExtend.nazwa} (Portfel: -${walletDeduction.toFixed(2)} PLN)${appliedLabel ? ` ${appliedLabel}` : ''}`
          : `Przedłużenie: ${passToExtend.nazwa} (Portfel: -${walletDeduction.toFixed(2)} PLN)${appliedLabel ? ` ${appliedLabel}` : ''}`;

        const { data: transData } = await supabase.from('transakcje').insert([{
          klient_id: currentUser.id,
          typ_operacji: isContract ? 'oplata_raty_12m' : 'zakup_karnetu',
          kwota: -walletDeduction,
          opis: opisOperacji,
          kwota_autopay: 0,
          kwota_portfel: walletDeduction,
          kod_rabatowy: appliedDiscountCode?.kod || null,
          rabat_kwota: discountAmount
        }]).select('id').maybeSingle();

        if (transData?.id) createdTransactionId = transData.id;
      } else if (isBonus13thPeriod) {
        await supabase.from('transakcje').insert([{
          klient_id: currentUser.id,
          typ_operacji: 'bonus_zawieszenia_12m',
          kwota: 0,
          opis: `Aktywowano bezpłatny okres bonusowy (+${bonusDaysAmount} dni) z tytułu wykorzystanego zawieszenia dla umowy 12M: ${passToExtend.nazwa}`,
          kwota_autopay: 0,
          kwota_portfel: 0,
          kod_rabatowy: null,
          rabat_kwota: 0
        }]);
      } else {
        const { data: transData } = await supabase.from('transakcje').insert([{
          klient_id: currentUser.id,
          typ_operacji: 'zakup_karnetu',
          kwota: 0,
          opis: `Przedłużenie bezpłatnego karnetu: ${passToExtend.nazwa}${appliedLabel ? ` ${appliedLabel}` : ''}`,
          kwota_autopay: 0,
          kwota_portfel: 0,
          kod_rabatowy: appliedDiscountCode?.kod || null,
          rabat_kwota: discountAmount
        }]).select('id').maybeSingle();

        if (transData?.id) createdTransactionId = transData.id;
      }

      if (appliedDiscountCode && !wynikBazy) {
        await incrementCodeUsage(
          appliedDiscountCode.id, 
          currentUser.id, 
          defKarnetu?.id || null, 
          createdTransactionId
        );
      }
      
      await checkAndEvaluateAmbassadorReferral(currentUser.id, passToExtend.nazwa, cenaPoRabacie);

      await triggerPushNotificationToAdmin(
        'Opłata / Przedłużenie karnetu',
        `${currentUser.firstName} ${currentUser.lastName} opłacił karnet: ${passToExtend.nazwa} (${cenaStr}).`
      );

      setCurrentUser({
        ...currentUser,
        karnetyKlubowicza: karnetyPoZmianie,
        Wygasa: wygasaPoZmianie,
        urodziny_rabat_rok: dbPayload.urodziny_rabat_rok !== undefined ? dbPayload.urodziny_rabat_rok : currentUser.urodziny_rabat_rok,
        rabat: wynikBazy ? (dbPayload.rabat ?? currentUser.rabat) : finalRabatInt,
        cyklCiaglosci: wynikBazy ? (dbPayload.cyklCiaglosci ?? currentUser.cyklCiaglosci) : finalCyklInt,
        hasLostContinuity: dbPayload.hasLostContinuity !== undefined ? dbPayload.hasLostContinuity : currentUser.hasLostContinuity,
        has_lost_continuity: dbPayload.has_lost_continuity !== undefined ? dbPayload.has_lost_continuity : currentUser.has_lost_continuity,
        Portfel: dbPayload.Portfel !== undefined ? dbPayload.Portfel : currentUser.Portfel,
        portfel: dbPayload.portfel !== undefined ? dbPayload.portfel : currentUser.portfel,
        wallet: portfelPoZmianieStr,
        umowa_oplacona_do: dbPayload.umowa_oplacona_do !== undefined ? dbPayload.umowa_oplacona_do : currentUser.umowa_oplacona_do,
        ambassador_claimed_tier_id: dbPayload.ambassador_claimed_tier_id !== undefined ? dbPayload.ambassador_claimed_tier_id : currentUser.ambassador_claimed_tier_id,
        ambassadorDiscountPercent: (ambassadorClaimedTierToPersist || dbPayload.ambassador_claimed_tier_id) ? 0 : currentUser.ambassadorDiscountPercent,
        blokadaDo: dbPayload.blokadaDo !== undefined ? dbPayload.blokadaDo : currentUser.blokadaDo,
        powodBlokady: dbPayload.powodBlokady !== undefined ? dbPayload.powodBlokady : currentUser.powodBlokady
      });
      
      if (isBonus13thPeriod) {
        showToast(`Aktywowano bezpłatny okres bonusowy (+${bonusDaysAmount} dni) z tytułu zawieszenia karnetu!`, 'success');
      } else if (cenaPoRabacie === 0) {
        showToast(`Karnet "${passToExtend.nazwa}" został pomyślnie opłacony (bezpłatnie).`, 'success');
      } else {
        showToast(isContract ? `Pomyślnie opłacono ratę ${nextRataStr} ze środków portfela (${cenaStr}).` : `Karnet "${passToExtend.nazwa}" został przedłużony ze środków portfela (${cenaStr}).`, 'success');
      }
      
      setIsExtendModalOpen(false);
      resetDiscountState();
      loadData();
    } finally {
      isSubmittingRef.current = false;
      setIsProcessingPayment(false);
    }
  };

  // ZAKUP NOWEGO KARNETU Z PRZENIESIENIEM WEJŚĆ
  const handleBuyPassSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !selectedBuyPass) return;
    if (isSubmittingRef.current || isProcessingPayment || przygotowujeUmowe) return;

    // umowa 12M: najpierw podpis online (krok 1), dopiero potem zapłata (krok 2)
    const defWybranego = dostepneKarnety.find(k => k.nazwa === selectedBuyPass);
    if (isContractPassCheck(defWybranego) || defWybranego?.typ_karnetu === 'Umowa 12 miesięcy') {
      const podpisana = umowaZakupuPodpisana && umowaZakupuPodpisana.szczegoly?.nazwa_karnetu === selectedBuyPass
        ? umowaZakupuPodpisana
        : await podpisanaUmowaZakupu(supabase, Number(currentUser.id), selectedBuyPass);
      if (!podpisana) {
        setPrzygotowujeUmowe(true);
        try {
          setUmowaZakupuDoPodpisu(await przygotujUmoweZakupu(supabase, selectedBuyPass));
        } catch (err) {
          showToast(komunikatBledu(err, 'Nie udało się przygotować umowy.'), 'error');
        } finally {
          setPrzygotowujeUmowe(false);
        }
        return;
      }
      setUmowaZakupuPodpisana(podpisana);
    }

    isSubmittingRef.current = true;
    setIsProcessingPayment(true);

    try {
      const fifteenSecondsAgo = new Date(Date.now() - 15000).toISOString();
      const { data: recentPurchases } = await supabase
        .from('transakcje')
        .select('id')
        .eq('klient_id', currentUser.id)
        .ilike('opis', `%${selectedBuyPass}%`)
        .gte('created_at', fifteenSecondsAgo)
        .limit(1);

      if (recentPurchases && recentPurchases.length > 0) {
        showToast('Karnet został już aktywowany! Odświeżam widok...', 'info');
        setSelectedBuyPass('');
        setPendingQuantityPassData(null);
        setIsBuyPassModalOpen(false);
        resetDiscountState();
        await loadData();
        return;
      }

      const defKarnetu = dostepneKarnety.find(k => k.nazwa === selectedBuyPass);
      const isNewQuantityPass = isQuantityPassCheck(defKarnetu);
      
      let updatedKarnetyList = Array.isArray(currentUser.karnetyKlubowicza) 
        ? [...currentUser.karnetyKlubowicza].filter(isPassActive) 
        : [];
      
      const existingQuantityPass = updatedKarnetyList.find(k => isQuantityPassCheck(k));

      if (isNewQuantityPass && existingQuantityPass && !pendingQuantityPassData?.confirmed) {
        const leftover = Math.max(0, existingQuantityPass.pozostaloWejsc || 0);
        setPendingQuantityPassData({
          selectedBuyPass,
          leftover,
          confirmed: false
        });
        setIsQuantityTransferModalOpen(true);
        return;
      }

      const basePriceNum = defKarnetu ? parseFloat(defKarnetu.cena) : 0;
      const isContract = isContractPassCheck(defKarnetu) || defKarnetu?.typ_karnetu === 'Umowa 12 miesięcy';
      
      let calculatedFirstPayment = basePriceNum;
      let contractInfo: any = null;

      if (isContract) {
        contractInfo = calculateContractProRata(basePriceNum);
        calculatedFirstPayment = contractInfo.proRataFirstMonth;
      }
      
      const effectiveDiscount = getEffectiveDiscount(currentUser, isContract, calculatedFirstPayment, selectedBuyPass);
      const { finalPrice: cenaPoRabacie, appliedLabel } = calculateFinalPrice(calculatedFirstPayment, effectiveDiscount, appliedDiscountCode);
      const cenaStr = `${cenaPoRabacie.toFixed(2)} PLN`;

      // surowy stan portfela może być ujemny (dług) – zakup karnetu NIE może go kasować
      const surowyPortfel = parseFloat(String(currentUser.Portfel ?? currentUser.portfel ?? currentUser.wallet ?? '0').replace(/[^0-9.-]+/g, "")) || 0;
      const currentWalletNum = Math.max(0, surowyPortfel);
      const walletDeduction = (useWalletFunds && cenaPoRabacie > 0) ? Math.min(currentWalletNum, cenaPoRabacie) : 0;
      const amountToPayAutopay = Math.max(0, cenaPoRabacie - walletDeduction);
      const nowyStanPortfela = surowyPortfel - walletDeduction;
      const nowyStanPortfelaStr = `${nowyStanPortfela.toFixed(2)} PLN`;
      const discountAmount = Math.max(0, calculatedFirstPayment - cenaPoRabacie);

      const isFreeOrLowCost = calculatedFirstPayment <= 150 || basePriceNum <= 150 || cenaPoRabacie === 0 || selectedBuyPass.toLowerCase().includes('medicover');

      const limitWejscBaza = defKarnetu ? (defKarnetu.ilosc_wejsc || defKarnetu.limitWejsc || defKarnetu.wejscia || null) : null;
      let nowaDataWygasnieciaStr = '';

      let baseCykl = 1;
      const eligiblePaidPasses = updatedKarnetyList.filter(k => {
        const pPrice = parseFloat(String(k.cena || '0').replace(/[^0-9.-]/g, '')) || 0;
        return pPrice > 150 && !isContractPassCheck(k);
      });

      if (eligiblePaidPasses.length > 0) {
        baseCykl = Math.max(...eligiblePaidPasses.map(k => (typeof k.cykl === 'number' ? k.cykl : 1)));
      }

      let nextCykl = (isContract || isFreeOrLowCost) 
        ? 1 
        : (appliedDiscountCode ? baseCykl : (eligiblePaidPasses.length === 0 ? 1 : baseCykl + 1));

      let statusTekst = '';

      updatedKarnetyList = updatedKarnetyList.filter((k: any) => {
        if (isContractPassCheck(k)) return true;
        if (k.pozostaloWejsc !== null && k.pozostaloWejsc <= 0) return false;
        if (k.waznyDo && k.waznyDo < todayStr) return false;
        return true;
      });

      let leftoverTransferredCount = 0;
      if (isContract) {
        nowaDataWygasnieciaStr = contractInfo.endOfFirstMonthStr;
        statusTekst = `Umowa 12M (Rata 0/12 - wyrównanie do końca m-ca: ${contractInfo.remainingDays}/${contractInfo.totalDaysInMonth} dni)`;
        
        const nowyKarnetObj = {
          id: Date.now(),
          nazwa: selectedBuyPass,
          waznyDo: nowaDataWygasnieciaStr,
          pozostaloWejsc: null,
          poczatkoweWejsc: null,
          cena: `${basePriceNum.toFixed(2)} PLN`,
          cykl: 1,
          znizkaProcentowa: '',
          rata: '0 / 12',
          statusTekst: statusTekst,
          isContract12M: true,
          contractSuspensionDaysLeft: 30,
          totalSuspendedDaysUsed: 0,
          bonusActivated: false,
          bonusClaimed: false,
          blokadaDo: null,
          powodBlokady: null,
          zawieszonyOd: null,
          zawieszonyDo: null,
          historiaZawieszen: []
        };
        updatedKarnetyList.push(nowyKarnetObj);

      } else if (isNewQuantityPass) {
        let leftoverTransferred = 0;
        if (existingQuantityPass) {
          leftoverTransferred = Math.max(0, existingQuantityPass.pozostaloWejsc || 0);
          leftoverTransferredCount = leftoverTransferred;
          updatedKarnetyList = updatedKarnetyList.filter(k => k.id !== existingQuantityPass.id);
        }

        const parsedLimit = limitWejscBaza !== null ? parseInt(limitWejscBaza, 10) : 10;
        const totalPoolEntries = parsedLimit + leftoverTransferred;

        nowaDataWygasnieciaStr = getCalendarExpiryDate(todayStr, defKarnetu?.limitCzasowy || defKarnetu?.dlugosc || '1 miesiąc');
        statusTekst = `Ważny do: ${nowaDataWygasnieciaStr}`;

        const nowyKarnetObj = {
          id: Date.now(),
          nazwa: selectedBuyPass,
          waznyDo: nowaDataWygasnieciaStr,
          pozostaloWejsc: totalPoolEntries,
          poczatkoweWejsc: parsedLimit,
          transferredEntries: leftoverTransferred,
          cena: cenaStr,
          cykl: nextCykl,
          znizkaProcentowa: appliedLabel,
          rata: '1 / 1',
          statusTekst: statusTekst,
          blokadaDo: null,
          powodBlokady: null,
          zawieszonyOd: null,
          zawieszonyDo: null,
          historiaZawieszen: []
        };
        updatedKarnetyList.push(nowyKarnetObj);

      } else {
        let baseStartDateStr = todayStr;
        if (activationMode === 'after' && maxDateStr) {
          baseStartDateStr = maxDateStr;
        }

        nowaDataWygasnieciaStr = getCalendarExpiryDate(baseStartDateStr, defKarnetu?.limitCzasowy || defKarnetu?.dlugosc || '1 miesiąc');

        statusTekst = activationMode === 'after' 
          ? `Oczekujący (Ważny od: ${maxDateStr} do: ${nowaDataWygasnieciaStr})`
          : `Ważny do: ${nowaDataWygasnieciaStr}`;

        const nowyKarnetObj = {
          id: Date.now(),
          nazwa: selectedBuyPass,
          waznyDo: nowaDataWygasnieciaStr,
          pozostaloWejsc: null,
          poczatkoweWejsc: null,
          cena: cenaStr,
          cykl: nextCykl,
          znizkaProcentowa: appliedLabel,
          rata: '1 / 1',
          statusTekst: statusTekst,
          blokadaDo: null,
          powodBlokady: null,
          zawieszonyOd: null,
          zawieszonyDo: null,
          historiaZawieszen: []
        };
        updatedKarnetyList.push(nowyKarnetObj);
      }

      const currentYear = new Date().getFullYear();
      let finalRabatInt = typeof currentUser.rabat === 'number' ? currentUser.rabat : (extractClientContinuityDiscount(currentUser) ?? 0);
      let finalCyklInt = currentUser.cyklCiaglosci || 1;

      if (!isContract && !appliedDiscountCode && !isFreeOrLowCost && calculatedFirstPayment > 150) {
        const currentContinuityVal = effectiveDiscount.continuityPercent || 0;
        let nextContinuityVal = currentContinuityVal;
        
        if (currentUser.hasLostContinuity === true || currentUser.hasLostContinuity === 'true' || currentUser.has_lost_continuity === true) {
          nextContinuityVal = 0;
        } else {
          if (currentContinuityVal === 0) nextContinuityVal = 2;
          else if (currentContinuityVal === 2) nextContinuityVal = 4;
          else if (currentContinuityVal >= 4) nextContinuityVal = Math.min(25, currentContinuityVal + 1);
        }

        finalRabatInt = nextContinuityVal;
        finalCyklInt = finalCyklInt + 1;
      }

      const ambassadorClaimedTierToPersist = (effectiveDiscount.ambassadorPercent > 0 && effectiveDiscount.ambassadorTierId)
        ? effectiveDiscount.ambassadorTierId
        : null;

      if (amountToPayAutopay > 0) {
        const orderId = `BUY-${currentUser.id}-${Date.now()}`.substring(0, 32);
        const opisOperacji = `Zakup ${selectedBuyPass}`;

        // Dane do rozliczenia w bazie (etap 3e3): baza sprawdza je przed bankiem i po płatności sama dopisuje karnet
        const profilAutopay: Record<string, unknown> = { etykieta: appliedLabel || '' };
        if (!isContract && !appliedDiscountCode && !isFreeOrLowCost && calculatedFirstPayment > 150) {
          profilAutopay.rabat = finalRabatInt;
          profilAutopay.cyklCiaglosci = finalCyklInt;
        }
        if (effectiveDiscount.isBirthday && !appliedDiscountCode) profilAutopay.urodziny_rabat_rok = currentYear;
        if (ambassadorClaimedTierToPersist) profilAutopay.ambassador_claimed_tier_id = ambassadorClaimedTierToPersist;

        const passMetadata = {
          rozliczenie: {
            rodzaj: 'kup',
            nazwa: selectedBuyPass,
            cena: Math.round(cenaPoRabacie * 100) / 100,
            karnet: updatedKarnetyList[updatedKarnetyList.length - 1],
            profil: profilAutopay,
            kodId: appliedDiscountCode?.id || null,
          },
          passName: selectedBuyPass,
          cenaStr,
          walletDeduction,
          kwota_portfel: walletDeduction,
          kwota_autopay: amountToPayAutopay,
          defKarnetId: defKarnetu?.id || null,
          kod_rabatowy: appliedDiscountCode?.kod || null,
          kodRabatowy: appliedDiscountCode?.kod || null,
          discountCode: appliedDiscountCode?.kod || null,
          rabat_kwota: discountAmount,
          rabatKwota: discountAmount,
          discountAmount: discountAmount,
          appliedDiscountCodeId: appliedDiscountCode?.id || null,
          umowa_oplacona_do: isContract && contractInfo ? contractInfo.endOfFirstMonthStr : null,
          ambassador_claimed_tier_id: ambassadorClaimedTierToPersist,
          transferredEntries: leftoverTransferredCount
        };

        setIsBuyPassModalOpen(false);
        setPendingQuantityPassData(null);
        resetDiscountState();
        await redirectToAutopay(amountToPayAutopay, orderId, opisOperacji, 'pass_purchase', passMetadata);
        return;
      }

      const latestExpiryDate = updatedKarnetyList.map(k => k.waznyDo).filter(Boolean).sort().reverse()[0] || nowaDataWygasnieciaStr;

      const dbPayload: any = {
        karnetyKlubowicza: updatedKarnetyList,
        Wygasa: latestExpiryDate
      };
      
      if (effectiveDiscount.isBirthday && !appliedDiscountCode) {
        dbPayload.urodziny_rabat_rok = currentYear;
      }

      if (!isContract && !appliedDiscountCode && !isFreeOrLowCost && calculatedFirstPayment > 150) {
        dbPayload.rabat = finalRabatInt;
        dbPayload.cyklCiaglosci = finalCyklInt;
        dbPayload.hasLostContinuity = false;
        dbPayload.has_lost_continuity = false;
      }

      if (ambassadorClaimedTierToPersist) {
        dbPayload.ambassador_claimed_tier_id = ambassadorClaimedTierToPersist;
      }

      if (isContract && contractInfo) {
        dbPayload.umowa_oplacona_do = contractInfo.endOfFirstMonthStr;
        const isBlockedForContract = currentUser.powodBlokady?.toLowerCase().includes('umow') || currentUser.powodBlokady?.toLowerCase().includes('umowę') || currentUser.powodBlokady?.toLowerCase().includes('wpłaty');
        if (isBlockedForContract) {
          dbPayload.blokadaDo = null;
          dbPayload.powodBlokady = null;
        }
      }

      const walletValToSave = (typeof currentUser.Portfel === 'number' || (currentUser.Portfel === null && typeof currentUser.portfel === 'number'))
        ? nowyStanPortfela
        : nowyStanPortfelaStr;

      // Portfel zapisujemy tylko, gdy coś z niego pobrano (baza sama pilnuje zgodności obu pól i bonusu)
      if (walletDeduction > 0) {
        dbPayload.Portfel = walletValToSave;
        if ('portfel' in currentUser && currentUser.portfel !== undefined) {
          dbPayload.portfel = (typeof currentUser.portfel === 'number' || currentUser.portfel === null) ? nowyStanPortfela : walletValToSave;
        }
      }

      if ('Cena' in currentUser && currentUser.Cena !== undefined) {
        dbPayload.Cena = (typeof currentUser.Cena === 'number' || currentUser.Cena === null)
          ? cenaPoRabacie
          : (typeof currentUser.Cena === 'string' && currentUser.Cena.includes('PLN') ? cenaStr : cenaPoRabacie);
      } else if ('cena' in currentUser && currentUser.cena !== undefined) {
        dbPayload.cena = (typeof currentUser.cena === 'number' || currentUser.cena === null)
          ? cenaPoRabacie
          : (typeof currentUser.cena === 'string' && currentUser.cena.includes('PLN') ? cenaStr : cenaPoRabacie);
      } else {
        dbPayload.Cena = cenaStr;
      }

      // Zakup przez bazę (etap 3e): baza sprawdza cenę, pobiera portfel i dopisuje karnet do aktualnej listy.
      // Gdy funkcji jeszcze nie ma w bazie (null) – po staremu poniżej.
      let karnetyPoZakupie = updatedKarnetyList;
      let wygasaPoZakupie = latestExpiryDate;
      let portfelPoZakupieStr = nowyStanPortfelaStr;
      const profilDoBazy: Record<string, unknown> = { etykieta: appliedLabel || '' };
      for (const pole of ['rabat', 'cyklCiaglosci', 'urodziny_rabat_rok', 'ambassador_claimed_tier_id']) {
        if (dbPayload[pole] !== undefined && dbPayload[pole] !== null) profilDoBazy[pole] = dbPayload[pole];
      }
      const wynikBazy = await kupKarnetPrzezBaze(supabase, {
        nazwa: selectedBuyPass,
        cena: cenaPoRabacie,
        karnet: updatedKarnetyList[updatedKarnetyList.length - 1],
        profil: profilDoBazy,
        kodId: appliedDiscountCode?.id || null,
      });
      if (wynikBazy && !wynikBazy.ok) {
        showToast(`Nie udało się aktywować karnetu: ${wynikBazy.powod || 'błąd'}`, 'error');
        loadData();
        return;
      }
      if (wynikBazy?.ok) {
        if (Array.isArray(wynikBazy.karnety)) karnetyPoZakupie = wynikBazy.karnety;
        if (wynikBazy.wygasa) wygasaPoZakupie = wynikBazy.wygasa;
        if (wynikBazy.portfel !== undefined && wynikBazy.portfel !== null) {
          portfelPoZakupieStr = kwotaPortfelaTekst(wynikBazy.portfel);
          dbPayload.Portfel = portfelPoZakupieStr;
          dbPayload.portfel = Number(wynikBazy.portfel);
        }
        const zm = wynikBazy.zmiany || {};
        for (const pole of ['rabat', 'cyklCiaglosci', 'urodziny_rabat_rok', 'ambassador_claimed_tier_id', 'umowa_oplacona_do', 'blokadaDo', 'powodBlokady']) {
          if (pole in zm) dbPayload[pole] = zm[pole]; else delete dbPayload[pole];
        }
      }

      const { error: updateError } = wynikBazy
        ? { error: null }
        : await supabase.from('klienci').update(dbPayload).eq('id', currentUser.id);

      if (updateError) {
        showToast(`Błąd aktualizacji: ${updateError.message}`, 'error');
        return;
      }

      let createdTransactionId: number | null = wynikBazy?.transakcja_id ?? null;
      if (wynikBazy) {
        // historię i użycie kodu zapisała już baza
      } else if (cenaPoRabacie > 0) {
        const { data: transData } = await supabase.from('transakcje').insert([{
          klient_id: currentUser.id,
          typ_operacji: 'zakup_karnetu',
          kwota: -walletDeduction,
          opis: `Zakup z portfela: ${selectedBuyPass}${appliedLabel ? ` ${appliedLabel}` : ''}`,
          kwota_autopay: 0,
          kwota_portfel: walletDeduction,
          kod_rabatowy: appliedDiscountCode?.kod || null,
          rabat_kwota: discountAmount
        }]).select('id').maybeSingle();

        if (transData?.id) createdTransactionId = transData.id;
      } else {
        const { data: transData } = await supabase.from('transakcje').insert([{
          klient_id: currentUser.id,
          typ_operacji: 'zakup_karnetu',
          kwota: 0,
          opis: `Aktywacja bezpłatnego karnetu: ${selectedBuyPass}${appliedLabel ? ` ${appliedLabel}` : ''}`,
          kwota_autopay: 0,
          kwota_portfel: 0,
          kod_rabatowy: appliedDiscountCode?.kod || null,
          rabat_kwota: discountAmount
        }]).select('id').maybeSingle();

        if (transData?.id) createdTransactionId = transData.id;
      }

      if (appliedDiscountCode && !wynikBazy?.kod_zapisany) {
        await incrementCodeUsage(
          appliedDiscountCode.id,
          currentUser.id,
          defKarnetu?.id || null,
          createdTransactionId
        );
      }
      await checkAndEvaluateAmbassadorReferral(currentUser.id, selectedBuyPass, cenaPoRabacie);

      await triggerPushNotificationToAdmin(
        'Nowy karnet',
        `${currentUser.firstName} ${currentUser.lastName} zakupił karnet: ${selectedBuyPass} (${cenaStr}).`
      );

      setCurrentUser({
        ...currentUser,
        karnetyKlubowicza: karnetyPoZakupie,
        Wygasa: wygasaPoZakupie,
        urodziny_rabat_rok: dbPayload.urodziny_rabat_rok !== undefined ? dbPayload.urodziny_rabat_rok : currentUser.urodziny_rabat_rok,
        rabat: wynikBazy ? (dbPayload.rabat ?? currentUser.rabat) : (isFreeOrLowCost ? (currentUser.rabat || 0) : finalRabatInt),
        cyklCiaglosci: wynikBazy ? (dbPayload.cyklCiaglosci ?? currentUser.cyklCiaglosci) : (isFreeOrLowCost ? (currentUser.cyklCiaglosci || 1) : finalCyklInt),
        hasLostContinuity: dbPayload.hasLostContinuity !== undefined ? dbPayload.hasLostContinuity : currentUser.hasLostContinuity,
        has_lost_continuity: dbPayload.has_lost_continuity !== undefined ? dbPayload.has_lost_continuity : currentUser.has_lost_continuity,
        Portfel: dbPayload.Portfel !== undefined ? dbPayload.Portfel : currentUser.Portfel,
        portfel: dbPayload.portfel !== undefined ? dbPayload.portfel : currentUser.portfel,
        wallet: portfelPoZakupieStr,
        umowa_oplacona_do: dbPayload.umowa_oplacona_do !== undefined ? dbPayload.umowa_oplacona_do : currentUser.umowa_oplacona_do,
        ambassador_claimed_tier_id: dbPayload.ambassador_claimed_tier_id !== undefined ? dbPayload.ambassador_claimed_tier_id : currentUser.ambassador_claimed_tier_id,
        ambassadorDiscountPercent: (ambassadorClaimedTierToPersist || dbPayload.ambassador_claimed_tier_id) ? 0 : currentUser.ambassadorDiscountPercent,
        blokadaDo: dbPayload.blokadaDo !== undefined ? dbPayload.blokadaDo : currentUser.blokadaDo,
        powodBlokady: dbPayload.powodBlokady !== undefined ? dbPayload.powodBlokady : currentUser.powodBlokady
      });

      showToast(
        cenaPoRabacie === 0 
          ? `Pomyślnie dodano bezpłatny karnet "${selectedBuyPass}" do Twojego konta!` 
          : `Gratulacje! Aktywowano karnet ze środków portfela (${cenaStr}).`, 
        'success'
      );
      setUmowaZakupuPodpisana(null);
      setSelectedBuyPass('');
      setPendingQuantityPassData(null);
      setIsBuyPassModalOpen(false);
      resetDiscountState();
      loadData();
    } finally {
      isSubmittingRef.current = false;
      setIsProcessingPayment(false);
    }
  };

  const getDaysBetween = (d1: string, d2: string) => {
    const date1 = new Date(d1);
    const date2 = new Date(d2);
    date1.setHours(0, 0, 0, 0);
    date2.setHours(0, 0, 0, 0);
    return Math.round(Math.abs((date2.getTime() - date1.getTime()) / (24 * 60 * 60 * 1000))) + 1;
  };

  const handleAutoWypiszPoZawieszeniu = async (klientId: number, zawieszonyOd: string, zawieszonyDo: string, nazwaKarnetu: string) => {
    const now = new Date();
    const todayBeginning = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    
    let cancelledCount = 0;
    const { data: userSignups } = await supabase
      .from('zapisy_zajec')
      .select('*')
      .eq('klient_id', klientId);

    if (userSignups && userSignups.length > 0) {
      for (const signup of userSignups) {
        if (signup.class_key) {
          const classDate = parseDateFromClassKey(signup.class_key, signup.created_at);
          const classDateStr = `${classDate.getFullYear()}-${String(classDate.getMonth() + 1).padStart(2, '0')}-${String(classDate.getDate()).padStart(2, '0')}`;
          
          const isAfterStart = classDateStr >= zawieszonyOd;
          const isBeforeEnd = !zawieszonyDo || classDateStr <= zawieszonyDo;

          if (isAfterStart && isBeforeEnd && classDate >= todayBeginning) {
            await supabase
              .from('zapisy_zajec')
              .delete()
              .eq('class_key', signup.class_key)
              .eq('klient_id', klientId);
            cancelledCount++;
          }
        }
      }
    }

    const { data: klientData } = await supabase.from('klienci').select('*').eq('id', klientId).single();
    if (klientData) {
      let updatedKarnety = klientData.karnetyKlubowicza;
      if (typeof updatedKarnety === 'string') {
        try { updatedKarnety = JSON.parse(updatedKarnety); } catch(e) { updatedKarnety = []; }
      }
      if (!Array.isArray(updatedKarnety)) updatedKarnety = [];

      let updatedNadchodzace = klientData.zapisyNadchodzace;
      if (typeof updatedNadchodzace === 'string') {
        try { updatedNadchodzace = JSON.parse(updatedNadchodzace); } catch(e) { updatedNadchodzace = []; }
      }
      if (Array.isArray(updatedNadchodzace)) {
        updatedNadchodzace = updatedNadchodzace.filter((z: any) => {
          if (!z.data) return true;
          const isAfterStart = z.data >= zawieszonyOd;
          const isBeforeEnd = !zawieszonyDo || z.data <= zawieszonyDo;
          return !(isAfterStart && isBeforeEnd);
        });
      }

      if (cancelledCount > 0) {
        const passIndex = updatedKarnety.findIndex((k: any) => k.pozostaloWejsc !== null && k.pozostaloWejsc !== undefined);
        if (passIndex !== -1) {
          const currentRemaining = parseInt(updatedKarnety[passIndex].pozostaloWejsc, 10) || 0;
          updatedKarnety[passIndex] = {
            ...updatedKarnety[passIndex],
            pozostaloWejsc: currentRemaining + cancelledCount
          };
        }
      }

      await supabase.from('klienci').update({ 
        karnetyKlubowicza: updatedKarnety,
        zapisyNadchodzace: updatedNadchodzace 
      }).eq('id', klientId);
    }

    if (cancelledCount > 0) {
      await supabase.from('transakcje').insert([{
        klient_id: klientId,
        typ_operacji: 'zajecia_wypis',
        opis: `Automatycznie wypisano z ${cancelledCount} przyszłych zajęć z powodu zawieszenia/aktualizacji karnetu. Zwrócono ${cancelledCount} wejść do puli.`
      }]);
    }
  };

  // ZATWIERDZENIE ZAWIESZENIA
  const handleSuspendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuspendError('');
    if (isSubmittingRef.current) return;
    
    if (!passToSuspendId || !suspendStartDate || !suspendEndDate) {
      setSuspendError('Wypełnij wszystkie pola.');
      return;
    }

    const karnetIndex = karnetyList.findIndex((k: any) => k.id.toString() === passToSuspendId.toString());
    if (karnetIndex === -1) return;
    
    const targetKarnet = karnetyList[karnetIndex];

    const isPassBlocked = (targetKarnet.blokadaDo && targetKarnet.blokadaDo >= todayStr) || 
                          (currentUser?.blokadaDo && currentUser?.blokadaDo >= todayStr);
    if (isPassBlocked) {
      setSuspendError('Nie możesz zawiesić zablokowanego karnetu. Najpierw ureguluj zaległości i zdejmij blokadę konta.');
      return;
    }

    if (suspendStartDate <= todayStr) {
      setSuspendError('Zawieszenie karnetu nie może rozpocząć się dzisiaj ani w przeszłości. Najwcześniejszy możliwy termin to jutro.');
      return;
    }
    if (suspendEndDate < suspendStartDate) {
      setSuspendError('Data zakończenia nie może być wcześniejsza niż data rozpoczęcia.');
      return;
    }
    const isContract = isContractPassCheck(targetKarnet);

    const { weekdaysCount, weekendDaysCount, totalCalendarDays } = calculateSuspensionBreakdown(suspendStartDate, suspendEndDate);
    const requestedDays = totalCalendarDays;

    if (isContract && weekdaysCount === 0) {
      setSuspendError('Zawieszenie karnetu na umowę nie może obejmować wyłącznie dni weekendowych (sobota / niedziela). Wybierz również dzień roboczy.');
      return;
    }

    if (targetKarnet.waznyDo) {
      if (suspendStartDate > targetKarnet.waznyDo) {
        setSuspendError(`Zawieszenie musi rozpocząć się w trakcie ważności karnetu (najpóźniej ${targetKarnet.waznyDo}).`);
        return;
      }
    }

    const globalHistory = currentUser?.historiaZawieszenGlobalna || [];

    const reqStartStr = suspendStartDate;
    const reqEndStr = suspendEndDate;

    for (const susp of globalHistory) {
      const sStart = susp.od;
      const sEnd = susp.status === 'aktywne' ? susp.planowane_do : (susp.do && susp.do !== '-' ? susp.do : susp.planowane_do);
      if (sStart && sEnd) {
        if (reqStartStr <= sEnd && reqEndStr >= sStart) {
          setSuspendError(`Wybrany termin (${reqStartStr} do ${reqEndStr}) koliduje z wcześniej zarejestrowanym zawieszeniem (od ${sStart} do ${sEnd}).`);
          return;
        }
      }
    }

    // OBLICZANIE FAKTYCZNIE WYKORZYSTANYCH DNI Z HISTORII (ELIMINACJA BŁĘDNEGO 30 - DNI)
    const passHist = Array.isArray(targetKarnet.historiaZawieszen) ? targetKarnet.historiaZawieszen : [];
    const currentUsedFromHistory = passHist.reduce((acc: number, item: any) => {
      const d = parseInt(item.dni ?? item.planowane_dni ?? 0, 10);
      return acc + (isNaN(d) ? 0 : d);
    }, 0);

    let newDaysLeft = targetKarnet.contractSuspensionDaysLeft !== undefined ? targetKarnet.contractSuspensionDaysLeft : 30;
    let newTotalUsed = (targetKarnet.totalSuspendedDaysUsed !== undefined && targetKarnet.totalSuspendedDaysUsed !== null)
      ? targetKarnet.totalSuspendedDaysUsed
      : currentUsedFromHistory;

    let effectiveDaysToDeduct = requestedDays;
    let effectiveDaysToExtend = requestedDays;

    if (isContract) {
      if (weekendDaysCount >= 1 && weekdaysCount === 1) {
        effectiveDaysToDeduct = 1;
        effectiveDaysToExtend = 1;
      } else {
        effectiveDaysToDeduct = requestedDays;
        effectiveDaysToExtend = requestedDays;
      }

      if (effectiveDaysToDeduct > newDaysLeft) {
        setSuspendError(`Przekroczono limit zawieszenia dla Umowy 12M. Pozostało Ci ${newDaysLeft} dni z puli zawieszenia (próbujesz wykorzystać ${effectiveDaysToDeduct} dni).`);
        return;
      }
      newDaysLeft = Math.max(0, newDaysLeft - effectiveDaysToDeduct);
      newTotalUsed += effectiveDaysToDeduct;
    } else {
      const newPeriodDays: Record<string, { days: number; label: string; maxCount: number; isVacation: boolean }> = {};
      const curr = new Date(suspendStartDate);
      const end = new Date(suspendEndDate);
      curr.setHours(0, 0, 0, 0);
      end.setHours(0, 0, 0, 0);

      let hasSeptemberDay = false;
      let reqStartPeriodKey = '';
      const startYear = curr.getFullYear();

      const tempDate = new Date(curr);
      let dayIndex = 0;
      while (tempDate <= end) {
        const pInfo = getPeriodKey(tempDate);
        if (dayIndex === 0) reqStartPeriodKey = pInfo.key;
        if (tempDate.getMonth() === 8) hasSeptemberDay = true;

        if (!newPeriodDays[pInfo.key]) {
          newPeriodDays[pInfo.key] = { days: 0, label: pInfo.label, maxCount: pInfo.maxCount, isVacation: pInfo.isVacation };
        }
        newPeriodDays[pInfo.key].days += 1;

        tempDate.setDate(tempDate.getDate() + 1);
        dayIndex++;
      }

      const periodKeys = Object.keys(newPeriodDays);
      const maxAllowedTotalDays = periodKeys.length > 1 ? 28 : 14;

      if (requestedDays > maxAllowedTotalDays) {
        setSuspendError(
          periodKeys.length > 1
            ? `Zawieszenie na przełomie kwartałów nie może być dłuższe niż 28 dni łącznie (maksymalnie po 14 dni na kwartał). Twoje: ${requestedDays} dni.`
            : `Jednorazowe zawieszenie nie może być dłuższe niż 14 dni (Twoje: ${requestedDays} dni).`
        );
        return;
      }

      const historyPeriodDays: Record<string, number> = {};
      const historyPeriodCounts: Record<string, number> = {};
      let vacationUsedThisYear = false;

      globalHistory.forEach((susp: any) => {
        const sStartStr = susp.od;
        const sEndStr = susp.status === 'aktywne' ? susp.planowane_do : (susp.do && susp.do !== '-' ? susp.do : susp.planowane_do);
        if (!sStartStr) return;

        const sStart = new Date(sStartStr);
        const sEnd = sEndStr ? new Date(sEndStr) : new Date(sStart);
        sStart.setHours(0, 0, 0, 0);
        sEnd.setHours(0, 0, 0, 0);

        const startPInfo = getPeriodKey(sStart);
        historyPeriodCounts[startPInfo.key] = (historyPeriodCounts[startPInfo.key] || 0) + 1;

        const loopD = new Date(sStart);
        while (loopD <= sEnd) {
          const pInfo = getPeriodKey(loopD);
          historyPeriodDays[pInfo.key] = (historyPeriodDays[pInfo.key] || 0) + 1;
          if (pInfo.isVacation && loopD.getFullYear() === startYear) {
            vacationUsedThisYear = true;
          }
          loopD.setDate(loopD.getDate() + 1);
        }
      });

      if (hasSeptemberDay && vacationUsedThisYear) {
        setSuspendError('Zgodnie z regulaminem, jeśli karnet był zawieszany w wakacje (lipiec/sierpień), nie możesz zawiesić go we wrześniu.');
        return;
      }

      for (const key of periodKeys) {
        const used = historyPeriodDays[key] || 0;
        const adding = newPeriodDays[key].days;
        if (adding > 14) {
          setSuspendError(`W okresie "${newPeriodDays[key].label}" przekroczono limit 14 dni (próbujesz wykorzystać ${adding} dni).`);
          return;
        }
        if (used + adding > 14) {
          const left = Math.max(0, 14 - used);
          setSuspendError(`W okresie "${newPeriodDays[key].label}" przekroczono łączny limit 14 dni. Wykorzystano dotąd ${used} dni (pozostało ${left} dni), a próbujesz wykorzystać ${adding} dni.`);
          return;
        }
        const currentPeriodCount = historyPeriodCounts[key] || 0;
        const maxAllowedCount = newPeriodDays[key]?.maxCount ?? 2;
        if (currentPeriodCount >= maxAllowedCount) {
          setSuspendError(`Wykorzystano już limit ilościowy zawieszeń (${maxAllowedCount}) w okresie: ${newPeriodDays[key]?.label || key}.`);
          return;
        }
      }
    }

    isSubmittingRef.current = true;
    try {
      // ETAP 3F: zawieszenie przez bazę – zasady sprawdza baza na aktualnych danych, zapisuje karnet i historię,
      // wypisuje z zajęć w okresie zawieszenia i zwraca wejścia (gdy funkcji brak w bazie – po staremu, niżej)
      const wynikBazy = await zawiesKarnetPrzezBaze(supabase, { karnetId: targetKarnet.id, od: suspendStartDate, do: suspendEndDate });
      if (wynikBazy) {
        if (!wynikBazy.ok) {
          setSuspendError(wynikBazy.powod || 'Nie udało się zawiesić karnetu. Odśwież aplikację i spróbuj ponownie.');
          return;
        }
        setCurrentUser({
          ...currentUser,
          karnetyKlubowicza: Array.isArray(wynikBazy.karnety) ? wynikBazy.karnety : currentUser.karnetyKlubowicza,
          historiaZawieszenGlobalna: Array.isArray(wynikBazy.historiaZawieszenGlobalna) ? wynikBazy.historiaZawieszenGlobalna : globalHistory,
          Wygasa: wynikBazy.wygasa || currentUser.Wygasa
        });
        const dniUmowy = Number(wynikBazy.dni ?? effectiveDaysToDeduct);
        showToast(isContract
          ? `Pomyślnie zawieszono karnet na umowę (${dniUmowy} ${dniUmowy === 1 ? 'dzień' : 'dni'}). Ważność bieżącego okresu rozliczeniowego pozostaje do ${targetKarnet.waznyDo}, a wykorzystane dni zawieszenia zostaną dodane do bezpłatnego okresu bonusowego na koniec umowy!`
          : `Pomyślnie zawieszono karnet na okres ${wynikBazy.dni_kalendarzowe ?? effectiveDaysToExtend} dni. Data ważności została wydłużona do ${wynikBazy.waznyDo || targetKarnet.waznyDo}.`, 'success');
        setIsSuspendModalOpen(false);
        setSuspendStartDate('');
        setSuspendEndDate('');
        return;
      }

      let newExtendedExpiry = targetKarnet.waznyDo;
      
      if (!isContract && targetKarnet.waznyDo) {
        const parts = targetKarnet.waznyDo.split('-');
        if (parts.length === 3) {
          const expDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
          expDate.setDate(expDate.getDate() + effectiveDaysToExtend);
          newExtendedExpiry = `${expDate.getFullYear()}-${String(expDate.getMonth() + 1).padStart(2, '0')}-${String(expDate.getDate()).padStart(2, '0')}`;
        }
      } else if (isContract) {
        newExtendedExpiry = targetKarnet.waznyDo;
      }

      const newPassSuspensionRecord = {
        id: Date.now(),
        od: suspendStartDate,
        do: suspendEndDate,
        dni: isContract ? effectiveDaysToDeduct : requestedDays,
        dni_kalendarzowe: requestedDays,
        kto: '📱 Klubowicz (Aplikacja)',
        status: 'aktywne'
      };

      let updatedKarnetyList = [...karnetyList];
      updatedKarnetyList[karnetIndex] = {
        ...targetKarnet,
        zawieszonyOd: suspendStartDate,
        zawieszonyDo: suspendEndDate,
        waznyDo: newExtendedExpiry,
        contractSuspensionDaysLeft: isContract ? newDaysLeft : undefined,
        totalSuspendedDaysUsed: isContract ? newTotalUsed : undefined,
        historiaZawieszen: [newPassSuspensionRecord, ...passHist],
        statusTekst: isContract 
          ? `Umowa 12M (${targetKarnet.rata || '0 / 12'}) - Zawieszony (od ${suspendStartDate} do ${suspendEndDate})`
          : `Zawieszony (od ${suspendStartDate} do ${suspendEndDate})`
      };

      const newGlobalSuspension = {
        id: Date.now(),
        karnetId: targetKarnet.id,
        karnetNazwa: targetKarnet.nazwa,
        od: suspendStartDate,
        planowane_do: suspendEndDate,
        do: suspendEndDate,
        planowane_dni: isContract ? effectiveDaysToDeduct : requestedDays,
        dni: isContract ? effectiveDaysToDeduct : requestedDays,
        dni_kalendarzowe: requestedDays,
        status: 'aktywne',
        utworzono: new Date().toISOString(),
        isContract: isContract || false
      };

      const updatedGlobalHistory = [...globalHistory, newGlobalSuspension];
      const latestExpiryDate = updatedKarnetyList.map(k => k.waznyDo).filter(Boolean).sort().reverse()[0] || newExtendedExpiry;

      const dbPayload: any = {
        karnetyKlubowicza: updatedKarnetyList,
        historiaZawieszenGlobalna: updatedGlobalHistory,
        Wygasa: latestExpiryDate
      };

      const { error: updateError } = await supabase.from('klienci').update(dbPayload).eq('id', currentUser.id);

      if (updateError) {
        setSuspendError(`Błąd aktualizacji bazy: ${updateError.message}`);
        return;
      }

      await handleAutoWypiszPoZawieszeniu(currentUser.id, suspendStartDate, suspendEndDate, targetKarnet.nazwa);

      setCurrentUser({
        ...currentUser,
        karnetyKlubowicza: updatedKarnetyList,
        historiaZawieszenGlobalna: updatedGlobalHistory,
        Wygasa: latestExpiryDate
      });

      const successMsg = isContract
        ? `Pomyślnie zawieszono karnet na umowę (${effectiveDaysToDeduct} ${effectiveDaysToDeduct === 1 ? 'dzień' : 'dni'}). Ważność bieżącego okresu rozliczeniowego pozostaje do ${targetKarnet.waznyDo}, a wykorzystane dni zawieszenia zostaną dodane do bezpłatnego okresu bonusowego na koniec umowy!`
        : `Pomyślnie zawieszono karnet na okres ${effectiveDaysToExtend} dni. Data ważności została wydłużona do ${newExtendedExpiry}.`;

      showToast(successMsg, 'success');
      setIsSuspendModalOpen(false);
      setSuspendStartDate('');
      setSuspendEndDate('');
    } finally {
      isSubmittingRef.current = false;
    }
  };

  // ODWIESZENIE KARNETU PRZED CZASEM
  const handleUnsuspendSubmit = async () => {
    if (!passToUnsuspendId || isSubmittingRef.current) return;
    
    const karnetIndex = karnetyList.findIndex((k: any) => k.id.toString() === passToUnsuspendId.toString());
    if (karnetIndex === -1) return;

    const targetKarnet = karnetyList[karnetIndex];
    if (!targetKarnet.zawieszonyOd) return;

    isSubmittingRef.current = true;
    try {
      // ETAP 3F: odwieszenie przez bazę – faktyczne dni liczy baza i oddaje resztę (ważność / pula umowy)
      // (gdy funkcji brak w bazie – po staremu, niżej)
      const wynikBazy = await odwiesKarnetPrzezBaze(supabase, targetKarnet.id);
      if (wynikBazy) {
        if (!wynikBazy.ok) {
          showToast(wynikBazy.powod || 'Nie udało się odwiesić karnetu. Odśwież aplikację i spróbuj ponownie.', 'error');
          return;
        }
        setCurrentUser({
          ...currentUser,
          karnetyKlubowicza: Array.isArray(wynikBazy.karnety) ? wynikBazy.karnety : currentUser.karnetyKlubowicza,
          historiaZawieszenGlobalna: Array.isArray(wynikBazy.historiaZawieszenGlobalna) ? wynikBazy.historiaZawieszenGlobalna : currentUser?.historiaZawieszenGlobalna,
          Wygasa: wynikBazy.wygasa || currentUser.Wygasa
        });
        const zwroconeDni = Number(wynikBazy.zwrot_dni || 0);
        showToast(`Karnet odwieszony! ${zwroconeDni > 0 ? `Zwrócono ${zwroconeDni} dni do puli.` : ''} Ważność karnetu: ${wynikBazy.waznyDo || targetKarnet.waznyDo}`, 'success');
        setIsUnsuspendModalOpen(false);
        return;
      }

      const today = new Date();
      today.setHours(0,0,0,0);
      const start = new Date(targetKarnet.zawieszonyOd);
      start.setHours(0,0,0,0);
      const plannedEnd = new Date(targetKarnet.zawieszonyDo);
      plannedEnd.setHours(0,0,0,0);

      let actualEnd = today;
      if (today < start) {
        actualEnd = start; 
      } else if (today > plannedEnd) {
        actualEnd = plannedEnd; 
      }

      const actualEndStr = actualEnd.toISOString().split('T')[0];

      let plannedDeducted = getDaysBetween(targetKarnet.zawieszonyOd, targetKarnet.zawieszonyDo);
      let actualDeducted = 0;

      if (isContractPassCheck(targetKarnet)) {
        const plannedBreakdown = calculateSuspensionBreakdown(targetKarnet.zawieszonyOd, targetKarnet.zawieszonyDo);
        if (plannedBreakdown.weekendDaysCount >= 1 && plannedBreakdown.weekdaysCount === 1) {
          plannedDeducted = 1;
        } else {
          plannedDeducted = plannedBreakdown.totalCalendarDays;
        }

        if (today >= start) {
          const actualBreakdown = calculateSuspensionBreakdown(targetKarnet.zawieszonyOd, actualEndStr);
          if (actualBreakdown.weekdaysCount === 0) {
            actualDeducted = 0;
          } else if (actualBreakdown.weekendDaysCount >= 1 && actualBreakdown.weekdaysCount === 1) {
            actualDeducted = 1;
          } else {
            actualDeducted = actualBreakdown.totalCalendarDays;
          }
        } else {
          actualDeducted = 0;
        }
      } else {
        if (today >= start) {
          actualDeducted = getDaysBetween(targetKarnet.zawieszonyOd, actualEndStr);
        }
      }

      const unusedDaysRefund = Math.max(0, plannedDeducted - actualDeducted);

      let correctedExpiryDate = targetKarnet.waznyDo;
      if (!isContractPassCheck(targetKarnet) && unusedDaysRefund > 0 && targetKarnet.waznyDo) {
        const parts = targetKarnet.waznyDo.split('-');
        if (parts.length === 3) {
          const currentExp = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
          currentExp.setDate(currentExp.getDate() - unusedDaysRefund);
          correctedExpiryDate = `${currentExp.getFullYear()}-${String(currentExp.getMonth() + 1).padStart(2, '0')}-${String(currentExp.getDate()).padStart(2, '0')}`;
        }
      }

      let updatedSuspensionDaysLeft = targetKarnet.contractSuspensionDaysLeft;
      let updatedTotalSuspendedDaysUsed = targetKarnet.totalSuspendedDaysUsed || 0;

      if (isContractPassCheck(targetKarnet)) {
        const currentPool = targetKarnet.contractSuspensionDaysLeft !== undefined ? targetKarnet.contractSuspensionDaysLeft : 30;
        updatedSuspensionDaysLeft = Math.min(30, currentPool + unusedDaysRefund);
        updatedTotalSuspendedDaysUsed = Math.max(0, updatedTotalSuspendedDaysUsed - unusedDaysRefund);
      }

      const passHist = targetKarnet.historiaZawieszen || [];
      const updatedPassHist = passHist.map((h: any) => {
        if (h.status === 'aktywne') {
          return {
            ...h,
            do: actualEndStr,
            dni: actualDeducted,
            status: 'zakończone'
          };
        }
        return h;
      });

      const globalHistory = currentUser?.historiaZawieszenGlobalna || [];
      const updatedGlobalHistory = globalHistory.map((susp: any) => {
        if (susp.status === 'aktywne' && susp.karnetId?.toString() === targetKarnet.id?.toString()) {
          return {
            ...susp,
            do: actualEndStr,
            dni: actualDeducted,
            status: 'zakończone'
          };
        }
        return susp;
      });

      let updatedKarnetyList = [...karnetyList];
      updatedKarnetyList[karnetIndex] = {
        ...targetKarnet,
        zawieszonyOd: null,
        zawieszonyDo: null,
        waznyDo: correctedExpiryDate,
        contractSuspensionDaysLeft: updatedSuspensionDaysLeft,
        totalSuspendedDaysUsed: updatedTotalSuspendedDaysUsed,
        historiaZawieszen: updatedPassHist,
        statusTekst: isContractPassCheck(targetKarnet) 
          ? (targetKarnet.rata === 'Bonus / 12' 
              ? `Umowa 12M (Bonus z zawieszenia • Ważny do: ${correctedExpiryDate})`
              : `Umowa 12M (Rata ${targetKarnet.rata || '0 / 12'} • Ważny do: ${correctedExpiryDate})`)
          : `Ważny do: ${correctedExpiryDate}`
      };

      const latestExpiryDate = updatedKarnetyList.map(k => k.waznyDo).filter(Boolean).sort().reverse()[0] || correctedExpiryDate;

      const dbPayload: any = {
        karnetyKlubowicza: updatedKarnetyList,
        historiaZawieszenGlobalna: updatedGlobalHistory,
        Wygasa: latestExpiryDate
      };

      const { error: updateError } = await supabase.from('klienci').update(dbPayload).eq('id', currentUser.id);

      if (updateError) {
        showToast(`Błąd aktualizacji: ${updateError.message}`, 'error');
        return;
      }

      setCurrentUser({
        ...currentUser,
        karnetyKlubowicza: updatedKarnetyList,
        historiaZawieszenGlobalna: updatedGlobalHistory,
        Wygasa: latestExpiryDate
      });

      showToast(`Karnet odwieszony! ${unusedDaysRefund > 0 ? `Zwrócono ${unusedDaysRefund} dni do puli.` : ''} Ważność karnetu: ${correctedExpiryDate}`, 'success');
      setIsUnsuspendModalOpen(false);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const activePassesForSuspend = karnetyList.filter((k: any) => {
    const isGloballyBlocked = currentUser?.blokadaDo && currentUser?.blokadaDo >= todayStr;
    const isLocallyBlocked = k.blokadaDo && k.blokadaDo >= todayStr;
    if (isGloballyBlocked || isLocallyBlocked) return false;

    const isActive = !k.statusTekst?.includes('Oczekujący') && !k.zawieszonyOd && k.waznyDo;
    // umowa wypowiedziana: w okresie wypowiedzenia nie można zawiesić karnetu
    return isActive && !umowaWypowiedziana(k);
  });

  const suspendedPasses = karnetyList.filter((k: any) => k.zawieszonyOd && isPassCurrentlySuspended(k, todayStr));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nazwa.trim() || !cena.trim() || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    try {
      let wyliczonaDlugosc = '';
      let dodanaIloscWejsc: number | null = null;
      const isContract = typKarnetu === 'Umowa 12 miesięcy';

      const intCzasIlosc = parseInt(czasIlosc, 10) || 1;
      const intLimitIlosc = parseInt(limitIlosc, 10) || 1;

      if (isContract) {
        wyliczonaDlugosc = 'Umowa 12 miesięcy (Cykliczna)';
        dodanaIloscWejsc = null;
      } else if (typKarnetu === 'Na czas') {
        const okresTekst = formatOkresGramatyka(intCzasIlosc, czasJednostka);
        wyliczonaDlugosc = `${intCzasIlosc} ${okresTekst}`;
        dodanaIloscWejsc = null;
      } else {
        dodanaIloscWejsc = parseInt(iloscTreningow, 10) || 10;
        if (dodajLimitCzasowy) {
          const okresLimitTekst = formatOkresGramatyka(intLimitIlosc, limitOkres);
          wyliczonaDlugosc = `${iloscTreningow} wejść / ${intLimitIlosc} ${okresLimitTekst}`;
        } else {
          wyliczonaDlugosc = `${iloscTreningow} wejść (bez limitu czasu)`;
        }
      }

      const metaDane = {
        stawkaVat,
        czasIlosc: String(intCzasIlosc),
        czasJednostka,
        iloscTreningow,
        ilosc_wejsc: isContract ? null : dodanaIloscWejsc,
        dodajLimitCzasowy,
        limitIlosc: String(intLimitIlosc),
        limitOkres,
        dlugoscDni: typKarnetu === 'Na czas' ? (czasJednostka === 'Dzień' ? intCzasIlosc : intCzasIlosc * 30) : null,
        dlugoscMiesiace: typKarnetu === 'Na czas' && czasJednostka === 'Miesiąc' ? intCzasIlosc : null,
        zaznaczoneZajecia: dostepDo === 'określonych zajęć' ? zaznaczoneZajecia : [],
        limitCzasowyZapisow,
        niestandardowyDni,
        tygodniowyLimit,
        dziennyLimit,
        niestandardowyDziennyIlosc,
        blokujPortfel,
        portfelPrógKwota,
        dostepnyOnline,
        ponownyZakup,
        zmianaNaInny,
        kupInnyKarnet,
        opis,
        obrazekUrl, 
        isContract12M: isContract,
        contractSuspensionDaysLeft: isContract ? 30 : null,
        totalSuspendedDaysUsed: 0,
        wUzyciu: 0
      };

      const supabasePayload = {
        nazwa: nazwa.trim(),
        cena_brutto: parseFloat(cena) || 0,
        typ_karnetu: typKarnetu,
        dlugosc: wyliczonaDlugosc,
        dostep_do_zajec: dostepDo,
        sprzedaz_online: dostepnyOnline,
        ilosc_wejsc: isContract ? null : dodanaIloscWejsc,
        inne_ustawienia: JSON.stringify(metaDane)
      };

      if (editingId !== null) {
        const { error } = await supabase.from('karnety').update(supabasePayload).eq('id', editingId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('karnety').insert([supabasePayload]);
        if (error) throw error;

        const { data: rulesData } = await supabase
          .from('club_booking_rules')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (rulesData) {
          const currentWindowMap = rulesData.booking_window_per_pass || {};
          const currentGraceMap = rulesData.expired_pass_grace_per_pass || {};

          await supabase.from('club_booking_rules').update({
            booking_window_per_pass: {
              ...currentWindowMap,
              [nazwa.trim()]: rulesData.booking_window_days ?? 14
            },
            expired_pass_grace_per_pass: {
              ...currentGraceMap,
              [nazwa.trim()]: rulesData.expired_pass_grace_days ?? 15
            }
          }).eq('id', rulesData.id);
        }
      }

      await loadData(); 
      setIsModalOpen(false);
      showToast("Zapisano pomyślnie!", 'success');
      
    } catch (error: any) {
      showToast(`Błąd zapisu: ${error.message || ''}`, 'error');
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const handleDelete = async (id: number) => {
    if (confirm("Czy na pewno chcesz usunąć ten karnet z cennika?")) {
      try {
        const { error } = await supabase.from('karnety').delete().eq('id', id);
        if (error) throw error;
        await loadData();
        showToast("Usunięto pomyślnie!", 'success');
      } catch (error: any) {
        showToast(`Nie udało się usunąć: ${error.message}`, 'error');
      }
    }
  };

  if (!isMounted || isLoading) {
    return <div className="p-10 flex justify-center text-slate-400 font-bold uppercase text-xs">Ładowanie danych karnetu...</div>;
  }

  // WIDOK KLUBOWICZA
  if (appRole === 'klubowicz' && currentUser) {
    const effectiveDiscount = getEffectiveDiscount(currentUser);
    const birthdayStatus = checkBirthdayStatus(currentUser.birthDate || currentUser.Urodziny, currentUser.urodziny_rabat_rok);

    return (
      <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in pb-24 font-sans antialiased relative">
        
        {/* BANER PRZERWANIA CIĄGŁOŚCI PRZY REZERWACJACH W PRZYSZŁOŚCI (21 DNI) */}
        {currentUser.continuityBreakNotice && currentUser.continuityBreakNotice.expiresAt >= todayStr && (
          <div className="bg-amber-50 border-2 border-amber-400 text-amber-950 rounded-2xl p-4 sm:p-5 shadow-md flex items-start gap-3.5 animate-in fade-in">
            <span className="text-2xl sm:text-3xl shrink-0">⚠️</span>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-xs sm:text-sm uppercase tracking-wider text-amber-900">
                  Przerwanie ciągłości karnetu (Automatyczne przedłużenie)
                </span>
                <span className="bg-amber-200 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full">
                  Komunikat ważny do: {currentUser.continuityBreakNotice.expiresAt}
                </span>
              </div>
              <p className="text-xs text-amber-900 font-medium leading-relaxed">
                {currentUser.continuityBreakNotice.reason}
              </p>
              <div className="text-[11px] text-amber-800 font-semibold pt-0.5">
                Kwota przedłużenia została doliczona do salda Twojego portfela. Twój dotychczasowy procent rabatu został zachowany, ale nie doliczono punktu ciągłości, a samą ciągłość przerwano.
              </div>
            </div>
          </div>
        )}

        {/* PODPISANA UMOWA ZAKUPU CZEKA NA ZAPŁATĘ (KROK 2 Z 2) – 3 DNI OD PODPISU */}
        {umowaZakupuPodpisana && !karnetyList.some(isContractPassCheck) && (() => {
          const termin = zaplacDo(umowaZakupuPodpisana);
          const nazwa = String(umowaZakupuPodpisana.szczegoly?.nazwa_karnetu || '');
          if (!termin || !moznaZaplacic(umowaZakupuPodpisana) || !dostepneKarnety.some(k => k.nazwa === nazwa)) return null;
          return (
            <section data-testid="zakup-umowy-zaplac" className="bg-gradient-to-r from-emerald-50 to-sky-50 border-2 border-emerald-400 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-100 border border-emerald-300 flex items-center justify-center text-xl shrink-0">💳</div>
                <div>
                  <h2 className="text-sm sm:text-base font-black text-emerald-950 uppercase tracking-wide">Umowa podpisana – czeka na zapłatę</h2>
                  <p className="text-[11px] sm:text-xs text-emerald-900/90 font-medium">
                    {nazwa}. Zapłać za pierwszy miesiąc do {dataICzasPL(termin)} – potem umowa przepada i trzeba ją podpisać od nowa.
                  </p>
                </div>
              </div>
              <button type="button" data-testid="zakup-umowy-zaplac-otworz"
                onClick={() => { resetDiscountState(); setActivationMode('today'); setSelectedBuyPass(nazwa); setIsBuyPassModalOpen(true); }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2.5 rounded-xl cursor-pointer text-xs uppercase tracking-wider shrink-0">
                Zapłać
              </button>
            </section>
          );
        })()}

        {/* PRZEDŁUŻENIE UMOWY 12M (OSTATNI MIESIĄC UMOWY I BONUS ZA ZAWIESZENIE) – POKAZUJE SIĘ TYLKO, GDY MOŻNA */}
        <PrzedluzenieUmowy supabase={supabase} klientId={currentUser.id} urodziny={currentUser.birthDate || currentUser.Urodziny}
          tryb="klubowicz" onZmiana={() => window.location.reload()}
          wersjaKarnetow={rawKarnetyList.map((k: any) => `${k?.id}:${k?.rata}:${k?.waznyDo}`).join('|')} />

        {/* MOJE UMOWY (ZAWARTE W APLIKACJI): PODPIS, PDF, KOREKTY – POKAZUJE SIĘ TYLKO, GDY SĄ */}
        <UmowyKlienta supabase={supabase} klientId={currentUser.id} urodziny={currentUser.birthDate || currentUser.Urodziny} tryb="klubowicz" />

        {/* WYPOWIEDZENIE UMOWY 12M (3-MIESIĘCZNY OKRES) – POKAZUJE SIĘ PRZY UMOWIE W TRAKCIE ALBO WYPOWIEDZIANEJ */}
        <WypowiedzenieUmowy supabase={supabase} klientId={currentUser.id} tryb="klubowicz" onZmiana={() => window.location.reload()}
          wersjaKarnetow={rawKarnetyList.map((k: any) => `${k?.id}:${k?.rata}:${k?.waznyDo}`).join('|')} />

        {/* BANER URODZINOWY */}
        {birthdayStatus.isBirthdayWindow && (
          <div className="bg-gradient-to-r from-amber-500 via-rose-500 to-purple-600 rounded-3xl p-6 text-white shadow-xl relative overflow-hidden animate-in fade-in slide-in-from-top-4">
            <div className="absolute right-0 top-0 translate-x-4 -translate-y-4 text-8xl opacity-15 pointer-events-none select-none">
              🎂
            </div>
            <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="bg-white/20 backdrop-blur-md text-white text-[11px] font-black uppercase tracking-wider px-3 py-1 rounded-full border border-white/30">
                    🎉 Specjalna Okazja
                  </span>
                  {!birthdayStatus.alreadyUsedThisYear ? (
                    <span className="bg-white text-rose-600 text-[11px] font-black uppercase tracking-wider px-3 py-1 rounded-full shadow-sm">
                      Prezent Urodzinowy: -20%
                    </span>
                  ) : (
                    <span className="bg-white/20 text-white text-[11px] font-black uppercase tracking-wider px-3 py-1 rounded-full border border-white/30">
                      Rabat Urodzinowy Wykorzystany
                    </span>
                  )}
                </div>
                <h3 className="text-xl sm:text-2xl font-black tracking-tight">
                  Wszystkiego Najlepszego, {currentUser.firstName || 'Klubowiczu'}! 🎈
                </h3>
                <p className="text-xs sm:text-sm text-white/90 max-w-xl leading-relaxed">
                  {!birthdayStatus.alreadyUsedThisYear ? (
                    <>
                      Z okazji Twoich urodzin otrzymujesz <strong>jednorazowy 20% rabat</strong> na zakup lub przedłużenie dowolnego karnetu! Rabat nalicza się automatycznie w Twoim panelu przy najbliższej płatności.
                      {effectiveDiscount.continuityPercent > 0 && (
                        <span className="block mt-1 font-bold text-amber-200">
                          ✨ Twój rabat urodzinowy łączy się ze zgromadzonym rabatem za ciągłość (+{effectiveDiscount.continuityPercent}%)!
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-amber-100 font-medium">
                      Twój tegoroczny prezent urodzinowy (-20%) został już pomyślnie zrealizowany przy wcześniejszym zakupie. Życzymy udanych treningów!
                    </span>
                  )}
                </p>
              </div>

              <div className="flex flex-col items-end shrink-0 bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/20 text-center sm:text-right">
                <div className="text-[10px] uppercase font-bold text-white/80 tracking-wider">Ważność okna:</div>
                <div className="text-xl font-black text-amber-200">
                  {birthdayStatus.daysLeft} {birthdayStatus.daysLeft === 1 ? 'dzień' : 'dni'}
                </div>
                <div className="text-[9px] text-white/70 mt-0.5">licząc od dnia urodzin</div>
              </div>
            </div>
          </div>
        )}

        {/* BANER INFORMACYJNY O AKTYWNYM RABACIE */}
        {!birthdayStatus.isBirthdayWindow && effectiveDiscount.percent > 0 && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl p-4 flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-3">
              <span className="text-2xl">
                {effectiveDiscount.refereePercent > 0 ? '🎁' : effectiveDiscount.ambassadorPercent > 0 ? '🏆' : '🏷️'}
              </span>
              <div>
                <div className="font-black text-xs uppercase tracking-wider flex items-center gap-2 flex-wrap">
                  <span>Twój aktywny rabat: {effectiveDiscount.percent}%</span>
                  {effectiveDiscount.ambassadorPercent > 0 && (
                    <span className="bg-amber-200 text-amber-950 px-2 py-0.5 rounded text-[10px] font-black uppercase">
                      Ambasador: {effectiveDiscount.ambassadorTierName || 'Aktywny'} (-{effectiveDiscount.ambassadorPercent}%)
                    </span>
                  )}
                  {effectiveDiscount.refereePercent > 0 && (
                    <span className="bg-amber-200 text-amber-950 px-2 py-0.5 rounded text-[10px] font-black uppercase">
                      Bonus z polecenia: {effectiveDiscount.refereeTierName || 'Powitalny'} (-{effectiveDiscount.refereePercent}%)
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-emerald-700 mt-0.5">
                  {effectiveDiscount.refereePercent > 0
                    ? `Otrzymujesz rabat powitalny dla nowego klubowicza z polecenia Ambasadora na zakup pierwszego karnetu.`
                    : effectiveDiscount.ambassadorPercent > 0 
                    ? `Zniżka z Programu Ambasador została naliczona i łączy się z Twoimi rabatami klubowicza.` 
                    : effectiveDiscount.type === 'manual' 
                    ? 'Przypisano indywidualny rabat stały do Twojego konta.' 
                    : `Rabat lojalnościowy naliczany za zachowanie ciągłości karnetów (od 150 zł).`} Ceny zakupu karnetów uwzględniają tę zniżkę.
                </div>
              </div>
            </div>
            <span className="bg-emerald-200 text-emerald-900 font-mono font-black text-xs px-3 py-1.5 rounded-xl whitespace-nowrap">
              -{effectiveDiscount.percent}%
            </span>
          </div>
        )}

        {/* SEKCJA 1: AKTYWNE KARNETY */}
        <div>
          <h2 className="text-[13px] font-black text-slate-400 uppercase tracking-widest mb-4">TWOJE KARNETY</h2>
          
          <div className="space-y-4">
            {karnetyList.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-sm">
                <span className="text-4xl block mb-3">🎟️</span>
                <h3 className="text-slate-800 font-bold mb-1">Brak aktywnych karnetów</h3>
                <p className="text-slate-500 text-xs">Wykup karnet, aby w pełni korzystać z możliwości klubu.</p>
              </div>
            ) : (
              karnetyList.map((karnet: any) => {
                let isExpiring = false;
                let isPending = karnet.statusTekst?.includes('Oczekujący');
                let isSuspendedLocal = isPassCurrentlySuspended(karnet, todayStr);
                const isContract = isContractPassCheck(karnet);
                const isQuantity = isQuantityPassCheck(karnet);
                const contractInfo = getContractRataInfo(karnet);
                const isBonus13thActive = contractInfo.isBonusActive;

                const currentYear = new Date().getFullYear();
                const currentMonthNum = new Date().getMonth() + 1;
                const firstDayOfCurrentMonthStr = `${currentYear}-${String(currentMonthNum).padStart(2, '0')}-01`;
                const oplaconaDo = currentUser?.umowa_oplacona_do || karnet.umowa_oplacona_do || karnet.waznyDo;
                const czyOplaconyBiezacyMiesiac = oplaconaDo && String(oplaconaDo) >= firstDayOfCurrentMonthStr;
                const isLatePaymentBlocked = isContract && (
                  (karnet.blokadaDo && karnet.blokadaDo >= todayStr && (karnet.powodBlokady?.toLowerCase().includes('umow') || karnet.powodBlokady?.toLowerCase().includes('wpłat'))) ||
                  (currentUser?.blokadaDo && currentUser?.blokadaDo >= todayStr && (currentUser?.powodBlokady?.toLowerCase().includes('umow') || currentUser?.powodBlokady?.toLowerCase().includes('wpłat'))) ||
                  (!czyOplaconyBiezacyMiesiac && new Date().getDate() >= 4)
                );

                if (!isPending && !isSuspendedLocal && !isBonus13thActive && !isContract) {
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

                let statusColorClass = 'bg-emerald-50 text-emerald-700 border-emerald-200'; 
                if (isLatePaymentBlocked) statusColorClass = 'bg-rose-100 text-rose-800 border-rose-300';
                else if (isSuspendedLocal) statusColorClass = 'bg-slate-100 text-slate-600 border-slate-300'; 
                else if (isBonus13thActive) statusColorClass = 'bg-purple-100 text-purple-900 border-purple-300';
                else if (contractInfo.canActivateBonus) statusColorClass = 'bg-purple-50 text-purple-800 border-purple-300';
                else if (isPending) statusColorClass = 'bg-amber-100 text-amber-800 border-amber-200'; 
                else if (isExpiring) statusColorClass = 'bg-rose-100 text-rose-800 border-rose-200'; 

                return (
                  <div key={karnet.id} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-xl font-black text-slate-900">{karnet.nazwa}</h3>
                          {isContract && (
                            <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-md border uppercase ${
                              isLatePaymentBlocked
                                ? 'bg-rose-100 text-rose-900 border-rose-300 animate-pulse'
                                : contractInfo.canActivateBonus
                                ? 'bg-purple-100 text-purple-900 border-purple-300'
                                : isBonus13thActive 
                                ? 'Umowa 12M • Dni bonusowe' 
                                : `Umowa 12M • Rata ${karnet.rata || '0/12'}`
                            }`}>
                              {isLatePaymentBlocked
                                ? '⚠️ Brak wpłaty za bieżący miesiąc'
                                : contractInfo.canActivateBonus 
                                ? `Umowa 12M • Dni bonusowe (+${contractInfo.totalSuspUsed} dni)` 
                                : isBonus13thActive 
                                ? 'Umowa 12M • Dni bonusowe' 
                                : `Umowa 12M • Rata ${karnet.rata || '0/12'}`}
                            </span>
                          )}
                          {karnet.znizkaProcentowa && !isContract && (
                            <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black px-2 py-0.5 rounded border border-emerald-200">
                              {karnet.znizkaProcentowa}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="bg-slate-100 text-slate-700 font-semibold px-3 py-1 rounded-full text-xs border border-slate-200 shadow-sm">
                            Aktywne zapisy: {karnet.pozostaloWejsc !== null && karnet.pozostaloWejsc !== undefined ? (
                              <span>
                                <strong className="text-slate-950">{karnet.pozostaloWejsc}</strong>
                                <span className="text-slate-400">/{karnet.poczatkoweWejsc || karnet.pozostaloWejsc}</span>
                                {karnet.transferredEntries > 0 && (
                                  <span className="text-emerald-700 text-[10px] font-black ml-1">(+{karnet.transferredEntries})</span>
                                )}
                              </span>
                            ) : 'Bez limitu'}
                          </span>
                          <span data-testid="karnet-status" className={`font-semibold px-3 py-1 rounded-full text-xs border shadow-sm ${statusColorClass}`}>
                            {isLatePaymentBlocked
                              ? 'Blokada zapisów (Brak wpłaty do 3. dnia m-ca)'
                              : isSuspendedLocal
                              ? `Zawieszony (od ${karnet.zawieszonyOd} do ${karnet.zawieszonyDo})`
                              : napisStanuKarnetu(karnet, todayStr)}
                          </span>
                          {!isSuspendedLocal && zawieszenieZaplanowane(karnet, todayStr) && (
                            <span data-testid="karnet-zawieszenie-zaplanowane" className="bg-sky-50 text-sky-900 font-semibold px-3 py-1 rounded-full text-xs border border-sky-200 shadow-sm">
                              ⏳ Zawieszenie zaplanowane: od {karnet.zawieszonyOd}{karnet.zawieszonyDo ? ` do ${karnet.zawieszonyDo}` : ''}
                            </span>
                          )}
                          {karnet.cena && !isBonus13thActive && (
                            <span className="bg-slate-100 text-slate-700 font-semibold px-3 py-1 rounded-full text-xs border border-slate-200">
                              Cena: {karnet.cena}
                            </span>
                          )}
                          {isContract && (
                            <span className="bg-sky-50 text-sky-800 font-bold px-3 py-1 rounded-full text-xs border border-sky-200">
                              Pozostało zawieszenia: <strong className="text-sky-950">{contractInfo.suspensionDaysLeft} dni</strong>
                            </span>
                          )}
                          {isContract && contractInfo.totalSuspUsed > 0 && (
                            <span className="bg-purple-50 text-purple-900 font-bold px-3 py-1 rounded-full text-xs border border-purple-200">
                              Wykorzystano (bonus po umowie): <strong className="text-purple-950">+{contractInfo.totalSuspUsed} dni</strong>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {isLatePaymentBlocked && (
                      <div className="bg-rose-50 border border-rose-300 text-rose-800 rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in fade-in">
                        <div className="flex items-center gap-2.5">
                          <span className="text-2xl shrink-0">⚠️</span>
                          <div>
                            <strong className="block text-xs uppercase tracking-wide text-rose-950">
                              Karnet zablokowany ze względu na brak płatności za umowę 12M
                            </strong>
                            <span className="text-[11px] text-rose-800 leading-tight block mt-0.5">
                              Opłać ratę za bieżący miesiąc, aby odblokować możliwość zapisów na treningi oraz wstęp do klubu.
                            </span>
                          </div>
                        </div>
                        <button
                          onClick={() => { resetDiscountState(); setPassToExtend(karnet); setIsExtendModalOpen(true); }}
                          className="bg-rose-600 hover:bg-rose-700 text-white font-black text-xs px-4 py-2 rounded-xl shrink-0 transition-colors shadow-sm cursor-pointer whitespace-nowrap"
                        >
                          💳 OPŁAĆ RATĘ TERAZ
                        </button>
                      </div>
                    )}
                    <div className="border-t border-slate-100 pt-4 flex flex-wrap justify-end gap-2">
                      {isSuspendedLocal && (
                        <button 
                          onClick={() => { setPassToUnsuspendId(karnet.id.toString()); setIsUnsuspendModalOpen(true); }}
                          className="bg-slate-800 border border-slate-900 text-white hover:bg-slate-900 font-bold text-xs px-4 py-2 rounded-xl transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                        >
                          <span className="text-sm">🔓</span> ODWIEŚ KARNET
                        </button>
                      )}

                      {isContract ? (
                        contractInfo.krokPrzedl ? (
                          <button
                            data-testid="karnet-oplac-przedluzenie"
                            onClick={() => { resetDiscountState(); setPassToExtend(karnet); setIsExtendModalOpen(true); }}
                            className="bg-violet-600 hover:bg-violet-700 border border-violet-700 text-white font-black text-xs px-4 py-2 rounded-xl transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                          >
                            <span className="text-sm">💳</span> {contractInfo.krokPrzedl.etap === 'prorata'
                              ? `OPŁAĆ PRORATĘ (${contractInfo.krokPrzedl.cena.toFixed(2)} PLN)`
                              : `OPŁAĆ RATĘ ${contractInfo.krokPrzedl.rata} NOWEJ UMOWY (${contractInfo.krokPrzedl.cena.toFixed(2)} PLN)`}
                          </button>
                        ) : contractInfo.canActivateBonus ? (
                          <button 
                            onClick={() => { resetDiscountState(); setPassToExtend(karnet); setIsExtendModalOpen(true); }}
                            className="bg-purple-600 hover:bg-purple-700 border border-purple-700 text-white font-black text-xs px-4 py-2 rounded-xl transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                          >
                            <span className="text-sm">🎁</span> AKTYWUJ BONUS (+{contractInfo.totalSuspUsed} DNI)
                          </button>
                        ) : !contractInfo.isFullyPaid ? (
                          <button 
                            onClick={() => { resetDiscountState(); setPassToExtend(karnet); setIsExtendModalOpen(true); }}
                            className={`${isLatePaymentBlocked ? 'bg-rose-600 hover:bg-rose-700 border-rose-700' : 'bg-amber-600 hover:bg-amber-700 border-amber-700'} text-white font-black text-xs px-4 py-2 rounded-xl transition-colors shadow-sm cursor-pointer flex items-center gap-1.5`}
                          >
                            <span className="text-sm">💳</span> {isLatePaymentBlocked ? 'OPŁAĆ ZALEGŁĄ RATĘ' : 'OPŁAĆ KOLEJNĄ RATĘ'}
                          </button>
                        ) : null
                      ) : !isSuspendedLocal ? (
                        isQuantity ? (
                          <button 
                            onClick={() => {
                              resetDiscountState();
                              setSelectedBuyPass(karnet.nazwa);
                              setIsBuyPassModalOpen(true);
                            }}
                            className="bg-blue-600 hover:bg-blue-700 text-white font-black text-xs px-4 py-2 rounded-xl transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                          >
                            <span className="text-sm">🎟️</span> KUP NOWY KARNET
                          </button>
                        ) : czyMedicover(karnet.nazwa) && !medicoverPrzedluzenie(karnet.waznyDo).mozna ? (
                          <span
                            data-testid="medicover-przedluzenie-info"
                            className="bg-slate-50 border border-slate-200 text-slate-600 font-bold text-xs px-4 py-2 rounded-xl"
                          >
                            🕒 {medicoverPrzedluzenie(karnet.waznyDo).powod}
                          </span>
                        ) : (
                          <button 
                            onClick={() => { resetDiscountState(); setPassToExtend(karnet); setIsExtendModalOpen(true); }}
                            className="bg-sky-50 border border-sky-200 text-sky-700 hover:bg-sky-100 hover:border-sky-300 hover:text-sky-900 font-bold text-xs px-4 py-2 rounded-xl transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                          >
                            <span className="text-sm">🕒</span> PRZEDŁUŻ
                          </button>
                        )
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
            </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button 
              onClick={() => { resetDiscountState(); setActivationMode('today'); setSelectedBuyPass(''); setIsBuyPassModalOpen(true); }}
              className="bg-blue-500 hover:bg-blue-600 text-white font-bold text-xs px-5 py-2.5 rounded-full shadow-sm transition-colors cursor-pointer flex items-center gap-2"
            >
              <span className="text-lg leading-none rounded-full bg-white/20 w-4 h-4 flex items-center justify-center">+</span> KUP NOWY KARNET
            </button>
          </div>
        </div>

        {/* SEKCJA: ZARZĄDZANIE ZAWIESZENIAMI */}
        <div className="pt-2">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 gap-2">
            <h2 className="text-[13px] font-black text-slate-400 uppercase tracking-widest">ZARZĄDZANIE ZAWIESZENIAMI</h2>
            <button 
              onClick={() => setIsSuspendInfoModalOpen(true)}
              className="text-sky-600 hover:text-sky-800 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer bg-sky-50 px-3 py-1.5 rounded-lg border border-sky-200"
            >
              <span className="text-base leading-none">ℹ️</span> Zasady zawieszania karnetów
            </button>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-center gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex-1 text-center sm:text-left">
                <h3 className="font-bold text-slate-800 text-sm">Chcesz zamrozić swój karnet?</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Zawieszenie rozpoczyna się najwcześniej od jutra. Na przełomie kwartałów możesz zawiesić karnet nawet do 28 dni (maks. 14 dni na kwartał). Dla umów 12M masz 30 dni w roku, które po 12. racie odbierzesz jako bezpłatne dni bonusowe.
                </p>
              </div>
              {suspendedPasses.length > 0 ? (
                <button 
                  onClick={() => {
                    setPassToUnsuspendId(suspendedPasses[0].id.toString());
                    setIsUnsuspendModalOpen(true);
                  }}
                  className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-6 py-3 rounded-xl shadow-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>🔓</span> ODWIEŚ KARNET
                </button>
              ) : (
                <button 
                  onClick={() => {
                    const isGloballyBlocked = currentUser?.blokadaDo && currentUser?.blokadaDo >= todayStr;
                    const anyPassBlocked = karnetyList.some((k: any) => k.blokadaDo && k.blokadaDo >= todayStr);

                    if (isGloballyBlocked || anyPassBlocked) {
                      showToast('Twój karnet posiada aktywną blokadę. Nie możesz zawiesić zablokowanego karnetu.', 'error');
                      return;
                    }

                    if (activePassesForSuspend.length === 0) {
                      if (karnetyList.some((k: any) => umowaWypowiedziana(k))) {
                        showToast('Umowa jest wypowiedziana – w okresie wypowiedzenia nie można zawiesić karnetu.', 'info');
                        return;
                      }
                      showToast('Nie posiadasz aktualnie aktywnego karnetu, który można by zawiesić.', 'info');
                      return;
                    }
                    setPassToSuspendId(activePassesForSuspend[0].id.toString());
                    setSuspendStartDate(tomorrowStr);
                    setSuspendEndDate(tomorrowStr);
                    setIsSuspendModalOpen(true);
                  }}
                  className="w-full sm:w-auto bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs px-6 py-3 rounded-xl shadow-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>❄️</span> ZAWIEŚ KARNET
                </button>
              )}
            </div>

            {/* TABELA GLOBALNEJ HISTORII ZAWIESZEŃ */}
            <div className="pt-2">
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">Historia Twoich zawieszeń (Konto)</h3>
              {allSuspensions.length === 0 ? (
                <div className="text-xs text-slate-400 italic bg-white p-4 rounded-xl border border-slate-100 text-center">
                  Brak historii zawieszeń na Twoim koncie.
                </div>
              ) : (
                <div className="overflow-x-auto bg-white rounded-xl border border-slate-200 shadow-sm">
                  <table className="w-full text-left border-collapse min-w-max text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                        <th className="py-3.5 px-4">Data Operacji</th>
                        <th className="py-3.5 px-4">Karnet</th>
                        <th className="py-3.5 px-4">Okres zawieszenia</th>
                        <th className="py-3.5 px-4 text-center">Zużyte dni</th>
                        <th className="py-3.5 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {allSuspensions.map((susp: any, idx: number) => {
                        const formattedCreated = susp.utworzono ? new Date(susp.utworzono).toLocaleString('pl-PL', {day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute:'2-digit'}) : '-';
                        const isZakonczone = susp.status === 'zakończone' || susp.status === undefined;

                        return (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="py-3 px-4 font-medium text-slate-500">{formattedCreated}</td>
                            <td className="py-3 px-4 font-bold text-slate-800">{susp.karnetNazwa} {susp.isContract ? '(Umowa 12M)' : ''}</td>
                            <td className="py-3 px-4 text-slate-600">
                              <span className="font-semibold">{susp.od}</span> <span className="text-slate-400">do</span> <span className="font-semibold">{susp.status === 'aktywne' ? susp.planowane_do : susp.do}</span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              {isZakonczone ? (
                                <span className="bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg font-bold border border-slate-200">{susp.dni} dni</span>
                              ) : (
                                <span className="bg-amber-100 text-amber-800 px-2.5 py-1 rounded-lg font-bold border border-slate-200 text-[10px]">Plan. {susp.planowane_dni}</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {isZakonczone ? (
                                <span className="text-emerald-600 font-bold flex items-center justify-end gap-1">
                                  ✅ Zakończone
                                </span>
                              ) : (
                                <span className="text-amber-600 font-bold flex items-center justify-end gap-1">
                                  ⏳ Trwa
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* MODAL ZASAD ZAWIESZEŃ */}
        {isSuspendInfoModalOpen && (
          <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
            <div className="bg-white rounded-[2rem] max-w-md w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-800 uppercase tracking-wide flex items-center gap-2">
                  <span className="text-xl leading-none opacity-80">ℹ️</span> ZASADY ZAWIESZANIA KARNETÓW
                </h3>
                <button onClick={() => setIsSuspendInfoModalOpen(false)} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer text-lg">✕</button>
              </div>
              
              <div className="bg-sky-50/80 p-5 rounded-2xl border border-sky-100 space-y-3 text-xs text-sky-900">
                <p className="font-bold">Limity i zasady zawieszeń dla Twoich karnetów:</p>
                <ul className="list-disc pl-4 space-y-2 font-medium leading-relaxed">
                  <li>
                    <strong>Termin rozpoczęcia:</strong> Zawieszenie można rozpocząć <strong>najwcześniej od jutra</strong> (brak możliwości zawieszenia z dniem dzisiejszym ani wstecz).
                  </li>
                  <li>
                    <strong>Karnety na Umowę 12M:</strong> Przysługuje Ci łącznie <strong>30 dni darmowego zawieszenia</strong> w roku.
                    <div className="mt-1 pl-2 border-l-2 border-sky-300 space-y-1 text-[11px] text-slate-700">
                      <div><strong>Brak przesuwania ważności na bieżąco:</strong> Bieżąca data ważności karnetu pozostaje zawsze do końca opłaconego miesiąca kalendarzowego.</div>
                      <div><strong>Blokada weekendowa:</strong> Nie można zawiesić karnetu wyłącznie na sobotę i/lub niedzielę.</div>
                      <div><strong>Weekend + 1 dzień roboczy:</strong> Z puli 30 dni odliczany jest <strong>tylko 1 dzień</strong> (za dzień roboczy).</div>
                      <div><strong>Weekend + min. 2 dni robocze:</strong> Odliczane są <strong>pełne dni</strong> kalendarzowe.</div>
                    </div>
                    Wszystkie wykorzystane dni zamrożenia po 12. racie zostaną zamienione w <strong>bezpłatny okres bonusowy (0.00 PLN)</strong> przedłużający Twój karnet!
                  </li>
                  <li>
                    <strong>Karnety Standardowe:</strong> Do 14 dni zawieszenia w pojedynczym kwartale.
                    <div className="mt-1 pl-2 border-l-2 border-sky-300 space-y-1 text-[11px] text-slate-700">
                      <div><strong>Zawieszenie na przełomie kwartałów:</strong> Możesz zawiesić karnet <strong>nawet do 28 dni łącznie</strong>, pod warunkiem że w żadnym z kwartałów nie przekroczysz 14 dni (maksymalnie 14 dni w starym kwartale i maksymalnie 14 dni w nowym kwartale).</div>
                    </div>
                  </li>
                  <li><strong>Miesiące wakacyjne (Lipiec / Sierpień):</strong> Możliwość zawieszenia karnetu standardowego 1 raz w miesiącu (do 14 dni). Jeśli karnet był zawieszany w wakacje, zawieszenie we wrześniu nie jest dozwolone.</li>
                  <li><strong>Aktywna blokada konta / karnetu:</strong> Zawieszenie karnetu jest niedozwolone w przypadku aktywnej blokady konta lub braku opłaty ratalnej.</li>
                  <li><strong>Odwieszenie przed czasem:</strong> Karnet możesz odwiesić w dowolnym momencie, a niewykorzystane dni zostaną automatycznie zwrócone do puli.</li>
                </ul>
              </div>

              <div className="flex justify-end pt-2">
                <button onClick={() => setIsSuspendInfoModalOpen(false)} className="bg-[#1e293b] hover:bg-slate-900 text-white font-bold text-xs px-8 py-3 rounded-xl uppercase transition-colors shadow-md cursor-pointer tracking-wider">
                  ZROZUMIAŁEM
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL ODWIESZANIA */}
        {isUnsuspendModalOpen && (
          <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-slate-200">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-black text-sm text-slate-900 uppercase tracking-wider">🔓 Odwieszenie karnetu</h3>
                <button onClick={() => setIsUnsuspendModalOpen(false)} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer text-lg">✕</button>
              </div>
              <div className="space-y-4 text-xs">
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium p-4 rounded-xl leading-relaxed text-center">
                  Czy na pewno chcesz <strong>już dzisiaj</strong> odwiesić swój karnet i wrócić na treningi? <br/><br/>
                  System zakończy stan zawieszenia, a wykorzystane dni zostaną zabezpieczone w puli dni bonusowych do odebrania po zakończeniu umowy.
                </div>
                
                <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
                  <button type="button" onClick={() => setIsUnsuspendModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer">
                    Anuluj
                  </button>
                  <button onClick={handleUnsuspendSubmit} className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-6 py-3 rounded-xl uppercase transition-colors shadow-sm cursor-pointer">
                    Tak, Odwieszam
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MODAL ZAWIESZENIA */}
        {isSuspendModalOpen && (() => {
          const selectedPass = karnetyList.find((k: any) => k.id.toString() === passToSuspendId.toString());
          const isSelectedContract = selectedPass?.isContract12M;
          const breakdown = calculateSuspensionBreakdown(suspendStartDate, suspendEndDate);

          let deductionPreview = breakdown.totalCalendarDays;
          let previewNote = '';

          if (isSelectedContract && breakdown.totalCalendarDays > 0) {
            if (breakdown.weekdaysCount === 0) {
              previewNote = '⚠️ Wybrano wyłącznie weekend! Zawieszenie zostanie zablokowane.';
            } else if (breakdown.weekendDaysCount >= 1 && breakdown.weekdaysCount === 1) {
              deductionPreview = 1;
              previewNote = '✨ Weekend + 1 dzień roboczy: z puli 30 dni zostanie odliczony tylko 1 dzień roboczy.';
            } else if (breakdown.weekendDaysCount >= 1 && breakdown.weekdaysCount >= 2) {
              previewNote = '📅 Weekend + min. 2 dni robocze: odliczone zostaną pełne dni kalendarzowe.';
            }
          }

          return (
            <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
              <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-slate-200">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="font-black text-sm text-slate-900 uppercase tracking-wider">❄️ Zawieszenie karnetu</h3>
                  <button onClick={() => setIsSuspendModalOpen(false)} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer text-lg">✕</button>
                </div>
                
                <form onSubmit={handleSuspendSubmit} className="space-y-4 text-xs">
                  {suspendError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold p-3 rounded-xl text-center leading-relaxed">
                      ⚠️ {suspendError}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 block">Karnet do zawieszenia</label>
                    <select 
                      required
                      value={passToSuspendId} 
                      onChange={(e) => setPassToSuspendId(e.target.value)} 
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-3 font-bold focus:outline-none focus:border-blue-500 cursor-pointer"
                    >
                      {activePassesForSuspend.map((k: any) => (
                        <option key={k.id} value={k.id.toString()}>
                          {k.nazwa} {k.isContract12M ? `(Umowa 12M - Pula: ${k.contractSuspensionDaysLeft ?? 30} dni)` : `(Ważny do ${k.waznyDo})`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 block">Od dnia (najwcześniej jutro) *</label>
                      <input 
                        type="date" 
                        required 
                        min={tomorrowStr} 
                        value={suspendStartDate} 
                        onChange={(e) => setSuspendStartDate(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-3 font-bold focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="font-bold text-slate-700 block">Do dnia (włącznie) *</label>
                      <input 
                        type="date" 
                        required 
                        min={suspendStartDate || tomorrowStr} 
                        value={suspendEndDate} 
                        onChange={(e) => setSuspendEndDate(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-3 font-bold focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  {isSelectedContract && suspendStartDate && suspendEndDate && suspendEndDate >= suspendStartDate && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5 text-[11px]">
                      <div className="flex justify-between text-slate-600">
                        <span>Liczba wybranych dni kalendarzowych:</span>
                        <strong className="text-slate-800">{breakdown.totalCalendarDays} dni</strong>
                      </div>
                      <div className="flex justify-between text-slate-500 text-[10px]">
                        <span>Dni robocze: {breakdown.weekdaysCount} • Dni weekendowe: {breakdown.weekendDaysCount}</span>
                      </div>
                      <div className="flex justify-between text-sky-950 font-bold border-t border-slate-200 pt-1.5 mt-1">
                        <span>Do odliczenia z puli:</span>
                        <span className="font-black text-sky-700">{breakdown.weekdaysCount === 0 ? '0 dni (blokada)' : `${deductionPreview} ${deductionPreview === 1 ? 'dzień' : 'dni'}`}</span>
                      </div>
                      <div className="text-[10px] text-emerald-800 font-bold bg-emerald-50 border border-emerald-200 p-2 rounded-lg mt-1">
                        🔒 Ważność okresu rozliczeniowego nie ulega zmianie i pozostaje do końca miesiąca kalendarzowego. Wykorzystane dni zawieszenia zostaną odebrane jako bezpłatny bonus po 12. racie.
                      </div>
                      {previewNote && (
                        <div className={`text-[10px] font-bold mt-1.5 p-2 rounded-lg ${breakdown.weekdaysCount === 0 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-sky-100/60 text-sky-800'}`}>
                          {previewNote}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
                    <button type="button" onClick={() => setIsSuspendModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer">
                      Anuluj
                    </button>
                    <button type="submit" className="bg-slate-800 hover:bg-slate-900 text-white font-black px-6 py-3 rounded-xl uppercase transition-colors shadow-sm cursor-pointer">
                      Zamroź karnet
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}

        {/* MODAL: POTWIERDZENIE PRZENIESIENIA WEJŚĆ (DLA KARNETÓW ILOŚCIOWYCH) */}
        {isQuantityTransferModalOpen && pendingQuantityPassData && (
          <div className="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
              <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider flex items-center gap-2">
                  <span>🎟</span> ZAKUP NOWEGO KARNETU ILOŚCIOWEGO
                </h3>
                <button 
                  onClick={() => { setIsQuantityTransferModalOpen(false); setPendingQuantityPassData(null); }} 
                  className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer text-lg"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3 text-xs leading-relaxed text-slate-700">
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-amber-900 space-y-2">
                  <div className="font-black text-xs uppercase flex items-center gap-1.5">
                    <span>⚠️</span> Zamknięcie obecnego karnetu
                  </div>
                  <p>
                    Posiadasz aktywny karnet ilościowy, na którym pozostało jeszcze: <strong className="text-amber-950">{pendingQuantityPassData.leftover} {pendingQuantityPassData.leftover === 1 ? 'wejście' : 'wejść'}</strong>.
                  </p>
                  <p>
                    Kupując karnet <strong>{pendingQuantityPassData.selectedBuyPass}</strong>, Twój poprzedni karnet zostanie zastąpiony nowym, a ważność nowego karnetu będzie liczona <strong>od dzisiaj</strong>.
                  </p>
                  <div className="bg-white p-3 rounded-xl border border-amber-300 font-black text-emerald-800 text-center shadow-xs">
                    ✨ Twoje niewykorzystane wejścia ({pendingQuantityPassData.leftover}) zostaną doliczone do nowej puli!
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 italic">
                  W przypadku wypisania się z przyszłych zajęć, na które zapisano się ze starego karnetu, zwrócone wejście również powiększy pulę nowego karnetu.
                </p>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
                <button 
                  type="button" 
                  onClick={() => { setIsQuantityTransferModalOpen(false); setPendingQuantityPassData(null); }} 
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer"
                >
                  Anuluj
                </button>
                <button 
                  type="button" 
                  onClick={() => {
                    setIsQuantityTransferModalOpen(false);
                    setPendingQuantityPassData((prev: any) => ({ ...prev, confirmed: true }));
                    setTimeout(() => {
                      const form = document.getElementById('buy-pass-form') as HTMLFormElement;
                      if (form) form.requestSubmit();
                    }, 50);
                  }} 
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-6 py-3 rounded-xl uppercase transition-colors shadow-sm cursor-pointer"
                >
                  Rozumiem i kupuję
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: PRZEDŁUŻ KARNET / OPŁAĆ RATĘ */}
        {isExtendModalOpen && passToExtend && (() => {
          const isContract = passToExtend.isContract12M;
          const contractInfo = getContractRataInfo(passToExtend);
          const defKarnetu = dostepneKarnety.find(k => k.nazwa === passToExtend.nazwa);
          
          let basePrice = 0;
          if (isContract && passToExtend.cena) {
            basePrice = parseFloat(String(passToExtend.cena).replace(/[^0-9.-]/g, "")) || 0;
          } else if (defKarnetu) {
            basePrice = parseFloat(defKarnetu.cena) || 0;
          } else {
            basePrice = parseFloat((passToExtend.cena || '0').replace(/[^0-9.-]/g, "")) || 0;
          }

          const isBonus13Period = contractInfo.canActivateBonus;
          const krokPrzedl = contractInfo.krokPrzedl;

          if (isBonus13Period) {
            basePrice = 0;
          }
          if (krokPrzedl) {
            basePrice = krokPrzedl.cena;
          }

          const effectiveDiscount = getEffectiveDiscount(currentUser, isContract, basePrice, passToExtend.nazwa);
          const { finalPrice, appliedLabel } = calculateFinalPrice(basePrice, effectiveDiscount, appliedDiscountCode);
          
          const maxRataVal = contractInfo.maxRata || 12;
          const nextRataNum = Math.min(maxRataVal, contractInfo.rataNum + 1);
          const nextRataStr = krokPrzedl ? krokPrzedl.rata : `${nextRataNum} / ${maxRataVal}`;

          const currentWalletNum = Math.max(0, parseFloat((currentUser.Portfel || currentUser.portfel || currentUser.wallet || '0').replace(/[^0-9.-]/g, "")) || 0);
          const walletDeduction = (!isBonus13Period && useWalletFunds && finalPrice > 0) ? Math.min(currentWalletNum, finalPrice) : 0;
          const amountToPayGateway = Math.max(0, finalPrice - walletDeduction);

          return (
            <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
              <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
                <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                  <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">
                    {isBonus13Period 
                      ? '🎁 AKTYWACJA OKRESU BONUSOWEGO Z ZAWIESZENIA'
                      : krokPrzedl
                        ? (krokPrzedl.etap === 'prorata' ? '💳 OPŁAĆ PRORATĘ PRZED NOWĄ UMOWĄ' : `💳 OPŁAĆ RATĘ ${krokPrzedl.rata} NOWEJ UMOWY`)
                      : isContract 
                        ? '💳 OPŁAĆ KOLEJNĄ RATĘ UMOWY 12M' 
                        : '🕒 Przedłuż karnet'}
                  </h3>
                  <button onClick={() => { setIsExtendModalOpen(false); resetDiscountState(); }} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer">✕</button>
                </div>
                <form onSubmit={handleExtendSubmit} className="space-y-4 text-xs">
                  <div className="bg-sky-50 border border-sky-100 rounded-xl p-4 text-sky-900">
                    {isBonus13Period ? (
                      <div className="space-y-1">
                        <span className="font-bold text-purple-900 block text-sm">🎉 Bezpłatny okres bonusowy (+{contractInfo.totalSuspUsed} dni)</span>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          W trakcie trwania umowy wykorzystano łącznie <strong>{contractInfo.totalSuspUsed} dni zawieszenia</strong>. Okres ten zostaje doliczony jako bezpłatne przedłużenie Twojego karnetu.
                        </p>
                      </div>
                    ) : krokPrzedl ? (
                      <div data-testid="oplata-przedluzenia-opis">
                        <span><strong>{krokPrzedl.opis}</strong> – opłacone do {krokPrzedl.waznyDo.split('-').reverse().join('.')}:</span>
                        <strong className="block text-sm mt-1">{passToExtend.przedluzenie?.nazwa || passToExtend.nazwa}</strong>
                      </div>
                    ) : isContract ? (
                      <div>
                        <span>Opłacasz kolejną ratę (<strong>{nextRataStr}</strong>) do końca miesiąca kalendarzowego dla umowy:</span>
                        <strong className="block text-sm mt-1">{passToExtend.nazwa}</strong>
                      </div>
                    ) : (
                      <div>
                        <span>Przedłużasz karnet:</span>
                        <strong className="block text-sm mt-1">{passToExtend.nazwa}</strong>
                      </div>
                    )}
                  </div>

                  {!effectiveDiscount.isPassQualifiedForAmbassador && effectiveDiscount.ambassadorPercent > 0 && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded-xl text-[11px] font-bold">
                      ℹ️ Twój rabat Ambasador ({effectiveDiscount.ambassadorPercent}%) przysługuje wyłącznie na karnet OPEN. Przy tym karnecie obowiązują standardowe zniżki klubowe.
                    </div>
                  )}

                  {!effectiveDiscount.isPassQualifiedForReferee && effectiveDiscount.refereePercent > 0 && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded-xl text-[11px] font-bold">
                      ℹ️ Twój rabat powitalny z polecenia ({effectiveDiscount.refereePercent}%) przysługuje na karnet OPEN. Przy tym karnecie obowiązują standardowe zniżki klubowe.
                    </div>
                  )}

                  {!isBonus13Period && finalPrice > 0 && (
                    <div className="space-y-1 mt-2">
                      <label className="font-bold text-slate-700 block">Masz kod rabatowy?</label>
                      <div className="flex gap-2">
                        <input 
                          type="text" 
                          value={discountCodeInput} 
                          onChange={(e) => setDiscountCodeInput(e.target.value.toUpperCase())}
                          placeholder="Wpisz kod"
                          className="flex-1 bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 focus:outline-none focus:border-blue-500 uppercase font-bold"
                          disabled={!!appliedDiscountCode}
                        />
                        {!appliedDiscountCode ? (
                          <button 
                            onClick={handleApplyDiscountCode} 
                            className="bg-slate-800 hover:bg-slate-900 text-white font-bold px-4 py-2 rounded-xl transition-colors cursor-pointer text-xs"
                          >
                            Zastosuj
                          </button>
                        ) : (
                          <button 
                            onClick={(e) => { e.preventDefault(); resetDiscountState(); }} 
                            className="bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold px-4 py-2 rounded-xl transition-colors cursor-pointer text-xs"
                          >
                            Usuń
                          </button>
                        )}
                      </div>
                      {discountCodeStatus.message && (
                         <div className={`text-[10px] font-bold mt-1 ${discountCodeStatus.type === 'success' ? 'text-emerald-600' : 'text-rose-600'}`}>
                           {discountCodeStatus.message}
                         </div>
                      )}
                    </div>
                  )}

                  {currentWalletNum > 0 && !isBonus13Period && finalPrice > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                      <label className="flex items-center justify-between cursor-pointer">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={useWalletFunds}
                            onChange={(e) => setUseWalletFunds(e.target.checked)}
                            className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                          />
                          <span className="font-bold text-slate-800">
                            Użyj środków z portfela
                          </span>
                        </div>
                        <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg text-[11px]">
                          Dostępne: {currentWalletNum.toFixed(2)} PLN
                        </span>
                      </label>
                      {useWalletFunds && (
                        <div className="text-[11px] text-slate-600 pl-6 space-y-0.5 border-t border-slate-200 pt-2 mt-1">
                          <div className="flex justify-between">
                            <span>Pobranie z portfela:</span>
                            <strong className="text-emerald-700">-{walletDeduction.toFixed(2)} PLN</strong>
                          </div>
                          <div className="flex justify-between text-slate-500">
                            <span>Pozostały stan portfela po operacji:</span>
                            <span>{(currentWalletNum - walletDeduction).toFixed(2)} PLN</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  
                  <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 space-y-1.5 text-[11px]">
                    <div className="flex justify-between text-slate-600">
                      <span>{isBonus13Period ? 'Wartość bonusu:' : isContract ? 'Miesięczna kwota raty:' : 'Cena katalogowa:'}</span>
                      <span className="font-bold">{isBonus13Period || finalPrice === 0 ? '0.00 PLN' : `${basePrice.toFixed(2)} PLN`}</span>
                    </div>
                    {appliedLabel && !isBonus13Period && finalPrice > 0 && (
                      <div className="flex justify-between text-emerald-700 font-bold">
                        <span>Naliczony rabat:</span>
                        <span>{appliedLabel} (-{(basePrice - finalPrice).toFixed(2)} PLN)</span>
                      </div>
                    )}
                    {useWalletFunds && walletDeduction > 0 && !isBonus13Period && (
                      <div className="flex justify-between text-purple-700 font-bold">
                        <span>Pokryto z portfela:</span>
                        <span>-{walletDeduction.toFixed(2)} PLN</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-900 font-black text-xs pt-1 border-t border-amber-200">
                      <span>
                        {isBonus13Period 
                          ? 'Status:' 
                          : finalPrice === 0 
                          ? 'Do zapłaty:' 
                          : amountToPayGateway > 0 
                          ? 'Do zapłaty przez Autopay:' 
                          : 'Do zapłaty (Portfel):'}
                      </span>
                      <span className="text-emerald-700 font-bold">
                        {isBonus13Period 
                          ? 'Bezpłatny' 
                          : finalPrice === 0 
                          ? '0.00 PLN (Bezpłatny)' 
                          : `${amountToPayGateway.toFixed(2)} PLN`}
                      </span>
                    </div>
                  </div>

                  <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                    <button type="button" onClick={() => { setIsExtendModalOpen(false); resetDiscountState(); }} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer">
                      Anuluj
                    </button>
                    <button 
                      type="submit" 
                      disabled={isProcessingPayment}
                      className={`${isBonus13Period ? 'bg-purple-700 hover:bg-purple-800' : 'bg-blue-600 hover:bg-blue-700'} disabled:opacity-50 text-white font-black px-6 py-3 rounded-xl uppercase transition-colors shadow-sm cursor-pointer`}
                    >
                      {isProcessingPayment 
                        ? 'Przetwarzanie...' 
                        : isBonus13Period 
                        ? `AKTYWUJ BONUS +${contractInfo.totalSuspUsed} DNI (0.00 PLN)` 
                        : finalPrice === 0
                        ? 'PRZEDŁUŻ KARNET BEZPŁATNIE (0.00 PLN)'
                        : amountToPayGateway > 0
                        ? `PŁACĘ PRZEZ AUTOPAY (${amountToPayGateway.toFixed(2)} PLN)`
                        : `OPŁAĆ ZE ŚRODKÓW PORTFELA (${finalPrice.toFixed(2)} PLN)`}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}

        {/* MODAL: KUP KARNET */}
        {isBuyPassModalOpen && (() => {
          const selectedPassDef = dostepneKarnety.find(k => k.nazwa === selectedBuyPass);
          const isContract = selectedPassDef?.isContract12M || selectedPassDef?.typ_karnetu === 'Umowa 12 miesięcy';
          
          let basePrice = selectedPassDef ? parseFloat(selectedPassDef.cena) : 0;
          let calculatedFirstPayment = basePrice;
          let contractInfo: any = null;

          if (isContract) {
            contractInfo = calculateContractProRata(basePrice);
            calculatedFirstPayment = contractInfo.proRataFirstMonth;
          }

          const effectiveDiscount = getEffectiveDiscount(currentUser, isContract, calculatedFirstPayment, selectedBuyPass);
          const { finalPrice: discountedPrice, appliedLabel } = calculateFinalPrice(calculatedFirstPayment, effectiveDiscount, appliedDiscountCode);

          const currentWalletNum = Math.max(0, parseFloat((currentUser.Portfel || currentUser.portfel || currentUser.wallet || '0').replace(/[^0-9.-]/g, "")) || 0);
          const walletDeduction = (useWalletFunds && discountedPrice > 0) ? Math.min(currentWalletNum, discountedPrice) : 0;
          const amountToPayGateway = Math.max(0, discountedPrice - walletDeduction);
          // umowa 12M: najpierw podpis online (krok 1), potem zapłata (krok 2)
          const wymagaPodpisu = !!selectedPassDef && (isContract || isContractPassCheck(selectedPassDef));
          const umowaGotowaDoZaplaty = wymagaPodpisu && !!umowaZakupuPodpisana
            && umowaZakupuPodpisana.szczegoly?.nazwa_karnetu === selectedBuyPass
            && moznaZaplacic(umowaZakupuPodpisana);

          return (
            <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
              <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-200">
                <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                  <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">🎟️ Kup / Dodaj karnet</h3>
                  <button onClick={() => { setIsBuyPassModalOpen(false); resetDiscountState(); }} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer">✕</button>
                </div>
                <form id="buy-pass-form" onSubmit={handleBuyPassSubmit} className="space-y-4 text-xs">
                  <div className="bg-sky-50 border border-sky-100 rounded-xl p-3 text-sky-900 font-medium">
                    Wybierz karnet z oferty klubu Forma Marzeń.
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Wybierz karnet z cennika *</label>
                    <select
                      required
                      value={selectedBuyPass}
                      onChange={(e) => {
                        setSelectedBuyPass(e.target.value);
                        resetDiscountState();
                      }}
                      className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-3 font-bold focus:outline-none focus:border-blue-500 cursor-pointer text-slate-800"
                    >
                      <option value="" disabled>-- Wybierz karnet --</option>
                      {dostepneKarnetyDoZakupu.map((k: any) => {
                        const kIsContract = k.isContract12M || k.typ_karnetu === 'Umowa 12 miesięcy' || k.typKarnetu === 'Umowa 12 miesięcy';
                        const kBasePrice = parseFloat(k.cena) || 0;
                        
                        let kDisplayPrice = kBasePrice;
                        if (kIsContract) {
                          const kProRata = calculateContractProRata(kBasePrice);
                          kDisplayPrice = kProRata.proRataFirstMonth;
                        }

                        const kEffectiveDisc = getEffectiveDiscount(currentUser, kIsContract, kDisplayPrice, k.nazwa);
                        
                        const kFinalPrice = kEffectiveDisc.percent > 0 
                          ? (kDisplayPrice * (1 - kEffectiveDisc.percent / 100)).toFixed(2)
                          : kDisplayPrice.toFixed(2);

                        const isFreePass = parseFloat(kFinalPrice) === 0;

                        return (
                          <option key={k.id} value={k.nazwa}>
                            {k.nazwa} {isFreePass ? '(Bezpłatny / 0.00 PLN)' : `(Cena: ${kFinalPrice} PLN)`} {kIsContract ? '• Umowa 12M' : ''} {(!isFreePass && kEffectiveDisc.percent > 0) ? `| -${kEffectiveDisc.percent}%` : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {!effectiveDiscount.isPassQualifiedForAmbassador && effectiveDiscount.ambassadorPercent > 0 && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded-xl text-[11px] font-bold">
                      ℹ️ Twój rabat Ambasador ({effectiveDiscount.ambassadorPercent}%) przysługuje wyłącznie na karnet OPEN. Przy tym karnecie obowiązują standardowe zniżki klubowe.
                    </div>
                  )}

                  {!effectiveDiscount.isPassQualifiedForReferee && effectiveDiscount.refereePercent > 0 && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded-xl text-[11px] font-bold">
                      ℹ️ Twój rabat powitalny z polecenia ({effectiveDiscount.refereePercent}%) przysługuje na karnet OPEN. Przy tym karnecie obowiązują standardowe zniżki klubowe.
                    </div>
                  )}

                  {selectedBuyPass && isContract && contractInfo && (
                    <div className="bg-amber-50/80 p-4 rounded-xl border border-amber-200 space-y-2 text-amber-950">
                      <div className="font-black uppercase tracking-wider text-[11px]">Kalkulacja umowy 12 miesięcy:</div>
                      <div className="text-[11px] space-y-1">
                        <div className="flex justify-between">
                          <span>Wyrównanie za bieżący m-c ({contractInfo.remainingDays}/{contractInfo.totalDaysInMonth} dni):</span>
                          <strong>{contractInfo.proRataFirstMonth.toFixed(2)} PLN</strong>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Miesięczna opłata od 1. dnia kolejnego m-ca:</span>
                          <span>{basePrice.toFixed(2)} PLN / m-c</span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Okres pełnej umowy (12 cykli):</span>
                          <span>do {contractInfo.endOfContractStr}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedBuyPass && wymagaPodpisu && (
                    umowaGotowaDoZaplaty ? (
                      <div data-testid="zakup-umowy-podpisana" className="bg-emerald-50 border border-emerald-300 text-emerald-950 p-3 rounded-xl text-[11px] font-bold space-y-0.5">
                        <div>✓ Umowa podpisana {dataICzasPL(umowaZakupuPodpisana?.podpisano_at)}.</div>
                        <div className="font-medium">Krok 2 z 2: zapłać za pierwszy miesiąc do {dataICzasPL(zaplacDo(umowaZakupuPodpisana!))} – potem umowa przepada.</div>
                      </div>
                    ) : (
                      <div data-testid="zakup-umowy-kroki" className="bg-sky-50 border border-sky-200 text-sky-950 p-3 rounded-xl text-[11px] space-y-0.5">
                        <div className="font-black">Krok 1 z 2: podpis umowy online</div>
                        <div className="font-medium">Uzupełnisz dane do umowy, przeczytasz ją i podpiszesz. Krok 2: zapłata za dni do końca miesiąca (masz na nią 3 dni od podpisu). Karnet pojawi się po zapłacie.</div>
                      </div>
                    )
                  )}

                  {selectedBuyPass && selectedPassDef && discountedPrice > 0 && (
                    <div className="space-y-1 mt-2">
                      <label className="font-bold text-slate-700 block">Masz kod rabatowy?</label>
                      <div className="flex gap-2">
                        <input 
                          type="text" 
                          value={discountCodeInput} 
                          onChange={(e) => setDiscountCodeInput(e.target.value.toUpperCase())}
                          placeholder="Wpisz kod"
                          className="flex-1 bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 focus:outline-none focus:border-blue-500 uppercase font-bold"
                          disabled={!!appliedDiscountCode}
                        />
                        {!appliedDiscountCode ? (
                          <button 
                            onClick={handleApplyDiscountCode} 
                            className="bg-slate-800 hover:bg-slate-900 text-white font-bold px-4 py-2 rounded-xl transition-colors cursor-pointer text-xs"
                          >
                            Zastosuj
                          </button>
                        ) : (
                          <button 
                            onClick={(e) => { e.preventDefault(); resetDiscountState(); }} 
                            className="bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold px-4 py-2 rounded-xl transition-colors cursor-pointer text-xs"
                          >
                            Usuń
                          </button>
                        )}
                      </div>
                      {discountCodeStatus.message && (
                         <div className={`text-[10px] font-bold mt-1 ${discountCodeStatus.type === 'success' ? 'text-emerald-600' : 'text-rose-600'}`}>
                           {discountCodeStatus.message}
                         </div>
                      )}
                    </div>
                  )}

                  {selectedBuyPass && selectedPassDef && currentWalletNum > 0 && discountedPrice > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                      <label className="flex items-center justify-between cursor-pointer">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={useWalletFunds}
                            onChange={(e) => setUseWalletFunds(e.target.checked)}
                            className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                          />
                          <span className="font-bold text-slate-800">
                            Użyj środków z portfela
                          </span>
                        </div>
                        <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg text-[11px]">
                          Dostępne: {currentWalletNum.toFixed(2)} PLN
                        </span>
                      </label>
                      {useWalletFunds && (
                        <div className="text-[11px] text-slate-600 pl-6 space-y-0.5 border-t border-slate-200 pt-2 mt-1">
                          <div className="flex justify-between">
                            <span>Pobranie z portfela:</span>
                            <strong className="text-emerald-700">-{walletDeduction.toFixed(2)} PLN</strong>
                          </div>
                          <div className="flex justify-between text-slate-500">
                            <span>Pozostały stan portfela po zakupie:</span>
                            <span>{(currentWalletNum - walletDeduction).toFixed(2)} PLN</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 space-y-1.5 text-[11px]">
                    <div className="flex justify-between text-slate-600">
                      <span>Płatność początkowa:</span>
                      <span className="font-bold">
                        {discountedPrice === 0 ? '0.00 PLN (Bezpłatny)' : `${calculatedFirstPayment.toFixed(2)} PLN`}
                      </span>
                    </div>
                    {appliedLabel && discountedPrice > 0 && (
                      <div className="flex justify-between text-emerald-700 font-bold">
                        <span>Naliczony rabat:</span>
                        <span>{appliedLabel} (-{(calculatedFirstPayment - discountedPrice).toFixed(2)} PLN)</span>
                      </div>
                    )}
                    {useWalletFunds && walletDeduction > 0 && discountedPrice > 0 && (
                      <div className="flex justify-between text-purple-700 font-bold">
                        <span>Pokryto z portfela:</span>
                        <span>-{walletDeduction.toFixed(2)} PLN</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-900 font-black text-xs pt-1 border-t border-amber-200">
                      <span>
                        {discountedPrice === 0 
                          ? 'Do zapłaty:' 
                          : amountToPayGateway > 0 
                          ? 'Do zapłaty przez Autopay:' 
                          : 'Do zapłaty (Portfel):'}
                      </span>
                      <span className="text-emerald-700 font-bold">
                        {discountedPrice === 0 ? '0.00 PLN (Bezpłatny)' : `${amountToPayGateway.toFixed(2)} PLN`}
                      </span>
                    </div>
                  </div>

                  {currentUser?.karnetyKlubowicza?.length > 0 && !isContract && !isQuantityPassCheck(selectedPassDef) && (
                    <div className="space-y-2 pt-2 border-t border-sky-100">
                      <label className="font-bold text-slate-700 block mt-2">Kiedy karnet ma zacząć obowiązywać?</label>
                      <div className="space-y-2">
                        <label className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${activationMode === 'today' ? 'bg-sky-50 border-blue-400' : 'bg-white border-slate-200 hover:border-blue-300'}`}>
                          <input
                            type="radio"
                            name="activationMode"
                            value="today"
                            checked={activationMode === 'today'}
                            onChange={() => setActivationMode('today')}
                            className="w-4 h-4 accent-blue-600 cursor-pointer"
                          />
                          <div className="flex flex-col">
                            <span className="font-bold text-slate-800">Od dzisiaj</span>
                            <span className="text-[10px] text-slate-500">Karnet zostanie aktywowany natychmiast</span>
                          </div>
                        </label>
                        <label className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${activationMode === 'after' ? 'bg-sky-50 border-blue-400' : 'bg-white border-slate-200 hover:border-blue-300'}`}>
                          <input
                            type="radio"
                            name="activationMode"
                            value="after"
                            checked={activationMode === 'after'}
                            onChange={() => setActivationMode('after')}
                            className="w-4 h-4 accent-blue-600 cursor-pointer"
                          />
                          <div className="flex flex-col">
                            <span className="font-bold text-slate-800">Oczekujący</span>
                            <span className="text-[10px] text-slate-500">Zacznie obowiązywać po wygaśnięciu obecnego</span>
                          </div>
                        </label>
                      </div>
                    </div>
                  )}
                  <div className="pt-4 flex justify-end gap-2 border-t border-sky-100">
                    <button type="button" onClick={() => { setIsBuyPassModalOpen(false); resetDiscountState(); }} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl transition-colors cursor-pointer">
                      Anuluj
                    </button>
                    <button 
                      type="submit" 
                      disabled={isProcessingPayment || przygotowujeUmowe}
                      data-testid="kup-karnet-zatwierdz"
                      className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-black px-6 py-3 rounded-xl uppercase transition-colors shadow-sm cursor-pointer"
                    >
                      {isProcessingPayment 
                        ? 'Aktywowanie / Łączenie...' 
                        : przygotowujeUmowe
                        ? 'Przygotowuję umowę...'
                        : wymagaPodpisu && !umowaGotowaDoZaplaty
                        ? 'PODPISZ UMOWĘ (KROK 1 Z 2)'
                        : discountedPrice === 0
                        ? 'DODAJ KARNET DO KONTA (BEZPŁATNY)'
                        : amountToPayGateway > 0 
                        ? `PŁACĘ PRZEZ AUTOPAY (${amountToPayGateway.toFixed(2)} PLN)` 
                        : `OPŁAĆ ZE ŚRODKÓW PORTFELA (${discountedPrice.toFixed(2)} PLN)`}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}

        {/* PODPIS UMOWY KUPOWANEJ W ZAKŁADCE KARNET (KROK 1 Z 2) */}
        {umowaZakupuDoPodpisu && (
          <UmowaPodpis supabase={supabase} umowa={umowaZakupuDoPodpisu} urodziny={currentUser.birthDate || currentUser.Urodziny}
            onPodpisana={u => setUmowaZakupuPodpisana(u)}
            onZamknij={() => setUmowaZakupuDoPodpisu(null)} />
        )}

        {/* TOAST DLA KLUBOWICZA */}
        {toast && (
          <div className="fixed bottom-6 right-6 z-[100] animate-in fade-in slide-in-from-bottom-5 duration-300 pointer-events-none">
            <div className={`px-5 py-4 rounded-2xl shadow-2xl flex items-center gap-3 border ${
              toast.type === 'error'
                ? 'bg-slate-900 border-rose-500/30 text-white'
                : toast.type === 'info'
                ? 'bg-slate-900 border-sky-500/30 text-white'
                : 'bg-slate-900 border-slate-800 text-white'
            }`}>
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 font-black text-sm ${
                toast.type === 'error' ? 'bg-rose-600 text-white' :
                toast.type === 'info' ? 'bg-sky-600 text-white' :
                'bg-emerald-600 text-white'
              }`}>
                {toast.type === 'error' ? '✕' : toast.type === 'info' ? 'ℹ' : '✓'}
              </div>
              <span className="text-xs sm:text-sm font-semibold text-white pr-2">
                {toast.message}
              </span>
            </div>
          </div>
        )}

      </div>
    );
  }

  // PANEL ADMINISTRATORA / TRENERA
  return (
    <div className="max-w-[1700px] mx-auto space-y-6 pb-24 font-sans antialiased relative">
      
      {/* GÓRNY PASEK AKCJI */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-sky-200 p-5 rounded-2xl shadow-sm">
        <h1 className="text-lg font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
          KARNETY
        </h1>
        <div className="flex items-center gap-2">
          <button 
            onClick={handleOpenAdd}
            className="bg-amber-500 hover:bg-amber-600 text-slate-950 px-4 py-2.5 rounded-xl text-xs font-black transition-colors shadow-sm flex items-center gap-2 cursor-pointer"
          >
            <span>+ DODAJ NOWY KARNET</span>
          </button>
          <button className="bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 px-4 py-2.5 rounded-xl text-xs font-bold transition-colors cursor-pointer">
            ❓ POMOC
          </button>
        </div>
      </div>

      {/* TABELA KARNETÓW */}
      <div className="bg-white border border-sky-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-sky-50/70 border-b border-sky-200 text-[11px] font-bold text-sky-900 uppercase tracking-wider">
                <th className="py-3.5 px-4 w-14"></th>
                <th className="py-3.5 px-4">Nazwa</th>
                <th className="py-3.5 px-4">Cena brutto</th>
                <th className="py-3.5 px-4">Typ karnetu</th>
                <th className="py-3.5 px-4">Długość</th>
                <th className="py-3.5 px-4">Dostęp do zajęć</th>
                <th className="py-3.5 px-4">Inne ustawienia</th>
                <th className="py-3.5 px-4">Sprzedaż online</th>
                <th className="py-3.5 px-4 text-center">W użyciu</th>
                <th className="py-3.5 px-4 text-right">Akcje</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sky-100 text-xs">
              {karnety.map((item: any) => (
                <tr key={item.id} className="hover:bg-sky-50/40 transition-colors">
                  <td className="py-4 px-4 text-center">
                    {item.obrazekUrl ? (
                      <div className="w-10 h-10 rounded-lg overflow-hidden border border-sky-200 shadow-sm mx-auto">
                        <img src={item.obrazekUrl} alt={item.nazwa} className="w-full h-full object-cover" />
                      </div>
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-sky-50 border border-sky-200 text-sky-800 flex items-center justify-center text-lg mx-auto">
                        🎟️
                      </div>
                    )}
                  </td>
                  <td className="py-4 px-4">
                    <div className="font-bold text-slate-900 text-sm">
                      {item.nazwa}
                      {item.isContract12M && (
                        <span className="ml-2 bg-amber-100 text-amber-900 text-[9px] px-2 py-0.5 rounded font-black uppercase inline-block">Umowa 12M</span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400">Utworzony: {item.utworzony}</div>
                  </td>
                  <td className="py-4 px-4 font-bold text-slate-800">
                    {Number(item.cena).toFixed(2)} PLN
                    <div className="text-[10px] font-normal text-slate-500">VAT: {item.stawkaVat} (B)</div>
                  </td>
                  <td className="py-4 px-4 font-medium text-sky-900">
                    {item.typKarnetu}
                  </td>
                  <td className="py-4 px-4 font-medium text-slate-700">
                    {item.limitCzasowy}
                  </td>
                  <td className="py-4 px-4 text-slate-600 text-[11px]">
                    <div>• Dostęp do zajęć: <strong className="text-slate-900">{item.dostepDo}</strong></div>
                    {item.dostepDo === 'określonych zajęć' && item.zaznaczoneZajecia?.length > 0 && (
                      <div className="text-[10px] text-sky-800 mt-0.5">({item.zaznaczoneZajecia.join(', ')})</div>
                    )}
                  </td>
                  <td className="py-4 px-4 text-slate-600 text-[11px] space-y-0.5">
                    <div>• Dzienny limit: {item.dziennyLimit === 'Niestandardowy' ? `${item.niestandardowyDziennyIlosc} dziennie` : item.dziennyLimit}</div>
                    <div>• Tygodniowy limit: {item.tygodniowyLimit || 'Bez limitu'}</div>
                    {item.blokujPortfel && (
                      <div className="text-rose-700 font-bold">• Blokada portfela: &lt; {item.portfelPrógKwota} PLN</div>
                    )}
                  </td>
                  <td className="py-4 px-4 text-[11px] space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500">• Rejestracja online:</span> 
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${item.dostepnyOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                        {item.dostepnyOnline ? 'Tak' : 'Nie'}
                      </span>
                    </div>
                  </td>
                  <td className="py-4 px-4 text-center font-bold text-slate-900">{item.wUzyciu || 0}</td>
                  <td className="py-4 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button 
                        onClick={() => handleOpenEdit(item)}
                        className="w-7 h-7 bg-amber-800 hover:bg-amber-900 text-white rounded-lg flex items-center justify-center transition-colors shadow-sm cursor-pointer" 
                        title="Edytuj"
                      >
                        ✏️
                      </button>
                      <button 
                        onClick={() => handleDelete(item.id)}
                        className="w-7 h-7 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg flex items-center justify-center border border-rose-200 transition-colors cursor-pointer" 
                        title="Usuń"
                      >
                        🗑️
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {karnety.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-16 text-center text-slate-400 font-medium">
                    Brak zdefiniowanych karnetów. Kliknij „+ DODAJ NOWY KARNET”, aby dodać swój pierwszy karnet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL DODAWANIA / EDYCJI KARNETU (ADMIN) */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white border border-sky-200 rounded-3xl max-w-3xl w-full p-8 shadow-2xl space-y-6 my-8 max-h-[90vh] overflow-y-auto">
            
            <div className="flex items-center justify-between border-b border-sky-100 pb-4 sticky top-0 bg-white z-10">
              <h3 className="font-black text-sm text-sky-950 uppercase">
                {editingId !== null ? 'Edytuj karnet' : 'Dodaj nowy karnet'}
              </h3>
              <div className="flex items-center gap-3">
                <button 
                  onClick={handleSave}
                  className="bg-amber-800 hover:bg-amber-900 text-white font-black px-6 py-2 rounded-xl text-xs transition-colors shadow-sm cursor-pointer"
                >
                  ZAPISZ
                </button>
                <button type="button" onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer text-base">✕</button>
              </div>
            </div>

            <form onSubmit={handleSave} className="space-y-6 text-xs">
              <div className="space-y-4">
                <h4 className="font-extrabold text-sky-900 uppercase tracking-wider text-[11px] border-b border-sky-100 pb-1">
                  Podstawowe informacje
                </h4>

                <div className="space-y-1">
                  <label className="font-bold text-slate-800 block">Nazwa *</label>
                  <input 
                    type="text"
                    required
                    placeholder="np. OPEN, 10 wejść"
                    value={nazwa}
                    onChange={(e) => setNazwa(e.target.value)}
                    className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500 font-bold"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="font-bold text-slate-800 block">Cena brutto *</label>
                    <div className="flex">
                      <span className="bg-slate-100 border border-r-0 border-sky-200 rounded-l-xl px-3 py-2 text-slate-600 font-bold flex items-center">PLN</span>
                      <input 
                        type="number"
                        step="0.01"
                        required
                        placeholder="0.00"
                        value={cena}
                        onChange={(e) => setCena(e.target.value)}
                        className="w-full bg-sky-50/50 border border-sky-200 rounded-r-xl px-3.5 py-2 text-slate-800 focus:outline-none focus:border-sky-500 font-bold"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-800 block">Stawka VAT</label>
                    <input 
                      type="text"
                      placeholder="np. 8%, 23%, ZW"
                      value={stawkaVat}
                      onChange={(e) => setStawkaVat(e.target.value)}
                      className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 focus:outline-none focus:border-sky-500 font-bold"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-800 block">Typ karnetu *</label>
                  <select 
                    value={typKarnetu}
                    onChange={(e) => setTypKarnetu(e.target.value)}
                    className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 focus:outline-none focus:border-sky-500 font-bold cursor-pointer"
                  >
                    <option value="Na czas">Na czas</option>
                    <option value="Na ilość treningów">Na ilość treningów</option>
                    <option value="Umowa 12 miesięcy">Umowa 12 miesięcy</option>
                  </select>
                </div>

                {typKarnetu === 'Na czas' ? (
                  <div className="grid grid-cols-2 gap-3 bg-sky-50/60 p-4 rounded-2xl border border-sky-200">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-800 block">Ilość *</label>
                      <input 
                        type="number" 
                        min="1"
                        value={czasIlosc}
                        onChange={(e) => setCzasIlosc(e.target.value)}
                        className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 font-bold"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-bold text-slate-800 block">Okres *</label>
                      <select 
                        value={czasJednostka}
                        onChange={(e) => setCzasJednostka(e.target.value)}
                        className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 font-bold cursor-pointer"
                      >
                        <option value="Dzień">Dzień</option>
                        <option value="Miesiąc">Miesiąc</option>
                      </select>
                    </div>
                  </div>
                ) : typKarnetu === 'Na ilość treningów' ? (
                  <div className="bg-sky-50/60 p-4 rounded-2xl border border-sky-200 space-y-4">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-800 block">Ilość treningów *</label>
                      <input 
                        type="number" 
                        min="1"
                        placeholder="np. 10"
                        value={iloscTreningow}
                        onChange={(e) => setIloscTreningow(e.target.value)}
                        className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 font-bold"
                      />
                    </div>

                    <div className="space-y-3 pt-1">
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input 
                          type="checkbox" 
                          checked={dodajLimitCzasowy} 
                          onChange={(e) => setDodajLimitCzasowy(e.target.checked)}
                          className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                        />
                        <span className="font-bold text-slate-900">Dodaj limit czasowy</span>
                      </label>

                      {dodajLimitCzasowy && (
                        <div className="grid grid-cols-2 gap-3 pl-6 pt-1">
                          <div className="space-y-1">
                            <label className="font-bold text-slate-700 block">Ilość *</label>
                            <input 
                              type="number" 
                              min="1"
                              value={limitIlosc}
                              onChange={(e) => setLimitIlosc(e.target.value)}
                              className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 font-bold"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="font-bold text-slate-700 block">Okres *</label>
                            <select 
                              value={limitOkres}
                              onChange={(e) => setLimitOkres(e.target.value)}
                              className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 font-bold cursor-pointer"
                            >
                              <option value="Dzień">Dzień</option>
                              <option value="Miesiąc">Miesiąc</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="bg-amber-50 p-4 rounded-2xl border border-amber-200 text-amber-900 space-y-2">
                    <p className="font-bold text-sm">Karnet na umowę cykliczną (12 miesięcy)</p>
                    <p className="text-[11px] leading-relaxed font-medium">
                      Wybór tej opcji oznacza, że karnet podlega pod zasady rozliczeń ratalnych z uwzględnieniem wyrównania za bieżący miesiąc (pro-rata). 
                      Klubowicz z tym karnetem otrzyma do dyspozycji dedykowaną, roczną pulę 30 dni na darmowe zawieszenie (z zabezpieczeniem przed sztucznym zawieszaniem weekendów). Wszystkie wykorzystane dni zamrożenia po 12. racie zostaną zamienione w <strong>bezpłatny okres bonusowy (0.00 PLN)</strong>.
                    </p>
                  </div>
                )}
              </div>

              {/* OGRANICZENIA KARNETU */}
              <div className="space-y-4 pt-2">
                <h4 className="font-extrabold text-sky-900 uppercase tracking-wider text-[11px] border-b border-sky-100 pb-1">
                  Ograniczenia karnetu
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1 relative">
                    <label className="font-bold text-slate-800 block">Dostęp do:</label>
                    <select 
                      value={dostepDo}
                      onChange={(e) => {
                        setDostepDo(e.target.value);
                      }}
                      className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 font-bold cursor-pointer"
                    >
                      <option value="wszystkich zajęć">wszystkich zajęć</option>
                      <option value="określonych zajęć">określonych zajęć</option>
                    </select>

                    {dostepDo === 'określonych zajęć' && (
                      <div className="mt-2 bg-white border border-sky-300 rounded-2xl p-3 shadow-lg space-y-2 max-h-52 overflow-y-auto">
                        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pb-1 border-b border-sky-100">
                          Zaznacz dostępne zajęcia:
                        </div>
                        {dostepneRodzajeZajec.map((zaj: any) => (
                          <label key={zaj.id || zaj.nazwa} className="flex items-center gap-2.5 py-1.5 px-2 hover:bg-sky-50 rounded-xl cursor-pointer transition-colors">
                            <input 
                              type="checkbox" 
                              checked={zaznaczoneZajecia.includes(zaj.nazwa)} 
                              onChange={() => handleToggleZajecie(zaj.nazwa)} 
                              className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                            />
                            <span className="font-semibold text-slate-800 text-xs">{zaj.nazwa}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-800 block">Limit czasowy zapisów:</label>
                    <select 
                      value={limitCzasowyZapisow}
                      onChange={(e) => setLimitCzasowyZapisow(e.target.value)}
                      className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 font-bold cursor-pointer"
                    >
                      <option value="Domyślny (14 dni)">Domyślny (14 dni)</option>
                      <option value="Niestandardowy">Niestandardowy</option>
                    </select>

                    {limitCzasowyZapisow === 'Niestandardowy' && (
                      <div className="mt-3 bg-sky-50/60 p-3.5 rounded-2xl border border-sky-200 space-y-2">
                        <div className="text-[11px] text-slate-600 font-medium">
                          Ile dni przed rozpoczęciem zajęć, klubowicz może się na nie zapisać
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-slate-700 block text-[10px]">Liczba dni *</label>
                          <input 
                            type="number"
                            min="0"
                            value={niestandardowyDni}
                            onChange={(e) => setNiestandardowyDni(e.target.value)}
                            className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 font-bold"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-800 block">Tygodniowy limit zapisów</label>
                    <select 
                      value={tygodniowyLimit}
                      onChange={(e) => setTygodniowyLimit(e.target.value)}
                      className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 font-bold cursor-pointer"
                    >
                      <option value="Bez limitu">Bez limitu</option>
                      <option value="1 na tydzień">1 na tydzień</option>
                      <option value="2 na tydzień">2 na tydzień</option>
                      <option value="3 na tydzień">3 na tydzień</option>
                      <option value="4 na tydzień">4 na tydzień</option>
                      <option value="5 na tydzień">5 na tydzień</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-800 block">Dzienny limit wejść</label>
                    <select 
                      value={dziennyLimit}
                      onChange={(e) => setDziennyLimit(e.target.value)}
                      className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 font-bold cursor-pointer"
                    >
                      <option value="Domyślny (Bez limitu)">Domyślny (Bez limitu)</option>
                      <option value="1 dziennie">1 dziennie</option>
                      <option value="2 dziennie">2 dziennie</option>
                      <option value="Niestandardowy">Niestandardowy</option>
                    </select>

                    {dziennyLimit === 'Niestandardowy' && (
                      <div className="mt-2 space-y-1">
                        <label className="font-bold text-slate-700 block text-[10px]">Wpisz limit dzienny</label>
                        <input 
                          type="number"
                          min="1"
                          value={niestandardowyDziennyIlosc}
                          onChange={(e) => setNiestandardowyDziennyIlosc(e.target.value)}
                          className="w-full bg-white border border-sky-200 rounded-xl px-3.5 py-2 text-slate-800 font-bold"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-3 pt-2">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input 
                      type="checkbox" 
                      checked={blokujPortfel} 
                      onChange={(e) => setBlokujPortfel(e.target.checked)}
                      className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                    />
                    <span className="font-bold text-slate-900">Blokuj zapisy w zależności od stanu portfela</span>
                  </label>

                  {blokujPortfel && (
                    <div className="pl-6 space-y-1">
                      <label className="font-bold text-slate-700 block text-[10px]">Próg zablokowania portfela (PLN)</label>
                      <input 
                        type="number"
                        step="0.01"
                        value={portfelPrógKwota}
                        onChange={(e) => setPortfelPrógKwota(e.target.value)}
                        className="w-40 bg-sky-50/50 border border-sky-200 rounded-xl px-3 py-1.5 text-slate-800 font-bold"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* SPRZEDAŻ ONLINE */}
              <div className="space-y-4 pt-2">
                <h4 className="font-extrabold text-sky-900 uppercase tracking-wider text-[11px] border-b border-sky-100 pb-1">
                  Sprzedaż online
                </h4>

                <div className="space-y-3">
                  <label className="flex items-center justify-between p-3 bg-sky-50/40 rounded-xl border border-sky-100 cursor-pointer">
                    <span className="font-semibold text-slate-800">Karnet dostępny do sprzedaży przy rejestracji online:</span>
                    <input 
                      type="checkbox" 
                      checked={dostepnyOnline} 
                      onChange={(e) => setDostepnyOnline(e.target.checked)}
                      className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between p-3 bg-sky-50/40 rounded-xl border border-sky-100 cursor-pointer">
                    <span className="font-semibold text-slate-800">Klubowicz z tym karnetem, może kupić ten karnet ponownie:</span>
                    <input 
                      type="checkbox" 
                      checked={ponownyZakup} 
                      onChange={(e) => setPonownyZakup(e.target.checked)}
                      className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between p-3 bg-sky-50/40 rounded-xl border border-sky-100 cursor-pointer">
                    <span className="font-semibold text-slate-800">Klubowicz z tym karnetem, może zmienić ten karnet na inny:</span>
                    <input 
                      type="checkbox" 
                      checked={zmianaNaInny} 
                      onChange={(e) => setZmianaNaInny(e.target.checked)}
                      className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between p-3 bg-sky-50/40 rounded-xl border border-sky-100 cursor-pointer">
                    <span className="font-semibold text-slate-800">Klubowicz z innym karnetem, może kupić ten karnet:</span>
                    <input 
                      type="checkbox" 
                      checked={kupInnyKarnet} 
                      onChange={(e) => setKupInnyKarnet(e.target.checked)}
                      className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              {/* WYGLĄD I OPIS */}
              <div className="space-y-4 pt-2">
                <h4 className="font-extrabold text-sky-900 uppercase tracking-wider text-[11px] border-b border-sky-100 pb-1">
                  Wygląd i opis karnetu
                </h4>

                <div className="space-y-2">
                  <label className="font-bold text-slate-800 block">Obrazek</label>
                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handleImageChange} 
                    accept="image/*" 
                    className="hidden" 
                  />
                  <div className="flex items-center gap-3">
                    <button 
                      type="button" 
                      onClick={() => fileInputRef.current?.click()} 
                      className="bg-white hover:bg-sky-50 text-sky-900 px-4 py-2 rounded-xl text-xs font-bold border border-sky-200 shadow-sm cursor-pointer transition-all"
                    >
                      🖼️ Wybierz obrazek
                    </button>
                    {obrazekUrl && (
                      <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-sky-200">
                        <img src={obrazekUrl} alt="Podgląd" className="w-full h-full object-cover" />
                        <button 
                          type="button" 
                          onClick={() => setObrazekUrl(null)} 
                          className="absolute top-0 right-0 bg-rose-600 text-white w-4 h-4 rounded-bl flex items-center justify-center text-[9px] font-bold"
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-800 block">Opis</label>
                  <textarea 
                    rows={3} 
                    placeholder="Opis karnetu..." 
                    value={opis} 
                    onChange={(e) => setOpis(e.target.value)} 
                    className="w-full bg-sky-50/50 border border-sky-200 rounded-xl p-3 text-slate-800 focus:outline-none focus:border-sky-500 font-medium" 
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-sky-100">
                <button 
                  type="button" 
                  onClick={() => setIsModalOpen(false)} 
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl transition-colors cursor-pointer"
                >
                  Anuluj
                </button>
                <button 
                  type="submit" 
                  className="bg-amber-800 hover:bg-amber-900 text-white font-black px-6 py-2.5 rounded-xl transition-colors shadow-sm cursor-pointer"
                >
                  {editingId !== null ? 'ZAKTUALIZUJ' : 'ZAPISZ'}
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* POWIADOMIENIE TOAST DLA ADMINA */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-[100] animate-in fade-in slide-in-from-bottom-5 duration-300 pointer-events-none">
          <div className={`px-5 py-4 rounded-2xl shadow-2xl flex items-center gap-3 border ${
            toast.type === 'error'
              ? 'bg-slate-900 border-rose-500/30 text-white'
              : toast.type === 'info'
              ? 'bg-slate-900 border-sky-500/30 text-white'
              : 'bg-slate-900 border-slate-800 text-white'
          }`}>
            <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 font-black text-sm ${
              toast.type === 'error' ? 'bg-rose-600 text-white' :
              toast.type === 'info' ? 'bg-sky-600 text-white' :
              'bg-emerald-600 text-white'
            }`}>
              {toast.type === 'error' ? '✕' : toast.type === 'info' ? 'ℹ' : '✓'}
            </div>
            <span className="text-xs sm:text-sm font-semibold text-white pr-2">
              {toast.message}
            </span>
          </div>
        </div>
      )}

    </div>
  );
}
