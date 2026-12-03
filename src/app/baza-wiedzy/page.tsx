"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { supabase } from "../raporty/klienci/supabase";
import { authFetch } from '@/lib/authFetch';
import { pobierzListeKlientow } from '@/lib/klienciLista';

interface Suplement {
  id: number;
  nazwa: string;
  kategoria: string | string[];
  opis: string;
  dawkowanie?: string;
  dawkowanie_podstawowe?: string;
  dawkowanie_wyzsze?: string;
  grafika_url: string | null;
  created_at?: string;
}

interface ArtykulWiedzy {
  id: number;
  nazwa: string;
  kategoria: string | string[];
  wskazowki?: string;
  opis: string;
  grafika_url: string | null;
  created_at?: string;
}

interface Przepis {
  id: number;
  nazwa: string;
  kategoria: string;
  skladniki: string;
  przygotowanie: string;
  opis: string;
  kalorie?: number;
  bialko?: number;
  tluszcze?: number;
  weglowodany?: number;
  grafika_url?: string | null;
  autor_email?: string;
  autor_nazwa?: string;
  do_weryfikacji?: boolean;
  do_usuniecia?: boolean;
  created_at?: string;
}

interface OcenaPrzepisu {
  id?: number;
  przepis_id: number;
  user_email: string;
  ocena_czas: number;
  ocena_latwosc: number;
  ocena_ogolna: number;
  srednia: number;
  created_at?: string;
}

interface Sugestia {
  id: number;
  nazwa: string;
  klient_email: string | null;
  klient_nazwa?: string | null;
  status: string;
  created_at: string;
}

type TabType = "suplementy" | "sport" | "odzywianie" | "przepisy";
type SortOption = "domyslne" | "ocena_desc" | "ocena_asc";

const SYSTEM_ID = 5000;

const KATEGORIE_SUPL = [
  { id: "witaminy", label: "🌱 Witaminy" },
  { id: "suplementy", label: "💊 Suplementy" },
  { id: "wytrzymalosc", label: "⚡ Wytrzymałość" },
  { id: "sila", label: "💥 Siła" },
];

const KATEGORIE_SPORT = [
  { id: "sila", label: "🏋️ Siła i Hipertrofia" },
  { id: "kondycja", label: "🏃 Kondycja i Wytrzymałość" },
  { id: "mobilnosc", label: "🧘 Mobilność i Rozciąganie" },
  { id: "regeneracja", label: "🔋 Regeneracja i Prewencja" },
];

const KATEGORIE_ODZYWIANIE = [
  { id: "dieta", label: "🥗 Zasady i Dieta" },
  { id: "makroskladniki", label: "🥩 Białka / Tłuszcze / Węgle" },
  { id: "nawodnienie", label: "💧 Nawodnienie i Elektrolity" },
  { id: "przepisy", label: "🍳 Porady i Posiłki" },
];

const KATEGORIE_PRZEPISY = [
  { id: "sniadanie", label: "🍳 Śniadanie" },
  { id: "obiad", label: "🍲 Obiad" },
  { id: "kolacja", label: "🌙 Kolacja" },
  { id: "deser", label: "🍰 Deser" },
  { id: "przekaska", label: "🍎 Przekąska" },
  { id: "inne", label: "📌 Inne" },
];

