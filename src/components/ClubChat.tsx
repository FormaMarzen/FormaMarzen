"use client";

import React, { useState, useEffect, useRef } from "react";
import { createClient } from "@supabase/supabase-js";
import { authFetch } from '@/lib/authFetch';
import { pobierzListeKlientow } from '@/lib/klienciLista';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const supabase = createClient(supabaseUrl, supabaseAnonKey);

const ADMIN_EMAILS = ["maciejklaput@gmail.com", "maciejklaput@icloud.com"];
const SYSTEM_ID = 5000;

const DEFAULT_GROUP_CATEGORIES = [
  "Ogólne",
  "Odżywiania i Suplementacja",
  "Sport",
  "Wydarzenia i Wyjazdy",
  "Wyzwania",
];

// Ikona SVG dla galerii zdjęć/mediów
const ImageIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
    <circle cx="9" cy="9" r="2" />
    <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
  </svg>
);

// Funkcja kompresji zdjęć w przeglądarce przed wysłaniem (błyskawiczny upload)
const compressImageFile = async (file: File): Promise<File> => {
  if (!file.type.startsWith("image/") || file.type === "image/gif") {
    return file;
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const maxDim = 1600;
        let width = img.width;
        let height = img.height;

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob && blob.size < file.size) {
              const compressed = new File([blob], file.name.replace(/\.[^/.]+$/, ".jpg"), {
                type: "image/jpeg",
                lastModified: Date.now(),
              });
              resolve(compressed);
            } else {
              resolve(file);
            }
          },
          "image/jpeg",
          0.8
        );
      };
      img.onerror = () => resolve(file);
    };
    reader.onerror = () => resolve(file);
  });
};

