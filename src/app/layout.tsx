"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import "./globals.css";

import AuthGuard from "../components/AuthGuard";
import { supabase } from "./raporty/klienci/supabase";
import { isAdminEmail, exactEmailPattern } from "@/lib/admin";
import { ZAKLADKA_WYNIKI, ZAKLADKA_WYZWANIA } from "@/lib/funkcjeKlubu";
import ClubChat from "../components/ClubChat";
import StraznikWersji from "../components/StraznikWersji";
import DaneDoUmowy from "../components/DaneDoUmowy";
import KontoRodzinne from '@/components/KontoRodzinne';
import KontoRodzinnePasek from '@/components/KontoRodzinnePasek';
import { jestPrzelaczony, wrocNaSwojeKonto } from '@/lib/kontoRodzinne';

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/\-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Bezpieczny parser JSON
const safeJsonParse = (val: any, fallback: any = []) => {
  if (!val) return fallback;
  if (Array.isArray(val)) return val;
  if (typeof val === "object") return val;
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      return parsed !== null ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }
  return fallback;
};

// Normalizacja tekstu do porównań
const cleanStr = (s: string) =>
  (s || "")
    .toLowerCase()
    .replace(/[ę]/g, "e")
    .replace(/[ą]/g, "a")
    .replace(/[ó]/g, "o")
    .replace(/[ś]/g, "s")
    .replace(/[ł]/g, "l")
    .replace(/[żź]/g, "z")
    .replace(/[ć]/g, "c")
    .replace(/[ń]/g, "n")
    .replace(/[\u2010-\u2015\u2212\-_/.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Rozpoznawanie umów 12M
const isContractPassCheck = (item: any): boolean => {
  if (!item) return false;
  if (item?.isContract12M === true || item?.isContract12M === "true") return true;
  const typ = cleanStr(item?.typ_karnetu || item?.typKarnetu || item?.typ || "");
  const nazwa = cleanStr(item?.nazwa || item?.pass || "");
  const rata = String(item?.rata || "");
  return (
    typ.includes("umow") ||
    typ.includes("12") ||
    nazwa.includes("umow") ||
    nazwa.includes("12m") ||
    rata.includes("/ 12") ||
    rata.includes("/12")
  );
};

// Ścisłe parowanie karnetu klubowicza z tabelą bonusową
const isPassMatchingTable = (pass: any, tabela: any): boolean => {
  if (!pass || !tabela) return false;

  const pName = cleanStr(pass.nazwa || pass.pass || "");
  const tName = cleanStr(tabela.nazwa || "");

  if (pName === tName) return true;

  const pIsContract = pName.includes("umow") || isContractPassCheck(pass);
  const tIsContract = tName.includes("umow") || isContractPassCheck(tabela);
  if (pIsContract !== tIsContract) return false;

  const pIs6M =
    pName.includes("6 m") ||
    pName.includes("6m") ||
    pName.includes("pol roku") ||
    pName.includes("pół roku");
  const tIs6M =
    tName.includes("6 m") ||
    tName.includes("6m") ||
    tName.includes("pol roku") ||
    tName.includes("pół roku");
  if (pIs6M !== tIs6M) return false;

  const pIsOpen = pName.includes("open");
  const tIsOpen = tName.includes("open");
  if (pIsOpen && tIsOpen) return true;

  const pIsOgolno = pName.includes("ogolno") || pName.includes("rozciag");
  const tIsOgolno = tName.includes("ogolno") || tName.includes("rozciag");
  if (pIsOgolno && tIsOgolno) return true;

  return false;
};

// Precyzyjny odczyt liczby opłaconych rat z obiektu karnetu
const getInstallmentsFromPass = (pass: any): number => {
  if (!pass) return 0;
  if (pass.rata !== undefined && pass.rata !== null) {
    const raw = String(pass.rata).trim();
    // prorata przed nową umową (podpisane przedłużenie): poprzednia umowa jest opłacona w całości (jak w „Mój bonus”)
    if (/prorata/i.test(raw)) return 12;
    const slashMatch = raw.match(/(\d+)\s*\/\s*(\d+)/);
    if (slashMatch && parseInt(slashMatch[1], 10) > 0) return parseInt(slashMatch[1], 10);
    const singleMatch = raw.match(/(\d+)/);
    if (singleMatch && parseInt(singleMatch[1], 10) > 0) return parseInt(singleMatch[1], 10);
  }

  if (pass.statusTekst) {
    const m = String(pass.statusTekst).match(/rata\s*(\d+)/i) || String(pass.statusTekst).match(/(\d+)\s*\/\s*12/);
    if (m && parseInt(m[1], 10) > 0) return parseInt(m[1], 10);
  }

  const altKeys = ["oplaconeRaty", "oplacone_raty", "raty", "ratyOplacone", "numerRaty", "liczbaRat"];
  for (const k of altKeys) {
    if (pass[k] !== undefined && pass[k] !== null) {
      const val = parseInt(String(pass[k]), 10);
      if (!isNaN(val) && val > 0) return val;
    }
  }

  return 1;
};

// Staż z poprzednich umów przy przedłużeniu (jak w „Mój bonus”); zapisuje go baza
const getStazPoprzedni = (pass: { stazPoprzedni?: unknown } | null | undefined): number => {
  const n = parseInt(String(pass?.stazPoprzedni ?? '0'), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

// Obliczanie ile miesięcy umowy faktycznie rozpoczęło się w kalendarzu (zabezpieczenie przed płatnościami z góry)
const getContractStartedMonths = (pass: any): number => {
  if (!pass) return 1;
  const installments = getInstallmentsFromPass(pass);
  const now = new Date();

  const rawStart = pass.dataRozpoczecia || pass.dataAktywacji || pass.odDnia || pass.dataZakupu || pass.created_at;
  if (rawStart) {
    const sDate = new Date(rawStart);
    if (!isNaN(sDate.getTime())) {
      const diffMs = now.getTime() - sDate.getTime();
      // przedłużona umowa, która jeszcze się nie zaczęła – nowy miesiąc jeszcze się nie liczy (jak w „Mój bonus”)
      if (diffMs < 0 && getStazPoprzedni(pass) > 0) return 0;
      if (diffMs <= 0) return 1;
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      const monthsElapsed = Math.floor(diffDays / 30) + 1;
      return Math.min(installments > 0 ? installments : monthsElapsed, Math.max(1, monthsElapsed));
    }
  }

  if (pass.waznyDo) {
    const [wY, wM, wD] = String(pass.waznyDo).split('-').map(Number);
    if (wY && wM) {
      const instCount = Math.max(1, installments);
      const startMonthIndex = (wM - 1) - instCount;
      const contractStartDate = new Date(wY, startMonthIndex, wD || 1);

      const diffMs = now.getTime() - contractStartDate.getTime();
      if (diffMs <= 0) return 1;
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      const monthsElapsed = Math.floor(diffDays / 30) + 1;
      return Math.min(instCount, Math.max(1, monthsElapsed));
    }
  }

  return Math.max(1, installments);
};

// Długość karnetu w miesiącach
const getPassTotalDurationMonths = (pass: any): number => {
  if (!pass) return 1;
  const pName = cleanStr(pass.nazwa || pass.pass || "");
  if (pName.includes("6 m") || pName.includes("6m") || pName.includes("pol roku") || pName.includes("pół roku")) return 6;
  if (pName.includes("3 m") || pName.includes("3m")) return 3;
  if (pName.includes("rok") || pName.includes("12 m") || pName.includes("12m")) return 12;
  return 1;
};

// Suma dni zawieszenia karnetu
const getPassSuspensionDays = (pass: any): number => {
  if (!pass) return 0;
  const rawHist = pass.historiaZawieszen || pass.historiazawieszen;
  const hist = safeJsonParse(rawHist, []);
  return hist.reduce((sum: number, h: any) => sum + (parseInt(h.dni || h.planowane_dni || "0", 10) || 0), 0);
};

// Obliczanie upływu miesięcy karnetu
const getElapsedMonthsForPass = (pass: any): number => {
  if (!pass || !pass.waznyDo) return 0;
  const totalMonths = getPassTotalDurationMonths(pass);
  if (totalMonths <= 1) return 1;

  const now = new Date();
  const [eY, eM, eD] = String(pass.waznyDo).split("-").map(Number);
  if (!eY || !eM) return 1;

  const suspensionDays = getPassSuspensionDays(pass);
  const expDate = new Date(eY, eM - 1, eD || 1);
  const startDateMs = expDate.getTime() - (totalMonths * 30 * 24 * 60 * 60 * 1000) - (suspensionDays * 24 * 60 * 60 * 1000);

  const activeTimeMs = Math.max(0, (now.getTime() - startDateMs) - (suspensionDays * 24 * 60 * 60 * 1000));
  const activeDays = Math.floor(activeTimeMs / (1000 * 60 * 60 * 24));
  
  const elapsed = Math.max(1, Math.floor(activeDays / 30));
  return Math.min(totalMonths, elapsed);
};

// Pomocnik do wyciągania bieżącego aktywnego karnetu klubowicza
const getActivePassForClient = (passes: any[]): any => {
  if (!Array.isArray(passes) || passes.length === 0) return null;
  const today = new Date().toISOString().split('T')[0];

  const nonArchived = passes.filter(p => p && p.status !== 'archiwalny' && p.archiwalny !== true);
  if (nonArchived.length === 0) return passes[passes.length - 1];

  const validPasses = nonArchived.filter(p => !p.waznyDo || p.waznyDo >= today);
  if (validPasses.length > 0) {
    return validPasses[validPasses.length - 1];
  }

  return nonArchived[nonArchived.length - 1];
};

// Ciągłość ogólna klienta do celów rabatowych
const getClientEffectiveContinuity = (client: any): number => {
  if (!client) return 1;
  const passes = safeJsonParse(client.karnetyKlubowicza || client.KarnetyKlubowicza || client.karnetyklubowicza, []);
  let maxInstallments = 0;
  let maxLongPassMonths = 0;

  passes.forEach((p: any) => {
    if (isContractPassCheck(p)) {
      const inst = getInstallmentsFromPass(p);
      if (inst > maxInstallments) maxInstallments = inst;
    } else {
      const elapsed = getElapsedMonthsForPass(p);
      if (elapsed > maxLongPassMonths) maxLongPassMonths = elapsed;
    }
  });

  const rawContinuity = parseInt(String(client.cyklCiaglosci || client.cyklciaglosci || "1"), 10) || 1;
  return Math.max(rawContinuity, maxInstallments, maxLongPassMonths, 1);
};

const defaultTiersUmowa = [
  { id: 101, levelName: "BRĄZOWY", threshold: 2, unit: "miesiące" },
  { id: 102, levelName: "ZŁOTY", threshold: 6, unit: "miesięcy" },
  { id: 103, levelName: "TRZYNASTY", threshold: 13, unit: "miesięcy" },
  { id: 104, levelName: "OSIEMNASTY", threshold: 18, unit: "miesięcy" }
];

const defaultTiersOpen = [
  { id: 201, levelName: "BRĄZOWY", threshold: 2, unit: "cykle" },
  { id: 202, levelName: "SREBRNY", threshold: 4, unit: "cykle" },
  { id: 203, levelName: "ZŁOTY", threshold: 6, unit: "cykli" }
];

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isAddClientModalOpen, setIsAddClientModalOpen] = useState(false);
  const [activeTabModal, setActiveTabModal] = useState<'klubowicz' | 'gosc' | 'rodzina'>('klubowicz');
  
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  const [showCalendarSettings, setShowCalendarSettings] = useState(false);
  const [calendarAutoSync, setCalendarAutoSync] = useState(false);

  const [appRole, setAppRole] = useState<'admin' | 'trener' | 'klubowicz'>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem('fm_user_role') as any;
      if (saved === 'admin' || saved === 'trener' || saved === 'klubowicz') return saved;
    }
    return 'klubowicz';
  });

  const [isMounted, setIsMounted] = useState(false);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  const [currentClientId, setCurrentClientId] = useState<number | string | null>(null);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profilePhone, setProfilePhone] = useState('-');
  const [profileBirth, setProfileBirth] = useState('');
  // „Dane do umowy” w profilu: widoczne dla każdego klubowicza; rozwinięte, gdy ma umowę (albo już wpisane dane), inaczej zwinięte
  const [profileMaUmowe, setProfileMaUmowe] = useState(false);
  const [profileGender, setProfileGender] = useState('');
  const [profileHeight, setProfileHeight] = useState('');
  const [profileAvatar, setProfileAvatar] = useState<string | null>(null);

  const [headerCartCount, setHeaderCartCount] = useState<number>(0);

  const [hasUnreadInterpretation, setHasUnreadInterpretation] = useState<boolean>(false);
  const [hasUnreadRedukcja, setHasUnreadRedukcja] = useState<boolean>(false);
  const [hasFinishedRedukcjaAwaitingTally, setHasFinishedRedukcjaAwaitingTally] = useState<boolean>(false);
  const [hasUnreadWydarzenia, setHasUnreadWydarzenia] = useState<boolean>(false);
  const [hasUnreadBazaWiedzy, setHasUnreadBazaWiedzy] = useState<boolean>(false);
  const [hasUnreadOdziez, setHasUnreadOdziez] = useState<boolean>(false);
  const [hasUnreadWyzwania, setHasUnreadWyzwania] = useState<boolean>(false);
  const [hasUnreadBonus, setHasUnreadBonus] = useState<boolean>(false);
  const [hasUnreadSklep, setHasUnreadSklep] = useState<boolean>(false);
  const [hasUnreadHyrox, setHasUnreadHyrox] = useState<boolean>(false);

  const [dostepneKarnety, setDostepneKarnety] = useState<any[]>([]);

  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const touchStartY = useRef(0);
  const isPulling = useRef(false);

  const profileMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);
  const pathname = usePathname();
  const router = useRouter();

  const isPublicPage = (() => {
    const cleanPath = (pathname || '').toLowerCase();
    return (
      cleanPath === '/login' || 
      cleanPath.startsWith('/rejestracja') || 
      cleanPath === '/grafik-publiczny' || 
      cleanPath.startsWith('/grafik-publiczny') ||
      cleanPath.startsWith('/umowa-obozu/')
    );
  })();

  const refreshCartCount = () => {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem("fm_shop_cart");
      if (!raw) {
        setHeaderCartCount(0);
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const total = parsed.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0);
        setHeaderCartCount(total);
      } else {
        setHeaderCartCount(0);
      }
    } catch (e) {
      setHeaderCartCount(0);
    }
  };

  useEffect(() => {
    refreshCartCount();

    const handleStorage = (e: StorageEvent) => {
      if (e.key === "fm_shop_cart" || !e.key) {
        refreshCartCount();
      }
    };

    const handleCartUpdate = () => {
      refreshCartCount();
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener("fm_cart_updated", handleCartUpdate);
    const interval = setInterval(refreshCartCount, 1000);

    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("fm_cart_updated", handleCartUpdate);
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (pathname === '/sklep' && typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('koszyk') === 'open') {
        const timer = setTimeout(() => {
          const pageCartBtn = document.querySelector('button[aria-label="Otwórz koszyk"]') as HTMLButtonElement | null;
          if (pageCartBtn) {
            pageCartBtn.click();
            window.history.replaceState({}, '', '/sklep');
          }
        }, 200);
        return () => clearTimeout(timer);
      }
    }
  }, [pathname]);

  useEffect(() => {
    if (pathname === '/sklep' && appRole === 'admin') {
      setHasUnreadSklep(false);
      if (typeof window !== 'undefined') {
        localStorage.setItem('fm_last_seen_shop_order_at', new Date().toISOString());
      }
      supabase
        .from('orders')
        .update({ admin_odczytane: true })
        .eq('admin_odczytane', false)
        .then(() => {});
    }
  }, [pathname, appRole]);

  useEffect(() => {
    const channel = supabase
      .channel('realtime-layout-badges')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, () => {
        if (appRole === 'admin') setHasUnreadSklep(true);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, () => {
        checkAllBadges(currentClientId, profileEmail, appRole);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'klub_redukcja_edycje' }, () => {
        checkAllBadges(currentClientId, profileEmail, appRole);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'klub_badania_krwi' }, () => {
        checkAllBadges(currentClientId, profileEmail, appRole);
      })
      .subscribe();

    const handleFocus = () => {
      checkAllBadges(currentClientId, profileEmail, appRole);
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('hyrox-obejrzane', handleFocus);

    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('hyrox-obejrzane', handleFocus);
    };
  }, [appRole, currentClientId, profileEmail]);

  const checkBonusAdminNotifications = async (role: 'admin' | 'trener' | 'klubowicz', clientId?: number | string | null) => {
    if (typeof window === "undefined") return;

    if (role === 'klubowicz') {
      const isBonusNotif = localStorage.getItem('bonus_has_notification') === 'true';
      setHasUnreadBonus(isBonusNotif);
      return;
    }

    // Weryfikację bonusów klubowiczów prowadzi wyłącznie administrator – trener nie dostaje tej kropki
    if (role !== 'admin') {
      setHasUnreadBonus(false);
      return;
    }

    try {
      const [rulesRes, catalogRes, clientsRes] = await Promise.all([
        supabase.from('club_booking_rules').select('id, bonus_program_active, bonus_verified_tiers').limit(1).maybeSingle(),
        supabase.from('katalog_karnetow').select('*').order('kolejnosc', { ascending: true }).order('id', { ascending: true }),
        supabase.from('klienci').select('*').range(0, 4999)
      ]);

      // Nieudane pobranie (np. chwilowy brak internetu) – wykrzyknik zostaje bez zmian. Bez listy zatwierdzonych
      // bonusów wszyscy wyglądaliby na niezatwierdzonych i wykrzyknik zapalałby się na chwilę bez powodu.
      if (rulesRes.error || catalogRes.error || clientsRes.error || !rulesRes.data) return;

      if (rulesRes.data?.bonus_program_active === false) {
        setHasUnreadBonus(false);
        localStorage.removeItem('bonus_has_notification');
        localStorage.setItem('bonus_pending_count', '0');
        return;
      }

      let verifiedTiers: string[] = [];
      if (rulesRes.data?.bonus_verified_tiers) {
        try {
          verifiedTiers = typeof rulesRes.data.bonus_verified_tiers === 'string'
            ? JSON.parse(rulesRes.data.bonus_verified_tiers)
            : rulesRes.data.bonus_verified_tiers;
        } catch(e) {}
      }

      let localVerified: string[] = [];
      try {
        localVerified = JSON.parse(localStorage.getItem('fm_verified_member_tiers') || '[]');
      } catch(e) {}

      const allVerifiedKeys = new Set([...verifiedTiers.map(String), ...localVerified.map(String)]);

      let karnetyData: Record<string, unknown>[] | null = catalogRes.data;
      if (!karnetyData || karnetyData.length === 0) {
        const fallback = await supabase.from('karnety').select('*').order('id', { ascending: true });
        karnetyData = fallback.data;
      }

      const activeTables = (karnetyData || [])
        .filter((k: any) => {
          let meta: any = {};
          try { meta = JSON.parse(k.inne_ustawienia || '{}'); } catch(e) {}
          return meta.bonus_disabled !== true;
        })
        .map((k: any) => {
          let meta: any = {};
          try { meta = JSON.parse(k.inne_ustawienia || '{}'); } catch(e) {}
          const isContract = isContractPassCheck(k);
          const rawTiers = meta.customTiers && meta.customTiers.length > 0
            ? [...meta.customTiers]
            : (isContract ? defaultTiersUmowa : defaultTiersOpen);
          
          rawTiers.sort((a: any, b: any) => (Number(a.threshold) || 0) - (Number(b.threshold) || 0));

          return {
            id: k.id,
            nazwa: k.nazwa,
            typ_karnetu: k.typ_karnetu,
            customTiers: rawTiers
          };
        });

      let pendingCount = 0;
      const clients = clientsRes.data || [];

      for (const c of clients) {
        const rawKarnety = c.karnetyKlubowicza || c.KarnetyKlubowicza || c.karnetyklubowicza;
        const passes = safeJsonParse(rawKarnety, []);
        if (!passes || passes.length === 0) continue;

        const clientPass = getActivePassForClient(passes);
        if (!clientPass) continue;

        const matchedTable = activeTables.find((t: any) => isPassMatchingTable(clientPass, t));
        if (!matchedTable || !matchedTable.customTiers || matchedTable.customTiers.length === 0) continue;

        if (clientPass.isPassChangedReset || clientPass.changedPassReset) continue;
        if (c.hasLostContinuity === true || c.hasLostContinuity === 'true') continue;

        const isContract = isContractPassCheck(matchedTable) || isContractPassCheck(clientPass);
        let userVal = 1;

        // te same zasady co na stronie „Mój bonus” (calculateMemberProgress) – inaczej wykrzyknik świeci się,
        // a na stronie nie ma nikogo do zatwierdzenia
        const rataN = parseInt((String(clientPass.rata || '').match(/^\s*(\d+)\s*\//) || [])[1] || '0', 10);
        const przedluzenie = clientPass.przedluzenie && typeof clientPass.przedluzenie === 'object';
        if (isContract && przedluzenie && !(rataN > 0 && rataN < 12)) {
          // podpisane przedłużenie przed startem nowej umowy (prorata, bonus, 12 / 12): poprzednia umowa w całości
          userVal = getStazPoprzedni(clientPass) + 12;
        } else if (isContract && getStazPoprzedni(clientPass) > 0) {
          userVal = getStazPoprzedni(clientPass)
            + Math.max(0, Math.min(getInstallmentsFromPass(clientPass), getContractStartedMonths(clientPass)));
        } else if (isContract) {
          const installmentsCount = getInstallmentsFromPass(clientPass);
          const startedMonths = getContractStartedMonths(clientPass);
          let finalMonths = Math.min(installmentsCount, startedMonths);
          if (finalMonths < 1) finalMonths = 1;

          const passHistZaw = safeJsonParse(clientPass.historiaZawieszen || clientPass.historiazawieszen, []);
          const totalSuspendedDays = passHistZaw.reduce((sum: number, hz: any) => sum + (parseInt(hz.dni || hz.planowane_dni || '0', 10) || 0), 0);

          if (installmentsCount <= 12 && finalMonths > 12 && totalSuspendedDays > 0) {
            finalMonths = 12;
          }
          userVal = finalMonths;
        } else {
          const pName = cleanStr(clientPass.nazwa || '');
          const tName = cleanStr(matchedTable.nazwa || '');
          const isEntries = pName.includes('wejs') || tName.includes('wejs') || tName.includes('ilosc');
          if (isEntries) {
            const pocz = parseInt(clientPass.poczatkoweWejsc || clientPass.ilosc_wejsc || '10', 10);
            const poz = parseInt(clientPass.pozostaloWejsc ?? pocz, 10);
            userVal = Math.max(0, pocz - poz);
          } else {
            const elapsedMonths = getElapsedMonthsForPass(clientPass);
            userVal = Math.max(elapsedMonths, 1);
          }
        }

        const unlockedTiers = matchedTable.customTiers.filter((tier: any) => userVal >= Number(tier.threshold));
        if (unlockedTiers.length > 0) {
          const topTier = unlockedTiers[unlockedTiers.length - 1];
          const verificationKey = `${c.id}_${topTier.id}`;
          if (!allVerifiedKeys.has(verificationKey)) {
            pendingCount++;
          }
        }
      }

      const hasPending = pendingCount > 0;
      setHasUnreadBonus(hasPending);
      if (!hasPending) {
        localStorage.removeItem('bonus_has_notification');
        localStorage.setItem('bonus_pending_count', '0');
      } else {
        localStorage.setItem('bonus_has_notification', 'true');
        localStorage.setItem('bonus_pending_count', String(pendingCount));
      }
    } catch (e) {
      console.error("Błąd sprawdzania powiadomień bonusu:", e);
    }
  };

  useEffect(() => {
    const handleBonusUpdate = (e: any) => {
      if (e?.detail && typeof e.detail.count === "number") {
        const hasPending = e.detail.count > 0;
        setHasUnreadBonus(hasPending);
        if (hasPending) {
          localStorage.setItem('bonus_has_notification', 'true');
          localStorage.setItem('bonus_pending_count', String(e.detail.count));
        } else {
          localStorage.removeItem('bonus_has_notification');
          localStorage.setItem('bonus_pending_count', '0');
        }
      } else {
        checkBonusAdminNotifications(appRole, currentClientId);
      }
    };
    window.addEventListener('bonus-notification-update', handleBonusUpdate as EventListener);
    return () => window.removeEventListener('bonus-notification-update', handleBonusUpdate as EventListener);
  }, [appRole, currentClientId]);

  useEffect(() => {
    if (showCalendarSettings && !currentClientId) {
      const fetchClientIdInstantly = async () => {
        const { data: { user } } = await supabase.auth.getUser();
        const email = (user?.email || profileEmail || '').toLowerCase().trim();
        
        // PRYWATNOŚĆ: tylko własny profil (wcześniej cała baza klientów)
        const { data: ownRows } = email
          ? await supabase.from('klienci').select('*').ilike('E-mail', exactEmailPattern(email)).order('id', { ascending: true }).limit(1)
          : { data: [] as any[] };
        let matched: any = ownRows && ownRows.length > 0 ? ownRows[0] : null;
        if (!matched && isAdminEmail(email)) {
          const { data: ownerRows } = await supabase.from('klienci').select('*').ilike('Nazwisko', '%kłaput%').order('id', { ascending: true }).limit(1);
          matched = ownerRows && ownerRows.length > 0 ? ownerRows[0] : null;
        }

        {

          if (matched) {
            setCurrentClientId(matched.id);
            let settings: any = {};
            try {
              settings = typeof matched.ustawienia_kalendarza === 'string'
                ? JSON.parse(matched.ustawienia_kalendarza)
                : (matched.ustawienia_kalendarza || {});
            } catch(e) { settings = {}; }
            setCalendarAutoSync(settings.autoSync ?? false);
          }
        }
      };
      fetchClientIdInstantly();
    }
  }, [showCalendarSettings, currentClientId, profileEmail]);

  const subscribeToPushNotifications = async (clientId: string | number) => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    // konto rodzinne: po przełączeniu na cudze konto powiadomienia zostają u właściciela konta (nie na tym urządzeniu)
    if (jestPrzelaczony()) return;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return;

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();

      if (!subscription) {
        const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
        if (!vapidPublicKey) return;
        const convertedVapidKey = urlBase64ToUint8Array(vapidPublicKey);
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey,
        });
      }

      if (subscription && clientId) {
        await supabase
          .from('klienci')
          .update({ push_subscription: JSON.stringify(subscription) })
          .eq('id', clientId);
      }
    } catch (err) {
      console.error("Błąd powiadomień Push:", err);
    }
  };

  const handleToggleCalendarSync = async (enabled: boolean) => {
    setCalendarAutoSync(enabled);
    if (!currentClientId) return;
    const newSettings = { autoSync: enabled };
    await supabase
      .from('klienci')
      .update({ ustawienia_kalendarza: newSettings })
      .eq('id', currentClientId);
  };

  useEffect(() => {
    const handleTouchStart = (e: TouchEvent) => {
      const isAtTop = mainScrollRef.current ? mainScrollRef.current.scrollTop <= 0 : window.scrollY <= 0;
      if (e.touches.length === 1 && isAtTop) {
        touchStartY.current = e.touches[0].clientY;
        isPulling.current = true;
      } else {
        isPulling.current = false;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isPulling.current || isRefreshing) return;
      const isAtTop = mainScrollRef.current ? mainScrollRef.current.scrollTop <= 0 : window.scrollY <= 0;
      if (!isAtTop) {
        isPulling.current = false;
        setPullDistance(0);
        return;
      }
      const currentY = e.touches[0].clientY;
      const diffY = currentY - touchStartY.current;
      if (diffY > 0) {
        setPullDistance(Math.min(diffY * 0.25, 120));
      } else {
        setPullDistance(0);
      }
    };

    const handleTouchEnd = () => {
      if (!isPulling.current || isRefreshing) return;
      if (pullDistance >= 90) {
        setIsRefreshing(true);
        setPullDistance(85);
        setTimeout(() => { window.location.reload(); }, 400);
      } else {
        setPullDistance(0);
      }
      isPulling.current = false;
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
    };
  }, [pullDistance, isRefreshing]);

  useEffect(() => {
    const handleGesture = (e: Event) => e.preventDefault();
    const handleTouchStart = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault(); };
    let lastTouchEnd = 0;
    const handleTouchEnd = (e: TouchEvent) => {
      const now = Date.now();
      if (now - lastTouchEnd <= 300) e.preventDefault();
      lastTouchEnd = now;
    };

    document.addEventListener('gesturestart', handleGesture, { passive: false });
    document.addEventListener('gesturechange', handleGesture, { passive: false });
    document.addEventListener('gestureend', handleGesture, { passive: false });
    document.addEventListener('touchstart', handleTouchStart, { passive: false });
    document.addEventListener('touchend', handleTouchEnd, { passive: false });

    return () => {
      document.removeEventListener('gesturestart', handleGesture);
      document.removeEventListener('gesturechange', handleGesture);
      document.removeEventListener('gestureend', handleGesture);
      document.removeEventListener('touchstart', handleTouchStart);
      document.removeEventListener('touchend', handleTouchEnd);
    };
  }, []);

  useEffect(() => {
    setIsMounted(true);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.error('Service Worker registration failed:', err);
      });
    }

    const checkAuthAndRole = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        
        if (!user) {
          if (!isPublicPage) {
            router.push('/login');
          } else {
            setIsAuthLoading(false);
          }
          return;
        }

        const userEmail = user.email || '';
        const cleanEmail = userEmail.toLowerCase().trim();
        setProfileEmail(cleanEmail);
        
        // PRYWATNOŚĆ: pobieramy wyłącznie profil zalogowanej osoby (wcześniej cała baza klientów).
        const { data: ownRows } = await supabase
          .from('klienci')
          .select('*')
          .ilike('E-mail', exactEmailPattern(cleanEmail))
          .order('id', { ascending: true })
          .limit(1);

        let klientData: any = ownRows && ownRows.length > 0 ? ownRows[0] : null;

        // Konto właściciela: połączenie z jego profilem klubowicza (jak dotychczas – po nazwisku)
        if (!klientData && isAdminEmail(cleanEmail)) {
          const { data: ownerRows } = await supabase
            .from('klienci')
            .select('*')
            .ilike('Nazwisko', '%kłaput%')
            .order('id', { ascending: true })
            .limit(1);
          klientData = ownerRows && ownerRows.length > 0 ? ownerRows[0] : null;
        }

        let computedRole: 'admin' | 'trener' | 'klubowicz' = 'klubowicz';

        if (klientData) {
          const k = klientData as any;
          setCurrentClientId(k.id);
          if (k.Urodziny) setProfileBirth(k.Urodziny);
          {
            let karnetyProfilu: any[] = [];
            try {
              const surowe = k.karnetyKlubowicza ?? k.karnetyklubowicza;
              karnetyProfilu = typeof surowe === 'string' ? JSON.parse(surowe) : (surowe || []);
            } catch (e) { karnetyProfilu = []; }
            const maUmowe = Array.isArray(karnetyProfilu) && karnetyProfilu.some((kk: any) => kk?.isContract12M === true || String(kk?.nazwa || '').toLowerCase().includes('umowa'));
            if (maUmowe) setProfileMaUmowe(true);
            else {
              supabase.from('dane_do_umowy').select('klient_id').eq('klient_id', k.id).maybeSingle()
                .then(({ data }) => { if (data) setProfileMaUmowe(true); });
            }
          }
          if (k.gender) setProfileGender(k.gender);
          if (k.wzrost !== undefined && k.wzrost !== null) setProfileHeight(k.wzrost.toString());
          if (k['Numer tel.'] && k['Numer tel.'] !== '-') setProfilePhone(k['Numer tel.']);
          if (k.avatarUrl) setProfileAvatar(k.avatarUrl);

          let settings: any = {};
          try {
            settings = typeof k.ustawienia_kalendarza === 'string'
              ? JSON.parse(k.ustawienia_kalendarza)
              : (k.ustawienia_kalendarza || {});
          } catch(e) { settings = {}; }
          setCalendarAutoSync(settings.autoSync ?? false);

          subscribeToPushNotifications(k.id);
        }

        if (cleanEmail === 'maciejklaput@gmail.com' || cleanEmail === 'maciejklaput@icloud.com') {
          computedRole = 'admin';
          setAppRole('admin');
          setProfileName('Maciej Kłaput');
          if (typeof window !== "undefined") {
            localStorage.setItem('fm_user_role', 'admin');
            localStorage.setItem('fm_user_email', cleanEmail);
          }
          if (klientData) subscribeToPushNotifications((klientData as any).id);
        } else {
          const { data: trenerData } = await supabase
            .from('trenerzy')
            .select('*')
            .ilike('email', cleanEmail)
            .maybeSingle();

          if (trenerData) {
            computedRole = 'trener';
            setAppRole('trener');
            if (typeof window !== "undefined") {
              localStorage.setItem('fm_user_role', 'trener');
              localStorage.setItem('fm_user_email', cleanEmail);
            }
            setProfileName(trenerData.imie_nazwisko || (klientData ? `${(klientData as any).Imię} ${(klientData as any).Nazwisko}` : cleanEmail.split('@')[0]));
            if (trenerData.telefon && trenerData.telefon !== '-') setProfilePhone(trenerData.telefon);
          } else {
            computedRole = 'klubowicz';
            setAppRole('klubowicz');
            if (typeof window !== "undefined") {
              localStorage.setItem('fm_user_role', 'klubowicz');
              localStorage.setItem('fm_user_email', cleanEmail);
            }
            if (klientData) {
              const k = klientData as any;
              setProfileName(`${k.Imię || ''} ${k.Nazwisko || ''}`.trim() || cleanEmail.split('@')[0]);
            } else {
              setProfileName(cleanEmail.split('@')[0]);
            }
          }
        }

        await checkAllBadges(klientData ? (klientData as any).id : null, cleanEmail, computedRole);
      } catch (err) {
        console.error("Błąd sprawdzania sesji:", err);
      } finally {
        setIsAuthLoading(false);
      }
    };

    const fetchKarnetyFromSupabase = async () => {
      const { data, error } = await supabase.from('karnety').select('*');
      if (data && !error) {
        const ustrukturyzowaneKarnety = data.map((k: any) => ({
          ...k,
          cena: k.cena_brutto || k.cena || '0.00',
          limitCzasowy: k.dlugosc || k.limitCzasowy || ''
        }));
        setDostepneKarnety(ustrukturyzowaneKarnety);
      }
    };

    if (!isPublicPage) {
      checkAuthAndRole();
      fetchKarnetyFromSupabase();
    } else {
      setIsAuthLoading(false);
    }
  }, [pathname, isPublicPage, router]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && profileEmail) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = async () => {
          const canvas = document.createElement('canvas');
          const MAX_WIDTH = 250; const MAX_HEIGHT = 250;
          let width = img.width; let height = img.height;
          if (width > height) { if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; } }
          else { if (height > MAX_HEIGHT) { width *= MAX_HEIGHT / height; height = MAX_HEIGHT; } }
          canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext('2d'); 
          ctx?.drawImage(img, 0, 0, width, height);
          const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.7);
          setProfileAvatar(compressedDataUrl);
          
          let updateQuery = supabase.from('klienci').update({ avatarUrl: compressedDataUrl });
          if (currentClientId) updateQuery = updateQuery.eq('id', currentClientId);
          else updateQuery = updateQuery.ilike('E-mail', profileEmail.trim());
          await updateQuery;
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    }
  };

  const [formImiwe, setFormImiwe] = useState('');
  const [formNazwisko, setFormNazwisko] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formTelefon, setFormTelefon] = useState('');
  const [formKarnet, setFormKarnet] = useState('');

  const adminMenuSections = [
    {
      title: "Główne",
      items: [
        { href: '/', label: 'Panel główny', icon: '📊' },
        { href: '/raporty/klienci', label: 'Klienci', icon: '👥' },
        { href: '/moje-wyniki', label: 'Wyniki klubowiczów', icon: '🏆' },
        { href: '/moje-zapisy?ranking=true', label: 'Ranking Klubowiczów', icon: '👑' },
        { href: '/analiza-formy', label: 'Analiza formy', icon: '⚖️' },
        { href: '/hyrox', label: 'HYROX', icon: '🏁' },
        { href: '/wydarzenia', label: 'Wydarzenia', icon: '🎯' },
        { href: '/wyzwania', label: 'Wyzwania i Odznaki', icon: '⚔️' },
        { href: '/baza-wiedzy', label: 'Baza wiedzy', icon: '📚' },
        { href: '/twoj-bonus', label: 'Mój bonus', icon: '🎖️' },
        { href: '/sklep', label: 'Sklep', icon: '🛒' },
        { href: '/promocje', label: 'Aktualne promocje', icon: '🎁' },
        { href: '/odziez', label: 'Odzież', icon: '👕' },
      ]
    },
    {
      title: "Raporty",
      items: [
        { href: '/raporty/centrum', label: 'Centrum raportów', icon: '📈' },
        { href: '/raporty/transakcje', label: 'Transakcje', icon: '💳' },
        { href: '/raporty/zajecia-i-zapisy', label: 'Zajęcia i zapisy', icon: '🏋️' },
        { href: '/raporty/automatyczne-zapisy', label: 'Automatyczne zapisy', icon: '⚡' },
        { href: '/raporty/trenerzy', label: 'Trenerzy', icon: '🧢' },
        { href: '/raporty/kalendarz', label: 'Kalendarz ICS', icon: '📅' },
      ]
    },
    {
      title: "Komunikacja",
      items: [
        { href: '/komunikacja/ogloszenia', label: 'Ogłoszenia', icon: '📢' },
        { href: '/komunikacja/historia-powiadomien', label: 'Historia powiadomień', icon: '💬' },
      ]
    },
    {
      title: "Ustawienia",
      items: [
        { href: '/ustawienia/zajecia', label: 'Zajęcia', icon: '⚙️' },
        { href: '/ustawienia/zasady-zapisow', label: 'Zasady zapisów', icon: '📋' },
        { href: '/ustawienia/rodzaje-zajec', label: 'Rodzaje zajęć', icon: '🏷️' },
        { href: '/ustawienia/karnety', label: 'Karnety', icon: '🎟️' },
        { href: '/oferta-karnetow', label: 'Oferta karnetów', icon: '🎫' },
        { href: '/ustawienia/kody-rabatowe', label: 'Kody rabatowe', icon: '🏷️' },
        { href: '/ustawienia/program-ambasador', label: 'Program ambasador', icon: '⭐' },
        { href: '/ustawienia/zespol', label: 'Zespół', icon: '👨‍👧‍👦' },
        { href: '/regulamin', label: 'Regulamin klubu', icon: '📋' },
      ]
    }
  ];

  const klientMenuSections = [
    {
      title: "Główne",
      items: [
        { href: '/', label: 'Strona główna', icon: '🏠' },
        { href: '/karnet', label: 'Mój Karnet', icon: '🎟️' },
        { href: '/twoj-bonus', label: 'Mój bonus', icon: '🎖️' },
        { href: '/moje-zapisy', label: 'Moje zapisy', icon: '📅' },
      ]
    },
    {
      title: "Aktywność",
      items: [
        { href: '/moje-wyniki', label: 'Moje wyniki', icon: '🏆' },
        { href: '/analiza-formy', label: 'Analiza formy', icon: '⚖️' },
        { href: '/hyrox', label: 'HYROX', icon: '🏁' },
        { href: '/wydarzenia', label: 'Wydarzenia', icon: '🎯' },
        { href: '/wyzwania', label: 'Wyzwania i Odznaki', icon: '⚔️' },
        { href: '/baza-wiedzy', label: 'Baza wiedzy', icon: '📚' },
      ]
    },
    {
      title: "Klub i Finanse",
      items: [
        { href: '/odziez', label: 'Odzież', icon: '👕' },
        { href: '/sklep', label: 'Sklep', icon: '🛒' },
        { href: '/oferta-karnetow', label: 'Oferta karnetów', icon: '🎫' },
        { href: '/portfel', label: 'Portfel', icon: '💳' },
        { href: '/ambasador', label: 'Ambasador', icon: '👥' },
        { href: '/promocje', label: 'Aktualne promocje', icon: '🎁' },
        { href: '/regulamin', label: 'Regulamin klubu', icon: '📋' },
      ]
    }
  ];

  const trenerMenuSections = [
    {
      title: "Strefa Trenera",
      items: [
        { href: '/', label: 'Trener (Grafik)', icon: '📅' },
      ]
    },
    {
      title: "Konto Klubowicza",
      items: [
        { href: '/moje-zapisy', label: 'Moje zapisy', icon: '📅' },
        { href: '/moje-wyniki', label: 'Moje wyniki', icon: '🏆' },
        { href: '/analiza-formy', label: 'Analiza formy', icon: '⚖️' },
        { href: '/hyrox', label: 'HYROX', icon: '🏁' },
        { href: '/wydarzenia', label: 'Wydarzenia', icon: '🎯' },
        { href: '/wyzwania', label: 'Wyzwania i Odznaki', icon: '⚔️' },
        { href: '/baza-wiedzy', label: 'Baza wiedzy', icon: '📚' },
        { href: '/odziez', label: 'Odzież', icon: '👕' },
        { href: '/sklep', label: 'Sklep', icon: '🛒' },
        { href: '/oferta-karnetow', label: 'Oferta karnetów', icon: '🎫' },
        { href: '/portfel', label: 'Portfel', icon: '💳' },
        { href: '/ambasador', label: 'Ambasador', icon: '👥' },
        { href: '/promocje', label: 'Aktualne promocje', icon: '🎁' },
        { href: '/regulamin', label: 'Regulamin klubu', icon: '📋' },
      ]
    }
  ];

  // Zakładki schowane włącznikami w src/lib/funkcjeKlubu.ts
  const zakladkaWidoczna = (href: string) =>
    (href !== '/moje-wyniki' || ZAKLADKA_WYNIKI) && (href !== '/wyzwania' || ZAKLADKA_WYZWANIA);
  const activeMenuSections = (appRole === 'admin' 
    ? adminMenuSections 
    : appRole === 'trener' 
      ? trenerMenuSections 
      : klientMenuSections
  ).map(sekcja => ({ ...sekcja, items: sekcja.items.filter(item => zakladkaWidoczna(item.href)) }));

  const hasAnyBadgeInMenu = useMemo(() => {
    return (
      hasUnreadInterpretation ||
      hasUnreadRedukcja ||
      hasFinishedRedukcjaAwaitingTally ||
      hasUnreadWydarzenia ||
      hasUnreadBazaWiedzy ||
      hasUnreadOdziez ||
      hasUnreadWyzwania ||
      hasUnreadBonus ||
      hasUnreadSklep ||
      hasUnreadHyrox
    );
  }, [
    hasUnreadInterpretation,
    hasUnreadRedukcja,
    hasFinishedRedukcjaAwaitingTally,
    hasUnreadWydarzenia,
    hasUnreadBazaWiedzy,
    hasUnreadOdziez,
    hasUnreadWyzwania,
    hasUnreadBonus,
    hasUnreadSklep,
    hasUnreadHyrox
  ]);

  const checkAllBadges = async (cId: number | string | null, email: string, role: 'admin' | 'trener' | 'klubowicz') => {
    if (typeof window === "undefined") return;

    try {
      let bloodUnread = false;
      if (role === 'admin') {
        const { count } = await supabase
          .from('klub_badania_krwi')
          .select('*', { count: 'exact', head: true })
          .or('interpretacja.is.null,interpretacja.eq.""');
        if (count && count > 0) bloodUnread = true;
      } else if (email || cId) {
        let query = supabase.from('klub_badania_krwi').select('id, nowa_interpretacja').eq('nowa_interpretacja', true);
        if (cId) query = query.or(`klient_id.eq.${cId},email_klienta.ilike.${email.trim()}`);
        else query = query.ilike('email_klienta', email.trim());

        const { data: bloodData } = await query;
        if (bloodData && bloodData.length > 0) bloodUnread = true;
      }
      setHasUnreadInterpretation(bloodUnread);

      // HYROX: nowe pliki / DOMS od zawodników (tylko administrator)
      if (role === 'admin') {
        const { data: hz } = await supabase.from('hyrox_zawodnicy').select('nowe_dane_at, obejrzane_at').eq('aktywny', true);
        setHasUnreadHyrox((hz || []).some((r: any) => r.nowe_dane_at && (!r.obejrzane_at || r.nowe_dane_at > r.obejrzane_at)));
      } else {
        setHasUnreadHyrox(false);
      }

      const { data: redukcjeData } = await supabase
        .from('klub_redukcja_edycje')
        .select('id, status, nazwa, data_koniec')
        .in('status', ['zapisy', 'aktywne']);

      if (redukcjeData && redukcjeData.length > 0) {
        const hasUnseenRedukcja = redukcjeData.some(r => !localStorage.getItem(`seen_challenge_${r.id}`));

        const dzisiaj = new Date();
        dzisiaj.setHours(0, 0, 0, 0);

        const hasFinishedAwaiting = role === 'admin' && redukcjeData.some((ed: any) => {
          if (ed.status === 'aktywne' && ed.data_koniec) {
            const endDate = new Date(ed.data_koniec);
            endDate.setHours(0, 0, 0, 0);
            return dzisiaj > endDate;
          }
          return false;
        });

        setHasFinishedRedukcjaAwaitingTally(hasFinishedAwaiting);
        setHasUnreadRedukcja(hasUnseenRedukcja || hasFinishedAwaiting);

        for (const ed of redukcjeData) {
          if (ed.status === 'aktywne' && ed.data_koniec) {
            const endDate = new Date(ed.data_koniec);
            endDate.setHours(0, 0, 0, 0);
            const diffDays = Math.round((endDate.getTime() - dzisiaj.getTime()) / (1000 * 60 * 60 * 24));

            if (diffDays === 10 || diffDays === 5) {
              const alertKey = `redukcja_alert_${ed.id}_${diffDays}d_sent`;
              if (!localStorage.getItem(alertKey)) {
                const chatAlertMsg = `📢 [KOMUNIKAT SYSTEMOWY] Przypomnienie dla uczestników wyzwania "${ed.nazwa}": Do wielkiego finału pozostało już tylko ${diffDays} dni! Pamiętajcie o wcześniejszym umówieniu się z trenerem na finałową analizę składu ciała na maszynie. Powodzenia w walce o podium i nagrody! 🔥💪`;

                try {
                  await supabase.from('czat_wiadomosci').insert([{
                    autor: 'System Forma Marzeń',
                    tresc: chatAlertMsg,
                    is_system: true,
                    created_at: new Date().toISOString()
                  }]);
                } catch (e) {}

                try {
                  await supabase.from('czat').insert([{
                    autor: 'System Forma Marzeń',
                    tresc: chatAlertMsg,
                    is_system: true,
                    created_at: new Date().toISOString()
                  }]);
                } catch (e) {}

                const { data: partData } = await supabase
                  .from('klub_redukcja_uczestnicy')
                  .select('klient_id')
                  .eq('edycja_id', ed.id);

                if (partData && partData.length > 0) {
                  const notifications = partData.map((p: any) => ({
                    klient_id: p.klient_id,
                    tytul: `Wyzwanie Redukcji: Zostało ${diffDays} dni!`,
                    tresc: `Przypomnienie: Do finału wyzwania "${ed.nazwa}" pozostało już tylko ${diffDays} dni! Umów się z trenerem na finałową analizę składu ciała.`,
                    przeczytane: false
                  }));
                  await supabase.from('powiadomienia').insert(notifications);
                }

                localStorage.setItem(alertKey, 'true');
              }
            }
          }
        }
      } else {
        setHasFinishedRedukcjaAwaitingTally(false);
        setHasUnreadRedukcja(false);
      }

      const dzisiajStr = new Date().toISOString().split("T")[0];
      const { data: eventsData } = await supabase
        .from('wydarzenia')
        .select('id, data_od, data_do');

      if (eventsData && eventsData.length > 0) {
        const futureEvents = eventsData.filter((w: any) => {
          const dataKoniec = w.data_do || w.data_od;
          return dataKoniec >= dzisiajStr;
        });
        const hasUnseenEvent = futureEvents.some((w: any) => !localStorage.getItem(`seen_event_${w.id}`));
        // aneks do umowy obozu czeka na mój podpis – wykrzyknik zostaje do podpisania (błąd bazy = brak aneksów)
        let aneksCzeka = false;
        if (role !== 'admin') {
          const { data: aneksyData, error: aneksyError } = await supabase.rpc('wydarzenia_aneksy_do_podpisu');
          aneksCzeka = !aneksyError && Array.isArray(aneksyData) && (aneksyData as { ile?: number | string | null }[]).some(r => Number(r?.ile) > 0);
        }
        setHasUnreadWydarzenia(hasUnseenEvent || aneksCzeka);
      } else {
        setHasUnreadWydarzenia(false);
      }

      let unreadBaza = false;
      if (role === 'admin') {
        const { data: sugData } = await supabase
          .from('sugestie_suplementow')
          .select('id')
          .eq('status', 'oczekujace');
        if (sugData && sugData.length > 0) unreadBaza = true;
      }

      if (!unreadBaza) {
        const [suplRes, sportRes, odzRes, przRes] = await Promise.all([
          supabase.from('suplementy').select('id'),
          supabase.from('baza_sport').select('id'),
          supabase.from('baza_odzywianie').select('id'),
          supabase.from('baza_przepisow').select('id')
        ]);

        const hasUnreadSupl = (suplRes.data || []).some((item: any) => !localStorage.getItem(`seen_supl_${item.id}`));
        const hasUnreadSport = (sportRes.data || []).some((item: any) => !localStorage.getItem(`seen_sport_${item.id}`));
        const hasUnreadOdz = (odzRes.data || []).some((item: any) => !localStorage.getItem(`seen_odz_${item.id}`));
        const hasUnreadPrzepis = (przRes.data || []).some((item: any) => !localStorage.getItem(`seen_przepis_${item.id}`));

        if (hasUnreadSupl || hasUnreadSport || hasUnreadOdz || hasUnreadPrzepis) {
          unreadBaza = true;
        }
      }
      setHasUnreadBazaWiedzy(unreadBaza);

      let unreadOdziez = false;
      if (role === 'admin') {
        const { data: unreadOrders } = await supabase
          .from('odziez_zamowienia')
          .select('id')
          .eq('status_platnosci', 'oplacone')
          .eq('admin_odczytane', false)
          .limit(1);

        if (unreadOrders && unreadOrders.length > 0) {
          unreadOdziez = true;
        }
      } else if (cId) {
        const { data: latestCamp } = await supabase
          .from('odziez_kampanie')
          .select('id')
          .in('status', ['aktywny', 'w_realizacji'])
          .order('created_at', { ascending: false })
          .limit(1);

        if (latestCamp && latestCamp.length > 0) {
          const campId = latestCamp[0].id;
          const { data: viewData } = await supabase
            .from('odziez_wyswietlenia')
            .select('kampania_id')
            .eq('klient_id', cId)
            .eq('kampania_id', campId)
            .maybeSingle();

          if (!viewData) {
            unreadOdziez = true;
          }
        }
      }
      setHasUnreadOdziez(unreadOdziez);

      let unreadWyzwania = false;
      if (!ZAKLADKA_WYZWANIA) {
        // zakładka schowana – nie sprawdzamy wyzwań
      } else if (role === 'admin') {
        const { data: adminChallenges } = await supabase
          .from('klub_wyzwania')
          .select('id')
          .eq('status', 'oczekujace')
          .limit(1);
        if (adminChallenges && adminChallenges.length > 0) {
          unreadWyzwania = true;
        }
      } else if (cId) {
        const { data: userChallenges } = await supabase
          .from('klub_wyzwania')
          .select('id, tworca_id, przeciwnik_id, status, termin_status, data_zaproponowana_przez')
          .or(`tworca_id.eq.${cId},przeciwnik_id.eq.${cId}`)
          .in('status', ['oczekujace', 'aktywne']);

        if (userChallenges && userChallenges.length > 0) {
          const needsAction = userChallenges.some((w: any) => {
            const isOpponentPending = String(w.przeciwnik_id) === String(cId) && w.status === 'oczekujace';
            const isDateProposedByOther = w.status === 'aktywne' && 
              w.termin_status === 'oczekuje' && 
              String(w.data_zaproponowana_przez) !== String(cId);
            return isOpponentPending || isDateProposedByOther;
          });
          if (needsAction) unreadWyzwania = true;
        }
      }
      setHasUnreadWyzwania(unreadWyzwania);

      let unreadShop = false;
      if (role === 'admin') {
        const { data: unreadShopOrders, error: shopOrdersErr } = await supabase
          .from('orders')
          .select('id, created_at, admin_odczytane')
          .or('admin_odczytane.eq.false,admin_odczytane.is.null')
          .order('created_at', { ascending: false })
          .limit(1);

        if (!shopOrdersErr && unreadShopOrders && unreadShopOrders.length > 0) {
          unreadShop = true;
        } else if (shopOrdersErr) {
          const lastSeenOrderAt = localStorage.getItem('fm_last_seen_shop_order_at') || '1970-01-01T00:00:00.000Z';
          const { data: recentOrders } = await supabase
            .from('orders')
            .select('id, created_at')
            .gt('created_at', lastSeenOrderAt)
            .order('created_at', { ascending: false })
            .limit(1);

          if (recentOrders && recentOrders.length > 0) {
            unreadShop = true;
          }
        }
      }
      setHasUnreadSklep(unreadShop);

      await checkBonusAdminNotifications(role, cId);
    } catch (err) {
      console.error("Błąd sprawdzania powiadomień w menu:", err);
    }
  };

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formImiwe.trim() || !formNazwisko.trim()) return;

    const wybrananyObj = dostepneKarnety.find(k => k.nazwa === formKarnet);
    const cenaWartosc = wybrananyObj ? parseFloat(wybrananyObj.cena) : 0;
    const cenaBrutto = wybrananyObj ? `${cenaWartosc.toFixed(2)} PLN` : '0.00 PLN';

    let poczatkoweKarnety: any[] = [];
    if (formKarnet) {
      let dniWażności = 30;
      if (wybrananyObj && wybrananyObj.limitCzasowy) {
        const limit = wybrananyObj.limitCzasowy.toLowerCase();
        if (limit.includes('1 miesiąc') || limit.includes('miesiąc')) dniWażności = 30;
        else if (limit.includes('3 miesiące')) dniWażności = 90;
        else if (limit.includes('6 miesięcy')) dniWażności = 180;
        else if (limit.includes('1 rok')) dniWażności = 365;
        else if (limit.includes('42 dni')) dniWażności = 42;
      }
      
      const dataWygasniecia = new Date();
      dataWygasniecia.setDate(dataWygasniecia.getDate() + dniWażności);
      const dataWygasnieciaStr = dataWygasniecia.toISOString().split('T')[0];

      poczatkoweKarnety.push({
        id: Date.now(),
        nazwa: formKarnet,
        waznyDo: dataWygasnieciaStr,
        cena: cenaBrutto,
        znizkaProcentowa: '',
        rata: '1 / 1',
        statusTekst: `Ważny do: ${dataWygasnieciaStr}`,
        blokadaDo: null,
        powodBlokady: null,
        zawieszonyOd: null,
        zawieszonyDo: null,
        historiaZawieszen: []
      });
    }

    const poczatkowyStanPortfela = -cenaWartosc;
    const poczatkowyStanStr = `${poczatkowyStanPortfela.toFixed(2)} PLN`;
    const newClientId = Date.now();

    const { error } = await supabase.from('klienci').insert([
      {
        id: newClientId,
        Imię: formImiwe,
        Nazwisko: formNazwisko,
        "Numer tel.": formTelefon || '-',
        "E-mail": formEmail || 'brak@email.pl',
        Cena: cenaBrutto,
        Portfel: poczatkowyStanStr,
        Zarejestrowany: new Date().toISOString().split('T')[0],
        karnetyKlubowicza: poczatkoweKarnety
      }
    ]);

    if (!error && formKarnet) {
      await supabase.from('transakcje').insert([{
        klient_id: newClientId,
        typ_operacji: 'zakup_karnetu',
        kwota: -cenaWartosc,
        opis: `Szybki zapis klienta (pasek): ${formKarnet} (Zadłużono portfel)`
      }]);
    }

    if (error) {
      alert("Błąd dodawania klienta: " + error.message);
      return;
    }

    setFormImiwe('');
    setFormNazwisko('');
    setFormEmail('');
    setFormTelefon('');
    setFormKarnet('');
    setIsAddClientModalOpen(false);
    window.location.reload();
  };

  const handleHeaderCartClick = (e: React.MouseEvent) => {
    if (pathname === '/sklep') {
      e.preventDefault();
      const pageCartBtn = document.querySelector('button[aria-label="Otwórz koszyk"]') as HTMLButtonElement | null;
      if (pageCartBtn) {
        pageCartBtn.click();
      } else {
        window.dispatchEvent(new CustomEvent('fm_open_cart'));
      }
    }
  };

  const avatarInitials = profileName
    ? profileName.split(' ').map(n => n[0]).filter(Boolean).join('').substring(0, 2).toUpperCase()
    : 'FM';
    return (
    <html lang="pl">
      <head>
        <title>Forma Marzeń</title>
        <meta name="description" content="Aplikacja do zarządzania Twoim kontem w klubie Forma Marzeń" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
        <meta name="HandheldFriendly" content="true" />

        <link rel="icon" href="/favicon.ico?v=3" sizes="any" />
        <link rel="icon" type="image/png" sizes="32x32" href="/logo.png?v=3" />
        <link rel="shortcut icon" href="/favicon.ico?v=3" />
        <link rel="apple-touch-icon" href="/logo.png?v=3" />

        <meta property="og:site_name" content="Forma Marzeń" />
        <meta property="og:title" content="Forma Marzeń - Panel Klubu" />
        <meta property="og:description" content="Klub treningowy i strefa aktywności. Zarządzaj treningami, karnetami i zapisami." />
        <meta property="og:image" content="https://forma-marzen.vercel.app/og-image.png" />
        <meta property="og:image:secure_url" content="https://forma-marzen.vercel.app/og-image.png" />
        <meta property="og:image:type" content="image/png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content="https://forma-marzen.vercel.app" />
        <meta property="og:type" content="website" />

        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Forma Marzeń - Panel Klubu" />
        <meta name="twitter:description" content="Klub treningowy i strefa aktywności. Zarządzaj treningami, karnetami i zapisami." />
        <meta name="twitter:image" content="https://forma-marzen.vercel.app/og-image.png" />

        <link rel="manifest" href="/manifest.json?v=2" />
        
        <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#ffffff" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="Forma Marzeń" />
      </head>

      <body className="min-h-[100dvh] bg-sky-50/50 text-slate-800 flex font-sans antialiased h-[100dvh] overflow-hidden w-full">
        <StraznikWersji />
        {!isMounted || (!isPublicPage && isAuthLoading) ? (
          <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-sky-50/50 text-slate-800 font-sans antialiased h-[100dvh] overflow-hidden">
            <div className="flex flex-col items-center gap-3">
              <div className="w-10 h-10 border-4 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
              <div className="text-sky-950 font-black text-sm tracking-wider uppercase animate-pulse">Forma Marzeń</div>
              <div className="text-slate-500 text-xs font-semibold">Ładowanie profilu...</div>
            </div>
          </div>
        ) : (
          <>
            {/* Wskaźnik Pull-to-refresh */}
            <div 
              className={`fixed top-0 left-0 right-0 z-50 flex items-center justify-center pointer-events-none transition-transform duration-200 ease-out pt-[env(safe-area-inset-top)] ${pullDistance > 15 || isRefreshing ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
              style={{
                transform: `translateY(${pullDistance > 0 ? pullDistance : 0}px)`
              }}
            >
              <div className="bg-sky-950 text-amber-400 px-4 py-2 rounded-full shadow-2xl flex items-center gap-2 border border-sky-800 text-xs font-black">
                <span className={`text-base inline-block ${isRefreshing ? 'animate-spin' : ''}`} style={{ transform: isRefreshing ? 'none' : `rotate(${pullDistance * 4}deg)` }}>
                  {isRefreshing ? '🔄' : '⬇️'}
                </span>
                <span>{isRefreshing ? 'Odświeżanie danych...' : pullDistance >= 90 ? 'Puść, aby odświeżyć' : 'Pociągnij mocniej w dół...'}</span>
              </div>
            </div>

            <AuthGuard>
              {isPublicPage ? (
                <main ref={mainScrollRef} className="flex-1 w-full h-[100dvh] overflow-y-auto bg-slate-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
                  {children}
                </main>
              ) : (
                <>
                  {isMenuOpen && (
                    <div 
                      className="fixed inset-0 bg-slate-950/60 z-40 transition-opacity backdrop-blur-sm"
                      onClick={() => setIsMenuOpen(false)}
                    />
                  )}

                  <aside className={`fixed inset-y-0 left-0 w-64 border-r border-sky-200 bg-white flex flex-col justify-between shrink-0 z-50 transition-transform duration-300 ease-in-out h-[100dvh] overflow-hidden pt-[env(safe-area-inset-top)] ${isMenuOpen ? "translate-x-0" : "-translate-x-full"}`}>
                    <div className="flex-1 overflow-y-auto p-4 space-y-6">
                      <div className="flex items-center justify-between pb-2 px-1 pt-1">
                        <span className="text-sm font-black text-sky-950 uppercase tracking-wider flex items-center flex-wrap">
                          Forma Marzeń 
                          <span className={`text-[9px] px-2 py-0.5 rounded font-bold ml-1 mt-1 ${
                            appRole === 'admin' ? 'bg-amber-500/20 text-amber-800' : 
                            appRole === 'trener' ? 'bg-emerald-500/20 text-emerald-800' : 
                            'bg-sky-500/20 text-sky-800'
                          }`}>
                            {appRole === 'admin' ? 'ADMIN' : appRole === 'trener' ? 'TRENER' : 'KLUBOWICZ'}
                          </span>
                        </span>
                        <button 
                          className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                          onClick={() => setIsMenuOpen(false)}
                        >
                          ✕
                        </button>
                      </div>

                      <nav className="space-y-6">
                        {activeMenuSections.map((section, idx) => (
                          <div key={idx} className="space-y-2">
                            {section.title && (
                              <div className="text-[10px] font-bold text-sky-900/60 uppercase tracking-wider px-3 border-t border-sky-100 pt-3">
                                {section.title}
                              </div>
                            )}
                            <div className="space-y-1">
                              {section.items.map((item) => {
                                const isActive = pathname === item.href.split('?')[0];
                                
                                let showBadge = false;
                                if (item.href === '/analiza-formy') {
                                  const hasPendingForAdmin = (appRole === 'admin' || appRole === 'trener') && hasUnreadInterpretation;
                                  showBadge = (hasUnreadInterpretation && appRole === 'klubowicz') || hasUnreadRedukcja || hasFinishedRedukcjaAwaitingTally || hasPendingForAdmin;
                                } else if (item.href === '/wydarzenia') {
                                  showBadge = hasUnreadWydarzenia;
                                } else if (item.href === '/baza-wiedzy') {
                                  showBadge = hasUnreadBazaWiedzy;
                                } else if (item.href === '/odziez') {
                                  showBadge = hasUnreadOdziez;
                                } else if (item.href === '/wyzwania') {
                                  showBadge = hasUnreadWyzwania;
                                } else if (item.href === '/twoj-bonus') {
                                  showBadge = hasUnreadBonus;
                                } else if (item.href === '/sklep') {
                                  showBadge = hasUnreadSklep && appRole === 'admin';
                                } else if (item.href === '/hyrox') {
                                  showBadge = hasUnreadHyrox && appRole === 'admin';
                                }

                                return (
                                  <Link
                                    key={item.href}
                                    href={item.href}
                                    onClick={() => setIsMenuOpen(false)}
                                    className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all ${
                                      isActive
                                        ? "bg-amber-500 text-slate-950 font-black shadow-sm"
                                        : "text-slate-600 hover:bg-sky-50 hover:text-sky-950"
                                    }`}
                                  >
                                    <div className="flex items-center gap-3 truncate">
                                      <span className="text-sm">{item.icon}</span>
                                      <span className="truncate">{item.label}</span>
                                    </div>
                                    {showBadge && (
                                      <span className="relative flex h-4 w-4 shrink-0 ml-1" data-testid={`menu-kropka-${item.href.replace(/[^a-z]/g, '')}`}>
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                                          !
                                        </span>
                                      </span>
                                    )}
                                  </Link>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </nav>
                    </div>

                    <div className="border-t border-sky-100 p-4 shrink-0 bg-white/95 backdrop-blur-sm pb-[max(1rem,env(safe-area-inset-bottom))]">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full overflow-hidden bg-sky-100 flex items-center justify-center font-bold text-sky-900 text-xs shrink-0 border border-amber-500 shadow-sm">
                          {profileAvatar ? (
                            <img src={profileAvatar} alt="Avatar" className="w-full h-full object-cover" />
                          ) : (
                            <span className="uppercase">{avatarInitials}</span>
                          )}
                        </div>
                        <div className="overflow-hidden min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-900 truncate leading-tight">{profileName || 'Użytkownik'}</div>
                          <div className="text-[10px] text-slate-500 leading-tight mt-0.5">
                            {appRole === 'admin' ? 'Administrator' : appRole === 'trener' ? 'Trener' : 'Klubowicz'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </aside>

                  <div className="flex-1 flex flex-col h-[100dvh] overflow-hidden w-full">
                    {/* Główny nagłówek */}
                    <header className="bg-white border-b border-sky-200 flex items-center justify-between px-4 md:px-6 shrink-0 shadow-sm relative z-20 pt-[env(safe-area-inset-top)] min-h-[calc(4rem+env(safe-area-inset-top))]">
                      <div className="flex items-center gap-3 py-3">
                        <button 
                          className="text-sky-900 hover:text-sky-950 p-2 -ml-2 rounded-lg bg-sky-50 border border-sky-200 cursor-pointer relative"
                          onClick={() => setIsMenuOpen(true)}
                          title="Otwórz menu"
                        >
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 6h16M4 12h16M4 18h16" />
                          </svg>
                          {hasAnyBadgeInMenu && (
                            <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                              <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-rose-600 text-[8px] font-black text-white items-center justify-center shadow">
                                !
                              </span>
                            </span>
                          )}
                        </button>
                        <span className="font-black text-sky-950 text-xs sm:text-sm tracking-wider uppercase">
                          {appRole === 'admin' ? 'Panel Zarządzania' : appRole === 'trener' ? 'Panel Trenera' : 'Strefa Klienta'}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 py-3">
                        {appRole === 'admin' && (
                          <button 
                            onClick={() => setIsAddClientModalOpen(true)}
                            className="bg-amber-500 hover:bg-amber-600 text-slate-950 px-3.5 py-2 rounded-xl text-xs font-black transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer"
                          >
                            <span>+</span>
                            <span className="hidden sm:inline">DODAJ KLUBOWICZA</span>
                          </button>
                        )}

                        {/* Zintegrowana ikona koszyka w nagłówku dla każdego zalogowanego użytkownika */}
                        <div className="relative">
                          <Link 
                            href={pathname === '/sklep' ? '/sklep' : '/sklep?koszyk=open'}
                            onClick={handleHeaderCartClick}
                          >
                            <button 
                              className="w-9 h-9 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 rounded-xl flex items-center justify-center transition-colors relative cursor-pointer" 
                              title={headerCartCount > 0 ? `Koszyk (${headerCartCount})` : "Sklep klubowy"}
                            >
                              🛒
                              {/* Czerwony wykrzyknik dla admina o nowych zamówieniach */}
                              {hasUnreadSklep && appRole === 'admin' ? (
                                <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                                  <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                                    !
                                  </span>
                                </span>
                              ) : headerCartCount > 0 ? (
                                <span className="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-950 font-black text-[10px] min-w-4 h-4 px-1 rounded-full flex items-center justify-center shadow-sm">
                                  {headerCartCount}
                                </span>
                              ) : null}
                            </button>
                          </Link>
                        </div>

                        <div className="relative" ref={profileMenuRef}>
                          <button 
                            onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
                            className="relative group block cursor-pointer focus:outline-none"
                            title="Menu użytkownika"
                          >
                            <div className="w-9 h-9 rounded-full overflow-hidden border-2 border-amber-500 shadow-md bg-sky-100 flex items-center justify-center font-black text-sky-900 text-xs">
                              {profileAvatar ? (
                                <img src={profileAvatar} alt="Profil" className="w-full h-full object-cover" />
                              ) : (
                                <span className="uppercase">{avatarInitials}</span>
                              )}
                            </div>
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 border-2 border-white rounded-full"></span>
                          </button>

                          {isProfileMenuOpen && (
                            <div className="absolute right-0 mt-2 w-56 bg-white border border-sky-200 rounded-2xl shadow-xl py-2 z-50 text-xs animate-in fade-in zoom-in-95 duration-150">
                              <div className="px-4 py-2 border-b border-sky-100">
                                <div className="text-[10px] text-slate-400 font-bold uppercase">Zalogowany klub:</div>
                                <div className="font-black text-sky-950 text-sm">Forma Marzeń</div>
                              </div>
                              <button 
                                onClick={() => {
                                  setIsProfileMenuOpen(false);
                                  setIsProfileModalOpen(true);
                                }}
                                className="w-full text-left px-4 py-2.5 text-slate-700 hover:bg-sky-50 font-bold flex items-center gap-2 transition-colors cursor-pointer"
                              >
                                <span>👤</span> Mój profil
                              </button>
                              <div className="border-t border-sky-100 my-1"></div>
                              <button 
                                onClick={async () => {
                                  setIsProfileMenuOpen(false);
                                  if (typeof window !== "undefined") {
                                    localStorage.removeItem('fm_user_role');
                                    localStorage.removeItem('fm_user_email');
                                  }
                                  // konto rodzinne: najpierw koniec przełączenia (inaczej wylogowanie dotknęłoby konta drugiej osoby)
                                  if (jestPrzelaczony() && !(await wrocNaSwojeKonto(supabase))) {
                                    router.push("/login");
                                    return;
                                  }
                                  await supabase.auth.signOut();
                                  router.push("/login");
                                }}
                                className="w-full text-left px-4 py-2.5 text-rose-600 hover:bg-rose-50 font-bold flex items-center gap-2 transition-colors cursor-pointer"
                              >
                                <span>🚪</span> Wyloguj się
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </header>

                    <KontoRodzinnePasek supabase={supabase} />

                    <main ref={mainScrollRef} className="flex-1 p-4 md:p-8 overflow-y-auto pb-[calc(1rem+env(safe-area-inset-bottom))]">
                      {children}
                    </main>
                  </div>
                </>
              )}
            </AuthGuard>

            {!isPublicPage && <ClubChat />}

            {isAddClientModalOpen && (
              <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
                <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-6 my-8 border border-sky-200 relative">
                  <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                    <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">
                      Dodaj nowego klienta
                    </h3>
                    <button onClick={() => setIsAddClientModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
                  </div>

                  <div className="flex rounded-xl bg-sky-50 p-1 border border-sky-200 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setActiveTabModal('klubowicz')}
                      className={`flex-1 py-2 rounded-lg transition-all cursor-pointer ${activeTabModal === 'klubowicz' ? 'bg-amber-500 text-slate-950 font-black shadow-sm' : 'text-slate-600 hover:text-sky-950'}`}
                    >
                      Klubowicz
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTabModal('gosc')}
                      className={`flex-1 py-2 rounded-lg transition-all cursor-pointer ${activeTabModal === 'gosc' ? 'bg-amber-500 text-slate-950 font-black shadow-sm' : 'text-slate-600 hover:text-sky-950'}`}
                    >
                      Gość
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTabModal('rodzina')}
                      className={`flex-1 py-2 rounded-lg transition-all cursor-pointer ${activeTabModal === 'rodzina' ? 'bg-amber-500 text-slate-950 font-black shadow-sm' : 'text-slate-600 hover:text-sky-950'}`}
                    >
                      Rodzina
                    </button>
                  </div>

                  <form onSubmit={handleSaveClient} className="space-y-4 text-xs">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700 block">Imię *</label>
                        <input 
                          type="text" 
                          required
                          value={formImiwe}
                          onChange={(e) => setFormImiwe(e.target.value)}
                          placeholder="np. Jan"
                          className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700 block">Nazwisko *</label>
                        <input 
                          type="text" 
                          required
                          value={formNazwisko}
                          onChange={(e) => setFormNazwisko(e.target.value)}
                          placeholder="np. Kowalski"
                          className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Adres e-mail</label>
                      <input 
                        type="email" 
                        value={formEmail}
                        onChange={(e) => setFormEmail(e.target.value)}
                        placeholder="jan.kowalski@example.com"
                        className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Numer telefonu</label>
                      <input 
                        type="text" 
                        value={formTelefon}
                        onChange={(e) => setFormTelefon(e.target.value)}
                        placeholder="123 456 789"
                        className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Karnet / Usługa początkowa</label>
                      <select 
                        value={formKarnet}
                        onChange={(e) => setFormKarnet(e.target.value)}
                        className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                      >
                        <option value="">-- Wybierz karnet z bazy --</option>
                        {dostepneKarnety.length > 0 ? (
                          dostepneKarnety.map((karnet) => (
                            <option key={karnet.id} value={karnet.nazwa}>{karnet.nazwa} ({karnet.cena} PLN)</option>
                          ))
                        ) : (
                          <option value="" disabled>Brak karnetów w Ustawienia ➔ Karnety</option>
                        )}
                      </select>
                    </div>

                    <div className="pt-4 flex items-center justify-end gap-2 border-t border-sky-100">
                      <button 
                        type="button" 
                        onClick={() => setIsAddClientModalOpen(false)}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl transition-colors cursor-pointer"
                      >
                        Anuluj
                      </button>
                      <button 
                        type="submit" 
                        className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-6 py-2.5 rounded-xl transition-colors shadow-sm uppercase tracking-wider cursor-pointer"
                      >
                        Zapisz klienta
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {isProfileModalOpen && (
              <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
                <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-6 my-8 border border-sky-200 relative">
                  <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                    <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">
                      {profileName}
                    </h3>
                    <button onClick={() => setIsProfileModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
                  </div>

                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handleImageChange} 
                    accept="image/*" 
                    className="hidden" 
                  />

                  <div className="flex flex-col items-center justify-center space-y-3 pb-2 border-b border-sky-100">
                    <div className="w-24 h-24 rounded-full overflow-hidden border-4 border-amber-500 shadow-md bg-sky-100 flex items-center justify-center text-3xl">
                      {profileAvatar ? (
                        <img src={profileAvatar} alt="Profil" className="w-full h-full object-cover" />
                      ) : (
                        <span className="uppercase">{avatarInitials}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button 
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="bg-rose-950 hover:bg-rose-900 text-white text-xs font-bold px-4 py-2 rounded-xl transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>🖼️</span> Zmień zdjęcie
                      </button>
                      <button 
                        type="button"
                        onClick={() => {
                          setIsProfileModalOpen(false);
                          setShowCalendarSettings(true);
                        }}
                        className="bg-sky-100 hover:bg-sky-200 text-sky-900 text-xs font-bold px-4 py-2 rounded-xl border border-sky-300 transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>📅</span> Kalendarz ICS
                      </button>
                    </div>
                  </div>

                  <div className="space-y-4 text-xs">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Adres e-mail *</label>
                      <input 
                        type="email" 
                        readOnly 
                        value={profileEmail}
                        className="w-full bg-slate-100 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-500 focus:outline-none cursor-not-allowed"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Numer telefonu</label>
                      <input 
                        type="text" 
                        value={profilePhone}
                        onChange={(e) => setProfilePhone(e.target.value)}
                        className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700 block">Płeć</label>
                        <select 
                          value={profileGender}
                          onChange={(e) => setProfileGender(e.target.value)}
                          className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500 cursor-pointer"
                        >
                          <option value="">-- Wybierz płeć --</option>
                          <option value="Mężczyzna">Mężczyzna</option>
                          <option value="Kobieta">Kobieta</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="font-bold text-slate-700 block">Wzrost (cm)</label>
                        <input 
                          type="number" 
                          step="any" 
                          placeholder="np. 175"
                          value={profileHeight}
                          onChange={(e) => setProfileHeight(e.target.value)}
                          className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="font-bold text-slate-700 block">Urodziny</label>
                      <input 
                        type="date" 
                        value={profileBirth}
                        onChange={(e) => setProfileBirth(e.target.value)}
                        className="w-full bg-sky-50/50 border border-sky-200 rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  {currentClientId && (
                    profileMaUmowe ? (
                      <div className="pt-4 border-t border-sky-100">
                        <DaneDoUmowy supabase={supabase} klientId={currentClientId} urodziny={profileBirth} tryb="klubowicz" />
                      </div>
                    ) : (
                      <details data-testid="dane-umowy-zwiniete" className="pt-4 border-t border-sky-100 group">
                        <summary className="cursor-pointer list-none flex items-center justify-between gap-2">
                          <span className="font-black text-xs text-slate-500 uppercase tracking-wider">🪪 Dane do umowy</span>
                          <span className="text-[11px] text-slate-400 font-semibold">potrzebne tylko do umowy 12M <span className="group-open:hidden">▸</span><span className="hidden group-open:inline">▾</span></span>
                        </summary>
                        <div className="pt-3">
                          <DaneDoUmowy supabase={supabase} klientId={currentClientId} urodziny={profileBirth} tryb="klubowicz" />
                        </div>
                      </details>
                    )
                  )}

                  {/* Konto rodzinne – prośby o dostęp do kont innych osób i dostęp do mojego konta */}
                  {currentClientId && <KontoRodzinne supabase={supabase} tryb="klubowicz" />}

                  <div className="pt-4 flex items-center justify-end gap-2 border-t border-sky-100">
                    <button 
                      type="button"
                      onClick={() => setIsProfileModalOpen(false)}
                      className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl transition-colors cursor-pointer"
                    >
                      Anuluj
                    </button>
                    <button 
                      type="submit"
                      onClick={async () => {
                        const cleanEmail = (profileEmail || '').trim();
                        if (!cleanEmail) {
                          alert("Brak adresu e-mail.");
                          return;
                        }

                        const parsedHeight = profileHeight ? parseFloat(profileHeight) : null;

                        let updateClientQuery = supabase
                          .from('klienci')
                          .update({
                            'Numer tel.': profilePhone,
                            Urodziny: profileBirth,
                            gender: profileGender,
                            wzrost: parsedHeight
                          });

                        if (currentClientId) {
                          updateClientQuery = updateClientQuery.eq('id', currentClientId);
                        } else {
                          updateClientQuery = updateClientQuery.ilike('E-mail', cleanEmail);
                        }

                        const { data: updatedClients, error: clientErr } = await updateClientQuery.select();

                        if (clientErr) {
                          console.error("Błąd zapisu profilu klienta:", clientErr);
                          alert("Wystąpił błąd zapisu: " + clientErr.message);
                          return;
                        }

                        if (!updatedClients || updatedClients.length === 0) {
                          const { data: existingClient } = await supabase
                            .from('klienci')
                            .select('id')
                            .ilike('E-mail', cleanEmail)
                            .maybeSingle();

                          if (existingClient) {
                            await supabase
                              .from('klienci')
                              .update({
                                'Numer tel.': profilePhone,
                                Urodziny: profileBirth,
                                gender: profileGender,
                                wzrost: parsedHeight
                              })
                              .eq('id', existingClient.id);
                          }
                        }

                        await supabase
                          .from('trenerzy')
                          .update({ telefon: profilePhone })
                          .ilike('email', cleanEmail);

                        alert("Profil, płeć, wzrost oraz data urodzin zostały zapisane pomyślnie!");
                        setIsProfileModalOpen(false);
                        window.location.reload();
                      }}
                      className="bg-rose-950 hover:bg-rose-900 text-white font-black px-6 py-2.5 rounded-xl transition-colors shadow-sm uppercase tracking-wider cursor-pointer"
                    >
                      Zapisz
                    </button>
                  </div>
                </div>
              </div>
            )}

            {showCalendarSettings && (
              <div className="fixed inset-0 bg-slate-950/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
                <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-6 border border-sky-200 relative">
                  <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                    <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">📅 Synchronizacja kalendarza</h3>
                    <button onClick={() => setShowCalendarSettings(false)} className="text-slate-400 font-bold hover:text-slate-700 cursor-pointer">✕</button>
                  </div>
                  
                  <div className="space-y-4 text-xs text-slate-700">
                    <p>
                      Dzięki integracji możesz automatycznie dodawać swoje treningi do kalendarza w telefonie. Wybierz odpowiedni link w zależności od używanej aplikacji.
                    </p>

                    <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl flex items-center justify-between">
                      <div>
                        <div className="font-bold text-slate-900 text-sm">Auto-synchronizacja</div>
                        <div className="text-[10px] text-slate-500 mt-1">
                          Zapisy będą widoczne w zewnętrznych aplikacjach.
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input 
                          type="checkbox" 
                          className="sr-only peer" 
                          checked={calendarAutoSync}
                          onChange={(e) => handleToggleCalendarSync(e.target.checked)}
                        />
                        <div className="w-11 h-6 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500"></div>
                      </label>
                    </div>

                    {calendarAutoSync && (
                      <div className="space-y-4 pt-2 animate-in fade-in slide-in-from-top-2">
                        {currentClientId ? (
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="font-bold text-slate-900 text-[11px]"> Apple Calendar / iPhone / iPad (webcal):</label>
                              <div className="flex items-center gap-2">
                                <input 
                                  type="text" 
                                  readOnly 
                                  value={`webcal://${typeof window !== 'undefined' ? window.location.host : 'forma-marzen.vercel.app'}/api/calendar?klient_id=${currentClientId}`}
                                  className="flex-1 bg-sky-50 border border-sky-200 rounded-xl px-3.5 py-2 font-mono text-[10px] text-slate-600 focus:outline-none"
                                />
                                <button 
                                  onClick={() => {
                                    const url = `webcal://${typeof window !== 'undefined' ? window.location.host : 'forma-marzen.vercel.app'}/api/calendar?klient_id=${currentClientId}`;
                                    navigator.clipboard.writeText(url);
                                    alert("Link dla Apple (webcal://) skopiowany do schowka!");
                                  }}
                                  className="bg-sky-600 hover:bg-sky-700 text-white font-bold px-3 py-2 rounded-xl transition-colors shrink-0 cursor-pointer text-xs"
                                >
                                  Kopiuj
                                </button>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="font-bold text-slate-900 text-[11px]">🌐 Google Calendar / Outlook / Inne (https):</label>
                              <div className="flex items-center gap-2">
                                <input 
                                  type="text" 
                                  readOnly 
                                  value={`https://${typeof window !== 'undefined' ? window.location.host : 'forma-marzen.vercel.app'}/api/calendar?klient_id=${currentClientId}`}
                                  className="flex-1 bg-sky-50 border border-sky-200 rounded-xl px-3.5 py-2 font-mono text-[10px] text-slate-600 focus:outline-none"
                                />
                                <button 
                                  onClick={() => {
                                    const url = `https://${typeof window !== 'undefined' ? window.location.host : 'forma-marzen.vercel.app'}/api/calendar?klient_id=${currentClientId}`;
                                    navigator.clipboard.writeText(url);
                                    alert("Link standardowy (https://) skopiowany do schowka!");
                                  }}
                                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-2 rounded-xl transition-colors shrink-0 cursor-pointer text-xs"
                                >
                                  Kopiuj
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="text-amber-600 font-bold py-2 text-center animate-pulse">
                            Ładowanie Twojego identyfikatora klienta...
                          </div>
                        )}
                        <p className="text-[10px] text-amber-700 font-medium bg-amber-50 p-2 rounded-lg border border-amber-200 mt-2">
                          Nigdy nie udostępniaj tych linków osobom trzecim. Zawierają one listę Twoich zapisów w klubie.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="pt-4 flex justify-end border-t border-sky-100">
                    <button onClick={() => setShowCalendarSettings(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-6 py-2.5 rounded-xl transition-colors cursor-pointer">
                      Zamknij
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </body>
    </html>
  );
}