export default function BazaWiedzyPage() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [userImieNazwisko, setUserImieNazwisko] = useState("Klubowicz");
  const [klienciMap, setKlienciMap] = useState<Record<string, string>>({});
  const [klienciIdMap, setKlienciIdMap] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabType>("suplementy");

  // Tablice danych
  const [suplementy, setSuplementy] = useState<Suplement[]>([]);
  const [sportWpisy, setSportWpisy] = useState<ArtykulWiedzy[]>([]);
  const [odzywianieWpisy, setOdzywianieWpisy] = useState<ArtykulWiedzy[]>([]);
  const [przepisy, setPrzepisy] = useState<Przepis[]>([]);
  const [ocenyMap, setOcenyMap] = useState<Record<number, OcenaPrzepisu[]>>({});

  // Pamięć podręczna przeczytanych wpisów
  const [seenKeysSet, setSeenKeysSet] = useState<Set<string>>(new Set());

  // Filtry, wyszukiwarka i sortowanie
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedKategoria, setSelectedKategoria] = useState<string>("wszystkie");
  const [przepisSort, setPrzepisSort] = useState<SortOption>("domyslne");

  // Propozycje klubowiczów
  const [sugestie, setSugestie] = useState<Sugestia[]>([]);
  const [nowaSugestiaNazwa, setNowaSugestiaNazwa] = useState("");
  const [isSendingSugestia, setIsSendingSugestia] = useState(false);
  const [sugestiaSuccess, setSugestiaSuccess] = useState(false);

  // Modale podglądu i edycji
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);

  // Stan oceniania w modalu podglądu
  const [ratingCzas, setRatingCzas] = useState(5);
  const [ratingLatwosc, setRatingLatwosc] = useState(5);
  const [ratingOgolna, setRatingOgolna] = useState(5);
  const [isSavingRating, setIsSavingRating] = useState(false);
  const [ratingSuccess, setRatingSuccess] = useState(false);

  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingExistingRecipeAuthor, setEditingExistingRecipeAuthor] = useState<{
    email?: string;
    nazwa?: string;
  } | null>(null);
  const [originatingSugestiaId, setOriginatingSugestiaId] = useState<number | null>(null);
  const [originatingSugestiaEmail, setOriginatingSugestiaEmail] = useState<string | null>(null);

  const [form, setForm] = useState({
    nazwa: "",
    kategorie: ["witaminy"] as string[],
    kategoriaPojedyncza: "sniadanie",
    opis: "",
    dawkowanie_podstawowe: "",
    dawkowanie_wyzsze: "",
    wskazowki: "",
    grafika_url: "" as string | null,
    skladniki: "",
    kalorie: "" as string | number,
    bialko: "" as string | number,
    tluszcze: "" as string | number,
    weglowodany: "" as string | number,
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const keys = new Set<string>();
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.startsWith("seen_supl_") ||
            k.startsWith("seen_sport_") ||
            k.startsWith("seen_odz_") ||
            k.startsWith("seen_przepis_"))
        ) {
          keys.add(k);
        }
      }
      setSeenKeysSet(keys);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    setSelectedKategoria("wszystkie");
    setSearchQuery("");
  }, [activeTab]);

  const fetchData = async () => {
    setIsLoading(true);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const email = session?.user?.email || "";
      setUserEmail(email);

      const cleanEmail = email.toLowerCase().trim();
      if (cleanEmail === "maciejklaput@gmail.com" || cleanEmail === "maciejklaput@icloud.com") {
        setIsAdmin(true);
      }

      const [
        klienciRes,
        suplRes,
        sportRes,
        odzRes,
        przRes,
        ocenyRes,
        sugRes,
      ] = await Promise.all([
        // PRYWATNOŚĆ: tylko imiona (e-mail innych osób – tylko autorów przepisów, funkcja klienci_autorzy_przepisow)
        pobierzListeKlientow(supabase as any).then(async (lista) => lista
          ? { data: lista }
          : await supabase
              .from("klienci")
              .select('id, "Imię", "Nazwisko", "E-mail"')
              .order("id", { ascending: false })
              .limit(3000)),
        supabase
          .from("suplementy")
          .select("*")
          .order("created_at", { ascending: false, nullsFirst: false })
          .limit(2000),
        supabase
          .from("baza_sport")
          .select("*")
          .order("created_at", { ascending: false, nullsFirst: false })
          .limit(2000),
        supabase
          .from("baza_odzywianie")
          .select("*")
          .order("created_at", { ascending: false, nullsFirst: false })
          .limit(2000),
        supabase
          .from("baza_przepisow")
          .select("*")
          .order("created_at", { ascending: false, nullsFirst: false })
          .limit(2000),
        supabase
          .from("oceny_przepisow")
          .select("*")
          .order("created_at", { ascending: false, nullsFirst: false })
          .limit(5000),
        supabase
          .from("sugestie_suplementow")
          .select("*")
          .eq("status", "oczekujace")
          .order("created_at", { ascending: false })
          .limit(1000),
      ]);

      const newKlienciMap: Record<string, string> = {};
      const newKlienciIdMap: Record<string, number> = {};
      let currentFullName = "";

      if (klienciRes.data && Array.isArray(klienciRes.data)) {
        klienciRes.data.forEach((row: any) => {
          const imie = String(
            row["Imię"] || row["imie"] || row["Imie"] || row["first_name"] || ""
          ).trim();
          const nazwisko = String(
            row["Nazwisko"] || row["nazwisko"] || row["last_name"] || ""
          ).trim();
          const mail = String(
            row["E-mail"] || row["email"] || row["mail"] || row["user_email"] || ""
          ).toLowerCase().trim();
          const idNum = Number(row.id);
          const authUid = String(row["user_id"] || row["auth_id"] || row["uid"] || "").toLowerCase().trim();

          const full = `${imie} ${nazwisko}`.trim();

          if (full) {
            if (mail) {
              newKlienciMap[mail] = full;
            }
            if (!isNaN(idNum)) {
              newKlienciMap[String(idNum)] = full;
              if (mail) newKlienciIdMap[mail] = idNum;
            }
            if (authUid) {
              newKlienciMap[authUid] = full;
            }
            if (mail === cleanEmail) {
              currentFullName = full;
            }
          }
        });
      }

      // podpisy autorów przepisów (imię i nazwisko po e-mailu z przepisu)
      const { data: autorzy } = await supabase.rpc("klienci_autorzy_przepisow");
      if (Array.isArray(autorzy)) {
        autorzy.forEach((a: any) => {
          const full = `${a.imie || ""} ${a.nazwisko || ""}`.trim();
          const mail = String(a.mail || "").toLowerCase().trim();
          if (mail && full && !newKlienciMap[mail]) newKlienciMap[mail] = full;
          if (mail && a.id != null && newKlienciIdMap[mail] === undefined) newKlienciIdMap[mail] = Number(a.id);
        });
      }

      if (!currentFullName && (cleanEmail.includes("maciejklaput") || cleanEmail.includes("maciej"))) {
        currentFullName = "Maciej Kłaput";
        newKlienciMap["maciejklaput@gmail.com"] = "Maciej Kłaput";
        newKlienciMap["maciejklaput@icloud.com"] = "Maciej Kłaput";
      }

      setKlienciMap(newKlienciMap);
      setKlienciIdMap(newKlienciIdMap);
      setUserImieNazwisko(currentFullName || "Klubowicz");

      if (suplRes.data) setSuplementy(suplRes.data);
      if (sportRes.data) setSportWpisy(sportRes.data);
      if (odzRes.data) setOdzywianieWpisy(odzRes.data);

      if (przRes.data) {
        const sortedPrzepisy = przRes.data.sort((a, b) => {
          if (a.do_weryfikacji && !b.do_weryfikacji) return -1;
          if (!a.do_weryfikacji && b.do_weryfikacji) return 1;
          return (a.nazwa || "").localeCompare(b.nazwa || "", "pl");
        });
        setPrzepisy(sortedPrzepisy);
      }

      if (ocenyRes.data && Array.isArray(ocenyRes.data)) {
        const grouped: Record<number, OcenaPrzepisu[]> = {};
        ocenyRes.data.forEach((row: any) => {
          const pId = Number(row.przepis_id);
          if (!grouped[pId]) grouped[pId] = [];
          grouped[pId].push({
            id: row.id,
            przepis_id: pId,
            user_email: row.user_email,
            ocena_czas: Number(row.ocena_czas) || 5,
            ocena_latwosc: Number(row.ocena_latwosc) || 5,
            ocena_ogolna: Number(row.ocena_ogolna) || 5,
            srednia: Number(row.srednia) || 5,
          });
        });
        setOcenyMap(grouped);
      } else {
        loadOcenyFromLocalStorage();
      }

      if (sugRes.data) setSugestie(sugRes.data);
    } catch (err) {
      console.error("Błąd podczas pobierania bazy wiedzy:", err);
      loadOcenyFromLocalStorage();
    } finally {
      setIsLoading(false);
    }
  };

  const loadOcenyFromLocalStorage = () => {
    if (typeof window === "undefined") return;
    try {
      const local = localStorage.getItem("fm_przepisy_oceny");
      if (local) {
        setOcenyMap(JSON.parse(local));
      }
    } catch (err) {}
  };

  const saveOcenyFallback = (updated: Record<number, OcenaPrzepisu[]>) => {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem("fm_przepisy_oceny", JSON.stringify(updated));
    } catch (e) {}
  };

  const calculateRecipeRating = useCallback(
    (przepisId: number) => {
      const list = ocenyMap[przepisId] || [];
      if (list.length === 0) return { avg: 0, count: 0 };
      const sum = list.reduce((acc, curr) => acc + (curr.srednia || 0), 0);
      return {
        avg: Number((sum / list.length).toFixed(1)),
        count: list.length,
      };
    },
    [ocenyMap]
  );

  const getStorageKeyPrefix = (tab: TabType) => {
    if (tab === "suplementy") return "seen_supl_";
    if (tab === "sport") return "seen_sport_";
    if (tab === "odzywianie") return "seen_odz_";
    return "seen_przepis_";
  };

  const isItemUnread = useCallback(
    (item: any, tab: TabType) => {
      const key = `${getStorageKeyPrefix(tab)}${item.id}`;
      return !seenKeysSet.has(key);
    },
    [seenKeysSet]
  );

  const markItemAsSeen = (item: any, tab: TabType) => {
    if (typeof window === "undefined") return;
    const key = `${getStorageKeyPrefix(tab)}${item.id}`;
    try {
      localStorage.setItem(key, "true");
    } catch (e) {}
    setSeenKeysSet((prev) => new Set(prev).add(key));
  };

  const handleMarkAllAsSeenForCurrentTab = (tab: TabType) => {
    if (typeof window === "undefined") return;

    let itemsToMark: any[] = [];
    if (tab === "suplementy") itemsToMark = suplementy;
    else if (tab === "sport") itemsToMark = sportWpisy;
    else if (tab === "odzywianie") itemsToMark = odzywianieWpisy;
    else if (tab === "przepisy") itemsToMark = przepisy;

    const nextSet = new Set(seenKeysSet);
    itemsToMark.forEach((item) => {
      const key = `${getStorageKeyPrefix(tab)}${item.id}`;
      try {
        localStorage.setItem(key, "true");
      } catch (e) {}
      nextSet.add(key);
    });

    setSeenKeysSet(nextSet);
  };

  const hasUnreadSuplementy = useMemo(() => {
    const unreadItems = suplementy.some((item) => isItemUnread(item, "suplementy"));
    const unreadSugestie = isAdmin && sugestie.length > 0;
    return unreadItems || unreadSugestie;
  }, [suplementy, sugestie, isAdmin, isItemUnread]);

  const hasUnreadSport = useMemo(() => {
    return sportWpisy.some((item) => isItemUnread(item, "sport"));
  }, [sportWpisy, isItemUnread]);

  const hasUnreadOdzywianie = useMemo(() => {
    return odzywianieWpisy.some((item) => isItemUnread(item, "odzywianie"));
  }, [odzywianieWpisy, isItemUnread]);

  const hasUnreadPrzepisy = useMemo(() => {
    return przepisy.some((item) => isItemUnread(item, "przepisy"));
  }, [przepisy, isItemUnread]);

  const hasAnyUnreadOverall = useMemo(() => {
    return hasUnreadSuplementy || hasUnreadSport || hasUnreadOdzywianie || hasUnreadPrzepisy;
  }, [hasUnreadSuplementy, hasUnreadSport, hasUnreadOdzywianie, hasUnreadPrzepisy]);

  const isCurrentTabHavingUnread = useMemo(() => {
    if (activeTab === "suplementy") return hasUnreadSuplementy;
    if (activeTab === "sport") return hasUnreadSport;
    if (activeTab === "odzywianie") return hasUnreadOdzywianie;
    return hasUnreadPrzepisy;
  }, [activeTab, hasUnreadSuplementy, hasUnreadSport, hasUnreadOdzywianie, hasUnreadPrzepisy]);

  const getAutorDisplay = useCallback(
    (item: Przepis) => {
      const emailKey = (item.autor_email || "").toLowerCase().trim();
      if (emailKey && klienciMap[emailKey]) {
        return klienciMap[emailKey];
      }
      if (emailKey.includes("maciejklaput")) {
        return "Maciej Kłaput";
      }
      if (item.autor_nazwa && !item.autor_nazwa.includes("@") && item.autor_nazwa !== "Klubowicz") {
        return item.autor_nazwa;
      }
      return "Klubowicz";
    },
    [klienciMap]
  );

  const getKlientDisplayFromSugestia = useCallback(
    (sug: Sugestia) => {
      if (sug.klient_nazwa && sug.klient_nazwa !== "Klubowicz" && !sug.klient_nazwa.includes("@")) {
        return sug.klient_nazwa;
      }

      const emailVal = sug.klient_email;
      if (!emailVal) return "Klubowicz";

      const clean = emailVal.toLowerCase().trim();
      if (klienciMap[clean]) {
        return klienciMap[clean];
      }

      if (clean.includes("maciejklaput")) {
        return "Maciej Kłaput";
      }

      if (!clean.includes("@") && clean !== "klubowicz") {
        return emailVal;
      }

      if (clean.includes("@")) {
        const usernamePart = clean.split("@")[0];
        const formatted = usernamePart
          .replace(/[._-]+/g, " ")
          .trim()
          .split(" ")
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" ");
        if (formatted.length > 2) return formatted;
      }

      return "Klubowicz";
    },
    [klienciMap]
  );

  const parseCategories = useCallback((kategoria: string | string[] | undefined | null): string[] => {
    if (!kategoria) return [];
    if (Array.isArray(kategoria)) return kategoria;
    if (typeof kategoria === "string") {
      try {
        if (kategoria.startsWith("[")) {
          const parsed = JSON.parse(kategoria);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch (e) {}
      return kategoria
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
    }
    return [];
  }, []);

  const currentCategoryList = useMemo(() => {
    if (activeTab === "suplementy") return KATEGORIE_SUPL;
    if (activeTab === "sport") return KATEGORIE_SPORT;
    if (activeTab === "odzywianie") return KATEGORIE_ODZYWIANIE;
    return KATEGORIE_PRZEPISY;
  }, [activeTab]);

  const currentFilteredList = useMemo(() => {
    let sourceList: any[] = [];
    if (activeTab === "suplementy") sourceList = suplementy;
    else if (activeTab === "sport") sourceList = sportWpisy;
    else if (activeTab === "odzywianie") sourceList = odzywianieWpisy;
    else sourceList = przepisy;

    const cleanQuery = searchQuery.toLowerCase().trim();

    return sourceList
      .filter((item) => {
        if (activeTab === "przepisy") {
          const matchesQuery = !cleanQuery || (item.nazwa && item.nazwa.toLowerCase().includes(cleanQuery));
          const matchesKat = selectedKategoria === "wszystkie" || item.kategoria === selectedKategoria;
          return matchesQuery && matchesKat;
        } else {
          const itemCats = parseCategories(item.kategoria);
          const matchesQuery = !cleanQuery || (item.nazwa && item.nazwa.toLowerCase().includes(cleanQuery));
          const matchesKat = selectedKategoria === "wszystkie" || itemCats.includes(selectedKategoria);
          return matchesQuery && matchesKat;
        }
      })
      .sort((a, b) => {
        if (activeTab === "przepisy") {
          if (a.do_weryfikacji && !b.do_weryfikacji) return -1;
          if (!a.do_weryfikacji && b.do_weryfikacji) return 1;

          if (przepisSort === "ocena_desc") {
            const rA = calculateRecipeRating(a.id).avg;
            const rB = calculateRecipeRating(b.id).avg;
            if (rB !== rA) return rB - rA;
          } else if (przepisSort === "ocena_asc") {
            const rA = calculateRecipeRating(a.id).avg;
            const rB = calculateRecipeRating(b.id).avg;
            if (rA !== rB) return rA - rB;
          }
        }
        return (a.nazwa || "").localeCompare(b.nazwa || "", "pl");
      });
  }, [activeTab, suplementy, sportWpisy, odzywianieWpisy, przepisy, searchQuery, selectedKategoria, przepisSort, calculateRecipeRating, parseCategories]);

  const notifyKlubowiczOnChatAndPush = async (targetEmail: string, supplementName: string) => {
    try {
      const cleanEmail = targetEmail.toLowerCase().trim();
      const recipientName = klienciMap[cleanEmail] || "Klubowicz";
      const recipientId = klienciIdMap[cleanEmail] || null;

      const trescWiadomosci = `Cześć ${recipientName}! Z przyjemnością informujemy, że Twój proponowany suplement "${supplementName}" został zweryfikowany przez Trenera i dodany do Bazy Wiedzy! 💊 Możesz go teraz sprawdzić w zakładce Baza Wiedzy.`;

      if (recipientId) {
        await supabase.from("czat_wiadomosci").insert([
          {
            nadawca_id: SYSTEM_ID,
            nadawca_nazwa: "Maciej Kłaput (Admin)",
            nadawca_avatar: null,
            odbiorca_id: recipientId,
            grupa_id: null,
            tresc: trescWiadomosci,
            przeczytana: false,
            przeczytana_at: null,
            przypinana: false,
            reakcje: {},
          },
        ]);
      }

      await supabase.from("powiadomienia").insert([
        {
          odbiorca_email: cleanEmail,
          odbiorca: recipientName,
          tytul: "Baza Wiedzy Uzupełniona! 📚",
          tresc: `Twój suplement "${supplementName}" został dodany do Bazy Wiedzy!`,
          przeczytane: false,
          typ: "suplement_dodany",
          link: "/baza-wiedzy",
        },
      ]);

      const pushPayload = {
        targetEmail: cleanEmail,
        email: cleanEmail,
        targetName: recipientName,
        payload: {
          title: "Baza Wiedzy Uzupełniona! 📚",
          body: `Twój suplement "${supplementName}" został dodany do Bazy Wiedzy!`,
          url: "/baza-wiedzy",
          typ: "suplement_dodany",
          odbiorca: recipientName,
        },
      };

      await authFetch("/api/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pushPayload),
      }).catch(() => {});
    } catch (e) {
      console.error("Błąd wysyłania powiadomienia na czacie:", e);
    }
  };

  const notifyKlubowiczJuzWBazie = async (targetEmail: string, supplementName: string) => {
    try {
      const cleanEmail = targetEmail.toLowerCase().trim();
      const recipientName = klienciMap[cleanEmail] || "Klubowicz";
      const recipientId = klienciIdMap[cleanEmail] || null;

      const trescWiadomosci = `Cześć ${recipientName}! Dziękujemy za przesłanie propozycji. Suplement "${supplementName}" znajduje się już w naszej Bazie Wiedzy! 💊 Możesz w każdej chwili sprawdzić jego opis, dawkowanie oraz wskazówki w zakładce Baza Wiedzy.`;

      if (recipientId) {
        await supabase.from("czat_wiadomosci").insert([
          {
            nadawca_id: SYSTEM_ID,
            nadawca_nazwa: "Maciej Kłaput (Admin)",
            nadawca_avatar: null,
            odbiorca_id: recipientId,
            grupa_id: null,
            tresc: trescWiadomosci,
            przeczytana: false,
            przeczytana_at: null,
            przypinana: false,
            reakcje: {},
          },
        ]);
      }

      await supabase.from("powiadomienia").insert([
        {
          odbiorca_email: cleanEmail,
          odbiorca: recipientName,
          tytul: "Suplement jest już w bazie! 📚",
          tresc: `Proponowany suplement "${supplementName}" znajduje się już w Bazie Wiedzy.`,
          przeczytane: false,
          typ: "suplement_istnieje",
          link: "/baza-wiedzy",
        },
      ]);

      const pushPayload = {
        targetEmail: cleanEmail,
        email: cleanEmail,
        targetName: recipientName,
        payload: {
          title: "Suplement jest już w bazie! 📚",
          body: `Proponowany suplement "${supplementName}" znajduje się już w Bazie Wiedzy.`,
          url: "/baza-wiedzy",
          typ: "suplement_istnieje",
          odbiorca: recipientName,
        },
      };

      await authFetch("/api/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pushPayload),
      }).catch(() => {});
    } catch (e) {
      console.error("Błąd wysyłania powiadomienia o istniejącym suplemencie:", e);
    }
  };

  const handleWyslijSugestie = async (e: React.FormEvent) => {
    e.preventDefault();
    const nazwaWpisu = nowaSugestiaNazwa.trim();
    if (!nazwaWpisu) return;

    setIsSendingSugestia(true);
    const zglaszajacyEmail = userEmail || "anonim@klubowicz.pl";

    try {
      const { error } = await supabase.from("sugestie_suplementow").insert([
        {
          nazwa: nazwaWpisu,
          klient_email: zglaszajacyEmail,
          status: "oczekujace",
        },
      ]);

      if (!error) {
        setNowaSugestiaNazwa("");
        setSugestiaSuccess(true);
        setTimeout(() => setSugestiaSuccess(false), 5000);
        fetchData();
      } else {
        alert("Błąd podczas wysyłania: " + error.message);
      }
    } catch (err: any) {
      console.error("Błąd ogólny zgłaszania propozycji:", err);
    } finally {
      setIsSendingSugestia(false);
    }
  };

  const handleUsunSugestie = async (id: number) => {
    if (!window.confirm("Czy na pewno chcesz usunąć tę propozycję?")) return;
    await supabase.from("sugestie_suplementow").delete().eq("id", id);
    setSugestie((prev) => prev.filter((s) => s.id !== id));
  };

  const handleJuzWBazie = async (sugestia: Sugestia) => {
    const zglaszajacy = getKlientDisplayFromSugestia(sugestia);
    const potwierdzenie = window.confirm(
      `Czy na pewno chcesz oznaczyć suplement "${sugestia.nazwa}" jako już obecny w bazie?\n\nKlubowicz (${zglaszajacy}) otrzyma wiadomość systemową na czacie, a propozycja zostanie usunięta z listy oczekujących.`
    );
    if (!potwierdzenie) return;

    try {
      const { error } = await supabase
        .from("sugestie_suplementow")
        .update({ status: "juz_w_bazie" })
        .eq("id", sugestia.id);

      if (error) {
        alert("Błąd podczas aktualizacji: " + error.message);
        return;
      }

      setSugestie((prev) => prev.filter((s) => s.id !== sugestia.id));

      if (sugestia.klient_email) {
        await notifyKlubowiczJuzWBazie(sugestia.klient_email, sugestia.nazwa);
      }
    } catch (err: any) {
      console.error("Błąd podczas oznaczania jako już w bazie:", err);
      alert("Wystąpił błąd: " + err.message);
    }
  };

  const handleQuickAddFromSugestia = (sugestia: Sugestia) => {
    setEditingId(null);
    setEditingExistingRecipeAuthor(null);
    setOriginatingSugestiaId(sugestia.id);
    setOriginatingSugestiaEmail(sugestia.klient_email || null);
    setForm({
      nazwa: sugestia.nazwa,
      kategorie: ["suplementy"],
      kategoriaPojedyncza: "sniadanie",
      opis: "",
      dawkowanie_podstawowe: "",
      dawkowanie_wyzsze: "",
      wskazowki: "",
      grafika_url: null,
      skladniki: "",
      kalorie: "",
      bialko: "",
      tluszcze: "",
      weglowodany: "",
    });
    setIsAdminModalOpen(true);
  };

  const handleOpenAdd = () => {
    setEditingId(null);
    setEditingExistingRecipeAuthor(null);
    setOriginatingSugestiaId(null);
    setOriginatingSugestiaEmail(null);
    const domyslnaKategoria = currentCategoryList[0]?.id || "sniadanie";
    setForm({
      nazwa: "",
      kategorie: [domyslnaKategoria],
      kategoriaPojedyncza: domyslnaKategoria,
      opis: "",
      dawkowanie_podstawowe: "",
      dawkowanie_wyzsze: "",
      wskazowki: "",
      grafika_url: null,
      skladniki: "",
      kalorie: "",
      bialko: "",
      tluszcze: "",
      weglowodany: "",
    });
    setIsAdminModalOpen(true);
  };

  const handleOpenEdit = (item: any, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activeTab === "przepisy" && item.autor_email && item.autor_email !== userEmail && !isAdmin) {
      alert("Możesz edytować tylko przepisy dodane przez siebie!");
      return;
    }

    setEditingId(item.id);
    if (activeTab === "przepisy") {
      setEditingExistingRecipeAuthor({
        email: item.autor_email,
        nazwa: item.autor_nazwa,
      });
    } else {
      setEditingExistingRecipeAuthor(null);
    }

    setOriginatingSugestiaId(null);
    setOriginatingSugestiaEmail(null);
    setForm({
      nazwa: item.nazwa,
      kategorie: parseCategories(item.kategoria),
      kategoriaPojedyncza: item.kategoria || "sniadanie",
      opis: item.opis || "",
      dawkowanie_podstawowe: item.dawkowanie_podstawowe || item.dawkowanie || "",
      dawkowanie_wyzsze: item.dawkowanie_wyzsze || "",
      wskazowki: item.wskazowki || "",
      grafika_url: item.grafika_url || null,
      skladniki: item.skladniki || "",
      kalorie: item.kalorie ?? "",
      bialko: item.bialko ?? "",
      tluszcze: item.tluszcze ?? "",
      weglowodany: item.weglowodany ?? "",
    });
    setIsAdminModalOpen(true);
  };

  const handleToggleCategory = (catId: string) => {
    setForm((prev) => {
      const exists = prev.kategorie.includes(catId);
      if (exists) {
        const updated = prev.kategorie.filter((c) => c !== catId);
        return { ...prev, kategorie: updated.length > 0 ? updated : [catId] };
      } else {
        return { ...prev, kategorie: [...prev.kategorie, catId] };
      }
    });
  };

  const handleDelete = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isAdmin) {
      alert("Tylko administrator może usuwać wpisy z bazy!");
      return;
    }
    if (!window.confirm("Czy na pewno chcesz trwale usunąć ten wpis?")) return;

    let tableName = "suplementy";
    if (activeTab === "sport") tableName = "baza_sport";
    else if (activeTab === "odzywianie") tableName = "baza_odzywianie";
    else if (activeTab === "przepisy") tableName = "baza_przepisow";

    await supabase.from(tableName).delete().eq("id", id);

    if (selectedItem?.id === id) {
      setIsViewModalOpen(false);
      setSelectedItem(null);
    }
    fetchData();
  };

  const handleZaznaczDoUsuniecia = async (id: number) => {
    const { error } = await supabase.from("baza_przepisow").update({ do_usuniecia: true }).eq("id", id);

    if (!error) {
      alert("Przepis został zgłoszony do usunięcia przez administratora.");
      setIsViewModalOpen(false);
      fetchData();
    } else {
      alert("Błąd: " + error.message);
    }
  };

  const handleZglosBlad = async (id: number) => {
    // Zgłoszenie błędu może wysłać każdy zalogowany – przez funkcję w bazie, bo cudzego przepisu nie wolno zmieniać.
    let { error } = await supabase.rpc("zglos_blad_przepisu", { p_id: id });
    if (error?.code === "PGRST202") {
      // funkcji jeszcze nie ma w bazie (chwila między wdrożeniem aplikacji a zmianą w bazie) – dawny sposób
      ({ error } = await supabase.from("baza_przepisow").update({ do_weryfikacji: true }).eq("id", id));
    }

    if (!error) {
      alert("Zgłoszono błąd w przepisie. Otrzymał on status 'Do weryfikacji' i został przeniesiony na górę listy.");
      setIsViewModalOpen(false);
      fetchData();
    } else {
      alert("Błąd: " + error.message);
    }
  };

  const handleZweryfikuj = async (id: number) => {
    const { error } = await supabase
      .from("baza_przepisow")
      .update({ do_weryfikacji: false, do_usuniecia: false })
      .eq("id", id);

    if (!error) {
      alert("Przepis został zweryfikowany i zatwierdzony!");
      setIsViewModalOpen(false);
      fetchData();
    } else {
      alert("Błąd: " + error.message);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          const MAX_WIDTH = 1200;
          const MAX_HEIGHT = 1200;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height *= MAX_WIDTH / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width *= MAX_HEIGHT / height;
              height = MAX_HEIGHT;
            }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx?.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL("image/jpeg", 0.85);

          setForm((prev) => ({ ...prev, grafika_url: compressed }));
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();

    if (activeTab === "przepisy") {
      if (!form.nazwa.trim()) {
        alert("Podaj nazwę przepisu!");
        return;
      }
      const b = Number(form.bialko) || 0;
      const t = Number(form.tluszcze) || 0;
      const w = Number(form.weglowodany) || 0;
      const k = Number(form.kalorie) || 0;

      const wyliczoneKcal = Math.round(b * 4 + t * 9 + w * 4);
      if (Math.abs(wyliczoneKcal - k) > 15) {
        alert(
          `Wpisane kalorie (${k} kcal) nie zgadzają się z wyliczonymi z makroskładników na porcję (${wyliczoneKcal} kcal: białko*4 + tłuszcz*9 + węgle*4). Sprawdź poprawność danych!`
        );
        return;
      }

      const maTekst = form.skladniki.trim().length > 0 && form.opis.trim().length > 0;
      const maZdjecie = Boolean(form.grafika_url);
      if (!maTekst && !maZdjecie) {
        alert("Musisz uzupełnić listę składników i sposób przygotowania LUB dodać zdjęcie przepisu!");
        return;
      }
    }

    let tableName = "suplementy";
    if (activeTab === "sport") tableName = "baza_sport";
    else if (activeTab === "odzywianie") tableName = "baza_odzywianie";
    else if (activeTab === "przepisy") tableName = "baza_przepisow";

    let payload: any = {
      nazwa: form.nazwa,
      kategoria: activeTab === "przepisy" ? form.kategoriaPojedyncza : form.kategorie.join(","),
      opis: form.opis,
      grafika_url: form.grafika_url,
    };

    if (activeTab === "suplementy") {
      payload.dawkowanie_podstawowe = form.dawkowanie_podstawowe;
      payload.dawkowanie_wyzsze = form.dawkowanie_wyzsze;
    } else if (activeTab === "przepisy") {
      payload.skladniki = form.skladniki;
      payload.kalorie = Number(form.kalorie) || 0;
      payload.bialko = Number(form.bialko) || 0;
      payload.tluszcze = Number(form.tluszcze) || 0;
      payload.weglowodany = Number(form.weglowodany) || 0;

      if (!editingId) {
        payload.autor_email = userEmail || "klubowicz@formamarzen.pl";
        payload.autor_nazwa = userImieNazwisko || "Klubowicz";
      } else if (editingExistingRecipeAuthor) {
        payload.autor_email = editingExistingRecipeAuthor.email;
        payload.autor_nazwa = editingExistingRecipeAuthor.nazwa;
      }
    } else {
      payload.wskazowki = form.wskazowki;
    }

    let error = null;
    if (editingId) {
      const res = await supabase.from(tableName).update(payload).eq("id", editingId);
      error = res.error;
    } else {
      const res = await supabase.from(tableName).insert([payload]);
      error = res.error;
    }

    if (error) {
      alert("Błąd zapisu do bazy Supabase: " + error.message);
      return;
    }

    if (originatingSugestiaId && originatingSugestiaEmail) {
      await supabase
        .from("sugestie_suplementow")
        .update({ status: "zaakceptowane" })
        .eq("id", originatingSugestiaId);

      await notifyKlubowiczOnChatAndPush(originatingSugestiaEmail, form.nazwa);

      setOriginatingSugestiaId(null);
      setOriginatingSugestiaEmail(null);
    }

    setEditingExistingRecipeAuthor(null);
    setIsAdminModalOpen(false);
    fetchData();
  };

  const handleSaveRecipeRating = async () => {
    if (!selectedItem || activeTab !== "przepisy") return;
    setIsSavingRating(true);

    const sredniaOsobista = Number(((ratingCzas + ratingLatwosc + ratingOgolna) / 3).toFixed(1));
    const cleanMail = userEmail.toLowerCase().trim() || "klubowicz@formamarzen.pl";

    const payload: OcenaPrzepisu = {
      przepis_id: selectedItem.id,
      user_email: cleanMail,
      ocena_czas: ratingCzas,
      ocena_latwosc: ratingLatwosc,
      ocena_ogolna: ratingOgolna,
      srednia: sredniaOsobista,
    };

    // Każda osoba ma jedną własną ocenę przepisu (może ją zmienić); średnia liczy się ze wszystkich ocen.
    let bladZapisu: string | null = null;
    try {
      const { error } = await supabase.from("oceny_przepisow").upsert(payload, { onConflict: "przepis_id,user_email" });
      if (error) bladZapisu = error.message;
    } catch (e) {
      bladZapisu = e instanceof Error ? e.message : "brak połączenia";
    }
    if (bladZapisu) {
      setIsSavingRating(false);
      alert("Nie udało się zapisać oceny: " + bladZapisu);
      return;
    }

    setOcenyMap((prev) => {
      const pId = selectedItem.id;
      const currentList = prev[pId] ? [...prev[pId]] : [];
      const idx = currentList.findIndex((o) => o.user_email === cleanMail);
      if (idx >= 0) {
        currentList[idx] = payload;
      } else {
        currentList.push(payload);
      }
      const updated = { ...prev, [pId]: currentList };
      saveOcenyFallback(updated);
      return updated;
    });

    setIsSavingRating(false);
    setRatingSuccess(true);
    setTimeout(() => setRatingSuccess(false), 3500);
  };

  const getKategoriaBadge = useCallback((kategoria: string) => {
    const all = [...KATEGORIE_SUPL, ...KATEGORIE_SPORT, ...KATEGORIE_ODZYWIANIE, ...KATEGORIE_PRZEPISY];
    const found = all.find((k) => k.id === kategoria);
    if (found) {
      return {
        label: found.label.replace(/^[\p{Emoji}\s]+/u, ""),
        icon: found.label.split(" ")[0],
        color: "bg-sky-50 text-sky-900 border-sky-200",
      };
    }
    return { label: kategoria, icon: "📌", color: "bg-slate-50 text-slate-800 border-slate-200" };
  }, []);

  const handleOpenItemModal = (item: any) => {
    markItemAsSeen(item, activeTab);
    setSelectedItem(item);

    if (activeTab === "przepisy") {
      const cleanMail = userEmail.toLowerCase().trim();
      const existing = (ocenyMap[item.id] || []).find((o) => o.user_email === cleanMail);
      if (existing) {
        setRatingCzas(existing.ocena_czas);
        setRatingLatwosc(existing.ocena_latwosc);
        setRatingOgolna(existing.ocena_ogolna);
      } else {
        setRatingCzas(5);
        setRatingLatwosc(5);
        setRatingOgolna(5);
      }
    }

    setIsViewModalOpen(true);
  };

  const renderStarPicker = (val: number, onChange: (n: number) => void) => {
    return (
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => onChange(star)}
            className="text-2xl transition-transform hover:scale-125 focus:outline-none cursor-pointer"
          >
            {star <= val ? "⭐" : "☆"}
          </button>
        ))}
        <span className="ml-2 text-xs font-black text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md">
          {val}/5
        </span>
      </div>
    );
  };

  if (isLoading) {
    return <div className="flex justify-center items-center h-64 text-sky-900 font-bold">Ładowanie Bazy Wiedzy...</div>;
  }
  return (
    <div className="max-w-6xl mx-auto space-y-8 animate-in fade-in duration-500 pb-16 px-3 sm:px-0 font-sans antialiased">
      {/* NAGŁÓWEK GŁÓWNY */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-sky-200 pb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-black text-sky-950 uppercase tracking-tight flex items-center gap-3">
            <span className="p-2 bg-amber-500 rounded-xl shadow-sm text-slate-900">📚</span>
            <span>Baza Wiedzy</span>
            {hasAnyUnreadOverall && (
              <span className="relative flex h-5 w-5 ml-1">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-5 w-5 bg-rose-600 text-xs font-black text-white items-center justify-center shadow">
                  !
                </span>
              </span>
            )}
          </h1>
          <p className="text-slate-500 text-sm mt-2 font-medium max-w-2xl">
            Kompendium wiedzy treningowej, suplementacji, zdrowego odżywiania oraz przepisów dla klubowiczów.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isCurrentTabHavingUnread && (
            <button
              onClick={() => handleMarkAllAsSeenForCurrentTab(activeTab)}
              className="bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 px-4 py-2.5 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
              title="Oznacz wszystkie nieprzeczytane wpisy w tej zakładce"
            >
              <span>✓</span> Oznacz zakładkę jako przeczytaną
            </button>
          )}

          {(isAdmin || activeTab === "przepisy") && (
            <button
              onClick={handleOpenAdd}
              className="bg-sky-900 hover:bg-sky-950 text-white px-5 py-2.5 rounded-xl text-xs font-black transition-colors shadow-sm flex items-center gap-2 cursor-pointer shrink-0"
            >
              <span>+</span> DODAJ {activeTab === "przepisy" ? "PRZEPIS" : "WPIS"}
            </button>
          )}
        </div>
      </div>

      {/* SYSTEM 4 ZAKŁADEK */}
      <div className="flex items-center gap-2 flex-wrap border-b border-slate-200 pb-4">
        <button
          onClick={() => setActiveTab("suplementy")}
          className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 shrink-0 ${
            activeTab === "suplementy"
              ? "bg-sky-900 text-white shadow-md shadow-sky-900/20"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
          }`}
        >
          <span>💊</span> 
          <span>Suplementy i Witaminy</span>
          {hasUnreadSuplementy && (
            <span className="relative flex h-4 w-4 ml-0.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab("sport")}
          className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 shrink-0 ${
            activeTab === "sport"
              ? "bg-sky-900 text-white shadow-md shadow-sky-900/20"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
          }`}
        >
          <span>🏋️</span> 
          <span>Sport i Trening</span>
          {hasUnreadSport && (
            <span className="relative flex h-4 w-4 ml-0.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab("odzywianie")}
          className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 shrink-0 ${
            activeTab === "odzywianie"
              ? "bg-sky-900 text-white shadow-md shadow-sky-900/20"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
          }`}
        >
          <span>🥗</span> 
          <span>Odżywianie i Dieta</span>
          {hasUnreadOdzywianie && (
            <span className="relative flex h-4 w-4 ml-0.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab("przepisy")}
          className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 shrink-0 ${
            activeTab === "przepisy"
              ? "bg-sky-900 text-white shadow-md shadow-sky-900/20"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
          }`}
        >
          <span>🍳</span> 
          <span>Przepisy</span>
          {hasUnreadPrzepisy && (
            <span className="relative flex h-4 w-4 ml-0.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 text-[10px] font-black text-white items-center justify-center shadow">
                !
              </span>
            </span>
          )}
        </button>
      </div>

      {/* ZAWARTOŚĆ STRONY */}
      <div className="space-y-6">
        {activeTab === "suplementy" && (
          <>
            {/* OFICJALNA KLAUZULA PRAWNO-MEDYCZNA */}
            <div className="bg-amber-50 border-2 border-amber-300/80 rounded-3xl p-5 sm:p-6 shadow-sm flex items-start gap-4">
              <div className="w-10 h-10 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center text-xl shrink-0 shadow-sm mt-0.5">
                ⚠️
              </div>
              <div className="space-y-2 text-xs text-amber-950 leading-relaxed">
                <h4 className="font-black uppercase tracking-wider text-[11px] text-amber-900 flex items-center gap-1.5">
                  Ważna informacja prawno-medyczna
                </h4>
                <p className="font-medium text-slate-700">
                  <strong className="font-bold text-slate-900">Suplement diety jest środkiem spożywczym</strong>, którego celem jest uzupełnienie normalnej diety. Suplement diety nie ma właściwości leczniczych i <strong className="font-bold text-slate-900">nie może być stosowany jako substytut (zamiennik) zróżnicowanej diety</strong>. Zrównoważony sposób żywienia oraz zdrowy tryb życia są podstawą prawidłowego funkcjonowania organizmu.
                </p>
                <p className="font-medium text-slate-700 text-[11px]">
                  Informacje publikowane w Bazie Wiedzy mają charakter <strong className="font-bold text-slate-900">wyłącznie edukacyjny i informacyjny</strong>, nie stanowią porady lekarskiej ani dietetycznej i nie zastępują bezpośredniej konsultacji ze specjalistą. Nie należy przekraczać zalecanej porcji do spożycia w ciągu dnia.
                </p>
              </div>
            </div>

            {/* PANEL DLA ADMINISTRATORA - OCZEKUJĄCE PROPOZYCJE */}
            {isAdmin && sugestie.length > 0 && (
              <div className="bg-sky-950 text-white rounded-3xl p-5 sm:p-6 shadow-md space-y-4 border border-sky-800">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-3 w-3">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-500"></span>
                    </span>
                    <span className="text-xl">🔔</span>
                    <h3 className="font-black text-sm sm:text-base uppercase tracking-wider text-amber-400">
                      Oczekujące propozycje suplementów od Klubowiczów ({sugestie.length})
                    </h3>
                  </div>
                  <span className="text-xs text-slate-300">Zarządzaj zgłoszeniami klubowiczów</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {sugestie.map((sug) => {
                    const zglaszajacy = getKlientDisplayFromSugestia(sug);
                    return (
                      <div
                        key={sug.id}
                        className="bg-slate-900/90 border border-sky-800/80 p-4 rounded-2xl flex flex-col justify-between gap-3 shadow-inner"
                      >
                        <div>
                          <div className="font-black text-amber-400 text-base">{sug.nazwa}</div>
                          <div className="text-[11px] text-slate-400 mt-1">
                            Zgłosił: <span className="text-slate-200 font-bold">{zglaszajacy}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 pt-2 border-t border-sky-900 flex-wrap">
                          <button
                            onClick={() => handleQuickAddFromSugestia(sug)}
                            className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs py-2 px-2.5 rounded-xl transition-all shadow-sm cursor-pointer text-center whitespace-nowrap"
                          >
                            + Dodaj
                          </button>
                          <button
                            onClick={() => handleJuzWBazie(sug)}
                            className="bg-sky-700 hover:bg-sky-600 text-white font-bold text-xs py-2 px-2.5 rounded-xl transition-all shadow-sm cursor-pointer text-center whitespace-nowrap"
                            title="Oznacz, że suplement jest już w bazie i wyślij informację na czacie"
                          >
                            ✓ Już w bazie
                          </button>
                          <button
                            onClick={() => handleUsunSugestie(sug.id)}
                            className="bg-rose-900/50 hover:bg-rose-900 text-rose-300 p-2 rounded-xl text-xs transition-colors cursor-pointer"
                            title="Odrzuć propozycję"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SEKCJA: NIE ZNALAZŁEŚ SUPLEMENTU W BAZIE? */}
            <div className="bg-white border border-sky-100 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4">
              <div className="space-y-1">
                <h3 className="font-black text-sky-950 text-base uppercase tracking-tight flex items-center gap-2">
                  <span>💡</span> NIE ZNALAZŁEŚ SUPLEMENTU W BAZIE?
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  Wpisz nazwę witaminy, minerału lub suplementu, o którym chciałbyś dowiedzieć się więcej. Sprawdzimy go i uzupełnimy opis w bazie wiedzy!
                </p>
              </div>

              <form onSubmit={handleWyslijSugestie} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <input
                  type="text"
                  required
                  placeholder="np. Cytrulina, Kurkumina z Piperyną, Cynk..."
                  value={nowaSugestiaNazwa}
                  onChange={(e) => setNowaSugestiaNazwa(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-2xl px-5 py-3.5 text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-600 flex-1 transition-colors"
                />
                <button
                  type="submit"
                  disabled={isSendingSugestia}
                  className="bg-sky-950 hover:bg-sky-900 text-white text-xs font-black uppercase tracking-wider px-7 py-3.5 rounded-2xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <span>🚀</span> {isSendingSugestia ? "WYSYŁANIE..." : "WYŚLIJ PROPOZYCJĘ"}
                </button>
              </form>
            </div>

            {sugestiaSuccess && (
              <div className="p-3.5 bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-bold rounded-2xl text-center animate-in fade-in">
                ✅ Dziękujemy! Twoja propozycja została przesłana. Otrzymasz powiadomienie na czacie, gdy pojawi się w Bazie Wiedzy.
              </div>
            )}
          </>
        )}

        {/* WYSZUKIWARKA, LICZNIK POZYCJI I KATEGORIE */}
        <div className="bg-white p-4 sm:p-5 rounded-3xl border border-sky-100 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row gap-4 justify-between items-center">
            <div className="flex items-center gap-3 w-full md:w-auto">
              <div className="relative flex-1 md:w-80">
                <input
                  type="text"
                  placeholder={
                    activeTab === "suplementy"
                      ? "Szukaj suplementu po nazwie..."
                      : activeTab === "sport"
                      ? "Szukaj ćwiczenia..."
                      : activeTab === "odzywianie"
                      ? "Szukaj artykułu..."
                      : "Szukaj przepisu po nazwie..."
                  }
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500 transition-colors"
                />
                <span className="absolute left-3.5 top-2.5 text-slate-400">🔍</span>
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* LICZNIK DOSTĘPNYCH POZYCJI */}
              <span className="px-3 py-2 bg-sky-50 text-sky-900 border border-sky-200/80 rounded-xl text-xs font-black shrink-0 whitespace-nowrap shadow-xs">
                {currentFilteredList.length}{" "}
                {currentFilteredList.length === 1
                  ? "pozycja"
                  : [2, 3, 4].includes(currentFilteredList.length % 10) &&
                    ![12, 13, 14].includes(currentFilteredList.length % 100)
                  ? "pozycje"
                  : "pozycji"}
              </span>
            </div>

            {/* SELEKTOR SORTOWANIA DLA PRZEPISÓW */}
            {activeTab === "przepisy" && (
              <div className="flex items-center gap-2 w-full md:w-auto justify-end">
                <span className="text-[11px] font-black uppercase text-slate-400">SORTUJ:</span>
                <select
                  value={przepisSort}
                  onChange={(e) => setPrzepisSort(e.target.value as SortOption)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-sky-500 cursor-pointer"
                >
                  <option value="domyslne">Domyślnie (Nazwa)</option>
                  <option value="ocena_desc">⭐ Najwyższa ocena</option>
                  <option value="ocena_asc">⭐ Najniższa ocena</option>
                </select>
              </div>
            )}

            <div className="flex items-center gap-1.5 flex-wrap justify-center w-full md:w-auto">
              <span className="text-[11px] font-black uppercase text-slate-400 mr-1 hidden sm:inline">KATEGORIA:</span>
              <button
                onClick={() => setSelectedKategoria("wszystkie")}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  selectedKategoria === "wszystkie"
                    ? "bg-amber-500 text-slate-950 font-black shadow-sm"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                Wszystkie
              </button>
              {currentCategoryList.map((kat) => (
                <button
                  key={kat.id}
                  onClick={() => setSelectedKategoria(kat.id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    selectedKategoria === kat.id
                      ? "bg-amber-500 text-slate-950 font-black shadow-sm"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {kat.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* TABELA DANYCH */}
        {currentFilteredList.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-3xl border border-sky-100 border-dashed">
            <div className="text-5xl mb-4">
              {activeTab === "suplementy" ? "🧪" : activeTab === "sport" ? "🏋️" : "🥗"}
            </div>
            <h3 className="text-lg font-black text-sky-950 mb-1">Brak wyników</h3>
            <p className="text-slate-500 text-sm">Nie znaleziono pozycji spełniających podane kryteria.</p>
          </div>
        ) : (
          <div className="bg-white rounded-3xl border border-sky-100 shadow-sm overflow-hidden">
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left border-collapse min-w-[650px]">
                <thead>
                  <tr className="bg-sky-50/60 border-b border-sky-100 text-[11px] font-black uppercase tracking-wider text-sky-900">
                    <th className="py-4 px-6">{activeTab === "przepisy" ? "NAZWA PRZEPISU" : "NAZWA / TYTUŁ"}</th>
                    <th className="py-4 px-6 hidden sm:table-cell">KATEGORIA</th>
                    <th className="py-4 px-6 hidden md:table-cell">
                      {activeTab === "suplementy"
                        ? "DAWKOWANIE"
                        : activeTab === "przepisy"
                        ? "MAKRO NA PORCJĘ (B / T / W / KCAL)"
                        : "KLUCZOWE WSKAZÓWKI"}
                    </th>
                    <th className="py-4 px-6 text-right">AKCJA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {currentFilteredList.map((item) => {
                    const itemCats = parseCategories(item.kategoria);
                    const podstawowe = item.dawkowanie_podstawowe || item.dawkowanie || "";
                    const wyzsze = item.dawkowanie_wyzsze || "";
                    const autorWyswietlany = activeTab === "przepisy" ? getAutorDisplay(item) : "";
                    const isUnread = isItemUnread(item, activeTab);
                    const ratingData = activeTab === "przepisy" ? calculateRecipeRating(item.id) : null;

                    return (
                      <tr
                        key={item.id}
                        onClick={() => handleOpenItemModal(item)}
                        className={`hover:bg-sky-50/40 transition-colors cursor-pointer group ${
                          item.do_weryfikacji ? "bg-amber-50/60" : ""
                        }`}
                      >
                        <td className="py-4 px-6">
                          <div className="flex items-center gap-4">
                            {activeTab !== "przepisy" && (
                              <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 shrink-0 overflow-hidden flex items-center justify-center">
                                {item.grafika_url ? (
                                  <img
                                    src={item.grafika_url}
                                    alt={item.nazwa}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span className="text-xl opacity-60">
                                    {activeTab === "suplementy" ? "💊" : activeTab === "sport" ? "🏋️" : "🥗"}
                                  </span>
                                )}
                              </div>
                            )}
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <div className="font-black text-sky-950 text-base group-hover:text-sky-700 transition-colors">
                                  {item.nazwa}
                                </div>

                                {ratingData && ratingData.count > 0 && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-black shadow-2xs">
                                    <span>⭐</span>
                                    <span>{ratingData.avg}</span>
                                    <span className="text-[10px] text-amber-700 font-semibold">({ratingData.count})</span>
                                  </span>
                                )}

                                {isUnread && (
                                  <span className="relative flex h-3.5 w-3.5">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-rose-600 text-[9px] font-black text-white items-center justify-center shadow">
                                      !
                                    </span>
                                  </span>
                                )}
                                {item.do_weryfikacji && (
                                  <span className="bg-amber-500 text-slate-950 font-black text-[10px] px-2 py-0.5 rounded-md uppercase tracking-wider animate-pulse">
                                    ⚠️ Do weryfikacji
                                  </span>
                                )}
                                {item.do_usuniecia && (
                                  <span className="bg-rose-500 text-white font-black text-[10px] px-2 py-0.5 rounded-md uppercase tracking-wider">
                                    🗑️ Do usunięcia
                                  </span>
                                )}
                              </div>
                              {activeTab === "przepisy" && (
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  Dodane przez: <span className="font-bold text-slate-600">{autorWyswietlany}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-4 px-6 hidden sm:table-cell">
                          {activeTab === "przepisy" ? (
                            <span className="inline-flex items-center gap-1 text-xs font-black px-2.5 py-1 rounded-xl border bg-sky-50 text-sky-900 border-sky-200">
                              {getKategoriaBadge(item.kategoria).label}
                            </span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-w-xs">
                              {itemCats.map((catKey) => {
                                const badge = getKategoriaBadge(catKey);
                                return (
                                  <span
                                    key={catKey}
                                    className={`inline-flex items-center gap-1 text-xs font-black px-2.5 py-1 rounded-xl border ${badge.color}`}
                                  >
                                    <span>{badge.icon}</span> {badge.label}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </td>

                        <td className="py-4 px-6 hidden md:table-cell">
                          {activeTab === "suplementy" ? (
                            <div className="space-y-1 text-xs">
                              <div className="text-slate-800">
                                <span className="font-bold text-slate-900">Podstawowe:</span> {podstawowe || "—"}
                              </div>
                              {wyzsze && (
                                <div className="text-amber-800 flex items-center gap-1 font-medium">
                                  <span>⚡</span>
                                  <span className="font-bold text-amber-900">Wyższe:</span> {wyzsze}
                                </div>
                              )}
                            </div>
                          ) : activeTab === "przepisy" ? (
                            <div className="text-xs font-bold text-slate-700">
                              <span className="text-sky-900">B: {item.bialko || 0}g</span> |{" "}
                              <span className="text-amber-700">T: {item.tluszcze || 0}g</span> |{" "}
                              <span className="text-emerald-700">W: {item.weglowodany || 0}g</span> |{" "}
                              <span className="text-slate-900 font-black">{item.kalorie || 0} kcal</span>
                            </div>
                          ) : (
                            <div className="text-xs font-medium text-slate-600 line-clamp-2 max-w-xs">
                              {item.wskazowki || "—"}
                            </div>
                          )}
                        </td>

                        <td className="py-4 px-6 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {(isAdmin || (activeTab === "przepisy" && item.autor_email === userEmail)) && (
                              <button
                                onClick={(e) => handleOpenEdit(item, e)}
                                className="w-8 h-8 flex items-center justify-center bg-sky-100 text-sky-800 rounded-lg hover:bg-sky-200 transition-colors cursor-pointer text-xs"
                                title="Edytuj"
                              >
                                ✏️
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                onClick={(e) => handleDelete(item.id, e)}
                                className="w-8 h-8 flex items-center justify-center bg-rose-100 text-rose-800 rounded-lg hover:bg-rose-200 transition-colors cursor-pointer text-xs"
                                title="Usuń"
                              >
                                🗑️
                              </button>
                            )}
                            <div className="w-8 h-8 rounded-full bg-sky-50 text-sky-700 flex items-center justify-center group-hover:bg-amber-500 group-hover:text-slate-900 transition-colors">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" />
                              </svg>
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* MODAL PODGLĄDU - STYL INFOGRAFIKI */}
      {isViewModalOpen && selectedItem && (
        <div className="fixed inset-0 bg-slate-950/80 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-md overflow-y-auto">
          <div className="bg-white rounded-[2rem] max-w-3xl w-full shadow-2xl relative overflow-hidden animate-in zoom-in-95 duration-200 my-auto max-h-[92vh] flex flex-col border border-slate-100">
            <button
              onClick={() => setIsViewModalOpen(false)}
              className="absolute top-4 right-4 z-30 bg-white/90 hover:bg-white text-slate-800 w-9 h-9 rounded-full flex items-center justify-center transition-all shadow-md cursor-pointer font-black text-base border border-slate-200 hover:scale-105"
            >
              ✕
            </button>

            <div className="overflow-y-auto space-y-6 flex-1 pb-8">
              {/* DUŻY BANER / INFOGRAFIKA */}
              {selectedItem.grafika_url && (
                <div
                  onClick={() => setZoomedImage(selectedItem.grafika_url)}
                  className="w-full bg-slate-900 relative flex justify-center items-center overflow-hidden cursor-zoom-in group"
                  style={{ maxHeight: "48vh", minHeight: "220px" }}
                  title="Kliknij, aby powiększyć zdjęcie"
                >
                  <img
                    src={selectedItem.grafika_url}
                    alt={selectedItem.nazwa}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-contain max-h-[48vh] group-hover:scale-[1.02] transition-transform duration-300"
                  />
                  <div className="absolute bottom-3 right-3 bg-slate-950/70 text-white text-[11px] font-bold px-3 py-1.5 rounded-xl backdrop-blur-sm flex items-center gap-1.5 opacity-90 group-hover:opacity-100 transition-opacity">
                    <span>🔍</span> Kliknij, aby powiększyć
                  </div>
                </div>
              )}

              {/* NAGŁÓWEK KARTY: KATEGORIE, TYTUŁ I AKCENT */}
              <div className="px-6 sm:px-10 text-center pt-2 space-y-3">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {selectedItem.do_weryfikacji && (
                    <span className="bg-amber-500 text-slate-950 font-black text-xs px-3 py-1 rounded-lg uppercase tracking-wider animate-pulse">
                      ⚠️ Wymaga weryfikacji
                    </span>
                  )}
                  {selectedItem.do_usuniecia && (
                    <span className="bg-rose-500 text-white font-black text-xs px-3 py-1 rounded-lg uppercase tracking-wider">
                      🗑️ Zgłoszono do usunięcia
                    </span>
                  )}
                  {parseCategories(selectedItem.kategoria).map((catKey) => {
                    const badge = getKategoriaBadge(catKey);
                    return (
                      <span
                        key={catKey}
                        className="inline-flex items-center gap-1 text-xs font-black px-3.5 py-1 rounded-full border bg-sky-50 text-sky-900 border-sky-200/80 shadow-xs"
                      >
                        <span>{badge.icon}</span> {badge.label}
                      </span>
                    );
                  })}
                </div>

                <h2 className="text-2xl sm:text-4xl font-black text-sky-950 leading-tight uppercase tracking-tight">
                  {selectedItem.nazwa}
                </h2>

                {activeTab === "przepisy" && (
                  <div className="flex flex-col items-center gap-1">
                    <div className="text-xs text-slate-500 font-medium">
                      Dodane przez: <span className="font-bold text-slate-800">{getAutorDisplay(selectedItem)}</span>
                    </div>
                    {(() => {
                      const r = calculateRecipeRating(selectedItem.id);
                      return r.count > 0 ? (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-50 text-amber-950 border border-amber-200 rounded-full font-black text-xs">
                          <span>⭐ Średnia ocena:</span>
                          <span className="text-sm">{r.avg} / 5</span>
                          <span className="text-slate-500 font-normal">({r.count} opinii)</span>
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400">Ten przepis nie ma jeszcze ocen – bądź pierwszy!</div>
                      );
                    })()}
                  </div>
                )}

                <div className="w-14 h-1.5 bg-amber-500 mx-auto rounded-full mt-2"></div>
              </div>

              {/* KARTY DAWKOWANIA */}
              {activeTab === "suplementy" && (
                <div className="px-6 sm:px-10 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-2xl p-4 sm:p-5 flex items-start gap-4 shadow-sm">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-800 flex items-center justify-center text-xl shrink-0">
                      🌱
                    </div>
                    <div>
                      <div className="text-[11px] font-black uppercase tracking-wider text-emerald-900">
                        1. Dawkowanie Podstawowe
                      </div>
                      <div className="text-sm sm:text-base font-black text-slate-900 mt-0.5 whitespace-pre-line">
                        {selectedItem.dawkowanie_podstawowe || selectedItem.dawkowanie || "Brak zdefiniowanego dawkowania"}
                      </div>
                    </div>
                  </div>

                  <div className="bg-amber-50/60 border border-amber-200/80 rounded-2xl p-4 sm:p-5 flex items-start gap-4 shadow-sm">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center text-xl shrink-0">
                      ⚡
                    </div>
                    <div>
                      <div className="text-[11px] font-black uppercase tracking-wider text-amber-900">
                        2. Dawkowanie Wyższe
                      </div>
                      <div className="text-sm sm:text-base font-black text-slate-900 mt-0.5 whitespace-pre-line">
                        {selectedItem.dawkowanie_wyzsze || "Wg indywidualnych potrzeb / brak wyższego dawkowania"}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* PRZEPISY - MAKRO I SKŁADNIKI */}
              {activeTab === "przepisy" && (
                <div className="px-6 sm:px-10 space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-sky-50 border border-sky-200 p-4 rounded-2xl text-center">
                      <div className="text-[11px] font-black uppercase text-sky-900">Białko / porcja</div>
                      <div className="text-lg font-black text-sky-950 mt-1">{selectedItem.bialko || 0}g</div>
                    </div>
                    <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl text-center">
                      <div className="text-[11px] font-black uppercase text-amber-900">Tłuszcze / porcja</div>
                      <div className="text-lg font-black text-sky-950 mt-1">{selectedItem.tluszcze || 0}g</div>
                    </div>
                    <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl text-center">
                      <div className="text-[11px] font-black uppercase text-emerald-900">Węgle / porcja</div>
                      <div className="text-lg font-black text-sky-950 mt-1">{selectedItem.weglowodany || 0}g</div>
                    </div>
                    <div className="bg-indigo-50 border border-indigo-200 p-4 rounded-2xl text-center">
                      <div className="text-[11px] font-black uppercase text-indigo-900">Kalorie / porcja</div>
                      <div className="text-lg font-black text-sky-950 mt-1">{selectedItem.kalorie || 0} kcal</div>
                    </div>
                  </div>

                  {selectedItem.skladniki && (
                    <div className="bg-slate-50 p-6 rounded-3xl border border-slate-200">
                      <h3 className="font-black text-xs text-slate-500 uppercase tracking-widest mb-3 flex items-center gap-2">
                        <span>🛒</span> Składniki
                      </h3>
                      <div className="text-slate-800 text-sm leading-relaxed whitespace-pre-wrap font-medium">
                        {selectedItem.skladniki}
                      </div>
                    </div>
                  )}

                  {/* SEKCJA OCENIANIA PRZEPISU (1-5 GWIAZDEK) */}
                  <div className="bg-gradient-to-br from-amber-50/70 to-sky-50/70 p-5 sm:p-6 rounded-3xl border border-amber-200/80 space-y-4">
                    <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2 border-b border-amber-200/60 pb-3">
                      <div>
                        <h4 className="font-black text-sm uppercase text-slate-900 flex items-center gap-2">
                          <span>⭐</span> Oceń ten przepis
                        </h4>
                        <p className="text-[11px] text-slate-600 font-medium">
                          Wystaw ocenę w 3 kategoriach – wyliczymy automatycznie średnią notę potrawy.
                        </p>
                      </div>
                      <div className="text-xs font-bold text-sky-900 bg-white/80 px-3 py-1 rounded-xl self-start sm:self-auto border border-sky-100">
                        Twoja średnia: {((ratingCzas + ratingLatwosc + ratingOgolna) / 3).toFixed(1)} / 5
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                      <div className="space-y-1.5 bg-white/90 p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
                        <span className="text-xs font-bold text-slate-700 block">⏱️ Czas przygotowania:</span>
                        {renderStarPicker(ratingCzas, setRatingCzas)}
                      </div>

                      <div className="space-y-1.5 bg-white/90 p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
                        <span className="text-xs font-bold text-slate-700 block">👌 Łatwość wykonania:</span>
                        {renderStarPicker(ratingLatwosc, setRatingLatwosc)}
                      </div>

                      <div className="space-y-1.5 bg-white/90 p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
                        <span className="text-xs font-bold text-slate-700 block">🍽️ Ogólna ocena:</span>
                        {renderStarPicker(ratingOgolna, setRatingOgolna)}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-2">
                      <span className="text-[11px] text-slate-500 font-medium">
                        {ratingSuccess ? "✅ Twoja ocena została zapisana!" : "Możesz w każdej chwili zaktualizować swoją ocenę."}
                      </span>
                      <button
                        type="button"
                        onClick={handleSaveRecipeRating}
                        disabled={isSavingRating}
                        className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs uppercase px-5 py-2.5 rounded-xl shadow-sm transition-all cursor-pointer disabled:opacity-50"
                      >
                        {isSavingRating ? "ZAPISYWANIE..." : "ZAPISZ OCENĘ"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* SPORT / ODŻYWIANIE - WSKAZÓWKI */}
              {(activeTab === "sport" || activeTab === "odzywianie") && selectedItem.wskazowki && (
                <div className="px-6 sm:px-10">
                  <div className="bg-sky-50/70 border border-sky-200 rounded-2xl p-5 flex items-start gap-3.5">
                    <span className="text-xl shrink-0">💡</span>
                    <div>
                      <div className="text-[11px] font-black uppercase tracking-wider text-sky-900">
                        Kluczowe Wskazówki
                      </div>
                      <div className="text-sm font-bold text-slate-800 mt-0.5">{selectedItem.wskazowki}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* TREŚĆ / OPIS */}
              {selectedItem.opis && (
                <div className="px-6 sm:px-10">
                  <div className="bg-slate-50 p-6 sm:p-8 rounded-3xl border border-slate-200">
                    <h3 className="font-black text-xs text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                      <span>📝</span> {activeTab === "przepisy" ? "Sposób przygotowania" : "Szczegółowy Opis i Działanie"}
                    </h3>
                    <div className="text-slate-800 text-sm sm:text-base leading-relaxed whitespace-pre-wrap font-medium">
                      {selectedItem.opis}
                    </div>
                  </div>
                </div>
              )}

              {/* PRZYCISKI AKCJI PRZEPISÓW */}
              {activeTab === "przepisy" && (
                <div className="px-6 sm:px-10 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => handleZglosBlad(selectedItem.id)}
                    className="bg-rose-600 hover:bg-rose-700 text-white font-black text-xs px-5 py-3 rounded-xl transition-all shadow-sm uppercase tracking-wider cursor-pointer flex items-center gap-2"
                  >
                    <span>🚨</span> BŁĄD W PRZEPISIE
                  </button>

                  <div className="flex items-center gap-2 flex-wrap">
                    {isAdmin && selectedItem.do_weryfikacji && (
                      <button
                        type="button"
                        onClick={() => handleZweryfikuj(selectedItem.id)}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-5 py-3 rounded-xl transition-all shadow-sm uppercase tracking-wider cursor-pointer flex items-center gap-2"
                      >
                        <span>✅</span> Zweryfikuj / Zatwierdź
                      </button>
                    )}

                    {selectedItem.autor_email === userEmail && !selectedItem.do_usuniecia && (
                      <button
                        type="button"
                        onClick={() => handleZaznaczDoUsuniecia(selectedItem.id)}
                        className="bg-slate-200 hover:bg-slate-300 text-slate-800 font-black text-xs px-4 py-3 rounded-xl transition-colors cursor-pointer"
                      >
                        🗑️ Zaznacz do usunięcia
                      </button>
                    )}

                    {isAdmin && (
                      <button
                        type="button"
                        onClick={(e) => handleDelete(selectedItem.id, e)}
                        className="bg-rose-100 hover:bg-rose-200 text-rose-800 font-black text-xs px-4 py-3 rounded-xl transition-colors cursor-pointer"
                      >
                        🗑️ Usuń całkowicie
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL POWIĘKSZONEGO ZDJĘCIA */}
      {zoomedImage && (
        <div
          className="fixed inset-0 bg-slate-950/95 z-[60] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md cursor-zoom-out animate-in fade-in duration-200"
          onClick={() => setZoomedImage(null)}
        >
          <button
            onClick={() => setZoomedImage(null)}
            className="absolute top-5 right-5 bg-white/10 hover:bg-white/20 text-white w-11 h-11 rounded-full flex items-center justify-center transition-colors font-black text-xl cursor-pointer"
          >
            ✕
          </button>
          <img
            src={zoomedImage}
            alt="Powiększone zdjęcie"
            loading="lazy"
            decoding="async"
            className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* MODAL DODAWANIA / EDYCJI */}
      {isAdminModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 sm:p-6 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 sm:p-8 shadow-2xl relative border-2 border-sky-900 my-8 max-h-[90vh] overflow-y-auto">
            <button
              onClick={() => setIsAdminModalOpen(false)}
              className="absolute top-5 right-5 text-slate-400 hover:text-slate-700 font-bold cursor-pointer text-lg z-10 bg-white/90 w-8 h-8 rounded-full flex items-center justify-center shadow"
            >
              ✕
            </button>

            <div className="mb-6">
              <h3 className="font-black text-2xl text-sky-950 leading-tight">
                {editingId ? "Edytuj wpis" : "Nowy wpis"}: {activeTab.toUpperCase()}
              </h3>
              {originatingSugestiaEmail && (
                <p className="text-xs text-amber-700 font-bold mt-1">
                  💡 Dodajesz pozycję z propozycji klubowicza ({klienciMap[originatingSugestiaEmail.toLowerCase().trim()] || originatingSugestiaEmail}). Po zapisaniu otrzyma on powiadomienie na czacie.
                </p>
              )}
            </div>

            <form onSubmit={handleSaveItem} className="space-y-5">
              <div className="space-y-2">
                <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider">
                  Zdjęcie / Grafika {activeTab === "przepisy" ? "(opcjonalnie)" : ""}
                </label>
                <input type="file" ref={fileInputRef} onChange={handleImageUpload} accept="image/*" className="hidden" />
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-36 bg-sky-50 border-2 border-dashed border-sky-200 rounded-2xl flex flex-col items-center justify-center cursor-pointer hover:bg-sky-100 transition-colors overflow-hidden relative"
                >
                  {form.grafika_url ? (
                    <>
                      <img src={form.grafika_url} className="w-full h-full object-cover opacity-60" alt="Preview" />
                      <div className="absolute inset-0 flex items-center justify-center font-bold text-sky-900 drop-shadow-md">
                        Kliknij, aby zmienić zdjęcie
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="text-3xl mb-1">📸</span>
                      <span className="text-xs font-bold text-sky-700">Wybierz zdjęcie z dysku</span>
                    </>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider text-center sm:text-left">
                  Kategoria {activeTab === "przepisy" ? "(wybierz jedną)" : ""}
                </label>
                {activeTab === "przepisy" ? (
                  <div className="flex flex-wrap justify-center gap-2.5">
                    {KATEGORIE_PRZEPISY.map((kat) => {
                      const isSelected = form.kategoriaPojedyncza === kat.id;
                      return (
                        <button
                          type="button"
                          key={kat.id}
                          onClick={() => setForm({ ...form, kategoriaPojedyncza: kat.id })}
                          className={`py-3 px-4 rounded-2xl border-2 font-black text-xs transition-all cursor-pointer flex items-center justify-center gap-2 w-[calc(50%-6px)] sm:w-[calc(33%-10px)] max-w-[200px] ${
                            isSelected
                              ? "border-amber-500 bg-amber-50 text-amber-950 shadow-sm"
                              : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                          }`}
                        >
                          <span>{kat.label}</span>
                          {isSelected && <span className="text-amber-600">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {currentCategoryList.map((kat) => {
                      const isSelected = form.kategorie.includes(kat.id);
                      return (
                        <button
                          type="button"
                          key={kat.id}
                          onClick={() => handleToggleCategory(kat.id)}
                          className={`py-3 px-3 rounded-2xl border-2 font-black text-xs transition-all cursor-pointer flex items-center justify-center gap-2 ${
                            isSelected
                              ? "border-amber-500 bg-amber-50 text-amber-950 shadow-sm"
                              : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                          }`}
                        >
                          <span>{kat.label}</span>
                          {isSelected && <span className="text-amber-600">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider">
                  Tytuł / Nazwa *
                </label>
                <input
                  type="text"
                  required
                  value={form.nazwa}
                  onChange={(e) => setForm({ ...form, nazwa: e.target.value })}
                  placeholder={activeTab === "przepisy" ? "np. Owsianka wysokobiałkowa z bananem" : "np. GABA"}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold text-slate-800 focus:outline-none focus:border-sky-500"
                />
              </div>

              {activeTab === "przepisy" && (
                <div className="space-y-4 bg-sky-50/60 p-4 rounded-2xl border border-sky-100">
                  <h4 className="font-black text-xs uppercase text-sky-900 tracking-wider">
                    Makroskładniki i kalorie (wartości podawane na porcję)
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">Białko (g) / porcja</label>
                      <input
                        type="number"
                        step="0.1"
                        value={form.bialko}
                        onFocus={(e) => {
                          if (e.target.value === "0") setForm({ ...form, bialko: "" });
                        }}
                        onChange={(e) => setForm({ ...form, bialko: e.target.value === "" ? "" : Number(e.target.value) })}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">Tłuszcze (g) / porcja</label>
                      <input
                        type="number"
                        step="0.1"
                        value={form.tluszcze}
                        onFocus={(e) => {
                          if (e.target.value === "0") setForm({ ...form, tluszcze: "" });
                        }}
                        onChange={(e) => setForm({ ...form, tluszcze: e.target.value === "" ? "" : Number(e.target.value) })}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">Węgle (g) / porcja</label>
                      <input
                        type="number"
                        step="0.1"
                        value={form.weglowodany}
                        onFocus={(e) => {
                          if (e.target.value === "0") setForm({ ...form, weglowodany: "" });
                        }}
                        onChange={(e) => setForm({ ...form, weglowodany: e.target.value === "" ? "" : Number(e.target.value) })}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">Kalorie (kcal) / porcja</label>
                      <input
                        type="number"
                        step="0.1"
                        value={form.kalorie}
                        onFocus={(e) => {
                          if (e.target.value === "0") setForm({ ...form, kalorie: "" });
                        }}
                        onChange={(e) => setForm({ ...form, kalorie: e.target.value === "" ? "" : Number(e.target.value) })}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-sky-900 font-medium">
                    * System weryfikuje poprawność (Białko×4 + Tłuszcz×9 + Węgle×4 = Kalorie).
                  </p>

                  <div className="space-y-1 pt-2">
                    <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider">
                      Lista składników (lub zdjęcie powyżej)
                    </label>
                    <textarea
                      value={form.skladniki}
                      onChange={(e) => setForm({ ...form, skladniki: e.target.value })}
                      placeholder="- 50g płatków owsianych&#10;- 30g odżywki białkowej..."
                      rows={3}
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm font-medium text-slate-800 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              )}

              {activeTab === "suplementy" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider">
                      1. Dawkowanie podstawowe
                    </label>
                    <input
                      type="text"
                      value={form.dawkowanie_podstawowe}
                      onChange={(e) => setForm({ ...form, dawkowanie_podstawowe: e.target.value })}
                      placeholder="np. 500-1000 mg"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold text-slate-800"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider">
                      2. Dawkowanie wyższe
                    </label>
                    <input
                      type="text"
                      value={form.dawkowanie_wyzsze}
                      onChange={(e) => setForm({ ...form, dawkowanie_wyzsze: e.target.value })}
                      placeholder="np. 1500-3000 mg"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold text-slate-800"
                    />
                  </div>
                </div>
              )}

              {activeTab === "sport" && (
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider">
                    Kluczowe wskazówki / Podsumowanie
                  </label>
                  <input
                    type="text"
                    value={form.wskazowki}
                    onChange={(e) => setForm({ ...form, wskazowki: e.target.value })}
                    placeholder="np. 3-4 serie po 6-8 powtórzeń"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold text-slate-800"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="font-bold text-slate-700 text-xs block uppercase tracking-wider">
                  {activeTab === "przepisy" ? "Sposób przygotowania (lub zdjęcie powyżej)" : "Treść artykułu / Opis szczegółowy *"}
                </label>
                <textarea
                  required={activeTab !== "przepisy"}
                  value={form.opis}
                  onChange={(e) => setForm({ ...form, opis: e.target.value })}
                  placeholder={
                    activeTab === "przepisy"
                      ? "Opisz krok po kroku jak przygotować posiłek..."
                      : "Wpisz pełny opis, badania i wskazówki..."
                  }
                  rows={6}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3.5 text-sm font-medium text-slate-800 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="pt-3 flex gap-3">
                <button
                  type="button"
                  onClick={() => setIsAdminModalOpen(false)}
                  className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3.5 rounded-xl transition-colors cursor-pointer text-sm"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="flex-1 bg-amber-500 hover:bg-amber-600 text-slate-900 font-black px-4 py-3.5 rounded-xl transition-colors shadow-sm uppercase tracking-wider cursor-pointer text-sm"
                >
                  Zapisz do bazy
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