export default function ClubChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<number | string | null>(null);
  const [secondaryUserId, setSecondaryUserId] = useState<number | string | null>(null);
  const [currentUserName, setCurrentUserName] = useState<string>("");
  const [currentUserAvatar, setCurrentUserAvatar] = useState<string | null>(null);
  const [currentUserEmail, setCurrentUserEmail] = useState<string>("");
  const [isAdmin, setIsAdmin] = useState(false);

  // Regulacja wielkości czcionki w czacie dla osób słabowidzących
  const [fontSizeScale, setFontSizeScale] = useState<"normal" | "large" | "xlarge">("normal");
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);

  // Główne zakładki widoku listy: wyłącznie Prywatne | Grupy
  const [activeTab, setActiveTab] = useState<"direct" | "groups">("direct");
  const [groupFilterTab, setGroupFilterTab] = useState<"my" | "public" | "closed">("my");

  // Rozwijanie sekcji czatów grupowych w zakładce Prywatne
  const [isDirectGroupsExpanded, setIsDirectGroupsExpanded] = useState(false);

  // Zakładka wewnątrz aktywnej rozmowy / grupy: Czat | Zdjęcia | Uczestnicy
  const [chatInsideTab, setChatInsideTab] = useState<"messages" | "media" | "members">("messages");
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);

  // Stan odpowiadania na wiadomość (Swipe-to-Reply)
  const [replyingToMessage, setReplyingToMessage] = useState<any | null>(null);

  // Stan dla menu reakcji / akcji dla konkretnej wiadomości
  const [activeMessageMenuId, setActiveMessageMenuId] = useState<string | null>(null);

  // Podświetlenie wiadomości po kliknięciu w cytat
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | number | null>(null);

  // Menu opcji w nagłówku aktywnej rozmowy (...)
  const [showChatOptionsMenu, setShowChatOptionsMenu] = useState(false);

  // Stan archiwizacji rozmów (tylko dla Admina)
  const [archivedChatIds, setArchivedChatIds] = useState<string[]>([]);
  const [showArchivedDirect, setShowArchivedDirect] = useState(false);
  const [showArchivedGroups, setShowArchivedGroups] = useState(false);

  // Stan przypiętych czatów i grup
  const [pinnedChatIds, setPinnedChatIds] = useState<string[]>([]);

  // Znaczniki czasu usunięcia czatu 1:1 przez użytkownika
  const [deletedDirectChatTimestamps, setDeletedDirectChatTimestamps] = useState<Record<string, number>>({});

  // Kolejność i zarządzanie kategoriami grup
  const [categoriesOrder, setCategoriesOrder] = useState<string[]>(DEFAULT_GROUP_CATEGORIES);
  const [showCategoryManagerModal, setShowCategoryManagerModal] = useState(false);
  const [editingCategoryOldName, setEditingCategoryOldName] = useState<string | null>(null);
  const [editingCategoryNewName, setEditingCategoryNewName] = useState("");
  const [newCategoryInput, setNewCategoryInput] = useState("");

  const [klienci, setKlienci] = useState<any[]>([]);

  // Unifikacja tożsamości Administratora w całym komponencie
  const adminClientIds = klienci
    .filter((k: any) => ADMIN_EMAILS.includes(k.email) || Number(k.id) === SYSTEM_ID || Number(k.id) === 999999999)
    .map((k: any) => String(k.id));
  const allAdminIds = Array.from(new Set([...adminClientIds, "999999999", String(SYSTEM_ID)]));

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<any | null>(null);

  // Referencje zapobiegające wyścigom asynchronicznym
  const selectedGroupRef = useRef<any>(null);
  const selectedUserRef = useRef<any>(null);

  useEffect(() => {
    selectedGroupRef.current = selectedGroup;
  }, [selectedGroup]);

  useEffect(() => {
    selectedUserRef.current = selectedUser;
  }, [selectedUser]);

  const [messages, setMessages] = useState<any[]>([]);
  const [groupMessages, setGroupMessages] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);

  const [newMessage, setNewMessage] = useState("");

  // Płynny scroll i stabilizacja lądowania na dole
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesContentRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const hasScrolledToBottomChatIdRef = useRef<string | null>(null);
  const isUserTouchingRef = useRef<boolean>(false);
  const keepPinnedToBottomRef = useRef<boolean>(true);

  // Flaga zapobiegająca wielokrotnemu sprawdzaniu urodzin w tej samej sesji
  const birthdayCheckRanRef = useRef<boolean>(false);

  // Zapobieganie niepotrzebnym re-renderom przy identycznych danych z pollingu
  const lastGroupMsgSignatureRef = useRef<string>("");
  const lastDirectMsgSignatureRef = useRef<string>("");

  // Wskaźnik pisania na żywo (Typing Indicator)
  const [typingUsers, setTypingUsers] = useState<{ [key: string]: { name: string; timestamp: number } }>({});
  const typingTimeoutRef = useRef<{ [key: string]: NodeJS.Timeout }>({});
  const lastTypingSentTimeRef = useRef<number>(0);
  const realtimeChannelRef = useRef<any>(null);

  // Obsługa wielu załączników jednocześnie (Multi-upload zdjęć)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<{ url: string; name: string; type: string }[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Modale Administratora / Grupy
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcastMessage, setBroadcastMessage] = useState("");
  const [isSendingBroadcast, setIsSendingBroadcast] = useState(false);

  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupCategory, setNewGroupCategory] = useState("Ogólne");
  const [newGroupType, setNewGroupType] = useState<"publiczna" | "zamknieta">("zamknieta");
  const [newGroupIcon, setNewGroupIcon] = useState("🏋️‍♂️");
  const [selectedGroupMembers, setSelectedGroupMembers] = useState<(number | string)[]>([]);
  const [groupMemberSearchQuery, setGroupMemberSearchQuery] = useState("");
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);

  // Modal edycji grupy
  const [showEditGroupModal, setShowEditGroupModal] = useState(false);
  const [editGroupName, setEditGroupName] = useState("");
  const [editGroupCategory, setEditGroupCategory] = useState("Ogólne");
  const [editGroupIcon, setEditGroupIcon] = useState("");

  // Modal zapraszania członków
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteSearchQuery, setInviteSearchQuery] = useState("");
  const [selectedInviteMembers, setSelectedInviteMembers] = useState<(number | string)[]>([]);

  // Przeciąganie dymka
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const elementStartPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hasMovedRef = useRef<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Płynne przewijanie do samego dołu
  const scrollToBottom = (smooth = true) => {
    const container = messagesScrollRef.current;
    if (!container) return;
    if (smooth) {
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
    } else {
      container.scrollTop = container.scrollHeight;
    }
    isNearBottomRef.current = true;
    setShowScrollBottomBtn(false);
  };

  // Przewijanie do cytowanej wiadomości wewnątrz kontenera
  const scrollToMessage = (msgId: string | number) => {
    const container = messagesScrollRef.current;
    const el = document.getElementById(`msg-bubble-${msgId}`);
    if (container && el) {
      const topPos = el.offsetTop - 70;
      container.scrollTo({ top: Math.max(0, topPos), behavior: "smooth" });
      setHighlightedMessageId(msgId);
      setTimeout(() => setHighlightedMessageId(null), 2500);
    }
  };

  // Śledzenie przewijania użytkownika
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    const isBottom = distanceToBottom < 80;
    isNearBottomRef.current = isBottom;
    if (!isBottom && isUserTouchingRef.current) {
      keepPinnedToBottomRef.current = false;
    }
    const shouldShow = !isBottom && target.scrollHeight > target.clientHeight + 100;
    setShowScrollBottomBtn((prev) => (prev !== shouldShow ? shouldShow : prev));
  };

  // 1. NIEZAWODNE LĄDOWANIE NA SAMYM DOLE (OBSŁUGA RENDEROWANIA KART W DOM PRZEZ RESIZEOBSERVER + TIMERY)
  useEffect(() => {
    if (!isOpen || (!selectedUser && !selectedGroup)) {
      hasScrolledToBottomChatIdRef.current = null;
      keepPinnedToBottomRef.current = false;
      return;
    }

    const currentChatId = selectedGroup ? `g_${selectedGroup.id}` : selectedUser ? `u_${selectedUser.id}` : null;
    if (!currentChatId) return;

    keepPinnedToBottomRef.current = true;

    const container = messagesScrollRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
      isNearBottomRef.current = true;
      setShowScrollBottomBtn(false);
    }

    const timer1 = setTimeout(() => {
      if (container && keepPinnedToBottomRef.current && !isUserTouchingRef.current) {
        container.scrollTop = container.scrollHeight;
        setShowScrollBottomBtn(false);
        isNearBottomRef.current = true;
      }
    }, 40);

    const timer2 = setTimeout(() => {
      if (container && keepPinnedToBottomRef.current && !isUserTouchingRef.current) {
        container.scrollTop = container.scrollHeight;
        setShowScrollBottomBtn(false);
        isNearBottomRef.current = true;
      }
    }, 120);

    const timer3 = setTimeout(() => {
      if (container && keepPinnedToBottomRef.current && !isUserTouchingRef.current) {
        container.scrollTop = container.scrollHeight;
        setShowScrollBottomBtn(false);
        isNearBottomRef.current = true;
      }
    }, 300);

    const timer4 = setTimeout(() => {
      if (container && keepPinnedToBottomRef.current && !isUserTouchingRef.current) {
        container.scrollTop = container.scrollHeight;
        setShowScrollBottomBtn(false);
        isNearBottomRef.current = true;
        hasScrolledToBottomChatIdRef.current = currentChatId;
      }
      keepPinnedToBottomRef.current = false;
    }, 800);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      clearTimeout(timer4);
    };
  }, [isOpen, selectedUser?.id, selectedGroup?.id]);

  // Śledzenie zmian wysokości kafelków wiadomości (ResizeObserver)
  useEffect(() => {
    const contentEl = messagesContentRef.current;
    const scrollEl = messagesScrollRef.current;
    if (!contentEl || !scrollEl) return;

    const resizeObserver = new ResizeObserver(() => {
      if ((keepPinnedToBottomRef.current || isNearBottomRef.current) && !isUserTouchingRef.current) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
        setShowScrollBottomBtn(false);
        isNearBottomRef.current = true;
      }
    });

    resizeObserver.observe(contentEl);
    return () => resizeObserver.disconnect();
  }, [isOpen, selectedUser?.id, selectedGroup?.id, messages.length, groupMessages.length]);

  const getGroupMembersCount = (group: any): number => {
    if (!group) return 0;
    let raw = group.czlonkowie_ids;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = [];
      }
    }
    if (!Array.isArray(raw)) raw = [];
    return new Set(raw.map(String)).size;
  };

  useEffect(() => {
    if (!currentUserId) return;
    const uid = secondaryUserId || currentUserId;

    const savedFontSize = localStorage.getItem(`chat_font_size_scale_${uid}`) || localStorage.getItem("chat_font_size_scale");
    if (savedFontSize === "normal" || savedFontSize === "large" || savedFontSize === "xlarge") {
      setFontSizeScale(savedFontSize);
    }

    const savedActiveTab = localStorage.getItem(`chat_last_tab_${uid}`);
    if (savedActiveTab === "direct" || savedActiveTab === "groups") {
      setActiveTab(savedActiveTab);
    } else {
      setActiveTab("direct");
    }

    const savedArchived = localStorage.getItem(`chat_archived_${uid}`);
    if (savedArchived) {
      try {
        setArchivedChatIds(JSON.parse(savedArchived));
      } catch {
        setArchivedChatIds([]);
      }
    }

    const savedPinned = localStorage.getItem(`chat_pinned_${uid}`);
    if (savedPinned) {
      try {
        setPinnedChatIds(JSON.parse(savedPinned));
      } catch {
        setPinnedChatIds([]);
      }
    }

    const savedDeleted = localStorage.getItem(`chat_deleted_${uid}`);
    if (savedDeleted) {
      try {
        setDeletedDirectChatTimestamps(JSON.parse(savedDeleted));
      } catch {
        setDeletedDirectChatTimestamps({});
      }
    }

    const savedOrder = localStorage.getItem("group_categories_order");
    if (savedOrder) {
      try {
        setCategoriesOrder(JSON.parse(savedOrder));
      } catch {
        setCategoriesOrder(DEFAULT_GROUP_CATEGORIES);
      }
    }
  }, [currentUserId, secondaryUserId]);

  const handleSetFontSize = (scale: "normal" | "large" | "xlarge") => {
    setFontSizeScale(scale);
    const uid = secondaryUserId || currentUserId;
    if (uid) {
      localStorage.setItem(`chat_font_size_scale_${uid}`, scale);
    }
    localStorage.setItem("chat_font_size_scale", scale);
    setShowSettingsMenu(false);
  };

  const getChatTextClass = (type: "message" | "meta" | "header" = "message") => {
    if (type === "message") {
      if (fontSizeScale === "xlarge") return "text-[15px] sm:text-[16px] leading-relaxed";
      if (fontSizeScale === "large") return "text-[13.5px] sm:text-[14.5px] leading-relaxed";
      return "text-xs sm:text-[13px] leading-relaxed";
    }
    if (type === "meta") {
      if (fontSizeScale === "xlarge") return "text-[11px] sm:text-xs";
      if (fontSizeScale === "large") return "text-[10px] sm:text-[11px]";
      return "text-[9px] sm:text-[10px]";
    }
    if (type === "header") {
      if (fontSizeScale === "xlarge") return "text-sm sm:text-base font-black";
      if (fontSizeScale === "large") return "text-xs sm:text-sm font-black";
      return "text-xs font-bold";
    }
    return "text-xs";
  };

  const handleTabChange = (tab: "direct" | "groups") => {
    setActiveTab(tab);
    const uid = secondaryUserId || currentUserId;
    if (uid) {
      localStorage.setItem(`chat_last_tab_${uid}`, tab);
    }
  };

  const toggleArchiveChat = (id: string | number, type: "direct" | "group", e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isAdmin) return;
    const key = `${type}_${id}`;
    const uid = secondaryUserId || currentUserId;
    const isCurrentlyArchived = archivedChatIds.includes(key);

    const updated = isCurrentlyArchived
      ? archivedChatIds.filter((k) => k !== key)
      : [...archivedChatIds, key];

    setArchivedChatIds(updated);
    if (uid) {
      localStorage.setItem(`chat_archived_${uid}`, JSON.stringify(updated));
    }
  };

  const handleDeleteDirectChat = (targetUserId: string | number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const confirmed = confirm("Czy na pewno chcesz usunąć tę rozmowę z listy? Wątek pojawi się ponownie po otrzymaniu nowej wiadomości.");
    if (!confirmed) return;

    const uid = secondaryUserId || currentUserId;
    const targetKey = String(targetUserId);
    const updated = {
      ...deletedDirectChatTimestamps,
      [targetKey]: Date.now(),
    };

    setDeletedDirectChatTimestamps(updated);
    if (uid) {
      localStorage.setItem(`chat_deleted_${uid}`, JSON.stringify(updated));
    }

    if (selectedUserRef.current && String(selectedUserRef.current.id) === targetKey) {
      handleExitCurrentChat();
    }
    setShowChatOptionsMenu(false);
  };

  const togglePinChat = (id: string | number, type: "direct" | "group", e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const key = `${type}_${id}`;
    const uid = secondaryUserId || currentUserId;
    const isCurrentlyPinned = pinnedChatIds.includes(key);

    const updated = isCurrentlyPinned
      ? pinnedChatIds.filter((k) => k !== key)
      : [...pinnedChatIds, key];

    setPinnedChatIds(updated);
    if (uid) {
      localStorage.setItem(`chat_pinned_${uid}`, JSON.stringify(updated));
    }
  };

  const handleExitCurrentChat = (e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    selectedGroupRef.current = null;
    selectedUserRef.current = null;
    setSelectedUser(null);
    setSelectedGroup(null);
    setChatInsideTab("messages");
    setActiveMessageMenuId(null);
    setShowChatOptionsMenu(false);
    setShowSettingsMenu(false);
    setReplyingToMessage(null);
    setTypingUsers({});
    setSelectedFiles([]);
    setFilePreviews([]);
    hasScrolledToBottomChatIdRef.current = null;
    keepPinnedToBottomRef.current = false;
  };

  const handleCloseChat = () => {
    setIsOpen(false);
    selectedGroupRef.current = null;
    selectedUserRef.current = null;
    setSelectedUser(null);
    setSelectedGroup(null);
    setSelectedFiles([]);
    setFilePreviews([]);
    setChatInsideTab("messages");
    setFullscreenImage(null);
    setActiveMessageMenuId(null);
    setShowInviteModal(false);
    setShowCategoryManagerModal(false);
    setShowChatOptionsMenu(false);
    setShowSettingsMenu(false);
    setReplyingToMessage(null);
    setTypingUsers({});
    hasScrolledToBottomChatIdRef.current = null;
    keepPinnedToBottomRef.current = false;
  };

  const handleMoveCategory = (index: number, direction: "up" | "down") => {
    const newOrder = [...categoriesOrder];
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newOrder.length) return;

    const temp = newOrder[index];
    newOrder[index] = newOrder[targetIndex];
    newOrder[targetIndex] = temp;

    setCategoriesOrder(newOrder);
    localStorage.setItem("group_categories_order", JSON.stringify(newOrder));
  };

  const handleRenameCategory = async (oldName: string, newName: string) => {
    if (!newName.trim() || oldName === newName.trim()) {
      setEditingCategoryOldName(null);
      return;
    }
    const trimmedNew = newName.trim();

    try {
      const { error } = await supabase
        .from("czat_grupy")
        .update({ kategoria: trimmedNew })
        .eq("kategoria", oldName);

      if (error && !error.message?.includes("kategoria")) {
        alert("Błąd podczas aktualizacji nazwy kategorii w bazie: " + error.message);
        return;
      }

      const updatedOrder = categoriesOrder.map((c) => (c === oldName ? trimmedNew : c));
      setCategoriesOrder(updatedOrder);
      localStorage.setItem("group_categories_order", JSON.stringify(updatedOrder));

      setEditingCategoryOldName(null);
      setEditingCategoryNewName("");
      fetchGroupsAndTrainings();
    } catch (err) {
      console.error("Błąd edycji kategorii:", err);
    }
  };

  const handleAddNewCategory = () => {
    const trimmed = newCategoryInput.trim();
    if (!trimmed) return;
    if (!categoriesOrder.includes(trimmed)) {
      const updated = [...categoriesOrder, trimmed];
      setCategoriesOrder(updated);
      localStorage.setItem("group_categories_order", JSON.stringify(updated));
    }
    setNewCategoryInput("");
  };

  const handleDeleteCategoryFromList = (catName: string) => {
    if (catName === "Ogólne") {
      alert("Nie można usunąć domyślnej kategorii 'Ogólne'.");
      return;
    }
    const updated = categoriesOrder.filter((c) => c !== catName);
    setCategoriesOrder(updated);
    localStorage.setItem("group_categories_order", JSON.stringify(updated));
  };

  const handleDeleteGroup = async (groupId: string | number, groupName: string, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    if (!isAdmin) return;

    const isConfirmed = confirm(`Czy na pewno chcesz bezpowrotnie usunąć grupę "${groupName}" oraz wszystkie jej wiadomości?`);
    if (!isConfirmed) return;

    try {
      await supabase.from("czat_wiadomosci").delete().eq("grupa_id", groupId);
      const { error } = await supabase.from("czat_grupy").delete().eq("id", groupId);
      if (error) {
        alert("Błąd podczas usuwania grupy: " + error.message);
        return;
      }

      const key = `group_${groupId}`;
      const uid = secondaryUserId || currentUserId;
      const newPinned = pinnedChatIds.filter((k) => k !== key);
      const newArchived = archivedChatIds.filter((k) => k !== key);
      setPinnedChatIds(newPinned);
      setArchivedChatIds(newArchived);
      if (uid) {
        localStorage.setItem(`chat_pinned_${uid}`, JSON.stringify(newPinned));
        localStorage.setItem(`chat_archived_${uid}`, JSON.stringify(newArchived));
      }

      if (selectedGroupRef.current?.id === groupId) {
        handleExitCurrentChat();
      }
      setShowEditGroupModal(false);
      setShowChatOptionsMenu(false);
      fetchGroupsAndTrainings();
    } catch (err) {
      console.error("Błąd usuwania grupy:", err);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const handleResize = () => {
        setPosition((prev) => {
          if (!prev) return prev;
          const maxX = window.innerWidth - 70;
          const maxY = window.innerHeight - 70;
          return {
            x: Math.min(Math.max(10, prev.x), Math.max(10, maxX)),
            y: Math.min(Math.max(10, prev.y), Math.max(10, maxY)),
          };
        });
      };

      window.addEventListener("resize", handleResize);

      const savedPos = localStorage.getItem("chat_bubble_pos");
      if (savedPos) {
        try {
          const parsed = JSON.parse(savedPos);
          const maxX = window.innerWidth - 70;
          const maxY = window.innerHeight - 70;
          setPosition({
            x: Math.min(Math.max(10, parsed.x), Math.max(10, maxX)),
            y: Math.min(Math.max(10, parsed.y), Math.max(10, maxY)),
          });
          return () => window.removeEventListener("resize", handleResize);
        } catch {}
      }
      setPosition({
        x: Math.max(10, window.innerWidth - 80),
        y: Math.max(10, window.innerHeight - 80),
      });

      return () => window.removeEventListener("resize", handleResize);
    }
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest(".no-drag")) return;

    setIsDragging(true);
    hasMovedRef.current = false;
    dragStartPos.current = { x: e.clientX, y: e.clientY };

    if (position) {
      elementStartPos.current = { ...position };
    } else {
      const rect = e.currentTarget.getBoundingClientRect();
      elementStartPos.current = { x: rect.left, y: rect.top };
    }

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isDragging) return;

    const deltaX = e.clientX - dragStartPos.current.x;
    const deltaY = e.clientY - dragStartPos.current.y;

    if (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4) {
      hasMovedRef.current = true;
    }

    let newX = elementStartPos.current.x + deltaX;
    let newY = elementStartPos.current.y + deltaY;

    const maxX = window.innerWidth - 65;
    const maxY = window.innerHeight - 65;

    newX = Math.min(Math.max(10, newX), maxX);
    newY = Math.min(Math.max(10, newY), maxY);

    setPosition({ x: newX, y: newY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isDragging) return;
    setIsDragging(false);

    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}

    if (position) {
      localStorage.setItem("chat_bubble_pos", JSON.stringify(position));
    }

    if (!hasMovedRef.current) {
      if (isOpen) {
        handleCloseChat();
      } else {
        selectedGroupRef.current = null;
        selectedUserRef.current = null;
        setSelectedUser(null);
        setSelectedGroup(null);
        setChatInsideTab("messages");
        hasScrolledToBottomChatIdRef.current = null;
        setIsOpen(true);
      }
    }
  };

  const updateLastSeen = async (userId: number | string) => {
    if (!userId || Number(userId) === SYSTEM_ID || Number(userId) === 999999999) return;
    try {
      await supabase
        .from("klienci")
        .update({ last_seen: new Date().toISOString() })
        .eq("id", userId);
    } catch (err) {
      console.error("Błąd aktualizacji last_seen:", err);
    }
  };

  useEffect(() => {
    if (!currentUserId) return;
    const actualId = secondaryUserId || currentUserId;
    updateLastSeen(actualId);

    const interval = setInterval(() => {
      updateLastSeen(actualId);
    }, 60000);

    return () => clearInterval(interval);
  }, [currentUserId, secondaryUserId]);

  // OBSŁUGA MULTI-DEVICE PUSH (TELEFON + TABLET + KOMPUTER) Z OBSŁUGĄ DEEP LINKINGU
  const sendChatPushNotification = async (
    recipientId: number | string | undefined | null,
    senderName: string,
    messageText: string,
    customUrl?: string
  ) => {
    try {
      if (!recipientId || recipientId === "undefined" || recipientId === "null") return;
      const senderId = secondaryUserId || currentUserId;

      if (
        String(recipientId) === String(senderId) ||
        String(recipientId) === String(currentUserId)
      ) {
        return;
      }

      const parsedNum = Number(recipientId);

      // PRYWATNOŚĆ: o odbiorcy tylko dane z listy klubowiczów (e-mail jest w niej wyłącznie dla kont klubu);
      // urządzenia odbiorcy wyszukuje serwer po numerze klubowicza (clientIds)
      const targetClientData: any = ((await pobierzListeKlientow(supabase as any, [recipientId])) || [])[0] || null;

      const recipientEmail = (targetClientData?.["E-mail"] || targetClientData?.email || "").toLowerCase().trim();
      const isTargetAdmin =
        parsedNum === 999999999 ||
        parsedNum === SYSTEM_ID ||
        ADMIN_EMAILS.includes(recipientEmail) ||
        (secondaryUserId && String(recipientId) === String(secondaryUserId));

      if (parsedNum === SYSTEM_ID && isAdmin) return;

      const subscriptions: any[] = [];

      const addSub = (sub: any) => {
        if (!sub) return;
        if (Array.isArray(sub)) {
          sub.forEach(addSub);
          return;
        }
        if (typeof sub === "string") {
          try {
            const parsed = JSON.parse(sub);
            addSub(parsed);
          } catch {}
          return;
        }
        if (sub && sub.endpoint) {
          subscriptions.push(sub);
        }
      };

      if (isTargetAdmin) {
        const { data: adminSubs } = await supabase
          .from("push_subscriptions")
          .select("subscription")
          .or("role.eq.admin,role.eq.administrator");

        if (adminSubs) {
          adminSubs.forEach((s: any) => addSub(s.subscription));
        }

        const { data: adminClients } = await (supabase.from("klienci") as any)
          .select('push_subscription, "E-mail"')
          .in('"E-mail"', ADMIN_EMAILS);

        if (adminClients) {
          adminClients.forEach((c: any) => addSub(c.push_subscription));
        }
      } else {
        if (targetClientData?.push_subscription) {
          addSub(targetClientData.push_subscription);
        }

        const { data: clientSubs } = await supabase
          .from("push_subscriptions")
          .select("subscription")
          .or(`client_id.eq.${recipientId},user_id.eq.${recipientId}`);

        if (clientSubs) {
          clientSubs.forEach((s: any) => addSub(s.subscription));
        }
      }

      const uniqueSubsMap = new Map();
      subscriptions.forEach((sub) => {
        if (sub && sub.endpoint) {
          uniqueSubsMap.set(sub.endpoint, sub);
        }
      });
      const finalSubscriptions = Array.from(uniqueSubsMap.values());

      // Do administratora: serwer sam dołącza urządzenia administratorów (tabela push_subscriptions jest dostępna tylko dla serwera);
      // do klubowicza: serwer wyszukuje jego urządzenia po numerze (clientIds)

      const previewText = messageText.length > 80 ? `${messageText.slice(0, 77)}...` : messageText;
      const targetUrl = customUrl || (senderId ? `/?chat_user=${senderId}` : "/");

      await authFetch("/api/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isTargetAdmin ? { sendToAdmins: true } : { clientIds: [parsedNum] }),
          subscriptions: finalSubscriptions,
          payload: {
            title: `Wiadomość od: ${senderName}`,
            body: previewText,
            url: targetUrl,
          },
        }),
      });
    } catch (err) {
      console.error("Błąd podczas bezpiecznego wysyłania powiadomienia Push:", err);
    }
  };

  // MULTI-DEVICE PUSH DLA CZATÓW GRUPOWYCH Z OBSŁUGĄ DEEP LINKINGU
  const sendGroupPushNotification = async (
    groupId: string,
    senderId: string,
    senderName: string,
    groupName: string,
    messageText: string
  ) => {
    try {
      let recipientIds: string[] = [];

      const { data: groupData } = await supabase
        .from("czat_grupy")
        .select("czlonkowie_ids, wyciszeni_ids, zbanowani_ids")
        .eq("id", groupId)
        .single();

      if (groupData) {
        let rawMembers = groupData.czlonkowie_ids;
        if (typeof rawMembers === "string") {
          try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = []; }
        }
        const members = Array.isArray(rawMembers) ? rawMembers.map(String) : [];
        const muted = Array.isArray(groupData.wyciszeni_ids) ? groupData.wyciszeni_ids.map(String) : [];
        const banned = Array.isArray(groupData.zbanowani_ids) ? groupData.zbanowani_ids.map(String) : [];
        recipientIds = members.filter((id) => id && !muted.includes(id) && !banned.includes(id));
      }

      recipientIds = recipientIds.filter(
        (id) => id && id !== String(senderId) && id !== String(currentUserId)
      );
      if (recipientIds.length === 0) return;

      const subscriptions: any[] = [];
      const addSub = (sub: any) => {
        if (!sub) return;
        if (Array.isArray(sub)) {
          sub.forEach(addSub);
          return;
        }
        if (typeof sub === "string") {
          try {
            const parsed = JSON.parse(sub);
            addSub(parsed);
          } catch {}
          return;
        }
        if (sub && sub.endpoint) {
          subscriptions.push(sub);
        }
      };

      const { data: clients } = (await (supabase.from("klienci") as any)
        .select('id, push_subscription, "E-mail"')
        .in("id", recipientIds)) as { data: any[] };

      if (clients) {
        clients.forEach((c: any) => addSub(c.push_subscription));
      }

      const { data: pushSubs } = await supabase
        .from("push_subscriptions")
        .select("subscription")
        .or(`client_id.in.(${recipientIds.join(",")}),user_id.in.(${recipientIds.join(",")})`);

      if (pushSubs) {
        pushSubs.forEach((s: any) => addSub(s.subscription));
      }

      const uniqueSubsMap = new Map();
      subscriptions.forEach((sub) => {
        if (sub && sub.endpoint) {
          uniqueSubsMap.set(sub.endpoint, sub);
        }
      });
      const finalSubscriptions = Array.from(uniqueSubsMap.values());

      // urządzenia pozostałych członków grupy wyszukuje serwer po ich numerach (clientIds)
      const previewText = messageText.length > 80 ? `${messageText.slice(0, 77)}...` : messageText;
      const targetUrl = `/?chat_group=${groupId}`;

      await authFetch("/api/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientIds: recipientIds,
          subscriptions: finalSubscriptions,
          payload: {
            title: `${groupName} (${senderName})`,
            body: previewText,
            url: targetUrl,
          },
        }),
      });
    } catch (err) {
      console.error("Błąd wysyłki push grupowego:", err);
    }
  };

  // AUTOMATYCZNE WYSYŁANIE ŻYCZEŃ URODZINOWYCH Z RABATEM -20% W DNIU URODZIN (RANO)
  const checkAndSendDailyBirthdays = async (clientsList: any[]) => {
    if (birthdayCheckRanRef.current || !clientsList || clientsList.length === 0) return;
    birthdayCheckRanRef.current = true;

    const today = new Date();
    const currentDay = today.getDate();
    const currentMonth = today.getMonth() + 1; // 1-12
    const currentYear = today.getFullYear();

    const birthdayClients = clientsList.filter((c: any) => {
      if (!c || Number(c.id) === SYSTEM_ID || Number(c.id) === 999999999) return false;
      const rawDate = c["Data urodzenia"] || c.data_urodzenia || c.birthDate || c.birth_date || c.urodziny;
      if (!rawDate) return false;

      try {
        let bDay: number | null = null;
        let bMonth: number | null = null;

        if (typeof rawDate === "string") {
          if (rawDate.includes("-")) {
            const parts = rawDate.split("-");
            if (parts[0].length === 4) {
              bMonth = parseInt(parts[1], 10);
              bDay = parseInt(parts[2], 10);
            } else {
              bDay = parseInt(parts[0], 10);
              bMonth = parseInt(parts[1], 10);
            }
          } else if (rawDate.includes(".")) {
            const parts = rawDate.split(".");
            bDay = parseInt(parts[0], 10);
            bMonth = parseInt(parts[1], 10);
          }
        } else if (rawDate instanceof Date) {
          bDay = rawDate.getDate();
          bMonth = rawDate.getMonth() + 1;
        }

        return bDay === currentDay && bMonth === currentMonth;
      } catch {
        return false;
      }
    });

    if (birthdayClients.length === 0) return;

    for (const client of birthdayClients) {
      try {
        const { data: existingMsg } = await supabase
          .from("czat_wiadomosci")
          .select("id, created_at")
          .eq("odbiorca_id", client.id)
          .like("tresc", "%okazji urodzin%")
          .gte("created_at", `${currentYear}-01-01T00:00:00.000Z`)
          .limit(1);

        if (!existingMsg || existingMsg.length === 0) {
          const birthdayText = "🎂 Wszystkiego najlepszego z okazji urodzin od całego zespołu FORMA MARZEŃ! 🎉 Z tej okazji przygotowaliśmy dla Ciebie specjalny prezent: 20% rabatu na zakup lub przedłużenie karnetu (do jednorazowego wykorzystania w ciągu 5 dni). Rabat nalicza się automatycznie w Twoim panelu!";

          const birthdayPayload: any = {
            nadawca_id: SYSTEM_ID,
            nadawca_nazwa: "Forma Marzeń",
            nadawca_avatar: null,
            odbiorca_id: client.id,
            grupa_id: null,
            tresc: birthdayText,
            attachment_url: null,
            attachment_type: null,
            attachment_name: null,
            przeczytana: false,
            przeczytana_at: null,
            przypinana: false,
            reakcje: {},
            nadawca_rola: "system",
          };

          const { data: insertedData, error: insertError } = await supabase
            .from("czat_wiadomosci")
            .insert([birthdayPayload])
            .select();

          if (!insertError && insertedData && insertedData.length > 0) {
            sendChatPushNotification(
              client.id,
              "Forma Marzeń",
              "🎂 Wszystkiego najlepszego z okazji urodzin! Odbierz swój prezent: 20% rabatu na karnet 🎉",
              "/?tab=karnet"
            );

            setMessages((prev) => {
              const map = new Map();
              prev.forEach((m) => map.set(m.id, m));
              map.set(insertedData[0].id, insertedData[0]);
              return Array.from(map.values()).sort(
                (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
              );
            });
          }
        }
      } catch (err) {
        console.error("Błąd automatycznej wysyłki życzeń urodzinowych:", err);
      }
    }
  };

  useEffect(() => {
    const initUser = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userEmail = (session?.user?.email || "").toLowerCase().trim();

      if (!userEmail) return;

      setCurrentUserEmail(userEmail);
      const adminLogged = ADMIN_EMAILS.includes(userEmail);
      setIsAdmin(adminLogged);

      // PRYWATNOŚĆ: do listy rozmówców potrzebne są tylko imię, nazwisko, e-mail, zdjęcie i „ostatnio online”
      // (wcześniej pobierane były pełne profile wszystkich klientów: telefony, portfele, karnety…)
      // (e-mail innych osób tylko dla kont obsługi klubu – funkcja klienci_lista)
      const klienciData = ((await pobierzListeKlientow(supabase as any)) ?? ((await (supabase.from("klienci") as any)
        .select('id, "Imię", "Nazwisko", "E-mail", "avatarUrl", last_seen')
        .order("id", { ascending: false })
        .limit(5000)).data as any[] | null))?.slice().sort((a: any, b: any) => Number(b.id) - Number(a.id));

      if (klienciData) {
        const enriched = klienciData.map((c: any) => ({
          id: c.id,
          firstName: c.Imię || c.firstName || "",
          lastName: c.Nazwisko || c.lastName || "",
          name: `${c.Imię || c.firstName || ""} ${c.Nazwisko || c.lastName || ""}`.trim() || c["E-mail"] || "Klubowicz",
          email: (c["E-mail"] || c.email || "").toLowerCase().trim(),
          avatar: c.avatarUrl || c.avatar || null,
          last_seen: c.last_seen || null,
          isSystem: Number(c.id) === SYSTEM_ID,
          birthDate: c["Data urodzenia"] || c.data_urodzenia || c.birthDate || c.birth_date || c.urodziny || null,
        }));

        const hasSystemAccount = enriched.some((c: any) => Number(c.id) === SYSTEM_ID);
        const allUsers = hasSystemAccount
          ? enriched
          : [
              {
                id: SYSTEM_ID,
                firstName: "Forma",
                lastName: "Marzeń",
                name: "Forma Marzeń (System)",
                email: "system@formamarzen.pl",
                avatar: null,
                last_seen: null,
                isSystem: true,
                birthDate: null,
              },
              ...enriched,
            ];

        setKlienci(allUsers);

        // Automatyczne poranne sprawdzenie solenizantów i wysyłka wiadomości z odznaką/rabatem
        checkAndSendDailyBirthdays(allUsers);

        const myProfiles = enriched.filter((c: any) => c.email === userEmail);
        const primaryProfile = myProfiles[0];

        if (adminLogged) {
          setCurrentUserId(999999999);
          setCurrentUserName("Maciej Kłaput (Admin)");
          setCurrentUserAvatar(null);

          const maciejClient = enriched.find(
            (c: any) =>
              ADMIN_EMAILS.includes(c.email) ||
              c.name.toLowerCase().includes("maciej kłaput")
          );
          if (maciejClient) {
            setSecondaryUserId(maciejClient.id);
            updateLastSeen(maciejClient.id);
          }
        } else if (primaryProfile) {
          setCurrentUserId(primaryProfile.id);
          if (myProfiles.length > 1) {
            setSecondaryUserId(myProfiles[1].id);
          }
          setCurrentUserName(primaryProfile.name);
          setCurrentUserAvatar(primaryProfile.avatar);
          updateLastSeen(primaryProfile.id);
        }
      }
    };

    initUser();
  }, []);
  // OBSŁUGA DEEP LINKINGU – AUTOMATYCZNE OTWIERANIE KONKRETNEGO CZATU PO KLIKNIĘCIU W POWIADOMIENIE PUSH
  useEffect(() => {
    if (typeof window === "undefined" || klienci.length === 0) return;

    const params = new URLSearchParams(window.location.search);
    const chatUserId = params.get("chat_user");
    const chatGroupId = params.get("chat_group");

    if (chatGroupId && groups.length > 0) {
      const targetGroup = groups.find((g: any) => String(g.id) === String(chatGroupId));
      if (targetGroup) {
        setIsOpen(true);
        selectedGroupRef.current = targetGroup;
        setSelectedGroup(targetGroup);
        setSelectedUser(null);
        selectedUserRef.current = null;
        setChatInsideTab("messages");
        hasScrolledToBottomChatIdRef.current = null;
        keepPinnedToBottomRef.current = true;

        const newUrl = window.location.pathname;
        window.history.replaceState({}, "", newUrl);
      }
    } else if (chatUserId) {
      const targetUser = klienci.find((k: any) => String(k.id) === String(chatUserId));
      if (targetUser) {
        setIsOpen(true);
        selectedUserRef.current = targetUser;
        setSelectedUser(targetUser);
        setSelectedGroup(null);
        selectedGroupRef.current = null;
        fetchDirectMessages(targetUser);
        setChatInsideTab("messages");
        hasScrolledToBottomChatIdRef.current = null;
        keepPinnedToBottomRef.current = true;

        const newUrl = window.location.pathname;
        window.history.replaceState({}, "", newUrl);
      }
    }
  }, [klienci, groups]);

  const fetchGroupsAndTrainings = async () => {
    if (!currentUserId) return;
    try {
      const { data: groupsData } = await supabase
        .from("czat_grupy")
        .select("*")
        .order("created_at", { ascending: false });

      if (groupsData) {
        setGroups(groupsData);
        if (selectedGroupRef.current) {
          const freshSelected = groupsData.find((g: any) => g.id === selectedGroupRef.current.id);
          if (freshSelected) {
            setSelectedGroup(freshSelected);
          }
        }
      }
    } catch (err) {
      console.error("Błąd pobierania grup:", err);
    }
  };

  const fetchGroupMessages = async (groupId?: string | number) => {
    const targetGroupId = groupId || selectedGroupRef.current?.id;
    if (!targetGroupId) return;
    try {
      const { data, error } = await supabase
        .from("czat_wiadomosci")
        .select("*")
        .eq("grupa_id", targetGroupId)
        .order("created_at", { ascending: false })
        .limit(2000);

      if (!error && data) {
        const signature = data.length > 0
          ? `${data.length}_${data[0].id}_${data[0].przeczytana ? "1" : "0"}_${data.reduce((acc, m) => acc + (m.reakcje ? Object.keys(m.reakcje).length : 0), 0)}`
          : "empty";

        if (lastGroupMsgSignatureRef.current === signature) {
          return;
        }
        lastGroupMsgSignatureRef.current = signature;
        setGroupMessages([...data].reverse());
      }
    } catch (err) {
      console.error("Błąd pobierania wiadomości grupy:", err);
    }
  };

  // POBIERANIE PEŁNEJ HISTORII DEDYKOWANEJ DLA OTWARTEJ ROZMOWY 1:1
  const fetchDirectMessages = async (targetUser: any) => {
    if (!currentUserId || !targetUser) return;
    try {
      const myIds = [
        String(currentUserId),
        secondaryUserId ? String(secondaryUserId) : null,
        isAdmin ? String(SYSTEM_ID) : null,
        isAdmin ? "999999999" : null,
      ].filter(Boolean);

      const isSys = Number(targetUser.id) === SYSTEM_ID;
      const isTargetAdmin =
        allAdminIds.includes(String(targetUser.id)) ||
        ADMIN_EMAILS.includes(targetUser.email) ||
        targetUser.name?.toLowerCase().includes("maciej kłaput");

      let query = supabase
        .from("czat_wiadomosci")
        .select("*")
        .is("grupa_id", null)
        .order("created_at", { ascending: false })
        .limit(3000);

      if (isSys) {
        query = query
          .or(`nadawca_id.eq.${SYSTEM_ID},nadawca_id.is.null,nadawca_rola.eq.system`)
          .in("odbiorca_id", myIds);
      } else {
        const adminSenders = isTargetAdmin || isAdmin ? allAdminIds : [];
        const participantIds = Array.from(
          new Set([...myIds, ...adminSenders, String(targetUser.id)])
        );
        query = query
          .in("nadawca_id", participantIds)
          .in("odbiorca_id", participantIds);
      }

      const { data, error } = await query;
      if (!error && data) {
        const signature = data.length > 0
          ? `${data.length}_${data[0].id}_${data[0].przeczytana ? "1" : "0"}_${data.reduce((acc, m) => acc + (m.reakcje ? Object.keys(m.reakcje).length : 0), 0)}`
          : "empty";

        if (lastDirectMsgSignatureRef.current === signature) {
          return;
        }
        lastDirectMsgSignatureRef.current = signature;

        setMessages((prev) => {
          const map = new Map();
          prev.forEach((m) => map.set(m.id, m));
          data.forEach((m) => map.set(m.id, m));
          return Array.from(map.values()).sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
        });
      }
    } catch (err) {
      console.error("Błąd pobierania historii rozmowy 1:1:", err);
    }
  };

  // POBIERANIE WIADOMOŚCI – ŚCIŚLE OGRANICZONE DO CZATÓW GRUPOWYCH ORAZ ROZMÓW ZE SWOIM UDZIAŁEM (OCHRONA PRYWATNOŚCI 1:1)
  const fetchMessages = async () => {
    if (!currentUserId) return;

    try {
      const myIds = [
        String(currentUserId),
        secondaryUserId ? String(secondaryUserId) : null,
        isAdmin ? String(SYSTEM_ID) : null,
        isAdmin ? "999999999" : null,
      ].filter(Boolean);

      let query = supabase
        .from("czat_wiadomosci")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(3000);

      // Zarówno klubowicze, jak i Administrator widzą WYŁĄCZNIE wiadomości ze swoim udziałem oraz posty grupowe
      query = query.or(
        `grupa_id.not.is.null,nadawca_id.in.(${myIds.join(",")}),odbiorca_id.in.(${myIds.join(",")})`
      );

      const { data, error } = await query;
      if (!error && data) {
        setMessages((prev) => {
          const map = new Map();
          prev.forEach((m) => map.set(m.id, m));
          data.forEach((m) => map.set(m.id, m));
          return Array.from(map.values()).sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
        });
      } else if (error) {
        console.error("Błąd zapytania czat_wiadomosci:", error);
      }
    } catch (err) {
      console.error("Błąd pobierania wiadomości ogólnych:", err);
    }
  };

  // ZAMYKANIE MENU REAKCJI KLIKNIĘCIEM W DOWOLNYM INNYM MIEJSCU
  useEffect(() => {
    if (!activeMessageMenuId) return;
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest(".message-menu-popup") && !target.closest(".message-item-card")) {
        setActiveMessageMenuId(null);
      }
    };
    window.addEventListener("click", handleGlobalClick);
    return () => window.removeEventListener("click", handleGlobalClick);
  }, [activeMessageMenuId]);

  // REALTIME SYNCHRONIZACJA Z BROADCASTEM PISANIA I ZAPASOWYM POLLINGIEM
  useEffect(() => {
    if (!currentUserId) return;

    fetchMessages();
    fetchGroupsAndTrainings();

    const channel = supabase.channel("realtime-czat-live", {
      config: { broadcast: { self: false } },
    });

    realtimeChannelRef.current = channel;

    channel
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "czat_wiadomosci" },
        (payload) => {
          const myActualIds = [
            String(currentUserId),
            secondaryUserId ? String(secondaryUserId) : null,
            isAdmin ? String(SYSTEM_ID) : null,
            isAdmin ? "999999999" : null,
          ].filter(Boolean);

          if (payload.eventType === "INSERT") {
            const newRow = payload.new;
            const senderKey = String(newRow.nadawca_id);
            const isDirectMsg = !newRow.grupa_id;

            // ZABEZPIECZENIE: Żaden użytkownik ani administrator nie odbiera obcych prywatnych wiadomości 1:1
            if (isDirectMsg) {
              const amISender = myActualIds.includes(String(newRow.nadawca_id));
              const amIReceiver = myActualIds.includes(String(newRow.odbiorca_id));

              if (!amISender && !amIReceiver) {
                return;
              }
            }

            setTypingUsers((prev) => {
              if (!prev[senderKey]) return prev;
              const updated = { ...prev };
              delete updated[senderKey];
              return updated;
            });

            if (myActualIds.includes(String(newRow.odbiorca_id))) {
              setDeletedDirectChatTimestamps((prev) => {
                if (prev[senderKey]) {
                  const copy = { ...prev };
                  delete copy[senderKey];
                  const uid = secondaryUserId || currentUserId;
                  if (uid) localStorage.setItem(`chat_deleted_${uid}`, JSON.stringify(copy));
                  return copy;
                }
                return prev;
              });
            }

            setMessages((prev) => {
              const map = new Map();
              prev.forEach((m) => map.set(m.id, m));
              map.set(newRow.id, newRow);
              return Array.from(map.values()).sort(
                (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
              );
            });

            if (selectedGroupRef.current && String(newRow.grupa_id) === String(selectedGroupRef.current.id)) {
              setGroupMessages((prev) => {
                if (prev.some((m) => m.id === newRow.id)) return prev;
                return [...prev, newRow];
              });
            }

            if ((keepPinnedToBottomRef.current || isNearBottomRef.current) && !isUserTouchingRef.current) {
              setTimeout(() => scrollToBottom(true), 80);
            }
          } else if (payload.eventType === "UPDATE") {
            const updatedRow = payload.new;
            setMessages((prev) => prev.map((m) => (m.id === updatedRow.id ? updatedRow : m)));
            if (selectedGroupRef.current && String(updatedRow.grupa_id) === String(selectedGroupRef.current.id)) {
              setGroupMessages((prev) => prev.map((m) => (m.id === updatedRow.id ? updatedRow : m)));
            }
          } else if (payload.eventType === "DELETE") {
            const deletedId = payload.old.id;
            setMessages((prev) => prev.filter((m) => m.id !== deletedId));
            setGroupMessages((prev) => prev.filter((m) => m.id !== deletedId));
          }
        }
      )
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (!payload) return;
        const { senderId, senderName, targetUserId, groupId } = payload;
        const myActualIds = [
          String(currentUserId),
          secondaryUserId ? String(secondaryUserId) : null,
          isAdmin ? String(SYSTEM_ID) : null,
          isAdmin ? "999999999" : null,
        ].filter(Boolean);

        const isCurrentDirectOpen =
          selectedUserRef.current &&
          String(selectedUserRef.current.id) === String(senderId) &&
          (myActualIds.includes(String(targetUserId)) || (isAdmin && Number(targetUserId) === SYSTEM_ID));

        const isCurrentGroupOpen =
          selectedGroupRef.current &&
          String(selectedGroupRef.current.id) === String(groupId) &&
          !myActualIds.includes(String(senderId));

        if (isCurrentDirectOpen || isCurrentGroupOpen) {
          const senderKey = String(senderId);

          if (typingTimeoutRef.current[senderKey]) {
            clearTimeout(typingTimeoutRef.current[senderKey]);
          }

          setTypingUsers((prev) => ({
            ...prev,
            [senderKey]: { name: senderName, timestamp: Date.now() },
          }));

          typingTimeoutRef.current[senderKey] = setTimeout(() => {
            setTypingUsers((prev) => {
              const copy = { ...prev };
              delete copy[senderKey];
              return copy;
            });
          }, 3000);
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "czat_grupy" }, () => {
        fetchGroupsAndTrainings();
      })
      .subscribe();

    const pollInterval = setInterval(() => {
      if (isOpen) {
        fetchMessages();
        if (selectedGroupRef.current?.id) {
          fetchGroupMessages(selectedGroupRef.current.id);
        }
        if (selectedUserRef.current) {
          fetchDirectMessages(selectedUserRef.current);
        }
      }
    }, 4500);

    const checkDailyUpdate = () => {
      const now = new Date();
      if (now.getHours() === 1 && now.getMinutes() === 0) {
        fetchGroupsAndTrainings();
      }
    };
    const dailyInterval = setInterval(checkDailyUpdate, 60000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(pollInterval);
      clearInterval(dailyInterval);
      Object.values(typingTimeoutRef.current).forEach(clearTimeout);
    };
  }, [currentUserId, secondaryUserId, currentUserEmail, isOpen, isAdmin]);

  useEffect(() => {
    if (selectedGroup?.id) {
      hasScrolledToBottomChatIdRef.current = null;
      keepPinnedToBottomRef.current = true;
      lastGroupMsgSignatureRef.current = "";
      fetchGroupMessages(selectedGroup.id);
    }
  }, [selectedGroup?.id]);

  useEffect(() => {
    if (selectedUser?.id) {
      hasScrolledToBottomChatIdRef.current = null;
      keepPinnedToBottomRef.current = true;
      lastDirectMsgSignatureRef.current = "";
      fetchDirectMessages(selectedUser);
    }
  }, [selectedUser?.id]);

  const handleTypingBroadcast = () => {
    const now = Date.now();
    if (now - lastTypingSentTimeRef.current < 1500) return;
    lastTypingSentTimeRef.current = now;

    if (!realtimeChannelRef.current || (!selectedUser && !selectedGroup)) return;

    const senderId = secondaryUserId || currentUserId;
    realtimeChannelRef.current.send({
      type: "broadcast",
      event: "typing",
      payload: {
        senderId,
        senderName: currentUserName,
        targetUserId: selectedUser ? selectedUser.id : null,
        groupId: selectedGroup ? selectedGroup.id : null,
      },
    });
  };

  // OZNACZANIE WIADOMOŚCI JAKO PRZECZYTANE
  useEffect(() => {
    if (isOpen && selectedUser && currentUserId) {
      const markAsRead = async () => {
        const myEffective = [
          String(currentUserId),
          secondaryUserId ? String(secondaryUserId) : null,
          isAdmin ? String(SYSTEM_ID) : null,
          isAdmin ? "999999999" : null,
        ].filter(Boolean);

        const isSys = Number(selectedUser.id) === SYSTEM_ID;
        const isTargetAdmin =
          allAdminIds.includes(String(selectedUser.id)) ||
          ADMIN_EMAILS.includes(selectedUser.email) ||
          selectedUser.name?.toLowerCase().includes("maciej kłaput");

        setMessages((prev) =>
          prev.map((m) => {
            if (m.grupa_id || m.przeczytana) return m;
            const sId = String(m.nadawca_id ?? SYSTEM_ID);
            const rId = String(m.odbiorca_id ?? SYSTEM_ID);

            const isTargetSender = isSys
              ? m.nadawca_id === null || Number(m.nadawca_id) === SYSTEM_ID || m.nadawca_rola === "system"
              : isTargetAdmin
              ? allAdminIds.includes(sId) || m.is_system || m.nadawca_rola === "system"
              : sId === String(selectedUser.id);

            const isTargetReceiver = myEffective.includes(rId);

            if (isTargetSender && isTargetReceiver) {
              return {
                ...m,
                przeczytana: true,
                przeczytana_at: new Date().toISOString(),
              };
            }
            return m;
          })
        );

        try {
          if (isSys) {
            await supabase
              .from("czat_wiadomosci")
              .update({
                przeczytana: true,
                przeczytana_at: new Date().toISOString(),
              })
              .in("odbiorca_id", myEffective)
              .eq("przeczytana", false);
          } else if (isTargetAdmin) {
            await supabase
              .from("czat_wiadomosci")
              .update({
                przeczytana: true,
                przeczytana_at: new Date().toISOString(),
              })
              .in("nadawca_id", allAdminIds)
              .in("odbiorca_id", myEffective)
              .eq("przeczytana", false);
          } else {
            await supabase
              .from("czat_wiadomosci")
              .update({
                przeczytana: true,
                przeczytana_at: new Date().toISOString(),
              })
              .eq("nadawca_id", selectedUser.id)
              .in("odbiorca_id", myEffective)
              .eq("przeczytana", false);
          }
        } catch (err) {
          console.error("Błąd zapisu statusu przeczytania:", err);
        }

        fetchMessages();
        fetchDirectMessages(selectedUser);
      };
      markAsRead();
    }
  }, [isOpen, selectedUser, currentUserId, secondaryUserId, currentUserEmail, isAdmin]);

  useEffect(() => {
    if (isOpen && selectedGroup && currentUserId) {
      const markGroupAsRead = async () => {
        const myEffective = [
          String(currentUserId),
          secondaryUserId ? String(secondaryUserId) : null,
          isAdmin ? String(SYSTEM_ID) : null,
          isAdmin ? "999999999" : null,
        ].filter(Boolean);

        setGroupMessages((prev) =>
          prev.map((m) => {
            if (String(m.grupa_id) === String(selectedGroup.id) && !m.przeczytana && !myEffective.includes(String(m.nadawca_id))) {
              return { ...m, przeczytana: true, przeczytana_at: new Date().toISOString() };
            }
            return m;
          })
        );

        await supabase
          .from("czat_wiadomosci")
          .update({
            przeczytana: true,
            przeczytana_at: new Date().toISOString(),
          })
          .eq("grupa_id", selectedGroup.id)
          .not("nadawca_id", "in", `(${myEffective.join(",")})`)
          .eq("przeczytana", false);

        fetchGroupMessages(selectedGroup.id);
        fetchMessages();
      };
      markGroupAsRead();
    }
  }, [isOpen, selectedGroup?.id, currentUserId, secondaryUserId, isAdmin]);

  // OBSŁUGA WYBORU WIELU PLIKÓW / ZDJĘĆ
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const validFiles = files.filter((f) => f.size <= 25 * 1024 * 1024);
    if (validFiles.length < files.length) {
      alert("Część plików przekracza limit 25MB i została pominięta.");
    }

    setSelectedFiles((prev) => [...prev, ...validFiles]);

    const newPreviews = validFiles.map((f) => ({
      url: f.type.startsWith("image/") ? URL.createObjectURL(f) : "",
      name: f.name,
      type: f.type.startsWith("image/") ? "image" : f.type === "application/pdf" ? "pdf" : "file",
    }));

    setFilePreviews((prev) => [...prev, ...newPreviews]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleRemoveSelectedFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
    setFilePreviews((prev) => prev.filter((_, i) => i !== index));
  };

  // ASYNCHRONICZNY, RÓWNOLEGŁY UPLOAD WIELU PLIKÓW Z KOMPRESJĄ W LOCIE
  const uploadFilesToSupabase = async (
    files: File[]
  ): Promise<{ url: string; type: string; name: string }[]> => {
    try {
      const uploadPromises = files.map(async (file) => {
        const processedFile = await compressImageFile(file);
        const fileExt = processedFile.name.split(".").pop();
        const fileName = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${fileExt}`;
        const filePath = `attachments/${fileName}`;

        const { error: uploadError } = await supabase.storage
          .from("chat-attachments")
          .upload(filePath, processedFile);

        if (uploadError) {
          console.error("Błąd uploadu pliku:", uploadError);
          return null;
        }

        const { data } = supabase.storage.from("chat-attachments").getPublicUrl(filePath);
        return {
          url: data.publicUrl,
          type: processedFile.type.startsWith("image/")
            ? "image"
            : processedFile.type === "application/pdf"
            ? "pdf"
            : "file",
          name: processedFile.name,
        };
      });

      const results = await Promise.all(uploadPromises);
      return results.filter(Boolean) as { url: string; type: string; name: string }[];
    } catch (err) {
      console.error("Błąd uploadu wielu plików:", err);
      return [];
    }
  };

  const handleGroupIconImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, isEditing: boolean) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 8 * 1024 * 1024) {
      alert("Maksymalny rozmiar ikony to 8MB");
      return;
    }

    const compressed = await compressImageFile(file);
    const uploaded = await uploadFilesToSupabase([compressed]);
    if (uploaded.length > 0 && uploaded[0].url) {
      if (isEditing) {
        setEditGroupIcon(uploaded[0].url);
      } else {
        setNewGroupIcon(uploaded[0].url);
      }
    }
  };

  // GŁÓWNA WYSYŁKA WIADOMOŚCI Z OBSŁUGĄ MULTI-UPLOADU, GALERII I DEEP LINKINGU
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!newMessage.trim() && selectedFiles.length === 0) || (!selectedUser && !selectedGroup) || !currentUserId) return;

    const senderId = secondaryUserId || currentUserId;

    if (selectedGroup) {
      const bannedList = Array.isArray(selectedGroup.zbanowani_ids) ? selectedGroup.zbanowani_ids.map(String) : [];
      if (bannedList.includes(String(senderId)) && !isAdmin) {
        alert("Zostałeś zablokowany w tej grupie i nie możesz wysyłać wiadomości.");
        return;
      }
    }

    setIsUploading(true);
    let uploadedAttachments: { url: string; type: string; name: string }[] = [];

    if (selectedFiles.length > 0) {
      uploadedAttachments = await uploadFilesToSupabase(selectedFiles);
    }

    const messageText = newMessage.trim();

    let finalAttachmentUrl: string | null = null;
    let finalAttachmentType: string | null = null;
    let finalAttachmentName: string | null = null;

    if (uploadedAttachments.length === 1) {
      finalAttachmentUrl = uploadedAttachments[0].url;
      finalAttachmentType = uploadedAttachments[0].type;
      finalAttachmentName = uploadedAttachments[0].name;
    } else if (uploadedAttachments.length > 1) {
      finalAttachmentUrl = JSON.stringify(uploadedAttachments.map((a) => a.url));
      finalAttachmentType = "images_gallery";
      finalAttachmentName = JSON.stringify(uploadedAttachments.map((a) => a.name));
    }

    const payload: any = {
      nadawca_id: senderId,
      nadawca_nazwa: currentUserName,
      nadawca_avatar: currentUserAvatar,
      tresc: messageText,
      attachment_url: finalAttachmentUrl,
      attachment_type: finalAttachmentType,
      attachment_name: finalAttachmentName,
      przeczytana: false,
      przeczytana_at: null,
      przypinana: false,
      reakcje: {},
      reply_to_id: replyingToMessage?.id ? String(replyingToMessage.id) : null,
      reply_to_text: replyingToMessage
        ? replyingToMessage.tresc || (replyingToMessage.attachment_url ? "📎 Załącznik" : "Wiadomość")
        : null,
      reply_to_sender: replyingToMessage?.nadawca_nazwa || null,
    };

    const targetReplyAuthorId = replyingToMessage?.nadawca_id;

    if (selectedGroup) {
      payload.grupa_id = selectedGroup.id;
      payload.odbiorca_id = null;

      let { data, error } = await supabase.from("czat_wiadomosci").insert([payload]).select();

      if (error && (error.message?.includes("reply_to") || error.code === "PGRST204" || error.code === "42703")) {
        delete payload.reply_to_id;
        delete payload.reply_to_text;
        delete payload.reply_to_sender;
        const retry = await supabase.from("czat_wiadomosci").insert([payload]).select();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        console.error("Błąd bazy danych przy wysyłce do grupy:", error);
        alert("Nie udało się wysłać wiadomości: " + error.message);
      } else {
        if (data && data.length > 0) {
          const sentRow = data[0];
          setGroupMessages((prev) => (prev.some((m) => m.id === sentRow.id) ? prev : [...prev, sentRow]));
          setMessages((prev) => (prev.some((m) => m.id === sentRow.id) ? prev : [...prev, sentRow]));
        }
        setNewMessage("");
        setSelectedFiles([]);
        setFilePreviews([]);
        setReplyingToMessage(null);
        updateLastSeen(senderId);
        keepPinnedToBottomRef.current = true;
        setTimeout(() => scrollToBottom(true), 60);

        sendGroupPushNotification(
          String(selectedGroup.id),
          String(senderId),
          currentUserName,
          selectedGroup.nazwa,
          messageText || (uploadedAttachments.length > 1 ? `📷 Zdjęcia (${uploadedAttachments.length})` : "📎 Załącznik")
        );

        if (targetReplyAuthorId && String(targetReplyAuthorId) !== String(senderId)) {
          sendChatPushNotification(
            targetReplyAuthorId,
            currentUserName,
            `↩ Odpowiedział(a) na Twoją wiadomość w grupie "${selectedGroup.nazwa}": "${messageText || "📎 Załącznik"}"`,
            `/?chat_group=${selectedGroup.id}`
          );
        }
      }
    } else if (selectedUser) {
      payload.odbiorca_id = selectedUser.id;
      payload.grupa_id = null;

      let { data, error } = await supabase.from("czat_wiadomosci").insert([payload]).select();

      if (error && (error.message?.includes("reply_to") || error.code === "PGRST204" || error.code === "42703")) {
        delete payload.reply_to_id;
        delete payload.reply_to_text;
        delete payload.reply_to_sender;
        const retry = await supabase.from("czat_wiadomosci").insert([payload]).select();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        console.error("Błąd bazy danych przy wysyłce 1-na-1:", error);
        alert("Nie udało się wysłać wiadomości: " + error.message);
      } else {
        if (data && data.length > 0) {
          const sentRow = data[0];
          setMessages((prev) => {
            const map = new Map();
            prev.forEach((m) => map.set(m.id, m));
            map.set(sentRow.id, sentRow);
            return Array.from(map.values()).sort(
              (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
          });
        }

        const targetKey = String(selectedUser.id);
        if (deletedDirectChatTimestamps[targetKey]) {
          const updatedDeleted = { ...deletedDirectChatTimestamps };
          delete updatedDeleted[targetKey];
          setDeletedDirectChatTimestamps(updatedDeleted);
          const uid = secondaryUserId || currentUserId;
          if (uid) {
            localStorage.setItem(`chat_deleted_${uid}`, JSON.stringify(updatedDeleted));
          }
        }

        setNewMessage("");
        setSelectedFiles([]);
        setFilePreviews([]);
        setReplyingToMessage(null);
        updateLastSeen(senderId);
        keepPinnedToBottomRef.current = true;
        setTimeout(() => scrollToBottom(true), 60);

        const pushBody = targetReplyAuthorId && String(targetReplyAuthorId) === String(selectedUser.id)
          ? `↩ Odpowiedział(a) na Twoją wiadomość: "${messageText || "📎 Załącznik"}"`
          : messageText || (uploadedAttachments.length > 1 ? `📷 Zdjęcia (${uploadedAttachments.length})` : "📎 Załącznik");

        sendChatPushNotification(selectedUser.id, currentUserName, pushBody, `/?chat_user=${senderId}`);
      }
    }

    setIsUploading(false);
  };

  const handlePinMessage = async (msg: any) => {
    if (!isAdmin) return;
    const newStatus = !msg.przypinana;

    if (newStatus) {
      if (selectedGroup) {
        await supabase
          .from("czat_wiadomosci")
          .update({ przypinana: false })
          .eq("grupa_id", selectedGroup.id);
      } else if (selectedUser) {
        const targetId = selectedUser.id;
        const effective = [String(currentUserId), secondaryUserId ? String(secondaryUserId) : null].filter(Boolean);
        await supabase
          .from("czat_wiadomosci")
          .update({ przypinana: false })
          .or(`and(nadawca_id.eq.${effective[0]},odbiorca_id.eq.${targetId}),and(nadawca_id.eq.${targetId},odbiorca_id.eq.${effective[0]})`);
      }
    }

    const { error } = await supabase
      .from("czat_wiadomosci")
      .update({ przypinana: newStatus })
      .eq("id", msg.id);

    if (!error) {
      fetchMessages();
      if (selectedGroup) fetchGroupMessages(selectedGroup.id);
      if (selectedUser) fetchDirectMessages(selectedUser);
    }
    setActiveMessageMenuId(null);
  };

  const handleToggleReaction = async (msg: any, emoji: string) => {
    const myIdStr = String(secondaryUserId || currentUserId);
    let currentReactions = msg.reakcje || {};
    if (typeof currentReactions === "string") {
      try {
        currentReactions = JSON.parse(currentReactions);
      } catch {
        currentReactions = {};
      }
    }

    let usersForEmoji = currentReactions[emoji] || [];
    if (usersForEmoji.map(String).includes(myIdStr)) {
      usersForEmoji = usersForEmoji.filter((id: any) => String(id) !== myIdStr);
      if (usersForEmoji.length === 0) {
        delete currentReactions[emoji];
      } else {
        currentReactions[emoji] = usersForEmoji;
      }
    } else {
      usersForEmoji.push(myIdStr);
      currentReactions[emoji] = usersForEmoji;
    }

    const { error } = await supabase
      .from("czat_wiadomosci")
      .update({ reakcje: currentReactions })
      .eq("id", msg.id);

    if (!error) {
      fetchMessages();
      if (selectedGroup) fetchGroupMessages(selectedGroup.id);
      if (selectedUser) fetchDirectMessages(selectedUser);
    }
    setActiveMessageMenuId(null);
  };

  // OBSŁUGA PODWÓJNEGO KLIKNIĘCIA – AUTOMATYCZNE DODAWANIE SERDUSZKA ❤️
  const handleDoubleClickMessage = (msg: any) => {
    handleToggleReaction(msg, "❤️");
  };

  const handleToggleGroupMembership = async (group: any, shouldJoin: boolean) => {
    const myId = secondaryUserId || currentUserId;
    if (!myId) return;

    let rawMembers = group.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = []; }
    }
    let currentMembers: any[] = Array.isArray(rawMembers) ? [...rawMembers] : [];

    if (shouldJoin) {
      if (!currentMembers.map(String).includes(String(myId))) {
        currentMembers.push(myId);
      }
    } else {
      currentMembers = currentMembers.filter((m) => String(m) !== String(myId));
    }

    setGroups((prev) =>
      prev.map((g) => (g.id === group.id ? { ...g, czlonkowie_ids: currentMembers } : g))
    );

    if (selectedGroup && selectedGroup.id === group.id) {
      if (!shouldJoin && !isAdmin) {
        handleExitCurrentChat();
      } else {
        setSelectedGroup({ ...selectedGroup, czlonkowie_ids: currentMembers });
      }
    }

    const { error } = await supabase
      .from("czat_grupy")
      .update({ czlonkowie_ids: currentMembers })
      .eq("id", group.id);

    if (error) {
      console.error("Błąd zapisu członkostwa w grupie:", error);
    }
    fetchGroupsAndTrainings();
  };

  const handleToggleMuteGroup = async () => {
    if (!selectedGroup) return;
    const myId = secondaryUserId || currentUserId;
    let mutedList = Array.isArray(selectedGroup.wyciszeni_ids) ? [...selectedGroup.wyciszeni_ids.map(String)] : [];

    if (mutedList.includes(String(myId))) {
      mutedList = mutedList.filter((id) => id !== String(myId));
    } else {
      mutedList.push(String(myId));
    }

    const { error } = await supabase
      .from("czat_grupy")
      .update({ wyciszeni_ids: mutedList })
      .eq("id", selectedGroup.id);

    if (!error) {
      setSelectedGroup({ ...selectedGroup, wyciszeni_ids: mutedList });
      fetchGroupsAndTrainings();
    }
  };

  const handleRequestJoinGroup = async (group: any) => {
    const myId = String(secondaryUserId || currentUserId);
    let pendingRequests: string[] = Array.isArray(group.prosby_ids) ? group.prosby_ids.map(String) : [];

    if (!pendingRequests.includes(myId)) {
      pendingRequests.push(myId);
    }

    const { error } = await supabase
      .from("czat_grupy")
      .update({ prosby_ids: pendingRequests })
      .eq("id", group.id);

    if (!error) {
      alert("Wysłano prośbę o dołączenie do grupy. Poczekaj na akceptację przez Administratora.");
      fetchGroupsAndTrainings();
    }
  };

  const handleAcceptJoinRequest = async (group: any, targetUserId: string | number) => {
    let rawMembers = group.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = []; }
    }
    let currentMembers: any[] = Array.isArray(rawMembers) ? [...rawMembers] : [];
    let pendingRequests: any[] = Array.isArray(group.prosby_ids) ? [...group.prosby_ids] : [];

    const uIdStr = String(targetUserId);
    if (!currentMembers.map(String).includes(uIdStr)) {
      currentMembers.push(targetUserId);
    }
    pendingRequests = pendingRequests.filter((id) => String(id) !== uIdStr);

    setGroups((prev) =>
      prev.map((g) =>
        g.id === group.id ? { ...g, czlonkowie_ids: currentMembers, prosby_ids: pendingRequests } : g
      )
    );

    const { error } = await supabase
      .from("czat_grupy")
      .update({
        czlonkowie_ids: currentMembers,
        prosby_ids: pendingRequests,
      })
      .eq("id", group.id);

    if (!error) {
      fetchGroupsAndTrainings();
    }
  };

  const handleRejectJoinRequest = async (group: any, targetUserId: string | number) => {
    let pendingRequests: any[] = Array.isArray(group.prosby_ids) ? [...group.prosby_ids] : [];
    pendingRequests = pendingRequests.filter((id) => String(id) !== String(targetUserId));

    const { error } = await supabase
      .from("czat_grupy")
      .update({ prosby_ids: pendingRequests })
      .eq("id", group.id);

    if (!error) {
      fetchGroupsAndTrainings();
    }
  };

  const handleAddMembersToGroup = async () => {
    if (!selectedGroup || selectedInviteMembers.length === 0) return;

    let rawMembers = selectedGroup.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = []; }
    }
    let currentMembers = Array.isArray(rawMembers) ? [...rawMembers] : [];
    let currentBanned = Array.isArray(selectedGroup.zbanowani_ids) ? [...selectedGroup.zbanowani_ids] : [];

    selectedInviteMembers.forEach((id) => {
      if (!currentMembers.map(String).includes(String(id))) {
        currentMembers.push(id);
      }
      currentBanned = currentBanned.filter((bId) => String(bId) !== String(id));
    });

    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup.id ? { ...g, czlonkowie_ids: currentMembers, zbanowani_ids: currentBanned } : g
      )
    );

    const { error } = await supabase
      .from("czat_grupy")
      .update({
        czlonkowie_ids: currentMembers,
        zbanowani_ids: currentBanned,
      })
      .eq("id", selectedGroup.id);

    if (!error) {
      setSelectedInviteMembers([]);
      setShowInviteModal(false);
      fetchGroupsAndTrainings();
    }
  };

  const handleRemoveMemberFromGroup = async (memberId: string | number) => {
    if (!selectedGroup) return;
    const confirmRemove = confirm("Czy na pewno chcesz usunąć tego użytkownika z grupy?");
    if (!confirmRemove) return;

    let rawMembers = selectedGroup.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = []; }
    }
    let currentMembers = Array.isArray(rawMembers) ? [...rawMembers] : [];
    currentMembers = currentMembers.filter((m) => String(m) !== String(memberId));

    setGroups((prev) =>
      prev.map((g) => (g.id === selectedGroup.id ? { ...g, czlonkowie_ids: currentMembers } : g))
    );

    const { error } = await supabase
      .from("czat_grupy")
      .update({ czlonkowie_ids: currentMembers })
      .eq("id", selectedGroup.id);

    if (!error) {
      fetchGroupsAndTrainings();
    }
  };

  const handleBanUserFromGroup = async (memberId: string | number) => {
    if (!selectedGroup) return;
    const confirmBan = confirm("Czy na pewno chcesz zbanować tego użytkownika w grupie? Zostanie usunięty i zablokowany przed dołączeniem.");
    if (!confirmBan) return;

    let rawMembers = selectedGroup.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = []; }
    }
    let currentMembers = Array.isArray(rawMembers) ? [...rawMembers] : [];
    let currentBanned = Array.isArray(selectedGroup.zbanowani_ids) ? [...selectedGroup.zbanowani_ids] : [];

    currentMembers = currentMembers.filter((m) => String(m) !== String(memberId));
    if (!currentBanned.map(String).includes(String(memberId))) {
      currentBanned.push(memberId);
    }

    const { error } = await supabase
      .from("czat_grupy")
      .update({
        czlonkowie_ids: currentMembers,
        zbanowani_ids: currentBanned,
      })
      .eq("id", selectedGroup.id);

    if (!error) {
      fetchGroupsAndTrainings();
    }
  };

  const handleUnbanUserFromGroup = async (memberId: string | number) => {
    if (!selectedGroup) return;

    let currentBanned = Array.isArray(selectedGroup.zbanowani_ids) ? [...selectedGroup.zbanowani_ids] : [];
    currentBanned = currentBanned.filter((m) => String(m) !== String(memberId));

    const { error } = await supabase
      .from("czat_grupy")
      .update({ zbanowani_ids: currentBanned })
      .eq("id", selectedGroup.id);

    if (!error) {
      fetchGroupsAndTrainings();
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastMessage.trim() && selectedFiles.length === 0) return;

    setIsSendingBroadcast(true);
    const senderId = secondaryUserId || currentUserId;

    let uploadedAttachments: { url: string; type: string; name: string }[] = [];
    if (selectedFiles.length > 0) {
      uploadedAttachments = await uploadFilesToSupabase(selectedFiles);
    }

    let finalAttachmentUrl: string | null = null;
    let finalAttachmentType: string | null = null;
    let finalAttachmentName: string | null = null;

    if (uploadedAttachments.length === 1) {
      finalAttachmentUrl = uploadedAttachments[0].url;
      finalAttachmentType = uploadedAttachments[0].type;
      finalAttachmentName = uploadedAttachments[0].name;
    } else if (uploadedAttachments.length > 1) {
      finalAttachmentUrl = JSON.stringify(uploadedAttachments.map((a) => a.url));
      finalAttachmentType = "images_gallery";
      finalAttachmentName = JSON.stringify(uploadedAttachments.map((a) => a.name));
    }

    const eligibleUsers = klienci.filter(
      (k) => Number(k.id) !== SYSTEM_ID && String(k.id) !== String(currentUserId) && String(k.id) !== String(secondaryUserId)
    );

    const payloads = eligibleUsers.map((user) => ({
      nadawca_id: senderId,
      nadawca_nazwa: currentUserName,
      nadawca_avatar: currentUserAvatar,
      odbiorca_id: user.id,
      grupa_id: null,
      tresc: broadcastMessage.trim(),
      attachment_url: finalAttachmentUrl,
      attachment_type: finalAttachmentType,
      attachment_name: finalAttachmentName,
      przeczytana: false,
      przeczytana_at: null,
      przypinana: false,
      reakcje: {},
    }));

    if (payloads.length > 0) {
      const { error } = await supabase.from("czat_wiadomosci").insert(payloads);
      if (!error) {
        eligibleUsers.forEach((user) => {
          sendChatPushNotification(
            user.id,
            currentUserName,
            broadcastMessage.trim() || (uploadedAttachments.length > 1 ? `📷 Zdjęcia (${uploadedAttachments.length})` : "📎 Załącznik"),
            `/?chat_user=${senderId}`
          );
        });
        setBroadcastMessage("");
        setSelectedFiles([]);
        setFilePreviews([]);
        setShowBroadcastModal(false);
        fetchMessages();
      }
    }

    setIsSendingBroadcast(false);
  };

  const handleOpenCreateGroupModal = (defaultCategory: string = "Ogólne") => {
    setNewGroupName("");
    setNewGroupCategory(defaultCategory);
    setNewGroupType("zamknieta");
    setNewGroupIcon("🏋️‍♂️");
    setSelectedGroupMembers([]);
    setGroupMemberSearchQuery("");
    setShowCreateGroupModal(true);
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim() || isCreatingGroup) return;

    setIsCreatingGroup(true);
    try {
      const rawSenderId = secondaryUserId || currentUserId;
      const parsedCreatorId = !isNaN(Number(rawSenderId)) ? Number(rawSenderId) : null;
      const allMembers = newGroupType === "publiczna"
        ? [rawSenderId]
        : Array.from(new Set([...selectedGroupMembers, rawSenderId]));

      const payload: any = {
        nazwa: newGroupName.trim(),
        kategoria: newGroupCategory.trim() || "Ogólne",
        tworca_id: parsedCreatorId,
        czlonkowie_ids: allMembers,
        typ: newGroupType,
        ikona: newGroupIcon,
      };

      let { data, error } = await supabase
        .from("czat_grupy")
        .insert([payload])
        .select();

      if (error && (error.message?.includes("kategoria") || error.code === "PGRST204" || error.code === "42703")) {
        delete payload.kategoria;
        const retry = await supabase.from("czat_grupy").insert([payload]).select();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        console.error("Błąd tworzenia grupy w Supabase:", error);
        alert("Nie udało się stworzyć grupy: " + (error.message || "Błąd zapisu w bazie danych"));
        return;
      }

      if (data && data.length > 0) {
        const createdGroup = data[0];
        setNewGroupName("");
        setNewGroupCategory("Ogólne");
        setNewGroupType("zamknieta");
        setNewGroupIcon("🏋️‍♂️");
        setSelectedGroupMembers([]);
        setGroupMemberSearchQuery("");
        setShowCreateGroupModal(false);
        await fetchGroupsAndTrainings();
        selectedGroupRef.current = createdGroup;
        setSelectedGroup(createdGroup);
        setChatInsideTab("messages");
      }
    } catch (err: any) {
      console.error("Błąd krytyczny tworzenia grupy:", err);
      alert("Wystąpił błąd: " + (err.message || err));
    } finally {
      setIsCreatingGroup(false);
    }
  };

  const handleUpdateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup || !editGroupName.trim()) return;

    try {
      const payload: any = {
        nazwa: editGroupName.trim(),
        kategoria: editGroupCategory.trim() || "Ogólne",
        ikona: editGroupIcon,
      };
      let { error } = await supabase
        .from("czat_grupy")
        .update(payload)
        .eq("id", selectedGroup.id);

      if (error && (error.message?.includes("kategoria") || error.code === "42703")) {
        delete payload.kategoria;
        const retry = await supabase.from("czat_grupy").update(payload).eq("id", selectedGroup.id);
        error = retry.error;
      }

      if (error) {
        alert("Nie udało się zaktualizować grupy: " + error.message);
        return;
      }

      setShowEditGroupModal(false);
      fetchGroupsAndTrainings();
    } catch (err) {
      console.error("Błąd aktualizacji grupy:", err);
    }
  };
  if (!currentUserId) return null;

  const effectiveIds = [
    String(currentUserId),
    secondaryUserId ? String(secondaryUserId) : null,
    isAdmin ? String(SYSTEM_ID) : null,
    isAdmin ? "999999999" : null,
  ].filter(Boolean);

  const isSelectedUserAdmin = selectedUser && (
    allAdminIds.includes(String(selectedUser.id)) ||
    ADMIN_EMAILS.includes(selectedUser.email) ||
    selectedUser.name?.toLowerCase().includes("maciej kłaput")
  );

  // PRECYZYJNY FILTR WIADOMOŚCI 1:1 DLA AKTYWNEGO OKNA CZATU
  const activeChatMessages = messages.filter((m: any) => {
    if (!selectedUser) return false;
    if (m.grupa_id) return false;

    const sId = String(m.nadawca_id ?? SYSTEM_ID);
    const rId = String(m.odbiorca_id ?? SYSTEM_ID);
    const targetId = String(selectedUser.id);

    const isSenderMe = effectiveIds.includes(sId);
    const isReceiverMe = effectiveIds.includes(rId);

    // Relacja klubowicz <-> Administrator
    if (isSelectedUserAdmin) {
      const isSenderAdmin = allAdminIds.includes(sId) || m.is_system || m.nadawca_rola === "system";
      const isReceiverAdmin = allAdminIds.includes(rId);

      if (isAdmin) {
        return (isSenderMe && isReceiverAdmin) || (isSenderAdmin && isReceiverMe);
      } else {
        return (isSenderAdmin && isReceiverMe) || (isSenderMe && isReceiverAdmin);
      }
    }

    if (Number(selectedUser.id) === SYSTEM_ID) {
      const isSysMsg = m.nadawca_id === null || Number(m.nadawca_id) === SYSTEM_ID || m.is_system || m.nadawca_rola === "system";
      return (isSysMsg && isReceiverMe) || (isSenderMe && Number(m.odbiorca_id) === SYSTEM_ID);
    }

    const isSenderThem = sId === targetId;
    const isReceiverThem = rId === targetId;

    return (isSenderMe && isReceiverThem) || (isSenderThem && isReceiverMe);
  });

  const currentConversationMessages = selectedGroup ? groupMessages : activeChatMessages;

  // Spłaszczona lista wszystkich zdjęć dla zakładki Multimedia (obsługuje pojedyncze i multi-upload)
  const conversationImages: any[] = [];
  currentConversationMessages.forEach((m: any) => {
    if (m.attachment_type === "image" && m.attachment_url) {
      conversationImages.push(m);
    } else if (m.attachment_type === "images_gallery" && m.attachment_url) {
      try {
        const urls: string[] = JSON.parse(m.attachment_url);
        urls.forEach((u) => {
          conversationImages.push({
            ...m,
            attachment_url: u,
          });
        });
      } catch {
        conversationImages.push(m);
      }
    }
  });

  const pinnedMessage = currentConversationMessages.find((m: any) => m.przypinana);

  let groupMemberIds: string[] = [];
  let groupBannedIds: string[] = [];
  let groupPendingRequestIds: string[] = [];

  if (selectedGroup) {
    groupBannedIds = Array.isArray(selectedGroup.zbanowani_ids) ? selectedGroup.zbanowani_ids.map(String) : [];
    groupPendingRequestIds = Array.isArray(selectedGroup.prosby_ids) ? selectedGroup.prosby_ids.map(String) : [];

    let rawMembers = selectedGroup.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try { rawMembers = JSON.parse(rawMembers); } catch { rawMembers = []; }
    }
    groupMemberIds = Array.isArray(rawMembers) ? rawMembers.map(String) : [];
  }

  const groupMembersList = klienci.filter((k: any) =>
    groupMemberIds.includes(String(k.id)) || Number(k.id) === SYSTEM_ID
  );

  const groupBannedList = klienci.filter((k: any) =>
    groupBannedIds.includes(String(k.id))
  );

  const groupPendingRequestsList = klienci.filter((k: any) =>
    groupPendingRequestIds.includes(String(k.id))
  );

  const latestMessageMap = new Map<string, number>();
  const latestMessageTextMap = new Map<string, string>();
  const latestGroupMessageTimeMap = new Map<string, number>();

  messages.forEach((m: any) => {
    const msgTime = new Date(m.created_at).getTime();

    if (m.grupa_id) {
      const gId = String(m.grupa_id);
      if (!latestGroupMessageTimeMap.has(gId) || msgTime > latestGroupMessageTimeMap.get(gId)!) {
        latestGroupMessageTimeMap.set(gId, msgTime);
      }
    } else {
      const sId = String(m.nadawca_id ?? SYSTEM_ID);
      const rId = String(m.odbiorca_id ?? SYSTEM_ID);
      const isSenderMe = effectiveIds.includes(sId);
      const isReceiverMe = effectiveIds.includes(rId);

      // ŚCISŁA OCHRONA PRYWATNOŚCI: Wiadomość 1:1 pojawia się na liście TYLKO jeśli jesteś jej nadawcą lub odbiorcą
      if (!isSenderMe && !isReceiverMe) {
        return;
      }

      let otherId = isSenderMe ? rId : sId;
      if (!isAdmin && allAdminIds.includes(otherId)) {
        const maciejAccount = klienci.find((k: any) => ADMIN_EMAILS.includes(k.email));
        if (maciejAccount) otherId = String(maciejAccount.id);
      }

      if (!latestMessageMap.has(otherId) || msgTime > latestMessageMap.get(otherId)!) {
        latestMessageMap.set(otherId, msgTime);
        const cleanPreview = (m.tresc || "")
          .replace(/\[REMINDER_5MIN_[^\]]+\]/g, "")
          .replace(/\[REMINDER_END_OF_DAY_[^\]]+\]/g, "")
          .trim();
        latestMessageTextMap.set(
          otherId,
          cleanPreview || (m.attachment_type === "images_gallery" ? "📷 Zdjęcia" : m.attachment_url ? "📎 Załącznik" : "")
        );
      }
    }
  });

  const chattedUserIds = new Set<string>();
  messages.forEach((m: any) => {
    if (!m.grupa_id) {
      const sId = String(m.nadawca_id ?? SYSTEM_ID);
      const rId = String(m.odbiorca_id ?? SYSTEM_ID);
      if (effectiveIds.includes(sId)) {
        let targetId = rId;
        if (!isAdmin && allAdminIds.includes(targetId)) {
          const maciejAccount = klienci.find((k: any) => ADMIN_EMAILS.includes(k.email));
          if (maciejAccount) targetId = String(maciejAccount.id);
        }
        chattedUserIds.add(targetId);
      } else if (effectiveIds.includes(rId)) {
        let senderId = sId;
        if (!isAdmin && allAdminIds.includes(senderId)) {
          const maciejAccount = klienci.find((k: any) => ADMIN_EMAILS.includes(k.email));
          if (maciejAccount) senderId = String(maciejAccount.id);
        }
        chattedUserIds.add(senderId);
      }
    }
  });

  // SORTOWANIE: NIEPRZECZYTANE ZAWSZE NA SAMEJ GÓRZE, NASTĘPNIE WG CZASU OSTATNIEJ WIADOMOŚCI
  const displayedUsers = klienci
    .filter((k: any) => !effectiveIds.includes(String(k.id)))
    .filter((k: any) => {
      const kIdStr = String(k.id);
      if (Number(k.id) === SYSTEM_ID) return true;

      const q = searchQuery.trim().toLowerCase();
      if (!q) {
        const deletedTimestamp = deletedDirectChatTimestamps[kIdStr];
        const lastMsgTime = latestMessageMap.get(kIdStr) || 0;
        if (deletedTimestamp && lastMsgTime <= deletedTimestamp) {
          return false;
        }

        return chattedUserIds.has(kIdStr);
      }

      const fName = (k.firstName || "").toLowerCase();
      const lName = (k.lastName || "").toLowerCase();

      if (lName.startsWith(q)) return true;

      const parts = q.split(/\s+/);
      if (parts.length >= 2) {
        const typedFirst = parts[0];
        const typedLastInitial = parts[1];
        if (fName.startsWith(typedFirst) && lName.startsWith(typedLastInitial)) {
          return true;
        }
      }

      return k.name?.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const isSysA = Number(a.id) === SYSTEM_ID;
      const isTargetAdminA = allAdminIds.includes(String(a.id)) || ADMIN_EMAILS.includes(a.email);
      const unreadA = messages.filter((m: any) => {
        if (m.grupa_id || m.przeczytana) return false;
        if (!effectiveIds.includes(String(m.odbiorca_id))) return false;
        if (isSysA) return m.nadawca_id === null || Number(m.nadawca_id) === SYSTEM_ID || m.nadawca_rola === "system";
        if (isTargetAdminA) return allAdminIds.includes(String(m.nadawca_id)) || m.is_system || m.nadawca_rola === "system";
        return String(m.nadawca_id) === String(a.id);
      }).length;

      const isSysB = Number(b.id) === SYSTEM_ID;
      const isTargetAdminB = allAdminIds.includes(String(b.id)) || ADMIN_EMAILS.includes(b.email);
      const unreadB = messages.filter((m: any) => {
        if (m.grupa_id || m.przeczytana) return false;
        if (!effectiveIds.includes(String(m.odbiorca_id))) return false;
        if (isSysB) return m.nadawca_id === null || Number(m.nadawca_id) === SYSTEM_ID || m.nadawca_rola === "system";
        if (isTargetAdminB) return allAdminIds.includes(String(m.nadawca_id)) || m.is_system || m.nadawca_rola === "system";
        return String(m.nadawca_id) === String(b.id);
      }).length;

      if (unreadA > 0 && unreadB === 0) return -1;
      if (unreadB > 0 && unreadA === 0) return 1;

      const timeA = latestMessageMap.get(String(a.id)) || 0;
      const timeB = latestMessageMap.get(String(b.id)) || 0;
      return timeB - timeA;
    });

  const activeDirectUsers = displayedUsers.filter((u) => !archivedChatIds.includes(`direct_${u.id}`));

  // Podział na nieprzeczytane na samej górze, przypięte oraz pozostałe
  const unreadDirectUsers = activeDirectUsers.filter((u) => {
    const isSys = Number(u.id) === SYSTEM_ID;
    const isTargetAdmin = allAdminIds.includes(String(u.id)) || ADMIN_EMAILS.includes(u.email);
    return messages.some((m: any) => {
      if (m.grupa_id || m.przeczytana) return false;
      if (!effectiveIds.includes(String(m.odbiorca_id))) return false;
      if (isSys) return m.nadawca_id === null || Number(m.nadawca_id) === SYSTEM_ID || m.nadawca_rola === "system";
      if (isTargetAdmin) return allAdminIds.includes(String(m.nadawca_id)) || m.is_system || m.nadawca_rola === "system";
      return String(m.nadawca_id) === String(u.id);
    });
  });

  const pinnedDirectUsers = activeDirectUsers.filter(
    (u) => pinnedChatIds.includes(`direct_${u.id}`) && !unreadDirectUsers.some((un) => un.id === u.id)
  );

  const regularDirectUsers = activeDirectUsers.filter(
    (u) => !pinnedChatIds.includes(`direct_${u.id}`) && !unreadDirectUsers.some((un) => un.id === u.id)
  );

  const archivedDirectUsers = isAdmin ? displayedUsers.filter((u) => archivedChatIds.includes(`direct_${u.id}`)) : [];

  // Łączna pula wszystkich grup klubowych
  const allClubGroups = groups.filter((g: any) => g.typ !== "trening" && !g.nazwa?.startsWith("Trening:"));
  const allClubGroupsCount = allClubGroups.length;

  const allMyGroups = groups.filter((g: any) => {
    if (g.typ === "trening" || g.nazwa?.startsWith("Trening:")) return false;
    if (isAdmin) return true;
    let rawMembers = g.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try {
        rawMembers = JSON.parse(rawMembers);
      } catch {
        rawMembers = [];
      }
    }
    const members = Array.isArray(rawMembers) ? rawMembers.map(String) : [];
    return members.some((m: string) => effectiveIds.includes(m)) || effectiveIds.includes(String(g.tworca_id));
  });

  const activeMyGroups = allMyGroups.filter((g) => !archivedChatIds.includes(`group_${g.id}`));

  const directTabGroupChats = activeMyGroups
    .filter((g) => g.kategoria === "Czaty grupowe")
    .sort((a, b) => {
      const unreadA = messages.filter((m: any) => String(m.grupa_id) === String(a.id) && !effectiveIds.includes(String(m.nadawca_id)) && !m.przeczytana).length;
      const unreadB = messages.filter((m: any) => String(m.grupa_id) === String(b.id) && !effectiveIds.includes(String(m.nadawca_id)) && !m.przeczytana).length;
      if (unreadA > 0 && unreadB === 0) return -1;
      if (unreadB > 0 && unreadA === 0) return 1;
      const timeA = latestGroupMessageTimeMap.get(String(a.id)) || new Date(a.created_at || 0).getTime();
      const timeB = latestGroupMessageTimeMap.get(String(b.id)) || new Date(b.created_at || 0).getTime();
      return timeB - timeA;
    });

  const directTabGroupIds = new Set(
    activeMyGroups.filter((g) => g.kategoria === "Czaty grupowe").map((g: any) => String(g.id))
  );

  const unreadDirect1on1Count = messages.filter((m: any) => {
    if (m.grupa_id || m.przeczytana) return false;
    const rId = String(m.odbiorca_id ?? SYSTEM_ID);
    const sId = String(m.nadawca_id ?? SYSTEM_ID);

    const isForMe = effectiveIds.includes(rId);
    if (!isForMe || effectiveIds.includes(sId)) return false;

    return true;
  }).length;

  const unreadDirectGroupsCount = messages.filter(
    (m: any) => m.grupa_id && directTabGroupIds.has(String(m.grupa_id)) && !effectiveIds.includes(String(m.nadawca_id)) && !m.przeczytana
  ).length;

  const unreadDirectCount = unreadDirect1on1Count + unreadDirectGroupsCount;

  const myGroupIds = new Set(allMyGroups.map((g: any) => String(g.id)));

  const unreadGroupsCount = messages.filter(
    (m: any) => m.grupa_id && myGroupIds.has(String(m.grupa_id)) && !effectiveIds.includes(String(m.nadawca_id)) && !m.przeczytana
  ).length;

  // ŁĄCZNY LICZNIK NIEPRZECZYTANYCH DO CZERWONEJ KROPKI NA PŁYWAJĄCYM DYMKU
  const totalUnreadCount = unreadDirect1on1Count + unreadGroupsCount;

  const formatLastSeen = (lastSeenString: string | null) => {
    if (!lastSeenString) return "Brak danych o aktywności";
    const now = new Date().getTime();
    const seen = new Date(lastSeenString).getTime();
    const diffMinutes = Math.floor((now - seen) / 60000);

    if (diffMinutes < 1) return "Aktywny przed chwilą";
    if (diffMinutes === 1) return "Aktywny 1 min temu";
    if (diffMinutes < 60) return `Aktywny ${diffMinutes} min temu`;

    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours === 1) return "Aktywny 1 godz. temu";
    if (diffHours < 24) return `Aktywny ${diffHours} godz. temu`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return "Aktywny wczoraj";
    return `Aktywny ${diffDays} dni temu`;
  };

  // RENDEROWANIE ZAŁĄCZNIKÓW
  const renderAttachment = (msg: any) => {
    if (!msg.attachment_url) return null;

    if (msg.attachment_type === "images_gallery") {
      let urls: string[] = [];
      try {
        urls = JSON.parse(msg.attachment_url);
      } catch {
        urls = [msg.attachment_url];
      }

      return (
        <div className={`grid gap-1.5 mt-2 rounded-2xl overflow-hidden ${urls.length === 2 ? "grid-cols-2" : urls.length >= 3 ? "grid-cols-3" : "grid-cols-1"}`}>
          {urls.map((url, index) => (
            <button
              key={index}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setFullscreenImage(url);
              }}
              className="relative aspect-square overflow-hidden bg-slate-900/30 rounded-xl group cursor-pointer border border-slate-700/30"
            >
              <img
                src={url}
                alt={`Zdjęcie ${index + 1}`}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
              />
            </button>
          ))}
        </div>
      );
    }

    if (msg.attachment_type === "image") {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFullscreenImage(msg.attachment_url);
          }}
          className="block mt-2 rounded-2xl overflow-hidden border border-slate-700/30 text-left cursor-pointer group max-w-full bg-slate-900/20 min-h-[140px]"
        >
          <img
            src={msg.attachment_url}
            alt="Załącznik"
            className="max-h-72 w-full object-cover group-hover:scale-105 transition-transform"
          />
        </button>
      );
    }

    return (
      <a
        href={msg.attachment_url}
        target="_blank"
        rel="noopener noreferrer"
        download
        onClick={(e) => e.stopPropagation()}
        className="mt-2 flex items-center gap-2 p-2.5 rounded-xl bg-slate-800/20 hover:bg-slate-800/40 border border-slate-300/30 transition-colors text-xs font-semibold"
      >
        <span className="text-base">{msg.attachment_type === "pdf" ? "📄" : "📎"}</span>
        <span className="truncate max-w-[220px]">{msg.attachment_name || "Pobierz załącznik"}</span>
      </a>
    );
  };

  const MessageItem = ({ msg, isMe }: { msg: any; isMe: boolean }) => {
    const isSystemSender = Number(msg.nadawca_id) === SYSTEM_ID || msg.nadawca_id === null || msg.is_system || msg.nadawca_rola === "system";
    const rawText = msg.tresc || "";

    const isTrainer5MinReminder = rawText.includes("[REMINDER_5MIN_");
    const isTrainerEndOfDayReminder = rawText.includes("[REMINDER_END_OF_DAY_");

    const cleanDisplayContent = rawText
      .replace(/\[REMINDER_5MIN_[^\]]+\]/g, "")
      .replace(/\[REMINDER_END_OF_DAY_[^\]]+\]/g, "")
      .trim();

    const isRedukcjaAlert = isSystemSender && (rawText.includes("Wyzwanie") || rawText.includes("redukcji") || rawText.includes("Redukcji") || rawText.includes("KOMUNIKAT SYSTEMOWY"));
    const isBirthdayNotification = isSystemSender && (rawText.includes("🎂") || rawText.includes("urodzin"));
    const isBadgeNotification = isSystemSender && (rawText.includes("🎖️") || rawText.includes("odznakę klubową"));
    const isChallengeNotification = rawText.includes("⚔️") || rawText.includes("Rzuciłem Ci wyzwanie");
    const isKnowledgeBaseNotification = isSystemSender && (rawText.includes("Bazy Wiedzy") || rawText.includes("Baza Wiedzy") || rawText.includes("suplemencie"));

    const isSpecial =
      isTrainer5MinReminder ||
      isTrainerEndOfDayReminder ||
      isSystemSender ||
      isBirthdayNotification ||
      isBadgeNotification ||
      isChallengeNotification ||
      isKnowledgeBaseNotification ||
      isRedukcjaAlert;

    const reactionsObj = msg.reakcje || {};
    const myIdStr = String(secondaryUserId || currentUserId);

    const [dragOffset, setDragOffset] = useState(0);
    const touchStartPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
    const isSwipingMessage = useRef(false);
    const lastTapTimeRef = useRef<number>(0);

    const handleTouchStart = (e: React.TouchEvent) => {
      if (isSpecial) return;
      touchStartPos.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      isSwipingMessage.current = false;
    };

    const handleTouchMove = (e: React.TouchEvent) => {
      if (isSpecial) return;
      const deltaX = e.touches[0].clientX - touchStartPos.current.x;
      const deltaY = e.touches[0].clientY - touchStartPos.current.y;

      if (Math.abs(deltaX) > Math.abs(deltaY) * 1.5 && Math.abs(deltaX) > 15) {
        isSwipingMessage.current = true;
        const bounded = Math.max(-65, Math.min(65, deltaX));
        setDragOffset(bounded);
      }
    };

    const handleTouchEnd = () => {
      if (isSpecial) return;
      if (isSwipingMessage.current && Math.abs(dragOffset) >= 40) {
        setReplyingToMessage(msg);
      }
      setDragOffset(0);
      isSwipingMessage.current = false;
    };

    const handleBubbleClick = (e: React.MouseEvent) => {
      const now = Date.now();
      if (now - lastTapTimeRef.current < 280) {
        handleDoubleClickMessage(msg);
        lastTapTimeRef.current = 0;
      } else {
        lastTapTimeRef.current = now;
        setActiveMessageMenuId(activeMessageMenuId === msg.id ? null : msg.id);
      }
    };

    if (isTrainer5MinReminder) {
      return (
        <div id={`msg-bubble-${msg.id}`} className="w-full bg-gradient-to-br from-amber-500/20 via-slate-900 to-sky-950 border-2 border-amber-400 rounded-3xl p-4 shadow-xl text-white space-y-3">
          <div className="flex items-center justify-between border-b border-amber-400/40 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-2xl animate-pulse">⏱️</span>
              <span className="font-black text-[11px] uppercase tracking-wider text-amber-300">
                Przypomnienie dla Trenera: Za 5 min trening
              </span>
            </div>
            <span className="text-[9px] bg-amber-400 text-slate-950 font-black px-2 py-0.5 rounded-full uppercase shadow-xs">
              Obecność
            </span>
          </div>
          <p className={`${getChatTextClass("message")} leading-relaxed font-semibold text-slate-100 break-words`}>
            {cleanDisplayContent}
          </p>
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={() => handleCloseChat()}
              className="bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-xs px-3.5 py-1.5 rounded-xl transition-all shadow-sm cursor-pointer"
            >
              Przejdź do grafiku i sprawdź obecność ➔
            </button>
          </div>
        </div>
      );
    }

    if (isTrainerEndOfDayReminder) {
      return (
        <div id={`msg-bubble-${msg.id}`} className="w-full bg-gradient-to-br from-emerald-500/20 via-slate-900 to-slate-950 border-2 border-emerald-400 rounded-3xl p-4 shadow-xl text-white space-y-3">
          <div className="flex items-center justify-between border-b border-emerald-400/40 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-2xl">📋</span>
              <span className="font-black text-[11px] uppercase tracking-wider text-emerald-300">
                Podsumowanie Dnia Trenera
              </span>
            </div>
            <span className="text-[9px] bg-emerald-400 text-slate-950 font-black px-2 py-0.5 rounded-full uppercase shadow-xs">
              Weryfikacja
            </span>
          </div>
          <p className={`${getChatTextClass("message")} leading-relaxed font-semibold text-slate-100 break-words`}>
            {cleanDisplayContent}
          </p>
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={() => handleCloseChat()}
              className="bg-emerald-400 hover:bg-emerald-500 text-slate-950 font-black text-xs px-3.5 py-1.5 rounded-xl transition-all shadow-sm cursor-pointer"
            >
              Otwórz grafik i zweryfikuj listy ➔
            </button>
          </div>
        </div>
      );
    }

    if (isRedukcjaAlert) {
      return (
        <div id={`msg-bubble-${msg.id}`} className="w-full bg-gradient-to-br from-amber-500/20 via-slate-900/90 to-rose-950/40 border-2 border-amber-400 rounded-3xl p-4 shadow-lg text-white space-y-2.5">
          <div className="flex items-center justify-between border-b border-amber-400/40 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-2xl animate-bounce">🔥</span>
              <span className="font-black text-[11px] uppercase tracking-wider text-amber-400">
                Komunikat: Wyzwanie Redukcji
              </span>
            </div>
            <span className="text-[9px] bg-rose-600 text-white font-black px-2 py-0.5 rounded-full uppercase shadow-xs">
              System
            </span>
          </div>
          <p className={`${getChatTextClass("message")} leading-relaxed font-semibold text-slate-100 break-words`}>
            {msg.tresc}
          </p>
          {renderAttachment(msg)}
        </div>
      );
    }

    if (isBirthdayNotification) {
      return (
        <div id={`msg-bubble-${msg.id}`} className="w-full bg-gradient-to-br from-amber-500/15 via-rose-500/10 to-purple-600/15 border-2 border-amber-400 rounded-3xl p-4 shadow-md text-slate-900 space-y-2.5">
          <div className="flex items-center justify-between border-b border-amber-300/40 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-2xl animate-bounce">🎂</span>
              <span className="font-black text-[11px] uppercase tracking-wider text-rose-700">
                Prezent Urodzinowy: -20%
              </span>
            </div>
            <span className="text-[9px] bg-rose-500 text-white font-black px-2 py-0.5 rounded-full uppercase shadow-sm">
              FORMA MARZEŃ
            </span>
          </div>
          <p className={`${getChatTextClass("message")} leading-relaxed font-semibold text-slate-800 break-words`}>{msg.tresc}</p>
          {renderAttachment(msg)}
        </div>
      );
    }

    if (isKnowledgeBaseNotification) {
      return (
        <div id={`msg-bubble-${msg.id}`} className="w-full bg-gradient-to-br from-sky-50 to-amber-50/60 border-2 border-amber-400 rounded-3xl p-4 shadow-md text-slate-900 space-y-2">
          <div className="flex items-center justify-between border-b border-amber-300/50 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-xl">📚</span>
              <span className="font-black text-[11px] uppercase tracking-wider text-sky-950">
                Baza Wiedzy Uzupełniona!
              </span>
            </div>
            <span className="text-[9px] bg-amber-400 text-slate-950 font-black px-2 py-0.5 rounded-full uppercase">
              Administrator
            </span>
          </div>
          <p className={`${getChatTextClass("message")} leading-relaxed font-semibold text-slate-800 break-words`}>{msg.tresc}</p>
          {renderAttachment(msg)}
        </div>
      );
    }

    if (isBadgeNotification || (isSystemSender && !isBirthdayNotification && !isChallengeNotification && !isKnowledgeBaseNotification && !isRedukcjaAlert)) {
      return (
        <div id={`msg-bubble-${msg.id}`} className="w-full bg-gradient-to-br from-amber-500/10 via-amber-400/5 to-slate-900/40 border-2 border-amber-400/70 rounded-3xl p-4 shadow-md text-slate-900 space-y-2">
          <div className="flex items-center justify-between border-b border-amber-300/40 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-xl">🏆</span>
              <span className="font-black text-[11px] uppercase tracking-wider text-amber-900">
                Oficjalne Powiadomienie Klubowe
              </span>
            </div>
            <span className="text-[9px] bg-amber-400 text-slate-950 font-black px-2 py-0.5 rounded-full uppercase">
              System
            </span>
          </div>
          <p className={`${getChatTextClass("message")} leading-relaxed font-semibold text-slate-800 break-words`}>{msg.tresc}</p>
          {renderAttachment(msg)}
        </div>
      );
    }

    if (isChallengeNotification) {
      return (
        <div id={`msg-bubble-${msg.id}`} className="w-full bg-gradient-to-br from-slate-950 to-slate-900 border-2 border-amber-500 rounded-3xl p-4 shadow-md text-white space-y-2">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-xl">⚔️</span>
              <span className="font-black text-[11px] uppercase tracking-wider text-amber-400">
                Pojedynek Head-to-Head
              </span>
            </div>
            <span className="text-[9px] bg-amber-500 text-slate-950 font-black px-2 py-0.5 rounded-full uppercase">
              Wyzwanie
            </span>
          </div>
          <p className={`${getChatTextClass("message")} leading-relaxed text-slate-200 break-words`}>{msg.tresc}</p>
          {renderAttachment(msg)}
        </div>
      );
    }

    const isHighlighted = highlightedMessageId === msg.id;

    return (
      <div
        id={`msg-bubble-${msg.id}`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{ transform: `translateX(${dragOffset}px)` }}
        className={`relative group flex flex-col transition-all duration-300 max-w-full ${isHighlighted ? "scale-[1.02]" : ""}`}
      >
        {Math.abs(dragOffset) > 20 && (
          <div
            className={`absolute top-1/2 -translate-y-1/2 text-amber-400 text-base font-bold transition-opacity ${
              dragOffset > 0 ? "-left-6" : "-right-6"
            }`}
          >
            ↩
          </div>
        )}

        <div
          onClick={handleBubbleClick}
          onDoubleClick={() => handleDoubleClickMessage(msg)}
          className={`message-item-card max-w-[94%] sm:max-w-[90%] w-fit min-w-[90px] p-3 rounded-2xl ${getChatTextClass("message")} shadow-sm cursor-pointer select-none transition-all ${
            isHighlighted ? "ring-2 ring-amber-400 shadow-md" : ""
          } ${
            isMe
              ? "bg-slate-900 text-white rounded-br-none ml-auto"
              : "bg-white text-slate-800 border border-slate-200 rounded-bl-none mr-auto"
          }`}
        >
          {msg.reply_to_sender && (
            <div
              onClick={(e) => {
                e.stopPropagation();
                if (msg.reply_to_id) {
                  scrollToMessage(msg.reply_to_id);
                }
              }}
              title="Kliknij, aby przejść do tej wiadomości"
              className={`mb-1.5 p-2 rounded-xl border-l-2 text-[10px] leading-tight select-none cursor-pointer hover:opacity-85 transition-opacity ${
                isMe
                  ? "bg-white/10 border-amber-400 text-slate-200"
                  : "bg-slate-100 border-amber-500 text-slate-700"
              }`}
            >
              <div className="font-bold flex items-center gap-1 text-amber-400">
                <span>↩</span>
                <span>
                  {String(msg.reply_to_sender).toLowerCase() === String(currentUserName).toLowerCase()
                    ? "Odpowiedź na Twoją wiadomość"
                    : `Odpowiedź dla: ${msg.reply_to_sender}`}
                </span>
              </div>
              <div className="truncate mt-0.5 opacity-90 italic">
                {msg.reply_to_text || "📎 Załącznik"}
              </div>
            </div>
          )}

          {selectedGroup && !isMe && msg.nadawca_nazwa && (
            <div className="text-[11px] font-bold text-amber-600 leading-tight mb-1 whitespace-normal break-words">
              {msg.nadawca_nazwa}
            </div>
          )}
          {cleanDisplayContent && <div className="break-words leading-relaxed">{cleanDisplayContent}</div>}
          {renderAttachment(msg)}
        </div>

        {activeMessageMenuId === msg.id && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`message-menu-popup absolute z-30 bottom-full mb-1 bg-white border border-slate-200 shadow-xl rounded-2xl p-2 flex flex-col gap-1.5 ${isMe ? "right-0" : "left-0"}`}
          >
            <div className="flex items-center gap-1.5 text-base px-1">
              {["👍", "❤️", "🔥", "😂", "💪"].map((emo) => (
                <button
                  key={emo}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleReaction(msg, emo);
                  }}
                  className="w-7 h-7 rounded-xl bg-slate-100 hover:bg-amber-100 flex items-center justify-center transition-colors cursor-pointer"
                >
                  {emo}
                </button>
              ))}
            </div>

            <div className="pt-1 border-t border-slate-100 flex flex-col gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setReplyingToMessage(msg);
                  setActiveMessageMenuId(null);
                }}
                className="w-full text-left text-[11px] font-bold text-slate-800 hover:bg-amber-50 px-2 py-1 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <span>↩</span> Odpowiedz
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePinMessage(msg);
                  }}
                  className="w-full text-left text-[11px] font-bold text-slate-800 hover:bg-amber-50 px-2 py-1 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <span>📌</span> {msg.przypinana ? "Odepnij treść" : "Przypnij treść"}
                </button>
              )}
            </div>
          </div>
        )}

        {Object.keys(reactionsObj).length > 0 && (
          <div className={`flex flex-wrap gap-1 mt-1 ${isMe ? "justify-end" : "justify-start"}`}>
            {Object.entries(reactionsObj).map(([emoji, userList]: [string, any]) => {
              const count = Array.isArray(userList) ? userList.length : 0;
              if (count === 0) return null;
              const hasReacted = Array.isArray(userList) && userList.map(String).includes(myIdStr);

              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleReaction(msg, emoji);
                  }}
                  className={`text-[10px] px-2 py-0.5 rounded-full border flex items-center gap-1 transition-all cursor-pointer ${
                    hasReacted
                      ? "bg-amber-100 border-amber-400 text-amber-950 font-bold shadow-xs"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span>{emoji}</span>
                  <span>{count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderGroupIcon = (iconValue: string, type: string) => {
    if (!iconValue) return type === "publiczna" ? "🌐" : "👥";
    if (iconValue.startsWith("http")) {
      return <img src={iconValue} alt="Ikona" className="w-full h-full object-cover rounded-full" />;
    }
    return <span>{iconValue}</span>;
  };

  // RENDER CZATU 1:1 – POGRUBIENIE, CZERWONA KROPKA I LICZNIK PRZY NOWYCH WIADOMOŚCIACH
  const renderDirectUserItem = (user: any, isPinnedItem: boolean = false) => {
    const isSys = Number(user.id) === SYSTEM_ID;
    const isTargetAdmin =
      allAdminIds.includes(String(user.id)) ||
      ADMIN_EMAILS.includes(user.email) ||
      user.name?.toLowerCase().includes("maciej kłaput");

    const userUnread = messages.filter((m: any) => {
      const isForMe = effectiveIds.includes(String(m.odbiorca_id));

      if (!isForMe || m.grupa_id || m.przeczytana) return false;
      if (isSys) {
        return m.nadawca_id === null || Number(m.nadawca_id) === SYSTEM_ID || m.nadawca_rola === "system";
      }
      if (isTargetAdmin) {
        return allAdminIds.includes(String(m.nadawca_id)) || m.is_system || m.nadawca_rola === "system";
      }
      return String(m.nadawca_id) === String(user.id);
    }).length;

    const hasUnread = userUnread > 0;
    const lastMessageText = latestMessageTextMap.get(String(user.id));

    return (
      <div
        key={user.id}
        className={`w-full p-2.5 rounded-2xl border flex items-center justify-between transition-all shadow-sm group ${
          hasUnread
            ? "bg-rose-50/70 border-rose-300 hover:border-rose-400 ring-1 ring-rose-200"
            : isPinnedItem
            ? "bg-amber-50/70 border-amber-300 hover:border-amber-400"
            : isSys
            ? "bg-gradient-to-r from-amber-50 to-white border-amber-300 hover:border-amber-400"
            : "bg-white hover:bg-sky-50 border-slate-200/80"
        }`}
      >
        <button
          type="button"
          onClick={() => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.grupa_id || m.przeczytana) return m;
                const sId = String(m.nadawca_id ?? SYSTEM_ID);
                const rId = String(m.odbiorca_id ?? SYSTEM_ID);

                const isTargetSender = isSys
                  ? m.nadawca_id === null || Number(m.nadawca_id) === SYSTEM_ID || m.nadawca_rola === "system"
                  : isTargetAdmin
                  ? allAdminIds.includes(sId) || m.is_system || m.nadawca_rola === "system"
                  : sId === String(user.id);

                const isTargetReceiver = effectiveIds.includes(rId);

                if (isTargetSender && isTargetReceiver) {
                  return { ...m, przeczytana: true, przeczytana_at: new Date().toISOString() };
                }
                return m;
              })
            );
            selectedUserRef.current = user;
            setSelectedUser(user);
            fetchDirectMessages(user);
            setChatInsideTab("messages");
          }}
          className="flex items-center gap-3 overflow-hidden flex-1 text-left cursor-pointer min-w-0"
        >
          <div
            className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center font-bold text-xs shrink-0 border relative ${
              hasUnread
                ? "bg-rose-100 text-rose-950 border-rose-300 shadow-sm"
                : isSys
                ? "bg-amber-400 text-slate-950 border-amber-300 shadow-sm"
                : "bg-sky-100 text-sky-950 border-amber-400"
            }`}
          >
            {user.avatar ? (
              <img src={user.avatar} alt={user.name} className="w-full h-full object-cover" />
            ) : isSys ? (
              <span>👑</span>
            ) : (
              <span>👤</span>
            )}
            {hasUnread && (
              <span className="absolute top-0 right-0 w-2.5 h-2.5 bg-rose-500 rounded-full border-2 border-white animate-pulse" />
            )}
            {isPinnedItem && (
              <span className="absolute bottom-0 right-0 text-[10px] leading-none bg-amber-400 rounded-full p-0.5 shadow">📌</span>
            )}
          </div>
          <div className="overflow-hidden flex-1 min-w-0">
            <div className={`truncate flex items-center gap-1.5 ${
              hasUnread
                ? "text-slate-950 font-black text-xs sm:text-[13px]"
                : isSys
                ? "text-amber-950 font-black text-xs"
                : "text-slate-900 group-hover:text-sky-950 font-bold text-xs"
            }`}>
              {hasUnread && (
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0 inline-block animate-pulse" />
              )}
              <span className="truncate">{user.name}</span>
              {isPinnedItem && <span className="text-[10px] shrink-0" title="Przypięty czat">📌</span>}
            </div>
            <div className={`text-[10px] truncate mt-0.5 ${hasUnread ? "text-slate-900 font-bold" : "text-slate-500"}`}>
              {lastMessageText ? (
                <span className="italic">{lastMessageText}</span>
              ) : (
                <span>{isSys ? "Oficjalne powiadomienia" : formatLastSeen(user.last_seen)}</span>
              )}
            </div>
          </div>
        </button>

        {hasUnread && (
          <div className="flex items-center gap-1 shrink-0 ml-2">
            <span className="bg-rose-500 text-white font-black text-[10px] px-2 py-0.5 rounded-full shadow-sm animate-pulse">
              {userUnread}
            </span>
          </div>
        )}
      </div>
    );
  };

  // RENDER GRUPY – POGRUBIENIE, CZERWONA KROPKA I LICZNIK PRZY NOWYCH WIADOMOŚCIACH
  const renderGroupItem = (group: any, isPinnedItem: boolean = false) => {
    const isPublic = group.typ === "publiczna";
    const groupUnread = messages.filter(
      (m: any) => String(m.grupa_id) === String(group.id) && !effectiveIds.includes(String(m.nadawca_id)) && !m.przeczytana
    ).length;

    const hasUnread = groupUnread > 0;
    const count = getGroupMembersCount(group);

    return (
      <div
        key={group.id}
        className={`w-full p-2.5 rounded-2xl border flex items-center justify-between transition-all shadow-sm group ${
          hasUnread
            ? "bg-rose-50/70 border-rose-300 hover:border-rose-400 ring-1 ring-rose-200"
            : isPinnedItem
            ? "bg-amber-50/70 border-amber-300 hover:border-amber-400"
            : "bg-white hover:bg-amber-50/50 border-slate-200"
        }`}
      >
        <button
          type="button"
          onClick={() => {
            selectedGroupRef.current = group;
            setSelectedGroup(group);
            setChatInsideTab("messages");
          }}
          className="flex items-center gap-3 overflow-hidden flex-1 text-left cursor-pointer min-w-0"
        >
          <div className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-sm shrink-0 border overflow-hidden relative ${
            hasUnread
              ? "bg-rose-100 text-rose-950 border-rose-300 shadow-sm"
              : isPublic
              ? "bg-amber-100 text-amber-900 border-amber-300"
              : "bg-slate-100 text-slate-900 border-slate-300"
          }`}>
            {renderGroupIcon(group.ikona, group.typ)}
            {hasUnread && (
              <span className="absolute top-0 right-0 w-2.5 h-2.5 bg-rose-500 rounded-full border-2 border-white animate-pulse" />
            )}
            {isPinnedItem && (
              <span className="absolute bottom-0 right-0 text-[10px] leading-none bg-amber-400 rounded-full p-0.5 shadow">📌</span>
            )}
          </div>
          <div className="overflow-hidden min-w-0 flex-1">
            <div className={`text-xs truncate flex items-center gap-1.5 ${
              hasUnread ? "font-black text-slate-950 text-xs sm:text-[13px]" : "font-bold text-slate-900"
            }`}>
              {hasUnread && (
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0 inline-block animate-pulse" />
              )}
              <span className="truncate">{group.nazwa}</span>
              {isPinnedItem && <span className="text-[10px] shrink-0" title="Przypięta grupa">📌</span>}
            </div>
            <div className="text-[10px] text-slate-500 flex items-center gap-1.5 truncate">
              <span className={isPublic ? "text-amber-600 font-semibold" : "text-slate-500"}>
                {isPublic ? "Publiczna" : "Zamknięta"}
              </span>
              <span>•</span>
              <span>{count} {count === 1 ? "osoba" : "osób"}</span>
            </div>
          </div>
        </button>

        {hasUnread && (
          <div className="flex items-center gap-1 shrink-0 ml-2">
            <span className="bg-rose-500 text-white font-black text-[10px] px-2 py-0.5 rounded-full shadow-sm animate-pulse">
              {groupUnread}
            </span>
          </div>
        )}
      </div>
    );
  };

  const pinnedMyGroups = activeMyGroups
    .filter((g) => pinnedChatIds.includes(`group_${g.id}`))
    .sort((a, b) => {
      const timeA = latestGroupMessageTimeMap.get(String(a.id)) || new Date(a.created_at || 0).getTime();
      const timeB = latestGroupMessageTimeMap.get(String(b.id)) || new Date(b.created_at || 0).getTime();
      return timeB - timeA;
    });

  const unpinnedMyGroups = activeMyGroups.filter((g) => !pinnedChatIds.includes(`group_${g.id}`));
  const archivedMyGroups = isAdmin ? allMyGroups.filter((g) => archivedChatIds.includes(`group_${g.id}`)) : [];

  const myGroupsByCategory = unpinnedMyGroups.reduce((acc: Record<string, any[]>, group: any) => {
    const cat = group.kategoria?.trim() || group.category?.trim() || "Ogólne";
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(group);
    return acc;
  }, {});

  Object.keys(myGroupsByCategory).forEach((cat) => {
    myGroupsByCategory[cat].sort((a, b) => {
      const unreadA = messages.filter((m: any) => String(m.grupa_id) === String(a.id) && !effectiveIds.includes(String(m.nadawca_id)) && !m.przeczytana).length;
      const unreadB = messages.filter((m: any) => String(m.grupa_id) === String(b.id) && !effectiveIds.includes(String(m.nadawca_id)) && !m.przeczytana).length;
      if (unreadA > 0 && unreadB === 0) return -1;
      if (unreadB > 0 && unreadA === 0) return 1;

      const timeA = latestGroupMessageTimeMap.get(String(a.id)) || new Date(a.created_at || 0).getTime();
      const timeB = latestGroupMessageTimeMap.get(String(b.id)) || new Date(b.created_at || 0).getTime();
      return timeB - timeA;
    });
  });

  const sortedCategoryNames = Array.from(
    new Set([
      ...categoriesOrder.filter((cat) => myGroupsByCategory[cat]),
      ...Object.keys(myGroupsByCategory),
    ])
  );

  const publicDiscoverGroups = groups.filter((g: any) => {
    if (g.typ === "trening" || g.nazwa?.startsWith("Trening:")) return false;

    const isPublic = g.typ === "publiczna";
    let rawMembers = g.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try {
        rawMembers = JSON.parse(rawMembers);
      } catch {
        rawMembers = [];
      }
    }
    const members = Array.isArray(rawMembers) ? rawMembers.map(String) : [];
    const isAlreadyMember = members.some((m: string) => effectiveIds.includes(m)) || effectiveIds.includes(String(g.tworca_id));
    return isPublic && !isAlreadyMember;
  });

  const closedDiscoverGroups = groups.filter((g: any) => {
    if (g.typ === "trening" || g.nazwa?.startsWith("Trening:")) return false;

    const isClosed = g.typ === "zamknieta" || !g.typ;
    let rawMembers = g.czlonkowie_ids;
    if (typeof rawMembers === "string") {
      try {
        rawMembers = JSON.parse(rawMembers);
      } catch {
        rawMembers = [];
      }
    }
    const members = Array.isArray(rawMembers) ? rawMembers.map(String) : [];
    const isAlreadyMember = members.some((m: string) => effectiveIds.includes(m)) || effectiveIds.includes(String(g.tworca_id));
    return isClosed && !isAlreadyMember;
  });

  const isPositioned = position !== null;
  const modalWidth = 410;
  const modalHeight = 560;

  const openToLeft = isPositioned
    ? position.x + modalWidth > (typeof window !== "undefined" ? window.innerWidth - 20 : 800)
    : false;

  const openDownwards = isPositioned
    ? position.y - modalHeight < 20
    : false;

  const isCurrentGroupMuted = selectedGroup && Array.isArray(selectedGroup.wyciszeni_ids) && selectedGroup.wyciszeni_ids.map(String).includes(String(secondaryUserId || currentUserId));

  const isCurrentChatArchived = selectedGroup
    ? archivedChatIds.includes(`group_${selectedGroup.id}`)
    : selectedUser
    ? archivedChatIds.includes(`direct_${selectedUser.id}`)
    : false;

  const isCurrentChatPinned = selectedGroup
    ? pinnedChatIds.includes(`group_${selectedGroup.id}`)
    : selectedUser
    ? pinnedChatIds.includes(`direct_${selectedUser.id}`)
    : false;

  return (
    <div
      ref={containerRef}
      style={
        isPositioned
          ? {
              left: `${position.x}px`,
              top: `${position.y}px`,
            }
          : {
              right: "20px",
              bottom: "20px",
            }
      }
      className={`fixed z-[120] font-sans antialiased ${!isPositioned ? "hidden" : ""}`}
    >
      {isOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className={`fixed sm:absolute bg-white border border-slate-200 rounded-[2rem] shadow-2xl flex flex-col overflow-hidden animate-in fade-in
            inset-x-1.5 sm:inset-x-auto bottom-[72px] sm:bottom-auto
            w-auto sm:w-[410px] max-w-[calc(100vw-0.75rem)] sm:max-w-[410px]
            h-[calc(100dvh-82px)] sm:h-[560px] max-h-[calc(100dvh-75px)]
            ${openToLeft ? "sm:right-0 sm:left-auto" : "sm:left-0 sm:right-auto"}
            ${openDownwards ? "sm:top-full sm:mt-3 sm:bottom-auto sm:slide-in-from-top-4" : "sm:bottom-full sm:mb-3 sm:top-auto sm:slide-in-from-bottom-4"}
          `}
        >
          {/* NAGŁÓWEK CZATU Z KOŁEM ZĘBATYM DO ZMIANY CZCIONKI */}
          <div className="bg-slate-900 text-white px-3 py-2.5 flex items-center justify-between shadow-sm select-none relative shrink-0">
            <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0 mr-1">
              {selectedUser || selectedGroup ? (
                <>
                  <button
                    type="button"
                    onClick={handleExitCurrentChat}
                    className="bg-amber-400 hover:bg-amber-500 text-slate-950 px-2.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1 transition-all cursor-pointer shadow-md shrink-0 border border-amber-300"
                    title="Wróć do listy"
                  >
                    <span>◀</span> Wróć
                  </button>

                  {selectedGroup ? (
                    <>
                      <div className="w-8 h-8 rounded-full bg-amber-400 text-slate-950 font-black flex items-center justify-center text-xs border border-amber-300 shrink-0 overflow-hidden">
                        {renderGroupIcon(selectedGroup.ikona, selectedGroup.typ)}
                      </div>
                      <div className="overflow-hidden min-w-0 flex-1">
                        <div className={`font-bold truncate flex items-center gap-1 text-white ${getChatTextClass("header")}`}>
                          <span className="truncate">{selectedGroup.nazwa}</span>
                          {isCurrentChatPinned && <span title="Przypięta grupa" className="text-[10px] shrink-0">📌</span>}
                        </div>
                        <div className="text-[9px] text-amber-400 font-medium truncate">
                          {selectedGroup.kategoria ? `${selectedGroup.kategoria} • ` : ""}
                          {selectedGroup.typ === "publiczna" ? "Publiczna" : "Zamknięta"} • {getGroupMembersCount(selectedGroup)} os.
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className={`w-8 h-8 rounded-full overflow-hidden flex items-center justify-center font-bold text-xs shrink-0 border ${Number(selectedUser.id) === SYSTEM_ID ? "bg-amber-400 text-slate-950 border-amber-300" : "bg-sky-100 text-sky-950 border-amber-400"}`}>
                        {selectedUser.avatar ? (
                          <img src={selectedUser.avatar} alt={selectedUser.name} className="w-full h-full object-cover" />
                        ) : Number(selectedUser.id) === SYSTEM_ID ? (
                          <span>👑</span>
                        ) : (
                          <span>👤</span>
                        )}
                      </div>
                      <div className="overflow-hidden min-w-0 flex-1">
                        <div className={`font-bold truncate flex items-center gap-1 text-white ${getChatTextClass("header")}`}>
                          <span className="truncate">{selectedUser.name}</span>
                          {isCurrentChatPinned && <span title="Przypięty czat" className="text-[10px] shrink-0">📌</span>}
                        </div>
                        <div className="text-[9px] font-medium truncate">
                          {Number(selectedUser.id) === SYSTEM_ID ? (
                            <span className="text-amber-400 font-bold">System</span>
                          ) : (
                            <span className="text-emerald-400 flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"></span> {formatLastSeen(selectedUser.last_seen)}
                            </span>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-lg">💬</span>
                  <div>
                    <h3 className="font-black text-xs uppercase tracking-wider">Czat Klubowiczów</h3>
                    <p className="text-[10px] text-slate-400">Forma Marzeń</p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* MENU WIELKOŚCI CZCIONKI */}
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowSettingsMenu(!showSettingsMenu);
                  }}
                  className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs transition-all cursor-pointer border ${
                    showSettingsMenu
                      ? "bg-amber-400 text-slate-950 border-amber-300"
                      : "bg-slate-800 text-slate-300 border-slate-700 hover:text-white hover:bg-slate-700"
                  }`}
                  title="Ustawienia wielkości czcionki"
                >
                  ⚙️
                </button>

                {showSettingsMenu && (
                  <div className="absolute right-0 top-9 w-44 bg-slate-900 border border-slate-700 shadow-2xl rounded-2xl p-2 z-50 animate-in fade-in slide-in-from-top-2 space-y-1">
                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-400 px-2 pb-1 border-b border-slate-800">
                      Wielkość czcionki:
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSetFontSize("normal")}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        fontSizeScale === "normal"
                          ? "bg-amber-400 text-slate-950 font-black shadow-xs"
                          : "text-slate-300 hover:bg-slate-800 font-medium"
                      }`}
                    >
                      <span>Standardowa</span>
                      {fontSizeScale === "normal" && <span>✓</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetFontSize("large")}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        fontSizeScale === "large"
                          ? "bg-amber-400 text-slate-950 font-black shadow-xs"
                          : "text-slate-300 hover:bg-slate-800 font-medium"
                      }`}
                    >
                      <span>Duża (+15%)</span>
                      {fontSizeScale === "large" && <span>✓</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetFontSize("xlarge")}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        fontSizeScale === "xlarge"
                          ? "bg-amber-400 text-slate-950 font-black shadow-xs"
                          : "text-slate-300 hover:bg-slate-800 font-medium"
                      }`}
                    >
                      <span>Bardzo duża (+30%)</span>
                      {fontSizeScale === "xlarge" && <span>✓</span>}
                    </button>
                  </div>
                )}
              </div>

              {(selectedUser || selectedGroup) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowChatOptionsMenu(!showChatOptionsMenu);
                    }}
                    className={`w-7 h-7 rounded-full flex items-center justify-center font-black text-sm transition-all cursor-pointer border ${
                      showChatOptionsMenu
                        ? "bg-amber-400 text-slate-950 border-amber-300"
                        : "bg-slate-800 text-slate-300 border-slate-700 hover:text-white hover:bg-slate-700"
                    }`}
                    title="Więcej opcji"
                  >
                    •••
                  </button>

                  {showChatOptionsMenu && (
                    <div className="absolute right-0 top-9 w-48 bg-slate-900 border border-slate-700 shadow-2xl rounded-2xl p-1.5 z-50 animate-in fade-in slide-in-from-top-2 space-y-0.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          if (selectedGroup) togglePinChat(selectedGroup.id, "group", e);
                          else if (selectedUser) togglePinChat(selectedUser.id, "direct", e);
                          setShowChatOptionsMenu(false);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
                      >
                        <span className="text-amber-400 text-sm">📌</span>
                        <span>{isCurrentChatPinned ? "Odepnij z góry" : "Przypnij na górze"}</span>
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            if (selectedGroup) toggleArchiveChat(selectedGroup.id, "group", e);
                            else if (selectedUser) toggleArchiveChat(selectedUser.id, "direct", e);
                            setShowChatOptionsMenu(false);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
                        >
                          <span className="text-sm">📦</span>
                          <span>{isCurrentChatArchived ? "Przywróć z archiwum" : "Zarchiwizuj"}</span>
                        </button>
                      )}

                      {selectedUser && !isAdmin && (
                        <button
                          type="button"
                          onClick={(e) => handleDeleteDirectChat(selectedUser.id, e)}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                        >
                          <span className="text-sm">🗑️</span>
                          <span>Usuń rozmowę</span>
                        </button>
                      )}

                      {selectedGroup && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleMuteGroup();
                            setShowChatOptionsMenu(false);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
                        >
                          <span className="text-sm">{isCurrentGroupMuted ? "🔔" : "🔕"}</span>
                          <span>{isCurrentGroupMuted ? "Włącz powiadomienia" : "Wycisz grupę"}</span>
                        </button>
                      )}

                      {selectedGroup && (isAdmin || String(selectedGroup.tworca_id) === String(secondaryUserId || currentUserId)) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditGroupName(selectedGroup.nazwa);
                            setEditGroupCategory(selectedGroup.kategoria || "Ogólne");
                            setEditGroupIcon(selectedGroup.ikona || "🏋️‍♂️");
                            setShowEditGroupModal(true);
                            setShowChatOptionsMenu(false);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
                        >
                          <span className="text-sm">✏️</span>
                          <span>Edytuj grupę</span>
                        </button>
                      )}

                      {selectedGroup && selectedGroup.typ === "publiczna" && !isAdmin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleGroupMembership(selectedGroup, false);
                            setShowChatOptionsMenu(false);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                        >
                          <span className="text-sm">🚪</span>
                          <span>Opuść grupę</span>
                        </button>
                      )}

                      {selectedGroup && isAdmin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            handleDeleteGroup(selectedGroup.id, selectedGroup.nazwa, e);
                            setShowChatOptionsMenu(false);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-semibold text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer border-t border-slate-800 mt-1"
                        >
                          <span className="text-sm">🗑️</span>
                          <span>Usuń grupę</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCloseChat();
                }}
                className="text-slate-400 hover:text-white w-7 h-7 rounded-full bg-slate-800 flex items-center justify-center font-bold text-xs cursor-pointer transition-colors shrink-0"
              >
                ✕
              </button>
            </div>
          </div>

          {/* PRZEŁĄCZNIK W AKTYWNEJ GRUPIE */}
          {selectedGroup && (
            <div className="bg-slate-900 border-t border-slate-800 px-3 py-1.5 flex items-center justify-center gap-3 text-base shrink-0">
              <button
                type="button"
                onClick={() => setChatInsideTab("messages")}
                className={`w-10 h-8 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                  chatInsideTab === "messages"
                    ? "bg-amber-400 text-slate-950 shadow-sm"
                    : "text-slate-400 hover:text-white hover:bg-slate-800"
                }`}
                title="Wiadomości"
              >
                💬
              </button>
              <button
                type="button"
                onClick={() => setChatInsideTab("media")}
                className={`px-2.5 h-8 rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  chatInsideTab === "media"
                    ? "bg-amber-400 text-slate-950 shadow-sm font-bold text-xs"
                    : "text-slate-400 hover:text-white hover:bg-slate-800 text-xs"
                }`}
                title="Zdjęcia"
              >
                <ImageIcon className="w-4 h-4" />
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${chatInsideTab === "media" ? "bg-slate-950 text-amber-400 font-black" : "bg-slate-800 text-slate-300"}`}>
                  {conversationImages.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setChatInsideTab("members")}
                className={`px-2.5 h-8 rounded-xl flex items-center justify-center gap-1 transition-all cursor-pointer ${
                  chatInsideTab === "members"
                    ? "bg-amber-400 text-slate-950 shadow-sm font-bold text-xs"
                    : "text-slate-400 hover:text-white hover:bg-slate-800 text-xs"
                }`}
                title="Uczestnicy"
              >
                <span>👥</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${chatInsideTab === "members" ? "bg-slate-950 text-amber-400 font-black" : "bg-slate-800 text-slate-300"}`}>
                  {groupMembersList.length}
                </span>
              </button>
            </div>
          )}

          {/* PRZEŁĄCZNIK W AKTYWNEJ ROZMOWIE 1-NA-1 */}
          {selectedUser && (
            <div className="bg-slate-900 border-t border-slate-800 px-4 py-1.5 flex items-center justify-center gap-3 text-base shrink-0">
              <button
                type="button"
                onClick={() => setChatInsideTab("messages")}
                className={`w-10 h-8 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                  chatInsideTab === "messages"
                    ? "bg-amber-400 text-slate-950 shadow-sm"
                    : "text-slate-400 hover:text-white hover:bg-slate-800"
                }`}
                title="Wiadomości"
              >
                💬
              </button>
              <button
                type="button"
                onClick={() => setChatInsideTab("media")}
                className={`px-2.5 h-8 rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  chatInsideTab === "media"
                    ? "bg-amber-400 text-slate-950 shadow-sm font-bold text-xs"
                    : "text-slate-400 hover:text-white hover:bg-slate-800 text-xs"
                }`}
                title="Zdjęcia"
              >
                <ImageIcon className="w-4 h-4" />
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${chatInsideTab === "media" ? "bg-slate-950 text-amber-400 font-black" : "bg-slate-800 text-slate-300"}`}>
                  {conversationImages.length}
                </span>
              </button>
            </div>
          )}

          {/* WIDOK GŁÓWNY (LISTA ROZMÓW / GRUP - UKŁAD DWÓCH ZAKŁADEK) */}
          {!selectedUser && !selectedGroup ? (
            <div className="flex-1 flex flex-col overflow-hidden p-3 sm:p-3.5 space-y-2.5 bg-slate-50/50 min-h-0">
              <div className="flex items-center justify-between gap-1.5 border-b border-slate-200 pb-2 shrink-0">
                <div className="flex-1 grid grid-cols-2 gap-1 bg-slate-200/90 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => handleTabChange("direct")}
                    className={`py-1.5 rounded-lg text-xs font-bold transition-all relative flex items-center justify-center gap-1 cursor-pointer ${
                      activeTab === "direct" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <span>Prywatne</span>
                    {unreadDirectCount > 0 && (
                      <span className="bg-rose-500 text-white font-black text-[9px] px-1.5 py-0.2 rounded-full animate-pulse shadow-sm">
                        {unreadDirectCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTabChange("groups")}
                    className={`py-1.5 rounded-lg text-xs font-bold transition-all relative flex items-center justify-center gap-1 cursor-pointer ${
                      activeTab === "groups" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <span>Grupy ({allClubGroupsCount})</span>
                    {unreadGroupsCount > 0 && (
                      <span className="bg-rose-500 text-white font-black text-[9px] px-1.5 py-0.2 rounded-full animate-pulse shadow-sm">
                        {unreadGroupsCount}
                      </span>
                    )}
                  </button>
                </div>

                {isAdmin && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowBroadcastModal(true)}
                      className="w-8 h-8 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-base flex items-center justify-center shadow-xs transition-all cursor-pointer border border-amber-300 active:scale-95"
                      title="Wiadomość do wszystkich (Broadcast)"
                    >
                      +
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenCreateGroupModal("Ogólne")}
                      className="w-8 h-8 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-black text-base flex items-center justify-center shadow-xs transition-all cursor-pointer border border-sky-400 active:scale-95"
                      title="Nowa grupa"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>

              {activeTab === "direct" && (
                <>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="relative flex-1 min-w-0">
                      <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400 text-xs pointer-events-none">🔍</span>
                      <input
                        type="text"
                        placeholder="Szukaj: imię, nazwisko..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-500 shadow-sm"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenCreateGroupModal("Czaty grupowe")}
                      className="bg-slate-900 hover:bg-slate-800 text-white px-2.5 py-2 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0 flex items-center gap-1"
                      title="Utwórz nowy czat grupowy ze znajomymi"
                    >
                      <span>👥+</span>
                      <span className="hidden sm:inline text-[11px]">Grupa</span>
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 min-h-0">
                    {/* SEKCJA: NIEPRZECZYTANE ROZMOWY NA SAMEJ GÓRZE */}
                    {unreadDirectUsers.length > 0 && (
                      <div className="space-y-1 mb-2">
                        <div className="text-[10px] font-black uppercase tracking-wider text-rose-600 px-1 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                          <span>Nieprzeczytane ({unreadDirectUsers.length})</span>
                        </div>
                        {unreadDirectUsers.map((user: any) =>
                          renderDirectUserItem(user, pinnedChatIds.includes(`direct_${user.id}`))
                        )}
                      </div>
                    )}

                    {/* SEKCJA: CZATY GRUPOWE W ZAKŁADCE PRYWATNE */}
                    {directTabGroupChats.length > 0 && (
                      <div className="space-y-1 mb-2 bg-slate-100/60 p-2 rounded-2xl border border-slate-200">
                        <div className="flex items-center justify-between px-1 pb-1">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1">
                            <span>👥</span> Czaty grupowe ({directTabGroupChats.length})
                          </span>
                          {directTabGroupChats.length > 3 && (
                            <button
                              type="button"
                              onClick={() => setIsDirectGroupsExpanded(!isDirectGroupsExpanded)}
                              className="text-[10px] font-bold text-amber-700 hover:text-amber-900 cursor-pointer"
                            >
                              {isDirectGroupsExpanded ? "Zwiń ▲" : `Pokaż wszystkie (${directTabGroupChats.length}) ▼`}
                            </button>
                          )}
                        </div>

                        {(isDirectGroupsExpanded ? directTabGroupChats : directTabGroupChats.slice(0, 3)).map((group: any) =>
                          renderGroupItem(group, pinnedChatIds.includes(`group_${group.id}`))
                        )}
                      </div>
                    )}

                    {/* PRZYPIĘTE ROZMOWY 1-NA-1 (KTÓRE NIE MAJĄ NIEPRZECZYTANYCH) */}
                    {pinnedDirectUsers.length > 0 && (
                      <div className="space-y-1 mb-2">
                        <div className="text-[10px] font-black uppercase tracking-wider text-amber-700 px-1 flex items-center gap-1">
                          <span>📌</span> Przypięte rozmowy ({pinnedDirectUsers.length})
                        </div>
                        {pinnedDirectUsers.map((user: any) => renderDirectUserItem(user, true))}
                      </div>
                    )}

                    {/* POZOSTAŁE ROZMOWY 1-NA-1 */}
                    {regularDirectUsers.length > 0 && (
                      <div className="space-y-1">
                        {(unreadDirectUsers.length > 0 || pinnedDirectUsers.length > 0 || directTabGroupChats.length > 0) && (
                          <div className="text-[10px] font-black uppercase tracking-wider text-slate-400 px-1 mt-2">
                            Rozmowy prywatne
                          </div>
                        )}
                        {regularDirectUsers.map((user: any) => renderDirectUserItem(user, false))}
                      </div>
                    )}

                    {activeDirectUsers.length === 0 && archivedDirectUsers.length === 0 && directTabGroupChats.length === 0 && (
                      <div className="py-12 text-center text-slate-400 text-xs space-y-1">
                        <div>Brak wyników wyszukiwania.</div>
                        <p className="text-[10px]">Wpisz nazwisko lub imię w wyszukiwarce powyżej.</p>
                      </div>
                    )}

                    {/* SEKCJA ARCHIWUM DLA ADMINA */}
                    {isAdmin && archivedDirectUsers.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-slate-200">
                        <button
                          type="button"
                          onClick={() => setShowArchivedDirect(!showArchivedDirect)}
                          className="w-full flex items-center justify-between text-xs font-bold text-slate-500 hover:text-slate-800 py-1 px-1 transition-colors cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5">
                            <span>📦</span> Zarchiwizowane rozmowy ({archivedDirectUsers.length})
                          </span>
                          <span className="text-[10px]">{showArchivedDirect ? "▲ Ukryj" : "▼ Pokaż"}</span>
                        </button>

                        {showArchivedDirect && (
                          <div className="space-y-1.5 mt-2">
                            {archivedDirectUsers.map((user: any) => (
                              <div
                                key={user.id}
                                className="w-full p-2.5 rounded-2xl border bg-slate-100/70 border-slate-200 flex items-center justify-between shadow-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    selectedUserRef.current = user;
                                    setSelectedUser(user);
                                    fetchDirectMessages(user);
                                    setChatInsideTab("messages");
                                  }}
                                  className="flex items-center gap-2.5 overflow-hidden flex-1 text-left cursor-pointer min-w-0"
                                >
                                  <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden">
                                    {user.avatar ? <img src={user.avatar} alt={user.name} className="w-full h-full object-cover" /> : <span>👤</span>}
                                  </div>
                                  <div className="overflow-hidden min-w-0 flex-1">
                                    <div className="font-bold text-xs text-slate-700 truncate">{user.name}</div>
                                    <div className="text-[9px] text-slate-400">Zarchiwizowane</div>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => toggleArchiveChat(user.id, "direct", e)}
                                  className="text-[10px] font-bold text-slate-600 bg-white hover:bg-slate-200 px-2 py-1 rounded-lg border border-slate-200 shadow-xs cursor-pointer shrink-0 ml-2"
                                  title="Przywróć do aktywnych"
                                >
                                  Przywróć ↩
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
              {activeTab === "groups" && (
                <div className="flex-1 flex flex-col overflow-hidden space-y-2 min-h-0">
                  <div className="flex items-center justify-between gap-1.5 border-b border-slate-200 pb-1.5 text-xs font-bold shrink-0">
                    <div className="flex gap-1.5 overflow-x-auto">
                      <button
                        onClick={() => setGroupFilterTab("my")}
                        className={`pb-1 px-1 transition-colors cursor-pointer whitespace-nowrap ${groupFilterTab === "my" ? "border-b-2 border-slate-900 text-slate-900 font-black" : "text-slate-400 hover:text-slate-600"}`}
                      >
                        Moje grupy ({activeMyGroups.length})
                      </button>
                      <button
                        onClick={() => setGroupFilterTab("public")}
                        className={`pb-1 px-1 transition-colors cursor-pointer whitespace-nowrap ${groupFilterTab === "public" ? "border-b-2 border-amber-500 text-amber-700 font-black" : "text-slate-400 hover:text-slate-600"}`}
                      >
                        Otwarte ({publicDiscoverGroups.length})
                      </button>
                      <button
                        onClick={() => setGroupFilterTab("closed")}
                        className={`pb-1 px-1 transition-colors cursor-pointer whitespace-nowrap ${groupFilterTab === "closed" ? "border-b-2 border-slate-700 text-slate-800 font-black" : "text-slate-400 hover:text-slate-600"}`}
                      >
                        Zamknięte ({closedDiscoverGroups.length})
                      </button>
                    </div>

                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowCategoryManagerModal(true)}
                        className="text-[10px] font-black text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 px-2 py-1 rounded-lg border border-amber-300 transition-all cursor-pointer flex items-center gap-1 shadow-2xs shrink-0"
                        title="Ustal kolejność i edytuj nazwy kategorii"
                      >
                        <span>⚙️</span> Kategorie
                      </button>
                    )}
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-0">
                    {groupFilterTab === "my" && (
                      <>
                        {(() => {
                          const unreadGroupList = activeMyGroups.filter((g: any) =>
                            messages.some(
                              (m: any) =>
                                String(m.grupa_id) === String(g.id) &&
                                !effectiveIds.includes(String(m.nadawca_id)) &&
                                !m.przeczytana
                            )
                          );
                          const unreadIds = new Set(unreadGroupList.map((g: any) => String(g.id)));

                          return (
                            <>
                              {/* NIEPRZECZYTANE GRUPY WYRÓŻNIONE NA SAMEJ GÓRZE */}
                              {unreadGroupList.length > 0 && (
                                <div className="space-y-1.5 mb-2">
                                  <div className="text-[10px] font-black uppercase tracking-wider text-rose-600 px-1 flex items-center gap-1">
                                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                                    <span>Nieprzeczytane grupy ({unreadGroupList.length})</span>
                                  </div>
                                  {unreadGroupList.map((group: any) =>
                                    renderGroupItem(group, pinnedChatIds.includes(`group_${group.id}`))
                                  )}
                                </div>
                              )}

                              {/* PRZYPIĘTE GRUPY (BEZ NOWYCH WIADOMOŚCI) */}
                              {pinnedMyGroups.filter((g: any) => !unreadIds.has(String(g.id))).length > 0 && (
                                <div className="space-y-1.5">
                                  <div className="text-[10px] font-black uppercase tracking-wider text-amber-700 px-1 flex items-center gap-1">
                                    <span>📌</span> Przypięte grupy ({pinnedMyGroups.filter((g: any) => !unreadIds.has(String(g.id))).length})
                                  </div>
                                  {pinnedMyGroups
                                    .filter((g: any) => !unreadIds.has(String(g.id)))
                                    .map((group: any) => renderGroupItem(group, true))}
                                </div>
                              )}

                              {/* POZOSTAŁE GRUPY WG KATEGORII */}
                              {sortedCategoryNames.map((categoryName) => {
                                const rawGroupList = myGroupsByCategory[categoryName] || [];
                                const groupList = rawGroupList.filter((g: any) => !unreadIds.has(String(g.id)));
                                if (groupList.length === 0) return null;

                                return (
                                  <div key={categoryName} className="space-y-1.5 pt-1">
                                    <div className="text-[11px] font-bold text-slate-400 px-1 flex items-center justify-between">
                                      <span>{categoryName}</span>
                                    </div>
                                    {groupList.map((group: any) => renderGroupItem(group, false))}
                                  </div>
                                );
                              })}
                            </>
                          );
                        })()}

                        {activeMyGroups.length === 0 && archivedMyGroups.length === 0 && (
                          <div className="py-12 text-center text-slate-400 text-xs space-y-1">
                            <div>Nie należysz jeszcze do żadnej grupy.</div>
                            <p className="text-[10px]">Sprawdź zakładkę "Otwarte" lub "Zamknięte", aby dołączyć do dyskusji.</p>
                          </div>
                        )}

                        {isAdmin && archivedMyGroups.length > 0 && (
                          <div className="mt-4 pt-3 border-t border-slate-200">
                            <button
                              type="button"
                              onClick={() => setShowArchivedGroups(!showArchivedGroups)}
                              className="w-full flex items-center justify-between text-xs font-bold text-slate-500 hover:text-slate-800 py-1 px-1 transition-colors cursor-pointer"
                            >
                              <span className="flex items-center gap-1.5">
                                <span>📦</span> Zarchiwizowane grupy ({archivedMyGroups.length})
                              </span>
                              <span className="text-[10px]">{showArchivedGroups ? "▲ Ukryj" : "▼ Pokaż"}</span>
                            </button>

                            {showArchivedGroups && (
                              <div className="space-y-1.5 mt-2">
                                {archivedMyGroups.map((group: any) => (
                                  <div
                                    key={group.id}
                                    className="w-full p-2.5 rounded-2xl border bg-slate-100/70 border-slate-200 flex items-center justify-between shadow-xs"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        selectedGroupRef.current = group;
                                        setSelectedGroup(group);
                                        setChatInsideTab("messages");
                                      }}
                                      className="flex items-center gap-2.5 overflow-hidden flex-1 text-left cursor-pointer min-w-0"
                                    >
                                      <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden">
                                        {renderGroupIcon(group.ikona, group.typ)}
                                      </div>
                                      <div className="overflow-hidden min-w-0 flex-1">
                                        <div className="font-bold text-xs text-slate-700 truncate">{group.nazwa}</div>
                                        <div className="text-[9px] text-slate-400">Zarchiwizowane</div>
                                      </div>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => toggleArchiveChat(group.id, "group", e)}
                                      className="text-[10px] font-bold text-slate-600 bg-white hover:bg-slate-200 px-2 py-1 rounded-lg border border-slate-200 shadow-xs cursor-pointer shrink-0 ml-2"
                                      title="Przywróć grupę"
                                    >
                                      Przywróć ↩
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => handleDeleteGroup(group.id, group.nazwa, e)}
                                      className="text-slate-400 hover:text-rose-600 p-1 text-xs transition-colors cursor-pointer rounded-lg ml-1"
                                      title="Usuń grupę na stałe"
                                    >
                                      🗑️
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}

                    {groupFilterTab === "public" && (
                      <>
                        {publicDiscoverGroups.map((group: any) => {
                          const count = getGroupMembersCount(group);
                          return (
                            <div
                              key={group.id}
                              className="w-full p-2.5 rounded-2xl border bg-white border-amber-200 flex items-center justify-between shadow-sm gap-2"
                            >
                              <div className="flex items-center gap-2.5 overflow-hidden min-w-0 flex-1">
                                <div className="w-9 h-9 rounded-full bg-amber-100 text-amber-900 border border-amber-300 flex items-center justify-center font-bold text-sm shrink-0 overflow-hidden">
                                  {renderGroupIcon(group.ikona, group.typ)}
                                </div>
                                <div className="overflow-hidden min-w-0 flex-1">
                                  <div className="font-bold text-xs text-slate-900 truncate">{group.nazwa}</div>
                                  <div className="text-[10px] text-amber-700 truncate">
                                    {group.kategoria ? `${group.kategoria} • ` : ""}
                                    {count} {count === 1 ? "uczestnik" : "uczestników"}
                                  </div>
                                </div>
                              </div>

                              <button
                                onClick={() => handleToggleGroupMembership(group, true)}
                                className="bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-[10px] px-3 py-1.5 rounded-xl shadow-sm transition-all shrink-0 cursor-pointer whitespace-nowrap"
                              >
                                + Dołącz
                              </button>
                            </div>
                          );
                        })}

                        {publicDiscoverGroups.length === 0 && (
                          <div className="py-12 text-center text-slate-400 text-xs space-y-1">
                            <div>Brak nowych grup publicznych.</div>
                            <p className="text-[10px]">Należysz już do wszystkich otwartych dyskusji!</p>
                          </div>
                        )}
                      </>
                    )}

                    {groupFilterTab === "closed" && (
                      <>
                        {closedDiscoverGroups.map((group: any) => {
                          const myIdStr = String(secondaryUserId || currentUserId);
                          const pendingList = Array.isArray(group.prosby_ids) ? group.prosby_ids.map(String) : [];
                          const hasRequested = pendingList.includes(myIdStr);
                          const count = getGroupMembersCount(group);

                          return (
                            <div
                              key={group.id}
                              className="w-full p-2.5 rounded-2xl border bg-white border-slate-200 flex items-center justify-between shadow-sm gap-2"
                            >
                              <div className="flex items-center gap-2.5 overflow-hidden min-w-0 flex-1">
                                <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-800 border border-slate-300 flex items-center justify-center font-bold text-sm shrink-0 overflow-hidden">
                                  {renderGroupIcon(group.ikona, group.typ)}
                                </div>
                                <div className="overflow-hidden min-w-0 flex-1">
                                  <div className="font-bold text-xs text-slate-900 truncate flex items-center gap-1">
                                    <span className="shrink-0">🔒</span>
                                    <span className="truncate">{group.nazwa}</span>
                                  </div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {group.kategoria ? `${group.kategoria} • ` : ""}Zamknięta • {count} {count === 1 ? "osoba" : "osób"}
                                  </div>
                                </div>
                              </div>

                              <div className="shrink-0">
                                {isAdmin ? (
                                  <button
                                    onClick={() => {
                                      selectedGroupRef.current = group;
                                      setSelectedGroup(group);
                                      setChatInsideTab("messages");
                                    }}
                                    className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-[10px] px-3 py-1.5 rounded-xl shadow-sm transition-all cursor-pointer whitespace-nowrap"
                                  >
                                    Zarządzaj
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => !hasRequested && handleRequestJoinGroup(group)}
                                    disabled={hasRequested}
                                    className={`font-black text-[10px] px-3 py-1.5 rounded-xl shadow-sm transition-all cursor-pointer whitespace-nowrap ${
                                      hasRequested
                                        ? "bg-slate-100 text-slate-500 border border-slate-200 cursor-not-allowed"
                                        : "bg-slate-900 hover:bg-slate-800 text-white"
                                    }`}
                                  >
                                    {hasRequested ? "Oczekuje ⏳" : "Poproś o dołączenie"}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {closedDiscoverGroups.length === 0 && (
                          <div className="py-12 text-center text-slate-400 text-xs space-y-1">
                            <div>Brak innych grup zamkniętych.</div>
                            <p className="text-[10px]">Wszystkie grupy zamknięte są w Twojej liście.</p>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : chatInsideTab === "media" ? (
            /* WIDOK GALERII ZDJĘĆ */
            <div className="flex-1 flex flex-col overflow-hidden bg-slate-100 p-3 min-h-0">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200 mb-2 shrink-0">
                <span className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <ImageIcon className="w-4 h-4 text-amber-500" /> Udostępnione Zdjęcia ({conversationImages.length})
                </span>
                <span className="text-[10px] text-slate-500">Kliknij zdjęcie, aby powiększyć</span>
              </div>

              <div className="flex-1 overflow-y-auto pr-1 min-h-0">
                {conversationImages.length > 0 ? (
                  <div className="grid grid-cols-3 gap-2">
                    {conversationImages.map((imgMsg: any, idx: number) => {
                      const msgDate = imgMsg.created_at
                        ? new Date(imgMsg.created_at).toLocaleDateString("pl-PL", {
                            day: "2-digit",
                            month: "2-digit",
                          })
                        : "";

                      return (
                        <div
                          key={`${imgMsg.id || idx}-${imgMsg.attachment_url}`}
                          onClick={() => setFullscreenImage(imgMsg.attachment_url)}
                          className="relative group aspect-square rounded-xl overflow-hidden border border-slate-300 bg-slate-200 cursor-pointer shadow-sm hover:border-amber-400 transition-all"
                        >
                          <img
                            src={imgMsg.attachment_url}
                            alt={imgMsg.attachment_name || "Zdjęcie"}
                            className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-200"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-1 text-[9px] text-white flex justify-between items-end opacity-90">
                            <span className="truncate max-w-[60px] font-medium">{imgMsg.nadawca_nazwa?.split(" ")[0]}</span>
                            <span className="text-[8px] opacity-75 font-mono">{msgDate}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-20 text-center text-slate-400 text-xs space-y-2">
                    <div className="w-10 h-10 mx-auto rounded-full bg-slate-200 flex items-center justify-center text-slate-400">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                    <div>Brak zdjęć w tej rozmowie.</div>
                    <p className="text-[10px]">Zdjęcia przesłane przez uczestników pojawią się tutaj automatycznie.</p>
                  </div>
                )}
              </div>
            </div>
          ) : chatInsideTab === "members" ? (
            /* WIDOK LISTY UCZESTNIKÓW W GRUPIE */
            <div className="flex-1 flex flex-col overflow-hidden bg-slate-100 p-3 space-y-3 min-h-0">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200 shrink-0">
                <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
                  Uczestnicy grupy ({groupMembersList.length})
                </span>
                {(isAdmin || String(selectedGroup?.tworca_id) === String(secondaryUserId || currentUserId)) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedInviteMembers([]);
                      setShowInviteModal(true);
                    }}
                    className="bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-[10px] px-2.5 py-1 rounded-xl shadow-sm transition-all cursor-pointer"
                  >
                    + Zaproś klubowicza
                  </button>
                )}
              </div>

              {isAdmin && groupPendingRequestsList.length > 0 && (
                <div className="bg-amber-50 border border-amber-300 rounded-2xl p-2.5 space-y-2 shadow-sm shrink-0">
                  <div className="text-[11px] font-black text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                    <span>⏳</span> Oczekujące prośby ({groupPendingRequestsList.length})
                  </div>
                  <div className="space-y-1.5">
                    {groupPendingRequestsList.map((pendingUser: any) => (
                      <div key={pendingUser.id} className="flex items-center justify-between bg-white p-2 rounded-xl border border-amber-200 text-xs">
                        <span className="font-bold text-slate-900 truncate max-w-[150px]">{pendingUser.name}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleAcceptJoinRequest(selectedGroup, pendingUser.id)}
                            className="bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-[10px] px-2 py-0.5 rounded-lg cursor-pointer"
                          >
                            Akceptuj
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRejectJoinRequest(selectedGroup, pendingUser.id)}
                            className="bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-[10px] px-2 py-0.5 rounded-lg cursor-pointer"
                          >
                            Odrzuć
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 min-h-0">
                {groupMembersList.map((member: any) => {
                  const isSys = Number(member.id) === SYSTEM_ID;
                  const isMbrAdmin = ADMIN_EMAILS.includes(member.email) || Number(member.id) === 999999999;
                  const isMe = effectiveIds.includes(String(member.id));
                  const canManage = (isAdmin || String(selectedGroup?.tworca_id) === String(secondaryUserId || currentUserId)) && !isMbrAdmin && !isSys && !isMe;

                  return (
                    <div
                      key={member.id}
                      className="w-full p-2.5 rounded-2xl border bg-white border-slate-200 flex items-center justify-between shadow-sm"
                    >
                      <div className="flex items-center gap-3 overflow-hidden min-w-0 flex-1">
                        <div className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center font-bold text-xs shrink-0 border ${isSys ? "bg-amber-400 text-slate-950 border-amber-300" : "bg-sky-100 text-sky-950 border-amber-400"}`}>
                          {member.avatar ? (
                            <img src={member.avatar} alt={member.name} className="w-full h-full object-cover" />
                          ) : isSys ? (
                            <span>👑</span>
                          ) : (
                            <span>👤</span>
                          )}
                        </div>
                        <div className="overflow-hidden min-w-0 flex-1">
                          <div className="font-bold text-xs text-slate-900 truncate">{member.name}</div>
                          <div className="text-[10px] font-medium text-slate-500 truncate mt-0.5">
                            {isSys ? (
                              <span className="text-amber-600 font-bold">System</span>
                            ) : isMbrAdmin ? (
                              <span className="text-amber-700 font-bold">Trener / Admin</span>
                            ) : (
                              <span>Klubowicz</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {canManage && (
                        <div className="flex items-center gap-1 shrink-0 ml-2">
                          <button
                            type="button"
                            onClick={() => handleRemoveMemberFromGroup(member.id)}
                            className="text-[10px] font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-lg cursor-pointer"
                            title="Usuń z grupy"
                          >
                            Usuń
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBanUserFromGroup(member.id)}
                            className="text-[10px] font-black text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2 py-1 rounded-lg cursor-pointer"
                            title="Zbanuj w grupie"
                          >
                            Zbanuj
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {isAdmin && groupBannedList.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-slate-200 space-y-1.5">
                    <div className="text-[10px] font-black text-rose-600 uppercase tracking-wider">
                      🚫 Zbanowani w tej grupie ({groupBannedList.length})
                    </div>
                    {groupBannedList.map((bannedUser: any) => (
                      <div
                        key={bannedUser.id}
                        className="w-full p-2 rounded-xl border bg-rose-50/50 border-rose-200 flex items-center justify-between text-xs"
                      >
                        <span className="text-slate-800 font-semibold truncate">{bannedUser.name}</span>
                        <button
                          type="button"
                          onClick={() => handleUnbanUserFromGroup(bannedUser.id)}
                          className="bg-white border border-rose-300 text-rose-700 hover:bg-rose-100 font-bold text-[10px] px-2 py-0.5 rounded-lg cursor-pointer"
                        >
                          Odbanuj
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* WIDOK AKTYWNEJ ROZMOWY (WIADOMOŚCI) */
            <div className="flex-1 flex flex-col overflow-hidden bg-slate-50 min-h-0 w-full relative">
              {isAdmin && isCurrentChatArchived && (
                <div className="bg-slate-200/90 border-b border-slate-300 px-3 py-1.5 flex items-center justify-between text-[11px] font-medium text-slate-700 shadow-inner shrink-0">
                  <div className="flex items-center gap-1.5 truncate">
                    <span>📦</span>
                    <span>Ta rozmowa jest zarchiwizowana.</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      if (selectedGroup) toggleArchiveChat(selectedGroup.id, "group", e);
                      else if (selectedUser) toggleArchiveChat(selectedUser.id, "direct", e);
                    }}
                    className="font-bold text-slate-900 bg-white hover:bg-slate-100 px-2.5 py-0.5 rounded-md border border-slate-300 text-[10px] shadow-2xs shrink-0 cursor-pointer"
                  >
                    Przywróć ↩
                  </button>
                </div>
              )}

              {pinnedMessage && (
                <div className="bg-amber-50 border-b border-amber-200 px-3 py-2 flex items-center justify-between text-xs shadow-inner shrink-0">
                  <div className="flex items-center gap-2 overflow-hidden min-w-0 flex-1">
                    <span className="text-amber-600 font-bold text-sm shrink-0">📌</span>
                    <div className="truncate min-w-0 flex-1">
                      <span className="font-bold text-slate-900 mr-1">Przypięta:</span>
                      <span className="text-slate-700 truncate">{pinnedMessage.tresc || (pinnedMessage.attachment_url ? "📎 Załącznik" : "")}</span>
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => handlePinMessage(pinnedMessage)}
                      className="text-[10px] font-bold text-rose-600 hover:text-rose-800 shrink-0 ml-2 cursor-pointer bg-white px-2 py-0.5 rounded border border-rose-200"
                      title="Odepnij wiadomość"
                    >
                      Odepnij
                    </button>
                  )}
                </div>
              )}

              {/* LISTA WIADOMOŚCI Z OBSŁUGĄ RESIZEOBSERVER I ZAPASEM DOLNYM */}
              <div
                ref={messagesScrollRef}
                onScroll={handleScroll}
                onTouchStart={() => {
                  isUserTouchingRef.current = true;
                }}
                onTouchEnd={() => {
                  isUserTouchingRef.current = false;
                }}
                className="flex-1 overflow-y-auto p-3 sm:p-4 min-h-0 w-full pb-16 [overflow-anchor:none]"
                style={{
                  WebkitOverflowScrolling: "touch",
                  overscrollBehaviorY: "contain",
                  overflowAnchor: "none",
                }}
              >
                <div ref={messagesContentRef} className="space-y-3">
                  {(selectedGroup ? groupMessages : activeChatMessages).map((msg: any) => {
                    const isMe = effectiveIds.includes(String(msg.nadawca_id));
                    const isSpecial =
                      Number(msg.nadawca_id) === SYSTEM_ID ||
                      msg.nadawca_id === null ||
                      msg.is_system ||
                      msg.nadawca_rola === "system" ||
                      msg.tresc?.includes("[REMINDER_5MIN_") ||
                      msg.tresc?.includes("[REMINDER_END_OF_DAY_") ||
                      msg.tresc?.includes("🎖️") ||
                      msg.tresc?.includes("⚔️") ||
                      msg.tresc?.includes("🎂") ||
                      msg.tresc?.includes("Bazy Wiedzy");

                    const messageDateTime = msg.created_at
                      ? new Date(msg.created_at).toLocaleString("pl-PL", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "";

                    const readTime = msg.przeczytana_at
                      ? new Date(msg.przeczytana_at).toLocaleString("pl-PL", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : null;

                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isSpecial ? "items-center w-full my-1.5" : isMe ? "items-end" : "items-start"}`}
                      >
                        <MessageItem msg={msg} isMe={isMe} />

                        <div className="flex items-center gap-2 mt-1 px-1">
                          <span className={`${getChatTextClass("meta")} text-slate-400 font-mono`}>{messageDateTime}</span>
                          {isMe && !selectedGroup && (
                            <span className={`${getChatTextClass("meta")} text-slate-400 font-medium`}>
                              {msg.przeczytana && readTime ? `✓✓ Przeczytano: ${readTime}` : "✓ Wysłano"}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {/* ANIMOWANY WSKAŹNIK PISANIA NA ŻYWO */}
                  {Object.keys(typingUsers).length > 0 && (
                    <div className="flex items-center gap-2 text-slate-500 text-xs italic px-1 py-1 animate-in fade-in">
                      <div className="flex items-center gap-1.5 bg-white border border-slate-200 px-3 py-1.5 rounded-2xl shadow-xs">
                        <span className="text-[10px] font-bold text-slate-600">
                          {Object.values(typingUsers).map((u) => u.name.split(" ")[0]).join(", ")} pisze wiadomość
                        </span>
                        <div className="flex gap-1 items-center ml-1">
                          <span className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                          <span className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                          <span className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-bounce"></span>
                        </div>
                      </div>
                    </div>
                  )}

                  {(selectedGroup ? groupMessages : activeChatMessages).length === 0 && (
                    <div className="py-12 text-center text-slate-400 text-xs space-y-1">
                      <div>👋 Rozpocznij rozmowę!</div>
                      <p className="text-[10px]">
                        {selectedGroup
                          ? "Napisz pierwszą wiadomość do wszystkich uczestników tej grupy."
                          : Number(selectedUser?.id) === SYSTEM_ID
                          ? "Tutaj pojawiać się będą oficjalne powiadomienia o odznakach, suplementach, urodzinach, wydarzeniach i obecnościach."
                          : "Napisz pierwszą wiadomość do tego klubowicza."}
                      </p>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>
              </div>

              {/* PŁYWAJĄCY PRZYCISK ZE STRZAŁKĄ DO POWROTU NA DÓŁ */}
              {showScrollBottomBtn && (
                <button
                  type="button"
                  onClick={() => scrollToBottom(true)}
                  className="absolute right-4 bottom-20 z-20 bg-amber-400 hover:bg-amber-500 text-slate-950 p-2.5 rounded-full shadow-2xl border-2 border-slate-900 transition-all cursor-pointer flex items-center justify-center animate-bounce hover:scale-105 active:scale-95"
                  title="Przewiń na sam dół"
                >
                  <span className="text-sm font-black leading-none">⬇️</span>
                </button>
              )}

              {/* PODGLĄD ODPOWIADANIA NA WIADOMOŚĆ (SWIPE-TO-REPLY) */}
              {replyingToMessage && (
                <div className="px-3 py-2 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-xs animate-in slide-in-from-bottom-2 select-none shrink-0 w-full">
                  <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0 mr-2">
                    <span className="text-amber-400 text-sm font-bold shrink-0">↩</span>
                    <div className="overflow-hidden min-w-0 flex-1">
                      <div className="text-[11px] font-bold text-amber-400 truncate">
                        Odpowiadanie: {replyingToMessage.nadawca_nazwa || "Klubowicz"}
                      </div>
                      <div className="text-[10px] text-slate-300 truncate opacity-90">
                        {replyingToMessage.tresc || (replyingToMessage.attachment_url ? "📎 Załącznik" : "Wiadomość")}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingToMessage(null)}
                    className="w-6 h-6 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center font-bold text-xs cursor-pointer shrink-0 transition-colors"
                    title="Anuluj odpowiadanie"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* PODGLĄD WIELU ZAŁĄCZNIKÓW PRZED WYSŁANIEM */}
              {filePreviews.length > 0 && (
                <div className="px-3 py-2 bg-amber-50 border-t border-amber-200 flex items-center gap-2 overflow-x-auto shrink-0 w-full">
                  {filePreviews.map((p, idx) => (
                    <div key={idx} className="relative shrink-0 group">
                      {p.type === "image" ? (
                        <img src={p.url} alt={p.name} className="w-12 h-12 rounded-xl object-cover border border-amber-300 shadow-xs" />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-slate-200 flex items-center justify-center text-xs font-bold border border-slate-300">
                          📄
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveSelectedFile(idx)}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-rose-500 hover:bg-rose-600 text-white rounded-full text-[10px] font-black flex items-center justify-center cursor-pointer shadow-sm transition-colors"
                        title="Usuń to zdjęcie"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <span className="text-[10px] font-bold text-amber-900 ml-1 whitespace-nowrap">
                    Wybrano: {filePreviews.length}
                  </span>
                </div>
              )}

              {/* FORMULARZ WYSYŁANIA WIADOMOŚCI */}
              <form
                onSubmit={handleSendMessage}
                className="p-2 sm:p-3 bg-white border-t border-slate-200 flex items-center gap-1.5 sm:gap-2 shrink-0 w-full min-w-0"
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  multiple
                  className="hidden"
                  accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center text-base sm:text-lg transition-colors cursor-pointer shrink-0"
                  title="Dodaj zdjęcia / pliki (możesz wybrać kilka)"
                >
                  📎
                </button>

                <input
                  type="text"
                  placeholder={
                    replyingToMessage
                      ? `Odpowiedź do: ${replyingToMessage.nadawca_nazwa}...`
                      : selectedGroup
                      ? "Napisz na czacie grupowym..."
                      : Number(selectedUser?.id) === SYSTEM_ID
                      ? "Napisz do administracji..."
                      : "Napisz wiadomość..."
                  }
                  value={newMessage}
                  onChange={(e) => {
                    setNewMessage(e.target.value);
                    handleTypingBroadcast();
                  }}
                  className={`flex-1 min-w-0 bg-slate-100 border border-slate-200 rounded-xl px-3 py-2 sm:px-3.5 sm:py-2.5 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-500 ${getChatTextClass("message")}`}
                />

                <button
                  type="submit"
                  disabled={isUploading || (!newMessage.trim() && selectedFiles.length === 0)}
                  className="bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-colors shadow-sm cursor-pointer shrink-0 flex items-center justify-center whitespace-nowrap"
                >
                  {isUploading ? "..." : "Wyślij"}
                </button>
              </form>
            </div>
          )}

          {/* PEŁNOEKRANOWY LIGHTBOX ZDJĘCIA */}
          {fullscreenImage && (
            <div
              onClick={() => setFullscreenImage(null)}
              className="fixed inset-0 bg-slate-950/98 backdrop-blur-md z-[99999] flex flex-col items-center justify-between p-3 sm:p-5 animate-in fade-in select-none"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-4xl flex justify-between items-center text-white pb-3 border-b border-slate-800 shrink-0"
              >
                <span className="text-xs sm:text-sm font-bold text-slate-300">Podgląd zdjęcia</span>
                <div className="flex items-center gap-3">
                  <a
                    href={fullscreenImage}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                    className="text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-500 px-3 py-1.5 rounded-xl border border-amber-300 flex items-center gap-1 shadow-sm transition-all"
                  >
                    ⬇️ Pobierz
                  </a>
                  <button
                    type="button"
                    onClick={() => setFullscreenImage(null)}
                    className="text-slate-300 hover:text-white font-black text-sm bg-slate-800 hover:bg-slate-700 w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div
                onClick={(e) => e.stopPropagation()}
                className="flex-1 flex items-center justify-center p-2 w-full max-w-5xl min-h-0"
              >
                <img
                  src={fullscreenImage}
                  alt="Pełny podgląd"
                  className="max-h-[85vh] max-w-[95vw] object-contain rounded-2xl shadow-2xl"
                />
              </div>
            </div>
          )}

          {/* MODAL ZARZĄDZANIA KATEGORIAMI */}
          {showCategoryManagerModal && (
            <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 animate-in fade-in">
              <div className="bg-white rounded-3xl p-4 w-full max-w-sm max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between border-b pb-2 shrink-0">
                  <div className="font-black text-xs uppercase tracking-wider text-slate-900 flex items-center gap-2">
                    <span>⚙️</span> Zarządzanie Kategoriami
                  </div>
                  <button type="button" onClick={() => setShowCategoryManagerModal(false)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">
                    ✕
                  </button>
                </div>

                <div className="flex gap-1.5 shrink-0">
                  <input
                    type="text"
                    placeholder="Nowa nazwa kategorii..."
                    value={newCategoryInput}
                    onChange={(e) => setNewCategoryInput(e.target.value)}
                    className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddNewCategory}
                    disabled={!newCategoryInput.trim()}
                    className="bg-amber-400 hover:bg-amber-500 disabled:opacity-50 text-slate-950 font-black text-xs px-3 py-1.5 rounded-xl shadow-xs transition-all cursor-pointer shrink-0"
                  >
                    + Dodaj
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-1.5 bg-slate-50 p-2 rounded-xl border border-slate-200 min-h-0">
                  {categoriesOrder.map((catName, index) => {
                    const isEditing = editingCategoryOldName === catName;

                    return (
                      <div
                        key={catName}
                        className="flex items-center justify-between bg-white p-2 rounded-xl border border-slate-200 text-xs shadow-2xs gap-1.5"
                      >
                        {isEditing ? (
                          <div className="flex items-center gap-1 flex-1 min-w-0">
                            <input
                              type="text"
                              value={editingCategoryNewName}
                              onChange={(e) => setEditingCategoryNewName(e.target.value)}
                              className="flex-1 min-w-0 bg-slate-50 border border-amber-400 rounded-lg px-2 py-0.5 text-xs text-slate-900 font-bold focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => handleRenameCategory(catName, editingCategoryNewName)}
                              className="text-emerald-600 hover:text-emerald-700 font-black p-1 text-xs cursor-pointer shrink-0"
                              title="Zapisz"
                            >
                              ✓
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCategoryOldName(null)}
                              className="text-slate-400 hover:text-slate-600 font-bold p-1 text-xs cursor-pointer shrink-0"
                              title="Anuluj"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="font-bold text-slate-800 truncate flex-1">{catName}</span>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCategoryOldName(catName);
                                  setEditingCategoryNewName(catName);
                                }}
                                className="text-slate-400 hover:text-slate-700 p-1 text-xs cursor-pointer"
                                title="Zmień nazwę kategorii"
                              >
                                ✏️
                              </button>

                              <button
                                type="button"
                                disabled={index === 0}
                                onClick={() => handleMoveCategory(index, "up")}
                                className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 disabled:opacity-30 text-slate-700 font-bold text-[10px] flex items-center justify-center cursor-pointer"
                                title="Przesuń w górę"
                              >
                                ▲
                              </button>

                              <button
                                type="button"
                                disabled={index === categoriesOrder.length - 1}
                                onClick={() => handleMoveCategory(index, "down")}
                                className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 disabled:opacity-30 text-slate-700 font-bold text-[10px] flex items-center justify-center cursor-pointer"
                                title="Przesuń w dół"
                              >
                                ▼
                              </button>

                              {catName !== "Ogólne" && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCategoryFromList(catName)}
                                  className="text-slate-300 hover:text-rose-600 p-1 text-xs cursor-pointer"
                                  title="Usuń z listy"
                                >
                                  🗑️
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2 border-t border-slate-200 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowCategoryManagerModal(false)}
                    className="w-full py-2 rounded-xl text-xs font-black text-white bg-slate-900 hover:bg-slate-800 shadow-md cursor-pointer"
                  >
                    Gotowe
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODAL ZAPRASZANIA CZŁONKÓW */}
          {showInviteModal && (
            <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 animate-in fade-in">
              <div className="bg-white rounded-3xl p-4 w-full max-w-sm max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between border-b pb-2 shrink-0">
                  <div className="font-black text-xs uppercase tracking-wider text-slate-900 flex items-center gap-2">
                    <span>👥</span> Zaproś do grupy
                  </div>
                  <button type="button" onClick={() => setShowInviteModal(false)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">
                    ✕
                  </button>
                </div>

                <div className="space-y-2 flex-1 flex flex-col overflow-hidden min-h-0">
                  <input
                    type="text"
                    placeholder="Filtruj klubowiczów..."
                    value={inviteSearchQuery}
                    onChange={(e) => setInviteSearchQuery(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500 shrink-0"
                  />

                  <div className="flex-1 overflow-y-auto space-y-1 bg-slate-50 p-2 rounded-xl border border-slate-200 min-h-0">
                    {klienci
                      .filter((k) => {
                        if (Number(k.id) === SYSTEM_ID) return false;
                        const isMember = groupMemberIds.includes(String(k.id));
                        if (isMember) return false;
                        const q = inviteSearchQuery.trim().toLowerCase();
                        if (!q) return true;
                        return k.name?.toLowerCase().includes(q) || k.email?.toLowerCase().includes(q);
                      })
                      .map((user) => {
                        const isSelected = selectedInviteMembers.includes(user.id);
                        return (
                          <label
                            key={user.id}
                            className="flex items-center gap-2 p-1.5 hover:bg-white rounded-lg cursor-pointer text-xs select-none"
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {
                                setSelectedInviteMembers((prev) =>
                                  isSelected ? prev.filter((id) => id !== user.id) : [...prev, user.id]
                                );
                              }}
                              className="rounded text-amber-500 focus:ring-0 cursor-pointer"
                            />
                            <span className="font-medium text-slate-800">{user.name}</span>
                          </label>
                        );
                      })}
                  </div>

                  <div className="flex gap-2 pt-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowInviteModal(false)}
                      className="flex-1 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                    >
                      Anuluj
                    </button>
                    <button
                      type="button"
                      onClick={handleAddMembersToGroup}
                      disabled={selectedInviteMembers.length === 0}
                      className="flex-1 py-2 rounded-xl text-xs font-black text-white bg-slate-900 hover:bg-slate-800 shadow-md disabled:opacity-50 cursor-pointer"
                    >
                      Dodaj ({selectedInviteMembers.length})
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* MODAL EDYCJI GRUPY */}
          {showEditGroupModal && (
            <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 animate-in fade-in">
              <div className="bg-white rounded-3xl p-4 w-full max-w-sm max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 space-y-3 overflow-hidden">
                <div className="flex items-center justify-between border-b pb-2 shrink-0">
                  <div className="font-black text-xs uppercase tracking-wider text-slate-900 flex items-center gap-2">
                    <span>✏️</span> Edytuj Grupę
                  </div>
                  <button type="button" onClick={() => setShowEditGroupModal(false)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">
                    ✕
                  </button>
                </div>

                <form onSubmit={handleUpdateGroup} className="space-y-3 flex-1 overflow-y-auto pr-1 min-h-0">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 mb-1 block">Nazwa grupy:</label>
                    <input
                      type="text"
                      value={editGroupName}
                      onChange={(e) => setEditGroupName(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 mb-1 block">Kategoria grupy:</label>
                    <div className="space-y-1.5">
                      <select
                        value={categoriesOrder.includes(editGroupCategory) ? editGroupCategory : "Inna"}
                        onChange={(e) => {
                          if (e.target.value !== "Inna") {
                            setEditGroupCategory(e.target.value);
                          }
                        }}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                      >
                        {categoriesOrder.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                        <option value="Czaty grupowe">Czaty grupowe (Prywatne)</option>
                        <option value="Inna">Wpisz własną kategorię...</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Nazwa kategorii (np. Dieta, Wyjazdy)..."
                        value={editGroupCategory}
                        onChange={(e) => setEditGroupCategory(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 mb-1 block">Ikona grupy (Emoji lub własny obrazek):</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editGroupIcon}
                        onChange={(e) => setEditGroupIcon(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                        placeholder="np. 🏋️‍♂️ lub wgraj plik"
                        required
                      />
                      <label className="w-9 h-9 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 flex items-center justify-center text-base cursor-pointer shrink-0 shadow-sm" title="Wgraj własny obrazek">
                        📷
                        <input
                          type="file"
                          onChange={(e) => handleGroupIconImageUpload(e, true)}
                          className="hidden"
                          accept="image/*"
                        />
                      </label>
                      <div className="w-9 h-9 rounded-full bg-amber-100 border border-amber-300 flex items-center justify-center text-base shrink-0 overflow-hidden">
                        {renderGroupIcon(editGroupIcon, selectedGroup?.typ || "zamknieta")}
                      </div>
                    </div>
                    <div className="flex gap-1 mt-2 text-base flex-wrap">
                      {["🏋️‍♂️", "🚴", "🏕️", "🥇", "🔥", "⚽", "🥊", "💪"].map((emo) => (
                        <button
                          key={emo}
                          type="button"
                          onClick={() => setEditGroupIcon(emo)}
                          className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-amber-100 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          {emo}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowEditGroupModal(false)}
                      className="flex-1 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                    >
                      Anuluj
                    </button>
                    <button
                      type="submit"
                      disabled={!editGroupName.trim()}
                      className="flex-1 py-2 rounded-xl text-xs font-black text-white bg-slate-900 hover:bg-slate-800 shadow-md disabled:opacity-50 cursor-pointer"
                    >
                      Zapisz zmiany
                    </button>
                  </div>

                  {isAdmin && (
                    <div className="pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={(e) => handleDeleteGroup(selectedGroup.id, selectedGroup.nazwa, e)}
                        className="w-full py-2 rounded-xl text-xs font-black text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <span>🗑️</span> Usuń grupę bezpowrotnie
                      </button>
                    </div>
                  )}
                </form>
              </div>
            </div>
          )}

          {/* MODAL WIADOMOŚCI BROADCAST */}
          {showBroadcastModal && (
            <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 animate-in fade-in">
              <div className="bg-white rounded-3xl p-4 w-full max-w-sm max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 space-y-3 overflow-hidden">
                <div className="flex items-center justify-between border-b pb-2 shrink-0">
                  <div className="font-black text-xs uppercase tracking-wider text-slate-900 flex items-center gap-2">
                    <span>📢</span> Wiadomość do Wszystkich
                  </div>
                  <button type="button" onClick={() => setShowBroadcastModal(false)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">
                    ✕
                  </button>
                </div>

                <form onSubmit={handleSendBroadcast} className="space-y-3 flex-1 overflow-y-auto pr-1 min-h-0">
                  <textarea
                    rows={4}
                    placeholder="Wpisz treść komunikatu dla każdego klubowicza..."
                    value={broadcastMessage}
                    onChange={(e) => setBroadcastMessage(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                    required={selectedFiles.length === 0}
                  />

                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      type="file"
                      id="broadcastFile"
                      multiple
                      onChange={handleFileChange}
                      className="hidden"
                      accept="image/*,.pdf,.doc,.docx"
                    />
                    <label
                      htmlFor="broadcastFile"
                      className="cursor-pointer px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 flex items-center gap-1"
                    >
                      📎 Dodaj pliki / zdjęcia
                    </label>
                    {selectedFiles.length > 0 && (
                      <span className="text-[10px] text-slate-600 font-bold truncate max-w-[150px]">
                        Wybrano: {selectedFiles.length}
                      </span>
                    )}
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowBroadcastModal(false)}
                      className="flex-1 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                    >
                      Anuluj
                    </button>
                    <button
                      type="submit"
                      disabled={isSendingBroadcast}
                      className="flex-1 py-2 rounded-xl text-xs font-black text-slate-950 bg-amber-400 hover:bg-amber-500 shadow-md disabled:opacity-50 cursor-pointer"
                    >
                      {isSendingBroadcast ? "Wysyłanie..." : "Wyślij wszystkim"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* MODAL TWORZENIA GRUPY */}
          {showCreateGroupModal && (
            <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 animate-in fade-in">
              <div className="bg-white rounded-3xl p-4 w-full max-w-sm max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 space-y-3 overflow-hidden">
                <div className="flex items-center justify-between border-b pb-2 shrink-0">
                  <div className="font-black text-xs uppercase tracking-wider text-slate-900 flex items-center gap-2">
                    <span>👥</span> Nowy Czat Grupowy
                  </div>
                  <button type="button" onClick={() => setShowCreateGroupModal(false)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">
                    ✕
                  </button>
                </div>

                <form onSubmit={handleCreateGroup} className="space-y-3 flex-1 overflow-y-auto pr-1 min-h-0">
                  <input
                    type="text"
                    placeholder="Nazwa grupy (np. Trening Siłowy / Znajomi)..."
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                    required
                  />

                  {isAdmin && (
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 mb-1 block">Kategoria / Grupowanie:</label>
                      <div className="space-y-1.5">
                        <select
                          value={categoriesOrder.includes(newGroupCategory) ? newGroupCategory : "Inna"}
                          onChange={(e) => {
                            if (e.target.value !== "Inna") {
                              setNewGroupCategory(e.target.value);
                            }
                          }}
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                        >
                          {categoriesOrder.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                          <option value="Czaty grupowe">Czaty grupowe (Prywatne)</option>
                          <option value="Inna">Wpisz własną kategorię...</option>
                        </select>
                        <input
                          type="text"
                          placeholder="Nazwa kategorii..."
                          value={newGroupCategory}
                          onChange={(e) => setNewGroupCategory(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                          required
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 mb-1 block">Ikona grupy (Emoji lub własny obrazek):</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newGroupIcon}
                        onChange={(e) => setNewGroupIcon(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500"
                        required
                      />
                      <label className="w-9 h-9 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 flex items-center justify-center text-base cursor-pointer shrink-0 shadow-sm" title="Wgraj własny obrazek">
                        📷
                        <input
                          type="file"
                          onChange={(e) => handleGroupIconImageUpload(e, false)}
                          className="hidden"
                          accept="image/*"
                        />
                      </label>
                      <div className="w-9 h-9 rounded-full bg-amber-100 border border-amber-300 flex items-center justify-center text-base shrink-0 overflow-hidden">
                        {renderGroupIcon(newGroupIcon, newGroupType)}
                      </div>
                    </div>
                    <div className="flex gap-1 mt-1.5 text-base flex-wrap">
                      {["🏋️‍♂️", "🚴", "🏕️", "🥇", "🔥", "⚽", "🥊", "💪"].map((emo) => (
                        <button
                          key={emo}
                          type="button"
                          onClick={() => setNewGroupIcon(emo)}
                          className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-amber-100 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          {emo}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex gap-2 bg-slate-100 p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setNewGroupType("zamknieta")}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${newGroupType === "zamknieta" ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
                      >
                        🔒 Zamknięta
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewGroupType("publiczna")}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${newGroupType === "publiczna" ? "bg-amber-400 text-slate-950 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
                      >
                        🌐 Publiczna
                      </button>
                    </div>
                  )}

                  {/* WYBÓR UCZESTNIKÓW */}
                  <div>
                    <div className="text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                      <span>Wybierz uczestników grupy:</span>
                      {selectedGroupMembers.length > 0 && (
                        <span className="text-[10px] text-amber-600 font-bold">
                          Wybrano: {selectedGroupMembers.length}
                        </span>
                      )}
                    </div>

                    {selectedGroupMembers.length > 0 && (
                      <div className="flex flex-wrap gap-1 mb-2 max-h-16 overflow-y-auto p-1.5 bg-amber-50/70 border border-amber-200 rounded-xl">
                        {selectedGroupMembers.map((memberId) => {
                          const client = klienci.find((k) => String(k.id) === String(memberId));
                          if (!client) return null;
                          return (
                            <span
                              key={memberId}
                              className="inline-flex items-center gap-1 text-[10px] bg-slate-900 text-white font-bold px-2 py-0.5 rounded-lg shadow-2xs"
                            >
                              <span className="truncate max-w-[120px]">{client.name}</span>
                              <button
                                type="button"
                                onClick={() => setSelectedGroupMembers((prev) => prev.filter((id) => id !== memberId))}
                                className="hover:text-rose-400 font-black cursor-pointer ml-0.5"
                                title="Usuń"
                              >
                                ✕
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}

                    <div className="relative mb-1.5">
                      <span className="absolute inset-y-0 left-0 flex items-center pl-2.5 text-slate-400 text-xs pointer-events-none">🔍</span>
                      <input
                        type="text"
                        placeholder="Szukaj klubowicza: imię, nazwisko, email..."
                        value={groupMemberSearchQuery}
                        onChange={(e) => setGroupMemberSearchQuery(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-7 pr-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-amber-500"
                      />
                    </div>

                    <div className="max-h-28 overflow-y-auto space-y-1 bg-slate-50 p-2 rounded-xl border border-slate-200">
                      {klienci
                        .filter((k) => Number(k.id) !== SYSTEM_ID && String(k.id) !== String(currentUserId) && String(k.id) !== String(secondaryUserId))
                        .filter((k) => {
                          const q = groupMemberSearchQuery.trim().toLowerCase();
                          if (!q) return true;
                          const fName = (k.firstName || "").toLowerCase();
                          const lName = (k.lastName || "").toLowerCase();
                          if (lName.startsWith(q) || fName.startsWith(q)) return true;
                          const parts = q.split(/\s+/);
                          if (parts.length >= 2) {
                            const typedFirst = parts[0];
                            const typedLastInitial = parts[1];
                            if (fName.startsWith(typedFirst) && lName.startsWith(typedLastInitial)) return true;
                          }
                          return k.name?.toLowerCase().includes(q) || k.email?.toLowerCase().includes(q);
                        })
                        .map((user) => {
                          const isSelected = selectedGroupMembers.includes(user.id);
                          return (
                            <label
                              key={user.id}
                              className={`flex items-center justify-between p-1.5 rounded-lg cursor-pointer text-xs select-none transition-colors ${
                                isSelected ? "bg-amber-100/70 text-amber-950 font-bold" : "hover:bg-white text-slate-800"
                              }`}
                            >
                              <div className="flex items-center gap-2 overflow-hidden min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => {
                                    setSelectedGroupMembers((prev) =>
                                      isSelected ? prev.filter((id) => id !== user.id) : [...prev, user.id]
                                    );
                                  }}
                                  className="rounded text-amber-500 focus:ring-0 cursor-pointer"
                                />
                                <span className="truncate">{user.name}</span>
                              </div>
                              {user.email && (
                                <span className="text-[9px] text-slate-400 truncate max-w-[110px] ml-1 font-normal">
                                  {user.email}
                                </span>
                              )}
                            </label>
                          );
                        })}
                    </div>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateGroupModal(false)}
                      className="flex-1 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                    >
                      Anuluj
                    </button>
                    <button
                      type="submit"
                      disabled={!newGroupName.trim() || isCreatingGroup}
                      className="flex-1 py-2 rounded-xl text-xs font-black text-white bg-slate-900 hover:bg-slate-800 shadow-md disabled:opacity-50 cursor-pointer"
                    >
                      {isCreatingGroup ? "Tworzenie..." : "Stwórz grupę"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PŁYWAJĄCY DYMEK CZATU Z PULSUJĄCĄ CZERWONĄ KROPKĄ POWIADOMIEŃ */}
      {!isOpen && (
        <button
          type="button"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={`w-14 h-14 rounded-full bg-slate-900 hover:bg-slate-800 text-white shadow-2xl flex items-center justify-center text-2xl cursor-grab active:cursor-grabbing relative border-2 border-amber-400 select-none touch-none ${
            isDragging ? "scale-95 opacity-90" : "transition-transform hover:scale-105"
          }`}
          title="Przeciągnij lub kliknij, aby otworzyć"
        >
          <span className="pointer-events-none">💬</span>

          {totalUnreadCount > 0 && (
            <span className="pointer-events-none absolute -top-1 -right-1 flex h-5 w-5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-5 w-5 bg-rose-500 text-white font-black text-[10px] items-center justify-center shadow-md border-2 border-white">
                {totalUnreadCount}
              </span>
            </span>
          )}
        </button>
      )}
    </div>
  );
}
