"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import { authFetch } from '@/lib/authFetch';
import { zaplacPortfelemPrzezBaze } from '@/lib/portfelZakup';
import { isAdminEmail, exactEmailPattern } from '@/lib/admin';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseAnonKey);

export default function OdziezPage() {
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);

  // Referencja do użytkownika zabezpieczająca przed zapętleniem hooków
  const currentUserRef = useRef<any>(null);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // Dane kampanii i zamówień
  const [campaignsList, setCampaignsList] = useState<any[]>([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [campaign, setCampaign] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  // Liczba opłaconych zamówień z bazy (funkcja odziez_automaty) – klubowicz widzi tylko swoje zamówienia,
  // a pasek „Stan zbiórki” potrzebuje liczby wszystkich.
  const [paidCountDb, setPaidCountDb] = useState<number | null>(null);
  const isAdminRef = useRef(false);
  const [hasNewDropBadge, setHasNewDropBadge] = useState(false);

  // Modal szczegółów zarchiwizowanego dropu (podgląd wzoru)
  const [selectedHistoryCampaign, setSelectedHistoryCampaign] = useState<any>(null);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);

  // Formularz zamówienia klubowicza
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [selectedVariant, setSelectedVariant] = useState('MĘSKA');
  const [selectedSize, setSelectedSize] = useState('M');
  const [paymentMethod, setPaymentMethod] = useState<'autopay' | 'wallet'>('autopay');

  // Formularz edycji konkretnego zamówienia klubowicza przez Admina
  const [isEditOrderModalOpen, setIsEditOrderModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<any>(null);
  const [editOrderVariant, setEditOrderVariant] = useState('MĘSKA');
  const [editOrderSize, setEditOrderSize] = useState('M');

  // Formularz tworzenia / edycji kampanii przez Admina
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('OFICJALNA KOSZULKA TRENINGOWA');
  const [editDescription, setEditDescription] = useState('Pamiątkowa koszulka klubowa dedykowana na to wydarzenie');
  const [editPrice, setEditPrice] = useState('110.00');
  const [editMinOsob, setEditMinOsob] = useState('5');
  const [editStatus, setEditStatus] = useState('aktywny');
  const [editImgFront, setEditImgFront] = useState('/koszulka-przod.png');
  const [editImgBack, setEditImgBack] = useState('/koszulka-tyl.png');
  const [editImgSizeMale, setEditImgSizeMale] = useState('');
  const [editImgSizeFemale, setEditImgSizeFemale] = useState('');

  // Referencje do ukrytych inputów plików
  const frontFileInputRef = useRef<HTMLInputElement>(null);
  const backFileInputRef = useRef<HTMLInputElement>(null);
  const sizeMaleFileInputRef = useRef<HTMLInputElement>(null);
  const sizeFemaleFileInputRef = useRef<HTMLInputElement>(null);

  // Formularz ręcznego dodawania klubowicza przez Admina z wyszukiwarką
  const [isManualAddModalOpen, setIsManualAddModalOpen] = useState(false);
  const [clientsDatabase, setClientsDatabase] = useState<any[]>([]);
  const [clientSearchQuery, setClientSearchQuery] = useState('');
  const [selectedManualClient, setSelectedManualClient] = useState<any>(null);
  const [manualVariant, setManualVariant] = useState('MĘSKA');
  const [manualSize, setManualSize] = useState('M');
  const [manualPaymentStatus, setManualPaymentStatus] = useState<'oplacone' | 'oczekuje'>('oplacone');
  const [manualPaymentMethod, setManualPaymentMethod] = useState<string>('gotowka');

  // Tabele rozmiarów (zakładki)
  const [activeSizeTab, setActiveSizeTab] = useState<'meska' | 'damska'>('meska');

  // Zegar odliczający
  const [timeLeftStr, setTimeLeftStr] = useState<string>('');

  const executeRefunds = useCallback(async (campaignId: string, paidOrders: any[]) => {
    const refundOperations = paidOrders
      .filter(order => order.status_platnosci === 'oplacone')
      .map(async (order) => {
        const refundAmount = Number(order.kwota);
        const { data: clientData } = await supabase
          .from('klienci')
          .select('*')
          .eq('id', order.klient_id)
          .single();

        if (clientData) {
          const rawWallet = clientData.Portfel || clientData.portfel || '0.00 PLN';
          const isNeg = String(rawWallet).includes('-');
          let currentNum = parseFloat(String(rawWallet).replace(/[^0-9.]/g, "")) || 0;
          if (isNeg) currentNum = -Math.abs(currentNum);

          const newWalletTotal = currentNum + refundAmount;
          const newWalletStr = `${newWalletTotal.toFixed(2)} PLN`;

          const adminSenderId = currentUserRef.current?.id ? Number(currentUserRef.current.id) : null;
          const adminSenderName = currentUserRef.current?.fullName || 'Forma Marzeń';

          await Promise.all([
            // 1. Zasilenie wirtualnego portfela
            Promise.resolve(
              supabase.from('klienci').update({ Portfel: newWalletStr }).eq('id', order.klient_id)
            ),
            // 2. Dodanie rekordu do historii transakcji
            Promise.resolve(
              supabase.from('transakcje').insert([{
                klient_id: order.klient_id,
                kwota: refundAmount,
                typ_operacji: 'Zwrot portfel',
                opis: `Zwrot za koszulkę - ${order.wariant} ${order.rozmiar}`,
                data: new Date().toISOString()
              }])
            ),
            // 3. Zmiana statusu zamówienia
            Promise.resolve(
              supabase.from('odziez_zamowienia').update({ status_platnosci: 'zwrocone' }).eq('id', order.id)
            ),
            // 4. Wiadomość na prywatnym czacie klubowicza
            Promise.resolve(
              supabase.from('czat_wiadomosci').insert([{
                nadawca_id: adminSenderId,
                nadawca_nazwa: adminSenderName,
                nadawca_avatar: null,
                odbiorca_id: Number(order.klient_id),
                tresc: `👕 Informacja o zwrocie: Kwota ${refundAmount.toFixed(2)} PLN za zamówienie koszulki klubowej (${order.wariant} ${order.rozmiar}) została zwrócona do Twojego Wirtualnego Portfela w aplikacji.`,
                przeczytana: false,
                grupa_id: null,
                created_at: new Date().toISOString()
              }])
            )
          ]);
        }
      });

    await Promise.all(refundOperations);
  }, []);

  const processCampaignAutomations = useCallback(async (camp: any, orderList: any[]) => {
    const now = new Date().getTime();
    const paidOrders = orderList.filter(o => o.status_platnosci === 'oplacone');
    const minOrders = camp.min_osob || 5;
    const createdAtTime = new Date(camp.created_at).getTime();
    const expiresAtTime = new Date(camp.expires_at || (createdAtTime + 30 * 24 * 60 * 60 * 1000)).getTime();

    let updatedCamp = { ...camp };

    // Automaty „minimum osiągnięte” i „w realizacji” wykonuje baza (klubowicz nie ma prawa zapisu do kampanii).
    const { data: automaty, error: automatyErr } = await supabase.rpc('odziez_automaty', { p_kampania_id: camp.id });
    const automatyWBazie = automatyErr?.code !== 'PGRST202';
    const wynikAutomatow = Array.isArray(automaty) ? automaty[0] : null;
    if (wynikAutomatow) {
      setPaidCountDb(Number(wynikAutomatow.oplacone) || 0);
      updatedCamp = {
        ...updatedCamp,
        status: wynikAutomatow.status ?? updatedCamp.status,
        min_osiagniete_at: wynikAutomatow.min_osiagniete_at,
        koniec_zamowien_at: wynikAutomatow.koniec_zamowien_at
      };
    } else {
      setPaidCountDb(null);
    }

    if (!automatyWBazie && paidOrders.length >= minOrders && !camp.min_osiagniete_at && camp.status === 'aktywny') {
      const minOsiagniete = new Date().toISOString();
      const deadline = new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();

      await supabase
        .from('odziez_kampanie')
        .update({
          min_osiagniete_at: minOsiagniete,
          koniec_zamowien_at: deadline
        })
        .eq('id', camp.id);

      updatedCamp.min_osiagniete_at = minOsiagniete;
      updatedCamp.koniec_zamowien_at = deadline;
    }

    if (!automatyWBazie && updatedCamp.koniec_zamowien_at && now > new Date(updatedCamp.koniec_zamowien_at).getTime() && updatedCamp.status === 'aktywny') {
      await supabase
        .from('odziez_kampanie')
        .update({ status: 'w_realizacji' })
        .eq('id', camp.id);

      updatedCamp.status = 'w_realizacji';
    }

    // Odwołanie kampanii ze zwrotem do portfeli – tylko w przeglądarce administratora (widzi wszystkie zamówienia
    // i ma prawo zmienić ich status, więc zwrot nie wykona się dwa razy).
    if (isAdminRef.current && now > expiresAtTime && paidOrders.length < minOrders && updatedCamp.status === 'aktywny') {
      await executeRefunds(camp.id, paidOrders);
      await supabase
        .from('odziez_kampanie')
        .update({ status: 'anulowany' })
        .eq('id', camp.id);

      updatedCamp.status = 'anulowany';
    }

    setCampaign(updatedCamp);
  }, [executeRefunds]);

  const setupCampaignData = useCallback(async (currentCamp: any) => {
    setCampaign(currentCamp);
    setEditTitle(currentCamp.tytul || 'OFICJALNA KOSZULKA TRENINGOWA');
    setEditDescription(currentCamp.opis || 'Pamiątkowa koszulka klubowa dedykowana na to wydarzenie');
    setEditPrice(String(currentCamp.cena || '110.00'));
    setEditMinOsob(String(currentCamp.min_osob || '5'));
    setEditStatus(currentCamp.status || 'aktywny');
    setEditImgFront(currentCamp.zdjecie_przod || '/koszulka-przod.png');
    setEditImgBack(currentCamp.zdjecie_tyl || '/koszulka-tyl.png');
    setEditImgSizeMale(currentCamp.tabela_rozmiarow_meska_img || '');
    setEditImgSizeFemale(currentCamp.tabela_rozmiarow_damska_img || '');

    const { data: ordersData } = await supabase
      .from('odziez_zamowienia')
      .select('*')
      .eq('kampania_id', currentCamp.id)
      .order('created_at', { ascending: true });

    const campOrders = ordersData || [];
    setOrders(campOrders);
    await processCampaignAutomations(currentCamp, campOrders);
  }, [processCampaignAutomations]);

  const loadCampaignAndOrders = useCallback(async (currentCamp: any, user: any, adminStatus: boolean) => {
    await setupCampaignData(currentCamp);

    if (!adminStatus && user && user.id) {
      const { data: viewData } = await supabase
        .from('odziez_wyswietlenia')
        .select('*')
        .eq('klient_id', user.id)
        .eq('kampania_id', currentCamp.id)
        .maybeSingle();

      if (!viewData) {
        setHasNewDropBadge(true);
        await supabase.from('odziez_wyswietlenia').insert([{
          klient_id: user.id,
          kampania_id: currentCamp.id
        }]);
      }
    }
  }, [setupCampaignData]);

  const initData = useCallback(async () => {
    try {
      setIsLoading(true);

      const sessionRes = await supabase.auth.getSession();
      const userEmail = sessionRes.data.session?.user?.email;
      if (!userEmail) {
        setIsLoading(false);
        return;
      }
      const cleanEmail = userEmail.toLowerCase().trim();

      // PRYWATNOŚĆ: wszystkich klientów pobiera tylko administrator (okno „dodaj zamówienie ręcznie”),
      // klubowicz – wyłącznie swój profil.
      const adminAccount = isAdminEmail(cleanEmail);
      const [klienciRes, campaignsRes] = await Promise.all([
        adminAccount
          ? supabase.from('klienci').select('*')
          : supabase.from('klienci').select('*').ilike('E-mail', exactEmailPattern(cleanEmail)).order('id', { ascending: true }).limit(1),
        supabase.from('odziez_kampanie').select('*').order('created_at', { ascending: false })
      ]);

      const allClients = klienciRes.data || [];
      if (adminAccount) setClientsDatabase(allClients);

      let klientData = allClients.find((c: any) => 
        (c['E-mail'] || '').toLowerCase().trim() === cleanEmail || 
        (c.email || '').toLowerCase().trim() === cleanEmail
      );

      if (!klientData) {
        if (adminAccount) {
          klientData = allClients.find((c: any) => c.Nazwisko && c.Nazwisko.toLowerCase().includes('kłaput'));
        }
      }

      const adminCheck = 
        cleanEmail === 'maciejklaput@gmail.com' ||
        cleanEmail === 'maciejklaput@icloud.com' ||
        klientData?.rola === 'admin' || 
        klientData?.isAdmin === true || 
        cleanEmail.includes('admin') || 
        cleanEmail.includes('biuro') || 
        (klientData?.Nazwisko && klientData.Nazwisko.toLowerCase().includes('kłaput')) ||
        klientData?.Imię === 'Maciej';

      setIsAdmin(!!adminCheck);
      isAdminRef.current = !!adminCheck;

      let userObj = null;
      if (klientData) {
        const rawWalletStr = klientData.Portfel || klientData.portfel || '0.00 PLN';
        const isNegative = String(rawWalletStr).includes('-');
        let parsedWalletNum = parseFloat(String(rawWalletStr).replace(/[^0-9.]/g, "")) || 0;
        if (isNegative) parsedWalletNum = -Math.abs(parsedWalletNum);

        const fullName = `${klientData.Imię || klientData.firstName || ''} ${klientData.Nazwisko || klientData.lastName || ''}`.trim();
        userObj = {
          ...klientData,
          fullName: fullName || cleanEmail.split('@')[0],
          rawWalletNum: parsedWalletNum,
          wallet: `${parsedWalletNum.toFixed(2)} PLN`
        };
        setCurrentUser(userObj);
      } else {
        userObj = { id: 0, fullName: cleanEmail.split('@')[0], email: cleanEmail, rawWalletNum: 0, wallet: '0.00 PLN' };
        setCurrentUser(userObj);
      }

      const campaigns = campaignsRes.data || [];
      setCampaignsList(campaigns);

      // Górna karta ładuje WYŁĄCZNIE dropy ze statusem 'aktywny'
      const activeCamp = campaigns.find(c => c.status === 'aktywny');
      if (activeCamp) {
        setSelectedCampaignId(activeCamp.id);
        await loadCampaignAndOrders(activeCamp, userObj, !!adminCheck);
      } else {
        setCampaign(null);
        setSelectedCampaignId('');
        setOrders([]);
      }
    } catch (err) {
      console.error("Błąd ładowania danych odzieży:", err);
    } finally {
      setIsLoading(false);
    }
  }, [loadCampaignAndOrders]);

  useEffect(() => {
    initData();
  }, [initData]);

  // Zmiana wybranego aktywnego dropa w selektorze
  useEffect(() => {
    if (selectedCampaignId && campaignsList.length > 0) {
      const found = campaignsList.find(c => c.id === selectedCampaignId && c.status === 'aktywny');
      if (found && found.id !== campaign?.id) {
        setupCampaignData(found);
      }
    }
  }, [selectedCampaignId, campaignsList, campaign?.id, setupCampaignData]);

  // Zegar odliczający
  useEffect(() => {
    if (!campaign || campaign.status !== 'aktywny') return;

    const interval = setInterval(() => {
      const now = new Date().getTime();
      let targetTime: number;

      if (campaign.koniec_zamowien_at) {
        targetTime = new Date(campaign.koniec_zamowien_at).getTime();
      } else {
        const created = new Date(campaign.created_at).getTime();
        targetTime = new Date(campaign.expires_at || (created + 30 * 24 * 60 * 60 * 1000)).getTime();
      }

      const diff = targetTime - now;

      if (diff <= 0) {
        setTimeLeftStr('ZAMKNIĘTE');
      } else {
        const days = Math.floor(diff / (1000 * 60 * 60 * 24));
        const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % 1000) / 1000);
        setTimeLeftStr(`${days}d ${hours}h ${minutes}m ${seconds}s`);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [campaign]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, target: 'front' | 'back' | 'sizeMale' | 'sizeFemale') => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_DIM = 1200;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_DIM) {
            height *= MAX_DIM / width;
            width = MAX_DIM;
          }
        } else {
          if (height > MAX_DIM) {
            width *= MAX_DIM / height;
            height = MAX_DIM;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);

        const compressedBase64 = canvas.toDataURL('image/jpeg', 0.85);
        if (target === 'front') setEditImgFront(compressedBase64);
        else if (target === 'back') setEditImgBack(compressedBase64);
        else if (target === 'sizeMale') setEditImgSizeMale(compressedBase64);
        else if (target === 'sizeFemale') setEditImgSizeFemale(compressedBase64);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const filteredClientsForManual = useMemo(() => {
    const q = clientSearchQuery.toLowerCase().trim();
    if (!q) return clientsDatabase.slice(0, 8);
    return clientsDatabase.filter(c => {
      const imie = (c.Imię || c.firstName || '').toLowerCase();
      const nazwisko = (c.Nazwisko || c.lastName || '').toLowerCase();
      const email = (c['E-mail'] || c.email || '').toLowerCase();
      const tel = (c['Numer tel.'] || c.phone || '').toLowerCase();
      return imie.includes(q) || nazwisko.includes(q) || email.includes(q) || tel.includes(q);
    }).slice(0, 10);
  }, [clientsDatabase, clientSearchQuery]);

  const paidOrdersList = useMemo(() => orders.filter(o => o.status_platnosci === 'oplacone'), [orders]);
  
  const sizeBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    paidOrdersList.forEach(o => {
      counts[o.rozmiar] = (counts[o.rozmiar] || 0) + 1;
    });
    return counts;
  }, [paidOrdersList]);

  const unreadAdminCount = useMemo(() => {
    return orders.filter(o => o.status_platnosci === 'oplacone' && !o.admin_odczytane).length;
  }, [orders]);

  // Ścisły podział: aktywne na górze, reszta w archiwum na dole
  const activeCampaigns = useMemo(() => campaignsList.filter(c => c.status === 'aktywny'), [campaignsList]);
  const historyCampaigns = useMemo(() => campaignsList.filter(c => c.status !== 'aktywny'), [campaignsList]);

  // Edycja rozmiaru i wariantu koszulki klubowicza
  const handleOpenEditOrder = (order: any) => {
    if (!isAdmin) return;
    setEditingOrder(order);
    setEditOrderVariant(order.wariant || 'MĘSKA');
    setEditOrderSize(order.rozmiar || 'M');
    setIsEditOrderModalOpen(true);
  };

  const handleSaveEditedOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing || !editingOrder) return;
    setIsProcessing(true);

    try {
      const { error } = await supabase
        .from('odziez_zamowienia')
        .update({
          wariant: editOrderVariant,
          rozmiar: editOrderSize
        })
        .eq('id', editingOrder.id);

      if (error) throw error;

      setOrders(prev => prev.map(o => o.id === editingOrder.id ? {
        ...o,
        wariant: editOrderVariant,
        rozmiar: editOrderSize
      } : o));

      alert("Pomyślnie zaktualizowano rozmiar i wariant koszulki!");
      setIsEditOrderModalOpen(false);
      setEditingOrder(null);
    } catch (err: any) {
      console.error("Błąd edycji zamówienia:", err);
      alert("Błąd: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // Usunięcie pojedynczego zamówienia
  const handleDeleteOrder = async (order: any) => {
    if (!isAdmin) return;

    const isPaid = order.status_platnosci === 'oplacone';
    const clientName = order.klient_imie_nazwisko || 'Klubowicza';

    if (!window.confirm(`Czy na pewno chcesz usunąć zamówienie dla: ${clientName} (${order.wariant} ${order.rozmiar})?`)) {
      return;
    }

    setIsProcessing(true);
    try {
      if (isPaid) {
        const askRefund = window.confirm(
          `Zamówienie zostało OPŁACONE na kwotę ${order.kwota} PLN.\n\nCzy chcesz ZWRÓCIĆ te środki do Wirtualnego Portfela klubowicza i powiadomić go na czacie przed usunięciem?`
        );
        if (askRefund) {
          await executeRefunds(order.kampania_id, [order]);
        }
      }

      const { error } = await supabase
        .from('odziez_zamowienia')
        .delete()
        .eq('id', order.id);

      if (error) throw error;

      const updatedOrders = orders.filter(o => o.id !== order.id);
      setOrders(updatedOrders);

      if (campaign) {
        await processCampaignAutomations(campaign, updatedOrders);
      }

      alert("Zamówienie zostało pomyślnie usunięte!");
    } catch (err: any) {
      console.error("Błąd usuwania zamówienia:", err);
      alert("Błąd usuwania zamówienia: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // Archiwizacja dropa (przenosi go wyłącznie na dół do archiwum)
  const handleArchiveCampaign = async (campId: string) => {
    if (!isAdmin) return;
    if (!window.confirm("Czy na pewno chcesz przenieść ten drop do archiwum? Zniknie on z górnej części strony i trafi na sam dół do archiwum.")) {
      return;
    }

    setIsProcessing(true);
    try {
      const { data: paidOrdersData } = await supabase
        .from('odziez_zamowienia')
        .select('*')
        .eq('kampania_id', campId)
        .eq('status_platnosci', 'oplacone');

      const paidList = paidOrdersData || [];
      if (paidList.length > 0) {
        const askRefund = window.confirm(
          `W tym dropie znajduje się ${paidList.length} opłaconych zamówień na łączną kwotę ${paidList.reduce((acc, curr) => acc + Number(curr.kwota), 0).toFixed(2)} PLN.\n\nCzy chcesz ZWRÓCIĆ środki na Wirtualny Portfel wszystkim płacącym klubowiczom oraz wysłać im powiadomienie na czacie?`
        );
        if (askRefund) {
          await executeRefunds(campId, paidList);
        }
      }

      const { error } = await supabase
        .from('odziez_kampanie')
        .update({ status: 'zarchiwizowany' })
        .eq('id', campId);

      if (error) throw error;

      const updatedList = campaignsList.map(c => c.id === campId ? { ...c, status: 'zarchiwizowany' } : c);
      setCampaignsList(updatedList);

      const remainingActive = updatedList.filter(c => c.status === 'aktywny');
      if (remainingActive.length > 0) {
        setSelectedCampaignId(remainingActive[0].id);
        await loadCampaignAndOrders(remainingActive[0], currentUser, isAdmin);
      } else {
        setCampaign(null);
        setSelectedCampaignId('');
        setOrders([]);
      }

      alert("Drop został pomyślnie zarchiwizowany i przeniesiony do historii!");
    } catch (err: any) {
      console.error("Błąd podczas archiwizacji dropa:", err);
      alert("Błąd archiwizacji: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // Trwałe usunięcie dropa
  const handleDeleteCampaign = async (campId: string) => {
    if (!isAdmin) return;
    if (!window.confirm("UWAGA: Czy na pewno chcesz całkowicie usunąć ten drop? Spowoduje to bezpowrotne skasowanie wzoru oraz powiązanych zamówień. Tej operacji nie można cofnąć!")) {
      return;
    }

    setIsProcessing(true);
    try {
      const { data: paidOrdersData } = await supabase
        .from('odziez_zamowienia')
        .select('*')
        .eq('kampania_id', campId)
        .eq('status_platnosci', 'oplacone');

      const paidList = paidOrdersData || [];
      if (paidList.length > 0) {
        const askRefund = window.confirm(
          `W usuwanym dropie znajduje się ${paidList.length} opłaconych zamówień.\n\nCzy chcesz NAJPIERW zwrócić środki na Wirtualny Portfel klubowiczom i powiadomić ich na czacie przed trwałym usunięciem?`
        );
        if (askRefund) {
          await executeRefunds(campId, paidList);
        }
      }

      await Promise.all([
        supabase.from('odziez_wyswietlenia').delete().eq('kampania_id', campId),
        supabase.from('odziez_zamowienia').delete().eq('kampania_id', campId),
        supabase.from('odziez_kampanie').delete().eq('id', campId)
      ]);

      const updatedList = campaignsList.filter(c => c.id !== campId);
      setCampaignsList(updatedList);

      if (isHistoryModalOpen && selectedHistoryCampaign?.id === campId) {
        setIsHistoryModalOpen(false);
        setSelectedHistoryCampaign(null);
      }

      if (selectedCampaignId === campId || campaign?.id === campId) {
        const remainingActive = updatedList.filter(c => c.status === 'aktywny');
        if (remainingActive.length > 0) {
          setSelectedCampaignId(remainingActive[0].id);
          await loadCampaignAndOrders(remainingActive[0], currentUser, isAdmin);
        } else {
          setCampaign(null);
          setSelectedCampaignId('');
          setOrders([]);
        }
      }

      alert("Drop został pomyślnie usunięty.");
    } catch (err: any) {
      console.error("Błąd usuwania dropa:", err);
      alert("Błąd podczas usuwania: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const sendAdminPushNotification = async (userName: string, variant: string, size: string) => {
    try {
      authFetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sendToAdmins: true,
          title: '👕 Nowe opłacone zamówienie na koszulkę!',
          body: `${userName} opłacił(a) koszulkę: ${variant} (${size}).`,
          url: '/odziez'
        })
      }).catch(e => console.warn("Błąd wysyłki push w tle:", e));
    } catch (e) {
      console.warn("Nie udało się zainicjować powiadomienia Push:", e);
    }
  };

  const handleOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing || !currentUser || !campaign) return;

    if (campaign.status !== 'aktywny') {
      alert("Zamówienia na tę koszulkę zostały już zamknięte.");
      return;
    }

    const price = Number(campaign.cena) || 110;
    setIsProcessing(true);

    try {
      if (paymentMethod === 'wallet') {
        if (currentUser.rawWalletNum < price) {
          alert(`Niewystarczające środki w portfelu. Posiadasz: ${currentUser.wallet}. Doładuj portfel lub wybierz AutoPay.`);
          setIsProcessing(false);
          return;
        }

        const noweZamowienie = {
          kampania_id: campaign.id,
          klient_id: currentUser.id,
          klient_imie_nazwisko: currentUser.fullName,
          klient_email: currentUser["E-mail"] || currentUser.email,
          wariant: selectedVariant,
          rozmiar: selectedSize,
          kwota: price,
          metoda_platnosci: 'wallet',
          status_platnosci: 'oplacone',
          oplacone_at: new Date().toISOString(),
          admin_odczytane: false
        };

        // Najpierw zamówienie, potem opłata przez bazę (cena kampanii, bez zejścia poniżej zera, raz na zamówienie).
        const { data: zam, error: zamErr } = await supabase.from('odziez_zamowienia').insert([noweZamowienie]).select('id').single();
        if (zamErr || !zam) throw new Error(zamErr?.message || 'Nie udało się zapisać zamówienia.');
        const platnosc = await zaplacPortfelemPrzezBaze(supabase, 'odziez', zam.id);
        if (platnosc && !platnosc.ok) {
          alert(platnosc.powod === 'brak środków w portfelu'
            ? `Niewystarczające środki w portfelu. Zamówienie czeka na płatność – zgłoś się do klubu albo doładuj portfel.`
            : `Nie udało się opłacić zamówienia z portfela: ${platnosc.powod || 'błąd'}`);
          setIsOrderModalOpen(false);
          await loadCampaignAndOrders(campaign, currentUser, isAdmin);
          return;
        }
        if (!platnosc) {
          // baza bez nowej funkcji – stary sposób
          const newWalletNum = currentUser.rawWalletNum - price;
          const newWalletStr = `${newWalletNum.toFixed(2)} PLN`;
          await Promise.all([
            Promise.resolve(supabase.from('klienci').update({ Portfel: newWalletStr }).eq('id', currentUser.id)),
            Promise.resolve(supabase.from('transakcje').insert([{
              klient_id: currentUser.id,
              kwota: -price,
              typ_operacji: 'Zakup odzież',
              opis: `Zamówienie koszulki klubowej - ${selectedVariant} (${selectedSize})`,
              data: new Date().toISOString()
            }]))
          ]);
        }

        sendAdminPushNotification(currentUser.fullName, selectedVariant, selectedSize);

        alert("Zamówienie zostało pomyślnie opłacone z portfela!");
        setIsOrderModalOpen(false);
        await loadCampaignAndOrders(campaign, currentUser, isAdmin);
      } else {
        const orderId = `TSHIRT-${currentUser.id}-${Date.now()}`.substring(0, 32);

        await supabase.from('odziez_zamowienia').insert([{
          kampania_id: campaign.id,
          klient_id: currentUser.id,
          klient_imie_nazwisko: currentUser.fullName,
          klient_email: currentUser["E-mail"] || currentUser.email,
          wariant: selectedVariant,
          rozmiar: selectedSize,
          kwota: price,
          metoda_platnosci: 'autopay',
          status_platnosci: 'oczekuje',
          autopay_order_id: orderId,
          admin_odczytane: false
        }]);

        const response = await authFetch('/api/autopay/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: price,
            orderId: orderId,
            userId: currentUser.id,
            description: `Koszulka klubowa: ${selectedVariant} (${selectedSize})`,
            email: currentUser["E-mail"] || currentUser.email || '',
            type: 'tshirt_purchase',
            kampania_id: campaign.id,
            wariant: selectedVariant,
            rozmiar: selectedSize
          })
        });

        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.error || 'Błąd inicjalizacji AutoPay');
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
      }
    } catch (err: any) {
      console.error("Błąd podczas składania zamówienia:", err);
      alert(`Wystąpił błąd: ${err.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleManualAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing || !campaign || !selectedManualClient) {
      alert("Wybierz klubowicza z listy.");
      return;
    }

    setIsProcessing(true);
    try {
      const price = Number(campaign.cena) || 110;
      const clientFullName = `${selectedManualClient.Imię || selectedManualClient.firstName || ''} ${selectedManualClient.Nazwisko || selectedManualClient.lastName || ''}`.trim() || 'Klubowicz';
      const clientEmail = (selectedManualClient['E-mail'] || selectedManualClient.email || '').trim();

      const newOrderPayload = {
        kampania_id: campaign.id,
        klient_id: selectedManualClient.id,
        klient_imie_nazwisko: clientFullName,
        klient_email: clientEmail || 'brak@email.pl',
        wariant: manualVariant,
        rozmiar: manualSize,
        kwota: price,
        metoda_platnosci: manualPaymentMethod,
        status_platnosci: manualPaymentStatus,
        oplacone_at: manualPaymentStatus === 'oplacone' ? new Date().toISOString() : null,
        admin_odczytane: true
      };

      const { error: insertErr } = await supabase
        .from('odziez_zamowienia')
        .insert([newOrderPayload]);

      if (insertErr) throw insertErr;

      if (manualPaymentMethod === 'wallet' && manualPaymentStatus === 'oplacone') {
        const rawWallet = selectedManualClient.Portfel || selectedManualClient.portfel || '0.00 PLN';
        const isNeg = String(rawWallet).includes('-');
        let curNum = parseFloat(String(rawWallet).replace(/[^0-9.]/g, "")) || 0;
        if (isNeg) curNum = -Math.abs(curNum);

        const updatedWallet = curNum - price;
        const updatedWalletStr = `${updatedWallet.toFixed(2)} PLN`;

        await Promise.all([
          Promise.resolve(supabase.from('klienci').update({ Portfel: updatedWalletStr }).eq('id', selectedManualClient.id)),
          Promise.resolve(supabase.from('transakcje').insert([{
            klient_id: selectedManualClient.id,
            kwota: -price,
            typ_operacji: 'Zakup odzież',
            opis: `Ręczne zamówienie koszulki klubowej - ${manualVariant} (${manualSize})`,
            data: new Date().toISOString()
          }]))
        ]);
      }

      alert(`Pomyślnie dodano ${clientFullName} do listy zamówień!`);
      setIsManualAddModalOpen(false);
      setSelectedManualClient(null);
      setClientSearchQuery('');
      await loadCampaignAndOrders(campaign, currentUser, isAdmin);
    } catch (err: any) {
      console.error("Błąd ręcznego dodawania zamówienia:", err);
      alert("Wystąpił błąd: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveCampaignAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing) return;
    setIsProcessing(true);

    try {
      const payload: Record<string, any> = {
        tytul: editTitle.trim(),
        opis: editDescription.trim(),
        cena: parseFloat(editPrice) || 110.00,
        min_osob: parseInt(editMinOsob, 10) || 5,
        status: editStatus || 'aktywny',
        zdjecie_przod: editImgFront,
        zdjecie_tyl: editImgBack,
        tabela_rozmiarow_meska_img: editImgSizeMale || null,
        tabela_rozmiarow_damska_img: editImgSizeFemale || null
      };

      if (campaign?.id) {
        let { error } = await supabase
          .from('odziez_kampanie')
          .update(payload)
          .eq('id', campaign.id);

        if (error && error.message && error.message.includes('tabela_rozmiarow')) {
          delete payload.tabela_rozmiarow_meska_img;
          delete payload.tabela_rozmiarow_damska_img;
          const fallbackRes = await supabase
            .from('odziez_kampanie')
            .update(payload)
            .eq('id', campaign.id);
          error = fallbackRes.error;
        }

        if (error) throw error;
        alert("Pomyślnie zaktualizowano drop odzieży!");
      } else {
        let { error } = await supabase
          .from('odziez_kampanie')
          .insert([payload]);

        if (error && error.message && error.message.includes('tabela_rozmiarow')) {
          delete payload.tabela_rozmiarow_meska_img;
          delete payload.tabela_rozmiarow_damska_img;
          const fallbackRes = await supabase
            .from('odziez_kampanie')
            .insert([payload]);
          error = fallbackRes.error;
        }

        if (error) throw error;

        authFetch('/api/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sendToAll: true,
            title: '👕 Nowy drop odzieży klubowej!',
            body: `${editTitle} jest już dostępna do zamówienia w aplikacji!`,
            url: '/odziez'
          })
        }).catch(e => console.warn('Błąd wysyłki push w tle:', e));

        alert("Nowy drop odzieży został pomyślnie utworzony i opublikowany dla klubowiczów!");
      }

      setIsEditModalOpen(false);
      
      const { data: updatedCampaigns } = await supabase
        .from('odziez_kampanie')
        .select('*')
        .order('created_at', { ascending: false });

      if (updatedCampaigns) {
        setCampaignsList(updatedCampaigns);
        const activeCamps = updatedCampaigns.filter(c => c.status === 'aktywny');
        if (activeCamps.length > 0) {
          const nextActive = activeCamps.find(c => c.id === campaign?.id) || activeCamps[0];
          setSelectedCampaignId(nextActive.id);
          await loadCampaignAndOrders(nextActive, currentUser, isAdmin);
        } else {
          setCampaign(null);
          setSelectedCampaignId('');
          setOrders([]);
        }
      }
    } catch (err: any) {
      console.error("Błąd zapisu kampanii:", err);
      alert("Błąd: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleMarkAsRead = async (orderId: string) => {
    if (!isAdmin) return;
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, admin_odczytane: true } : o));
    await supabase.from('odziez_zamowienia').update({ admin_odczytane: true }).eq('id', orderId);
  };

  const handleTogglePaymentStatus = async (order: any) => {
    if (!isAdmin) return;
    const nextStatus = order.status_platnosci === 'oplacone' ? 'oczekuje' : 'oplacone';
    const oplaconeAt = nextStatus === 'oplacone' ? new Date().toISOString() : null;

    setOrders(prev => prev.map(o => o.id === order.id ? { 
      ...o, 
      status_platnosci: nextStatus, 
      oplacone_at: oplaconeAt, 
      admin_odczytane: true 
    } : o));

    try {
      const { error } = await supabase.from('odziez_zamowienia').update({ 
        status_platnosci: nextStatus, 
        oplacone_at: oplaconeAt, 
        admin_odczytane: true 
      }).eq('id', order.id);

      if (error) throw error;
    } catch (err: any) {
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status_platnosci: order.status_platnosci } : o));
      alert("Nie udało się zmienić statusu płatności: " + err.message);
    }
  };

  const openHistoryModal = (histCamp: any) => {
    setSelectedHistoryCampaign(histCamp);
    setIsHistoryModalOpen(true);
  };

  if (isLoading) {
    return <div className="p-10 flex justify-center text-slate-400 font-bold uppercase text-xs">Ładowanie modułu Odzież...</div>;
  }

  const minRequired = campaign?.min_osob || 5;
  const currentPaidCount = paidCountDb ?? paidOrdersList.length;
  const progressPercent = Math.min(100, Math.round((currentPaidCount / minRequired) * 100));
  const isTargetMet = currentPaidCount >= minRequired;

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-24 font-sans antialiased text-slate-800">
      
      {activeCampaigns.length > 1 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
            <span>👕</span> Aktywne dropy odzieży:
          </div>
          <select
            value={selectedCampaignId}
            onChange={(e) => setSelectedCampaignId(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500 cursor-pointer w-full sm:w-auto"
          >
            {activeCampaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.tytul} (Cena: {c.cena} zł)
              </option>
            ))}
          </select>
        </div>
      )}

      {/* 1. ZASADY ZAMÓWIEŃ */}
      <div className="bg-gradient-to-br from-blue-900 to-sky-950 text-white rounded-3xl p-6 sm:p-7 shadow-xl border border-sky-800 relative overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl">📋</span>
            <h2 className="text-base sm:text-lg font-black tracking-wider uppercase">
              Zasady i Regulamin Zamówień Odzieży Klubowej
            </h2>
          </div>
          
          <div className="flex items-center gap-2">
            {hasNewDropBadge && (
              <span className="bg-rose-500 text-white text-[10px] font-black px-2.5 py-1 rounded-full uppercase tracking-wider animate-pulse flex items-center gap-1">
                <span>!</span> Nowy Drop
              </span>
            )}
            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                {campaign && campaign.status === 'aktywny' && (
                  <>
                    <button
                      onClick={() => handleArchiveCampaign(campaign.id)}
                      className="bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black px-3.5 py-2 rounded-xl uppercase tracking-wider transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                      title="Przenieś ten drop do archiwum na dole"
                    >
                      <span>📦</span> Archiwizuj
                    </button>
                    <button
                      onClick={() => handleDeleteCampaign(campaign.id)}
                      className="bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black px-3.5 py-2 rounded-xl uppercase tracking-wider transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                      title="Trwale usuń drop"
                    >
                      <span>🗑️</span> Usuń
                    </button>
                    <button
                      onClick={() => {
                        setEditTitle(campaign.tytul || '');
                        setEditDescription(campaign.opis || '');
                        setEditPrice(String(campaign.cena || '110.00'));
                        setEditMinOsob(String(campaign.min_osob || '5'));
                        setEditStatus(campaign.status || 'aktywny');
                        setEditImgFront(campaign.zdjecie_przod || '');
                        setEditImgBack(campaign.zdjecie_tyl || '');
                        setEditImgSizeMale(campaign.tabela_rozmiarow_meska_img || '');
                        setEditImgSizeFemale(campaign.tabela_rozmiarow_damska_img || '');
                        setIsEditModalOpen(true);
                      }}
                      className="bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-black px-3.5 py-2 rounded-xl uppercase tracking-wider transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                    >
                      <span>⚙️</span> Edytuj
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    setCampaign(null);
                    setEditTitle('OFICJALNA KOSZULKA TRENINGOWA');
                    setEditDescription('Pamiątkowa koszulka klubowa dedykowana na to wydarzenie');
                    setEditPrice('110.00');
                    setEditMinOsob('5');
                    setEditStatus('aktywny');
                    setEditImgFront('/koszulka-przod.png');
                    setEditImgBack('/koszulka-tyl.png');
                    setEditImgSizeMale('');
                    setEditImgSizeFemale('');
                    setIsEditModalOpen(true);
                  }}
                  className="bg-amber-500 hover:bg-amber-600 text-slate-950 text-[11px] font-black px-3.5 py-2 rounded-xl uppercase tracking-wider transition-colors shadow-sm cursor-pointer flex items-center gap-1.5"
                >
                  <span>+</span> Dodaj Drop
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-sky-100/90 leading-relaxed">
          <div className="bg-white/10 rounded-2xl p-4 backdrop-blur-xs border border-white/10">
            <div className="font-bold text-white mb-1 flex items-center gap-2">
              <span className="bg-blue-500/30 text-sky-300 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black">1</span>
              Wybór i Bezpośrednia Płatność
            </div>
            Wybierz wariant oraz rozmiar. Opłać zamówienie online przez <strong>AutoPay</strong> lub środkami z <strong>Wirtualnego Portfela</strong>.
          </div>

          <div className="bg-white/10 rounded-2xl p-4 backdrop-blur-xs border border-white/10">
            <div className="font-bold text-white mb-1 flex items-center gap-2">
              <span className="bg-blue-500/30 text-sky-300 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black">2</span>
              Próg Minimalny do Realizacji
            </div>
            Zbiórka wymaga zebrania minimum <strong>{minRequired} opłaconych sztuk</strong>, aby partia trafiła do produkcji w szwalni.
          </div>

          <div className="bg-white/10 rounded-2xl p-4 backdrop-blur-xs border border-white/10">
            <div className="font-bold text-white mb-1 flex items-center gap-2">
              <span className="bg-emerald-500/30 text-emerald-300 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black">3</span>
              Zegar 7 Dni po Osiągnięciu Progu
            </div>
            Po zebraniu {minRequired} osób startuje <strong>zegar 7 dni</strong>. Po tym czasie możliwość zakupu zostaje zablokowana.
          </div>

          <div className="bg-white/10 rounded-2xl p-4 backdrop-blur-xs border border-white/10">
            <div className="font-bold text-white mb-1 flex items-center gap-2">
              <span className="bg-amber-500/30 text-amber-300 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black">4</span>
              Gwarancja 100% Zwrotu (30 dni)
            </div>
            Jeśli w 30 dni nie osiągniemy minimum, <strong>100% wpłaconej kwoty wraca automatycznie do Twojego Wirtualnego Portfela</strong>.
          </div>
        </div>
      </div>

      {/* 2. GŁÓWNA KARTA KOSZULKI (POKAZUJE WYŁĄCZNIE AKTYWNY DROP) */}
      {campaign && campaign.status === 'aktywny' ? (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
          
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-6 border-b border-slate-100">
            <div className="flex items-center gap-4">
              
              <div className="w-14 h-14 bg-sky-50 rounded-2xl flex items-center justify-center border border-sky-100 shadow-sm shrink-0 overflow-hidden relative group">
                {campaign.zdjecie_przod ? (
                  <img 
                    src={campaign.zdjecie_przod} 
                    alt="Miniaturka przód" 
                    className="w-full h-full object-contain p-1"
                    onError={(e: any) => { e.currentTarget.style.display = 'none'; }}
                  />
                ) : (
                  <span className="text-3xl">👕</span>
                )}
              </div>

              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                    {campaign.tytul || 'OFICJALNA KOSZULKA TRENINGOWA'}
                  </h1>

                  {campaign.zdjecie_przod && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700">
                      <img src={campaign.zdjecie_przod} alt="mini" className="w-4 h-4 object-contain rounded" />
                      Przód
                    </span>
                  )}

                  {isAdmin && unreadAdminCount > 0 && (
                    <span className="bg-rose-600 text-white font-black text-[10px] px-2 py-0.5 rounded-full animate-bounce">
                      ! {unreadAdminCount} nowe
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {campaign.opis || 'Pamiątkowa koszulka klubowa dedykowana na to wydarzenie'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <div className="bg-sky-50 border border-sky-100 px-4 py-2 rounded-2xl text-center flex-1 sm:flex-none">
                <div className="text-[10px] font-bold text-sky-700 uppercase tracking-wider">CENA KOSZULKI</div>
                <div className="text-base sm:text-lg font-black text-sky-950">{campaign.cena || '110.00'} zł</div>
              </div>

              <div className="bg-rose-50 border border-rose-100 px-4 py-2 rounded-2xl text-center flex-1 sm:flex-none">
                <div className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">
                  {campaign.min_osiagniete_at ? 'CZAS DO ZAMKNIĘCIA (7 DNI)' : 'ZAPISY DO'}
                </div>
                <div className="text-xs sm:text-sm font-black text-rose-950">
                  {timeLeftStr || 'Trwa odliczanie'}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-slate-50 rounded-2xl p-4 sm:p-5 border border-slate-100 space-y-2.5">
            <div className="flex justify-between items-center text-xs font-black">
              <span className="text-slate-600 uppercase tracking-wider flex items-center gap-2">
                Stan zbiórki: <span className="text-slate-900 font-extrabold">{currentPaidCount} / {minRequired} opłaconych</span>
              </span>
              <span className={`px-2.5 py-1 rounded-full text-[10px] uppercase font-black ${isTargetMet ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                {isTargetMet ? '✓ Próg osiągnięty (Produkcja potwierdzona)' : `Brakuje jeszcze ${Math.max(0, minRequired - currentPaidCount)} sztuk`}
              </span>
            </div>
            
            <div className="w-full bg-slate-200 h-3 rounded-full overflow-hidden p-0.5">
              <div 
                className={`h-full rounded-full transition-all duration-500 ${isTargetMet ? 'bg-emerald-500' : 'bg-blue-600'}`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          <div className="flex justify-center pt-2">
            <button
              onClick={() => setIsOrderModalOpen(true)}
              className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white font-black text-xs sm:text-sm px-8 py-4 rounded-2xl uppercase tracking-wider shadow-lg shadow-blue-500/20 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <span>👕</span> Zamów koszulkę teraz
            </button>
          </div>

          {/* 3. SEKCJA ZAMÓWIEŃ */}
          <div className="space-y-4 pt-6 border-t border-slate-100">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">👕</span>
                <h3 className="font-black text-sm uppercase tracking-wider text-slate-900">
                  {isAdmin ? `ZAMÓWIENIA KOSZULEK (${orders.length})` : 'STATUS ZAMÓWIENIA'}
                </h3>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                    {Object.entries(sizeBreakdown).map(([size, count]) => (
                      <span key={size} className="bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-lg text-slate-700 font-mono">
                        {size}: {count}
                      </span>
                    ))}
                    <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 rounded-lg font-bold">
                      Opłacone: {currentPaidCount} / {orders.length}
                    </span>
                  </div>

                  <button
                    onClick={() => setIsManualAddModalOpen(true)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black px-3 py-1.5 rounded-xl uppercase tracking-wider transition-colors shadow-xs flex items-center gap-1 cursor-pointer"
                  >
                    <span>+</span> Dodaj klubowicza
                  </button>
                </div>
              )}
            </div>

            {isAdmin ? (
              <div className="space-y-2">
                <div className="text-[11px] text-slate-400 italic">
                  💡 Kliknij w status płatności, aby go szybko przełączyć. Opcje ✏️ (edycja rozmiaru) oraz 🗑️ (usunięcie) dostępne są na kafelku każdego zamówienia.
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  {orders.map((order) => {
                    const isPaid = order.status_platnosci === 'oplacone';
                    const isUnread = isPaid && !order.admin_odczytane;

                    return (
                      <div 
                        key={order.id}
                        onClick={() => handleMarkAsRead(order.id)}
                        className={`border rounded-2xl p-4 flex flex-col justify-between gap-3 transition-all ${
                          isUnread ? 'bg-rose-50/50 border-rose-300 shadow-sm ring-1 ring-rose-300' : 'bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                              <span className="font-bold text-xs text-slate-900">{order.klient_imie_nazwisko}</span>
                              {isUnread && (
                                <span className="bg-rose-600 text-white font-black text-[9px] w-4 h-4 rounded-full flex items-center justify-center">
                                  !
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {order.metoda_platnosci === 'wallet' ? '👛 Portfel' : order.metoda_platnosci === 'autopay' ? '💳 AutoPay' : '💵 Gotówka'} • {order.klient_email || '-'}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenEditOrder(order);
                              }}
                              className="bg-slate-100 hover:bg-slate-200 text-slate-700 p-1.5 rounded-lg text-xs transition-colors cursor-pointer"
                              title="Edytuj rozmiar i krój"
                            >
                              ✏️
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteOrder(order);
                              }}
                              className="bg-rose-50 hover:bg-rose-100 text-rose-600 p-1.5 rounded-lg text-xs transition-colors cursor-pointer"
                              title="Usuń zamówienie"
                            >
                              🗑️
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <span className="text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-1 rounded-lg uppercase">
                            {order.rozmiar} • {order.wariant}
                          </span>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleTogglePaymentStatus(order);
                            }}
                            className={`text-[10px] font-black px-3 py-1.5 rounded-xl uppercase transition-colors cursor-pointer border ${
                              isPaid 
                                ? 'bg-emerald-500 text-white border-emerald-600 hover:bg-emerald-600' 
                                : order.status_platnosci === 'zwrocone'
                                ? 'bg-slate-200 text-slate-600 border-slate-300'
                                : 'bg-amber-400 text-amber-950 border-amber-500 hover:bg-amber-500'
                            }`}
                          >
                            {isPaid ? '● Opłacone' : order.status_platnosci === 'zwrocone' ? '↺ Zwrócone' : '○ Do wpłaty'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-3 pt-2">
                <div className="bg-sky-50/70 border border-sky-100 rounded-2xl p-4 text-xs text-sky-950 leading-relaxed text-center">
                  Zbiórka trwa! Do tej pory koszulkę opłaciło już <strong>{currentPaidCount} osób</strong>. Dołącz do zamawiających!
                </div>
              </div>
            )}
          </div>

          {/* 4. WIZUALIZACJA KOSZULKI */}
          <div className="space-y-3 pt-6 border-t border-slate-100">
            <h3 className="font-black text-xs uppercase tracking-wider text-slate-400">
              WIZUALIZACJA KOSZULKI
            </h3>
            
            <div className="bg-slate-50 rounded-3xl p-6 border border-slate-200 flex flex-col sm:flex-row items-center justify-center gap-6 overflow-hidden">
              <div className="text-center space-y-2">
                <img 
                  src={campaign.zdjecie_przod || "/koszulka-przod.png"} 
                  alt="Wizualizacja Przód" 
                  className="max-h-72 object-contain drop-shadow-md rounded-xl"
                  onError={(e: any) => { e.currentTarget.src = "https://placehold.co/400x500/f1f5f9/0284c7?text=Przod+Koszulki"; }}
                />
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Przód</div>
              </div>

              <div className="text-center space-y-2">
                <img 
                  src={campaign.zdjecie_tyl || "/koszulka-tyl.png"} 
                  alt="Wizualizacja Tył" 
                  className="max-h-72 object-contain drop-shadow-md rounded-xl"
                  onError={(e: any) => { e.currentTarget.src = "https://placehold.co/400x500/f1f5f9/0284c7?text=Tyl+Koszulki"; }}
                />
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Tył</div>
              </div>
            </div>
          </div>

          {/* 5. TABELA ROZMIARÓW */}
          <div className="space-y-4 pt-6 border-t border-slate-100">
            <div className="flex justify-between items-center">
              <h3 className="font-black text-xs uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <span>📐</span> TABELA ROZMIARÓW & WARIANTY
              </h3>

              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                <button
                  onClick={() => setActiveSizeTab('meska')}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    activeSizeTab === 'meska' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Męski
                </button>
                <button
                  onClick={() => setActiveSizeTab('damska')}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    activeSizeTab === 'damska' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Damski
                </button>
              </div>
            </div>

            {activeSizeTab === 'meska' ? (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs p-4 space-y-3">
                <div className="bg-sky-50 px-4 py-2 rounded-xl text-sky-900 font-bold text-xs uppercase flex items-center justify-between">
                  <span>Tabela Męska (Wymiary w cm, tolerancja +/- 1 cm)</span>
                  {campaign.tabela_rozmiarow_meska_img && <span className="text-[10px] text-sky-700 font-bold">Grafika tabeli</span>}
                </div>

                {campaign.tabela_rozmiarow_meska_img ? (
                  <div className="flex justify-center p-2 bg-slate-50 rounded-xl border border-slate-100">
                    <img 
                      src={campaign.tabela_rozmiarow_meska_img} 
                      alt="Tabela rozmiarów męska" 
                      className="max-h-96 object-contain rounded-lg shadow-xs"
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs text-slate-700">
                      <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3.5">Rozmiar</th>
                          <th className="py-2.5 px-3.5">Klatka</th>
                          <th className="py-2.5 px-3.5">Talia</th>
                          <th className="py-2.5 px-3.5">Pas</th>
                          <th className="py-2.5 px-3.5">Wysokość</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono">
                        {[
                          { r: 'XS', k: 47, t: 45, p: 47, w: 65 },
                          { r: 'S', k: 49, t: 47, p: 49, w: 68 },
                          { r: 'M', k: 51, t: 49, p: 51, w: 71 },
                          { r: 'L', k: 53, t: 51, p: 53, w: 73 },
                          { r: 'XL', k: 55, t: 54, p: 55, w: 74 },
                          { r: '2XL', k: 58, t: 56, p: 58, w: 77 },
                          { r: '3XL', k: 59, t: 57, p: 59, w: 79 },
                          { r: '4XL', k: 61, t: 59, p: 61, w: 81 },
                        ].map((row) => (
                          <tr key={row.r} className="hover:bg-slate-50/50">
                            <td className="py-2 px-3.5 font-bold font-sans text-slate-900">{row.r}</td>
                            <td className="py-2 px-3.5">{row.k}</td>
                            <td className="py-2 px-3.5">{row.t}</td>
                            <td className="py-2 px-3.5">{row.p}</td>
                            <td className="py-2 px-3.5">{row.w}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs p-4 space-y-3">
                <div className="bg-rose-50 px-4 py-2 rounded-xl text-rose-900 font-bold text-xs uppercase flex items-center justify-between">
                  <span>Tabela Damska (Wymiary w cm, tolerancja +/- 1 cm)</span>
                  {campaign.tabela_rozmiarow_damska_img && <span className="text-[10px] text-rose-700 font-bold">Grafika tabeli</span>}
                </div>

                {campaign.tabela_rozmiarow_damska_img ? (
                  <div className="flex justify-center p-2 bg-slate-50 rounded-xl border border-slate-100">
                    <img 
                      src={campaign.tabela_rozmiarow_damska_img} 
                      alt="Tabela rozmiarów damska" 
                      className="max-h-96 object-contain rounded-lg shadow-xs"
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs text-slate-700">
                      <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-400 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3.5">Rozmiar</th>
                          <th className="py-2.5 px-3.5">Klatka</th>
                          <th className="py-2.5 px-3.5">Talia</th>
                          <th className="py-2.5 px-3.5">Pas</th>
                          <th className="py-2.5 px-3.5">Wysokość</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono">
                        {[
                          { r: 'XS', k: 41, t: 37, p: 41, w: 60 },
                          { r: 'S', k: 43, t: 39, p: 43, w: 61 },
                          { r: 'M', k: 45, t: 41, p: 45, w: 62 },
                          { r: 'L', k: 47, t: 44, p: 49, w: 64 },
                          { r: 'XL', k: 49, t: 46, p: 51, w: 66 },
                          { r: '2XL', k: 51, t: 47, p: 53, w: 69 },
                          { r: '3XL', k: 53, t: 49, p: 55, w: 71 },
                          { r: '4XL', k: 55, t: 51, p: 57, w: 73 },
                        ].map((row) => (
                          <tr key={row.r} className="hover:bg-slate-50/50">
                            <td className="py-2 px-3.5 font-bold font-sans text-slate-900">{row.r}</td>
                            <td className="py-2 px-3.5">{row.k}</td>
                            <td className="py-2 px-3.5">{row.t}</td>
                            <td className="py-2 px-3.5">{row.p}</td>
                            <td className="py-2 px-3.5">{row.w}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            <div className="text-[11px] text-slate-400 italic">
              * Ważna informacja: Wymiary podane w tabeli mierzone są na płasko. Aby upewnić się, że zamawiasz właściwy rozmiar, zmierz swoją ulubioną koszulkę i porównaj z tabelą.
            </div>
          </div>

        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-3xl p-10 text-center space-y-4 shadow-sm">
          <div className="text-4xl">👕</div>
          <div className="text-slate-800 font-black text-base">Brak aktywnej kampanii odzieżowej.</div>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            Jako administrator możesz w prosty sposób uruchomić zbiórkę na nowy drop odzieży klubowej.
          </p>
          {isAdmin && (
            <button
              onClick={() => {
                setCampaign(null);
                setEditTitle('OFICJALNA KOSZULKA TRENINGOWA');
                setEditDescription('Pamiątkowa koszulka klubowa dedykowana na to wydarzenie');
                setEditPrice('110.00');
                setEditMinOsob('5');
                setEditStatus('aktywny');
                setEditImgFront('/koszulka-przod.png');
                setEditImgBack('/koszulka-tyl.png');
                setEditImgSizeMale('');
                setEditImgSizeFemale('');
                setIsEditModalOpen(true);
              }}
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs px-6 py-3 rounded-2xl uppercase tracking-wider transition-colors shadow-sm cursor-pointer inline-flex items-center gap-2"
            >
              <span>+</span> Dodaj pierwszą koszulkę
            </button>
          )}
        </div>
      )}

      {/* SEKCJA 3: HISTORIA POPRZEDNICH DROPÓW / ARCHIWUM */}
      {historyCampaigns.length > 0 && (
        <div className="space-y-4 pt-8 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xl">📜</span>
              <h3 className="text-sm font-black text-slate-700 uppercase tracking-widest">
                HISTORIA & ARCHIWUM DROPÓW ({historyCampaigns.length})
              </h3>
            </div>
            <span className="text-[10px] text-slate-400 font-medium italic">
              Kliknij, aby podejrzeć wzór
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {historyCampaigns.map((hist) => (
              <div
                key={hist.id}
                onClick={() => openHistoryModal(hist)}
                className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between shadow-xs hover:border-blue-400 transition-all cursor-pointer group"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 bg-slate-50 rounded-xl flex items-center justify-center border border-slate-100 shrink-0 overflow-hidden">
                    {hist.zdjecie_przod ? (
                      <img src={hist.zdjecie_przod} alt="mini" className="w-full h-full object-contain p-1 group-hover:scale-105 transition-transform" />
                    ) : (
                      <span>👕</span>
                    )}
                  </div>
                  <div>
                    <div className="font-black text-xs text-slate-900 group-hover:text-blue-600 transition-colors">{hist.tytul}</div>
                    <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                      Cena: {hist.cena} zł • Status: <span className="uppercase font-bold text-slate-600">{hist.status}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCampaign(hist.id);
                      }}
                      className="text-rose-500 hover:text-rose-700 p-1.5 rounded-lg hover:bg-rose-50 transition-colors"
                      title="Usuń trwale ten drop z archiwum"
                    >
                      🗑️
                    </button>
                  )}
                  <span className="bg-slate-100 text-slate-600 text-[10px] font-bold px-3 py-1 rounded-xl group-hover:bg-blue-50 group-hover:text-blue-700 transition-colors">
                    Wzór →
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODAL ZAMÓWIENIA KLUBOWICZA */}
      {isOrderModalOpen && campaign && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[92vh] flex flex-col shadow-2xl border border-sky-100 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
              <h3 className="font-black text-sm text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <span>👕</span> Zamówienie koszulki
              </h3>
              <button onClick={() => setIsOrderModalOpen(false)} className="text-slate-400 font-bold w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleOrderSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Wybierz wariant kroju *</label>
                <div className="grid grid-cols-2 gap-2">
                  {['MĘSKA', 'DAMSKA'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setSelectedVariant(v)}
                      className={`py-2.5 rounded-xl font-bold uppercase border transition-all cursor-pointer ${
                        selectedVariant === v ? 'bg-blue-600 text-white border-blue-600 shadow-xs' : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Wybierz rozmiar *</label>
                <div className="grid grid-cols-4 gap-2">
                  {['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSelectedSize(s)}
                      className={`py-2 rounded-xl font-black uppercase border transition-all cursor-pointer ${
                        selectedSize === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <label className="font-bold text-slate-700 block">Metoda płatności ({campaign.cena} PLN) *</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('autopay')}
                    className={`p-3 rounded-xl font-bold border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      paymentMethod === 'autopay' ? 'bg-blue-50 border-blue-500 text-blue-900' : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <span className="text-base">💳</span>
                    <span>Bramka AutoPay</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentMethod('wallet')}
                    className={`p-3 rounded-xl font-bold border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      paymentMethod === 'wallet' ? 'bg-emerald-50 border-emerald-500 text-emerald-900' : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <span className="text-base">👛</span>
                    <span>Portfel ({currentUser?.wallet || '0.00 PLN'})</span>
                  </button>
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
                <button type="button" onClick={() => setIsOrderModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-3 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" disabled={isProcessing} className="bg-blue-600 hover:bg-blue-700 text-white font-black px-6 py-3 rounded-xl uppercase tracking-wider cursor-pointer">
                  {isProcessing ? 'Przetwarzanie...' : `Opłać ${campaign.cena} zł`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL EDYCJI POJEDYNCZEGO ZAMÓWIENIA KLUBOWICZA PRZEZ ADMINA */}
      {isEditOrderModalOpen && editingOrder && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-sm w-full max-h-[92vh] flex flex-col shadow-2xl border border-sky-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
              <div>
                <h3 className="font-black text-sm text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <span>✏️</span> Edytuj zamówienie
                </h3>
                <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                  {editingOrder.klient_imie_nazwisko}
                </p>
              </div>
              <button 
                onClick={() => { setIsEditOrderModalOpen(false); setEditingOrder(null); }} 
                className="text-slate-400 font-bold w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveEditedOrder} className="p-5 space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Wariant kroju *</label>
                <div className="grid grid-cols-2 gap-2">
                  {['MĘSKA', 'DAMSKA'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setEditOrderVariant(v)}
                      className={`py-2 rounded-xl font-bold uppercase border transition-all cursor-pointer ${
                        editOrderVariant === v ? 'bg-blue-600 text-white border-blue-600 shadow-xs' : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Rozmiar *</label>
                <div className="grid grid-cols-4 gap-2">
                  {['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setEditOrderSize(s)}
                      className={`py-2 rounded-xl font-black uppercase border transition-all cursor-pointer ${
                        editOrderSize === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
                <button 
                  type="button" 
                  onClick={() => { setIsEditOrderModalOpen(false); setEditingOrder(null); }} 
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                >
                  Anuluj
                </button>
                <button 
                  type="submit" 
                  disabled={isProcessing} 
                  className="bg-blue-600 hover:bg-blue-700 text-white font-black px-5 py-2.5 rounded-xl uppercase tracking-wider cursor-pointer"
                >
                  {isProcessing ? 'Zapisywanie...' : 'Zapisz zmiany'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL ARCHIWALNEGO WZORU */}
      {isHistoryModalOpen && selectedHistoryCampaign && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
              <div className="flex items-center gap-3">
                {selectedHistoryCampaign.zdjecie_przod && (
                  <img src={selectedHistoryCampaign.zdjecie_przod} alt="mini" className="w-10 h-10 object-contain rounded-lg bg-slate-50 border border-slate-100 p-1" />
                )}
                <div>
                  <h3 className="font-black text-sm text-slate-900 uppercase tracking-wider">{selectedHistoryCampaign.tytul}</h3>
                  <div className="text-[10px] text-slate-400 font-mono">
                    Status: <span className="uppercase font-bold text-slate-600">{selectedHistoryCampaign.status}</span> • Cena: <span className="font-bold text-slate-800">{selectedHistoryCampaign.cena} zł</span>
                  </div>
                </div>
              </div>
              <button onClick={() => setIsHistoryModalOpen(false)} className="text-slate-400 font-bold w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer">✕</button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs">
              {selectedHistoryCampaign.opis && (
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 text-slate-600">
                  <div className="font-bold text-slate-900 uppercase text-[11px] mb-1">Opis wzoru:</div>
                  <p className="leading-relaxed">{selectedHistoryCampaign.opis}</p>
                </div>
              )}

              <div className="space-y-2">
                <div className="font-bold text-slate-900 uppercase text-[11px]">Wzór koszulki:</div>
                <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4 items-center justify-center">
                  <div className="text-center space-y-1">
                    <img 
                      src={selectedHistoryCampaign.zdjecie_przod || "/koszulka-przod.png"} 
                      alt="Wzór Przód" 
                      className="max-h-56 mx-auto object-contain drop-shadow-sm rounded-lg"
                      onError={(e: any) => { e.currentTarget.src = "https://placehold.co/400x500/f1f5f9/0284c7?text=Przod"; }}
                    />
                    <div className="text-[10px] font-bold text-slate-400 uppercase">Widok z przodu</div>
                  </div>

                  <div className="text-center space-y-1">
                    <img 
                      src={selectedHistoryCampaign.zdjecie_tyl || "/koszulka-tyl.png"} 
                      alt="Wzór Tył" 
                      className="max-h-56 mx-auto object-contain drop-shadow-sm rounded-lg"
                      onError={(e: any) => { e.currentTarget.src = "https://placehold.co/400x500/f1f5f9/0284c7?text=Tyl"; }}
                    />
                    <div className="text-[10px] font-bold text-slate-400 uppercase">Widok z tyłu</div>
                  </div>
                </div>
              </div>

              {(selectedHistoryCampaign.tabela_rozmiarow_meska_img || selectedHistoryCampaign.tabela_rozmiarow_damska_img) && (
                <div className="space-y-3 pt-2">
                  <div className="font-bold text-slate-900 uppercase text-[11px]">Tabele rozmiarów wzoru:</div>
                  <div className="grid grid-cols-1 gap-3">
                    {selectedHistoryCampaign.tabela_rozmiarow_meska_img && (
                      <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 text-center">
                        <div className="text-[10px] font-bold text-slate-500 mb-1 uppercase">Tabela Męska</div>
                        <img src={selectedHistoryCampaign.tabela_rozmiarow_meska_img} alt="Tabela męska" className="max-h-60 mx-auto object-contain rounded" />
                      </div>
                    )}
                    {selectedHistoryCampaign.tabela_rozmiarow_damska_img && (
                      <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 text-center">
                        <div className="text-[10px] font-bold text-slate-500 mb-1 uppercase">Tabela Damska</div>
                        <img src={selectedHistoryCampaign.tabela_rozmiarow_damska_img} alt="Tabela damska" className="max-h-60 mx-auto object-contain rounded" />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 flex justify-between items-center shrink-0 bg-white">
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => handleDeleteCampaign(selectedHistoryCampaign.id)}
                  className="bg-rose-50 text-rose-600 hover:bg-rose-100 font-bold px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span>🗑️</span> Usuń ten drop
                </button>
              ) : <div />}
              
              <button 
                onClick={() => setIsHistoryModalOpen(false)} 
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-6 py-2.5 rounded-xl cursor-pointer"
              >
                Zamknij
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL RĘCZNEGO DODAWANIA KLUBOWICZA */}
      {isManualAddModalOpen && isAdmin && campaign && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-emerald-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
              <h3 className="font-black text-sm text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <span>➕</span> Dodaj klubowicza do zbiórki
              </h3>
              <button onClick={() => { setIsManualAddModalOpen(false); setSelectedManualClient(null); setClientSearchQuery(''); }} className="text-slate-400 font-bold w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer">✕</button>
            </div>

            <form onSubmit={handleManualAddSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Wyszukaj klubowicza z bazy *</label>
                <input 
                  type="text" 
                  placeholder="Wpisz imię, nazwisko, e-mail lub telefon..."
                  value={clientSearchQuery}
                  onChange={(e) => setClientSearchQuery(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-emerald-500 text-slate-900 font-medium"
                />

                <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 mt-1 bg-white shadow-xs">
                  {filteredClientsForManual.length === 0 ? (
                    <div className="p-3 text-center text-slate-400">Brak wyników wyszukiwania</div>
                  ) : (
                    filteredClientsForManual.map((c: any) => {
                      const cName = `${c.Imię || c.firstName || ''} ${c.Nazwisko || c.lastName || ''}`.trim();
                      const isSelected = selectedManualClient?.id === c.id;

                      return (
                        <div
                          key={c.id}
                          onClick={() => setSelectedManualClient(c)}
                          className={`p-2.5 flex items-center justify-between cursor-pointer transition-colors ${
                            isSelected ? 'bg-emerald-50 text-emerald-950 font-bold' : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-bold text-slate-900">{cName || 'Brak imienia'}</div>
                            <div className="text-[10px] text-slate-400 font-mono">{c['E-mail'] || c.email || '-'} • Tel: {c['Numer tel.'] || '-'}</div>
                          </div>
                          {isSelected && <span className="text-emerald-600 font-black text-sm">✓</span>}
                        </div>
                      );
                    })
                  )}
                </div>

                {selectedManualClient && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-[11px] text-emerald-900 font-bold flex items-center justify-between">
                    <span>Wybrany: {selectedManualClient.Imię} {selectedManualClient.Nazwisko} (Portfel: {selectedManualClient.Portfel || '0.00 PLN'})</span>
                    <button type="button" onClick={() => setSelectedManualClient(null)} className="text-rose-600 font-black ml-2 cursor-pointer">✕</button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Wariant kroju *</label>
                <div className="grid grid-cols-2 gap-2">
                  {['MĘSKA', 'DAMSKA'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setManualVariant(v)}
                      className={`py-2 rounded-xl font-bold uppercase border transition-all cursor-pointer ${
                        manualVariant === v ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">Rozmiar *</label>
                <div className="grid grid-cols-4 gap-2">
                  {['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setManualSize(s)}
                      className={`py-2 rounded-xl font-black uppercase border transition-all cursor-pointer ${
                        manualSize === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Status wpłaty *</label>
                  <select
                    value={manualPaymentStatus}
                    onChange={(e: any) => setManualPaymentStatus(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-bold focus:outline-none"
                  >
                    <option value="oplacone">● Opłacone (Wlicza się do progu 5)</option>
                    <option value="oczekuje">○ Oczekuje na wpłatę</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Metoda płatności *</label>
                  <select
                    value={manualPaymentMethod}
                    onChange={(e: any) => setManualPaymentMethod(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-bold focus:outline-none"
                  >
                    <option value="gotowka">💵 Gotówka (Recepcja)</option>
                    <option value="wallet">👛 Wirtualny Portfel (Potrąć)</option>
                    <option value="autopay">💳 AutoPay (Online)</option>
                  </select>
                </div>
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
                <button type="button" onClick={() => setIsManualAddModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" disabled={isProcessing || !selectedManualClient} className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-6 py-2.5 rounded-xl uppercase tracking-wider cursor-pointer">
                  {isProcessing ? 'Dodawanie...' : 'Zapisz zamówienie'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL EDYCJI / TWORZENIA DROPU */}
      {isEditModalOpen && isAdmin && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-sky-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            
            <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
              <div className="flex items-center gap-2.5">
                <span className="text-xl">👕</span>
                <h3 className="font-black text-sm text-sky-950 uppercase tracking-wider">
                  {campaign?.id ? 'Edycja Koszulki Klubowej' : 'Dodaj Nową Koszulkę (Nowy Drop)'}
                </h3>
              </div>
              <button onClick={() => setIsEditModalOpen(false)} className="text-slate-400 font-bold w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer">✕</button>
            </div>

            <input type="file" ref={frontFileInputRef} accept="image/*" onChange={(e) => handleFileUpload(e, 'front')} className="hidden" />
            <input type="file" ref={backFileInputRef} accept="image/*" onChange={(e) => handleFileUpload(e, 'back')} className="hidden" />
            <input type="file" ref={sizeMaleFileInputRef} accept="image/*" onChange={(e) => handleFileUpload(e, 'sizeMale')} className="hidden" />
            <input type="file" ref={sizeFemaleFileInputRef} accept="image/*" onChange={(e) => handleFileUpload(e, 'sizeFemale')} className="hidden" />

            <form onSubmit={handleSaveCampaignAdmin} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Tytuł Dropu / Koszulki *</label>
                <input 
                  type="text" 
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold focus:outline-none focus:border-blue-500 text-slate-900"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Krótki opis</label>
                <input 
                  type="text" 
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-blue-500 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Cena (PLN) *</label>
                  <input 
                    type="number" 
                    step="0.01"
                    required
                    value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold focus:outline-none focus:border-blue-500 text-slate-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Próg minimalny (osób) *</label>
                  <input 
                    type="number" 
                    min="1"
                    required
                    value={editMinOsob}
                    onChange={(e) => setEditMinOsob(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold focus:outline-none focus:border-blue-500 text-slate-900"
                  />
                </div>
              </div>

              {campaign?.id && (
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Status dropu</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-bold focus:outline-none focus:border-blue-500 text-slate-900"
                  >
                    <option value="aktywny">Aktywny (Można zamawiać)</option>
                    <option value="w_realizacji">W realizacji w szwalni (Zakończono zbieranie)</option>
                    <option value="zakonczony">Zakończony (Rozdane koszulki)</option>
                    <option value="zarchiwizowany">Zarchiwizowany (Przeniesiony na dół do historii)</option>
                    <option value="anulowany">Anulowany (Wykonano zwroty)</option>
                  </select>
                </div>
              )}

              <div className="space-y-1.5 p-3.5 bg-slate-50 rounded-2xl border border-slate-200">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800 block">Zdjęcie Przód (Wizualizacja)</label>
                  <button type="button" onClick={() => frontFileInputRef.current?.click()} className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-[10px] px-3 py-1.5 rounded-xl cursor-pointer">📁 Wybierz z urządzenia</button>
                </div>
                <input type="text" value={editImgFront} onChange={(e) => setEditImgFront(e.target.value)} className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono text-[10px]" />
                {editImgFront && <div className="flex items-center gap-3 pt-1"><img src={editImgFront} alt="Przód" className="w-12 h-12 object-contain rounded-lg border bg-white" /><span className="text-[10px] text-emerald-700 font-bold">✓ Gotowe</span></div>}
              </div>

              <div className="space-y-1.5 p-3.5 bg-slate-50 rounded-2xl border border-slate-200">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800 block">Zdjęcie Tył (Wizualizacja)</label>
                  <button type="button" onClick={() => backFileInputRef.current?.click()} className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-[10px] px-3 py-1.5 rounded-xl cursor-pointer">📁 Wybierz z urządzenia</button>
                </div>
                <input type="text" value={editImgBack} onChange={(e) => setEditImgBack(e.target.value)} className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono text-[10px]" />
                {editImgBack && <div className="flex items-center gap-3 pt-1"><img src={editImgBack} alt="Tył" className="w-12 h-12 object-contain rounded-lg border bg-white" /><span className="text-[10px] text-emerald-700 font-bold">✓ Gotowe</span></div>}
              </div>

              <div className="space-y-1.5 p-3.5 bg-sky-50/60 rounded-2xl border border-sky-200">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-sky-950 block">Tabela Rozmiarów (Męska)</label>
                  <button type="button" onClick={() => sizeMaleFileInputRef.current?.click()} className="bg-sky-600 hover:bg-sky-700 text-white font-bold text-[10px] px-3 py-1.5 rounded-xl cursor-pointer">📁 Wybierz z urządzenia</button>
                </div>
                <input type="text" value={editImgSizeMale} onChange={(e) => setEditImgSizeMale(e.target.value)} className="w-full bg-white border border-sky-200 rounded-xl px-3 py-2 text-slate-900 font-mono text-[10px]" />
                {editImgSizeMale && <div className="flex items-center gap-3 pt-1"><img src={editImgSizeMale} alt="Tabela męska" className="w-12 h-12 object-contain rounded-lg border bg-white" /><span className="text-[10px] text-emerald-700 font-bold">✓ Gotowe</span></div>}
              </div>

              <div className="space-y-1.5 p-3.5 bg-rose-50/60 rounded-2xl border border-rose-200">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-rose-950 block">Tabela Rozmiarów (Damska)</label>
                  <button type="button" onClick={() => sizeFemaleFileInputRef.current?.click()} className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px] px-3 py-1.5 rounded-xl cursor-pointer">📁 Wybierz z urządzenia</button>
                </div>
                <input type="text" value={editImgSizeFemale} onChange={(e) => setEditImgSizeFemale(e.target.value)} className="w-full bg-white border border-rose-200 rounded-xl px-3 py-2 text-slate-900 font-mono text-[10px]" />
                {editImgSizeFemale && <div className="flex items-center gap-3 pt-1"><img src={editImgSizeFemale} alt="Tabela damska" className="w-12 h-12 object-contain rounded-lg border bg-white" /><span className="text-[10px] text-emerald-700 font-bold">✓ Gotowe</span></div>}
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
                <button type="button" onClick={() => setIsEditModalOpen(false)} className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2.5 rounded-xl cursor-pointer">Anuluj</button>
                <button type="submit" disabled={isProcessing} className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black px-6 py-2.5 rounded-xl uppercase tracking-wider cursor-pointer">
                  {isProcessing ? 'Zapisywanie...' : 'Zapisz i Opublikuj'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
