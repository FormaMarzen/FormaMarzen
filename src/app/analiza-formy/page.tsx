"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "../raporty/klienci/supabase";
import { authFetch } from '@/lib/authFetch';
import { zaplacPortfelemPrzezBaze } from '@/lib/portfelZakup';
import { pobierzListeKlientow } from '@/lib/klienciLista';

interface Klient {
  id: number | string;
  Imię: string;
  Nazwisko: string;
  "E-mail": string;
  "Numer tel."?: string;
  Płeć?: string;
  plec?: string;
  gender?: string;
  Urodziny?: string;
  urodziny?: string;
  wzrost?: number | null;
  Wzrost?: number | null;
  "Wzrost (cm)"?: number | null;
  avatarUrl?: string;
  AvatarUrl?: string;
  portfel?: number | null;
}

interface AnalizaFormyWpis {
  id: number;
  created_at: string;
  klient_id: number;
  email_klienta: string;
  data_pomiaru: string;
  miejsce_pomiaru?: string | null;
  wzrost?: number | null;
  obwod_pasa?: number | null;
  klatka?: number | null;
  ramie?: number | null;
  talia?: number | null;
  biodra?: number | null;
  udo?: number | null;
  lydka?: number | null;
  waga: number;
  tkanka_tluszczowa?: number | null;
  miesnie?: number | null;
  kosci?: number | null;
  wiek_metaboliczny?: number | null;
  woda?: number | null;
  tluszcz_wisceralny?: number | null;
  kcal?: number | null;
  bialko?: number | null;
  tluszcz?: number | null;
  weglowodany?: number | null;
  uwagi_trenera?: string | null;
  notatki_klubowicza?: string | null;
}

interface RedukcjaEdycja {
  id: number;
  nazwa: string;
  data_start: string;
  data_koniec: string;
  wpisowe_kwota: number;
  min_uczestnikow?: number;
  opis: string;
  status: 'zapisy' | 'aktywne' | 'zakonczone' | 'anulowane';
}

interface RedukcjaUczestnik {
  id: number;
  edycja_id: number;
  klient_id: number | string;
  oplacone: boolean;
  metoda_platnosci?: 'autopay' | 'gotowka' | 'portfel' | 'inna';
  brak_pomiaru_koncowego?: boolean;
  pokaz_pomiary?: boolean;
  punkty_calkowite: number;
  data_zapisu: string;
  klient?: Klient;
}

interface RedukcjaPomiar {
  id: number;
  edycja_id: number;
  klient_id: number | string;
  etap: 'start' | 'koniec';
  data_pomiaru: string;
  waga_kg: number;
  fat_proc: number;
  muscle_kg: number;
  visceral_level: number;
}

interface RedukcjaWynik {
  ma_start: boolean;
  ma_koniec: boolean;
  punkty: number;
}

interface RedukcjaNagroda {
  id: number;
  edycja_id: number;
  miejsce: number;
  tytul: string;
  opis?: string;
}

export interface SuplementTrenera {
  nazwa: string;
  dawka: string;
}

export interface SuplementKlubowicza {
  produkt: string;
  dawka: string;
  jednostka: string;
}

export interface BadaniaKrwiPlik {
  url: string;
  nazwa: string;
}

// Struktura wpisu w tabeli własnych badań krwi klubowicza
export interface WlasneBadanieWpis {
  id: string;
  data_badania: string;
  wynik: number;
  jednostka?: string;
}

// Struktura pojedynczej tabeli wskaźnika krwi (max 15 tabel)
export interface WlasnaTabelaBadan {
  id: string;
  nazwa: string;
  jednostka_domyslna?: string;
  wpisy: WlasneBadanieWpis[];
}

export interface BadaniaKrwiWpis {
  id: number;
  klient_id: number | string;
  email_klienta: string;
  data_badania: string;
  plik_pdf_url?: string | null;
  plik_pdf_nazwa?: string | null;
  pliki_pdf?: BadaniaKrwiPlik[] | string[];
  zdjecia?: string[];
  interpretacja?: string | null;
  zalecenia?: string | null;
  suplementacja_trener?: SuplementTrenera[] | string[];
  suplementacja_klubowicz?: SuplementKlubowicza[];
  wlasne_tabele?: WlasnaTabelaBadan[];
  nowa_interpretacja?: boolean;
  created_at?: string;
  updated_at?: string;
}

export const extractPdfFiles = (b?: BadaniaKrwiWpis | null): BadaniaKrwiPlik[] => {
  if (!b) return [];
  if (b.pliki_pdf && Array.isArray(b.pliki_pdf) && b.pliki_pdf.length > 0) {
    return b.pliki_pdf.map((f: any) => 
      typeof f === 'string' ? { url: f, nazwa: decodeURIComponent(f.split('/').pop() || 'Dokument.pdf') } : f
    );
  }
  if (b.plik_pdf_url) {
    try {
      const trimmed = b.plik_pdf_url.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((item: any) => 
            typeof item === 'string' ? { url: item, nazwa: decodeURIComponent(item.split('/').pop() || 'Dokument.pdf') } : item
          );
        }
      }
    } catch (e) {}
    return [{ url: b.plik_pdf_url, nazwa: b.plik_pdf_nazwa || 'Wyniki.pdf' }];
  }
  return [];
};

// Bezpieczne pobieranie adresu URL (Signed URL lub Public URL) eliminujące błąd 404 w Vercel
export const getSecureFileUrl = async (rawUrlOrPath: string): Promise<string> => {
  if (!rawUrlOrPath) return '';
  if (rawUrlOrPath.startsWith('blob:') || rawUrlOrPath.startsWith('data:')) return rawUrlOrPath;

  try {
    let filePath = rawUrlOrPath;
    if (filePath.includes('/badania/')) {
      filePath = filePath.split('/badania/')[1].split('?')[0];
    } else if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
      const urlObj = new URL(filePath);
      const parts = urlObj.pathname.split('/');
      const bIndex = parts.indexOf('badania');
      if (bIndex !== -1 && bIndex < parts.length - 1) {
        filePath = parts.slice(bIndex + 1).join('/');
      } else {
        filePath = parts[parts.length - 1] || '';
      }
    }
    filePath = decodeURIComponent(filePath).trim();

    const { data: signedData, error: signedErr } = await supabase.storage
      .from('badania')
      .createSignedUrl(filePath, 7200);

    if (!signedErr && signedData?.signedUrl) {
      return signedData.signedUrl;
    }

    const { data: pubData } = supabase.storage
      .from('badania')
      .getPublicUrl(filePath);

    if (pubData?.publicUrl) {
      return pubData.publicUrl;
    }
  } catch (err) {
    console.error("Błąd generowania bezpiecznego URL:", err);
  }

  if (rawUrlOrPath.startsWith('http://') || rawUrlOrPath.startsWith('https://')) {
    return rawUrlOrPath;
  }

  const { data: fallbackPub } = supabase.storage.from('badania').getPublicUrl(rawUrlOrPath);
  return fallbackPub?.publicUrl || rawUrlOrPath;
};

// Komponent bezpiecznej miniaturki zdjęcia likwidujący problem niebieskiego znaku zapytania [?]
export const SecureImageThumbnail = ({
  src,
  alt = "Skan",
  className = "w-full h-full object-cover"
}: {
  src: string;
  alt?: string;
  className?: string;
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [hasError, setHasError] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let isMounted = true;
    if (!src) {
      setLoading(false);
      return;
    }
    if (src.startsWith('blob:') || src.startsWith('data:')) {
      setResolvedUrl(src);
      setLoading(false);
      return;
    }

    getSecureFileUrl(src)
      .then((url) => {
        if (isMounted) {
          if (url) {
            setResolvedUrl(url);
          } else {
            setHasError(true);
          }
          setLoading(false);
        }
      })
      .catch(() => {
        if (isMounted) {
          setHasError(true);
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [src]);

  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
        <span className="animate-spin text-xs">🔄</span>
      </div>
    );
  }

  if (hasError || !resolvedUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-400 p-1 text-center">
        <span className="text-base">🖼️</span>
        <span className="text-[9px] font-bold">Brak podglądu</span>
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      onError={() => setHasError(true)}
    />
  );
};

export const getClientHeight = (client?: Klient | null): string => {
  if (!client) return 'Brak';
  const val = client.wzrost ?? client.Wzrost ?? client["Wzrost (cm)"];
  if (val !== undefined && val !== null && String(val).trim() !== '') {
    return `${val} cm`;
  }
  return 'Brak';
};

const calculateAge = (birthDateString?: string | null): number | null => {
  if (!birthDateString) return null;
  const birth = new Date(birthDateString);
  if (isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
};

const fetchAllFromSupabase = async (
  table: string, 
  selectQuery: string = '*', 
  orderBy: string = 'id', 
  ascending: boolean = false, 
  maxPages: number = 3
) => {
  let result: any[] = [];
  try {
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
  } catch (err) {
    console.error(`Wyjątek podczas pobierania tabeli ${table}:`, err);
  }
  return result;
};

export default function AnalizaFormyPage() {
  const [activeTab, setActiveTab] = useState<'pomiary' | 'makro' | 'redukcja' | 'badania'>('pomiary');
  const [activeBadaniaSubTab, setActiveBadaniaSubTab] = useState<'dokumenty' | 'wlasne_tabele'>('dokumenty');
  const [appRole, setAppRole] = useState<'admin' | 'trener' | 'klubowicz'>('klubowicz');
  const [currentUserEmail, setCurrentUserEmail] = useState<string>('');
  const [currentUserId, setCurrentUserId] = useState<number | string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const [klienci, setKlienci] = useState<Klient[]>([]);
  const [selectedKlient, setSelectedKlient] = useState<Klient | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isSearchFocused, setIsSearchFocused] = useState<boolean>(false);
  const [serverSearchResults, setServerSearchResults] = useState<Klient[]>([]);
  const [isSearchingServer, setIsSearchingServer] = useState<boolean>(false);

  const [measurements, setMeasurements] = useState<AnalizaFormyWpis[]>([]);
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [editingMeasurementId, setEditingMeasurementId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const [expandedMeasurementYears, setExpandedMeasurementYears] = useState<Record<string, boolean>>({});

  // Stany zwijania / rozwijania sekcji wykresów
  const [isCompositionChartsExpanded, setIsCompositionChartsExpanded] = useState<boolean>(true);
  const [isCircumferenceChartsExpanded, setIsCircumferenceChartsExpanded] = useState<boolean>(false);

  // Stan aktywnego dymka (tooltipa) na wykresach
  const [activeChartTooltip, setActiveChartTooltip] = useState<{
    chartKey: string;
    index: number;
    x: number;
    y: number;
    val: number;
    date: string;
    miejsce: string;
  } | null>(null);

  // Stany dla wyzwania redukcji
  const [edycjeRedukcji, setEdycjeRedukcji] = useState<RedukcjaEdycja[]>([]);
  const [selectedEdycjaId, setSelectedEdycjaId] = useState<number | null>(null);
  const [uczestnicyRedukcji, setUczestnicyRedukcji] = useState<RedukcjaUczestnik[]>([]);
  const [pomiaryRedukcji, setPomiaryRedukcji] = useState<RedukcjaPomiar[]>([]);
  // Punkty i „ma start / ma finał” wszystkich uczestników – także tych, którzy ukryli pomiary.
  const [wynikiRedukcji, setWynikiRedukcji] = useState<Record<string, RedukcjaWynik>>({});
  const [nagrodyRedukcji, setNagrodyRedukcji] = useState<RedukcjaNagroda[]>([]);
  const [isProcessingPayment, setIsProcessingPayment] = useState<boolean>(false);
  const [hasUnreadChallenge, setHasUnreadChallenge] = useState<boolean>(false);

  // TOP 3 z ostatniego zakończonego wyzwania (Podium)
  const [lastFinishedPodium, setLastFinishedPodium] = useState<{
    edycjaNazwa: string;
    dataKoniec: string;
    top3: any[];
  } | null>(null);
  
  const [isNewEdycjaModalOpen, setIsNewEdycjaModalOpen] = useState<boolean>(false);
  const [isRedukcjaPomiarModalOpen, setIsRedukcjaPomiarModalOpen] = useState<boolean>(false);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState<boolean>(false);
  const [isAddNagrodaModalOpen, setIsAddNagrodaModalOpen] = useState<boolean>(false);
  const [editingNagrodaId, setEditingNagrodaId] = useState<number | null>(null);
  const [isManualAddModalOpen, setIsManualAddModalOpen] = useState<boolean>(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<'autopay' | 'gotowka' | 'portfel'>('autopay');
  const [targetPomiarEtap, setTargetPomiarEtap] = useState<'start' | 'koniec'>('start');
  const [targetPomiarKlientId, setTargetPomiarKlientId] = useState<number | string | null>(null);

  const [manualAddKlientId, setManualAddKlientId] = useState<string>('');
  const [manualAddSearchQuery, setManualAddSearchQuery] = useState<string>('');
  const [isManualSearchFocused, setIsManualSearchFocused] = useState<boolean>(false);
  const [manualAddOplacone, setManualAddOplacone] = useState<boolean>(true);
  const [manualAddMetoda, setManualAddMetoda] = useState<'gotowka' | 'autopay' | 'portfel' | 'inna'>('gotowka');
  const [openDropdownId, setOpenDropdownId] = useState<number | null>(null);

  const [badaniaList, setBadaniaList] = useState<BadaniaKrwiWpis[]>([]);
  const [wszystkieOczekujaceBadania, setWszystkieOczekujaceBadania] = useState<BadaniaKrwiWpis[]>([]);
  const [selectedBadanieDetail, setSelectedBadanieDetail] = useState<BadaniaKrwiWpis | null>(null);
  const [isBadaniaModalOpen, setIsBadaniaModalOpen] = useState<boolean>(false);
  const [isDetailViewOpen, setIsDetailViewOpen] = useState<boolean>(false);
  const [editingBadanieId, setEditingBadanieId] = useState<number | null>(null);

  const [wlasneTabeleBadan, setWlasneTabeleBadan] = useState<WlasnaTabelaBadan[]>([]);
  const [isAddTabelaModalOpen, setIsAddTabelaModalOpen] = useState<boolean>(false);
  const [newTabelaNazwa, setNewTabelaNazwa] = useState<string>('');
  const [newTabelaJednostka, setNewTabelaJednostka] = useState<string>('');
  const [expandedTableHistory, setExpandedTableHistory] = useState<Record<string, boolean>>({});
  const [tabelaDoWpisuModal, setTabelaDoWpisuModal] = useState<string | null>(null);
  const [wpisBadaniaForm, setWpisBadaniaForm] = useState({
    data_badania: new Date().toISOString().split('T')[0],
    wynik: '',
    jednostka: ''
  });

  const [isUploadingPdf, setIsUploadingPdf] = useState<boolean>(false);
  const [isUploadingImages, setIsUploadingImages] = useState<boolean>(false);
  const [isSavingBadanie, setIsSavingBadanie] = useState<boolean>(false);
  const [enlargedImage, setEnlargedImage] = useState<string | null>(null);

  const [badanieFormData, setBadanieFormData] = useState({
    data_badania: new Date().toISOString().split('T')[0],
    plik_pdf_url: '' as string,
    plik_pdf_nazwa: '' as string,
    pliki_pdf: [] as BadaniaKrwiPlik[],
    zdjecia: [] as string[],
    interpretacja: '',
    zalecenia: '',
    suplementacja_trener: [{ nazwa: '', dawka: '' }] as SuplementTrenera[],
    suplementacja_klubowicz: [] as SuplementKlubowicza[]
  });

  const [nagrodaFormData, setNagrodaFormData] = useState({
    miejsce: "1",
    tytul: "",
    opis: ""
  });

  const [edycjaFormData, setEdycjaFormData] = useState({
    nazwa: "Wyzwanie Redukcji Tkanki Tłuszczowej",
    data_start: new Date().toISOString().split('T')[0],
    data_koniec: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    wpisowe_kwota: "30.00",
    min_uczestnikow: "5",
    opis: "Wspólne wyzwanie utraty tkanki tłuszczowej. Pomiary na analizatorze na początku i końcu wyzwania.",
    status: 'zapisy' as 'aktywne' | 'zapisy' | 'zakonczone' | 'anulowane'
  });

  const [redukcjaPomiarForm, setRedukcjaPomiarForm] = useState({
    data_pomiaru: new Date().toISOString().split('T')[0],
    waga_kg: '',
    fat_proc: '',
    muscle_kg: '',
    visceral_level: ''
  });

  const [formData, setFormData] = useState({
    data_pomiaru: new Date().toISOString().split('T')[0],
    miejsce_typ: 'STUDIO' as 'STUDIO' | 'INNE',
    miejsce_inne_opis: '',
    wzrost: '',
    waga: '',
    obwod_pasa: '',
    klatka: '',
    ramie: '',
    talia: '',
    biodra: '',
    udo: '',
    lydka: '',
    tkanka_tluszczowa: '',
    miesnie: '',
    kosci: '',
    wiek_metaboliczny: '',
    woda: '',
    tluszcz_wisceralny: '',
    kcal: '',
    bialko: '',
    tluszcz: '',
    weglowodany: '',
    uwagi_trenera: '',
    notatki_klubowicza: ''
  });

  const [calcWeight, setCalcWeight] = useState<string>('');
  const [calcFat, setCalcFat] = useState<string>('');
  const [calcHeight, setCalcHeight] = useState<string>('');
  const [calcAge, setCalcAge] = useState<string>('');
  const [calcGender, setCalcGender] = useState<string>('mezczyzna');
  const [calcPal, setCalcPal] = useState<string>('1.4');
  const [calcGoal, setCalcGoal] = useState<string>('-0.2');
  const [calcResult, setCalcResult] = useState<{
    bmr: number;
    bmrMifflin?: number | null;
    tdee: number;
    targetKcal: number;
    protein: number;
    fat: number;
    carbs: number;
    water: number;
  } | null>(null);

  useEffect(() => {
    const handleClickOutside = () => {
      setOpenDropdownId(null);
      setActiveChartTooltip(null);
    };
    window.addEventListener("click", handleClickOutside);
    return () => window.removeEventListener("click", handleClickOutside);
  }, []);

  const hasUnreadInterpretation = useMemo(() => {
    return badaniaList.some(b => b.nowa_interpretacja === true);
  }, [badaniaList]);

  const hasPendingBloodTestsForAdmin = useMemo(() => {
    if (appRole !== 'admin' && appRole !== 'trener') return false;
    return wszystkieOczekujaceBadania.length > 0;
  }, [appRole, wszystkieOczekujaceBadania]);

  const hasFinishedChallengeAwaitingTally = useMemo(() => {
    if (appRole !== 'admin') return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return edycjeRedukcji.some(e => {
      if (e.status === 'aktywne' && e.data_koniec) {
        const end = new Date(e.data_koniec);
        end.setHours(0, 0, 0, 0);
        return today > end;
      }
      return false;
    });
  }, [edycjeRedukcji, appRole]);

  const markChallengeAsRead = (edycjaId?: number | null) => {
    if (typeof window === 'undefined') return;
    const targetId = edycjaId || selectedEdycjaId;
    if (targetId) {
      localStorage.setItem(`seen_challenge_${targetId}`, 'true');
    }
    edycjeRedukcji.forEach(e => {
      localStorage.setItem(`seen_challenge_${e.id}`, 'true');
    });
    setHasUnreadChallenge(false);
  };

  const verifyAndAutoActivateChallenge = async (
    edycjaId: number, 
    uczestnicyList: RedukcjaUczestnik[], 
    edycjeList?: RedukcjaEdycja[]
  ) => {
    const listToSearch = edycjeList || edycjeRedukcji;
    const currentEdycja = listToSearch.find(e => e.id === edycjaId);
    if (!currentEdycja) return;

    if (currentEdycja.status === 'zapisy') {
      const minRequired = currentEdycja.min_uczestnikow || 5;
      const paidCount = uczestnicyList.filter(u => u.oplacone).length;

      if (paidCount >= minRequired) {
        // Status zmienia baza (funkcja redukcja_aktualizuj_statusy) – klubowicz nie ma prawa
        // zapisu do edycji. Stary sposób zostaje tylko na wypadek braku funkcji w bazie.
        const { error: rpcErr } = await supabase.rpc('redukcja_aktualizuj_statusy');
        if (rpcErr?.code === 'PGRST202') {
          await supabase
            .from('klub_redukcja_edycje')
            .update({ status: 'aktywne' })
            .eq('id', edycjaId);
        }

        setEdycjeRedukcji(prev => prev.map(e => e.id === edycjaId ? { ...e, status: 'aktywne' } : e));
      }
    }
  };

  const checkAndAutoArchiveWithGracePeriod = async (edycje: RedukcjaEdycja[]): Promise<RedukcjaEdycja[]> => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    let updatedList = [...edycje];
    let statusyZBazy: boolean | null = null;

    for (let i = 0; i < updatedList.length; i++) {
      const ed = updatedList[i];
      if (ed.status === 'aktywne' && ed.data_koniec) {
        const endDate = new Date(ed.data_koniec);
        endDate.setHours(0, 0, 0, 0);

        const graceDeadline = new Date(endDate.getTime() + 24 * 60 * 60 * 1000);

        if (now > graceDeadline) {
          try {
            // Jedno wywołanie funkcji w bazie archiwizuje wszystkie zakończone edycje.
            if (statusyZBazy === null) {
              const { error: rpcErr } = await supabase.rpc('redukcja_aktualizuj_statusy');
              statusyZBazy = rpcErr?.code !== 'PGRST202';
            }
            if (!statusyZBazy) {
              await supabase
                .from('klub_redukcja_edycje')
                .update({ status: 'zakonczone' })
                .eq('id', ed.id);
            }

            updatedList[i] = { ...ed, status: 'zakonczone' };
          } catch (err) {
            console.error(`Błąd auto-archiwizacji wyzwania ${ed.id}:`, err);
          }
        }
      }
    }

    return updatedList;
  };

  const checkAndSendRedukcjaAlerts = async (edycje: RedukcjaEdycja[]) => {
    try {
      const activeEdycje = edycje.filter(e => e.status === 'aktywne');
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      for (const ed of activeEdycje) {
        if (!ed.data_koniec) continue;
        const endDate = new Date(ed.data_koniec);
        endDate.setHours(0, 0, 0, 0);

        const diffTime = endDate.getTime() - today.getTime();
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays === 10 || diffDays === 5) {
          const alertKey = `redukcja_alert_${ed.id}_${diffDays}d_sent`;
          if (typeof window !== 'undefined' && localStorage.getItem(alertKey)) {
            continue;
          }

          const { data: partData } = await supabase
            .from('klub_redukcja_uczestnicy')
            .select('klient_id')
            .eq('edycja_id', ed.id);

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

          if (partData && partData.length > 0) {
            const notifications = partData.map(p => ({
              klient_id: p.klient_id,
              tytul: `Wyzwanie Redukcji: Zostało ${diffDays} dni!`,
              tresc: `Przypomnienie: Do finału wyzwania "${ed.nazwa}" pozostało już tylko ${diffDays} dni! Umów się z trenerem na finałową analizę składu ciała.`,
              przeczytane: false
            }));

            await supabase.from('powiadomienia').insert(notifications);
          }

          if (typeof window !== 'undefined') {
            localStorage.setItem(alertKey, 'true');
          }
        }
      }
    } catch (err) {
      console.error("Błąd procedury powiadomień redukcji:", err);
    }
  };

  const checkAdminPendingBloodTests = async () => {
    try {
      const { data, error } = await supabase
        .from('klub_badania_krwi')
        .select('*')
        .or('interpretacja.is.null,interpretacja.eq.""')
        .order('data_badania', { ascending: false });

      if (!error && data) {
        setWszystkieOczekujaceBadania(data as BadaniaKrwiWpis[]);
      }
    } catch (err) {
      console.warn("Nie udało się pobrać oczekujących badań:", err);
    }
  };

  // SZYBKA INICJALIZACJA: BŁYSKAWICZNY START W < 1 SEKUNDĘ DZIĘKI RÓWNOLEGŁYM ZAPYTANIOM
  useEffect(() => {
    let isMounted = true;

    const initAuth = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        
        if (!session?.user) {
          if (isMounted) setIsLoading(false);
          return;
        }

        const email = session.user.email || '';
        const cleanEmail = email.toLowerCase().trim();
        if (isMounted) setCurrentUserEmail(cleanEmail);

        // 1. Natychmiastowe pobranie TYLKO profilu zalogowanego użytkownika (zamiast całej bazy)
        const { data: myProfileData } = await supabase
          .from('klienci')
          .select('*')
          .ilike('E-mail', cleanEmail)
          .maybeSingle();

        const myClientProfile = (myProfileData || null) as Klient | null;

        if (myClientProfile && isMounted) {
          setCurrentUserId(myClientProfile.id);
          setSelectedKlient(myClientProfile);
          
          const g = (myClientProfile.gender || myClientProfile.Płeć || myClientProfile.plec || '').toLowerCase();
          if (g.includes('kobieta') || g === 'k') setCalcGender('kobieta');
          else if (g.includes('mężczyzna') || g.includes('mezczyzna') || g === 'm') setCalcGender('mezczyzna');
          
          const hVal = myClientProfile.wzrost ?? myClientProfile.Wzrost ?? myClientProfile["Wzrost (cm)"];
          if (hVal) setCalcHeight(String(hVal));
          const age = calculateAge(myClientProfile.Urodziny || myClientProfile.urodziny);
          if (age) setCalcAge(String(age));
        }

        // 2. Rozpoznanie roli użytkownika
        // Dane zdrowotne (pomiary, badania krwi) innych klubowiczów widzi tylko administrator.
        // Trener na tej stronie widzi wyłącznie swoje dane – tak jak klubowicz (decyzja właściciela 01.12 / 02.12).
        let currentRole: 'admin' | 'trener' | 'klubowicz' = 'klubowicz';
        if (cleanEmail === 'maciejklaput@gmail.com' || cleanEmail === 'maciejklaput@icloud.com') {
          currentRole = 'admin';
        }

        if (isMounted) setAppRole(currentRole);

        // 3. Równoległe ładowanie danych kluczowych dla domyślnej zakładki
        const targetId = myClientProfile?.id || null;
        await Promise.allSettled([
          fetchMeasurements(targetId || 0, cleanEmail),
          fetchBadaniaKrwi(targetId, cleanEmail),
          fetchRedukcjaData(myClientProfile ? [myClientProfile] : []),
          currentRole === 'admin' ? checkAdminPendingBloodTests() : Promise.resolve()
        ]);

        // Wyłączamy spinner główny natychmiast po załadowaniu danych domyślnych
        if (isMounted) setIsLoading(false);

        // 4. Asynchroniczne załadowanie pełnej listy klientów w tle (nie blokuje interfejsu)
        // pełne profile tylko dla administratora; pozostali – tylko imię, nazwisko i zdjęcie (np. ranking redukcji)
        (currentRole === 'admin'
          ? fetchAllFromSupabase('klienci', '*', 'Nazwisko', true, 5)
          : pobierzListeKlientow(supabase).then(lista => lista
              ? lista.sort((a: any, b: any) => String(a.Nazwisko || '').localeCompare(String(b.Nazwisko || ''), 'pl'))
              : fetchAllFromSupabase('klienci', 'id, "Imię", "Nazwisko", "E-mail", "avatarUrl"', 'Nazwisko', true, 5))
        ).then((allClients) => {
          if (isMounted && allClients && allClients.length > 0) {
            const typedClients = allClients as Klient[];
            setKlienci(typedClients);
          }
        });

      } catch (err) {
        console.error("Błąd podczas inicjalizacji widoku Analizy Formy:", err);
        if (isMounted) setIsLoading(false);
      }
    };

    initAuth();

    return () => {
      isMounted = false;
    };
  }, []);

  const fetchRedukcjaData = async (clientsOverride?: Klient[]) => {
    try {
      const edycjeData = await fetchAllFromSupabase('klub_redukcja_edycje', '*', 'data_koniec', false, 2);
      if (edycjeData && edycjeData.length > 0) {
        let sorted = (edycjeData as RedukcjaEdycja[]).sort((a, b) => 
          new Date(b.data_koniec).getTime() - new Date(a.data_koniec).getTime()
        );

        // Automatyczna archiwizacja wyzwania z 1-dniową karencją od daty końca
        sorted = await checkAndAutoArchiveWithGracePeriod(sorted);
        setEdycjeRedukcji(sorted);
        
        await checkAndSendRedukcjaAlerts(sorted);

        const activeEdycje = sorted.filter((e: any) => e.status === 'aktywne' || e.status === 'zapisy');
        
        if (activeEdycje.length > 0) {
          if (typeof window !== 'undefined') {
            const hasAnyUnseen = activeEdycje.some(e => !localStorage.getItem(`seen_challenge_${e.id}`));
            setHasUnreadChallenge(hasAnyUnseen);
          }
        }

        const defaultSelected = activeEdycje[0] || sorted[0];

        if (!selectedEdycjaId) {
          setSelectedEdycjaId(defaultSelected.id);
          await loadEdycjaDetails(defaultSelected.id, sorted);
        } else {
          await loadEdycjaDetails(selectedEdycjaId, sorted);
        }

        // Pobranie podium ostatniej zakończonej edycji z poprawnymi danymi
        await fetchLastFinishedPodium(sorted, (clientsOverride && clientsOverride.length > 0) ? clientsOverride : klienci);
      }
    } catch (err) {
      console.error("Błąd ładowania wyzwań redukcji:", err);
    }
  };
  const fetchWlasneTabele = async (klientId: number | string | null, email: string) => {
    try {
      const tKey = `wlasne_badania_tabele_${klientId || email}`;
      const { data } = await supabase
        .from('klub_wlasne_badania')
        .select('*')
        .or(`klient_id.eq.${klientId || 0},email_klienta.ilike.${email.trim()}`)
        .maybeSingle();

      if (data && data.dane_tabel && Array.isArray(data.dane_tabel)) {
        setWlasneTabeleBadan(data.dane_tabel as WlasnaTabelaBadan[]);
      } else {
        if (typeof window !== 'undefined') {
          const cached = localStorage.getItem(tKey);
          if (cached) {
            try {
              setWlasneTabeleBadan(JSON.parse(cached));
            } catch (e) {
              setWlasneTabeleBadan([]);
            }
          } else {
            setWlasneTabeleBadan([]);
          }
        }
      }
    } catch (err) {
      console.warn("Własne tabele badań: fallback local storage:", err);
      const tKey = `wlasne_badania_tabele_${klientId || email}`;
      if (typeof window !== 'undefined') {
        const cached = localStorage.getItem(tKey);
        if (cached) {
          try { setWlasneTabeleBadan(JSON.parse(cached)); } catch (e) { setWlasneTabeleBadan([]); }
        }
      }
    }
  };

  const saveWlasneTabeleDoBazy = async (updatedTables: WlasnaTabelaBadan[]) => {
    const tKlientId = selectedKlient?.id || currentUserId;
    const tEmail = selectedKlient ? selectedKlient['E-mail'] : currentUserEmail;
    if (!tEmail) return;

    setWlasneTabeleBadan(updatedTables);
    const tKey = `wlasne_badania_tabele_${tKlientId || tEmail}`;
    if (typeof window !== 'undefined') {
      localStorage.setItem(tKey, JSON.stringify(updatedTables));
    }

    try {
      await supabase.from('klub_wlasne_badania').upsert([{
        klient_id: tKlientId || null,
        email_klienta: tEmail,
        dane_tabel: updatedTables,
        updated_at: new Date().toISOString()
      }], { onConflict: 'email_klienta' });
    } catch (err) {
      console.warn("Zapisano tabele w lokalnym cache:", err);
    }
  };

  const fetchBadaniaKrwi = async (klientId: number | string | null, email: string) => {
    try {
      let query = supabase.from('klub_badania_krwi').select('*').order('data_badania', { ascending: false });
      if (klientId) {
        query = query.or(`klient_id.eq.${klientId},email_klienta.ilike.${email.trim()}`);
      } else {
        query = query.ilike('email_klienta', email.trim());
      }

      const { data, error } = await query;
      if (data && !error) {
        setBadaniaList(data as BadaniaKrwiWpis[]);
      } else {
        setBadaniaList([]);
      }
      await fetchWlasneTabele(klientId, email);
    } catch (err) {
      console.error("Błąd pobierania badań krwi:", err);
      setBadaniaList([]);
    }
  };

  const markInterpretationAsRead = async (badanieId?: number) => {
    try {
      if (badanieId) {
        await supabase.from('klub_badania_krwi').update({ nowa_interpretacja: false }).eq('id', badanieId);
        setBadaniaList(prev => prev.map(b => b.id === badanieId ? { ...b, nowa_interpretacja: false } : b));
      } else {
        const unreadIds = badaniaList.filter(b => b.nowa_interpretacja).map(b => b.id);
        if (unreadIds.length > 0) {
          await supabase.from('klub_badania_krwi').update({ nowa_interpretacja: false }).in('id', unreadIds);
          setBadaniaList(prev => prev.map(b => ({ ...b, nowa_interpretacja: false })));
        }
      }
      await checkAdminPendingBloodTests();
    } catch (err) {
      console.error("Błąd oznaczania odczytania interpretacji:", err);
    }
  };

  // Wyniki z bazy (funkcja redukcja_wyniki): bez wagi i innych pomiarów, tylko punkty
  // i informacja o pomiarze startowym/końcowym. Pusty wynik = liczymy jak dawniej z pomiarów.
  const pobierzWynikiRedukcji = async (edycjaId: number): Promise<Record<string, RedukcjaWynik>> => {
    try {
      const { data, error } = await supabase.rpc('redukcja_wyniki', { p_edycja_id: edycjaId });
      if (error || !Array.isArray(data)) return {};
      const mapa: Record<string, RedukcjaWynik> = {};
      (data as any[]).forEach(w => {
        mapa[String(w.klient_id)] = {
          ma_start: !!w.ma_start,
          ma_koniec: !!w.ma_koniec,
          punkty: Number(w.punkty) || 0
        };
      });
      return mapa;
    } catch {
      return {};
    }
  };

  // POBIERANIE WYNIKÓW I OBLICZENIE TOP 3 Z OSTATNIEGO ZAKOŃCZONEGO WYZWANIA (PODIUM) Z PEŁNYMI DANYMI ZWYCIĘZCÓW
  const fetchLastFinishedPodium = async (edycje: RedukcjaEdycja[], clientsList: Klient[]) => {
    try {
      const finishedEdycje = edycje
        .filter(e => e.status === 'zakonczone')
        .sort((a, b) => new Date(b.data_koniec).getTime() - new Date(a.data_koniec).getTime());

      if (finishedEdycje.length === 0) {
        setLastFinishedPodium(null);
        return;
      }

      const lastEd = finishedEdycje[0];

      const [uczestnicyRes, pomiaryRes, wynikiPodium] = await Promise.all([
        supabase.from('klub_redukcja_uczestnicy').select('*').eq('edycja_id', lastEd.id),
        supabase.from('klub_redukcja_pomiary').select('*').eq('edycja_id', lastEd.id),
        pobierzWynikiRedukcji(lastEd.id)
      ]);

      const parts = (uczestnicyRes.data || []) as RedukcjaUczestnik[];
      const poms = (pomiaryRes.data || []) as RedukcjaPomiar[];

      if (parts.length === 0) {
        setLastFinishedPodium(null);
        return;
      }

      // Bezpośrednie i niezawodne pobranie profili klientów biorących udział w edycji
      const participantClientIds = Array.from(new Set(parts.map(p => p.klient_id).filter(Boolean)));
      const clientsMap: Record<string, Klient> = {};

      if (participantClientIds.length > 0) {
        try {
          // PRYWATNOŚĆ: o innych uczestnikach tylko imię, nazwisko, zdjęcie
          const zFunkcji = await pobierzListeKlientow(supabase, participantClientIds as any[]);
          const { data: dbClients, error: dbClientsErr } = zFunkcji
            ? { data: zFunkcji, error: null }
            : await supabase.from('klienci').select('*').in('id', participantClientIds);

          if (!dbClientsErr && dbClients) {
            dbClients.forEach((c: any) => {
              clientsMap[String(c.id)] = c as Klient;
            });
          }
        } catch (errDb) {
          console.warn("Błąd pobierania profili klientów do podium:", errDb);
        }
      }

      const calculated = parts.map(u => {
        const kObj = clientsMap[String(u.klient_id)] || 
          (clientsList && clientsList.find(k => String(k.id) === String(u.klient_id))) || 
          (klienci && klienci.find(k => String(k.id) === String(u.klient_id))) || 
          null;

        const sP = poms.find(p => String(p.klient_id) === String(u.klient_id) && p.etap === 'start');
        const kP = poms.find(p => String(p.klient_id) === String(u.klient_id) && p.etap === 'koniec');

        let totalPkt = Number(u.punkty_calkowite) || 0;
        let deltaWagaKg = 0;
        let deltaFatProc = 0;

        if (sP && kP) {
          const sW = Number(sP.waga_kg) || 0;
          const kW = Number(kP.waga_kg) || 0;
          const sF = Number(sP.fat_proc) || 0;
          const kF = Number(kP.fat_proc) || 0;
          const sM = Number(sP.muscle_kg) || 0;
          const kM = Number(kP.muscle_kg) || 0;
          const sV = Number(sP.visceral_level) || 0;
          const kV = Number(kP.visceral_level) || 0;

          deltaWagaKg = kW - sW;
          const deltaWagaProc = sW > 0 ? ((sW - kW) / sW) * 100 : 0;
          deltaFatProc = sF - kF;
          const deltaMuscleProc = sM > 0 ? ((kM - sM) / sM) * 100 : 0;
          const deltaVisceral = sV - kV;

          const pktWaga = deltaWagaProc;
          const pktFat = deltaFatProc * 1.5;
          const pktMuscle = deltaMuscleProc * 1.2;
          const pktVisceral = deltaVisceral * 2.0;

          totalPkt = parseFloat((pktWaga + pktFat + pktMuscle + pktVisceral).toFixed(2)) || totalPkt;
        }

        // Pomiary osób, które je ukryły, nie przychodzą z bazy – wtedy punkty z funkcji redukcja_wyniki.
        const wynikZBazy = wynikiPodium[String(u.klient_id)];
        const hasBothPodium = !!(sP && kP) || !!(wynikZBazy && wynikZBazy.ma_start && wynikZBazy.ma_koniec);
        if (!(sP && kP) && wynikZBazy) {
          totalPkt = wynikZBazy.punkty;
        }

        const firstName = kObj?.Imię || (kObj as any)?.imie || '';
        const lastName = kObj?.Nazwisko || (kObj as any)?.nazwisko || '';
        const fullName = `${firstName} ${lastName}`.trim();
        const name = fullName || 'Klubowicz';
        const avatar = kObj?.avatarUrl || kObj?.AvatarUrl || (kObj as any)?.avatar_url || null;

        return {
          id: u.id,
          klientId: u.klient_id,
          name,
          avatar,
          totalPkt,
          deltaWagaKg,
          deltaFatProc,
          brakPomiaru: !!u.brak_pomiaru_koncowego,
          hasBoth: hasBothPodium
        };
      })
      .filter(p => !p.brakPomiaru && p.hasBoth)
      .sort((a, b) => b.totalPkt - a.totalPkt)
      .slice(0, 3);

      setLastFinishedPodium({
        edycjaNazwa: lastEd.nazwa,
        dataKoniec: lastEd.data_koniec,
        top3: calculated
      });
    } catch (err) {
      console.error("Błąd pobierania podium ostatniego wyzwania:", err);
    }
  };

  const loadEdycjaDetails = async (edycjaId: number, optionalEdycjeList?: RedukcjaEdycja[]) => {
    try {
      const [uczestnicyRes, pomiaryRes, nagrodyRes, wyniki] = await Promise.all([
        supabase.from('klub_redukcja_uczestnicy').select('*').eq('edycja_id', edycjaId),
        supabase.from('klub_redukcja_pomiary').select('*').eq('edycja_id', edycjaId),
        supabase.from('klub_redukcja_nagrody').select('*').eq('edycja_id', edycjaId).order('miejsce', { ascending: true }),
        pobierzWynikiRedukcji(edycjaId)
      ]);
      setWynikiRedukcji(wyniki);

      let loadedParticipants: RedukcjaUczestnik[] = [];
      if (uczestnicyRes?.data) {
        loadedParticipants = uczestnicyRes.data as RedukcjaUczestnik[];
        setUczestnicyRedukcji(loadedParticipants);
      }
      if (pomiaryRes?.data) {
        setPomiaryRedukcji(pomiaryRes.data as RedukcjaPomiar[]);
      }
      if (nagrodyRes?.data) {
        setNagrodyRedukcji(nagrodyRes.data as RedukcjaNagroda[]);
      }

      if (loadedParticipants.length > 0) {
        await verifyAndAutoActivateChallenge(edycjaId, loadedParticipants, optionalEdycjeList);
      }
    } catch (err) {
      console.error("Błąd ładowania szczegółów edycji:", err);
    }
  };

  useEffect(() => {
    if (selectedEdycjaId) {
      loadEdycjaDetails(selectedEdycjaId);
    }
  }, [selectedEdycjaId]);

  const fetchMeasurements = async (klientId: number | string, email: string) => {
    try {
      let query = supabase
        .from('analiza_formy')
        .select('*')
        .order('data_pomiaru', { ascending: false });

      if (klientId) {
        query = query.or(`klient_id.eq.${klientId},email_klienta.ilike.${email.trim()}`);
      } else {
        query = query.ilike('email_klienta', email.trim());
      }

      const { data, error } = await query;
      if (data && !error) {
        setMeasurements(data as AnalizaFormyWpis[]);
      } else {
        setMeasurements([]);
      }
    } catch (err) {
      console.error("Błąd pobierania pomiarów:", err);
      setMeasurements([]);
    }
  };

  const handleSelectClient = (klient: Klient) => {
    setSelectedKlient(klient);
    setSearchQuery(`${klient.Imię || ''} ${klient.Nazwisko || ''}`.trim());
    setIsSearchFocused(false);

    const g = (klient.gender || klient.Płeć || klient.plec || '').toLowerCase();
    if (g.includes('kobieta') || g === 'k') setCalcGender('kobieta');
    else if (g.includes('mężczyzna') || g.includes('mezczyzna') || g === 'm') setCalcGender('mezczyzna');

    const hVal = klient.wzrost ?? klient.Wzrost ?? klient["Wzrost (cm)"];
    if (hVal) setCalcHeight(String(hVal));
    const age = calculateAge(klient.Urodziny || klient.urodziny);
    if (age) setCalcAge(String(age));

    fetchMeasurements(klient.id, klient['E-mail']);
    fetchBadaniaKrwi(klient.id, klient['E-mail']);
  };

  // Szybkie wyszukiwanie serwerowe podopiecznego z debouncingiem
  useEffect(() => {
    if (!searchQuery || searchQuery.trim().length < 2) {
      setServerSearchResults([]);
      return;
    }

    const query = searchQuery.trim().toLowerCase();

    if (klienci.length > 0) {
      const filtered = klienci.filter(k => 
        `${k.Imię || ''} ${k.Nazwisko || ''}`.toLowerCase().includes(query) ||
        (k['E-mail'] && k['E-mail'].toLowerCase().includes(query)) ||
        (k['Numer tel.'] && k['Numer tel.'].includes(query))
      ).slice(0, 8);
      setServerSearchResults(filtered);
      return;
    }

    let isCancelled = false;
    setIsSearchingServer(true);
    const timer = setTimeout(async () => {
      try {
        const { data } = await supabase
          .from('klienci')
          .select('*')
          .or(`Imię.ilike.%${query}%,Nazwisko.ilike.%${query}%,E-mail.ilike.%${query}%`)
          .limit(8);

        if (!isCancelled && data) {
          setServerSearchResults(data as Klient[]);
        }
      } catch (err) {
        console.warn("Błąd wyszukiwania klienta:", err);
      } finally {
        if (!isCancelled) setIsSearchingServer(false);
      }
    }, 250);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, klienci]);

  const handleSubmitMeasurement = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetKlientId = selectedKlient ? selectedKlient.id : null;
    const targetEmail = selectedKlient ? selectedKlient['E-mail'] : currentUserEmail;

    if (!formData.waga) {
      alert("Waga jest polem wymaganym.");
      return;
    }

    setIsSubmitting(true);

    const computedMiejsce = formData.miejsce_typ === 'STUDIO' 
      ? 'STUDIO' 
      : (formData.miejsce_inne_opis.trim() || 'Inne');

    const payload = {
      klient_id: targetKlientId,
      email_klienta: targetEmail,
      data_pomiaru: formData.data_pomiaru,
      miejsce_pomiaru: computedMiejsce,
      wzrost: formData.wzrost ? parseFloat(formData.wzrost) : null,
      waga: parseFloat(formData.waga),
      obwod_pasa: formData.obwod_pasa ? parseFloat(formData.obwod_pasa) : null,
      klatka: formData.klatka ? parseFloat(formData.klatka) : null,
      ramie: formData.ramie ? parseFloat(formData.ramie) : null,
      talia: formData.talia ? parseFloat(formData.talia) : null,
      biodra: formData.biodra ? parseFloat(formData.biodra) : null,
      udo: formData.udo ? parseFloat(formData.udo) : null,
      lydka: formData.lydka ? parseFloat(formData.lydka) : null,
      tkanka_tluszczowa: formData.tkanka_tluszczowa ? parseFloat(formData.tkanka_tluszczowa) : null,
      miesnie: formData.miesnie ? parseFloat(formData.miesnie) : null,
      kosci: formData.kosci ? parseFloat(formData.kosci) : null,
      wiek_metaboliczny: formData.wiek_metaboliczny ? parseInt(formData.wiek_metaboliczny) : null,
      woda: formData.woda ? parseFloat(formData.woda) : null,
      tluszcz_wisceralny: formData.tluszcz_wisceralny ? parseInt(formData.tluszcz_wisceralny) : null,
      kcal: formData.kcal ? parseInt(formData.kcal) : null,
      bialko: formData.bialko ? parseFloat(formData.bialko) : null,
      tluszcz: formData.tluszcz ? parseFloat(formData.tluszcz) : null,
      weglowodany: formData.weglowodany ? parseFloat(formData.weglowodany) : null,
      uwagi_trenera: formData.uwagi_trenera || null,
      notatki_klubowicza: formData.notatki_klubowicza || null
    };

    let error = null;

    if (editingMeasurementId) {
      const res = await supabase
        .from('analiza_formy')
        .update(payload)
        .eq('id', editingMeasurementId);
      error = res.error;
    } else {
      const res = await supabase
        .from('analiza_formy')
        .insert([payload]);
      error = res.error;
    }

    setIsSubmitting(false);

    if (error) {
      alert("Błąd zapisu pomiaru: " + error.message);
    } else {
      alert(editingMeasurementId ? "Pomiar został zaktualizowany!" : "Nowy pomiar został dodany!");
      setIsAddModalOpen(false);
      setEditingMeasurementId(null);

      if (selectedKlient) {
        fetchMeasurements(selectedKlient.id, selectedKlient['E-mail']);
      } else {
        fetchMeasurements(0, currentUserEmail);
      }
    }
  };

  const handleDeleteMeasurement = async (id: number) => {
    if (!confirm("Czy na pewno chcesz usunąć ten pomiar?")) return;
    const { error } = await supabase.from('analiza_formy').delete().eq('id', id);
    if (!error) {
      setMeasurements(prev => prev.filter(m => m.id !== id));
    } else {
      alert("Błąd podczas usuwania: " + error.message);
    }
  };

  const normalizeCoachSupplements = (items: any): SuplementTrenera[] => {
    if (!items || !Array.isArray(items) || items.length === 0) {
      return [{ nazwa: '', dawka: '' }];
    }
    return items.map((item: any) => {
      if (typeof item === 'string') {
        return { nazwa: item, dawka: '' };
      }
      return {
        nazwa: item?.nazwa || '',
        dawka: item?.dawka || ''
      };
    });
  };

  const handleOpenSecureFile = async (rawUrl: string) => {
    if (!rawUrl) return;
    try {
      const secureUrl = await getSecureFileUrl(rawUrl);
      if (secureUrl) {
        window.open(secureUrl, '_blank', 'noopener,noreferrer');
      } else {
        alert("Nie można wygenerować bezpiecznego linku do pliku.");
      }
    } catch (e: any) {
      alert("Błąd otwierania pliku: " + e.message);
    }
  };

  // --- OBSŁUGA BADAŃ KRWI ---
  const handleOpenNewBadanieModal = () => {
    setEditingBadanieId(null);
    setBadanieFormData({
      data_badania: new Date().toISOString().split('T')[0],
      plik_pdf_url: '',
      plik_pdf_nazwa: '',
      pliki_pdf: [],
      zdjecia: [],
      interpretacja: '',
      zalecenia: '',
      suplementacja_trener: [{ nazwa: '', dawka: '' }],
      suplementacja_klubowicz: []
    });
    setIsBadaniaModalOpen(true);
  };

  const handleEditBadanie = (badanie: BadaniaKrwiWpis) => {
    setEditingBadanieId(badanie.id);
    const existingPdfs = extractPdfFiles(badanie);
    setBadanieFormData({
      data_badania: badanie.data_badania || new Date().toISOString().split('T')[0],
      plik_pdf_url: badanie.plik_pdf_url || (existingPdfs[0]?.url || ''),
      plik_pdf_nazwa: badanie.plik_pdf_nazwa || (existingPdfs[0]?.nazwa || ''),
      pliki_pdf: existingPdfs,
      zdjecia: badanie.zdjecia || [],
      interpretacja: badanie.interpretacja || '',
      zalecenia: badanie.zalecenia || '',
      suplementacja_trener: normalizeCoachSupplements(badanie.suplementacja_trener),
      suplementacja_klubowicz: (badanie.suplementacja_klubowicz || []).map((k: any) => ({
        produkt: k.produkt || k.nazwa || '',
        dawka: k.dawka || '',
        jednostka: k.jednostka || 'mg'
      }))
    });
    setIsBadaniaModalOpen(true);
  };

  const handleDeleteBadanie = async (badanieId: number) => {
    if (!confirm("Czy na pewno chcesz bezpowrotnie usunąć ten wpis badań krwi?")) return;
    try {
      const { error } = await supabase.from('klub_badania_krwi').delete().eq('id', badanieId);
      if (!error) {
        setBadaniaList(prev => prev.filter(b => b.id !== badanieId));
        if (selectedBadanieDetail?.id === badanieId) {
          setIsDetailViewOpen(false);
          setSelectedBadanieDetail(null);
        }
        await checkAdminPendingBloodTests();
        alert("Wpis badań krwi został usunięty.");
      } else {
        alert("Błąd podczas usuwania: " + error.message);
      }
    } catch (err: any) {
      alert("Błąd: " + err.message);
    }
  };

  const handleUploadPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const pdfFiles = Array.from(files).filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (pdfFiles.length === 0) {
      alert("Proszę wybrać pliki w formacie PDF.");
      return;
    }

    setIsUploadingPdf(true);
    try {
      const tKlientId = selectedKlient?.id || currentUserId || 'klient';
      const uploadedPdfs: BadaniaKrwiPlik[] = [];

      for (let i = 0; i < pdfFiles.length; i++) {
        const file = pdfFiles[i];
        const cleanBaseName = file.name.replace(/\.[^/.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_");
        const fileName = `badania_${tKlientId}_${Date.now()}_${i}_${cleanBaseName}.pdf`;

        const { error: uploadErr } = await supabase.storage
          .from('badania')
          .upload(fileName, file, { upsert: true, contentType: 'application/pdf' });

        if (uploadErr) {
          console.error("Błąd zapisu pliku PDF w storage:", uploadErr);
        }

        uploadedPdfs.push({
          url: fileName,
          nazwa: file.name
        });
      }

      setBadanieFormData(prev => {
        const combined = [...(prev.pliki_pdf || []), ...uploadedPdfs];
        return {
          ...prev,
          pliki_pdf: combined,
          plik_pdf_url: combined[0]?.url || '',
          plik_pdf_nazwa: combined[0]?.nazwa || ''
        };
      });
    } catch (err: any) {
      alert("Błąd wgrywania PDF: " + err.message);
    } finally {
      setIsUploadingPdf(false);
      e.target.value = '';
    }
  };

  const handleRemovePdfFile = (index: number) => {
    setBadanieFormData(prev => {
      const updated = prev.pliki_pdf.filter((_, i) => i !== index);
      return {
        ...prev,
        pliki_pdf: updated,
        plik_pdf_url: updated[0]?.url || '',
        plik_pdf_nazwa: updated[0]?.nazwa || ''
      };
    });
  };

  const handleUploadImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploadingImages(true);
    try {
      const tKlientId = selectedKlient?.id || currentUserId || 'klient';
      const newUrls: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = file.name.split('.').pop() || 'jpg';
        const fileName = `skan_${tKlientId}_${Date.now()}_${i}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from('badania')
          .upload(fileName, file, { upsert: true });

        if (!uploadErr) {
          newUrls.push(fileName);
        } else {
          console.error("Błąd uploadu zdjęcia:", uploadErr);
          newUrls.push(URL.createObjectURL(file));
        }
      }

      setBadanieFormData(prev => ({
        ...prev,
        zdjecia: [...prev.zdjecia, ...newUrls]
      }));
    } catch (err: any) {
      alert("Błąd podczas dodawania zdjęć: " + err.message);
    } finally {
      setIsUploadingImages(false);
    }
  };

  const handleAddCoachSupplementRow = () => {
    setBadanieFormData(prev => ({
      ...prev,
      suplementacja_trener: [...prev.suplementacja_trener, { nazwa: '', dawka: '' }]
    }));
  };

  const handleUpdateCoachSupplementRow = (index: number, field: keyof SuplementTrenera, value: string) => {
    const updated = [...badanieFormData.suplementacja_trener];
    updated[index] = { ...updated[index], [field]: value };
    setBadanieFormData(prev => ({ ...prev, suplementacja_trener: updated }));
  };

  const handleRemoveCoachSupplementRow = (index: number) => {
    const updated = badanieFormData.suplementacja_trener.filter((_, i) => i !== index);
    setBadanieFormData(prev => ({ 
      ...prev, 
      suplementacja_trener: updated.length > 0 ? updated : [{ nazwa: '', dawka: '' }] 
    }));
  };

  const handleAddMemberSupplementRow = () => {
    setBadanieFormData(prev => ({
      ...prev,
      suplementacja_klubowicz: [
        ...prev.suplementacja_klubowicz,
        { produkt: '', dawka: '', jednostka: 'mg' }
      ]
    }));
  };

  const handleUpdateMemberSupplementRow = (index: number, field: keyof SuplementKlubowicza, value: string) => {
    const updated = [...badanieFormData.suplementacja_klubowicz];
    updated[index] = { ...updated[index], [field]: value };
    setBadanieFormData(prev => ({ ...prev, suplementacja_klubowicz: updated }));
  };

  const handleRemoveMemberSupplementRow = (index: number) => {
    const updated = badanieFormData.suplementacja_klubowicz.filter((_, i) => i !== index);
    setBadanieFormData(prev => ({ ...prev, suplementacja_klubowicz: updated }));
  };

  const handleSaveBadanieFull = async (e: React.FormEvent) => {
    e.preventDefault();
    const tKlientId = selectedKlient ? selectedKlient.id : currentUserId;
    const tEmail = selectedKlient ? selectedKlient['E-mail'] : currentUserEmail;

    if (!tEmail) {
      alert("Nie można zidentyfikować profilu klubowicza.");
      return;
    }

    setIsSavingBadanie(true);

    const isTrainerOrAdmin = appRole === 'admin' || appRole === 'trener';
    
    const filteredCoachSupplements = badanieFormData.suplementacja_trener
      .filter(s => s.nazwa.trim() !== '' || s.dawka.trim() !== '');

    const filteredMemberSupplements = badanieFormData.suplementacja_klubowicz
      .filter(s => s.produkt.trim() !== '' || s.dawka.trim() !== '');

    const existingBadanie = editingBadanieId ? badaniaList.find(b => b.id === editingBadanieId) : null;

    const mainPdfUrl = badanieFormData.pliki_pdf?.[0]?.url || badanieFormData.plik_pdf_url || null;
    const mainPdfName = badanieFormData.pliki_pdf?.[0]?.nazwa || badanieFormData.plik_pdf_nazwa || null;

    const payload: any = {
      klient_id: tKlientId,
      email_klienta: tEmail,
      data_badania: badanieFormData.data_badania,
      plik_pdf_url: mainPdfUrl,
      plik_pdf_nazwa: mainPdfName,
      pliki_pdf: badanieFormData.pliki_pdf && badanieFormData.pliki_pdf.length > 0 ? badanieFormData.pliki_pdf : null,
      zdjecia: badanieFormData.zdjecia || [],
      interpretacja: isTrainerOrAdmin ? (badanieFormData.interpretacja || null) : (existingBadanie?.interpretacja || null),
      zalecenia: isTrainerOrAdmin ? (badanieFormData.zalecenia || null) : (existingBadanie?.zalecenia || null),
      suplementacja_trener: isTrainerOrAdmin ? filteredCoachSupplements : (existingBadanie?.suplementacja_trener || []),
      suplementacja_klubowicz: filteredMemberSupplements,
      nowa_interpretacja: isTrainerOrAdmin && Boolean(badanieFormData.interpretacja && badanieFormData.interpretacja.trim().length > 0),
      updated_at: new Date().toISOString()
    };

    try {
      let res = editingBadanieId
        ? await supabase.from('klub_badania_krwi').update(payload).eq('id', editingBadanieId)
        : await supabase.from('klub_badania_krwi').insert([payload]);

      if (res.error && res.error.message && res.error.message.includes('pliki_pdf')) {
        delete payload.pliki_pdf;
        if (badanieFormData.pliki_pdf && badanieFormData.pliki_pdf.length > 0) {
          payload.plik_pdf_url = JSON.stringify(badanieFormData.pliki_pdf);
        }
        res = editingBadanieId
          ? await supabase.from('klub_badania_krwi').update(payload).eq('id', editingBadanieId)
          : await supabase.from('klub_badania_krwi').insert([payload]);
      }

      if (!res.error) {
        alert(editingBadanieId ? "Wpis badań został zaktualizowany!" : "Nowy wpis badań został zapisany!");
        setIsBadaniaModalOpen(false);
        setEditingBadanieId(null);
        await fetchBadaniaKrwi(tKlientId, tEmail);
        await checkAdminPendingBloodTests();
      } else {
        alert("Błąd zapisu badania: " + res.error.message);
      }
    } catch (err: any) {
      alert("Błąd zapisu: " + err.message);
    } finally {
      setIsSavingBadanie(false);
    }
  };

  // --- ZARZĄDZANIE WŁASNYMI TABELAMI BADAŃ KRWI (MAX 15 TABEL) ---
  const handleAddNewCustomTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTabelaNazwa.trim()) return;

    if (wlasneTabeleBadan.length >= 15) {
      alert("Osiągnięto limit maksymalnie 15 tabel wskaźników krwi.");
      return;
    }

    const nowaTabela: WlasnaTabelaBadan = {
      id: `tab_${Date.now()}`,
      nazwa: newTabelaNazwa.trim(),
      jednostka_domyslna: newTabelaJednostka.trim() || undefined,
      wpisy: []
    };

    const updated = [...wlasneTabeleBadan, nowaTabela];
    await saveWlasneTabeleDoBazy(updated);
    setNewTabelaNazwa('');
    setNewTabelaJednostka('');
    setIsAddTabelaModalOpen(false);
  };

  const handleDeleteCustomTable = async (tableId: string) => {
    if (!confirm("Czy na pewno chcesz usunąć tę tabelę wraz ze wszystkimi wpisami i wykresem?")) return;
    const updated = wlasneTabeleBadan.filter(t => t.id !== tableId);
    await saveWlasneTabeleDoBazy(updated);
  };

  const handleMoveTableUp = async (index: number) => {
    if (index <= 0) return;
    const updated = [...wlasneTabeleBadan];
    const item = updated[index];
    updated.splice(index, 1);
    updated.splice(index - 1, 0, item);
    await saveWlasneTabeleDoBazy(updated);
  };

  const handleMoveTableDown = async (index: number) => {
    if (index >= wlasneTabeleBadan.length - 1) return;
    const updated = [...wlasneTabeleBadan];
    const item = updated[index];
    updated.splice(index, 1);
    updated.splice(index + 1, 0, item);
    await saveWlasneTabeleDoBazy(updated);
  };

  const handleAddMeasurementToTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tabelaDoWpisuModal || !wpisBadaniaForm.wynik) return;

    const numVal = parseFloat(wpisBadaniaForm.wynik);
    if (isNaN(numVal)) {
      alert("Wynik musi być prawidłową liczbą.");
      return;
    }

    const targetTable = wlasneTabeleBadan.find(t => t.id === tabelaDoWpisuModal);
    if (!targetTable) return;

    const newWpis: WlasneBadanieWpis = {
      id: `wpis_${Date.now()}`,
      data_badania: wpisBadaniaForm.data_badania,
      wynik: numVal,
      jednostka: wpisBadaniaForm.jednostka.trim() || targetTable.jednostka_domyslna || ''
    };

    const updated = wlasneTabeleBadan.map(t => {
      if (t.id === tabelaDoWpisuModal) {
        const sortedWpisy = [...t.wpisy, newWpis].sort((a, b) => 
          new Date(b.data_badania).getTime() - new Date(a.data_badania).getTime()
        );
        return { ...t, wpisy: sortedWpisy };
      }
      return t;
    });

    await saveWlasneTabeleDoBazy(updated);
    setTabelaDoWpisuModal(null);
    setWpisBadaniaForm({
      data_badania: new Date().toISOString().split('T')[0],
      wynik: '',
      jednostka: ''
    });
  };

  const handleDeleteMeasurementFromTable = async (tableId: string, wpisId: string) => {
    const isConfirmed = confirm("Czy na pewno chcesz usunąć ten wynik z tabeli?");
    if (!isConfirmed) return;

    const updated = wlasneTabeleBadan.map(t => {
      if (t.id === tableId) {
        return { ...t, wpisy: t.wpisy.filter(w => w.id !== wpisId) };
      }
      return t;
    });
    await saveWlasneTabeleDoBazy(updated);
  };

  const toggleTableHistory = (tableId: string) => {
    setExpandedTableHistory(prev => ({ ...prev, [tableId]: !prev[tableId] }));
  };

  // --- REDUKCJA LOGIKA ---
  const handleCreateEdycja = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edycjaFormData.nazwa.trim()) return;

    const { data, error } = await supabase.from('klub_redukcja_edycje').insert([{
      nazwa: edycjaFormData.nazwa.trim(),
      data_start: edycjaFormData.data_start,
      data_koniec: edycjaFormData.data_koniec,
      wpisowe_kwota: parseFloat(edycjaFormData.wpisowe_kwota) || 30.00,
      min_uczestnikow: parseInt(edycjaFormData.min_uczestnikow) || 5,
      opis: edycjaFormData.opis.trim(),
      status: edycjaFormData.status
    }]).select();

    if (!error && data) {
      alert("Nowe wyzwanie redukcji zostało utworzone!");
      setIsNewEdycjaModalOpen(false);
      await fetchRedukcjaData();
    } else {
      alert("Błąd tworzenia wyzwania: " + error?.message);
    }
  };

  const handleArchiveEdycja = async (id: number) => {
    if (!confirm("Czy na pewno chcesz zakończyć tę edycję i przenieść ją do archiwum?")) return;
    const { error } = await supabase
      .from('klub_redukcja_edycje')
      .update({ status: 'zakonczone' })
      .eq('id', id);

    if (!error) {
      await fetchRedukcjaData();
    }
  };

  const handleCancelAndRefundEdycja = async (edycja: RedukcjaEdycja) => {
    const oplaceniUczestnicy = (uczestnicyRedukcji || []).filter(u => u.oplacone);
    const kwotaZwrotu = Number(edycja.wpisowe_kwota) || 30.00;

    const potw = confirm(
      `Minimalna liczba osób (${edycja.min_uczestnikow || 0}) nie została osiągnięta.\n\nCzy chcesz odwołać to wyzwanie i automatycznie zwrócić wpisowe (${kwotaZwrotu} zł) do portfela każdego z ${oplaceniUczestnicy.length} opłaconych uczestników?`
    );
    if (!potw) return;

    setIsLoading(true);
    try {
      for (const u of oplaceniUczestnicy) {
        const { data: klientData } = await supabase
          .from('klienci')
          .select('id, portfel, "E-mail"')
          .eq('id', u.klient_id)
          .maybeSingle();

        if (klientData) {
          const currentWallet = Number(klientData.portfel) || 0;
          await supabase
            .from('klienci')
            .update({ portfel: currentWallet + kwotaZwrotu })
            .eq('id', u.klient_id);

          await supabase.from('powiadomienia').insert([{
            klient_id: u.klient_id,
            email: klientData['E-mail'] || '',
            tytul: `Zwrot wpisowego: ${edycja.nazwa}`,
            tresc: `Wyzwanie "${edycja.nazwa}" nie osiągnęło minimalnej liczby uczestników (${edycja.min_uczestnikow || 0} osób). Kwota wpisowego (${kwotaZwrotu} zł) została zwrócona do Twojego portfela klubowicza.`,
            przeczytane: false
          }]);
        }
      }

      await supabase
        .from('klub_redukcja_edycje')
        .update({ status: 'anulowane' })
        .eq('id', edycja.id);

      alert(`Wyzwanie zostało odwołane. Zwrócono środki do portfeli ${oplaceniUczestnicy.length} klubowiczów oraz wysłano powiadomienia.`);
      await fetchRedukcjaData();
    } catch (err: any) {
      console.error("Błąd podczas procedury zwrotu:", err);
      alert("Wystąpił błąd podczas zwrotu środków: " + err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteEdycja = async (id: number) => {
    if (!confirm("Czy na pewno chcesz CAŁKOWICIE USUNĄĆ to wyzwanie oraz wszystkich jego uczestników i pomiary? Operacji tej nie można cofnąć!")) return;
    const { error } = await supabase
      .from('klub_redukcja_edycje')
      .delete()
      .eq('id', id);

    if (!error) {
      alert("Wyzwanie zostało trwale usunięte.");
      setSelectedEdycjaId(null);
      await fetchRedukcjaData();
    } else {
      alert("Błąd usuwania wyzwania: " + error.message);
    }
  };

  const handleDeleteParticipant = async (uczestnikId: number) => {
    if (!confirm("Czy na pewno chcesz usunąć tego uczestnika z wyzwania?")) return;
    const { error } = await supabase
      .from('klub_redukcja_uczestnicy')
      .delete()
      .eq('id', uczestnikId);

    if (!error && selectedEdycjaId) {
      alert("Uczestnik został usunięty z wyzwania.");
      await loadEdycjaDetails(selectedEdycjaId);
    } else if (error) {
      alert("Błąd usuwania uczestnika: " + error.message);
    }
  };

  const handleManualAddParticipant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEdycjaId || !manualAddKlientId) {
      alert("Wybierz klubowicza z listy!");
      return;
    }

    const { error } = await supabase.from('klub_redukcja_uczestnicy').insert([{
      edycja_id: selectedEdycjaId,
      klient_id: manualAddKlientId,
      oplacone: manualAddOplacone,
      metoda_platnosci: manualAddMetoda,
      brak_pomiaru_koncowego: false,
      pokaz_pomiary: true,
      punkty_calkowite: 0.00
    }]);

    if (!error) {
      alert("Klubowicz został pomyślnie dodany do wyzwania! (Kwota wpisowego trafia do kasy klubu)");
      setIsManualAddModalOpen(false);
      setManualAddKlientId('');
      setManualAddSearchQuery('');
      await loadEdycjaDetails(selectedEdycjaId);
    } else {
      if (error.code === '23505') {
        alert("Ten klubowicz jest już zapisany w tej edycji!");
      } else {
        alert("Błąd dodawania: " + error.message);
      }
    }
  };

  const handleOpenEditNagroda = (nagroda: RedukcjaNagroda) => {
    setEditingNagrodaId(nagroda.id);
    setNagrodaFormData({
      miejsce: String(nagroda.miejsce),
      tytul: nagroda.tytul,
      opis: nagroda.opis || ""
    });
    setIsAddNagrodaModalOpen(true);
  };

  const handleSaveNagroda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEdycjaId || !nagrodaFormData.tytul.trim()) return;

    const payload = {
      edycja_id: selectedEdycjaId,
      miejsce: parseInt(nagrodaFormData.miejsce) || 1,
      tytul: nagrodaFormData.tytul.trim(),
      opis: nagrodaFormData.opis.trim() || null
    };

    if (editingNagrodaId) {
      const { error } = await supabase
        .from('klub_redukcja_nagrody')
        .update(payload)
        .eq('id', editingNagrodaId);

      if (!error) {
        alert("Nagroda została zaktualizowana!");
        setEditingNagrodaId(null);
        setNagrodaFormData({ miejsce: "1", tytul: "", opis: "" });
        setIsAddNagrodaModalOpen(false);
        await loadEdycjaDetails(selectedEdycjaId);
      } else {
        alert("Błąd aktualizacji nagrody: " + error.message);
      }
    } else {
      const { error } = await supabase.from('klub_redukcja_nagrody').insert([payload]);

      if (!error) {
        alert("Nagroda została dodana do tego wyzwania!");
        setNagrodaFormData({ miejsce: "1", tytul: "", opis: "" });
        setIsAddNagrodaModalOpen(false);
        await loadEdycjaDetails(selectedEdycjaId);
      } else {
        alert("Błąd dodawania nagrody: " + error.message);
      }
    }
  };

  const handleDeleteNagroda = async (nagrodaId: number) => {
    if (!confirm("Czy na pewno chcesz usunąć tę nagrodę?")) return;
    const { error } = await supabase.from('klub_redukcja_nagrody').delete().eq('id', nagrodaId);
    if (!error && selectedEdycjaId) {
      await loadEdycjaDetails(selectedEdycjaId);
    }
  };

  const handleTogglePokazPomiary = async (uczestnikId: number, currentVal?: boolean) => {
    const newVal = currentVal === false ? true : false;
    setUczestnicyRedukcji(prev =>
      prev.map(u => u.id === uczestnikId ? { ...u, pokaz_pomiary: newVal } : u)
    );

    const { error } = await supabase
      .from('klub_redukcja_uczestnicy')
      .update({ pokaz_pomiary: newVal })
      .eq('id', uczestnikId);

    if (error) {
      alert("Błąd aktualizacji widoczności pomiarów: " + error.message);
      if (selectedEdycjaId) await loadEdycjaDetails(selectedEdycjaId);
    }
  };

  const redirectToAutopay = async (amount: number, orderId: string, description: string, type: string) => {
    setIsProcessingPayment(true);
    try {
      const response = await authFetch('/api/autopay/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amount,
          orderId: orderId,
          userId: selectedKlient?.id || currentUserId,
          description: description,
          email: selectedKlient ? selectedKlient['E-mail'] : currentUserEmail,
          type: type,
          edycja_id: selectedEdycjaId
        })
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Nie udało się zainicjalizować płatności w Autopay');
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
      alert(`Wystąpił błąd: ${err.message}`);
      setIsProcessingPayment(false);
    }
  };

  // OBSŁUGA REJESTRACJI I PŁATNOŚCI ZA WYZWANIE (AUTOPAY / PORTFEL / GOTÓWKA)
  const handleConfirmJoinWithPayment = async () => {
    const kId = selectedKlient?.id || currentUserId;
    if (!kId || !selectedEdycjaId) {
      alert("Nie można zidentyfikować profilu klubowicza.");
      return;
    }

    const edycja = edycjeRedukcji.find(e => e.id === selectedEdycjaId);
    const kwota = Number(edycja?.wpisowe_kwota) || 30.00;

    if (selectedPaymentMethod === 'autopay') {
      const orderId = `RED-${selectedEdycjaId}-${kId}-${Date.now()}`.substring(0, 32);
      const opisOperacji = `Wpisowe: ${edycja?.nazwa || 'Wyzwanie Redukcji'}`;

      await supabase.from('klub_redukcja_uczestnicy').upsert([{
        edycja_id: selectedEdycjaId,
        klient_id: kId,
        oplacone: false,
        metoda_platnosci: 'autopay',
        brak_pomiaru_koncowego: false,
        pokaz_pomiary: true,
        punkty_calkowite: 0.00
      }], { onConflict: 'edycja_id,klient_id' });

      await redirectToAutopay(kwota, orderId, opisOperacji, 'redukcja_fee');
    } else if (selectedPaymentMethod === 'portfel') {
      setIsProcessingPayment(true);
      try {
        const { data: klientData, error: kErr } = await supabase
          .from('klienci')
          .select('id, portfel, "E-mail"')
          .eq('id', kId)
          .maybeSingle();

        if (kErr || !klientData) {
          throw new Error("Nie udało się pobrać danych profilu klubowicza.");
        }

        const currentWallet = Number(klientData.portfel) || 0;
        if (currentWallet < kwota) {
          alert(`Niewystarczające środki w Twoim portfelu!\nAktualny stan: ${currentWallet.toFixed(2)} zł\nWpisowe: ${kwota.toFixed(2)} zł\n\nWybierz płatność Autopay lub gotówką na recepcji.`);
          setIsProcessingPayment(false);
          return;
        }

        // Opłatę pobiera baza (wpisowe edycji, bez zejścia poniżej zera, raz na edycję) i zapisuje uczestnika.
        let newWallet = currentWallet - kwota;
        const platnosc = await zaplacPortfelemPrzezBaze(supabase, 'redukcja', selectedEdycjaId, kId);
        if (platnosc && !platnosc.ok) {
          throw new Error(platnosc.powod === 'brak środków w portfelu'
            ? 'Niewystarczające środki w portfelu. Wybierz płatność Autopay lub gotówką na recepcji.'
            : (platnosc.powod || 'Nie udało się pobrać wpisowego z portfela.'));
        }
        if (platnosc) {
          newWallet = Number(platnosc.portfel) || 0;
        } else {
          // baza bez nowej funkcji – stary sposób
          const { error: walletUpdateErr } = await supabase
            .from('klienci')
            .update({ portfel: newWallet })
            .eq('id', kId);

          if (walletUpdateErr) {
            throw new Error("Błąd podczas pobierania środków z portfela: " + walletUpdateErr.message);
          }

          const { error: joinErr } = await supabase.from('klub_redukcja_uczestnicy').upsert([{
            edycja_id: selectedEdycjaId,
            klient_id: kId,
            oplacone: true,
            metoda_platnosci: 'portfel',
            brak_pomiaru_koncowego: false,
            pokaz_pomiary: true,
            punkty_calkowite: 0.00
          }], { onConflict: 'edycja_id,klient_id' });

          if (joinErr) {
            throw new Error("Błąd zapisu do wyzwania: " + joinErr.message);
          }
        }

        if (selectedKlient && String(selectedKlient.id) === String(kId)) {
          setSelectedKlient(prev => prev ? { ...prev, portfel: newWallet } : null);
        }
        setKlienci(prev => prev.map(k => String(k.id) === String(kId) ? { ...k, portfel: newWallet } : k));

        try {
          await supabase.from('powiadomienia').insert([{
            klient_id: kId,
            email: klientData['E-mail'] || '',
            tytul: `Opłacono wpisowe: ${edycja?.nazwa || 'Wyzwanie Redukcji'}`,
            tresc: `Pobrano ${kwota.toFixed(2)} zł z Twojego portfela w aplikacji na wpisowe do wyzwania "${edycja?.nazwa || 'Redukcja'}". Dostępne środki po operacji: ${newWallet.toFixed(2)} zł. Powodzenia! 🔥💪`,
            przeczytane: false
          }]);
        } catch (e) {}

        alert(`Zostałeś pomyślnie zarejestrowany!\nWpisowe (${kwota.toFixed(2)} zł) zostało pobrane z Twojego portfela w aplikacji.\nAktualny stan portfela: ${newWallet.toFixed(2)} zł.`);
        setIsJoinModalOpen(false);
        await loadEdycjaDetails(selectedEdycjaId);
      } catch (err: any) {
        console.error("Błąd płatności portfelem:", err);
        alert("Błąd: " + err.message);
      } finally {
        setIsProcessingPayment(false);
      }
    } else {
      const { error } = await supabase.from('klub_redukcja_uczestnicy').upsert([{
        edycja_id: selectedEdycjaId,
        klient_id: kId,
        oplacone: false,
        metoda_platnosci: 'gotowka',
        brak_pomiaru_koncowego: false,
        pokaz_pomiary: true,
        punkty_calkowite: 0.00
      }], { onConflict: 'edycja_id,klient_id' });

      if (!error) {
        alert("Zostałeś zarejestrowany! Wybrałeś płatność gotówką na recepcji — wpłata trafia do kasy klubu po zatwierdzeniu przez trenera.");
        setIsJoinModalOpen(false);
        await loadEdycjaDetails(selectedEdycjaId);
      } else {
        alert("Błąd zapisu: " + error.message);
      }
    }
  };

  const handleCheckboxPaymentToggle = async (uczestnikId: number, newStatus: boolean) => {
    const updatedParticipants = uczestnicyRedukcji.map(u => u.id === uczestnikId ? { ...u, oplacone: newStatus } : u);
    setUczestnicyRedukcji(updatedParticipants);

    const { error } = await supabase
      .from('klub_redukcja_uczestnicy')
      .update({ oplacone: newStatus })
      .eq('id', uczestnikId);

    if (error) {
      alert("Błąd aktualizacji statusu płatności: " + error.message);
      if (selectedEdycjaId) await loadEdycjaDetails(selectedEdycjaId);
    } else if (selectedEdycjaId) {
      await verifyAndAutoActivateChallenge(selectedEdycjaId, updatedParticipants);
    }
  };

  const handleToggleBrakPomiaru = async (uczestnikId: number, currentStatus: boolean) => {
    const newStatus = !currentStatus;
    setUczestnicyRedukcji(prev => prev.map(u => u.id === uczestnikId ? { ...u, brak_pomiaru_koncowego: newStatus } : u));

    const { error } = await supabase
      .from('klub_redukcja_uczestnicy')
      .update({ brak_pomiaru_koncowego: newStatus })
      .eq('id', uczestnikId);

    if (error) {
      alert("Błąd aktualizacji: " + error.message);
      if (selectedEdycjaId) await loadEdycjaDetails(selectedEdycjaId);
    }
  };

  const handleOpenRedukcjaPomiarModal = (etap: 'start' | 'koniec', klientId: number | string) => {
    setTargetPomiarEtap(etap);
    setTargetPomiarKlientId(klientId);

    const existing = (pomiaryRedukcji || []).find(p => String(p.klient_id) === String(klientId) && p.etap === etap);

    setRedukcjaPomiarForm({
      data_pomiaru: existing ? existing.data_pomiaru : new Date().toISOString().split('T')[0],
      waga_kg: existing ? String(existing.waga_kg) : '',
      fat_proc: existing ? String(existing.fat_proc) : '',
      muscle_kg: existing ? String(existing.muscle_kg) : '',
      visceral_level: existing ? String(existing.visceral_level) : ''
    });

    setIsRedukcjaPomiarModalOpen(true);
  };

  const handleSaveRedukcjaPomiar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEdycjaId || !targetPomiarKlientId) return;

    const payload = {
      edycja_id: selectedEdycjaId,
      klient_id: targetPomiarKlientId,
      etap: targetPomiarEtap,
      data_pomiaru: redukcjaPomiarForm.data_pomiaru,
      waga_kg: parseFloat(redukcjaPomiarForm.waga_kg) || 0,
      fat_proc: parseFloat(redukcjaPomiarForm.fat_proc) || 0,
      muscle_kg: parseFloat(redukcjaPomiarForm.muscle_kg) || 0,
      visceral_level: parseInt(redukcjaPomiarForm.visceral_level) || 0
    };

    const { error } = await supabase
      .from('klub_redukcja_pomiary')
      .upsert(payload, { onConflict: 'edycja_id,klient_id,etap' });

    if (!error) {
      await supabase.rpc('fn_przelicz_wynik_redukcji', {
        p_edycja_id: selectedEdycjaId,
        p_klient_id: targetPomiarKlientId
      });

      alert(`Pomiar ${targetPomiarEtap === 'start' ? 'POCZĄTKOWY' : 'KOŃCOWY'} został zapisany!`);
      setIsRedukcjaPomiarModalOpen(false);
      await loadEdycjaDetails(selectedEdycjaId);
    } else {
      alert("Błąd zapisu pomiaru: " + error.message);
    }
  };

  const activeEdycjaObj = edycjeRedukcji.find(e => e.id === selectedEdycjaId) || null;
  const activeUserKlientId = selectedKlient?.id || currentUserId;
  const isCurrentUserJoined = (uczestnicyRedukcji || []).some(u => String(u.klient_id) === String(activeUserKlientId));
  const activeUserParticipant = (uczestnicyRedukcji || []).find(u => String(u.klient_id) === String(activeUserKlientId));

  const formatParticipantDisplayName = (fullName: string) => {
    if (appRole === 'admin' || isCurrentUserJoined) {
      return fullName;
    }
    const parts = (fullName || "").trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0]} ${parts[1].charAt(0)}.`;
    }
    return parts[0] || "Klubowicz";
  };

  const rankingRedukcji = useMemo(() => {
    return (uczestnicyRedukcji || []).map(uczestnik => {
      const klientObj = (klienci || []).find(k => String(k.id) === String(uczestnik.klient_id));
      const startP = (pomiaryRedukcji || []).find(p => String(p.klient_id) === String(uczestnik.klient_id) && p.etap === 'start');
      const koniecP = (pomiaryRedukcji || []).find(p => String(p.klient_id) === String(uczestnik.klient_id) && p.etap === 'koniec');

      let totalPkt = 0;
      let hasBoth = false;
      let deltaWagaKg = 0;
      let deltaWagaProc = 0;
      let deltaFatProc = 0;
      let deltaMuscleKg = 0;

      if (startP && koniecP) {
        hasBoth = true;
        const sW = Number(startP.waga_kg) || 0;
        const kW = Number(koniecP.waga_kg) || 0;
        const sF = Number(startP.fat_proc) || 0;
        const kF = Number(koniecP.fat_proc) || 0;
        const sM = Number(startP.muscle_kg) || 0;
        const kM = Number(koniecP.muscle_kg) || 0;
        const sV = Number(startP.visceral_level) || 0;
        const kV = Number(koniecP.visceral_level) || 0;

        deltaWagaKg = kW - sW;
        deltaWagaProc = sW > 0 ? ((sW - kW) / sW) * 100 : 0;
        deltaFatProc = sF - kF;
        deltaMuscleKg = kM - sM;
        const deltaMuscleProc = sM > 0 ? ((kM - sM) / sM) * 100 : 0;
        const deltaVisceral = sV - kV;

        const pktWaga = deltaWagaProc;
        const pktFat = deltaFatProc * 1.5;
        const pktMuscle = deltaMuscleProc * 1.2;
        const pktVisceral = deltaVisceral * 2.0;

        totalPkt = parseFloat((pktWaga + pktFat + pktMuscle + pktVisceral).toFixed(2)) || 0;
      }

      // Uczestnik ukrył pomiary (albo oglądający nie bierze udziału) – punkty i status z bazy.
      const wynikZBazy = wynikiRedukcji[String(uczestnik.klient_id)];
      if (!hasBoth && wynikZBazy && wynikZBazy.ma_start && wynikZBazy.ma_koniec) {
        hasBoth = true;
        totalPkt = wynikZBazy.punkty;
      }

      const clientRawName = klientObj ? `${klientObj.Imię || ''} ${klientObj.Nazwisko || ''}`.trim() : 'Klubowicz';

      return {
        ...uczestnik,
        rawName: clientRawName,
        klientName: formatParticipantDisplayName(clientRawName),
        klientAvatar: klientObj?.avatarUrl || klientObj?.AvatarUrl || null,
        startP,
        koniecP,
        hasBoth,
        deltaWagaKg,
        deltaWagaProc,
        deltaFatProc,
        deltaMuscleKg,
        totalPkt,
        pokaz_pomiary: uczestnik.pokaz_pomiary !== false
      };
    }).sort((a, b) => {
      if (a.brak_pomiaru_koncowego !== b.brak_pomiaru_koncowego) {
        return a.brak_pomiaru_koncowego ? 1 : -1;
      }
      if (a.hasBoth !== b.hasBoth) {
        return a.hasBoth ? -1 : 1;
      }
      return b.totalPkt - a.totalPkt;
    });
  }, [uczestnicyRedukcji, pomiaryRedukcji, wynikiRedukcji, klienci, appRole, isCurrentUserJoined]);

  const renderTrendIndicator = (val: number, isGoodWhenLower = true, unit = "") => {
    if (val === 0 || isNaN(val) || val === null || val === undefined) {
      return <span className="text-slate-400 font-bold">0.0 {unit}</span>;
    }
    const isPositive = val > 0;
    const isGood = isGoodWhenLower ? !isPositive : isPositive;

    return (
      <span className={`inline-flex items-center gap-0.5 font-black text-xs ${isGood ? 'text-emerald-600' : 'text-rose-600'}`}>
        <span>{isPositive ? '↑' : '↓'}</span>
        <span>{Math.abs(val).toFixed(1)}{unit}</span>
      </span>
    );
  };

  const searchResults = useMemo(() => {
    return serverSearchResults;
  }, [serverSearchResults]);

  const latestMeasurement = measurements[0] || null;
  const previousMeasurement = measurements[1] || null;

  const calculateDiff = (current?: number | null, previous?: number | null) => {
    if (current === undefined || current === null || previous === undefined || previous === null) return null;
    const diff = current - previous;
    return diff > 0 ? `+${diff.toFixed(1)}` : `${diff.toFixed(1)}`;
  };

  // Zakres danych analizy rozszerzony na 8 lat
  const chartData8Years = useMemo(() => {
    const cutoffDate = new Date();
    cutoffDate.setFullYear(cutoffDate.getFullYear() - 8);
    
    return [...(measurements || [])]
      .filter(m => m.data_pomiaru && new Date(m.data_pomiaru) >= cutoffDate)
      .sort((a, b) => new Date(a.data_pomiaru).getTime() - new Date(b.data_pomiaru).getTime());
  }, [measurements]);

  // Logika podziału pomiarów: 5 najnowszych + archiwum wg lat
  const { top5Measurements, olderMeasurementsByYear, availableYears } = useMemo(() => {
    const top5 = measurements.slice(0, 5);
    const older = measurements.slice(5);

    const byYear: Record<string, AnalizaFormyWpis[]> = {};
    older.forEach(m => {
      const year = m.data_pomiaru ? m.data_pomiaru.substring(0, 4) : 'Brak roku';
      if (!byYear[year]) byYear[year] = [];
      byYear[year].push(m);
    });

    const years = Object.keys(byYear).sort((a, b) => b.localeCompare(a));
    return { top5Measurements: top5, olderMeasurementsByYear: byYear, availableYears: years };
  }, [measurements]);

  const toggleYearExpand = (year: string) => {
    setExpandedMeasurementYears(prev => ({ ...prev, [year]: !prev[year] }));
  };

  const calculateKatchMcArdle = () => {
    const w = parseFloat(calcWeight || (latestMeasurement ? String(latestMeasurement.waga) : '0'));
    const bf = parseFloat(calcFat || (latestMeasurement?.tkanka_tluszczowa ? String(latestMeasurement.tkanka_tluszczowa) : '0'));
    const h = parseFloat(calcHeight || String(selectedKlient?.wzrost ?? selectedKlient?.Wzrost ?? selectedKlient?.["Wzrost (cm)"] ?? (latestMeasurement?.wzrost ? String(latestMeasurement.wzrost) : '0')));
    const a = parseFloat(calcAge || (calculateAge(selectedKlient?.Urodziny || selectedKlient?.urodziny)?.toString() || '0'));
    const pal = parseFloat(calcPal);
    const goalModifier = parseFloat(calcGoal);

    if (!w || w <= 0 || !bf || bf <= 0) {
      alert("Wprowadź prawidłową wagę (kg) oraz poziom tkanki tłuszczowej (%).");
      return;
    }

    const lbm = w * (1 - bf / 100);
    let bmr = 370 + (21.6 * lbm);

    if (calcGender === 'kobieta') {
      bmr *= 0.96;
    }

    let bmrMifflin: number | null = null;
    if (h > 0 && a > 0) {
      if (calcGender === 'kobieta') {
        bmrMifflin = Math.round((10 * w) + (6.25 * h) - (5 * a) - 161);
      } else {
        bmrMifflin = Math.round((10 * w) + (6.25 * h) - (5 * a) + 5);
      }
    }

    const tdee = bmr * pal;
    const targetKcal = tdee * (1 + goalModifier);

    const proteinG = Math.round(lbm * 2.2);
    const fatG = Math.round(w * 0.9);
    const proteinKcal = proteinG * 4;
    const fatKcal = fatG * 9;
    const remainingKcal = Math.max(0, targetKcal - proteinKcal - fatKcal);
    const carbsG = Math.round(remainingKcal / 4);
    const waterMl = Math.round(w * 35);

    setCalcResult({
      bmr: Math.round(bmr),
      bmrMifflin: bmrMifflin,
      tdee: Math.round(tdee),
      targetKcal: Math.round(targetKcal),
      protein: proteinG,
      fat: fatG,
      carbs: carbsG,
      water: waterMl
    });
  };

  // Generator wykresów: etykieta co 3. punkt oraz na punkcie ostatnim + interaktywny dymek po kliknięciu
  const renderLineChart = (
    title: string, 
    dataKey: keyof AnalizaFormyWpis, 
    unit: string, 
    strokeColor: string, 
    fillGradient: string
  ) => {
    const validPoints = (chartData8Years || [])
      .map(item => ({
        date: item.data_pomiaru || '',
        miejsce: item.miejsce_pomiaru || 'STUDIO',
        val: item[dataKey] !== null && item[dataKey] !== undefined ? Number(item[dataKey]) : null
      }))
      .filter((p): p is { date: string; miejsce: string; val: number } => p.val !== null && !isNaN(p.val));

    if (validPoints.length < 2) {
      return (
        <div className="bg-white p-4 rounded-2xl border border-sky-200 shadow-sm flex flex-col justify-between">
          <div className="text-xs font-black text-sky-950 uppercase tracking-wider">{title} ({unit})</div>
          <div className="h-40 flex items-center justify-center text-xs text-slate-400 font-bold text-center px-4">
            Wymagane min. 2 pomiary w okresie 8 lat do wygenerowania wykresu.
          </div>
        </div>
      );
    }

    const minVal = Math.min(...validPoints.map(p => p.val));
    const maxVal = Math.max(...validPoints.map(p => p.val));
    const padding = (maxVal - minVal) === 0 ? 2 : (maxVal - minVal) * 0.15;
    const yMin = Math.max(0, minVal - padding);
    const yMax = maxVal + padding;

    const width = 360;
    const height = 150;
    const margin = { top: 18, right: 20, bottom: 25, left: 35 };

    const points = validPoints.map((p, index) => {
      const x = margin.left + (index / (validPoints.length - 1)) * (width - margin.left - margin.right);
      const y = height - margin.bottom - ((p.val - yMin) / (yMax - yMin || 1)) * (height - margin.top - margin.bottom);
      return { x, y, val: p.val, date: p.date, miejsce: p.miejsce };
    });

    const pathD = points.reduce((acc, p, idx) => `${acc} ${idx === 0 ? 'M' : 'L'} ${p.x},${p.y}`, '');
    const areaD = `${pathD} L ${points[points.length - 1].x},${height - margin.bottom} L ${points[0].x},${height - margin.bottom} Z`;

    const chartKeyStr = String(dataKey);
    const activeTooltipForThisChart = activeChartTooltip?.chartKey === chartKeyStr ? activeChartTooltip : null;

    return (
      <div className="bg-white p-4 rounded-2xl border border-sky-200 shadow-sm flex flex-col justify-between relative">
        <div className="flex items-center justify-between border-b border-sky-100 pb-2 mb-2">
          <div className="text-xs font-black text-sky-950 uppercase tracking-wider">{title}</div>
          <div className="text-xs font-black" style={{ color: strokeColor }}>
            Ost: {validPoints[validPoints.length - 1].val} {unit}
          </div>
        </div>

        {/* Interaktywny pływający dymek ze szczegółami po kliknięciu w kropkę */}
        {activeTooltipForThisChart && (
          <div 
            className="absolute z-30 bg-sky-950 text-white p-2.5 rounded-xl shadow-2xl border border-sky-700 text-[11px] animate-in fade-in zoom-in-95 duration-100 pointer-events-auto cursor-default"
            style={{ 
              left: `${Math.min(Math.max((activeTooltipForThisChart.x / width) * 100, 15), 85)}%`, 
              top: `${Math.max((activeTooltipForThisChart.y / height) * 100 - 30, 5)}%`,
              transform: 'translate(-50%, -50%)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-sky-800 pb-1 mb-1">
              <span className="font-bold text-amber-400 text-xs">{activeTooltipForThisChart.val} {unit}</span>
              <button 
                type="button" 
                onClick={() => setActiveChartTooltip(null)} 
                className="text-slate-400 hover:text-white text-[10px] font-bold p-0.5 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="text-[10px] text-slate-300">📅 {activeTooltipForThisChart.date}</div>
            <div className="text-[9px] text-sky-200 mt-0.5 font-bold">
              {activeTooltipForThisChart.miejsce.toUpperCase() === 'STUDIO' ? '🏢 STUDIO' : `📍 ${activeTooltipForThisChart.miejsce}`}
            </div>
          </div>
        )}

        <div className="w-full overflow-x-auto">
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-40">
            <defs>
              <linearGradient id={`grad-${chartKeyStr}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor={fillGradient} stopOpacity="0.4" />
                <stop offset="100%" stopColor={fillGradient} stopOpacity="0.0" />
              </linearGradient>
            </defs>

            <line x1={margin.left} y1={margin.top} x2={width - margin.right} y2={margin.top} stroke="#f1f5f9" strokeWidth="1" />
            <line x1={margin.left} y1={(height - margin.bottom + margin.top) / 2} x2={width - margin.right} y2={(height - margin.bottom + margin.top) / 2} stroke="#f1f5f9" strokeWidth="1" />
            <line x1={margin.left} y1={height - margin.bottom} x2={width - margin.right} y2={height - margin.bottom} stroke="#e2e8f0" strokeWidth="1" />

            <path d={areaD} fill={`url(#grad-${chartKeyStr})`} />
            <path d={pathD} fill="none" stroke={strokeColor} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

            {points.map((p, idx) => {
              const showLabel = idx % 3 === 0 || idx === points.length - 1;
              const isSelected = activeTooltipForThisChart?.index === idx;

              return (
                <g 
                  key={idx} 
                  className="cursor-pointer group"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveChartTooltip({
                      chartKey: chartKeyStr,
                      index: idx,
                      x: p.x,
                      y: p.y,
                      val: p.val,
                      date: p.date,
                      miejsce: p.miejsce
                    });
                  }}
                >
                  <circle cx={p.x} cy={p.y} r="14" fill="transparent" />

                  <circle 
                    cx={p.x} 
                    cy={p.y} 
                    r={isSelected ? "5.5" : "3.5"} 
                    fill={isSelected ? strokeColor : "#ffffff"} 
                    stroke={strokeColor} 
                    strokeWidth={isSelected ? "3" : "2"} 
                    className="transition-all duration-150"
                  />

                  {showLabel && (
                    <text x={p.x} y={p.y - 7} textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0f172a">
                      {p.val}
                    </text>
                  )}

                  {(idx === 0 || idx === points.length - 1 || idx === Math.floor(points.length / 2)) && (
                    <text x={p.x} y={height - 8} textAnchor="middle" fontSize="8" fill="#64748b">
                      {p.date ? p.date.substring(2) : ''}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    );
  };

  const renderBloodParamChart = (wpisy: WlasneBadanieWpis[], nazwaBadania: string, jednostka: string) => {
    const cutoffDate = new Date();
    cutoffDate.setFullYear(cutoffDate.getFullYear() - 5);

    const validPoints = wpisy
      .filter(w => w.data_badania && new Date(w.data_badania) >= cutoffDate && w.wynik !== null && !isNaN(w.wynik))
      .sort((a, b) => new Date(a.data_badania).getTime() - new Date(b.data_badania).getTime());

    if (validPoints.length < 2) {
      return (
        <div className="h-32 flex items-center justify-center text-[11px] text-slate-400 font-bold bg-slate-50/50 rounded-2xl border border-dashed border-sky-200">
          Min. 2 pomiary w okresie 5 lat wygenerują wykres trendu
        </div>
      );
    }

    const minVal = Math.min(...validPoints.map(p => p.wynik));
    const maxVal = Math.max(...validPoints.map(p => p.wynik));
    const padding = (maxVal - minVal) === 0 ? 2 : (maxVal - minVal) * 0.15;
    const yMin = Math.max(0, minVal - padding);
    const yMax = maxVal + padding;

    const width = 360;
    const height = 130;
    const margin = { top: 12, right: 15, bottom: 20, left: 30 };

    const points = validPoints.map((p, index) => {
      const x = margin.left + (index / (validPoints.length - 1)) * (width - margin.left - margin.right);
      const y = height - margin.bottom - ((p.wynik - yMin) / (yMax - yMin || 1)) * (height - margin.top - margin.bottom);
      return { x, y, val: p.wynik, date: p.data_badania };
    });

    const pathD = points.reduce((acc, p, idx) => `${acc} ${idx === 0 ? 'M' : 'L'} ${p.x},${p.y}`, '');
    const areaD = `${pathD} L ${points[points.length - 1].x},${height - margin.bottom} L ${points[0].x},${height - margin.bottom} Z`;

    return (
      <div className="w-full overflow-x-auto bg-gradient-to-b from-sky-50/50 to-white p-3 rounded-2xl border border-sky-100">
        <div className="flex items-center justify-between mb-1 text-[10px] font-bold">
          <span className="text-slate-400 uppercase tracking-wider">Trend 5-letni</span>
          <span className="text-amber-600 font-black">Ost: {validPoints[validPoints.length - 1].wynik} {jednostka}</span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-28">
          <defs>
            <linearGradient id={`grad-blood-${nazwaBadania.replace(/\s+/g, '')}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line x1={margin.left} y1={margin.top} x2={width - margin.right} y2={margin.top} stroke="#f1f5f9" strokeWidth="1" />
          <line x1={margin.left} y1={height - margin.bottom} x2={width - margin.right} y2={height - margin.bottom} stroke="#e2e8f0" strokeWidth="1" />

          <path d={areaD} fill={`url(#grad-blood-${nazwaBadania.replace(/\s+/g, '')})`} />
          <path d={pathD} fill="none" stroke="#d97706" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

          {points.map((p, idx) => (
            <g key={idx}>
              <circle cx={p.x} cy={p.y} r="3" fill="#ffffff" stroke="#d97706" strokeWidth="2" />
              <text x={p.x} y={p.y - 5} textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#0f172a">
                {p.val}
              </text>
              {(idx === 0 || idx === points.length - 1 || idx === Math.floor(points.length / 2)) && (
                <text x={p.x} y={height - 6} textAnchor="middle" fontSize="7.5" fill="#64748b">
                  {p.date ? p.date.substring(2) : ''}
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>
    );
  };

  const clientGenderDisplay = selectedKlient ? (selectedKlient.gender || selectedKlient.Płeć || selectedKlient.plec || 'Nie podano') : '';
  const clientHeightDisplay = getClientHeight(selectedKlient);
  const clientCalculatedAge = selectedKlient ? calculateAge(selectedKlient.Urodziny || selectedKlient.urodziny) : null;

  const niezapisaniKlienci = useMemo(() => {
    return (klienci || []).filter(k => !(uczestnicyRedukcji || []).some(u => String(u.klient_id) === String(k.id)));
  }, [klienci, uczestnicyRedukcji]);

  const filteredNiezapisaniKlienci = useMemo(() => {
    if (!manualAddSearchQuery.trim()) return niezapisaniKlienci;
    const query = manualAddSearchQuery.toLowerCase().trim();
    return niezapisaniKlienci.filter(k => 
      `${k.Imię || ''} ${k.Nazwisko || ''}`.toLowerCase().includes(query) ||
      (k['E-mail'] && k['E-mail'].toLowerCase().includes(query)) ||
      (k['Numer tel.'] && k['Numer tel.'].includes(query))
    );
  }, [niezapisaniKlienci, manualAddSearchQuery]);

  const selectedManualKlientObj = useMemo(() => {
    if (!manualAddKlientId) return null;
    return (klienci || []).find(k => String(k.id) === String(manualAddKlientId)) || null;
  }, [klienci, manualAddKlientId]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-sky-900 font-black text-sm tracking-wider uppercase animate-pulse flex items-center gap-2">
          <span>⚖️</span> Ładowanie Analizy Formy...
        </div>
      </div>
    );
  }

  const renderMeasurementRow = (m: AnalizaFormyWpis) => {
    const isStudio = !m.miejsce_pomiaru || m.miejsce_pomiaru.toUpperCase() === 'STUDIO';
    return (
      <tr key={m.id} className="hover:bg-sky-50/50 transition-colors">
        <td className="p-3 font-black text-sky-950 border-r border-sky-100 sticky left-0 bg-white z-10 whitespace-nowrap">
          <div>{m.data_pomiaru}</div>
          <div className="mt-1">
            {isStudio ? (
              <span className="inline-flex items-center gap-1 bg-amber-500 text-slate-950 text-[9px] font-black px-2 py-0.5 rounded shadow-xs uppercase tracking-wider">
                🏢 STUDIO
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 text-[9px] font-bold px-2 py-0.5 rounded border border-slate-300" title={m.miejsce_pomiaru || ''}>
                📍 {m.miejsce_pomiaru || 'Inne'}
              </span>
            )}
          </div>
        </td>
        <td className="p-3 text-center border-r border-sky-100">{m.obwod_pasa || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.klatka || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.ramie || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.talia || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.biodra || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.udo || '-'}</td>
        <td className="p-3 text-center border-r border-sky-200">{m.lydka || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100 font-black text-sky-950">{m.waga}</td>
        <td className="p-3 text-center border-r border-sky-100 font-semibold">{m.tkanka_tluszczowa ? `${m.tkanka_tluszczowa}%` : '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.miesnie || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.kosci || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.wiek_metaboliczny || '-'}</td>
        <td className="p-3 text-center border-r border-sky-100">{m.woda ? `${m.woda}%` : '-'}</td>
        <td className="p-3 text-center border-r border-sky-200">{m.tluszcz_wisceralny || '-'}</td>
        <td className="p-3 text-center">
          <div className="flex items-center justify-center gap-1.5">
            <button
              onClick={() => {
                setEditingMeasurementId(m.id);
                const isMStudio = !m.miejsce_pomiaru || m.miejsce_pomiaru.toUpperCase() === 'STUDIO';
                setFormData({
                  data_pomiaru: m.data_pomiaru || new Date().toISOString().split('T')[0],
                  miejsce_typ: isMStudio ? 'STUDIO' : 'INNE',
                  miejsce_inne_opis: isMStudio ? '' : (m.miejsce_pomiaru || ''),
                  wzrost: m.wzrost !== null && m.wzrost !== undefined ? String(m.wzrost) : (selectedKlient ? String(selectedKlient.wzrost ?? selectedKlient.Wzrost ?? selectedKlient["Wzrost (cm)"] ?? '') : ''),
                  waga: m.waga !== null && m.waga !== undefined ? String(m.waga) : '',
                  obwod_pasa: m.obwod_pasa !== null && m.obwod_pasa !== undefined ? String(m.obwod_pasa) : '',
                  klatka: m.klatka !== null && m.klatka !== undefined ? String(m.klatka) : '',
                  ramie: m.ramie !== null && m.ramie !== undefined ? String(m.ramie) : '',
                  talia: m.talia !== null && m.talia !== undefined ? String(m.talia) : '',
                  biodra: m.biodra !== null && m.biodra !== undefined ? String(m.biodra) : '',
                  udo: m.udo !== null && m.udo !== undefined ? String(m.udo) : '',
                  lydka: m.lydka !== null && m.lydka !== undefined ? String(m.lydka) : '',
                  tkanka_tluszczowa: m.tkanka_tluszczowa !== null && m.tkanka_tluszczowa !== undefined ? String(m.tkanka_tluszczowa) : '',
                  miesnie: m.miesnie !== null && m.miesnie !== undefined ? String(m.miesnie) : '',
                  kosci: m.kosci !== null && m.kosci !== undefined ? String(m.kosci) : '',
                  wiek_metaboliczny: m.wiek_metaboliczny !== null && m.wiek_metaboliczny !== undefined ? String(m.wiek_metaboliczny) : '',
                  woda: m.woda !== null && m.woda !== undefined ? String(m.woda) : '',
                  tluszcz_wisceralny: m.tluszcz_wisceralny !== null && m.tluszcz_wisceralny !== undefined ? String(m.tluszcz_wisceralny) : '',
                  kcal: m.kcal !== null && m.kcal !== undefined ? String(m.kcal) : '',
                  bialko: m.bialko !== null && m.bialko !== undefined ? String(m.bialko) : '',
                  tluszcz: m.tluszcz !== null && m.tluszcz !== undefined ? String(m.tluszcz) : '',
                  weglowodany: m.weglowodany !== null && m.weglowodany !== undefined ? String(m.weglowodany) : '',
                  uwagi_trenera: m.uwagi_trenera || '',
                  notatki_klubowicza: m.notatki_klubowicza || ''
                });
                setIsAddModalOpen(true);
              }}
              className="bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 font-bold p-1.5 rounded-lg transition-colors cursor-pointer"
              title="Edytuj ten wpis"
            >
              ✏️
            </button>
            <button
              onClick={() => handleDeleteMeasurement(m.id)}
              className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold p-1.5 rounded-lg transition-colors cursor-pointer"
              title="Usuń wpis"
            >
              🗑️
            </button>
          </div>
        </td>
      </tr>
    );
  };
  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12 font-sans antialiased">
      
      {/* NAGŁÓWEK STRONY */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 rounded-2xl border border-sky-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-2xl">⚖️</span>
            <h1 className="text-xl md:text-2xl font-black text-sky-950 uppercase tracking-wider">
              Analiza Formy i Pomiary
            </h1>
          </div>
          <p className="text-xs text-slate-500 font-medium mt-1">
            {appRole === 'admin' 
              ? "Panel administratora: Wyszukaj podopiecznego, zarządzaj pomiarami, badaniami krwi i planami" 
              : appRole === 'trener'
                ? "Twoje konto trenera: Zobacz swoje wyniki, pomiary, badania krwi oraz dietę lub wyszukaj podopiecznego"
                : "Twój dziennik postępów: Pomiary, skład ciała, badania krwi oraz wytyczne dietetyczne"}
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {hasUnreadChallenge && (
            <button
              onClick={() => markChallengeAsRead()}
              className="bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 px-4 py-2.5 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
              title="Oznacz wyzwanie redukcji jako przeczytane"
            >
              <span>✓</span> Oznacz redukcję jako przeczytaną
            </button>
          )}

          {activeTab === 'pomiary' && ((appRole === 'admin' || (appRole === 'trener' && selectedKlient)) || appRole === 'klubowicz') && (
            <button
              onClick={() => {
                setEditingMeasurementId(null);
                setFormData({
                  data_pomiaru: new Date().toISOString().split('T')[0],
                  miejsce_typ: 'STUDIO',
                  miejsce_inne_opis: '',
                  wzrost: selectedKlient ? String(selectedKlient.wzrost ?? selectedKlient.Wzrost ?? selectedKlient["Wzrost (cm)"] ?? '') : (measurements[0]?.wzrost ? String(measurements[0].wzrost) : ''),
                  waga: '',
                  obwod_pasa: '',
                  klatka: '',
                  ramie: '',
                  talia: '',
                  biodra: '',
                  udo: '',
                  lydka: '',
                  tkanka_tluszczowa: '',
                  miesnie: '',
                  kosci: '',
                  wiek_metaboliczny: '',
                  woda: '',
                  tluszcz_wisceralny: '',
                  kcal: measurements[0]?.kcal ? String(measurements[0].kcal) : '',
                  bialko: measurements[0]?.bialko ? String(measurements[0].bialko) : '',
                  tluszcz: measurements[0]?.tluszcz ? String(measurements[0].tluszcz) : '',
                  weglowodany: measurements[0]?.weglowodany ? String(measurements[0].weglowodany) : '',
                  uwagi_trenera: '',
                  notatki_klubowicza: ''
                });
                setIsAddModalOpen(true);
              }}
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-4 py-2.5 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer uppercase tracking-wider"
            >
              <span>+</span> {appRole === 'klubowicz' || appRole === 'trener' ? 'Dodaj swój pomiar' : 'Dodaj pomiar'}
            </button>
          )}

          {activeTab === 'badania' && activeBadaniaSubTab === 'dokumenty' && (
            <button
              onClick={handleOpenNewBadanieModal}
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-4 py-2.5 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer uppercase tracking-wider"
            >
              <span>+</span> {appRole === 'klubowicz' ? 'Dodaj Wyniki Krwi (PDF)' : 'Dodaj Wyniki / Analizę Krwi'}
            </button>
          )}

          {activeTab === 'badania' && activeBadaniaSubTab === 'wlasne_tabele' && (
            <button
              onClick={() => setIsAddTabelaModalOpen(true)}
              disabled={wlasneTabeleBadan.length >= 15}
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-4 py-2.5 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer uppercase tracking-wider disabled:opacity-50"
            >
              <span>+</span> Dodaj nową tabelę ({wlasneTabeleBadan.length}/15)
            </button>
          )}

          {activeTab === 'redukcja' && appRole === 'admin' && (
            <button
              onClick={() => setIsNewEdycjaModalOpen(true)}
              className="bg-slate-900 hover:bg-slate-800 text-white font-black text-xs px-4 py-2.5 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer uppercase tracking-wider"
            >
              <span>+</span> Nowe Wyzwanie Redukcji
            </button>
          )}
        </div>
      </div>

      {/* PASEK ZAKŁADEK GŁÓWNYCH */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-2xl bg-sky-100/60 p-1.5 border border-sky-200 text-[11px] sm:text-xs font-bold shadow-inner">
        <button
          onClick={() => setActiveTab('pomiary')}
          className={`py-2.5 px-2 sm:py-3 sm:px-4 rounded-xl transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center cursor-pointer ${
            activeTab === 'pomiary'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'text-slate-600 hover:text-sky-950 hover:bg-white/50'
          }`}
        >
          <span>📏</span> <span>1. Pomiary</span>
        </button>
        <button
          onClick={() => setActiveTab('makro')}
          className={`py-2.5 px-2 sm:py-3 sm:px-4 rounded-xl transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center cursor-pointer ${
            activeTab === 'makro'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'text-slate-600 hover:text-sky-950 hover:bg-white/50'
          }`}
        >
          <span>🥗</span> <span>2. Dieta i Makro</span>
        </button>
        <button
          onClick={() => {
            setActiveTab('redukcja');
            markChallengeAsRead();
          }}
          className={`py-2.5 px-2 sm:py-3 sm:px-4 rounded-xl transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center cursor-pointer relative ${
            activeTab === 'redukcja'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'text-slate-600 hover:text-sky-950 hover:bg-white/50'
          }`}
        >
          <span>🔥</span> 
          <span>3. Redukcja</span>

          {appRole === 'admin' && hasFinishedChallengeAwaitingTally ? (
            <span className="relative flex h-4 w-4 ml-1" title="Termin wyzwania minął! Podlicz punkty i rozdaj nagrody.">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          ) : hasUnreadChallenge && (
            <span className="relative flex h-4 w-4 ml-1">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          )}
        </button>
        <button
          onClick={() => {
            setActiveTab('badania');
          }}
          className={`py-2.5 px-2 sm:py-3 sm:px-4 rounded-xl transition-all flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center cursor-pointer relative ${
            activeTab === 'badania'
              ? 'bg-amber-500 text-slate-950 font-black shadow-md'
              : 'text-slate-600 hover:text-sky-950 hover:bg-white/50'
          }`}
        >
          <span>🩸</span> 
          <span>4. Badania Krwi</span>

          {((appRole === 'admin' || appRole === 'trener') && hasPendingBloodTestsForAdmin) ? (
            <span className="relative flex h-4 w-4 ml-1" title={`Nowe badania oczekujące na analizę: ${wszystkieOczekujaceBadania.length}`}>
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          ) : hasUnreadInterpretation && (
            <span className="relative flex h-4 w-4 ml-1" title="Trener dodał nową interpretację Twoich badań krwi!">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          )}
        </button>
      </div>

      {/* WYSZUKIWARKA KLUBOWICZA */}
      {(appRole === 'admin' || appRole === 'trener') && (
        <div className="bg-white p-5 rounded-2xl border border-sky-200 shadow-sm space-y-3 relative">
          <label className="text-xs font-black text-sky-950 uppercase tracking-wider flex items-center justify-between">
            <span className="flex items-center gap-2"><span>🔍</span> Wyszukaj podopiecznego (opcjonalnie):</span>
            {appRole === 'trener' && selectedKlient && selectedKlient['E-mail']?.toLowerCase() === currentUserEmail && (
              <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                Obecnie wyświetlasz swoje własne dane
              </span>
            )}
          </label>
          <div className="relative">
            <input
              type="text"
              placeholder="Wpisz imię, nazwisko lub e-mail (min. 2 znaki), aby przejrzeć podopiecznego..."
              value={searchQuery}
              onFocus={() => setIsSearchFocused(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setIsSearchFocused(true);
              }}
              className="w-full bg-sky-50/60 border border-sky-200 rounded-xl px-4 py-2.5 text-xs text-slate-800 focus:outline-none focus:border-sky-500 font-semibold"
            />
            {isSearchingServer && (
              <span className="absolute right-12 top-3 text-[10px] font-bold text-sky-600 animate-pulse">
                Szukam...
              </span>
            )}
            {searchQuery && (
              <button
                onClick={async () => {
                  setSearchQuery('');
                  const myProfile = (klienci || []).find(c => (c['E-mail'] || '').toLowerCase().trim() === currentUserEmail);
                  if (myProfile) {
                    setSelectedKlient(myProfile);
                    fetchMeasurements(myProfile.id, currentUserEmail);
                    fetchBadaniaKrwi(myProfile.id, currentUserEmail);
                  } else {
                    setSelectedKlient(null);
                    setMeasurements([]);
                    setBadaniaList([]);
                  }
                }}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 font-bold text-xs cursor-pointer"
              >
                ✕ Wróć do moich danych
              </button>
            )}

            {isSearchFocused && searchResults.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-sky-200 rounded-2xl shadow-xl z-30 max-h-64 overflow-y-auto divide-y divide-sky-100">
                {searchResults.map((klient) => {
                  const avatar = klient.avatarUrl || klient.AvatarUrl;
                  const plecTxt = klient.gender || klient.Płeć || klient.plec || 'Nie podano';
                  const wTxt = getClientHeight(klient);
                  const kAge = calculateAge(klient.Urodziny || klient.urodziny);
                  return (
                    <div
                      key={klient.id}
                      onClick={() => handleSelectClient(klient)}
                      className="p-3 hover:bg-sky-50 cursor-pointer flex items-center justify-between text-xs transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full overflow-hidden bg-sky-100 flex items-center justify-center font-bold text-sky-900 text-xs shrink-0 border border-amber-500">
                          {avatar ? (
                            <img src={avatar} alt="Avatar" className="w-full h-full object-cover" />
                          ) : (
                            <span className="uppercase">{klient.Imię?.[0] || 'K'}{klient.Nazwisko?.[0] || ''}</span>
                          )}
                        </div>
                        <div>
                          <div className="font-bold text-sky-950">
                            {klient.Imię} {klient.Nazwisko} 
                            <span className="text-[10px] text-slate-400 font-normal ml-1">
                              ({plecTxt} • {wTxt} {kAge ? `• ${kAge} lat` : ''})
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500">{klient['E-mail']}</div>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-1 rounded-lg border border-amber-200">
                        Wybierz ➔
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* KARTA WYBRANEGO PODOPIECZNEGO */}
      {selectedKlient ? (
        <div className="bg-gradient-to-r from-sky-950 to-slate-900 p-4 rounded-2xl text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-md">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full overflow-hidden border-2 border-amber-400 bg-sky-900 flex items-center justify-center text-amber-300 font-black text-sm shrink-0">
              {(selectedKlient.avatarUrl || selectedKlient.AvatarUrl) ? (
                <img src={selectedKlient.avatarUrl || selectedKlient.AvatarUrl} alt="Profil" className="w-full h-full object-cover" />
              ) : (
                <span className="uppercase">{selectedKlient.Imię?.[0] || ''}{selectedKlient.Nazwisko?.[0] || ''}</span>
              )}
            </div>
            <div>
              <div className="text-sm font-black tracking-wide text-amber-400 uppercase flex items-center gap-2 flex-wrap">
                <span>{selectedKlient.Imię} {selectedKlient.Nazwisko}</span>
                <span className="bg-sky-900 text-sky-200 text-[10px] px-2 py-0.5 rounded-full border border-sky-700 font-bold">
                  Płeć: {clientGenderDisplay}
                </span>
                <span className="bg-sky-900 text-amber-300 text-[10px] px-2 py-0.5 rounded-full border border-sky-700 font-bold">
                  Wzrost: {clientHeightDisplay}
                </span>
                <span className="bg-sky-900 text-emerald-300 text-[10px] px-2 py-0.5 rounded-full border border-sky-700 font-bold">
                  Wiek: {clientCalculatedAge ? `${clientCalculatedAge} lat` : 'Brak'}
                </span>
              </div>
              <div className="text-xs text-sky-200/80 mt-0.5">
                {selectedKlient['E-mail']} • {selectedKlient['Numer tel.'] || 'Brak tel.'}
              </div>
            </div>
          </div>

          {latestMeasurement && (
            <div className="flex items-center gap-4 bg-sky-900/50 px-4 py-2 rounded-xl border border-sky-800 text-xs">
              <div>
                <span className="text-[10px] text-sky-300 block uppercase font-bold">Ostatni pomiar</span>
                <span className="font-black text-white">{latestMeasurement.data_pomiaru}</span>
              </div>
              <div className="border-l border-sky-700 pl-4">
                <span className="text-[10px] text-sky-300 block uppercase font-bold">Waga</span>
                <span className="font-black text-amber-400">{latestMeasurement.waga} kg</span>
              </div>
              {latestMeasurement.tkanka_tluszczowa && (
                <div className="border-l border-sky-700 pl-4">
                  <span className="text-[10px] text-sky-300 block uppercase font-bold">Tk. tłuszczowa</span>
                  <span className="font-black text-emerald-400">{latestMeasurement.tkanka_tluszczowa}%</span>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        appRole === 'admin' && activeTab !== 'badania' && (
          <div className="bg-sky-50 border border-sky-200 rounded-2xl p-8 text-center text-slate-500 text-xs font-bold space-y-1">
            <span className="text-2xl block mb-2">👤</span>
            Użyj powyższego pola wyszukiwania, aby wybrać klubowicza i załadować jego historię pomiarów oraz badań krwi.
          </div>
        )
      )}
      
      {/* ZAKŁADKA 1: POMIARY */}
      {activeTab === 'pomiary' && (selectedKlient || appRole === 'klubowicz' || appRole === 'trener') && (
        <div className="space-y-6">
          {latestMeasurement ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-sm text-center">
                <div className="text-[10px] font-bold text-slate-400 uppercase">Waga</div>
                <div className="text-lg font-black text-sky-950 mt-1">{latestMeasurement.waga} kg</div>
                {previousMeasurement && (
                  <div className="text-[10px] font-bold text-amber-600">
                    {calculateDiff(latestMeasurement.waga, previousMeasurement.waga)} kg
                  </div>
                )}
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-sm text-center">
                <div className="text-[10px] font-bold text-slate-400 uppercase">Tk. tłuszczowa</div>
                <div className="text-lg font-black text-sky-950 mt-1">{latestMeasurement.tkanka_tluszczowa || '-'} %</div>
                {previousMeasurement && (
                  <div className="text-[10px] font-bold text-amber-600">
                    {calculateDiff(latestMeasurement.tkanka_tluszczowa, previousMeasurement.tkanka_tluszczowa)} %
                  </div>
                )}
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-sm text-center">
                <div className="text-[10px] font-bold text-slate-400 uppercase">Mięśnie</div>
                <div className="text-lg font-black text-sky-950 mt-1">{latestMeasurement.miesnie || '-'} kg</div>
                {previousMeasurement && (
                  <div className="text-[10px] font-bold text-emerald-600">
                    {calculateDiff(latestMeasurement.miesnie, previousMeasurement.miesnie)} kg
                  </div>
                )}
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-sm text-center">
                <div className="text-[10px] font-bold text-slate-400 uppercase">Obw. Pasa</div>
                <div className="text-lg font-black text-sky-950 mt-1">{latestMeasurement.obwod_pasa || '-'} cm</div>
                {previousMeasurement && (
                  <div className="text-[10px] font-bold text-amber-600">
                    {calculateDiff(latestMeasurement.obwod_pasa, previousMeasurement.obwod_pasa)} cm
                  </div>
                )}
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-sm text-center">
                <div className="text-[10px] font-bold text-slate-400 uppercase">Klatka</div>
                <div className="text-lg font-black text-sky-950 mt-1">{latestMeasurement.klatka || '-'} cm</div>
                {previousMeasurement && (
                  <div className="text-[10px] font-bold text-amber-600">
                    {calculateDiff(latestMeasurement.klatka, previousMeasurement.klatka)} cm
                  </div>
                )}
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-sm text-center">
                <div className="text-[10px] font-bold text-slate-400 uppercase">Talia</div>
                <div className="text-lg font-black text-sky-950 mt-1">{latestMeasurement.talia || '-'} cm</div>
                {previousMeasurement && (
                  <div className="text-[10px] font-bold text-amber-600">
                    {calculateDiff(latestMeasurement.talia, previousMeasurement.talia)} cm
                  </div>
                )}
              </div>
              <div className="bg-white p-3.5 rounded-2xl border border-sky-200 shadow-sm text-center">
                <div className="text-[10px] font-bold text-slate-400 uppercase">Biodra</div>
                <div className="text-lg font-black text-sky-950 mt-1">{latestMeasurement.biodra || '-'} cm</div>
                {previousMeasurement && (
                  <div className="text-[10px] font-bold text-amber-600">
                    {calculateDiff(latestMeasurement.biodra, previousMeasurement.biodra)} cm
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-sky-50 border border-sky-200 rounded-2xl p-6 text-center text-xs text-slate-600 font-bold">
              Brak zarejestrowanych pomiarów dla wybranego profilu.
            </div>
          )}

          {/* TABELA POMIARÓW: 5 NAJNOWSZYCH + ROZWIJANA LISTA NA LATA */}
          <div className="bg-white rounded-2xl border border-sky-200 shadow-sm overflow-hidden">
            <div className="p-4 bg-slate-50 border-b border-sky-100 flex items-center justify-between">
              <h3 className="font-black text-xs text-sky-950 uppercase tracking-wider flex items-center gap-2">
                <span>📋</span> Karta Pomiarów i Składu Ciała (Ostatnie 5 wpisów)
              </h3>
              <span className="text-[10px] font-bold text-slate-500">
                Łącznie w bazie: {measurements.length}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse min-w-[1100px]">
                <thead>
                  <tr className="bg-sky-950 text-amber-400 font-black uppercase text-[10px] tracking-wider">
                    <th className="p-3 border-r border-sky-900 sticky left-0 bg-sky-950 z-10">Data i Miejsce</th>
                    <th className="p-3 border-r border-sky-900 bg-sky-900/40 text-center" colSpan={7}>Obwody Centymetrem (cm)</th>
                    <th className="p-3 border-r border-sky-900 bg-slate-800/60 text-center" colSpan={7}>Analiza Składu Ciała</th>
                    <th className="p-3 text-center">Akcje / Edycja</th>
                  </tr>
                  <tr className="bg-sky-50 text-slate-700 font-bold border-b border-sky-200 text-[11px]">
                    <th className="p-2.5 border-r border-sky-200 sticky left-0 bg-sky-50 z-10">Data / Lokalizacja</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Obw. pasa</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Klatka</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Ramię</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Talia</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Biodra</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Udo</th>
                    <th className="p-2.5 border-r border-sky-200 text-center">Łydka</th>
                    <th className="p-2.5 border-r border-sky-100 text-center font-black text-sky-950">Waga (kg)</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Tk. tłuszcz. (%)</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Mięśnie (kg)</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Kości (kg)</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Wiek metab.</th>
                    <th className="p-2.5 border-r border-sky-100 text-center">Woda (%)</th>
                    <th className="p-2.5 border-r border-sky-200 text-center">Tł. wiscer.</th>
                    <th className="p-2.5 text-center">Akcje</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sky-100">
                  {top5Measurements.length > 0 ? (
                    top5Measurements.map((m) => renderMeasurementRow(m))
                  ) : (
                    <tr>
                      <td colSpan={16} className="p-6 text-center text-slate-400 font-bold">
                        Brak wpisów pomiarowych do wyświetlenia.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* LISTA ROZWIJANA DLA POMIARÓW POWYŻEJ 5 WPISÓW Z PODZIAŁEM NA LATA */}
            {availableYears.length > 0 && (
              <div className="p-4 bg-sky-50/50 border-t border-sky-200 space-y-3">
                <div className="text-xs font-black text-sky-950 uppercase tracking-wider flex items-center gap-2">
                  <span>📂</span> Pomiary archiwalne (podział na lata):
                </div>
                <div className="space-y-2">
                  {availableYears.map(year => {
                    const isExpanded = !!expandedMeasurementYears[year];
                    const count = olderMeasurementsByYear[year]?.length || 0;
                    return (
                      <div key={year} className="bg-white rounded-xl border border-sky-200 shadow-2xs overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleYearExpand(year)}
                          className="w-full p-3 flex items-center justify-between font-bold text-xs text-sky-950 hover:bg-sky-50 transition-colors cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <span>📅</span> <b>Rok {year}</b> ({count} {count === 1 ? 'wpis' : 'wpisów'})
                          </span>
                          <span className="text-amber-600 text-sm font-black">
                            {isExpanded ? '▲ Zwiń' : '▼ Rozwiń rok'}
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="overflow-x-auto border-t border-sky-100">
                            <table className="w-full text-xs text-left border-collapse min-w-[1100px]">
                              <tbody className="divide-y divide-sky-100">
                                {olderMeasurementsByYear[year].map(m => renderMeasurementRow(m))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* AKORDEON 1: WYKRESY SKŁADU CIAŁA (ZAKRES 8 LAT) */}
          <div className="bg-white rounded-2xl border border-sky-200 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setIsCompositionChartsExpanded(!isCompositionChartsExpanded)}
              className="w-full p-4 flex items-center justify-between font-bold text-xs text-sky-950 hover:bg-sky-50 transition-colors cursor-pointer bg-slate-50 border-b border-sky-100"
            >
              <span className="flex items-center gap-2">
                <span className="text-base">📈</span>
                <span className="font-black uppercase tracking-wider text-xs sm:text-sm">Wykresy Składu Ciała (Zakres 8 Lat)</span>
                <span className="text-[10px] text-slate-500 font-bold ml-1">({chartData8Years.length} pomiarów)</span>
              </span>
              <span className="text-amber-600 text-xs sm:text-sm font-black">
                {isCompositionChartsExpanded ? '▲ Zwiń wykresy' : '▼ Rozwiń wykresy'}
              </span>
            </button>

            {isCompositionChartsExpanded && (
              <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {renderLineChart("Waga", "waga", "kg", "#0284c7", "#0284c7")}
                {renderLineChart("Tkanka Tłuszczowa", "tkanka_tluszczowa", "%", "#f59e0b", "#f59e0b")}
                {renderLineChart("Masa Mięśniowa", "miesnie", "kg", "#10b981", "#10b981")}
                {renderLineChart("Wiek Metaboliczny", "wiek_metaboliczny", "lat", "#8b5cf6", "#8b5cf6")}
                {renderLineChart("Tłuszcz Wisceralny", "tluszcz_wisceralny", "lvl", "#ef4444", "#ef4444")}
              </div>
            )}
          </div>

          {/* AKORDEON 2: WYKRESY OBWODÓW CIAŁA (ZAKRES 8 LAT) */}
          <div className="bg-white rounded-2xl border border-sky-200 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setIsCircumferenceChartsExpanded(!isCircumferenceChartsExpanded)}
              className="w-full p-4 flex items-center justify-between font-bold text-xs text-sky-950 hover:bg-sky-50 transition-colors cursor-pointer bg-slate-50 border-b border-sky-100"
            >
              <span className="flex items-center gap-2">
                <span className="text-base">📏</span>
                <span className="font-black uppercase tracking-wider text-xs sm:text-sm">Wykresy Obwodów Ciała (Zakres 8 Lat)</span>
                <span className="text-[10px] text-slate-500 font-bold ml-1">({chartData8Years.length} pomiarów)</span>
              </span>
              <span className="text-amber-600 text-xs sm:text-sm font-black">
                {isCircumferenceChartsExpanded ? '▲ Zwiń obwody' : '▼ Rozwiń obwody'}
              </span>
            </button>

            {isCircumferenceChartsExpanded && (
              <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {renderLineChart("Obwód Pasa", "obwod_pasa", "cm", "#0284c7", "#0284c7")}
                {renderLineChart("Klatka Piersiowa", "klatka", "cm", "#0ea5e9", "#0ea5e9")}
                {renderLineChart("Ramię", "ramie", "cm", "#6366f1", "#6366f1")}
                {renderLineChart("Talia", "talia", "cm", "#f59e0b", "#f59e0b")}
                {renderLineChart("Biodra", "biodra", "cm", "#ec4899", "#ec4899")}
                {renderLineChart("Udo", "udo", "cm", "#10b981", "#10b981")}
                {renderLineChart("Łydka", "lydka", "cm", "#14b8a6", "#14b8a6")}
              </div>
            )}
          </div>

        </div>
      )}

      {/* ZAKŁADKA 2: DIETA I MAKRO */}
      {activeTab === 'makro' && (selectedKlient || appRole === 'klubowicz' || appRole === 'trener') && (
        <div className="space-y-6">
          {latestMeasurement ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-gradient-to-br from-amber-500 to-amber-600 text-slate-950 p-5 rounded-2xl shadow-sm">
                <div className="text-xs font-black uppercase tracking-wider text-slate-900/80">Cel Kaloryczny</div>
                <div className="text-3xl font-black mt-2">{latestMeasurement.kcal || '---'} <span className="text-sm font-bold">kcal</span></div>
                <div className="text-[11px] font-bold text-slate-900/70 mt-1">Zalecenie z dnia: {latestMeasurement.data_pomiaru}</div>
              </div>

              <div className="bg-white p-5 rounded-2xl border border-sky-200 shadow-sm">
                <div className="text-xs font-black uppercase tracking-wider text-slate-400 flex items-center justify-between">
                  <span>Białko</span>
                  <span className="text-rose-600 font-bold">🥩</span>
                </div>
                <div className="text-2xl font-black text-sky-950 mt-2">{latestMeasurement.bialko || '---'} <span className="text-sm font-bold">g</span></div>
                <div className="text-[11px] text-slate-500 font-medium mt-1">
                  {latestMeasurement.bialko ? `${(latestMeasurement.bialko * 4).toFixed(0)} kcal` : 'Brak danych'}
                </div>
              </div>

              <div className="bg-white p-5 rounded-2xl border border-sky-200 shadow-sm">
                <div className="text-xs font-black uppercase tracking-wider text-slate-400 flex items-center justify-between">
                  <span>Tłuszcze</span>
                  <span className="text-amber-500 font-bold">🥑</span>
                </div>
                <div className="text-2xl font-black text-sky-950 mt-2">{latestMeasurement.tluszcz || '---'} <span className="text-sm font-bold">g</span></div>
                <div className="text-[11px] text-slate-500 font-medium mt-1">
                  {latestMeasurement.tluszcz ? `${(latestMeasurement.tluszcz * 9).toFixed(0)} kcal` : 'Brak danych'}
                </div>
              </div>

              <div className="bg-white p-5 rounded-2xl border border-sky-200 shadow-sm">
                <div className="text-xs font-black uppercase tracking-wider text-slate-400 flex items-center justify-between">
                  <span>Węglowodany</span>
                  <span className="text-sky-600 font-bold">🍚</span>
                </div>
                <div className="text-2xl font-black text-sky-950 mt-2">{latestMeasurement.weglowodany || '---'} <span className="text-sm font-bold">g</span></div>
                <div className="text-[11px] text-slate-500 font-medium mt-1">
                  {latestMeasurement.weglowodany ? `${(latestMeasurement.weglowodany * 4).toFixed(0)} kcal` : 'Brak danych'}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-sky-50 border border-sky-200 rounded-2xl p-6 text-center text-xs text-slate-600 font-bold">
              Brak zaleceń dietetycznych dla tego profilu.
            </div>
          )}

          <div className="bg-white rounded-2xl border border-sky-200 shadow-sm overflow-hidden">
            <div className="p-4 bg-slate-50 border-b border-sky-100 flex items-center justify-between">
              <h3 className="font-black text-xs text-sky-950 uppercase tracking-wider flex items-center gap-2">
                <span>🥗</span> Historia Zaleceń Kalorycznych i Makroskładników
              </h3>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-sky-950 text-amber-400 font-black uppercase text-[10px] tracking-wider">
                    <th className="p-3 border-r border-sky-900">Data</th>
                    <th className="p-3 border-r border-sky-900 text-center">Kcal</th>
                    <th className="p-3 border-r border-sky-900 text-center">Białko (g)</th>
                    <th className="p-3 border-r border-sky-900 text-center">Tłuszcz (g)</th>
                    <th className="p-3 border-r border-sky-900 text-center">Węglowodany (g)</th>
                    <th className="p-3">Zalecenia i Wskazówki Trenera</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sky-100">
                  {measurements.filter(m => m.kcal || m.bialko || m.uwagi_trenera).length > 0 ? (
                    measurements.filter(m => m.kcal || m.bialko || m.uwagi_trenera).map((m) => (
                      <tr key={m.id} className="hover:bg-sky-50/50 transition-colors">
                        <td className="p-3 font-black text-sky-950 border-r border-sky-100 whitespace-nowrap">
                          {m.data_pomiaru}
                        </td>
                        <td className="p-3 text-center border-r border-sky-100 font-black text-amber-600">
                          {m.kcal ? `${m.kcal} kcal` : '-'}
                        </td>
                        <td className="p-3 text-center border-r border-sky-100 font-bold">
                          {m.bialko ? `${m.bialko} g` : '-'}
                        </td>
                        <td className="p-3 text-center border-r border-sky-100 font-bold">
                          {m.tluszcz ? `${m.tluszcz} g` : '-'}
                        </td>
                        <td className="p-3 text-center border-r border-sky-100 font-bold">
                          {m.weglowodany ? `${m.weglowodany} g` : '-'}
                        </td>
                        <td className="p-3 text-slate-700 font-medium">
                          {m.uwagi_trenera || 'Brak dodatkowych uwag.'}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-400 font-bold">
                        Brak historii planów dietetycznych.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-sky-200 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-sky-100 pb-3 gap-2">
              <div>
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider flex items-center gap-2">
                  <span>🧮</span> Kalkulator Katch-McArdle & Metabolizmu (BMR & TDEE)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Precyzyjna metoda oparta na beztłuszczowej masie ciała (LBM), uwzględniająca wiek, wzrost, płeć oraz cel kaloryczny.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Płeć *</label>
                <select
                  value={calcGender}
                  onChange={(e) => setCalcGender(e.target.value)}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none font-bold text-sky-950 cursor-pointer"
                >
                  <option value="mezczyzna">👨 Mężczyzna</option>
                  <option value="kobieta">👩 Kobieta</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Waga ciała (kg)</label>
                <input
                  type="number"
                  step="0.1"
                  placeholder={latestMeasurement ? String(latestMeasurement.waga) : "np. 75"}
                  value={calcWeight}
                  onChange={(e) => setCalcWeight(e.target.value)}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Tkanka tł. (%)</label>
                <input
                  type="number"
                  step="0.1"
                  placeholder={latestMeasurement?.tkanka_tluszczowa ? String(latestMeasurement.tkanka_tluszczowa) : "np. 15"}
                  value={calcFat}
                  onChange={(e) => setCalcFat(e.target.value)}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Wzrost (cm)</label>
                <input
                  type="number"
                  step="0.5"
                  placeholder="np. 175"
                  value={calcHeight}
                  onChange={(e) => setCalcHeight(e.target.value)}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Wiek (lat)</label>
                <input
                  type="number"
                  placeholder="np. 35"
                  value={calcAge}
                  onChange={(e) => setCalcAge(e.target.value)}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Aktywność (PAL)</label>
                <select
                  value={calcPal}
                  onChange={(e) => setCalcPal(e.target.value)}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-2.5 py-2 text-slate-800 focus:outline-none font-medium cursor-pointer"
                >
                  <option value="1.2">1.2 – Siedzący tryb</option>
                  <option value="1.375">1.375 – Lekka (1-3 treng.)</option>
                  <option value="1.55">1.55 – Umiarkowana (3-5 treng.)</option>
                  <option value="1.725">1.725 – Duża (6-7 treng.)</option>
                  <option value="1.9">1.9 – Bardzo duża</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Cel procentowy</label>
                <select
                  value={calcGoal}
                  onChange={(e) => setCalcGoal(e.target.value)}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-2.5 py-2 text-slate-800 focus:outline-none font-medium cursor-pointer"
                >
                  <option value="-0.2">🔥 -20% (Głęboka redukcja)</option>
                  <option value="-0.1">📉 -10% (Lekka redukcja)</option>
                  <option value="0">⚖️ 0% (Utrzymanie)</option>
                  <option value="0.1">📈 +10% (Lekka masa)</option>
                  <option value="0.2">💪 +20% (Budowa masy)</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={calculateKatchMcArdle}
                className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-6 py-2.5 rounded-xl shadow-sm text-xs uppercase tracking-wider transition-all cursor-pointer"
              >
                Przelicz zapotrzebowanie ➔
              </button>
            </div>

            {calcResult && (
              <div className="bg-gradient-to-br from-sky-950 to-slate-900 p-5 rounded-2xl text-white space-y-4 shadow-md">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 text-center">
                  <div className="bg-sky-900/40 p-3 rounded-xl border border-sky-800">
                    <span className="text-[10px] text-sky-300 block uppercase font-bold">BMR (Katch-McArdle)</span>
                    <span className="text-lg font-black text-white">{calcResult.bmr} kcal</span>
                    {calcResult.bmrMifflin && (
                      <span className="text-[9px] text-sky-300 block mt-0.5">Mifflin: {calcResult.bmrMifflin} kcal</span>
                    )}
                  </div>
                  <div className="bg-sky-900/40 p-3 rounded-xl border border-sky-800">
                    <span className="text-[10px] text-sky-300 block uppercase font-bold">TDEE (Całkowite)</span>
                    <span className="text-lg font-black text-white">{calcResult.tdee} kcal</span>
                  </div>
                  <div className="bg-amber-500 text-slate-950 p-3 rounded-xl font-black shadow">
                    <span className="text-[10px] text-slate-900/80 block uppercase">Cel Kalorii</span>
                    <span className="text-xl font-black">{calcResult.targetKcal} kcal</span>
                  </div>
                  <div className="bg-sky-900/40 p-3 rounded-xl border border-sky-800">
                    <span className="text-[10px] text-rose-400 block uppercase font-bold">Białko</span>
                    <span className="text-lg font-black text-white">{calcResult.protein} g</span>
                  </div>
                  <div className="bg-sky-900/40 p-3 rounded-xl border border-sky-800">
                    <span className="text-[10px] text-amber-300 block uppercase font-bold">Tłuszcze</span>
                    <span className="text-lg font-black text-white">{calcResult.fat} g</span>
                  </div>
                  <div className="bg-sky-900/40 p-3 rounded-xl border border-sky-800">
                    <span className="text-[10px] text-sky-300 block uppercase font-bold">Węglowodany</span>
                    <span className="text-lg font-black text-white">{calcResult.carbs} g</span>
                  </div>
                  <div className="bg-sky-900/40 p-3 rounded-xl border border-sky-800">
                    <span className="text-[10px] text-cyan-300 block uppercase font-bold">Podaż Wody</span>
                    <span className="text-lg font-black text-cyan-300">{(calcResult.water / 1000).toFixed(2)} L</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ZAKŁADKA 3: REDUKCJA */}
      {activeTab === 'redukcja' && (
        <div className="space-y-8">
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl flex items-start gap-3 shadow-sm">
              <span className="text-xl">📅</span>
              <div className="text-xs text-emerald-950">
                <span className="font-black uppercase block mb-0.5">Dołącz w dowolnym momencie</span>
                Do trwającego wyzwania redukcji możesz przystąpić w każdym momencie trwania edycji! Twój wynik jest liczony od Twojego pierwszego pomiaru do finału.
              </div>
            </div>

            <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl flex items-start gap-3 shadow-sm">
              <span className="text-xl">⚠️</span>
              <div className="text-xs text-amber-950">
                <span className="font-black uppercase block mb-0.5">Wcześniejsze umówienie pomiarów</span>
                Analizę składu ciała (zarówno <b>startową</b>, jak i <b>finałową</b>) wykonujemy <b>po wcześniejszym umówieniu terminu z trenerem</b> (przed treningiem lub w osobnym terminie).
              </div>
            </div>
          </div>

          {/* PODIUM TOP 3 Z OSTATNIEJ ZAKOŃCZONEJ EDYCJI (ZWYCIĘZCY Z IMIONAMI, NAZWISKAMI I ZDJĘCIAMI) */}
          {lastFinishedPodium && lastFinishedPodium.top3.length > 0 && (
            <div className="bg-gradient-to-br from-amber-500/10 via-white to-amber-50 border-2 border-amber-300 p-5 rounded-3xl shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-200/60 pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-2xl">👑</span>
                  <div>
                    <h3 className="font-black text-sm uppercase tracking-wider text-amber-950">
                      Podium Ostatniego Wyzwania: {lastFinishedPodium.edycjaNazwa}
                    </h3>
                    <p className="text-[11px] text-amber-900/80 font-medium">
                      Oficjalne TOP 3 finału z dnia: {lastFinishedPodium.dataKoniec}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-black uppercase tracking-wider bg-amber-500 text-slate-950 px-2.5 py-1 rounded-full shadow-xs self-start sm:self-auto">
                  🏆 Ostatni Zwycięzcy
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {lastFinishedPodium.top3.map((podiumUser: any, pIdx: number) => {
                  const medal = pIdx === 0 ? '🥇' : pIdx === 1 ? '🥈' : '🥉';
                  const placeLabel = pIdx === 0 ? '1. Miejsce' : pIdx === 1 ? '2. Miejsce' : '3. Miejsce';
                  const borderCol = pIdx === 0 ? 'border-amber-400 bg-amber-50/80' : pIdx === 1 ? 'border-slate-300 bg-slate-50/80' : 'border-amber-700/40 bg-amber-100/40';

                  return (
                    <div key={pIdx} className={`p-4 rounded-2xl border-2 ${borderCol} flex items-center gap-3 shadow-xs relative overflow-hidden`}>
                      <span className="text-3xl shrink-0">{medal}</span>
                      <div className="w-10 h-10 rounded-full bg-sky-100 border border-amber-500 flex items-center justify-center font-bold text-xs text-sky-900 overflow-hidden shrink-0">
                        {podiumUser.avatar ? (
                          <img src={podiumUser.avatar} alt={podiumUser.name} className="w-full h-full object-cover" />
                        ) : (
                          <span>{podiumUser.name.charAt(0)}</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">{placeLabel}</div>
                        <div className="font-black text-xs text-slate-900 truncate">{podiumUser.name}</div>
                        <div className="text-xs font-black text-amber-600 mt-0.5">{podiumUser.totalPkt} pkt</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeEdycjaObj ? (
            <div className="bg-gradient-to-br from-slate-900 via-sky-950 to-slate-950 text-white p-6 rounded-3xl shadow-xl space-y-6 border border-sky-900/50">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-sky-800/80 pb-4">
                <div className="flex items-center gap-3">
                  <span className="text-3xl">🔥</span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-black uppercase tracking-wider text-amber-400">
                        {activeEdycjaObj.nazwa}
                      </h2>
                      <span className={`text-[9px] font-bold px-2.5 py-0.5 rounded-full uppercase border ${
                        activeEdycjaObj.status === 'zakonczone' 
                          ? 'bg-slate-800 text-slate-300 border-slate-700' 
                          : activeEdycjaObj.status === 'anulowane' 
                            ? 'bg-rose-950/80 text-rose-300 border-rose-800' 
                            : activeEdycjaObj.status === 'zapisy' 
                              ? 'bg-amber-500/20 text-amber-300 border-amber-400/40' 
                              : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                      }`}>
                        {activeEdycjaObj.status === 'zakonczone' 
                          ? 'Archiwum / Zakończona' 
                          : activeEdycjaObj.status === 'anulowane' 
                            ? 'Odwołane (Zwrócono wpisowe)' 
                            : activeEdycjaObj.status === 'zapisy' 
                              ? 'Otwarte Zapisy' 
                              : 'Wyzwanie Aktywne'}
                      </span>
                    </div>
                    <p className="text-xs text-sky-200/90 mt-0.5">{activeEdycjaObj.opis}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {appRole === 'admin' && activeEdycjaObj.status !== 'zakonczone' && activeEdycjaObj.status !== 'anulowane' && (
                    <>
                      <button
                        onClick={() => {
                          setManualAddKlientId('');
                          setManualAddSearchQuery('');
                          setIsManualAddModalOpen(true);
                        }}
                        className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-3.5 py-2 rounded-xl transition-all shadow cursor-pointer uppercase tracking-wider"
                      >
                        + Dodaj Klubowicza
                      </button>
                      <button
                        onClick={() => handleArchiveEdycja(activeEdycjaObj.id)}
                        className="bg-rose-900/60 hover:bg-rose-800 text-rose-200 border border-rose-700 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
                      >
                        Zamknij wyzwanie ➔
                      </button>
                      <button
                        onClick={() => handleCancelAndRefundEdycja(activeEdycjaObj)}
                        className="bg-amber-600/30 hover:bg-amber-600/50 text-amber-200 border border-amber-500/50 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
                        title="Zwróć wpisowe do portfeli klubowiczów i odwołaj wyzwanie"
                      >
                        Anuluj i zwróć środki ↩️
                      </button>
                      <button
                        onClick={() => handleDeleteEdycja(activeEdycjaObj.id)}
                        className="bg-rose-600 hover:bg-rose-700 text-white px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
                        title="Usuń całe wyzwanie"
                      >
                        Usuń wyzwanie 🗑️
                      </button>
                    </>
                  )}

                  {edycjeRedukcji.length > 0 && (
                    <select
                      value={selectedEdycjaId || ""}
                      onChange={(e) => setSelectedEdycjaId(Number(e.target.value))}
                      className="bg-sky-900/80 border border-sky-700 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none cursor-pointer max-w-[200px] sm:max-w-xs truncate"
                    >
                      <option value="" disabled>Wybierz edycję wyzwania</option>
                      {edycjeRedukcji.map(ed => (
                        <option key={ed.id} value={ed.id}>
                          {ed.nazwa} ({ed.data_start} ➔ {ed.data_koniec}) {ed.status === 'zakonczone' ? '[ARCHIWUM]' : ed.status === 'anulowane' ? '[ODWOŁANE]' : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="bg-sky-950/60 p-4 rounded-2xl border border-sky-800/60">
                  <span className="text-[10px] text-sky-300 uppercase font-bold block">Termin Wyzwania</span>
                  <span className="text-xs font-black text-white mt-1 block">
                    {activeEdycjaObj.data_start} ➔ {activeEdycjaObj.data_koniec}
                  </span>
                </div>

                <div className="bg-sky-950/60 p-4 rounded-2xl border border-sky-800/60">
                  <span className="text-[10px] text-sky-300 uppercase font-bold block">Wpisowe (Kasa Klubu)</span>
                  <span className="text-lg font-black text-amber-400 mt-0.5 block">
                    {activeEdycjaObj.wpisowe_kwota || 30} zł
                  </span>
                  <span className="text-[9px] text-slate-400 font-medium">
                    Min. osób do startu: <b className="text-amber-300">{activeEdycjaObj.min_uczestnikow || 5}</b>
                  </span>
                </div>

                <div className="bg-sky-950/60 p-4 rounded-2xl border border-sky-800/60">
                  {appRole === 'admin' ? (
                    <>
                      <span className="text-[10px] text-emerald-300 uppercase font-bold block">Pula Nagród (Admin)</span>
                      <span className="text-lg font-black text-emerald-400 mt-0.5 block">
                        {((uczestnicyRedukcji || []).filter(u => u.oplacone).length * (activeEdycjaObj.wpisowe_kwota || 30)).toFixed(0)} zł
                      </span>
                      <span className="text-[9px] text-slate-400 font-medium">
                        ({(uczestnicyRedukcji || []).filter(u => u.oplacone).length} z min. {activeEdycjaObj.min_uczestnikow || 5} opłaconych)
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[10px] text-emerald-300 uppercase font-bold block">Zapisani Klubowicze</span>
                      <span className="text-lg font-black text-emerald-400 mt-0.5 block">
                        {(uczestnicyRedukcji || []).length} osób
                      </span>
                      <span className="text-[9px] text-slate-400 font-medium">
                        {(uczestnicyRedukcji || []).filter(u => u.oplacone).length >= (activeEdycjaObj.min_uczestnikow || 5) 
                          ? '✓ Warunek startu spełniony' 
                          : `Wymagane min. ${activeEdycjaObj.min_uczestnikow || 5} osób`}
                      </span>
                    </>
                  )}
                </div>

                <div className="bg-sky-950/60 p-4 rounded-2xl border border-sky-800/60 flex flex-col justify-center items-center">
                  <span className="text-[10px] text-sky-300 uppercase font-bold block">Twój Status</span>
                  {isCurrentUserJoined ? (
                    <div className="mt-1 space-y-1.5 flex flex-col items-center">
                      <div className="flex items-center justify-center gap-1.5 flex-wrap">
                        <span className="text-xs font-black text-emerald-400 flex items-center justify-center gap-1">
                          ✓ Zapisany
                        </span>
                        <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full inline-block ${activeUserParticipant?.oplacone ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                          {activeUserParticipant?.oplacone ? 'Opłacone' : 'Oczekuje na wpłatę'}
                        </span>
                      </div>
                      
                      {activeUserParticipant && (
                        <button
                          type="button"
                          onClick={() => handleTogglePokazPomiary(activeUserParticipant.id, activeUserParticipant.pokaz_pomiary)}
                          className={`text-[10px] font-bold px-2.5 py-1 rounded-xl border flex items-center gap-1.5 cursor-pointer transition-all shadow-xs ${
                            activeUserParticipant.pokaz_pomiary !== false
                              ? 'bg-sky-900/80 text-sky-200 border-sky-600 hover:bg-sky-800'
                              : 'bg-amber-950/80 text-amber-300 border-amber-600 hover:bg-amber-900'
                          }`}
                          title="Kliknij, aby pokazać lub ukryć swoje pomiary przed innymi uczestnikami"
                        >
                          <span>{activeUserParticipant.pokaz_pomiary !== false ? '👁️ Pomiary: Widoczne' : '🔒 Pomiary: Ukryte'}</span>
                        </button>
                      )}
                    </div>
                  ) : activeEdycjaObj.status !== 'zakonczone' && activeEdycjaObj.status !== 'anulowane' ? (
                    <button
                      onClick={() => setIsJoinModalOpen(true)}
                      className="mt-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-4 py-2 rounded-xl shadow transition-all cursor-pointer uppercase tracking-wider"
                    >
                      Dołącz do gry ➔
                    </button>
                  ) : (
                    <span className="text-xs text-slate-400 font-bold mt-1">
                      {activeEdycjaObj.status === 'anulowane' ? 'Wyzwanie Odwołane' : 'Edycja Zakończona'}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white p-8 rounded-3xl border border-sky-200 text-center space-y-3">
              <span className="text-4xl block">🔥</span>
              <h3 className="font-black text-base text-sky-950 uppercase">Brak aktywnych wyzwań redukcji</h3>
              <p className="text-xs text-slate-500">Administrator może utworzyć nowe wyzwanie redukcji za pomocą przycisku powyżej.</p>
            </div>
          )}

          {/* NAGRODY W TEJ EDYCJI */}
          {activeEdycjaObj && (
            <div className="bg-white rounded-3xl border border-sky-200 shadow-sm p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xl">🎁</span>
                  <h3 className="font-black text-xs uppercase tracking-wider text-sky-950">
                    Nagrody w tej Edycji ({activeEdycjaObj.nazwa})
                  </h3>
                </div>
                {appRole === 'admin' && activeEdycjaObj.status !== 'zakonczone' && activeEdycjaObj.status !== 'anulowane' && (
                  <button
                    onClick={() => {
                      setEditingNagrodaId(null);
                      setNagrodaFormData({ miejsce: "1", tytul: "", opis: "" });
                      setIsAddNagrodaModalOpen(true);
                    }}
                    className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] px-3.5 py-2 rounded-xl cursor-pointer shadow-sm transition-all"
                  >
                    + Dodaj Nagrodę
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(nagrodyRedukcji || []).map((n) => (
                  <div key={n.id} className="bg-gradient-to-br from-amber-50/70 to-amber-100/40 border border-amber-200 p-4 rounded-2xl flex items-start justify-between relative shadow-xs">
                    <div className="flex items-start gap-3">
                      <span className="text-2xl">
                        {n.miejsce === 1 ? '🥇' : n.miejsce === 2 ? '🥈' : n.miejsce === 3 ? '🥉' : '🎖️'}
                      </span>
                      <div>
                        <div className="text-[10px] font-black uppercase tracking-wider text-amber-900">
                          {n.miejsce === 1 ? '1. Miejsce' : n.miejsce === 2 ? '2. Miejsce' : n.miejsce === 3 ? '3. Miejsce' : 'Wyróżnienie'}
                        </div>
                        <div className="font-black text-xs text-slate-900 mt-0.5">{n.tytul}</div>
                        {n.opis && <div className="text-[10px] text-slate-600 mt-1">{n.opis}</div>}
                      </div>
                    </div>

                    {appRole === 'admin' && (
                      <div className="flex items-center gap-1.5 shrink-0 ml-2">
                        <button
                          type="button"
                          onClick={() => handleOpenEditNagroda(n)}
                          className="w-7 h-7 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-800 font-bold text-xs flex items-center justify-center transition-all shadow-xs cursor-pointer active:scale-95"
                          title="Edytuj tę nagrodę"
                        >
                          ✏️
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteNagroda(n.id)}
                          className="w-7 h-7 rounded-lg bg-white border border-rose-300 hover:bg-rose-100 text-rose-600 font-bold text-xs flex items-center justify-center transition-all shadow-xs cursor-pointer active:scale-95"
                          title="Usuń tę nagrodę"
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {(nagrodyRedukcji || []).length === 0 && (
                  <div className="col-span-full text-center text-slate-400 text-xs py-4 italic">
                    Brak zdefiniowanych nagród w tej edycji wyzwania.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TABELA SKŁADU CIAŁA */}
          {(selectedKlient || currentUserId) && activeEdycjaObj && (appRole !== 'klubowicz' || isCurrentUserJoined) ? (
            <div className="bg-white rounded-3xl border border-sky-200 shadow-sm overflow-hidden space-y-3 p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-sky-100 pb-3">
                <div>
                  <h3 className="font-black text-xs uppercase tracking-wider text-sky-950 flex items-center gap-2">
                    <span>⚖️</span> Tabela Pomiarów Składu Ciała ({activeEdycjaObj.nazwa})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Uczestnik: <span className="font-bold text-slate-800">{selectedKlient ? `${selectedKlient.Imię || ''} ${selectedKlient.Nazwisko || ''}` : 'Twój Profil'}</span>
                  </p>
                </div>

                {appRole === 'admin' && activeEdycjaObj.status !== 'zakonczone' && activeEdycjaObj.status !== 'anulowane' && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleOpenRedukcjaPomiarModal('start', selectedKlient ? selectedKlient.id : currentUserId!)}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] px-3 py-1.5 rounded-xl transition-colors cursor-pointer shadow-sm flex items-center gap-1"
                    >
                      <span>+</span> Start
                    </button>
                    <button
                      onClick={() => handleOpenRedukcjaPomiarModal('koniec', selectedKlient ? selectedKlient.id : currentUserId!)}
                      className="bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] px-3 py-1.5 rounded-xl transition-colors cursor-pointer shadow-sm flex items-center gap-1"
                    >
                      <span>+</span> Finał
                    </button>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-bold uppercase text-[10px] border-b border-sky-100">
                      <th className="p-3">Etap Pomiaru</th>
                      <th className="p-3">Data</th>
                      <th className="p-3 text-center">Waga (kg)</th>
                      <th className="p-3 text-center">Tk. tłuszczowa (%)</th>
                      <th className="p-3 text-center">Masa mięśniowa (kg)</th>
                      <th className="p-3 text-center">Tłuszcz wisceralny (lvl)</th>
                      <th className="p-3 text-right">Wynik Punktowy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sky-50">
                    {(() => {
                      const sP = (pomiaryRedukcji || []).find(p => String(p.klient_id) === String(activeUserKlientId) && p.etap === 'start');
                      const kP = (pomiaryRedukcji || []).find(p => String(p.klient_id) === String(activeUserKlientId) && p.etap === 'koniec');
                      
                      return (
                        <>
                          <tr className="hover:bg-slate-50/50">
                            <td className="p-3 font-bold text-sky-900 flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span>
                              <span>Pomiar Początkowy (START)</span>
                            </td>
                            <td className="p-3 text-slate-600">{sP ? sP.data_pomiaru : 'Brak pomiaru'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{sP ? `${sP.waga_kg} kg` : '-'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{sP ? `${sP.fat_proc}%` : '-'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{sP ? `${sP.muscle_kg} kg` : '-'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{sP ? `${sP.visceral_level}` : '-'}</td>
                            <td className="p-3 text-right text-slate-400 font-bold">---</td>
                          </tr>

                          <tr className="hover:bg-slate-50/50">
                            <td className="p-3 font-bold text-rose-700 flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block"></span>
                              <span>Pomiar Końcowy (FINAŁ)</span>
                            </td>
                            <td className="p-3 text-slate-600">{kP ? kP.data_pomiaru : 'Oczekuje na finał'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{kP ? `${kP.waga_kg} kg` : '-'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{kP ? `${kP.fat_proc}%` : '-'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{kP ? `${kP.muscle_kg} kg` : '-'}</td>
                            <td className="p-3 text-center font-black text-slate-900">{kP ? `${kP.visceral_level}` : '-'}</td>
                            <td className="p-3 text-right text-slate-400 font-bold">---</td>
                          </tr>

                          {sP && kP && (
                            <tr className="bg-amber-50/40 font-black border-t-2 border-amber-200">
                              <td className="p-3 text-slate-950 uppercase tracking-wider">Bilans Zmian:</td>
                              <td className="p-3 text-slate-500 font-normal">Różnica</td>
                              <td className="p-3 text-center">{renderTrendIndicator(Number(kP.waga_kg) - Number(sP.waga_kg), true, " kg")}</td>
                              <td className="p-3 text-center">{renderTrendIndicator(Number(kP.fat_proc) - Number(sP.fat_proc), true, " %")}</td>
                              <td className="p-3 text-center">{renderTrendIndicator(Number(kP.muscle_kg) - Number(sP.muscle_kg), false, " kg")}</td>
                              <td className="p-3 text-center">{renderTrendIndicator(Number(kP.visceral_level) - Number(sP.visceral_level), true, " lvl")}</td>
                              <td className="p-3 text-right text-amber-700 font-black text-sm">
                                {activeUserParticipant?.punkty_calkowite || 0} pkt 🏆
                              </td>
                            </tr>
                          )}
                        </>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (appRole === 'klubowicz' && activeEdycjaObj && !isCurrentUserJoined) ? (
            <div className="bg-sky-50 border border-sky-200 rounded-3xl p-6 text-center space-y-3">
              <span className="text-3xl">🔒</span>
              <h4 className="font-black text-xs uppercase text-sky-950">Tabela pomiarów jest zablokowana</h4>
              <p className="text-xs text-slate-600">Dołącz do tego wyzwania, aby odblokować swoją kartę pomiarów składu ciała!</p>
              <button
                onClick={() => setIsJoinModalOpen(true)}
                className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-5 py-2.5 rounded-xl shadow transition-all cursor-pointer uppercase tracking-wider inline-block"
              >
                Dołącz do wyzwania ➔
              </button>
            </div>
          ) : null}

          {/* GŁÓWNY RANKING */}
          {activeEdycjaObj && (
            <div className="bg-white rounded-3xl border border-sky-200 shadow-sm overflow-hidden space-y-4 p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-sky-100 pb-3">
                <div>
                  <h3 className="font-black text-sm uppercase tracking-wider text-sky-950 flex items-center gap-2">
                    <span>🏆</span> Ranking Uczestników ({activeEdycjaObj.nazwa})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {appRole === 'admin'
                      ? "Widok administratora: Pełna kontrola nad danymi oraz przełącznikami widoczności."
                      : isCurrentUserJoined 
                        ? "Jako uczestnik widzisz pełne nazwiska rywali oraz udostępnione pomiary." 
                        : "Jako osoba spoza wyzwania widzisz wyłącznie pozycję w rankingu oraz wynik punktowy."}
                  </p>
                </div>
                <span className="text-xs font-bold text-slate-500">
                  Uczestników: {rankingRedukcji.length}
                </span>
              </div>

              {(() => {
                const canSeeDetails = appRole === 'admin' || isCurrentUserJoined;

                return (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse min-w-[650px]">
                      <thead>
                        <tr className="bg-slate-50 text-slate-400 font-bold uppercase text-[10px] border-b border-sky-100">
                          <th className="p-3 w-16">Miejsce</th>
                          <th className="p-3">Klubowicz</th>
                          {appRole === 'admin' && <th className="p-3 text-center">Wpisowe / Status</th>}
                          {canSeeDetails && (
                            <>
                              <th className="p-3 text-center">Start ➔ Koniec (Waga)</th>
                              <th className="p-3 text-center">Tk. Tłuszczowa</th>
                              <th className="p-3 text-center">Masa Mięśniowa</th>
                              <th className="p-3 text-center">Wisceralny</th>
                            </>
                          )}
                          <th className="p-3 text-right">Punkty Procentowe</th>
                          {appRole === 'admin' && <th className="p-3 text-center w-44">Zarządzanie (Admin)</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-sky-50">
                        {rankingRedukcji.map((row, idx) => {
                          const isOwnRow = String(row.klient_id) === String(activeUserKlientId);
                          const canViewUserMeasurements = appRole === 'admin' || isOwnRow || row.pokaz_pomiary;

                          return (
                            <tr key={row.id} className={`transition-colors ${row.brak_pomiaru_koncowego ? 'bg-slate-100/60 opacity-60' : 'hover:bg-slate-50/60'}`}>
                              <td className="p-3 font-black text-slate-800">
                                {row.brak_pomiaru_koncowego ? (
                                  <span className="text-[10px] bg-rose-100 text-rose-800 font-bold px-1.5 py-0.5 rounded">DNF</span>
                                ) : (
                                  idx === 0 ? '🥇 1' : idx === 1 ? '🥈 2' : idx === 2 ? '🥉 3' : `#${idx + 1}`
                                )}
                              </td>
                              <td className="p-3 font-bold text-slate-900 flex items-center gap-2.5">
                                {row.klientAvatar ? (
                                  <img src={row.klientAvatar} alt="Avatar" className="w-7 h-7 rounded-full object-cover border border-amber-400 shrink-0" />
                                ) : (
                                  <div className="w-7 h-7 rounded-full bg-sky-100 text-sky-900 font-bold text-[10px] flex items-center justify-center shrink-0">
                                    {row.klientName.charAt(0)}
                                  </div>
                                )}
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span>{row.klientName}</span>
                                    {isOwnRow && (
                                      <span className="text-[9px] bg-sky-100 text-sky-800 font-bold px-1.5 py-0.2 rounded">Ty</span>
                                    )}
                                    {appRole === 'admin' && !row.pokaz_pomiary && (
                                      <span className="text-[9px] bg-amber-100 text-amber-900 font-bold px-1.5 py-0.2 rounded" title="Pomiary ukryte przed innymi">
                                        🔒 Ukryte
                                      </span>
                                    )}
                                  </div>
                                  {appRole === 'admin' && (
                                    <div className="text-[9px] text-slate-400 font-normal">
                                      Metoda: {row.metoda_platnosci === 'autopay' ? '⚡ Autopay' : row.metoda_platnosci === 'portfel' ? '👛 Portfel' : '💵 Gotówka'}
                                    </div>
                                  )}
                                </div>
                              </td>

                              {appRole === 'admin' && (
                                <td className="p-3 text-center">
                                  <label className="inline-flex items-center gap-2 cursor-pointer bg-slate-50 hover:bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 transition-all">
                                    <input
                                      type="checkbox"
                                      checked={row.oplacone}
                                      onChange={(e) => handleCheckboxPaymentToggle(row.id, e.target.checked)}
                                      className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500 cursor-pointer"
                                    />
                                    <span className={`text-[10px] font-black uppercase ${row.oplacone ? 'text-emerald-700' : 'text-rose-600'}`}>
                                      {row.oplacone ? 'Opłacone' : 'Do opłacenia'}
                                    </span>
                                  </label>
                                </td>
                              )}

                              {canSeeDetails && (
                                <>
                                  <td className="p-3 text-center font-bold text-slate-800">
                                    {!canViewUserMeasurements ? (
                                      <span className="text-slate-400 font-medium italic text-[11px]">🔒 Ukryte</span>
                                    ) : row.brak_pomiaru_koncowego ? (
                                      <span className="text-rose-600 font-bold text-xs">Brak finału</span>
                                    ) : row.startP && row.koniecP ? (
                                      <div>
                                        <span>{row.startP.waga_kg} ➔ {row.koniecP.waga_kg} kg</span>
                                        <div className="text-[10px]">{renderTrendIndicator(row.deltaWagaKg, true, " kg")} ({row.deltaWagaProc.toFixed(1)}%)</div>
                                      </div>
                                    ) : row.startP ? (
                                      <span>{row.startP.waga_kg} kg (Start)</span>
                                    ) : (
                                      <span className="text-slate-400 font-normal">Brak startu</span>
                                    )}
                                  </td>

                                  <td className="p-3 text-center">
                                    {!canViewUserMeasurements ? (
                                      <span className="text-slate-400 font-medium italic text-[11px]">🔒 Ukryte</span>
                                    ) : row.brak_pomiaru_koncowego ? (
                                      <span className="text-slate-400">-</span>
                                    ) : row.startP && row.koniecP ? (
                                      <div>
                                        <span>{row.startP.fat_proc}% ➔ {row.koniecP.fat_proc}%</span>
                                        <div className="text-[10px]">{renderTrendIndicator(Number(row.koniecP.fat_proc) - Number(row.startP.fat_proc), true, " %")}</div>
                                      </div>
                                    ) : row.startP ? (
                                      <span>{row.startP.fat_proc}%</span>
                                    ) : (
                                      <span className="text-slate-400">-</span>
                                    )}
                                  </td>

                                  <td className="p-3 text-center">
                                    {!canViewUserMeasurements ? (
                                      <span className="text-slate-400 font-medium italic text-[11px]">🔒 Ukryte</span>
                                    ) : row.brak_pomiaru_koncowego ? (
                                      <span className="text-slate-400">-</span>
                                    ) : row.startP && row.koniecP ? (
                                      <div>
                                        <span>{row.startP.muscle_kg} ➔ {row.koniecP.muscle_kg} kg</span>
                                        <div className="text-[10px]">{renderTrendIndicator(row.deltaMuscleKg, false, " kg")}</div>
                                      </div>
                                    ) : row.startP ? (
                                      <span>{row.startP.muscle_kg} kg</span>
                                    ) : (
                                      <span className="text-slate-400">-</span>
                                    )}
                                  </td>

                                  <td className="p-3 text-center">
                                    {!canViewUserMeasurements ? (
                                      <span className="text-slate-400 font-medium italic text-[11px]">🔒 Ukryte</span>
                                    ) : row.brak_pomiaru_koncowego ? (
                                      <span className="text-slate-400">-</span>
                                    ) : row.startP && row.koniecP ? (
                                      <div>
                                        <span>{row.startP.visceral_level} ➔ {row.koniecP.visceral_level}</span>
                                        <div className="text-[10px]">{renderTrendIndicator(Number(row.koniecP.visceral_level) - Number(row.startP.visceral_level), true, " lvl")}</div>
                                      </div>
                                    ) : row.startP ? (
                                      <span>{row.startP.visceral_level}</span>
                                    ) : (
                                      <span className="text-slate-400">-</span>
                                    )}
                                  </td>
                                </>
                              )}

                              <td className="p-3 text-right font-black text-sm">
                                {row.brak_pomiaru_koncowego ? (
                                  <span className="text-rose-600 text-[10px] font-bold uppercase">Brak pomiaru (DNF)</span>
                                ) : row.hasBoth ? (
                                  <span className="text-amber-600">{row.totalPkt} pkt</span>
                                ) : (
                                  <span className="text-slate-400 font-normal text-xs">W trakcie</span>
                                )}
                              </td>

                              {appRole === 'admin' && (
                                <td className="p-3 text-center relative">
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleTogglePokazPomiary(row.id, row.pokaz_pomiary)}
                                      className={`w-8 h-8 rounded-xl font-bold text-xs flex items-center justify-center transition-all cursor-pointer shadow-sm active:scale-95 border ${
                                        row.pokaz_pomiary
                                          ? 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100'
                                          : 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                                      }`}
                                      title={row.pokaz_pomiary ? "Pomiary są widoczne dla innych uczestników. Kliknij, aby ukryć." : "Pomiary są ukryte przed innymi. Kliknij, aby pokazać."}
                                    >
                                      {row.pokaz_pomiary ? '👁️' : '🙈'}
                                    </button>

                                    <button
                                      onClick={() => handleOpenRedukcjaPomiarModal('start', row.klient_id)}
                                      className="w-8 h-8 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-base flex items-center justify-center transition-all cursor-pointer shadow-sm active:scale-95"
                                      title="Dodaj / Edytuj pomiar początkowy (Start)"
                                    >
                                      +
                                    </button>

                                    <button
                                      onClick={() => handleOpenRedukcjaPomiarModal('koniec', row.klient_id)}
                                      className="w-8 h-8 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-base flex items-center justify-center transition-all cursor-pointer shadow-sm active:scale-95"
                                      title="Dodaj / Edytuj pomiar końcowy (Finał)"
                                    >
                                      +
                                    </button>

                                    <button
                                      onClick={() => handleToggleBrakPomiaru(row.id, !!row.brak_pomiaru_koncowego)}
                                      className={`w-8 h-8 rounded-xl font-black text-base flex items-center justify-center transition-all cursor-pointer shadow-sm active:scale-95 ${
                                        row.brak_pomiaru_koncowego 
                                          ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-600' 
                                          : 'bg-amber-400 hover:bg-amber-500 text-slate-950'
                                      }`}
                                      title={row.brak_pomiaru_koncowego ? "Przywróć klubowicza do rankingu" : "Oznacz: Nie przystąpił do pomiarów (DNF)"}
                                    >
                                      -
                                    </button>

                                    <div className="relative inline-block text-left">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setOpenDropdownId(openDropdownId === row.id ? null : row.id);
                                        }}
                                        className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs flex items-center justify-center transition-all cursor-pointer border border-slate-200 active:scale-95"
                                        title="Więcej opcji"
                                      >
                                        •••
                                      </button>

                                      {openDropdownId === row.id && (
                                        <div 
                                          onClick={(e) => e.stopPropagation()}
                                          className="absolute right-0 top-full mt-1.5 w-44 bg-white border border-slate-200 rounded-2xl shadow-2xl py-1.5 z-50 text-left animate-in fade-in zoom-in-95 duration-100"
                                        >
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenDropdownId(null);
                                              handleDeleteParticipant(row.id);
                                            }}
                                            className="w-full text-left px-3.5 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 transition-colors cursor-pointer"
                                          >
                                            <span>🗑️</span> Usuń z wyzwania
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                        {rankingRedukcji.length === 0 && (
                          <tr>
                            <td colSpan={appRole === 'admin' ? 9 : canSeeDetails ? 7 : 3} className="p-8 text-center text-slate-400 italic">
                              Brak zapisanych uczestników w tej edycji wyzwania.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
          )}

          {/* ARCHIWUM EDYCJI */}
          {edycjeRedukcji.filter(e => e.status === 'zakonczone' || e.status === 'anulowane').length > 0 && (
            <div className="pt-6 border-t border-sky-200 space-y-4">
              <div className="flex items-center gap-2">
                <span className="text-xl">📁</span>
                <h3 className="font-black text-sm uppercase tracking-wider text-slate-700">
                  Poprzednie Edycje i Archiwum Wyników
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {edycjeRedukcji.filter(e => e.status === 'zakonczone' || e.status === 'anulowane').map(ed => (
                  <div
                    key={ed.id}
                    onClick={() => setSelectedEdycjaId(ed.id)}
                    className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between ${selectedEdycjaId === ed.id ? 'bg-amber-50 border-amber-400 shadow-sm' : 'bg-white border-slate-200 hover:border-slate-300'}`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <div className="font-black text-xs text-slate-900">{ed.nazwa}</div>
                        {appRole === 'admin' && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteEdycja(ed.id);
                            }}
                            className="text-rose-500 hover:text-rose-700 text-xs font-bold p-1 cursor-pointer"
                            title="Usuń to archiwalne wyzwanie"
                          >
                            🗑️
                          </button>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-1">
                        Status: <b className="uppercase">{ed.status}</b> • Termin: {ed.data_start} ➔ {ed.data_koniec}
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-amber-700 mt-3 block">
                      {selectedEdycjaId === ed.id ? '● Aktualnie wyświetlane' : 'Zobacz wyniki archiwalne ➔'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>
      )}
      {/* ZAKŁADKA 4: BADANIA KRWI */}
      {activeTab === 'badania' && (
        <div className="space-y-6">

          {/* LISTA OCZEKUJĄCYCH BADAŃ KRWI DLA TRENERA / ADMINA */}
          {(appRole === 'admin' || appRole === 'trener') && wszystkieOczekujaceBadania.length > 0 && (
            <div className="bg-rose-50 border-2 border-rose-300 p-3.5 sm:p-5 rounded-3xl shadow-sm space-y-3 animate-in fade-in duration-150">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-600"></span>
                  </span>
                  <h3 className="font-black text-xs uppercase tracking-wider text-rose-950">
                    Oczekujące badania krwi do analizy ({wszystkieOczekujaceBadania.length})
                  </h3>
                </div>
                <span className="text-[9px] sm:text-[10px] font-bold text-rose-700 bg-white px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full border border-rose-200">
                  Wymagają Twojej interpretacji
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] sm:text-xs text-left border-collapse bg-white rounded-2xl overflow-hidden border border-rose-200">
                  <thead>
                    <tr className="bg-rose-900 text-white font-black uppercase text-[9px] sm:text-[10px] tracking-wider">
                      <th className="p-2 sm:p-3">Klubowicz</th>
                      <th className="p-2 sm:p-3 hidden sm:table-cell">E-mail</th>
                      <th className="p-2 sm:p-3 text-center">Data</th>
                      <th className="p-2 sm:p-3 text-center">PDF</th>
                      <th className="p-2 sm:p-3 text-right">Akcja</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100">
                    {wszystkieOczekujaceBadania.map((item) => {
                      const clientObj = (klienci || []).find(k => 
                        String(k.id) === String(item.klient_id) || 
                        (k['E-mail'] && item.email_klienta && k['E-mail'].toLowerCase().trim() === item.email_klienta.toLowerCase().trim())
                      );
                      const clientName = clientObj ? `${clientObj.Imię || ''} ${clientObj.Nazwisko || ''}`.trim() : 'Klubowicz';
                      const pdfCount = extractPdfFiles(item).length;

                      return (
                        <tr key={item.id} className="hover:bg-rose-50/50 transition-colors">
                          <td className="p-2 sm:p-3 font-black text-slate-900 whitespace-nowrap">
                            <span className="text-rose-600 mr-1">●</span>
                            {clientName}
                          </td>
                          <td className="p-2 sm:p-3 text-slate-600 font-medium hidden sm:table-cell truncate max-w-[150px]">
                            {item.email_klienta}
                          </td>
                          <td className="p-2 sm:p-3 text-center font-bold text-slate-800 whitespace-nowrap text-[10px] sm:text-xs">
                            {item.data_badania}
                          </td>
                          <td className="p-2 sm:p-3 text-center font-black text-amber-600 whitespace-nowrap">
                            {pdfCount} PDF
                          </td>
                          <td className="p-2 sm:p-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                if (clientObj) {
                                  handleSelectClient(clientObj);
                                } else {
                                  setSelectedKlient({
                                    id: item.klient_id,
                                    Imię: clientName.split(' ')[0] || 'Klubowicz',
                                    Nazwisko: clientName.split(' ')[1] || '',
                                    "E-mail": item.email_klienta
                                  });
                                  fetchMeasurements(item.klient_id, item.email_klienta);
                                  fetchBadaniaKrwi(item.klient_id, item.email_klienta);
                                }
                                setActiveBadaniaSubTab('dokumenty');
                              }}
                              className="bg-rose-600 hover:bg-rose-700 text-white font-black text-[9px] sm:text-[10px] px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl uppercase tracking-wider transition-all shadow-xs cursor-pointer inline-flex items-center gap-1"
                            >
                              <span>Analiza</span> <span>➔</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {appRole === 'admin' && !selectedKlient && wszystkieOczekujaceBadania.length === 0 && (
            <div className="bg-sky-50 border border-sky-200 rounded-2xl p-6 text-center text-xs text-slate-500 font-bold space-y-1">
              <span className="text-2xl block mb-1">🩸</span>
              Brak nowych oczekujących badań krwi. Użyj wyszukiwarki powyżej, aby wybrać klubowicza i przejrzeć jego historię badań oraz własne tabele wskaźników.
            </div>
          )}

          {(selectedKlient || appRole === 'klubowicz' || (appRole === 'trener' && selectedKlient)) && (
            <div className="space-y-6">

              {/* PRZEŁĄCZNIK DWÓCH KART W BADANIACH KRWI */}
              <div className="flex rounded-2xl bg-sky-100/70 p-1.5 border border-sky-200 text-xs font-black shadow-inner max-w-lg">
                <button
                  onClick={() => setActiveBadaniaSubTab('dokumenty')}
                  className={`flex-1 py-2.5 px-3 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
                    activeBadaniaSubTab === 'dokumenty'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-600 hover:text-sky-950'
                  }`}
                >
                  <span>📄</span> 1. Pliki Badań i Analiza
                </button>
                <button
                  onClick={() => setActiveBadaniaSubTab('wlasne_tabele')}
                  className={`flex-1 py-2.5 px-3 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
                    activeBadaniaSubTab === 'wlasne_tabele'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-600 hover:text-sky-950'
                  }`}
                >
                  <span>📊</span> 2. Własne Tabele i Wykresy (max 15)
                </button>
              </div>

              {/* POD-KARTA 1: DOKUMENTY I INTERPRETACJE TRENERA */}
              {activeBadaniaSubTab === 'dokumenty' && (
                <div className="space-y-6">
                  {/* DISCLAIMER */}
                  <div className="bg-gradient-to-r from-amber-50 via-rose-50/40 to-sky-50 p-5 rounded-3xl border border-amber-200/80 shadow-sm space-y-2">
                    <div className="flex items-center gap-2.5 text-amber-950 font-black text-xs uppercase tracking-wider">
                      <span className="text-xl">🩺</span>
                      <span>Ważna Informacja i Zastrzeżenie Prawne</span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed font-medium">
                      Przedstawione analizy, interpretacje parametrów krwi oraz propozycje suplementacyjne mają charakter wyłącznie edukacyjno-informacyjny, profilaktyczny i sportowy. <b>Nie jestem lekarzem</b>, a zawarte tu wskazówki <b>nie stanowią porady lekarskiej, diagnozy medycznej ani leczenia</b>. Wszelkie niepokojące objawy, nieprawidłowe wartości wskaźników lub wątpliwości dotyczące Twojego stanu zdrowia należy bezwzględnie skonsultować z lekarzem medycyny.
                    </p>
                  </div>

                  {/* KAFEL INFORMACYJNY */}
                  <div className="bg-gradient-to-br from-sky-950 to-slate-900 text-white p-5 rounded-3xl shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-2">
                        <span>💬</span> Instrukcja dla Klubowicza
                      </div>
                      <p className="text-xs text-sky-200 font-medium">
                        Po dodaniu plików PDF z wynikami badań krwi, <b>wyślij do mnie wiadomość</b> na czacie lub SMS, że pliki zostały wgrane i prosisz o przygotowanie analizy.
                      </p>
                    </div>
                    <button
                      onClick={handleOpenNewBadanieModal}
                      className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-5 py-2.5 rounded-xl uppercase tracking-wider shadow-sm transition-all shrink-0 cursor-pointer"
                    >
                      + {appRole === 'klubowicz' ? 'Dodaj Wyniki Krwi (PDF)' : 'Dodaj Wpis Badań'}
                    </button>
                  </div>

                  {/* KOMPAKTOWA TABELA HISTORII BADAŃ */}
                  <div className="bg-white rounded-3xl border border-sky-200 shadow-sm overflow-hidden space-y-3">
                    <div className="p-4 bg-slate-50 border-b border-sky-100 flex items-center justify-between">
                      <h3 className="font-black text-xs text-sky-950 uppercase tracking-wider flex items-center gap-2">
                        <span>📋</span> Historia Badań Krwi i Interpretacji Trenera
                      </h3>
                      <span className="text-[10px] font-bold text-slate-500">
                        Liczba wpisów: {badaniaList.length}
                      </span>
                    </div>

                    <div className="w-full overflow-hidden">
                      <table className="w-full text-[11px] sm:text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-sky-950 text-amber-400 font-black uppercase text-[9px] sm:text-[10px] tracking-wider">
                            <th className="p-2.5 sm:p-3">Data</th>
                            <th className="p-2.5 sm:p-3 text-center">Materiały</th>
                            <th className="p-2.5 sm:p-3 hidden sm:table-cell">Wnioski Trenera</th>
                            <th className="p-2.5 sm:p-3 text-right">Akcja</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-sky-100">
                          {badaniaList.length > 0 ? (
                            badaniaList.map((b) => {
                              const pdfList = extractPdfFiles(b);
                              const photoCount = (b.zdjecia || []).length;

                              return (
                                <tr key={b.id} className="hover:bg-sky-50/50 transition-colors">
                                  <td className="p-2.5 sm:p-3 font-black text-sky-950 whitespace-nowrap">
                                    <div className="flex items-center gap-1.5">
                                      {b.nowa_interpretacja && (
                                        <span className="relative flex h-2.5 w-2.5 shrink-0" title="Nowa interpretacja trenera!">
                                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-600"></span>
                                        </span>
                                      )}
                                      <span>{b.data_badania}</span>
                                    </div>
                                    <div className="text-[9px] text-slate-400 font-normal sm:hidden mt-0.5">
                                      {b.interpretacja ? "✓ Zinterpretowane" : "Oczekuje"}
                                    </div>
                                  </td>

                                  <td className="p-2.5 sm:p-3 text-center">
                                    <div className="inline-flex items-center justify-center gap-1.5 flex-wrap">
                                      {pdfList.length > 0 && (
                                        <span className="bg-sky-100 text-sky-900 font-black px-2 py-0.5 rounded-lg text-[10px]">
                                          📄 {pdfList.length} PDF
                                        </span>
                                      )}
                                      {photoCount > 0 && (
                                        <span className="bg-amber-100 text-amber-900 font-black px-2 py-0.5 rounded-lg text-[10px]">
                                          📷 {photoCount} zdj.
                                        </span>
                                      )}
                                      {pdfList.length === 0 && photoCount === 0 && (
                                        <span className="text-slate-400 text-[10px] italic">-</span>
                                      )}
                                    </div>
                                  </td>

                                  <td className="p-2.5 sm:p-3 text-slate-700 font-medium hidden sm:table-cell max-w-xs truncate">
                                    {b.interpretacja || <span className="text-slate-400 italic">Oczekuje na interpretację trenera...</span>}
                                  </td>

                                  <td className="p-2.5 sm:p-3 text-right whitespace-nowrap">
                                    <div className="flex items-center justify-end gap-1 sm:gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedBadanieDetail(b);
                                          setIsDetailViewOpen(true);
                                          markInterpretationAsRead(b.id);
                                        }}
                                        className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-[10px] sm:text-xs px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl transition-all shadow-xs cursor-pointer inline-flex items-center gap-1"
                                        title="Otwórz szczegóły"
                                      >
                                        <span>Podgląd</span> <span>➔</span>
                                      </button>

                                      {(appRole === 'admin' || appRole === 'trener') && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handleEditBadanie(b)}
                                            className="bg-sky-50 hover:bg-sky-100 text-sky-900 font-bold p-1 sm:p-1.5 rounded-lg border border-sky-200 transition-colors cursor-pointer text-xs"
                                            title="Edytuj wpis"
                                          >
                                            ✏️
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => handleDeleteBadanie(b.id)}
                                            className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold p-1 sm:p-1.5 rounded-lg border border-rose-200 transition-colors cursor-pointer text-xs"
                                            title="Usuń wpis"
                                          >
                                            🗑️
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          ) : (
                            <tr>
                              <td colSpan={4} className="p-8 text-center text-slate-400 italic font-bold">
                                Brak zarejestrowanych badań krwi dla wybranego profilu.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* POD-KARTA 2: WŁASNE TABELE KLUBOWICZA */}
              {activeBadaniaSubTab === 'wlasne_tabele' && (
                <div className="space-y-6">
                  <div className="bg-gradient-to-r from-sky-900 to-slate-900 text-white p-5 rounded-3xl shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div>
                      <h3 className="font-black text-sm uppercase tracking-wider text-amber-400 flex items-center gap-2">
                        <span>📊</span> Własne Karty Wskaźników Krwi i Wykresy (5 Lat)
                      </h3>
                      <p className="text-xs text-sky-200 mt-1">
                        Możesz dodać do 15 tabel dla konkretnych parametrów (np. Witamina D3, Ferrytyna, Morfologia, TSH). Możesz zmieniać kolejność tabel strzałkami.
                      </p>
                    </div>
                    <button
                      onClick={() => setIsAddTabelaModalOpen(true)}
                      disabled={wlasneTabeleBadan.length >= 15}
                      className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-5 py-2.5 rounded-xl uppercase tracking-wider shadow-sm transition-all shrink-0 cursor-pointer disabled:opacity-40"
                    >
                      + Nowa Tabela ({wlasneTabeleBadan.length}/15)
                    </button>
                  </div>

                  {wlasneTabeleBadan.length > 0 ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      {wlasneTabeleBadan.map((tab, tIdx) => {
                        const isExpanded = !!expandedTableHistory[tab.id];
                        const displayedWpisy = isExpanded ? tab.wpisy : tab.wpisy.slice(0, 3);
                        const hasMore = tab.wpisy.length > 3;

                        return (
                          <div key={tab.id} className="bg-white rounded-3xl border border-sky-200 shadow-sm p-5 space-y-4 flex flex-col justify-between">
                            <div>
                              <div className="flex items-center justify-between border-b border-sky-100 pb-3 gap-2">
                                <div className="flex items-center gap-2">
                                  <div className="flex flex-col gap-0.5">
                                    <button
                                      type="button"
                                      disabled={tIdx === 0}
                                      onClick={() => handleMoveTableUp(tIdx)}
                                      className="w-5 h-5 rounded bg-sky-50 hover:bg-sky-100 text-sky-900 font-black text-[10px] flex items-center justify-center border border-sky-200 disabled:opacity-20 cursor-pointer"
                                      title="Przesuń tabelę wyżej"
                                    >
                                      ▲
                                    </button>
                                    <button
                                      type="button"
                                      disabled={tIdx === wlasneTabeleBadan.length - 1}
                                      onClick={() => handleMoveTableDown(tIdx)}
                                      className="w-5 h-5 rounded bg-sky-50 hover:bg-sky-100 text-sky-900 font-black text-[10px] flex items-center justify-center border border-sky-200 disabled:opacity-20 cursor-pointer"
                                      title="Przesuń tabelę niżej"
                                    >
                                      ▼
                                    </button>
                                  </div>

                                  <span className="text-xl">🩸</span>
                                  <div>
                                    <h4 className="font-black text-sm uppercase tracking-wider text-sky-950">
                                      {tab.nazwa}
                                    </h4>
                                    <span className="text-[10px] text-slate-400 font-bold">
                                      Jednostka: {tab.jednostka_domyslna || 'nieokreślona'} • Wpisów: {tab.wpisy.length}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => {
                                      setTabelaDoWpisuModal(tab.id);
                                      setWpisBadaniaForm({
                                        data_badania: new Date().toISOString().split('T')[0],
                                        wynik: '',
                                        jednostka: tab.jednostka_domyslna || ''
                                      });
                                    }}
                                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black px-3 py-1.5 rounded-xl transition-all cursor-pointer shadow-xs"
                                    title="Dodaj nowy pomiar do tej tabeli"
                                  >
                                    + Wynik
                                  </button>
                                  <button
                                    onClick={() => handleDeleteCustomTable(tab.id)}
                                    className="text-rose-500 hover:text-rose-700 text-xs font-bold p-1 cursor-pointer"
                                    title="Usuń tabelę"
                                  >
                                    🗑️
                                  </button>
                                </div>
                              </div>

                              <div className="pt-3">
                                {renderBloodParamChart(tab.wpisy, tab.nazwa, tab.jednostka_domyslna || '')}
                              </div>

                              <div className="pt-3">
                                <table className="w-full text-xs text-left border-collapse">
                                  <thead>
                                    <tr className="text-[10px] font-black uppercase text-slate-400 border-b border-sky-100">
                                      <th className="pb-1.5">Nazwa badania</th>
                                      <th className="pb-1.5">Data</th>
                                      <th className="pb-1.5 text-center">Wynik badania</th>
                                      <th className="pb-1.5 text-right">Akcja</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-sky-50">
                                    {displayedWpisy.map((w) => (
                                      <tr key={w.id} className="hover:bg-sky-50/40 transition-colors">
                                        <td className="py-2.5 font-black text-sky-950">{tab.nazwa}</td>
                                        <td className="py-2.5 text-slate-600">{w.data_badania}</td>
                                        <td className="py-2.5 text-center font-black text-amber-600">
                                          {w.wynik} {w.jednostka || tab.jednostka_domyslna || ''}
                                        </td>
                                        <td className="py-2.5 text-right">
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteMeasurementFromTable(tab.id, w.id)}
                                            className="text-rose-500 hover:text-rose-700 font-bold text-xs p-1 cursor-pointer"
                                            title="Usuń ten wynik (wymaga potwierdzenia)"
                                          >
                                            ✕
                                          </button>
                                        </td>
                                      </tr>
                                    ))}
                                    {tab.wpisy.length === 0 && (
                                      <tr>
                                        <td colSpan={4} className="py-4 text-center text-slate-400 italic text-xs">
                                          Brak zarejestrowanych wyników. Kliknij "+ Wynik", aby dodać pierwszy wpis.
                                        </td>
                                      </tr>
                                    )}
                                  </tbody>
                                </table>
                              </div>
                            </div>

                            {hasMore && (
                              <div className="pt-2 border-t border-sky-100">
                                <button
                                  type="button"
                                  onClick={() => toggleTableHistory(tab.id)}
                                  className="w-full py-2 bg-sky-50 hover:bg-sky-100 text-sky-950 font-bold text-[11px] rounded-xl transition-colors flex items-center justify-center gap-1 cursor-pointer"
                                >
                                  <span>{isExpanded ? '▲ Zwiń do 3 ostatnich' : `▼ Rozwiń całą historię (jeszcze ${tab.wpisy.length - 3})`}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="bg-white p-12 rounded-3xl border border-sky-200 text-center space-y-3">
                      <span className="text-4xl block">📊</span>
                      <h4 className="font-black text-base text-sky-950 uppercase">Brak stworzonych tabel badań krwi</h4>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        Klubowicz może utworzyć do 15 tabel dla wybranych badań krwi i samodzielnie śledzić swoje postępy na 5-letnich wykresach trendu.
                      </p>
                      <button
                        onClick={() => setIsAddTabelaModalOpen(true)}
                        className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-6 py-2.5 rounded-xl uppercase tracking-wider shadow cursor-pointer transition-all"
                      >
                        + Utwórz pierwszą tabelę
                      </button>
                    </div>
                  )}
                </div>
              )}

            </div>
          )}

        </div>
      )}

      {/* MODAL: UTWÓRZ NOWĄ TABELĘ WŁASNYCH BADAŃ (MAX 15) */}
      {isAddTabelaModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-sky-100 animate-in fade-in zoom-in-95 duration-100">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-sky-950">
                  Nowa Tabela Badań Krwi
                </h3>
                <p className="text-[11px] text-slate-500">Maksymalnie 15 tabel w Twoim profilu</p>
              </div>
              <button onClick={() => setIsAddTabelaModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleAddNewCustomTable} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Nazwa Badania * (np. Ferrytyna, TSH, Witamina D3)</label>
                <input
                  type="text"
                  required
                  placeholder="np. Witamina D3 (25-OH)"
                  value={newTabelaNazwa}
                  onChange={(e) => setNewTabelaNazwa(e.target.value)}
                  className="w-full p-3 border border-sky-200 rounded-xl font-bold bg-white focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Domyślna jednostka (opcjonalnie)</label>
                <input
                  type="text"
                  placeholder="np. ng/ml, µIU/ml, mg/dl"
                  value={newTabelaJednostka}
                  onChange={(e) => setNewTabelaJednostka(e.target.value)}
                  className="w-full p-3 border border-sky-200 rounded-xl font-medium bg-white focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddTabelaModalOpen(false)}
                  className="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black py-3 rounded-xl uppercase tracking-wider cursor-pointer shadow"
                >
                  Utwórz Tabelę
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DODAWANIE WYNIKU DO KONKRETNEJ TABELI BADAŃ */}
      {tabelaDoWpisuModal && (() => {
        const tObj = wlasneTabeleBadan.find(t => t.id === tabelaDoWpisuModal);
        return (
          <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-sky-100 animate-in fade-in zoom-in-95 duration-100">
              <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                <div>
                  <h3 className="font-black text-sm uppercase tracking-wider text-sky-950">
                    Dodaj Wynik Badania
                  </h3>
                  <p className="text-[11px] text-amber-600 font-bold">{tObj?.nazwa}</p>
                </div>
                <button onClick={() => setTabelaDoWpisuModal(null)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
              </div>

              <form onSubmit={handleAddMeasurementToTable} className="space-y-4 text-xs">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Data Badania *</label>
                  <input
                    type="date"
                    required
                    value={wpisBadaniaForm.data_badania}
                    onChange={(e) => setWpisBadaniaForm({...wpisBadaniaForm, data_badania: e.target.value})}
                    className="w-full p-3 border border-sky-200 rounded-xl font-bold bg-white focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Wynik badania (liczba) *</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      placeholder="np. 45.2"
                      value={wpisBadaniaForm.wynik}
                      onChange={(e) => setWpisBadaniaForm({...wpisBadaniaForm, wynik: e.target.value})}
                      className="w-full p-3 border border-sky-200 rounded-xl font-black text-sky-950 bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Jednostka</label>
                    <input
                      type="text"
                      placeholder={tObj?.jednostka_domyslna || "np. ng/ml"}
                      value={wpisBadaniaForm.jednostka}
                      onChange={(e) => setWpisBadaniaForm({...wpisBadaniaForm, jednostka: e.target.value})}
                      className="w-full p-3 border border-sky-200 rounded-xl font-bold bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setTabelaDoWpisuModal(null)}
                    className="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl cursor-pointer"
                  >
                    Anuluj
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black py-3 rounded-xl uppercase tracking-wider cursor-pointer shadow"
                  >
                    Zapisz Wynik
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL 1: FORMULARZ BADAŃ KRWI */}
      {isBadaniaModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 shadow-2xl space-y-6 my-8 border border-sky-200 max-h-[90vh] overflow-y-auto">
            
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-sky-950 flex items-center gap-2">
                  <span>🩸</span> {editingBadanieId ? "Edycja Wpisu Badań Krwi" : "Nowy Wpis Badań Krwi"}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Dla: <span className="font-bold text-slate-800">{selectedKlient ? `${selectedKlient.Imię || ''} ${selectedKlient.Nazwisko || ''}` : currentUserEmail}</span>
                </p>
              </div>
              <button 
                onClick={() => {
                  setIsBadaniaModalOpen(false);
                  setEditingBadanieId(null);
                }} 
                className="text-slate-400 hover:text-slate-700 font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveBadanieFull} className="space-y-6 text-xs">
              
              <div className="bg-sky-50/50 p-4 rounded-2xl border border-sky-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <label className="font-bold text-slate-700">Data wykonania badania krwi *</label>
                <input
                  type="date"
                  required
                  value={badanieFormData.data_badania}
                  onChange={(e) => setBadanieFormData({...badanieFormData, data_badania: e.target.value})}
                  className="bg-white border border-sky-200 rounded-xl px-4 py-2 font-bold text-slate-800 focus:outline-none"
                />
              </div>

              {/* PLIKI PDF */}
              <div className="bg-white p-4 rounded-2xl border border-sky-200 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="font-black text-sky-950 uppercase tracking-wider block">
                    📄 Wyniki Badań w Plikach PDF (Możliwość dodania wielu plików)
                  </label>
                  <span className="text-[10px] font-bold text-slate-500">
                    Wgrano: {badanieFormData.pliki_pdf.length} {badanieFormData.pliki_pdf.length === 1 ? 'plik' : 'plików'}
                  </span>
                </div>
                
                {badanieFormData.pliki_pdf.length > 0 && (
                  <div className="space-y-2">
                    {badanieFormData.pliki_pdf.map((fileItem, fIdx) => (
                      <div key={fIdx} className="p-2.5 bg-sky-50 border border-sky-200 rounded-xl flex items-center justify-between gap-2 shadow-2xs">
                        <div className="flex items-center gap-2 truncate">
                          <span className="text-lg text-amber-600">📑</span>
                          <span className="font-bold text-slate-900 truncate text-xs">{fileItem.nazwa || `Dokument_${fIdx + 1}.pdf`}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenSecureFile(fileItem.url)}
                            className="text-[11px] font-bold text-sky-700 hover:underline px-2 py-1 bg-white rounded border border-sky-200 cursor-pointer"
                          >
                            Podgląd ↗
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemovePdfFile(fIdx)}
                            className="text-rose-600 hover:text-rose-800 text-xs font-bold bg-white px-2.5 py-1 rounded-lg border border-rose-200 cursor-pointer"
                            title="Usuń ten plik"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <label className="border-2 border-dashed border-sky-200 hover:border-amber-400 rounded-xl p-4 flex flex-col items-center justify-center cursor-pointer transition-colors bg-sky-50/20">
                  <span className="text-2xl mb-1">📤</span>
                  <span className="font-bold text-slate-700 text-center">
                    {isUploadingPdf 
                      ? 'Wgrywanie plików PDF...' 
                      : badanieFormData.pliki_pdf.length > 0 
                        ? '+ Dodaj kolejny plik PDF (możesz wybrać kilka naraz)' 
                        : 'Kliknij, aby wgrać pliki PDF z wynikami (możesz wybrać kilka plików jednocześnie)'}
                  </span>
                  <span className="text-[10px] text-slate-400 mt-0.5">Obsługiwany format: .pdf</span>
                  <input 
                    type="file" 
                    accept="application/pdf" 
                    multiple 
                    disabled={isUploadingPdf} 
                    onChange={handleUploadPdf} 
                    className="hidden" 
                  />
                </label>
              </div>

              {/* SEKCJE DLA TRENERA / ADMINA */}
              {(appRole === 'admin' || appRole === 'trener') && (
                <>
                  {/* SKANY / ZDJĘCIA */}
                  <div className="bg-white p-4 rounded-2xl border border-sky-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="font-black text-sky-950 uppercase tracking-wider">
                        📷 Zdjęcia / Skany Wyników (Trener)
                      </label>
                      <label className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-[10px] px-3 py-1.5 rounded-xl cursor-pointer">
                        + Dodaj zdjęcia
                        <input type="file" accept="image/*" multiple disabled={isUploadingImages} onChange={handleUploadImages} className="hidden" />
                      </label>
                    </div>

                    {badanieFormData.zdjecia.length > 0 ? (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {badanieFormData.zdjecia.map((imgUrl, idx) => (
                          <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-sky-200 bg-slate-100 group">
                            <SecureImageThumbnail src={imgUrl} alt={`Skan ${idx + 1}`} />
                            <button
                              type="button"
                              onClick={() => setBadanieFormData(prev => ({ ...prev, zdjecia: prev.zdjecia.filter((_, i) => i !== idx) }))}
                              className="absolute top-1 right-1 bg-rose-600 text-white w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-slate-400 italic text-[11px]">Brak dodanych zdjęć.</div>
                    )}
                  </div>

                  {/* INTERPRETACJA */}
                  <div className="space-y-1.5">
                    <label className="font-black text-sky-950 uppercase tracking-wider block">
                      INTERPRETACJA WYNIKÓW BADAŃ{" "}
                      <span className="text-[10px] text-slate-500 font-normal normal-case">
                        (są to rzeczy, które powtarzają się w różnych wynikach, ale nie musi to oznaczać, że to występuje)
                      </span>
                    </label>
                    <textarea
                      rows={4}
                      placeholder="Wpisz interpretację wskaźników krwi..."
                      value={badanieFormData.interpretacja}
                      onChange={(e) => setBadanieFormData({...badanieFormData, interpretacja: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-2xl p-3.5 text-slate-800 font-medium focus:outline-none"
                    />
                  </div>

                  {/* ZALECENIA */}
                  <div className="space-y-1.5">
                    <label className="font-black text-sky-950 uppercase tracking-wider block">
                      OGÓLNE ZALECENIA DIETETYCZNE I STYLU ŻYCIA
                    </label>
                    <textarea
                      rows={3}
                      placeholder="Wpisz zalecenia dotyczące diety, nawodnienia, regeneracji, snu itp..."
                      value={badanieFormData.zalecenia}
                      onChange={(e) => setBadanieFormData({...badanieFormData, zalecenia: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-2xl p-3.5 text-slate-800 font-medium focus:outline-none"
                    />
                  </div>
                </>
              )}

              {/* SEKCJA SUPLEMENTACJI */}
              <div className={`grid grid-cols-1 ${appRole === 'klubowicz' ? 'lg:grid-cols-1' : 'lg:grid-cols-2'} gap-4 pt-2 border-t border-sky-100`}>
                
                {/* 1. PROTOKÓŁ TRENERA */}
                {(appRole === 'admin' || appRole === 'trener') && (
                  <div className="bg-amber-50/40 p-4 rounded-2xl border border-amber-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="font-black text-amber-950 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                        <span>💊</span> Dedykowany Protokół Suplementacyjny (Trener)
                      </label>
                      <button
                        type="button"
                        onClick={handleAddCoachSupplementRow}
                        className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-2.5 py-1 rounded-xl text-[10px] uppercase cursor-pointer shadow-xs"
                      >
                        + Dodaj suplement
                      </button>
                    </div>

                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {badanieFormData.suplementacja_trener.map((sup, sIdx) => (
                        <div key={sIdx} className="flex items-center gap-2 bg-white p-2 rounded-xl border border-amber-200 shadow-xs">
                          <span className="font-black text-amber-900 text-xs w-4">{sIdx + 1}.</span>
                          <input
                            type="text"
                            placeholder="Nazwa suplementu (np. B-complex)"
                            value={sup.nazwa}
                            onChange={(e) => handleUpdateCoachSupplementRow(sIdx, 'nazwa', e.target.value)}
                            className="flex-1 bg-slate-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-800 focus:outline-none text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Dawka (np. 500 mg)"
                            value={sup.dawka}
                            onChange={(e) => handleUpdateCoachSupplementRow(sIdx, 'dawka', e.target.value)}
                            className="w-32 bg-slate-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-bold text-amber-700 focus:outline-none text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveCoachSupplementRow(sIdx)}
                            className="text-rose-500 hover:text-rose-700 font-bold p-1 cursor-pointer"
                            title="Usuń pozycję"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 2. SUPLEMENTACJA KLUBOWICZA */}
                <div className="bg-sky-50/50 p-4 rounded-2xl border border-sky-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="font-black text-sky-950 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                      <span>🙋‍♂️</span> Suplementy Przyjmowane przez Klubowicza
                    </label>
                    <button
                      type="button"
                      onClick={handleAddMemberSupplementRow}
                      className="bg-sky-900 hover:bg-slate-800 text-white font-black px-2.5 py-1 rounded-xl text-[10px] uppercase cursor-pointer shadow-xs"
                    >
                      + Dodaj swój suplement
                    </button>
                  </div>

                  {badanieFormData.suplementacja_klubowicz.length > 0 ? (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                      {badanieFormData.suplementacja_klubowicz.map((item, mIdx) => (
                        <div key={mIdx} className="bg-white p-2.5 rounded-xl border border-sky-200 space-y-2 relative group shadow-xs">
                          <div>
                            <span className="text-[9px] font-bold text-slate-400 block uppercase">Nazwa Suplementu / Substancji</span>
                            <input
                              type="text"
                              placeholder="np. Magnez Cytrynian / Witamina D3"
                              value={item.produkt}
                              onChange={(e) => handleUpdateMemberSupplementRow(mIdx, 'produkt', e.target.value)}
                              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-800 text-xs"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <span className="text-[9px] font-bold text-slate-400 block uppercase">Dawka dzienna (wartość)</span>
                              <input
                                type="text"
                                placeholder="np. 400"
                                value={item.dawka}
                                onChange={(e) => handleUpdateMemberSupplementRow(mIdx, 'dawka', e.target.value)}
                                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-semibold text-slate-800 text-xs"
                              />
                            </div>
                            <div>
                              <span className="text-[9px] font-bold text-slate-400 block uppercase">Jednostka</span>
                              <select
                                value={item.jednostka}
                                onChange={(e) => handleUpdateMemberSupplementRow(mIdx, 'jednostka', e.target.value)}
                                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-semibold text-slate-800 text-xs cursor-pointer"
                              >
                                <option value="mg">mg</option>
                                <option value="g">gramy (g)</option>
                                <option value="mcg (µg)">mcg (µg)</option>
                                <option value="IU">IU (j.m.)</option>
                                <option value="ml">ml</option>
                              </select>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveMemberSupplementRow(mIdx)}
                            className="absolute top-1 right-1 text-rose-500 hover:text-rose-700 font-bold text-xs p-1 cursor-pointer"
                            title="Usuń pozycję"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-400 italic text-[11px] p-3 bg-white rounded-xl text-center border border-sky-100">
                      Brak wpisanych suplementów przez klubowicza.
                    </div>
                  )}
                </div>

              </div>

              {appRole === 'klubowicz' && (
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-900 font-medium">
                  ℹ️ Trener po zapoznaniu się z wynikami z dokumentów PDF przygotuje dla Ciebie szczegółową interpretację, zalecenia oraz dedykowany protokół suplementacyjny.
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-sky-100">
                <button
                  type="button"
                  onClick={() => setIsBadaniaModalOpen(false)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={isSavingBadanie}
                  className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-6 py-2.5 rounded-xl uppercase tracking-wider cursor-pointer shadow disabled:opacity-50"
                >
                  {isSavingBadanie ? "Zapisywanie..." : editingBadanieId ? "Zapisz Zmiany" : "Utwórz Wpis Badania"}
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* MODAL 2: PODGLĄD SZCZEGÓŁÓW BADANIA */}
      {isDetailViewOpen && selectedBadanieDetail && (
        <div className="fixed inset-0 bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-md overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 md:p-8 shadow-2xl space-y-6 my-8 border border-sky-100 max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150">
            
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-sky-100 gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 flex items-center justify-center text-2xl shadow-sm">
                  🩸
                </div>
                <div>
                  <h3 className="font-black text-base text-sky-950 uppercase tracking-wider">
                    Szczegółowa Karta Wyników Badań Krwi
                  </h3>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Data wykonania badania: <b className="text-slate-900">{selectedBadanieDetail.data_badania}</b>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setIsDetailViewOpen(false);
                    handleEditBadanie(selectedBadanieDetail);
                  }}
                  className="bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 font-bold px-3 py-1.5 rounded-xl text-xs cursor-pointer"
                >
                  ✏️ Edytuj
                </button>
                <button
                  onClick={() => setIsDetailViewOpen(false)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-3 py-1.5 rounded-xl text-xs cursor-pointer"
                >
                  ✕ Zamknij
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* LISTA ZAŁĄCZONYCH PLIKÓW PDF */}
              <div className="bg-sky-50/70 p-4 rounded-2xl border border-sky-200 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-sky-900 uppercase block">Oryginalne Dokumenty PDF</span>
                  <span className="text-[10px] font-bold text-slate-500">
                    {extractPdfFiles(selectedBadanieDetail).length} {extractPdfFiles(selectedBadanieDetail).length === 1 ? 'dokument' : 'dokumenty/ów'}
                  </span>
                </div>
                {(() => {
                  const pdfs = extractPdfFiles(selectedBadanieDetail);
                  if (pdfs.length === 0) {
                    return <span className="text-xs text-slate-400 italic">Brak załączonych plików PDF</span>;
                  }
                  return (
                    <div className="space-y-2 mt-1">
                      {pdfs.map((p, pIdx) => (
                        <div key={pIdx} className="bg-white p-2.5 rounded-xl border border-sky-200 flex items-center justify-between gap-2 shadow-2xs">
                          <div className="flex items-center gap-2 truncate">
                            <span className="text-base text-amber-600">📄</span>
                            <span className="text-xs font-black text-sky-950 truncate">{p.nazwa || `Dokument ${pIdx + 1}.pdf`}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleOpenSecureFile(p.url)}
                            className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-[11px] px-3 py-1.5 rounded-lg transition-all shadow-xs cursor-pointer shrink-0"
                          >
                            Otwórz PDF ↗
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>

              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Dołączone Skany / Zdjęcia</span>
                  <div className="text-xs font-black text-slate-900 mt-0.5">
                    Liczba zdjęć: {(selectedBadanieDetail.zdjecia || []).length}
                  </div>
                </div>
                {(selectedBadanieDetail.zdjecia || []).length > 0 && (
                  <span className="text-[11px] font-bold text-sky-700">Kliknij zdjęcie poniżej</span>
                )}
              </div>
            </div>

            {/* GALERIA ZDJĘĆ */}
            {(selectedBadanieDetail.zdjecia || []).length > 0 && (
              <div className="space-y-2">
                <span className="text-[11px] font-black text-sky-950 uppercase tracking-wider block">
                  📷 Galeria Zdjęć i Skanów Parametrów
                </span>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                  {selectedBadanieDetail.zdjecia?.map((imgUrl, idx) => (
                    <div
                      key={idx}
                      onClick={async () => {
                        const secUrl = await getSecureFileUrl(imgUrl);
                        setEnlargedImage(secUrl);
                      }}
                      className="aspect-square rounded-2xl overflow-hidden border border-sky-200 bg-slate-100 cursor-pointer hover:scale-105 transition-transform relative group shadow-xs"
                    >
                      <SecureImageThumbnail src={imgUrl} alt={`Skan ${idx + 1}`} />
                      <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-[10px] font-bold">
                        🔍 Powiększ
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* MIGAJĄCY CZERWONY KOMUNIKAT */}
            <div className="animate-pulse bg-rose-50 border border-rose-300 p-3.5 rounded-2xl text-center shadow-xs">
              <span className="text-xs font-black text-rose-600 uppercase tracking-wider flex items-center justify-center gap-2">
                <span>⚠️</span> poniżej znajdują sie wypunktowane najważniejsze informacje które należy omówić na treningu.
              </span>
            </div>

            {/* INTERPRETACJA */}
            <div className="bg-white p-5 rounded-2xl border border-sky-200 shadow-sm space-y-2">
              <div className="text-xs font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
                <span>🔬</span> INTERPRETACJA WYNIKÓW BADAŃ{" "}
                <span className="text-[10px] text-slate-400 font-normal normal-case">
                  (są to rzeczy, które powtarzają się w różnych wynikach, ale nie musi to oznaczać, że to występuje)
                </span>
              </div>
              <div className="text-xs text-slate-700 whitespace-pre-line leading-relaxed font-medium bg-sky-50/30 p-4 rounded-xl border border-sky-100">
                {selectedBadanieDetail.interpretacja || "Brak wprowadzonej interpretacji."}
              </div>
            </div>

            {/* ZALECENIA */}
            <div className="bg-white p-5 rounded-2xl border border-sky-200 shadow-sm space-y-2">
              <div className="text-xs font-black uppercase tracking-wider text-sky-950 flex items-center gap-2">
                <span>🎯</span> OGÓLNE ZALECENIA DIETETYCZNE I STYLU ŻYCIA
              </div>
              <div className="text-xs text-slate-700 whitespace-pre-line leading-relaxed font-medium bg-sky-50/30 p-4 rounded-xl border border-sky-100">
                {selectedBadanieDetail.zalecenia || "Brak dodatkowych zaleceń."}
              </div>
            </div>

            {/* PORÓWNANIE SUPLEMENTACJI */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              <div className="bg-gradient-to-br from-amber-50 to-amber-100/40 p-5 rounded-2xl border border-amber-200 shadow-sm space-y-3">
                <div className="text-xs font-black uppercase tracking-wider text-amber-950 flex items-center gap-2 border-b border-amber-200 pb-2">
                  <span>💊</span> Dedykowany Protokół Suplementacyjny (Trener)
                </div>
                {(selectedBadanieDetail.suplementacja_trener || []).length > 0 ? (
                  <ul className="space-y-2 text-xs">
                    {normalizeCoachSupplements(selectedBadanieDetail.suplementacja_trener).map((sup, sIdx) => (
                      <li key={sIdx} className="flex items-center justify-between bg-white/80 p-2.5 rounded-xl border border-amber-200 shadow-2xs">
                        <div className="flex items-center gap-2">
                          <span className="font-black text-amber-800">{sIdx + 1}.</span>
                          <span className="font-bold text-slate-900">{sup.nazwa}</span>
                        </div>
                        {sup.dawka && (
                          <span className="bg-amber-200/60 text-amber-900 font-bold px-2 py-0.5 rounded-lg text-[11px]">
                            {sup.dawka}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-xs text-slate-500 italic">Brak zaleceń suplementacyjnych.</div>
                )}
              </div>

              <div className="bg-sky-50/60 p-5 rounded-2xl border border-sky-200 shadow-sm space-y-3">
                <div className="text-xs font-black uppercase tracking-wider text-sky-950 flex items-center gap-2 border-b border-sky-200 pb-2">
                  <span>🙋‍♂️</span> Suplementy Przyjmowane przez Klubowicza
                </div>
                {(selectedBadanieDetail.suplementacja_klubowicz || []).length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="text-[10px] font-black uppercase text-slate-400 border-b border-sky-100">
                          <th className="pb-1.5">Nazwa Suplementu</th>
                          <th className="pb-1.5 text-right">Dawka Dzienna</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-sky-100">
                        {selectedBadanieDetail.suplementacja_klubowicz?.map((item, mIdx) => (
                          <tr key={mIdx}>
                            <td className="py-2 font-black text-slate-900">{item.produkt}</td>
                            <td className="py-2 text-right font-black text-amber-600">{item.dawka} {item.jednostka}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 italic">Klubowicz nie wprowadził swoich suplementów.</div>
                )}
              </div>

            </div>

          </div>
        </div>
      )}

      {/* LIGHTBOX ZDJĘĆ */}
      {enlargedImage && (
        <div 
          className="fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4 backdrop-blur-md cursor-pointer"
          onClick={() => setEnlargedImage(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh] w-full flex items-center justify-center">
            <button
              onClick={() => setEnlargedImage(null)}
              className="absolute -top-10 right-0 text-white hover:text-amber-400 font-black text-xl p-2 cursor-pointer"
            >
              ✕ Zamknij podgląd
            </button>
            <img 
              src={enlargedImage} 
              alt="Powiększony skan" 
              className="max-w-full max-h-[85vh] object-contain rounded-2xl shadow-2xl border border-white/20"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      )}

      {/* MODAL: RĘCZNE DODAWANIE KLUBOWICZA DO WYZWANIA REDUKCJI */}
      {isManualAddModalOpen && activeEdycjaObj && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-sky-100">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <div>
                <h3 className="font-black text-sm uppercase tracking-wider text-sky-950">
                  Dodaj Klubowicza do Wyzwania
                </h3>
                <p className="text-[11px] text-slate-500">Edycja: {activeEdycjaObj.nazwa}</p>
              </div>
              <button 
                onClick={() => {
                  setIsManualAddModalOpen(false);
                  setManualAddKlientId('');
                  setManualAddSearchQuery('');
                  setIsManualSearchFocused(false);
                }} 
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleManualAddParticipant} className="space-y-4 text-xs">
              
              <div className="relative space-y-1.5">
                <label className="font-bold text-slate-700 block">
                  Wyszukaj i wybierz klubowicza * ({niezapisaniKlienci.length} dostępnych)
                </label>

                {selectedManualKlientObj ? (
                  <div className="flex items-center justify-between p-3 bg-sky-50 border-2 border-sky-300 rounded-2xl">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-sky-200 text-sky-950 font-black text-xs flex items-center justify-center overflow-hidden shrink-0 border border-sky-400">
                        {selectedManualKlientObj.avatarUrl || selectedManualKlientObj.AvatarUrl ? (
                          <img src={selectedManualKlientObj.avatarUrl || selectedManualKlientObj.AvatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                        ) : (
                          <span className="uppercase">{selectedManualKlientObj.Imię?.[0] || 'K'}{selectedManualKlientObj.Nazwisko?.[0] || ''}</span>
                        )}
                      </div>
                      <div>
                        <div className="font-black text-xs text-sky-950">
                          {selectedManualKlientObj.Imię} {selectedManualKlientObj.Nazwisko}
                        </div>
                        <div className="text-[10px] text-slate-500">{selectedManualKlientObj['E-mail']}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setManualAddKlientId('');
                        setManualAddSearchQuery('');
                        setIsManualSearchFocused(true);
                      }}
                      className="text-rose-600 hover:text-rose-800 font-bold text-xs bg-white px-2.5 py-1 rounded-lg border border-rose-200 transition-colors"
                    >
                      ✕ Zmień
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <div className="relative flex items-center">
                      <span className="absolute left-3 text-slate-400 text-sm pointer-events-none">🔍</span>
                      <input
                        type="text"
                        required={!manualAddKlientId}
                        placeholder="Wpisz imię, nazwisko lub e-mail klubowicza..."
                        value={manualAddSearchQuery}
                        onFocus={() => setIsManualSearchFocused(true)}
                        onChange={(e) => {
                          setManualAddSearchQuery(e.target.value);
                          setIsManualSearchFocused(true);
                        }}
                        className="w-full bg-slate-50 border border-sky-200 rounded-xl pl-9 pr-8 py-2.5 text-xs font-semibold text-slate-800 focus:outline-none focus:border-sky-500 focus:bg-white"
                      />
                      {manualAddSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setManualAddSearchQuery('')}
                          className="absolute right-3 text-slate-400 hover:text-slate-600 font-bold text-xs"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    {isManualSearchFocused && (
                      <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-sky-200 rounded-2xl shadow-xl z-50 max-h-56 overflow-y-auto divide-y divide-sky-50">
                        {filteredNiezapisaniKlienci.length > 0 ? (
                          filteredNiezapisaniKlienci.map((klient) => {
                            const avatar = klient.avatarUrl || klient.AvatarUrl;
                            return (
                              <div
                                key={klient.id}
                                onClick={() => {
                                  setManualAddKlientId(String(klient.id));
                                  setManualAddSearchQuery('');
                                  setIsManualSearchFocused(false);
                                }}
                                className="p-2.5 hover:bg-sky-50 cursor-pointer flex items-center justify-between transition-colors"
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className="w-7 h-7 rounded-full bg-sky-100 text-sky-900 font-bold text-[10px] flex items-center justify-center shrink-0 border border-sky-300">
                                    {avatar ? (
                                      <img src={avatar} alt="Avatar" className="w-full h-full object-cover rounded-full" />
                                    ) : (
                                      <span className="uppercase">{klient.Imię?.[0] || 'K'}{klient.Nazwisko?.[0] || ''}</span>
                                    )}
                                  </div>
                                  <div>
                                    <div className="font-bold text-slate-900 text-xs">{klient.Imię} {klient.Nazwisko}</div>
                                    <div className="text-[10px] text-slate-500">{klient['E-mail']}</div>
                                  </div>
                                </div>
                                <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                  Wybierz
                                </span>
                              </div>
                            );
                          })
                        ) : (
                          <div className="p-4 text-center text-slate-400 italic text-xs">
                            Nie znaleziono klubowicza pasującego do frazy "{manualAddSearchQuery}".
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Metoda Płatności (Wpłata do Kasy Klubu)</label>
                <select
                  value={manualAddMetoda}
                  onChange={(e) => setManualAddMetoda(e.target.value as any)}
                  className="w-full p-3 border rounded-xl font-bold bg-white"
                >
                  <option value="gotowka">💵 Gotówka na recepcji (Kasa Klubu)</option>
                  <option value="portfel">👛 Portfel w aplikacji</option>
                  <option value="autopay">⚡ Autopay / Przelew</option>
                  <option value="inna">Inna forma</option>
                </select>
              </div>

              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={manualAddOplacone}
                    onChange={(e) => setManualAddOplacone(e.target.checked)}
                    className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500 cursor-pointer"
                  />
                  <span className="font-black text-slate-900">Oznacz wpisowe jako opłacone ({activeEdycjaObj.wpisowe_kwota || 30} zł)</span>
                </label>
              </div>

              <div className="flex gap-2 pt-2">
                <button 
                  type="button" 
                  onClick={() => {
                    setIsManualAddModalOpen(false);
                    setManualAddKlientId('');
                    setManualAddSearchQuery('');
                    setIsManualSearchFocused(false);
                  }} 
                  className="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button 
                  type="submit" 
                  disabled={!manualAddKlientId} 
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black py-3 rounded-xl uppercase tracking-wider cursor-pointer shadow disabled:opacity-40"
                >
                  Dodaj do Gry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DODAWANIE / EDYCJA NAGRODY */}
      {isAddNagrodaModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-sky-100">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm uppercase tracking-wider text-sky-950">
                {editingNagrodaId ? "Edycja Nagrody" : "Dodaj Nagrodę do Wyzwania"}
              </h3>
              <button 
                onClick={() => {
                  setIsAddNagrodaModalOpen(false);
                  setEditingNagrodaId(null);
                }} 
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveNagroda} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Miejsce / Kategoria *</label>
                <select
                  value={nagrodaFormData.miejsce}
                  onChange={(e) => setNagrodaFormData({...nagrodaFormData, miejsce: e.target.value})}
                  className="w-full p-3 border rounded-xl font-bold bg-white"
                >
                  <option value="1">🥇 1. Miejsce</option>
                  <option value="2">🥈 2. Miejsce</option>
                  <option value="3">🥉 3. Miejsce</option>
                  <option value="0">🎖️ Wyróżnienie / Nagroda Specjalna</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Tytuł Nagrody *</label>
                <input
                  type="text"
                  required
                  placeholder="np. Puchar + 500 zł + Karnet OPEN"
                  value={nagrodaFormData.tytul}
                  onChange={(e) => setNagrodaFormData({...nagrodaFormData, tytul: e.target.value})}
                  className="w-full p-3 border rounded-xl font-bold bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Dodatkowy Opis / Szczegóły</label>
                <textarea
                  rows={2}
                  placeholder="np. Karnet VIP na 3 miesiące oraz pakiet gadżetów klubowych"
                  value={nagrodaFormData.opis}
                  onChange={(e) => setNagrodaFormData({...nagrodaFormData, opis: e.target.value})}
                  className="w-full p-3 border rounded-xl font-medium bg-white resize-none"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button 
                  type="button" 
                  onClick={() => {
                    setIsAddNagrodaModalOpen(false);
                    setEditingNagrodaId(null);
                  }} 
                  className="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button type="submit" className="flex-1 bg-slate-900 text-white font-black py-3 rounded-xl uppercase tracking-wider cursor-pointer">
                  {editingNagrodaId ? "Zapisz Zmiany" : "Zapisz Nagrodę"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: WYBÓR PŁATNOŚCI Z OBSŁUGĄ PORTFELA */}
      {isJoinModalOpen && activeEdycjaObj && (() => {
        const targetUserId = selectedKlient?.id || currentUserId;
        const currentKlientObj = selectedKlient || (klienci || []).find(k => String(k.id) === String(targetUserId));
        const userWalletBalance = Number(currentKlientObj?.portfel ?? 0);
        const requiredFee = Number(activeEdycjaObj.wpisowe_kwota || 30.00);
        const hasEnoughWalletFunds = userWalletBalance >= requiredFee;

        return (
          <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 border border-sky-100 animate-in fade-in zoom-in-95 duration-100">
              <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                <div>
                  <h3 className="font-black text-sm uppercase tracking-wider text-sky-950">
                    Dołącz do Wyzwania Redukcji
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Wpisowe do wyzwania: <span className="font-bold text-amber-600">{requiredFee.toFixed(2)} zł</span>
                  </p>
                </div>
                <button onClick={() => setIsJoinModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
              </div>

              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-700 block">Wybierz sposób opłacenia wpisowego:</label>
                
                {/* 1. PORTFEL W APLIKACJI */}
                <div 
                  onClick={() => {
                    if (hasEnoughWalletFunds) setSelectedPaymentMethod('portfel');
                  }}
                  className={`p-4 rounded-2xl border-2 transition-all flex items-center justify-between ${
                    !hasEnoughWalletFunds 
                      ? 'opacity-60 cursor-not-allowed border-slate-200 bg-slate-50' 
                      : selectedPaymentMethod === 'portfel' 
                        ? 'border-amber-500 bg-amber-50/50 shadow-sm cursor-pointer' 
                        : 'border-slate-200 hover:border-slate-300 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">👛</span>
                    <div>
                      <div className="font-black text-xs text-slate-900 flex items-center gap-2">
                        <span>Portfel w aplikacji</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${hasEnoughWalletFunds ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-rose-100 text-rose-800 border border-rose-200'}`}>
                          Stan: {userWalletBalance.toFixed(2)} zł
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        {hasEnoughWalletFunds 
                          ? `Pobierz ${requiredFee.toFixed(2)} zł bezpośrednio z Twojego salda portfela` 
                          : `Brak wystarczających środków (masz ${userWalletBalance.toFixed(2)} zł, potrzebujesz ${requiredFee.toFixed(2)} zł)`}
                      </div>
                    </div>
                  </div>
                  <input 
                    type="radio" 
                    disabled={!hasEnoughWalletFunds}
                    checked={selectedPaymentMethod === 'portfel'} 
                    onChange={() => {
                      if (hasEnoughWalletFunds) setSelectedPaymentMethod('portfel');
                    }} 
                    className="text-amber-500 cursor-pointer" 
                  />
                </div>

                {/* 2. AUTOPAY / BLIK */}
                <div 
                  onClick={() => setSelectedPaymentMethod('autopay')}
                  className={`p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-center justify-between ${selectedPaymentMethod === 'autopay' ? 'border-amber-500 bg-amber-50/50 shadow-sm' : 'border-slate-200 hover:border-slate-300'}`}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">⚡</span>
                    <div>
                      <div className="font-black text-xs text-slate-900">Płatność Online (Autopay / BLIK)</div>
                      <div className="text-[10px] text-slate-500">Szybki przelew, BLIK lub karta – wpisowe zasila pulę wyzwania</div>
                    </div>
                  </div>
                  <input type="radio" checked={selectedPaymentMethod === 'autopay'} onChange={() => setSelectedPaymentMethod('autopay')} className="text-amber-500 cursor-pointer" />
                </div>

                {/* 3. GOTÓWKA NA RECEPCJI */}
                <div 
                  onClick={() => setSelectedPaymentMethod('gotowka')}
                  className={`p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-center justify-between ${selectedPaymentMethod === 'gotowka' ? 'border-amber-500 bg-amber-50/50 shadow-sm' : 'border-slate-200 hover:border-slate-300'}`}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">💵</span>
                    <div>
                      <div className="font-black text-xs text-slate-900">Gotówka w klubie (Recepcja)</div>
                      <div className="text-[10px] text-slate-500">Wpłać 30 zł u trenera na sali, a trener potwierdzi wpłatę w kasie klubu</div>
                    </div>
                  </div>
                  <input type="radio" checked={selectedPaymentMethod === 'gotowka'} onChange={() => setSelectedPaymentMethod('gotowka')} className="text-amber-500 cursor-pointer" />
                </div>
              </div>

              <div className="bg-sky-50 border border-sky-200 p-3 rounded-xl text-[11px] text-sky-900 space-y-1">
                <div>ℹ️ Pamiętaj, aby po zapisaniu umówić się z trenerem na wykonanie <b>początkowej analizy składu ciała</b> na analizatorze.</div>
                <div className="text-slate-500 text-[10px]">W przypadku nieosiągnięcia minimalnej liczby uczestników ({activeEdycjaObj.min_uczestnikow || 5} osób), wpisowe zostanie w całości zwrócone do Twojego portfela w aplikacji.</div>
              </div>

              <div className="flex gap-2 pt-2">
                <button 
                  type="button" 
                  onClick={() => setIsJoinModalOpen(false)} 
                  className="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl text-xs cursor-pointer"
                >
                  Anuluj
                </button>
                <button 
                  type="button" 
                  disabled={isProcessingPayment || (selectedPaymentMethod === 'portfel' && !hasEnoughWalletFunds)}
                  onClick={handleConfirmJoinWithPayment}
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black py-3 rounded-xl text-xs uppercase tracking-wider cursor-pointer shadow disabled:opacity-50"
                >
                  {isProcessingPayment 
                    ? 'Przetwarzanie...' 
                    : selectedPaymentMethod === 'autopay' 
                      ? 'Opłać wpisowe ➔' 
                      : selectedPaymentMethod === 'portfel' 
                        ? `Zapłać z portfela (${requiredFee.toFixed(2)} zł) ➔` 
                        : 'Potwierdź zapis ➔'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: TWORZENIE NOWEJ EDYCJI */}
      {isNewEdycjaModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 border border-sky-100">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <h3 className="font-black text-sm uppercase tracking-wider text-sky-950">
                Utwórz Nowe Wyzwanie Redukcji
              </h3>
              <button onClick={() => setIsNewEdycjaModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleCreateEdycja} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Nazwa Wyzwania</label>
                <input
                  type="text"
                  required
                  value={edycjaFormData.nazwa}
                  onChange={(e) => setEdycjaFormData({...edycjaFormData, nazwa: e.target.value})}
                  className="w-full p-3 border rounded-xl font-bold bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Data Rozpoczęcia</label>
                  <input
                    type="date"
                    required
                    value={edycjaFormData.data_start}
                    onChange={(e) => setEdycjaFormData({...edycjaFormData, data_start: e.target.value})}
                    className="w-full p-3 border rounded-xl font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Data Zakończenia (Finał)</label>
                  <input
                    type="date"
                    required
                    value={edycjaFormData.data_koniec}
                    onChange={(e) => setEdycjaFormData({...edycjaFormData, data_koniec: e.target.value})}
                    className="w-full p-3 border rounded-xl font-bold bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Wpisowe (zł)</label>
                  <input
                    type="number"
                    step="5"
                    required
                    value={edycjaFormData.wpisowe_kwota}
                    onChange={(e) => setEdycjaFormData({...edycjaFormData, wpisowe_kwota: e.target.value})}
                    className="w-full p-3 border rounded-xl font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Min. osób do startu *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={edycjaFormData.min_uczestnikow}
                    onChange={(e) => setEdycjaFormData({...edycjaFormData, min_uczestnikow: e.target.value})}
                    className="w-full p-3 border rounded-xl font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Status Początkowy</label>
                  <select
                    value={edycjaFormData.status}
                    onChange={(e) => setEdycjaFormData({...edycjaFormData, status: e.target.value as any})}
                    className="w-full p-3 border rounded-xl font-bold bg-white"
                  >
                    <option value="zapisy">Otwarte Zapisy (Auto-aktywacja)</option>
                    <option value="aktywne">Od razu Aktywne</option>
                    <option value="zakonczone">Zakończone</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Opis / Zasady dla uczestników</label>
                <textarea
                  rows={3}
                  value={edycjaFormData.opis}
                  onChange={(e) => setEdycjaFormData({...edycjaFormData, opis: e.target.value})}
                  className="w-full p-3 border rounded-xl font-medium bg-white resize-none"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setIsNewEdycjaModalOpen(false)} className="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" className="flex-1 bg-slate-900 text-white font-black py-3 rounded-xl uppercase tracking-wider cursor-pointer">Utwórz Wyzwanie</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: POMIAR REDUKCJI */}
      {isRedukcjaPomiarModalOpen && (() => {
        const targetClient = (klienci || []).find(k => String(k.id) === String(targetPomiarKlientId));
        const targetAge = targetClient ? calculateAge(targetClient.Urodziny || targetClient.urodziny) : null;
        const targetHeight = getClientHeight(targetClient);
        const targetGender = targetClient?.gender || targetClient?.Płeć || targetClient?.plec || 'Nie podano';

        return (
          <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-sky-100">
              <div className="flex items-center justify-between border-b border-sky-100 pb-3">
                <div>
                  <h3 className="font-black text-sm uppercase tracking-wider text-sky-950">
                    {targetPomiarEtap === 'start' ? '📊 Pomiar Początkowy (START)' : '🏆 Pomiar Końcowy (FINAŁ)'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Dla: <span className="font-bold text-slate-800">{targetClient ? `${targetClient.Imię} ${targetClient.Nazwisko}` : 'Klubowicz'}</span>
                  </p>
                </div>
                <button onClick={() => setIsRedukcjaPomiarModalOpen(false)} className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
              </div>

              <div className="bg-sky-50 border border-sky-200 p-3 rounded-2xl flex items-center justify-between text-xs text-sky-950">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Płeć</span>
                  <span className="font-black">{targetGender}</span>
                </div>
                <div className="border-l border-sky-200 pl-3">
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Wzrost</span>
                  <span className="font-black text-amber-600">{targetHeight}</span>
                </div>
                <div className="border-l border-sky-200 pl-3">
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Wiek</span>
                  <span className="font-black text-emerald-600">{targetAge ? `${targetAge} lat` : 'Brak'}</span>
                </div>
              </div>

              <form onSubmit={handleSaveRedukcjaPomiar} className="space-y-4 text-xs">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Data Wykonania Analizy *</label>
                  <input
                    type="date"
                    required
                    value={redukcjaPomiarForm.data_pomiaru}
                    onChange={(e) => setRedukcjaPomiarForm({...redukcjaPomiarForm, data_pomiaru: e.target.value})}
                    className="w-full p-3 border rounded-xl font-bold bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Waga (kg) *</label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      placeholder="np. 82.4"
                      value={redukcjaPomiarForm.waga_kg}
                      onChange={(e) => setRedukcjaPomiarForm({...redukcjaPomiarForm, waga_kg: e.target.value})}
                      className="w-full p-3 border rounded-xl font-bold bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Tk. Tłuszczowa (%) *</label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      placeholder="np. 24.5"
                      value={redukcjaPomiarForm.fat_proc}
                      onChange={(e) => setRedukcjaPomiarForm({...redukcjaPomiarForm, fat_proc: e.target.value})}
                      className="w-full p-3 border rounded-xl font-bold bg-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Masa Mięśniowa (kg) *</label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      placeholder="np. 34.2"
                      value={redukcjaPomiarForm.muscle_kg}
                      onChange={(e) => setRedukcjaPomiarForm({...redukcjaPomiarForm, muscle_kg: e.target.value})}
                      className="w-full p-3 border rounded-xl font-bold bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Tłuszcz Wisceralny (lvl) *</label>
                    <input
                      type="number"
                      min="1"
                      max="20"
                      required
                      placeholder="poziom (1-20)"
                      value={redukcjaPomiarForm.visceral_level}
                      onChange={(e) => setRedukcjaPomiarForm({...redukcjaPomiarForm, visceral_level: e.target.value})}
                      className="w-full p-3 border rounded-xl font-bold bg-white"
                    />
                  </div>
                </div>

                <div className="flex gap-2 pt-2">
                  <button type="button" onClick={() => setIsRedukcjaPomiarModalOpen(false)} className="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl cursor-pointer">Anuluj</button>
                  <button type="submit" className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black py-3 rounded-xl uppercase tracking-wider cursor-pointer shadow">Zapisz Pomiar</button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL: POMIAR OGÓLNY */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 shadow-2xl space-y-6 my-8 border border-sky-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-sky-100 pb-3">
              <div>
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">
                  {editingMeasurementId ? "Edycja Pomiaru i Karty Formy" : "Nowy Pomiar i Karta Formy"}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Dla: {selectedKlient ? `${selectedKlient.Imię || ''} ${selectedKlient.Nazwisko || ''}` : currentUserEmail}
                </p>
              </div>
              <button 
                onClick={() => {
                  setIsAddModalOpen(false);
                  setEditingMeasurementId(null);
                }}
                className="text-slate-400 hover:text-slate-700 font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmitMeasurement} className="space-y-6 text-xs">
              
              <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-200 space-y-3">
                <label className="font-black text-amber-950 uppercase tracking-wider block text-[11px]">
                  📍 Gdzie został wykonany pomiar?
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setFormData({...formData, miejsce_typ: 'STUDIO'})}
                    className={`p-3 rounded-xl border-2 font-black flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      formData.miejsce_typ === 'STUDIO'
                        ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-amber-300'
                    }`}
                  >
                    <span>🏢</span> STUDIO FORMA MARZEŃ
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({...formData, miejsce_typ: 'INNE'})}
                    className={`p-3 rounded-xl border-2 font-black flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      formData.miejsce_typ === 'INNE'
                        ? 'bg-slate-900 text-white border-slate-950 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    <span>📍</span> INNE MIEJSCE
                  </button>
                </div>

                {formData.miejsce_typ === 'INNE' && (
                  <div className="pt-2">
                    <label className="font-bold text-slate-700 block mb-1">Opis miejsca (np. Waga domowa, Klub zewnętrzny):</label>
                    <input
                      type="text"
                      required={formData.miejsce_typ === 'INNE'}
                      placeholder="Wpisz gdzie wykonano pomiar..."
                      value={formData.miejsce_inne_opis}
                      onChange={(e) => setFormData({...formData, miejsce_inne_opis: e.target.value})}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-800 font-bold focus:outline-none focus:border-sky-500"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-sky-50/50 p-3.5 rounded-xl border border-sky-100">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Data pomiaru *</label>
                  <input
                    type="date"
                    required
                    value={formData.data_pomiaru}
                    onChange={(e) => setFormData({...formData, data_pomiaru: e.target.value})}
                    className="w-full bg-white border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Waga (kg) *</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    placeholder="np. 78.5"
                    value={formData.waga}
                    onChange={(e) => setFormData({...formData, waga: e.target.value})}
                    className="w-full bg-white border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Wzrost (cm)</label>
                  <input
                    type="number"
                    step="0.5"
                    placeholder="np. 180"
                    value={formData.wzrost}
                    onChange={(e) => setFormData({...formData, wzrost: e.target.value})}
                    className="w-full bg-white border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-black text-sky-950 uppercase text-[11px] tracking-wider border-b border-sky-100 pb-1">
                  📏 Obwody Ciała (cm)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Obwód pasa</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="cm"
                      value={formData.obwod_pasa}
                      onChange={(e) => setFormData({...formData, obwod_pasa: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Klatka</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="cm"
                      value={formData.klatka}
                      onChange={(e) => setFormData({...formData, klatka: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Ramię</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="cm"
                      value={formData.ramie}
                      onChange={(e) => setFormData({...formData, ramie: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Talia</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="cm"
                      value={formData.talia}
                      onChange={(e) => setFormData({...formData, talia: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Biodra</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="cm"
                      value={formData.biodra}
                      onChange={(e) => setFormData({...formData, biodra: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Udo</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="cm"
                      value={formData.udo}
                      onChange={(e) => setFormData({...formData, udo: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Łydka</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="cm"
                      value={formData.lydka}
                      onChange={(e) => setFormData({...formData, lydka: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-black text-sky-950 uppercase text-[11px] tracking-wider border-b border-sky-100 pb-1">
                  ⚖️ Analiza Składu Ciała
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Tk. tłuszczowa (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="%"
                      value={formData.tkanka_tluszczowa}
                      onChange={(e) => setFormData({...formData, tkanka_tluszczowa: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Mięśnie (kg)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="kg"
                      value={formData.miesnie}
                      onChange={(e) => setFormData({...formData, miesnie: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Kości (kg)</label>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="kg"
                      value={formData.kosci}
                      onChange={(e) => setFormData({...formData, kosci: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Wiek metaboliczny</label>
                    <input
                      type="number"
                      placeholder="lat"
                      value={formData.wiek_metaboliczny}
                      onChange={(e) => setFormData({...formData, wiek_metaboliczny: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Woda (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="%"
                      value={formData.woda}
                      onChange={(e) => setFormData({...formData, woda: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Tłuszcz wisceralny</label>
                    <input
                      type="number"
                      placeholder="poziom (1-20)"
                      value={formData.tluszcz_wisceralny}
                      onChange={(e) => setFormData({...formData, tluszcz_wisceralny: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-black text-sky-950 uppercase text-[11px] tracking-wider border-b border-sky-100 pb-1">
                  🥗 Dieta i Makroskładniki
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Kalorie (Kcal)</label>
                    <input
                      type="number"
                      placeholder="np. 2200"
                      value={formData.kcal}
                      onChange={(e) => setFormData({...formData, kcal: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Białko (g)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="g"
                      value={formData.bialko}
                      onChange={(e) => setFormData({...formData, bialko: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Tłuszcz (g)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="g"
                      value={formData.tluszcz}
                      onChange={(e) => setFormData({...formData, tluszcz: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Węglowodany (g)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="g"
                      value={formData.weglowodany}
                      onChange={(e) => setFormData({...formData, weglowodany: e.target.value})}
                      className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Zalecenia i uwagi trenera</label>
                <textarea
                  rows={2}
                  placeholder="np. Zwiększamy podaż wody do 3l, utrzymujemy obecny bilans kaloryczny..."
                  value={formData.uwagi_trenera}
                  onChange={(e) => setFormData({...formData, uwagi_trenera: e.target.value})}
                  className="w-full bg-sky-50/40 border border-sky-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none"
                />
              </div>

              <div className="pt-4 flex items-center justify-end gap-2 border-t border-sky-100">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setEditingMeasurementId(null);
                  }}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl transition-colors cursor-pointer"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-6 py-2.5 rounded-xl transition-colors shadow-sm uppercase tracking-wider cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? 'Zapisywanie...' : editingMeasurementId ? 'Zapisz zmiany' : 'Dodaj pomiar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
